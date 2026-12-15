// Kernel side of the assembly analysis: per-part face data, and the exact work on one candidate pair
// (common volume, minimum distance, coincident faces, shafts in holes). The caller must have called setOC().
import { cast, getOC, type Face, type Shape3D } from "replicad";
import { fitComparison, fitKindOf } from "./fitwording";
import {
  ANGLE_TOL,
  AXIS_TOL,
  CONTACT_TOL,
  CONTAINED_SHARE,
  GUIDE_GAP_SHARE,
  MIN_CONTACT_AREA,
  MIN_ENGAGEMENT,
  MIN_INTERFERENCE_VOLUME,
  PATCH_SAMPLES_PER_EDGE,
} from "./tolerances";
import type { Axis, Box3, Contact, CylindricalContact, Distance, Interference, PlanarContact, ShaftInHole, Vec3 } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type OC = any;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => mul(a, 1 / len(a));

export interface PlaneData {
  normal: Vec3; // outward
  offset: number; // normal . x on the plane
}

export interface CylData {
  axis: Axis; // canonical: direction sign fixed, point nearest the origin
  radius: number;
  convex: boolean;
  /** Axial range along axis.direction measured from axis.point */
  range: [number, number];
  arc: number; // radians covered
}

export interface FaceData {
  face: Face;
  kind: "plane" | "cylinder" | "other";
  bbox: Box3;
  plane?: PlaneData;
  cyl?: CylData;
}

/** Cylindrical faces of one part on the same surface (split halves, stacked pieces) merged. */
export interface CylFeature {
  axis: Axis;
  radius: number;
  convex: boolean;
  range: [number, number];
  arc: number;
  faces: number[];
}

export interface PartGeom {
  shape: Shape3D;
  volume: number;
  area: number;
  centroid: Vec3;
  bbox: Box3;
  faces: FaceData[];
  cylinders: CylFeature[];
}

const vec = (p: OC): Vec3 => [p.X(), p.Y(), p.Z()];

export function boxOf(shape: { boundingBox: { bounds: [number[], number[]] } }): Box3 {
  const [min, max] = shape.boundingBox.bounds;
  return { min: [min[0], min[1], min[2]], max: [max[0], max[1], max[2]] };
}

function canonicalAxis(p: Vec3, d0: Vec3): Axis {
  let d = unit(d0);
  for (const x of d)
    if (Math.abs(x) > 1e-9) {
      if (x < 0) d = mul(d, -1);
      break;
    }
  const foot = sub(p, mul(d, dot(p, d)));
  return { point: foot, direction: d };
}

export function massProps(shape: OC): { volume: number; centroid: Vec3 } {
  const oc: OC = getOC();
  const p = new oc.GProp_GProps();
  try {
    oc.BRepGProp.VolumeProperties(shape, p, false, false, false);
    const c = p.CentreOfMass();
    const out = { volume: p.Mass() as number, centroid: vec(c) };
    c.delete();
    return out;
  } finally {
    p.delete();
  }
}

export function surfaceProps(shape: OC): { area: number; centroid: Vec3 } {
  const oc: OC = getOC();
  const p = new oc.GProp_GProps();
  try {
    oc.BRepGProp.SurfaceProperties(shape, p, false, false);
    const c = p.CentreOfMass();
    const out = { area: p.Mass() as number, centroid: vec(c) };
    c.delete();
    return out;
  } finally {
    p.delete();
  }
}

function faceData(face: Face): FaceData {
  const oc: OC = getOC();
  const bbox = boxOf(face as never);
  const t = face.geomType;
  if (t === "PLANE") {
    const n = face.normalAt().toTuple() as Vec3;
    const ad = new oc.BRepAdaptor_Surface(face.wrapped, true);
    try {
      const pl = ad.Plane();
      const loc = pl.Location();
      const p = vec(loc);
      loc.delete();
      pl.delete();
      const nn = unit(n);
      return { face, kind: "plane", bbox, plane: { normal: nn, offset: dot(nn, p) } };
    } finally {
      ad.delete();
    }
  }
  if (t === "CYLINDRE") {
    const ad = new oc.BRepAdaptor_Surface(face.wrapped, true);
    try {
      const cy = ad.Cylinder();
      const ax = cy.Axis();
      const lo = ax.Location(), di = ax.Direction();
      const loc = vec(lo), dir = vec(di);
      const radius = cy.Radius() as number;
      lo.delete(); di.delete(); ax.delete(); cy.delete();
      const uv = face.UVBounds;
      const um = (uv.uMin + uv.uMax) / 2, vm = (uv.vMin + uv.vMax) / 2;
      const P = ad.Value(um, vm);
      const pt = vec(P);
      P.delete();
      const n = face.normalAt(pt).toTuple() as Vec3;
      const radial = sub(sub(pt, loc), mul(dir, dot(sub(pt, loc), dir)));
      const convex = dot(n, radial) > 0;
      const axis = canonicalAxis(loc, dir);
      const s0 = dot(sub(loc, axis.point), axis.direction);
      const sg = dot(dir, axis.direction);
      const a = s0 + uv.vMin * sg, b = s0 + uv.vMax * sg;
      return { face, kind: "cylinder", bbox, cyl: { axis, radius, convex, range: [Math.min(a, b), Math.max(a, b)], arc: Math.min(2 * Math.PI, uv.uMax - uv.uMin) } };
    } finally {
      ad.delete();
    }
  }
  return { face, kind: "other", bbox };
}

/** Same line within the axis tolerances. */
export function sameAxis(a: Axis, b: Axis): boolean {
  if (len(cross(a.direction, b.direction)) > ANGLE_TOL) return false;
  const d = sub(b.point, a.point);
  return len(sub(d, mul(a.direction, dot(d, a.direction)))) <= AXIS_TOL;
}

function cylFeatures(faces: FaceData[]): CylFeature[] {
  const out: CylFeature[] = [];
  faces.forEach((f, i) => {
    if (!f.cyl) return;
    const c = f.cyl;
    const g = out.find((o) => o.convex === c.convex && Math.abs(o.radius - c.radius) <= CONTACT_TOL && sameAxis(o.axis, c.axis) && c.range[0] <= o.range[1] + CONTACT_TOL && c.range[1] >= o.range[0] - CONTACT_TOL);
    if (g) {
      const total = g.range[1] - g.range[0], l = c.range[1] - c.range[0];
      const lo = Math.min(g.range[0], c.range[0]), hi = Math.max(g.range[1], c.range[1]);
      // arc: length-weighted sum, capped at a full turn (two halves of one bore give a full turn)
      const same = Math.abs(g.range[0] - c.range[0]) <= CONTACT_TOL && Math.abs(g.range[1] - c.range[1]) <= CONTACT_TOL;
      g.arc = same ? Math.min(2 * Math.PI, g.arc + c.arc) : (g.arc * total + c.arc * l) / Math.max(hi - lo, 1e-12);
      g.range = [lo, hi];
      g.faces.push(i);
    } else out.push({ axis: c.axis, radius: c.radius, convex: c.convex, range: [...c.range], arc: c.arc, faces: [i] });
  });
  return out;
}

export function partGeom(shape: Shape3D): PartGeom {
  const { volume, centroid } = massProps(shape.wrapped);
  const { area } = surfaceProps(shape.wrapped);
  const faces = shape.faces.map(faceData);
  return { shape, volume, area, centroid, bbox: boxOf(shape as never), faces, cylinders: cylFeatures(faces) };
}

const boxesOverlap = (a: Box3, b: Box3, m: number) => [0, 1, 2].every((i) => a.min[i] <= b.max[i] + m && b.min[i] <= a.max[i] + m);

// ---------------------------------------------------------------------------------------------------------
// One pair

export function commonVolume(a: PartGeom, b: PartGeom, ia: number, ib: number): Interference | null {
  let common: Shape3D;
  try {
    common = a.shape.intersect(b.shape);
  } catch (e) {
    throw new Error(`the boolean common of parts ${ia} and ${ib} failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    const solids = (common as unknown as { solids?: Shape3D[] }).solids ?? [];
    if (!solids.length) return null;
    const { volume, centroid } = massProps(common.wrapped);
    if (!(volume > MIN_INTERFERENCE_VOLUME)) return null;
    let containedPart: number | null = null;
    if (volume >= CONTAINED_SHARE * a.volume) containedPart = ia;
    else if (volume >= CONTAINED_SHARE * b.volume) containedPart = ib;
    return { volume, bbox: boxOf(common as never), centroid, containedPart };
  } finally {
    common.delete();
  }
}

function supportName(oc: OC, s: OC): string {
  const t = s.ShapeType();
  const E = oc.TopAbs_ShapeEnum;
  if (t === E.TopAbs_FACE) return "face";
  if (t === E.TopAbs_EDGE) return "edge";
  if (t === E.TopAbs_VERTEX) return "vertex";
  return "other";
}

export function minDistance(a: PartGeom, b: PartGeom): Distance {
  const oc: OC = getOC();
  const d = new oc.BRepExtrema_DistShapeShape();
  try {
    d.LoadS1(a.shape.wrapped);
    d.LoadS2(b.shape.wrapped);
    const pr = new oc.Message_ProgressRange();
    d.Perform(pr);
    pr.delete();
    if (!d.IsDone()) throw new Error("the minimum distance was not found");
    const value = d.Value() as number;
    // the solution with the most specific supports (a face before an edge before a vertex) is reported
    const n = d.NbSolution() as number;
    const rank: Record<string, number> = { face: 0, edge: 1, vertex: 2, other: 3 };
    let best = 1, bestRank = Infinity;
    for (let i = 1; i <= n; i++) {
      const r = rank[supportName(oc, d.SupportOnShape1(i))] + rank[supportName(oc, d.SupportOnShape2(i))];
      if (r < bestRank) { bestRank = r; best = i; }
    }
    const pa = d.PointOnShape1(best), pb = d.PointOnShape2(best);
    const out: Distance = { value, pointA: vec(pa), pointB: vec(pb), supportA: supportName(oc, d.SupportOnShape1(best)), supportB: supportName(oc, d.SupportOnShape2(best)) };
    pa.delete(); pb.delete();
    return out;
  } finally {
    d.delete();
  }
}

/** Common of two faces: area, centroid and outline samples. */
function faceCommon(fa: Face, fb: Face): { area: number; centroid: Vec3; outline: Vec3[] } | null {
  const oc: OC = getOC();
  const pr = new oc.Message_ProgressRange();
  const op = new oc.BRepAlgoAPI_Common(fa.wrapped, fb.wrapped, pr);
  try {
    if (!op.IsDone()) return null;
    const res = op.Shape();
    const { area, centroid } = surfaceProps(res);
    if (!(area > MIN_CONTACT_AREA)) return null;
    const shp = cast(res) as unknown as { edges: { pointAt(t: number): { toTuple(): number[] } }[] };
    const outline: Vec3[] = [];
    for (const e of shp.edges) for (let k = 0; k < PATCH_SAMPLES_PER_EDGE; k++) outline.push(e.pointAt(k / PATCH_SAMPLES_PER_EDGE).toTuple() as Vec3);
    return { area, centroid, outline };
  } finally {
    op.delete();
    pr.delete();
  }
}

export function contacts(a: PartGeom, b: PartGeom, ia: number, ib: number): Contact[] {
  const planar: PlanarContact[] = [];
  const cyl: CylindricalContact[] = [];
  for (const fa of a.faces) {
    if (fa.kind === "other") continue;
    for (const fb of b.faces) {
      if (fb.kind !== fa.kind || !boxesOverlap(fa.bbox, fb.bbox, CONTACT_TOL)) continue;
      if (fa.plane && fb.plane) {
        // opposed normals: anti-parallel within the angle tolerance
        if (dot(fa.plane.normal, fb.plane.normal) >= 0 || len(cross(fa.plane.normal, fb.plane.normal)) > ANGLE_TOL) continue;
        if (Math.abs(fa.plane.offset + fb.plane.offset) > CONTACT_TOL) continue;
        const c = faceCommon(fa.face, fb.face);
        if (!c) continue;
        const n = fa.plane.normal;
        const g = planar.find((p) => dot(p.normal, n) > 1 - ANGLE_TOL && Math.abs(dot(p.normal, sub(p.point, c.centroid))) <= CONTACT_TOL);
        if (g) {
          const A = g.area + c.area;
          g.point = add(mul(g.point, g.area / A), mul(c.centroid, c.area / A));
          g.area = A;
          g.outline.push(...c.outline);
        } else planar.push({ kind: "planar", normal: n, point: c.centroid, area: c.area, outline: c.outline });
      } else if (fa.cyl && fb.cyl) {
        if (fa.cyl.convex === fb.cyl.convex) continue;
        if (Math.abs(fa.cyl.radius - fb.cyl.radius) > CONTACT_TOL || !sameAxis(fa.cyl.axis, fb.cyl.axis)) continue;
        const c = faceCommon(fa.face, fb.face);
        if (!c) continue;
        const shaft = fa.cyl.convex ? ia : ib;
        const g = cyl.find((x) => x.shaft === shaft && sameAxis(x.axis, fa.cyl!.axis) && Math.abs(x.radius - fa.cyl!.radius) <= CONTACT_TOL);
        if (g) g.area += c.area;
        else cyl.push({ kind: "cylindrical", axis: fa.cyl.axis, radius: (fa.cyl.radius + fb.cyl.radius) / 2, area: c.area, shaft });
      }
    }
  }
  return [...planar, ...cyl];
}

/** Every cylinder of one part inside a coaxial hole of the other, in both directions. */
export function shaftsInHoles(a: PartGeom, b: PartGeom, ia: number, ib: number, cs: Contact[], interfering: boolean): ShaftInHole[] {
  const out: ShaftInHole[] = [];
  const pairs: [PartGeom, number, PartGeom, number][] = [[a, ia, b, ib], [b, ib, a, ia]];
  for (const [S, is, H, ih] of pairs)
    for (const s of S.cylinders) {
      if (!s.convex) continue;
      for (const h of H.cylinders) {
        if (h.convex || h.arc <= Math.PI + 1e-9) continue;
        if (!sameAxis(s.axis, h.axis)) continue;
        // express both ranges on s's axis
        const shift = dot(sub(h.axis.point, s.axis.point), s.axis.direction);
        const sg = dot(h.axis.direction, s.axis.direction) > 0 ? 1 : -1;
        const hr: [number, number] = sg > 0 ? [h.range[0] + shift, h.range[1] + shift] : [shift - h.range[1], shift - h.range[0]];
        const lo = Math.max(s.range[0], hr[0]), hi = Math.min(s.range[1], hr[1]);
        if (hi - lo <= MIN_ENGAGEMENT) continue;
        const D = 2 * h.radius, d = 2 * s.radius;
        const c = D - d;
        const kind = fitKindOf(c);
        // A shaft larger than the hole is an interference fit only where the parts do overlap and the overlap is
        // thin against the radius (the same share as a guiding gap); otherwise the larger cylinder is another
        // surface of the part on the same axis (an outside diameter), not a shaft in this hole.
        if (kind === "interference" && (!interfering || -c / 2 > GUIDE_GAP_SHARE * h.radius)) continue;
        let role: ShaftInHole["role"] = "guide";
        if (kind === "clearance" && c / 2 > GUIDE_GAP_SHARE * s.radius) {
          const flush = Math.abs(s.range[0] - hr[0]) <= CONTACT_TOL && Math.abs(s.range[1] - hr[1]) <= CONTACT_TOL;
          const sRing = S.cylinders.some((x) => !x.convex && sameAxis(x.axis, s.axis) && x.radius < s.radius);
          const hRing = H.cylinders.some((x) => x.convex && sameAxis(x.axis, h.axis) && x.radius > h.radius);
          role = flush && sRing && hRing && cs.length === 0 ? "bearing" : "pass-through";
        }
        // axial stops from planar contacts along the axis
        const stop = { plus: false, minus: false };
        const dir = s.axis.direction;
        for (const ct of cs) {
          if (ct.kind !== "planar") continue;
          const nd = dot(ct.normal, dir);
          if (Math.abs(nd) < 1 - ANGLE_TOL) continue;
          // ct.normal is outward of the pair's first part; the second may move along it
          const shaftMayMove = is === ia ? mul(ct.normal, -1) : ct.normal;
          if (dot(shaftMayMove, dir) > 0) stop.minus = true;
          else stop.plus = true;
        }
        out.push({
          shaftPart: is,
          holePart: ih,
          axis: s.axis,
          shaftDiameter: d,
          holeDiameter: D,
          diametralClearance: c,
          radialClearance: c / 2,
          kind,
          engagedLength: hi - lo,
          engagedRange: [lo, hi],
          stop,
          role,
          fit: fitComparison(D, d),
        });
      }
    }
  return out;
}

export { boxesOverlap };
