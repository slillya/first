// Kernel side of the assembly analysis: per-part surface data, and the exact work on one candidate pair (common
// volume, fused-volume cross-check, minimum distance, touching faces within the contact tolerance, shafts in holes,
// tabs in slots, balls in sockets and cones in seats). The caller must have called setOC().
//
// The boolean common and the distance run on the part as given (raw). The face-merged copy (unified) is read only for
// its surfaces, and only when its volume equals the raw volume (ruling RA1).
import { cast, getOC, type Face, type Shape3D } from "replicad";
import { fitComparison, fitKindOf, guideLimitUm, pressLimitUm } from "./fitwording";
import { clearanceHoleNote, majorDiameterNote, threadDrawnPlain } from "./standards";
import {
  BORDERLINE_FACTOR,
  CONTAINED_SLACK,
  DIRECTION_TOL,
  MESH_ANGLE,
  MESH_SIZE_SHARE,
  PATCH_SAMPLES_PER_EDGE,
  UNIFY_VOLUME_SHARE,
  VOLUME_MATCH_SHARE,
  VOLUME_NOISE_SHARE,
  type Tolerances,
} from "./tolerances";
import type { Axis, Borderline, Box3, Contact, CylindricalContact, Distance, PlanarContact, ShaftInHole, SurfaceContact, Vec3, WidthFit } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type OC = any;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => mul(a, 1 / len(a));
const r6 = (x: number) => Number(x.toPrecision(6)).toString();

export interface PlaneData {
  normal: Vec3; // outward
  offset: number; // normal . x on the plane
  centroid: Vec3;
}

export interface CylData {
  axis: Axis; // canonical: direction sign fixed, point nearest the origin
  radius: number;
  convex: boolean;
  /** Axial range along axis.direction measured from axis.point */
  range: [number, number];
  arc: number; // radians covered
}

/** A surface of revolution read by sampling (sphere, cone, torus). */
export interface RevData {
  axis: Axis;
  convex: boolean;
  /** sphere */
  centre?: Vec3;
  radius?: number;
  /** cone: apex and half-angle */
  apex?: Vec3;
  halfAngle?: number;
  /** torus: centre on the axis, major and minor radius */
  major?: number;
  minor?: number;
}

export interface FaceData {
  face: Face;
  kind: "plane" | "cylinder" | "sphere" | "cone" | "torus" | "other";
  bbox: Box3;
  size: number;
  plane?: PlaneData;
  cyl?: CylData;
  rev?: RevData;
}

/** Cylindrical faces of one part on the same surface (split halves, stacked pieces) merged. */
export interface CylFeature {
  axis: Axis;
  radius: number;
  convex: boolean;
  range: [number, number];
  arc: number;
  faces: number[];
  bbox: Box3;
}

export interface PartGeom {
  /** The part as given: booleans and distances run on it */
  raw: Shape3D;
  /** The shape whose faces are read (the face-merged copy when its volume agrees, else the raw part) */
  shape: Shape3D;
  volume: number;
  area: number;
  centroid: Vec3;
  bbox: Box3;
  faces: FaceData[];
  cylinders: CylFeature[];
  /** "solid", "face", "shell", "compound of 2 solids", ... */
  shapeKind: string;
  solids: number;
  /** Set when the face-merged copy was not used, with the reason */
  surfaceNote: string | null;
  /** Axes the part is a body of revolution about (its turn about them changes nothing) */
  roundAxes: Axis[];
  /** A single torus (a ring of round section): its data */
  ring: RevData | null;
}

const vec = (p: OC): Vec3 => [p.X(), p.Y(), p.Z()];

export function boxOf(shape: { boundingBox: { bounds: [number[], number[]] } }): Box3 {
  const [min, max] = shape.boundingBox.bounds;
  return { min: [min[0], min[1], min[2]], max: [max[0], max[1], max[2]] };
}

const diag = (b: Box3) => len(sub(b.max, b.min));

function canonicalAxis(p: Vec3, d0: Vec3): Axis {
  let d = unit(d0);
  const i = [0, 1, 2].reduce((best, k) => (Math.abs(d[k]) > Math.abs(d[best]) ? k : best), 0);
  if (d[i] < 0) d = mul(d, -1);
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

function lengthOf(shape: OC): number {
  const oc: OC = getOC();
  const p = new oc.GProp_GProps();
  try {
    oc.BRepGProp.LinearProperties(shape, p, false, false);
    return p.Mass() as number;
  } finally {
    p.delete();
  }
}

/** Circle through three points: centre, unit normal, radius (null when they are on a line). */
function circle3(a: Vec3, b: Vec3, c: Vec3): { centre: Vec3; normal: Vec3; radius: number } | null {
  const ab = sub(b, a), ac = sub(c, a);
  const n = cross(ab, ac);
  const n2 = dot(n, n);
  if (n2 === 0) return null;
  const centre = add(a, mul(add(mul(cross(n, ab), dot(ac, ac)), mul(cross(ac, n), dot(ab, ab))), 1 / (2 * n2)));
  return { centre, normal: unit(n), radius: len(sub(a, centre)) };
}

/** Circle through three points in a plane (x, y): centre and radius. */
function circle2(p: [number, number][]): { x: number; y: number; r: number } | null {
  const [[x1, y1], [x2, y2], [x3, y3]] = p;
  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
  if (d === 0) return null;
  const s1 = x1 * x1 + y1 * y1, s2 = x2 * x2 + y2 * y2, s3 = x3 * x3 + y3 * y3;
  const x = (s1 * (y2 - y3) + s2 * (y3 - y1) + s3 * (y1 - y2)) / d;
  const y = (s1 * (x3 - x2) + s2 * (x1 - x3) + s3 * (x2 - x1)) / d;
  return { x, y, r: Math.hypot(x1 - x, y1 - y) };
}

/** The u-circle of a surface of revolution at parameter v (three points across the face's u range). */
function uCircle(ad: OC, u0: number, u1: number, v: number) {
  const pts = [0, 1, 2].map((k) => {
    const P = ad.Value(u0 + ((u1 - u0) * (k + 0.5)) / 3, v);
    const x = vec(P);
    P.delete();
    return x;
  });
  return circle3(pts[0], pts[1], pts[2]);
}

function convexAt(face: Face, ad: OC, u: number, v: number, centreOf: (p: Vec3) => Vec3): boolean {
  const P = ad.Value(u, v);
  const pt = vec(P);
  P.delete();
  const n = face.normalAt(pt).toTuple() as Vec3;
  return dot(n, sub(pt, centreOf(pt))) > 0;
}

function faceData(face: Face): FaceData {
  const oc: OC = getOC();
  const bbox = boxOf(face as never);
  const size = diag(bbox);
  const t = face.geomType;
  const ad = new oc.BRepAdaptor_Surface(face.wrapped, true);
  try {
    const uv = face.UVBounds;
    const um = (uv.uMin + uv.uMax) / 2, vm = (uv.vMin + uv.vMax) / 2;
    if (t === "PLANE") {
      const n = unit(face.normalAt().toTuple() as Vec3);
      const pl = ad.Plane();
      const loc = pl.Location();
      const p = vec(loc);
      loc.delete();
      pl.delete();
      return { face, kind: "plane", bbox, size, plane: { normal: n, offset: dot(n, p), centroid: surfaceProps(face.wrapped).centroid } };
    }
    if (t === "CYLINDRE") {
      const cy = ad.Cylinder();
      const ax = cy.Axis();
      const lo = ax.Location(), di = ax.Direction();
      const loc = vec(lo), dir = vec(di);
      const radius = cy.Radius() as number;
      lo.delete(); di.delete(); ax.delete(); cy.delete();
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
      return { face, kind: "cylinder", bbox, size, cyl: { axis, radius, convex, range: [Math.min(a, b), Math.max(a, b)], arc: Math.min(2 * Math.PI, uv.uMax - uv.uMin) } };
    }
    if (t === "SPHERE") {
      const s = ad.Sphere();
      const L = s.Location();
      const centre = vec(L);
      const radius = s.Radius() as number;
      L.delete();
      s.delete();
      const convex = convexAt(face, ad, um, vm, () => centre);
      return { face, kind: "sphere", bbox, size, rev: { axis: { point: centre, direction: [0, 0, 1] }, centre, radius, convex } };
    }
    if (t === "CONE" || t === "TORUS") {
      // the binding has no gp_Cone or gp_Torus: read the surface from its u-circles (circles about the axis)
      // three distinct circles: a cone's ends, or for a torus points inside its v range (a whole torus has its two
      // ends on one circle)
      const vs = t === "CONE" ? [uv.vMin, vm, uv.vMax] : [0, 1, 2].map((k) => uv.vMin + ((uv.vMax - uv.vMin) * (2 * k + 1)) / 6);
      const cs = vs.map((v) => uCircle(ad, uv.uMin, uv.uMax, v));
      if (cs.some((c) => !c)) return { face, kind: "other", bbox, size };
      const [c0, c1, c2] = cs as { centre: Vec3; normal: Vec3; radius: number }[];
      const dir = c0.normal;
      const axis = canonicalAxis(c0.centre, dir);
      const h = (c: { centre: Vec3 }) => dot(sub(c.centre, axis.point), axis.direction);
      const centreOf = (p: Vec3) => add(axis.point, mul(axis.direction, dot(sub(p, axis.point), axis.direction)));
      const convex = convexAt(face, ad, um, vm, centreOf);
      if (t === "CONE") {
        const dh = h(c2) - h(c0), dr = c2.radius - c0.radius;
        if (dh === 0 || dr === 0) return { face, kind: "other", bbox, size };
        const halfAngle = Math.atan(Math.abs(dr / dh));
        const apexH = h(c0) - (c0.radius * dh) / dr;
        return { face, kind: "cone", bbox, size, rev: { axis, convex, apex: add(axis.point, mul(axis.direction, apexH)), halfAngle } };
      }
      const tube = circle2([c0, c1, c2].map((c) => [c.radius, h(c)] as [number, number]));
      if (!tube) return { face, kind: "other", bbox, size };
      return { face, kind: "torus", bbox, size, rev: { axis, convex, centre: add(axis.point, mul(axis.direction, tube.y)), major: tube.x, minor: tube.r } };
    }
    return { face, kind: "other", bbox, size };
  } finally {
    ad.delete();
  }
}

/** Two axes are one line within the contact tolerance over a length: offset and tilt times length both within it. */
export function sameAxis(a: Axis, b: Axis, tol: number, length: number): boolean {
  if (len(cross(a.direction, b.direction)) * Math.max(length, 0) > tol) return false;
  const d = sub(b.point, a.point);
  return len(sub(d, mul(a.direction, dot(d, a.direction)))) <= tol;
}

const unionBox = (a: Box3, b: Box3): Box3 => ({ min: [0, 1, 2].map((i) => Math.min(a.min[i], b.min[i])) as Vec3, max: [0, 1, 2].map((i) => Math.max(a.max[i], b.max[i])) as Vec3 });

function cylFeatures(faces: FaceData[], tol: number): CylFeature[] {
  const out: CylFeature[] = [];
  faces.forEach((f, i) => {
    if (!f.cyl) return;
    const c = f.cyl;
    const g = out.find((o) => o.convex === c.convex && Math.abs(o.radius - c.radius) <= tol && sameAxis(o.axis, c.axis, tol, o.range[1] - o.range[0] + c.range[1] - c.range[0]) && c.range[0] <= o.range[1] + tol && c.range[1] >= o.range[0] - tol);
    if (g) {
      const total = g.range[1] - g.range[0], l = c.range[1] - c.range[0];
      const lo = Math.min(g.range[0], c.range[0]), hi = Math.max(g.range[1], c.range[1]);
      // arc: length-weighted, capped at a full turn (two halves of one bore give a full turn)
      const same = Math.abs(g.range[0] - c.range[0]) <= tol && Math.abs(g.range[1] - c.range[1]) <= tol;
      g.arc = same ? Math.min(2 * Math.PI, g.arc + c.arc) : hi > lo ? (g.arc * total + c.arc * l) / (hi - lo) : g.arc;
      g.range = [lo, hi];
      g.faces.push(i);
      g.bbox = unionBox(g.bbox, f.bbox);
    } else out.push({ axis: c.axis, radius: c.radius, convex: c.convex, range: [...c.range], arc: c.arc, faces: [i], bbox: f.bbox });
  });
  return out;
}

function shapeKindOf(shape: Shape3D): { kind: string; solids: number } {
  const oc: OC = getOC();
  const E = oc.TopAbs_ShapeEnum;
  const t = shape.wrapped.ShapeType();
  const solids = ((shape as unknown as { solids?: Shape3D[] }).solids ?? []).length;
  if (t === E.TopAbs_SOLID) return { kind: "solid", solids: 1 };
  if (t === E.TopAbs_FACE) return { kind: "face", solids: 0 };
  if (t === E.TopAbs_SHELL) return { kind: "shell", solids: 0 };
  if (solids === 1) return { kind: "solid", solids };
  if (solids > 1) return { kind: `compound of ${solids} solids`, solids };
  return { kind: "compound with no solid", solids: 0 };
}

/** Axes about which the part is a body of revolution (every face a plane across the axis or a surface about it). */
function roundAxesOf(faces: FaceData[], tol: number): Axis[] {
  if (!faces.length || faces.some((f) => f.kind === "other")) return [];
  const revs = faces.filter((f) => f.kind !== "plane" && f.kind !== "sphere");
  const spheres = faces.filter((f) => f.kind === "sphere");
  if (!revs.length) {
    if (!spheres.length || faces.some((f) => f.kind === "plane")) return [];
    const c = spheres[0].rev!.centre!;
    if (!spheres.every((s) => len(sub(s.rev!.centre!, c)) <= tol)) return [];
    // a ball: round about every axis through its centre
    return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((d) => ({ point: c, direction: d as Vec3 }));
  }
  const ax = revs[0].cyl ? revs[0].cyl.axis : revs[0].rev!.axis;
  const onAxis = (p: Vec3) => len(sub(sub(p, ax.point), mul(ax.direction, dot(sub(p, ax.point), ax.direction)))) <= tol;
  for (const f of faces) {
    if (f.kind === "plane") {
      if (len(cross(f.plane!.normal, ax.direction)) > DIRECTION_TOL) return [];
    } else if (f.kind === "sphere") {
      if (!onAxis(f.rev!.centre!)) return [];
    } else {
      const a = f.cyl ? f.cyl.axis : f.rev!.axis;
      if (len(cross(a.direction, ax.direction)) > DIRECTION_TOL || !onAxis(a.point)) return [];
    }
  }
  return [ax];
}

export function partGeom(raw: Shape3D, unifiedCopy: Shape3D | null, tol: Tolerances): PartGeom {
  const { volume, centroid } = massProps(raw.wrapped);
  const { area } = surfaceProps(raw.wrapped);
  const { kind, solids } = shapeKindOf(raw);
  let shape = raw;
  let surfaceNote: string | null = null;
  if (unifiedCopy && unifiedCopy !== raw) {
    const vu = massProps(unifiedCopy.wrapped).volume;
    if (Math.abs(vu - volume) <= UNIFY_VOLUME_SHARE * Math.abs(volume)) shape = unifiedCopy;
    else surfaceNote = `the face-merged copy has volume ${r6(vu)} mm3 against ${r6(volume)} mm3 as given: surfaces read from the part as given`;
  }
  const faces = shape.faces.map(faceData);
  const tori = faces.filter((f) => f.kind === "torus");
  const ring = tori.length && tori.length === faces.length && tori.every((t) => sameAxis(t.rev!.axis, tori[0].rev!.axis, tol.contact, 0) && Math.abs(t.rev!.major! - tori[0].rev!.major!) <= tol.contact && Math.abs(t.rev!.minor! - tori[0].rev!.minor!) <= tol.contact) ? tori[0].rev! : null;
  return { raw, shape, volume, area, centroid, bbox: boxOf(raw as never), faces, cylinders: cylFeatures(faces, tol.contact), shapeKind: kind, solids, surfaceNote, roundAxes: roundAxesOf(faces, tol.contact), ring };
}

export const boxesOverlap = (a: Box3, b: Box3, m: number) => [0, 1, 2].every((i) => a.min[i] <= b.max[i] + m && b.min[i] <= a.max[i] + m);

// ---------------------------------------------------------------------------------------------------------
// One pair: overlap

export interface Overlap {
  volume: number;
  area: number;
  depth: number;
  bbox: Box3 | null;
  centroid: Vec3 | null;
  containedPart: number | null;
  note?: string;
}

/** The common solid of two parts as given: null when there is none (or only integration noise). Throws when the boolean fails. */
export function commonOverlap(a: PartGeom, b: PartGeom, ia: number, ib: number): Overlap | null {
  const common = a.raw.intersect(b.raw);
  try {
    const solids = (common as unknown as { solids?: Shape3D[] }).solids ?? [];
    if (!solids.length) return null;
    const { volume, centroid } = massProps(common.wrapped);
    if (!(volume > VOLUME_NOISE_SHARE * (Math.abs(a.volume) + Math.abs(b.volume)))) return null;
    const { area } = surfaceProps(common.wrapped);
    let containedPart: number | null = null;
    if (volume >= (1 - CONTAINED_SLACK) * a.volume) containedPart = ia;
    else if (volume >= (1 - CONTAINED_SLACK) * b.volume) containedPart = ib;
    return { volume, area, depth: (2 * volume) / area, bbox: boxOf(common as never), centroid, containedPart };
  } finally {
    common.delete();
  }
}

/**
 * Cross-check by volumes when the common gives nothing: V(A) + V(B) - V(A fused with B), and the overlap's surface
 * area as S(A) + S(B) - S(A fused with B) (a face the two share counts twice there, so the depth 2 V / A is never
 * overstated). Null when the fuse shows no overlap; throws when the fuse fails.
 */
export function fusedOverlap(a: PartGeom, b: PartGeom): Overlap | null {
  const fused = a.raw.fuse(b.raw);
  try {
    const vf = massProps(fused.wrapped).volume;
    const sf = surfaceProps(fused.wrapped).area;
    const volume = a.volume + b.volume - vf;
    if (!(volume > VOLUME_NOISE_SHARE * (Math.abs(a.volume) + Math.abs(b.volume)))) return null;
    const area = a.area + b.area - sf;
    return { volume, area, depth: area > 0 ? (2 * volume) / area : Infinity, bbox: null, centroid: null, containedPart: null, note: "the common solid could not be built: volume from V(A) + V(B) - V(A fused with B), so there is no box or centroid" };
  } finally {
    fused.delete();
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
    d.LoadS1(a.raw.wrapped);
    d.LoadS2(b.raw.wrapped);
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

// ---------------------------------------------------------------------------------------------------------
// One pair: touching faces

interface Patch {
  area: number;
  centroid: Vec3;
  outline: Vec3[];
  width: number;
}

/** Common of two faces lying on one surface (fb already moved onto fa's surface when needed). */
function facePatch(fa: Face, fb: Face): Patch | null {
  const oc: OC = getOC();
  const pr = new oc.Message_ProgressRange();
  const op = new oc.BRepAlgoAPI_Common(fa.wrapped, fb.wrapped, pr);
  try {
    if (!op.IsDone()) return null;
    const res = op.Shape();
    const { area, centroid } = surfaceProps(res);
    if (!(area > 0)) return null;
    const perimeter = lengthOf(res);
    const shp = cast(res) as unknown as { edges: { pointAt(t: number): { toTuple(): number[] } }[] };
    const outline: Vec3[] = [];
    for (const e of shp.edges) for (let k = 0; k < PATCH_SAMPLES_PER_EDGE; k++) outline.push(e.pointAt(k / PATCH_SAMPLES_PER_EDGE).toTuple() as Vec3);
    return { area, centroid, outline, width: perimeter > 0 ? (2 * area) / perimeter : 0 };
  } finally {
    op.delete();
    pr.delete();
  }
}

/** fb turned and moved so that it lies in fa's plane (fb's normal made opposite to fa's), about fb's centroid. */
function ontoPlane(fb: Face, nA: Vec3, offA: number, nB: Vec3, cB: Vec3): Face {
  let g = fb.clone() as Face;
  const target = mul(nA, -1);
  const ax = cross(nB, target);
  const s = len(ax);
  if (s > 0) g = g.rotate((Math.atan2(s, dot(nB, target)) * 180) / Math.PI, cB, unit(ax)) as unknown as Face;
  const d = offA - dot(nA, cB);
  if (d !== 0) g = g.translate(mul(nA, d)) as unknown as Face;
  return g;
}

export function borderline(out: Borderline[], what: string, value: number, threshold: number, below: string, above: string) {
  if (threshold > 0 && value >= threshold / BORDERLINE_FACTOR && value <= threshold * BORDERLINE_FACTOR)
    out.push({ what, value, threshold, side: value <= threshold ? below : above });
}

/** Thrown by a step's check when the pair's time limit has passed: the step stops and is reported as not run in full. */
export class PairTimeout extends Error {}

export interface TouchResult {
  contacts: Contact[];
  /** Face pairs that touch over a patch too narrow to be a contact */
  narrow: string[];
}

/** Opposed planes within the contact tolerance (either side of zero), coaxial cylinders, spheres and cones that coincide. */
export function touchingFaces(a: PartGeom, b: PartGeom, ia: number, ib: number, tol: Tolerances, bl: Borderline[], check: () => void = () => {}): TouchResult {
  const planar: PlanarContact[] = [];
  const cyl: CylindricalContact[] = [];
  const surf: SurfaceContact[] = [];
  const narrow: string[] = [];
  const reach = BORDERLINE_FACTOR * tol.contact;
  for (const fa of a.faces) {
    check();
    if (fa.kind === "other" || fa.kind === "torus") continue;
    for (const fb of b.faces) {
      if (fb.kind !== fa.kind || !boxesOverlap(fa.bbox, fb.bbox, reach)) continue;
      if (fa.plane && fb.plane) {
        const na = fa.plane.normal, nb = fb.plane.normal;
        if (dot(na, nb) >= 0) continue;
        const size = Math.max(fa.size, fb.size);
        if (len(cross(na, nb)) * size > tol.contact) continue;
        // gap: plane b's position along na less plane a's (positive: apart)
        const gap = dot(na, fb.plane.centroid) - fa.plane.offset;
        if (Math.abs(gap) > reach) continue;
        if (Math.abs(gap) > tol.contact) {
          borderline(bl, "plane gap (mm)", Math.abs(gap), tol.contact, "touching", "apart");
          continue;
        }
        const moved = ontoPlane(fb.face, na, fa.plane.offset, nb, fb.plane.centroid);
        let c: Patch | null;
        try {
          c = facePatch(fa.face, moved);
        } finally {
          moved.delete();
        }
        if (!c) continue;
        if (Math.abs(gap) > 0) borderline(bl, "plane gap (mm)", Math.abs(gap), tol.contact, "touching", "apart");
        borderline(bl, "contact patch width 2A/P (mm)", c.width, tol.patchWidth, "a line or a point", "a patch");
        if (!(c.width > tol.patchWidth)) {
          narrow.push(`planar faces over a patch ${r6(c.width)} mm wide (area ${r6(c.area)} mm2), no wider than the contact tolerance`);
          continue;
        }
        const g = planar.find((p) => dot(p.normal, na) > 1 - DIRECTION_TOL && Math.abs(dot(p.normal, sub(p.point, c!.centroid))) <= tol.contact);
        if (g) {
          const A = g.area + c.area;
          g.point = add(mul(g.point, g.area / A), mul(c.centroid, c.area / A));
          g.area = A;
          g.outline.push(...c.outline);
        } else planar.push({ kind: "planar", normal: na, point: c.centroid, area: c.area, gap, outline: c.outline });
      } else if (fa.cyl && fb.cyl) {
        if (fa.cyl.convex === fb.cyl.convex) continue;
        const dr = Math.abs(fa.cyl.radius - fb.cyl.radius);
        if (2 * dr > tol.sizeOnSize) continue;
        const L = Math.max(fa.cyl.range[1] - fa.cyl.range[0], fb.cyl.range[1] - fb.cyl.range[0]);
        if (!sameAxis(fa.cyl.axis, fb.cyl.axis, tol.contact, L)) continue;
        let areaBasis = "common of the two faces";
        let area = facePatch(fa.face, fb.face)?.area ?? 0;
        if (!(area > 0)) {
          // radii agree within size on size but differ: the faces' areas over their common length (arcs assumed to overlap)
          const lo = Math.max(fa.cyl.range[0], fb.cyl.range[0]), hi = Math.min(fa.cyl.range[1], fb.cyl.range[1]);
          if (!(hi - lo > tol.engagement)) continue;
          const share = (f: FaceData) => surfaceProps(f.face.wrapped).area * ((hi - lo) / (f.cyl!.range[1] - f.cyl!.range[0]));
          area = Math.min(share(fa), share(fb));
          areaBasis = "radii differ within size on size: the smaller face area over the common length (the arcs are taken to overlap)";
        }
        const shaft = fa.cyl.convex ? ia : ib;
        const r = (fa.cyl.radius + fb.cyl.radius) / 2;
        const g = cyl.find((x) => x.shaft === shaft && sameAxis(x.axis, fa.cyl!.axis, tol.contact, L) && Math.abs(x.radius - r) <= tol.contact);
        if (g) g.area += area;
        else cyl.push({ kind: "cylindrical", axis: fa.cyl.axis, radius: r, area, shaft, areaBasis });
      } else if (fa.rev && fb.rev) {
        if (fa.rev.convex === fb.rev.convex) continue;
        let kind: "spherical" | "conical";
        if (fa.kind === "sphere") {
          if (len(sub(fa.rev.centre!, fb.rev.centre!)) > tol.contact || 2 * Math.abs(fa.rev.radius! - fb.rev.radius!) > tol.sizeOnSize) continue;
          kind = "spherical";
        } else {
          const slant = Math.max(fa.size, fb.size);
          if (!sameAxis(fa.rev.axis, fb.rev.axis, tol.contact, slant)) continue;
          if (Math.abs(fa.rev.halfAngle! - fb.rev.halfAngle!) * slant > tol.contact || len(sub(fa.rev.apex!, fb.rev.apex!)) * Math.sin(fa.rev.halfAngle!) > tol.contact) continue;
          kind = "conical";
        }
        const c = facePatch(fa.face, fb.face);
        if (!c || !(c.width > tol.patchWidth)) continue;
        // sample the patch: its outline and the vertices of a coarse mesh of the smaller face, normals of a's face
        const small = surfaceProps(fa.face.wrapped).area <= surfaceProps(fb.face.wrapped).area ? fa.face : fb.face;
        const mesh = (small as unknown as { mesh(o: object): { vertices: number[] } }).mesh({ tolerance: MESH_SIZE_SHARE * Math.max(small === fa.face ? fa.size : fb.size, tol.contact), angularTolerance: MESH_ANGLE });
        const pts: Vec3[] = [...c.outline];
        for (let k = 0; k + 2 < mesh.vertices.length; k += 3) pts.push([mesh.vertices[k], mesh.vertices[k + 1], mesh.vertices[k + 2]]);
        const samples = pts.map((p) => ({ point: p, normal: unit(fa.face.normalAt(p).toTuple() as Vec3) }));
        surf.push({
          kind,
          centre: kind === "spherical" ? fa.rev.centre : undefined,
          radius: kind === "spherical" ? (fa.rev.radius! + fb.rev.radius!) / 2 : undefined,
          axis: kind === "conical" ? fa.rev.axis : undefined,
          halfAngle: kind === "conical" ? fa.rev.halfAngle : undefined,
          area: c.area,
          inner: fa.rev.convex ? ia : ib,
          samples,
        });
      }
    }
  }
  return { contacts: [...planar, ...cyl, ...surf], narrow };
}

// ---------------------------------------------------------------------------------------------------------
// One pair: shafts in holes (ruling RA4) and tabs in slots (RA8)

export interface Hint {
  part: number;
  role: "threaded-fastener" | "pin" | "press-fit";
}

/** What one hint did to one fit (ruling A3). */
export interface HintEvent {
  /** Index of the hint in the caller's list */
  hint: number;
  outcome: "applied" | "overruled" | "not-applicable";
  text: string;
}

/** Every cylinder of one part whose axis lies inside a hole of the other over their common length, both ways. */
/** Area common to two discs of radii r and R whose centres are e apart. */
export function lens(r: number, R: number, e: number): number {
  if (e >= r + R) return 0;
  if (e <= Math.abs(R - r)) return Math.PI * Math.min(r, R) ** 2;
  const a = Math.acos(Math.min(1, Math.max(-1, (e * e + r * r - R * R) / (2 * e * r))));
  const b = Math.acos(Math.min(1, Math.max(-1, (e * e + R * R - r * r) / (2 * e * R))));
  return r * r * (a - Math.sin(2 * a) / 2) + R * R * (b - Math.sin(2 * b) / 2);
}

/**
 * Shafts in holes (ruling RA4). overlapVolume is the measured overlap of the two parts (null: they do not overlap); a
 * pairing that, read as a fit, would overlap by more than that even at its smallest offset is not a fit (a wide
 * cylinder of one part against a small bore of the other) and is named in setAside instead.
 */
export function shaftsInHoles(a: PartGeom, b: PartGeom, ia: number, ib: number, cs: Contact[], overlapVolume: number | null, tol: Tolerances, hints: Hint[], bl: Borderline[], setAside: string[] = [], check: () => void = () => {}, hintLog: HintEvent[] = [], names: string[] = []): ShaftInHole[] {
  const out: ShaftInHole[] = [];
  const pairs: [PartGeom, number, PartGeom, number][] = [[a, ia, b, ib], [b, ib, a, ia]];
  const nm = (i: number) => names[i] ?? `part ${i}`;
  for (const [S, is, H, ih] of pairs)
    for (const s of S.cylinders) {
      check();
      if (!s.convex) continue;
      for (const h of H.cylinders) {
        if (h.convex || h.arc <= Math.PI || !boxesOverlap(s.bbox, h.bbox, tol.contact)) continue;
        const dh = h.axis.direction, ph = h.axis.point;
        const cosT = dot(s.axis.direction, dh);
        if (cosT === 0) continue;
        const ds = cosT > 0 ? s.axis.direction : mul(s.axis.direction, -1);
        // the shaft's ends on the hole's axis
        const ends = s.range.map((t) => dot(sub(add(s.axis.point, mul(s.axis.direction, t)), ph), dh));
        const lo = Math.max(Math.min(...ends), h.range[0]), hi = Math.min(Math.max(...ends), h.range[1]);
        if (!(hi - lo > tol.engagement)) continue;
        // the shaft's axis at hole parameters lo and hi: its offset from the hole's axis
        const offsetAt = (t: number) => {
          const tau = (t - dot(sub(s.axis.point, ph), dh)) / Math.abs(cosT);
          const X = add(s.axis.point, mul(ds, tau));
          const rel = sub(X, ph);
          return sub(rel, mul(dh, dot(rel, dh)));
        };
        const v0 = offsetAt(lo), v1 = offsetAt(hi);
        const e0 = len(v0), e1 = len(v1);
        // smallest offset over the engagement (the shaft's axis may cross the hole's)
        const dv = sub(v1, v0), dd = dot(dv, dv);
        const eMin = dd > 0 ? len(add(v0, mul(dv, Math.min(1, Math.max(0, -dot(v0, dv) / dd))))) : e0;
        if (!(e0 < h.radius && e1 < h.radius)) continue;
        const D = 2 * h.radius, d = 2 * s.radius;
        const c = D - d;
        const kind = fitKindOf(c, tol.sizeOnSize);
        borderline(bl, "diametral clearance against size on size (mm)", Math.abs(c), tol.sizeOnSize, "size on size", kind);
        if (kind === "interference" && overlapVolume === null) continue;
        const ecc = Math.max(e0, e1);
        const tilt = Math.acos(Math.min(1, Math.abs(cosT)));
        const smallestGap = c / 2 - ecc;
        if (smallestGap < -tol.contact) {
          const need = (Math.PI * s.radius ** 2 - lens(s.radius, h.radius, eMin)) * (hi - lo);
          if (overlapVolume === null || need > overlapVolume * (1 + VOLUME_MATCH_SHARE)) {
            setAside.push(`cylinders d ${r6(d)} mm and D ${r6(D)} mm (parts ${is} and ${ih}) not read as a fit: as a fit they would overlap by at least ${r6(need)} mm3, ${overlapVolume === null ? "the parts do not overlap" : `the parts overlap by ${r6(overlapVolume)} mm3`}`);
            continue;
          }
        }
        const notes: string[] = [];
        let role: ShaftInHole["role"] = "guide";
        let guide: number | null = null, press: number | null = null;
        let decided: ShaftInHole["decided"] = null;
        if (kind === "clearance") {
          guide = guideLimitUm(D, d);
          if (guide === null) {
            role = "not-classified";
            notes.push(`clearance fit at ${r6(D)} mm: outside the size range of the ISO 286 tables, so whether it locates is not classified`);
          } else {
            borderline(bl, "diametral clearance against the guide limit H11/c11 (um)", c * 1000, guide, "guides", "does not locate");
            if (c * 1000 > guide) {
              const flush = Math.abs(s.range[0] - h.range[0]) <= tol.contact && Math.abs(s.range[1] - h.range[1]) <= tol.contact && sameAxis(s.axis, h.axis, tol.contact, hi - lo);
              const sRing = S.cylinders.some((x) => !x.convex && sameAxis(x.axis, s.axis, tol.contact, 0) && x.radius < s.radius);
              const hRing = H.cylinders.some((x) => x.convex && sameAxis(x.axis, h.axis, tol.contact, 0) && x.radius > h.radius);
              role = flush && sRing && hRing && cs.length === 0 ? "bearing" : "pass-through";
              if (role === "pass-through") notes.push(`clearance ${r6(c)} mm is above the largest clearance of H11/c11 at this size (${guide} um): not located within +/- ${r6(c / 2)} mm`);
            }
          }
          const ch = clearanceHoleNote(D, d, tol.sizeOnSize);
          if (ch) notes.push(ch);
        } else {
          const thread = kind === "interference" ? threadDrawnPlain(D, d, tol.sizeOnSize) : null;
          press = pressLimitUm(D, d);
          if (thread) decided = { by: "thread drawn plain", holds: "fixed", text: thread.text };
          else if (kind === "interference") {
            if (press !== null) borderline(bl, "interference against the largest preferred interference (um)", -c * 1000, press, "press fit", "beyond press fits");
            if (press !== null && -c * 1000 <= press) decided = { by: "press fit as modelled", holds: "fixed", text: `press fit as modelled: interference ${r6(-c * 1000)} um, within the largest interference of the preferred fits at this size (${press} um)` };
            else notes.push(press === null ? `interference ${r6(-c)} mm at ${r6(D)} mm: outside the ISO 286 tables` : `interference ${r6(-c * 1000)} um exceeds the largest interference of the preferred fits at this size (${press} um) and matches no thread drawn plain`);
          } else {
            const md = majorDiameterNote(D);
            if (md) notes.push(md);
          }
        }
        // the caller's hint on the shaft's part, else on the hole's part (ruling A3: every hint is answered)
        const hi_ = hints.findIndex((x) => x.part === is) >= 0 ? hints.findIndex((x) => x.part === is) : hints.findIndex((x) => x.part === ih);
        if (hi_ >= 0) {
          const hint = hints[hi_];
          const fitText = `${nm(is)} (d ${r6(d)} mm) in ${nm(ih)} (D ${r6(D)} mm)`;
          const log = (outcome: HintEvent["outcome"], text: string) => hintLog.push({ hint: hi_, outcome, text: `${fitText}: ${text}` });
          const by = `${hint.role} by the caller's hint (on ${nm(hint.part)})`;
          if (hint.role === "pin") {
            if (kind === "interference") log("overruled", `the pin is ${r6(-c)} mm larger than its hole: it cannot turn in it${decided ? `; ${decided.text}` : ""}`);
            else if (kind === "size-on-size") {
              decided = { by: "caller's hint", holds: "joint", text: by };
              log("applied", "size on size, read as a pin that turns and slides");
            } else log("applied", `a clearance of ${r6(c)} mm: it turns and slides, as a pin does`);
          } else if (hint.role === "press-fit") {
            if (kind === "clearance") log("overruled", `a press fit needs interference: the shaft is ${r6(c)} mm smaller than its hole`);
            else if (decided) log("applied", `agrees with the geometry: ${decided.text}`);
            else {
              decided = { by: "caller's hint", holds: "fixed", text: by };
              log("applied", kind === "size-on-size" ? "size on size, read as pressed: holds" : `an interference of ${r6(-c)} mm, read as pressed: holds`);
            }
          } else if (kind === "clearance") log("not-applicable", `a clearance of ${r6(c)} mm: a thread does not engage this hole (a bolt passing through it engages a nut or a tapped hole elsewhere)`);
          else if (decided) log("applied", `agrees with the geometry: ${decided.text}`);
          else {
            decided = { by: "caller's hint", holds: "fixed", text: by };
            log("applied", kind === "size-on-size" ? "size on size, read as threaded: holds" : `an interference of ${r6(-c)} mm, read as a thread drawn plain: holds`);
          }
        }
        if (kind !== "interference" && smallestGap < -tol.contact) notes.push(`drawn off axis: the shaft overlaps the wall by ${r6(-smallestGap)} mm on one side (axis offset ${r6(ecc)} mm, tilt ${r6((tilt * 180) / Math.PI)} deg)`);
        else if (kind === "clearance" && ecc > tol.contact) notes.push(`sits off centre: axis offset ${r6(ecc)} mm, tilt ${r6((tilt * 180) / Math.PI)} deg, smallest gap ${r6(Math.max(0, smallestGap))} mm${smallestGap <= tol.contact ? " (it rests on the wall)" : ""}`);
        const stop = { plus: false, minus: false };
        for (const ct of cs) {
          if (ct.kind !== "planar") continue;
          const nd = dot(ct.normal, dh);
          if (Math.abs(nd) < 1 - DIRECTION_TOL) continue;
          // ct.normal is outward of the pair's first part; the second may move along it
          const shaftMayMove = is === ia ? mul(ct.normal, -1) : ct.normal;
          if (dot(shaftMayMove, dh) > 0) stop.minus = true;
          else stop.plus = true;
        }
        out.push({
          shaftPart: is,
          holePart: ih,
          axis: h.axis,
          shaftDiameter: d,
          holeDiameter: D,
          diametralClearance: c,
          radialClearance: c / 2,
          kind,
          engagedLength: hi - lo,
          engagedRange: [lo, hi],
          eccentricity: ecc,
          tilt,
          smallestGap,
          stop,
          role,
          guideLimitUm: guide,
          pressLimitUm: press,
          fit: fitComparison(D, d, tol.sizeOnSize),
          decided,
          notes,
        });
      }
    }
  return out;
}

/** Two opposite faces of one part between two facing faces of the other, both ways (ruling RA8). */
export function tabsInSlots(a: PartGeom, b: PartGeom, ia: number, ib: number, tol: Tolerances, bl: Borderline[], check: () => void = () => {}): WidthFit[] {
  const out: WidthFit[] = [];
  const planes = (g: PartGeom) => g.faces.filter((f) => f.plane);
  for (const [T, it, S, is] of [[a, ia, b, ib], [b, ib, a, ia]] as [PartGeom, number, PartGeom, number][]) {
    // slot walls are not filtered by the tab's box: a wall with guiding play lies outside it (the checks below place the tab between the walls)
    const sp = planes(S);
    const tp = planes(T).filter((f) => boxesOverlap(f.bbox, S.bbox, tol.contact));
    // slot: s1 faces -n at p1, s2 faces +n at p2 < p1 (outward normals point into the slot)
    for (const s1 of sp) {
      check();
      for (const s2 of sp) {
        const n = mul(s1.plane!.normal, -1);
        if (dot(s2.plane!.normal, n) < 1 - DIRECTION_TOL || len(cross(s2.plane!.normal, n)) * Math.max(s1.size, s2.size) > tol.contact) continue;
        const p1 = dot(n, s1.plane!.centroid), p2 = dot(n, s2.plane!.centroid);
        if (!(p1 > p2)) continue;
        const ws = p1 - p2;
        // tab: t1 faces +n at o1, t2 faces -n at o2 < o1, inside the slot
        for (const t1 of tp) {
          if (dot(t1.plane!.normal, n) < 1 - DIRECTION_TOL || len(cross(t1.plane!.normal, n)) * Math.max(t1.size, s1.size) > tol.contact) continue;
          const o1 = dot(n, t1.plane!.centroid);
          if (o1 > p1 + tol.contact || o1 <= p2) continue;
          for (const t2 of tp) {
            if (dot(t2.plane!.normal, n) > -1 + DIRECTION_TOL || len(cross(t2.plane!.normal, n)) * Math.max(t2.size, s2.size) > tol.contact) continue;
            const o2 = dot(n, t2.plane!.centroid);
            if (o2 < p2 - tol.contact || !(o2 < o1)) continue;
            const wt = o1 - o2;
            const c = ws - wt;
            // both sides touching: the two planar contacts hold it already
            if (p1 - o1 <= tol.contact && o2 - p2 <= tol.contact) continue;
            if (!(c > tol.sizeOnSize)) continue;
            // the same slot is met again with its walls swapped (normal reversed)
            if (out.some((w) => w.tabPart === it && Math.abs(dot(w.normal, n)) > 1 - DIRECTION_TOL && Math.abs(w.slotWidth - ws) <= tol.dedupe && Math.abs(w.tabWidth - wt) <= tol.dedupe)) continue;
            const pa = projectedPatch(s1, t1), pb = projectedPatch(s2, t2);
            if (!pa || !pb || !(pa.width > tol.patchWidth) || !(pb.width > tol.patchWidth)) continue;
            const guide = guideLimitUm(ws, wt);
            let role: WidthFit["role"] = "guide";
            if (guide === null) role = "not-classified";
            else {
              borderline(bl, "width clearance against the guide limit H11/c11 (um)", c * 1000, guide, "guides", "does not locate");
              if (c * 1000 > guide) role = "pass-through";
            }
            out.push({ tabPart: it, slotPart: is, normal: n, tabWidth: wt, slotWidth: ws, clearance: c, role, guideLimitUm: guide, fit: fitComparison(ws, wt, tol.sizeOnSize, "width"), outline: [...pa.outline, ...pb.outline] });
          }
        }
      }
    }
  }
  return out;
}

/** Overlap of face t projected onto the plane of face s (t's normal is opposite to s's). */
function projectedPatch(s: FaceData, t: FaceData): Patch | null {
  const moved = ontoPlane(t.face, s.plane!.normal, s.plane!.offset, t.plane!.normal, t.plane!.centroid);
  try {
    return facePatch(s.face, moved);
  } finally {
    moved.delete();
  }
}

/**
 * A ball in a socket drawn larger than the socket (ruling A9): a convex sphere of one part and a concave sphere of the
 * other on one centre (within the contact tolerance), the convex one larger. Its radial depth is the difference of the
 * radii, when the overlap is no larger than the whole shell between the two spheres.
 */
export function socketDepth(a: PartGeom, b: PartGeom, overlapVolume: number, tol: Tolerances): { depth: number; text: string } | null {
  for (const [P, Q] of [[a, b], [b, a]] as [PartGeom, PartGeom][])
    for (const fp of P.faces) {
      if (fp.kind !== "sphere" || !fp.rev!.convex) continue;
      for (const fq of Q.faces) {
        if (fq.kind !== "sphere" || fq.rev!.convex) continue;
        if (len(sub(fp.rev!.centre!, fq.rev!.centre!)) > tol.contact) continue;
        const R = fp.rev!.radius!, r = fq.rev!.radius!;
        if (!(R - r > tol.contact)) continue;
        const shell = ((4 * Math.PI) / 3) * (R ** 3 - r ** 3);
        if (overlapVolume > shell * (1 + VOLUME_MATCH_SHARE)) continue;
        return { depth: R - r, text: `ball radius ${r6(R)} mm less socket radius ${r6(r)} mm on one centre (the overlap's thickness across the wall)` };
      }
    }
  return null;
}

/** A ring of round section (a single torus) against the other part: its squeeze by a coaxial cylinder, when exact. */
export function ringSqueeze(ring: RevData, other: PartGeom, tol: Tolerances): { text: string; evidence: string } {
  const R = ring.major!, r = ring.minor!;
  const hits: string[] = [];
  let total = 0;
  for (const c of other.cylinders) {
    if (!sameAxis(c.axis, ring.axis, tol.contact, 0)) continue;
    const at = dot(sub(ring.centre!, c.axis.point), c.axis.direction);
    if (at < c.range[0] || at > c.range[1]) continue;
    const s = c.convex ? c.radius - (R - r) : R + r - c.radius;
    if (s > tol.contact && s < 2 * r) {
      hits.push(`${c.convex ? "a cylinder" : "a bore"} of radius ${r6(c.radius)} mm presses ${r6(s)} mm into it`);
      total += s;
    }
  }
  const evidence = `a single toroidal surface: tube radius ${r6(r)} mm about a circle of radius ${r6(R)} mm`;
  if (!hits.length) return { text: "a ring of round section drawn free: if it is an elastomer seal, the overlap is its squeeze", evidence };
  return { text: `a ring of round section drawn free: if it is an elastomer seal, this is its squeeze: ${hits.join("; ")}, ${r6(total)} mm of its ${r6(2 * r)} mm section from this part (${r6((100 * total) / (2 * r))} percent)`, evidence };
}
