// Kernel side of part identity: exact mass properties, the unified face list,
// edge lengths, the face graph for the Family hash and the fine tessellation
// used for confirmation. Everything that touches replicad or OpenCascade lives
// here; the rest of src/identity runs on plain arrays (browser and Node).
import { cast, getOC, iterTopo, type Shape3D } from "replicad";
import { faceKindsOf } from "../review/brep";
import type { FaceKind, Vec3 } from "../review/types";
import { rmsPairDistance, type Body, type FaceMeta } from "./body";
import { familyHash, type EdgeLabel, type FaceGraph } from "./family";
import { makeKey, type FaceEntry, type ShapeKey } from "./key";
import { d2Histogram } from "./likeness";
import type { Mat3 } from "./linalg";
import { pointTriangleDistance } from "./closest";
import { curvatureIntegral, estimateChordError, foldEdges, IdentityInputError, maxRadius, roundingError, surfaceFromMesh, type MassProps, type Surface } from "./surface";

/**
 * Chord tolerance of the confirmation tessellation: 1e-4 of the diagonal, between 0.0005 and 0.02 mm.
 * The smallest change to be found is a fillet grown by 0.2 mm, which moves the surface by
 * (sqrt(2) - 1) * 0.2 = 0.083 mm; two surfaces at 0.02 mm give a tolerance of 0.04 mm, half of that.
 */
export function confirmChord(diag: number): number {
  return Math.min(0.02, Math.max(5e-4, diag * 1e-4));
}
/** Angular tolerance of the confirmation tessellation, radians. */
export const CONFIRM_ANGLE = 0.15;
/**
 * A shared edge whose facets fold less than this is smooth (tangent). Across a tangent edge the facet normals
 * differ by at most about the angular tolerance of the tessellation; 0.35 rad (20 degrees) leaves a margin of
 * more than two. Real creases below 20 degrees are rare in machined parts and would be read as smooth.
 */
export const SMOOTH_EDGE = 0.35;

const KIND: Record<string, FaceKind> = { PLANE: "plane", CYLINDRE: "cylinder", CONE: "cone", SPHERE: "sphere", TORUS: "torus" };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type OC = any;

/** Merge faces and edges that lie on the same underlying surface or curve (exporters split them differently). */
export function unifiedSolid(shape: Shape3D): Shape3D {
  const oc: OC = getOC();
  const u = new oc.ShapeUpgrade_UnifySameDomain(shape.wrapped, true, true, false);
  try {
    u.Build();
    return cast(u.Shape()) as Shape3D;
  } finally {
    u.delete();
  }
}

/** Second moment matrix (integral of x x^T about the centroid) from the inertia about six axes through it. */
function secondMoment(oc: OC, props: OC, c: Vec3): Mat3 {
  const s2 = Math.SQRT1_2;
  const dirs: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [s2, s2, 0], [s2, 0, s2], [0, s2, s2]];
  const I = dirs.map((d) => {
    const p = new oc.gp_Pnt(c[0], c[1], c[2]);
    const dir = new oc.gp_Dir(d[0], d[1], d[2]);
    const ax = new oc.gp_Ax1(p, dir);
    const v = props.MomentOfInertia(ax);
    ax.delete();
    dir.delete();
    p.delete();
    return v as number;
  });
  // Inertia about unit n is trace(S) - n^T S n.
  const trS = (I[0] + I[1] + I[2]) / 2;
  const sxx = trS - I[0], syy = trS - I[1], szz = trS - I[2];
  const sxy = trS - (sxx + syy) / 2 - I[3];
  const sxz = trS - (sxx + szz) / 2 - I[4];
  const syz = trS - (syy + szz) / 2 - I[5];
  return [sxx, sxy, sxz, sxy, syy, syz, sxz, syz, szz];
}

/** Integration target for the kernel's adaptive Gauss quadrature (relative). */
const GPROP_EPS = 1e-10;

/** Exact mass properties from the kernel, with the quadrature's own estimate of its relative error. */
export function exactProps(shape: Shape3D): { props: MassProps; numeric: number } {
  const oc: OC = getOC();
  const vp = new oc.GProp_GProps();
  const sp = new oc.GProp_GProps();
  try {
    const ev = oc.BRepGProp.VolumeProperties(shape.wrapped, vp, GPROP_EPS, true, false) as number;
    const es = oc.BRepGProp.SurfaceProperties(shape.wrapped, sp, GPROP_EPS, false) as number;
    const volume = vp.Mass() as number, area = sp.Mass() as number;
    const cvp = vp.CentreOfMass(), csp = sp.CentreOfMass();
    const centroid: Vec3 = [cvp.X(), cvp.Y(), cvp.Z()];
    const areaCentroid: Vec3 = [csp.X(), csp.Y(), csp.Z()];
    cvp.delete();
    csp.delete();
    return {
      props: { volume, centroid, volumeSecond: secondMoment(oc, vp, centroid), area, areaCentroid, surfaceSecond: secondMoment(oc, sp, areaCentroid) },
      numeric: Math.max(1e-12, Math.abs(ev) || 0, Math.abs(es) || 0),
    };
  } finally {
    vp.delete();
    sp.delete();
  }
}

/** Largest tolerance carried by the faces and edges of a shape (how far its pieces may disagree), mm. */
export function shapeTolerance(shape: Shape3D): number {
  const oc: OC = getOC();
  let t = 0;
  for (const f of shape.faces) t = Math.max(t, oc.BRep_Tool.Tolerance(f.wrapped));
  for (const e of shape.edges) t = Math.max(t, oc.BRep_Tool.Tolerance(e.wrapped));
  return t;
}

function faceRadius(oc: OC, face: OC, kind: FaceKind): number | null {
  if (kind !== "cylinder" && kind !== "sphere") return null;
  const ad = new oc.BRepAdaptor_Surface(face, true);
  try {
    const g = kind === "cylinder" ? ad.Cylinder() : ad.Sphere();
    const r = g.Radius() as number;
    g.delete();
    return r;
  } finally {
    ad.delete();
  }
}

function faceArea(oc: OC, face: OC): { area: number; c: Vec3 } {
  const p = new oc.GProp_GProps();
  try {
    oc.BRepGProp.SurfaceProperties(face, p, false, false);
    const c = p.CentreOfMass();
    const out = { area: p.Mass() as number, c: [c.X(), c.Y(), c.Z()] as Vec3 };
    c.delete();
    return out;
  } finally {
    p.delete();
  }
}

function edgeLength(oc: OC, edge: OC): number {
  const p = new oc.GProp_GProps();
  try {
    oc.BRepGProp.LinearProperties(edge, p, false, false);
    return p.Mass() as number;
  } finally {
    p.delete();
  }
}

/** Face graph of a labelled surface: one node per face, one edge per adjacent pair, labelled by the length-weighted fold. */
export function faceGraph(s: Surface): FaceGraph {
  const kinds = s.faceKinds.map((k) => k ?? "other");
  const pairs = new Map<number, { convex: number; concave: number; smooth: number }>();
  const nF = s.faceIds.length;
  for (const e of foldEdges(s)) {
    const f1 = s.triFace[e.t1], f2 = s.triFace[e.t2];
    if (f1 === f2) continue;
    const key = f1 < f2 ? f1 * nF + f2 : f2 * nF + f1;
    let acc = pairs.get(key);
    if (!acc) pairs.set(key, (acc = { convex: 0, concave: 0, smooth: 0 }));
    if (e.fold < SMOOTH_EDGE) {
      acc.smooth += e.length;
      continue;
    }
    // Concave if the far vertex of t2 lies above t1's plane (outward normals).
    let o = -1;
    for (let k = 0; k < 3; k++) {
      const v = s.T[3 * e.t2 + k];
      if (v !== e.a && v !== e.b) o = v;
    }
    const side = (s.P[3 * o] - s.P[3 * e.a]) * s.N[3 * e.t1] + (s.P[3 * o + 1] - s.P[3 * e.a + 1]) * s.N[3 * e.t1 + 1] + (s.P[3 * o + 2] - s.P[3 * e.a + 2]) * s.N[3 * e.t1 + 2];
    if (side > 0) acc.concave += e.length;
    else acc.convex += e.length;
  }
  const edges: FaceGraph["edges"] = [];
  for (const key of [...pairs.keys()].sort((x, y) => x - y)) {
    const acc = pairs.get(key)!;
    const label: EdgeLabel = acc.smooth >= acc.convex && acc.smooth >= acc.concave ? "smooth" : acc.concave > acc.convex ? "concave" : "convex";
    edges.push({ a: Math.floor(key / nF), b: key % nF, label });
  }
  return { kinds, edges };
}

type Analytic = { type: "plane" } | { type: "cylinder"; o: Vec3; d: Vec3; R: number } | { type: "sphere"; c: Vec3; R: number } | null;

function analyticOf(oc: OC, face: OC, kind: FaceKind): Analytic {
  if (kind === "plane") return { type: "plane" };
  if (kind !== "cylinder" && kind !== "sphere") return null;
  const ad = new oc.BRepAdaptor_Surface(face, true);
  try {
    if (kind === "cylinder") {
      const g = ad.Cylinder();
      const ax = g.Axis(), o = ax.Location(), d = ax.Direction();
      const out: Analytic = { type: "cylinder", o: [o.X(), o.Y(), o.Z()], d: [d.X(), d.Y(), d.Z()], R: g.Radius() };
      o.delete(); d.delete(); ax.delete(); g.delete();
      return out;
    }
    const g = ad.Sphere();
    const c = g.Location();
    const out: Analytic = { type: "sphere", c: [c.X(), c.Y(), c.Z()], R: g.Radius() };
    c.delete(); g.delete();
    return out;
  } finally {
    ad.delete();
  }
}

/**
 * True largest deviation of the tessellation from the exact surface. Its vertices lie on the surface, so the
 * deviation is in the facet interiors: for a cylinder it is the radius less the facet's least distance from the
 * axis, for a sphere the radius less the facet's least distance from the centre, zero for a plane. Other surfaces
 * (tori, cones, splines) use the estimate from the facet folds. The kernel's own tolerance is not relied on:
 * its sphere tessellations exceed the requested chord by up to about two times.
 */
function measuredChordError(s: Surface, analytic: Analytic[]): number {
  let worst = 0;
  const nT = s.T.length / 3;
  const P = s.P;
  const v = (i: number) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  for (let t = 0; t < nT; t++) {
    const g = analytic[s.triFace[t]];
    if (!g || g.type === "plane") continue;
    const a = v(s.T[3 * t]), b = v(s.T[3 * t + 1]), c = v(s.T[3 * t + 2]);
    let dev: number;
    if (g.type === "sphere") dev = g.R - pointTriangleDistance(g.c, a, b, c);
    else {
      const flat = (p: number[]) => {
        const w = [p[0] - g.o[0], p[1] - g.o[1], p[2] - g.o[2]];
        const k = w[0] * g.d[0] + w[1] * g.d[1] + w[2] * g.d[2];
        return [w[0] - k * g.d[0], w[1] - k * g.d[1], w[2] - k * g.d[2]];
      };
      dev = g.R - pointTriangleDistance([0, 0, 0], flat(a), flat(b), flat(c));
    }
    if (dev > worst) worst = dev;
  }
  analytic.forEach((g, f) => {
    if (!g) worst = Math.max(worst, estimateChordError(s, f));
  });
  return worst;
}

export interface SolidBodyOptions {
  /** Chord tolerance of the confirmation tessellation; default confirmChord(diagonal) */
  tolerance?: number;
}

/** Body of an exact solid: exact key (with faces, edges and Family) and its fine confirmation surface. */
export function bodyOfSolid(shape: Shape3D, opts: SolidBodyOptions = {}): Body {
  const oc: OC = getOC();
  if (!shape || !shape.wrapped || shape.wrapped.IsNull()) throw new IdentityInputError("no shape");
  if (!shape.faces.length) throw new IdentityInputError("the shape has no faces");
  const u = unifiedSolid(shape);
  try {
    const { props, numeric } = exactProps(u);
    if (!(props.volume > 0) || !Number.isFinite(props.volume)) throw new IdentityInputError("the solid has no positive volume (it is open, inside-out or empty)");
    const [min, max] = u.boundingBox.bounds;
    const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    const chord = opts.tolerance ?? confirmChord(diag);
    const m = u.mesh({ tolerance: chord, angularTolerance: CONFIRM_ANGLE });
    const surface = surfaceFromMesh(
      { positions: m.vertices, indices: m.triangles, faceGroups: m.faceGroups, faceKinds: faceKindsOf(u) },
      { accuracy: chord },
    );
    // Faces after unification
    const entries: FaceEntry[] = [];
    const meta = new Map<number, FaceMeta>();
    const analyticById = new Map<number, Analytic>();
    for (const f of u.faces) {
      const kind = KIND[f.geomType] ?? "other";
      const radius = faceRadius(oc, f.wrapped, kind);
      analyticById.set(f.hashCode, analyticOf(oc, f.wrapped, kind));
      const { area, c } = faceArea(oc, f.wrapped);
      entries.push({ kind, area, radius, distance: Math.hypot(c[0] - props.centroid[0], c[1] - props.centroid[1], c[2] - props.centroid[2]) });
      meta.set(f.hashCode, { kind, radius });
    }
    surface.accuracy = measuredChordError(surface, surface.faceIds.map((id) => analyticById.get(id) ?? null)) + roundingError(surface);
    entries.sort((x, y) => (x.kind < y.kind ? -1 : x.kind > y.kind ? 1 : x.area - y.area || x.distance - y.distance));
    // Edge lengths without seams (a closed face's own boundary) and degenerate edges (sphere poles)
    const seams: OC[] = [];
    for (const f of u.faces) for (const e of f.edges) if (oc.BRep_Tool.IsClosed(e.wrapped, f.wrapped)) seams.push(e.wrapped);
    const edges: number[] = [];
    for (const e of u.edges) {
      if (oc.BRep_Tool.Degenerated(e.wrapped)) continue;
      if (seams.some((s) => s.IsSame(e.wrapped))) continue;
      edges.push(edgeLength(oc, e.wrapped));
    }
    edges.sort((x, y) => x - y);
    const accuracy = Math.max(1e-7, shapeTolerance(u));
    const key: ShapeKey = makeKey({
      props,
      exact: true,
      accuracy,
      numeric,
      curvature: curvatureIntegral(surface),
      rmax: maxRadius(surface, props.centroid) + surface.accuracy,
      histogram: d2Histogram(surface, rmsPairDistance(props)),
      faces: entries,
      edges,
      family: familyHash(faceGraph(surface)),
    });
    return { key, surface, faces: surface.faceIds.map((id) => meta.get(id) ?? { kind: null, radius: null }), cache: {} };
  } finally {
    u.delete();
  }
}

/** Exact shape key of a solid. */
export function shapeKeyOfSolid(shape: Shape3D, opts: SolidBodyOptions = {}): ShapeKey {
  return bodyOfSolid(shape, opts).key;
}
