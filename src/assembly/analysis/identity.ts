// The one place the assembly analysis touches part identity (src/identity, read-only), through its public barrel only
// (src/identity/index.ts): bodyOfMesh, keysAgree, compare, samePart and displayCode (ruling A10). The face merge used
// to read surfaces is the assembly's own (ShapeUpgrade_UnifySameDomain, checked below and in partGeom).
//
// Grouping repeated parts, cheapest test first:
// 1. exact volumes (already measured for every part): parts whose volumes differ by more than the mesh key could
//    carry are in no group together, and are never meshed;
// 2. the identity package's keys (from a mesh of the part): parts whose keys disagree are different parts;
// 3. where the keys agree they leave a doubt (a key does not see handedness, nor changes below its window): a member
//    that is a translate of the group's reference is confirmed on the exact faces (every face of the reference, moved
//    by the difference of the centroids, matches a face of the member); any other member is confirmed by the identity
//    comparison (an alignment of the two meshes), which also gives its rotation.
import { cast, getOC, type Shape3D } from "replicad";
import { bodyOfMesh, compare, displayCode, keysAgree, samePart, type Body } from "../../identity";
import type { PartGeom } from "./geometry";
import { IDENTITY_MESH_SHARE, IDENTITY_RESOLUTION_MIN, IDENTITY_RESOLUTION_SHARE, MESH_ANGLE, UNIFY_TOL_GROWTH, type Tolerances } from "./tolerances";
import type { InstanceGroup, Placement, Vec3 } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type OC = any;

/** Largest tolerance carried by the faces and edges of a shape (how far its pieces may disagree), mm. */
function shapeTolerance(shape: Shape3D): number {
  const oc: OC = getOC();
  let t = 0;
  for (const f of shape.faces) t = Math.max(t, oc.BRep_Tool.Tolerance(f.wrapped));
  for (const e of shape.edges) t = Math.max(t, oc.BRep_Tool.Tolerance(e.wrapped));
  return t;
}

function unify(shape: Shape3D, edges: boolean): Shape3D {
  const oc: OC = getOC();
  const u = new oc.ShapeUpgrade_UnifySameDomain(shape.wrapped, edges, true, false);
  try {
    u.Build();
    return cast(u.Shape()) as Shape3D;
  } finally {
    u.delete();
  }
}

/**
 * Faces (and edges) on one underlying surface merged, for reading surfaces: exporters split faces differently. A merge
 * that raised the shape's tolerance more than UNIFY_TOL_GROWTH times (and beyond the contact tolerance) moved an edge
 * off its faces and is dropped (faces are merged without edges instead, and failing that the part is read as given);
 * partGeom then uses the copy only when its volume equals the part's.
 */
export function unified(shape: Shape3D, tol: Tolerances): Shape3D {
  let limit = tol.contact;
  try {
    limit = Math.max(UNIFY_TOL_GROWTH * shapeTolerance(shape), tol.contact);
  } catch {
    return shape;
  }
  for (const edges of [true, false]) {
    let u: Shape3D;
    try {
      u = unify(shape, edges);
    } catch {
      continue;
    }
    if (shapeTolerance(u) <= limit) return u;
    u.delete();
  }
  return shape;
}

const IDENTITY: Placement = { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] };

export interface InstanceResult {
  groups: InstanceGroup[];
  groupOf: number[];
  placements: Placement[];
  codes: (string | null)[];
  /** How many parts were meshed for a key, and how many identity comparisons ran */
  work: { meshed: number; compared: number; byTranslation: number };
}

const diagOf = (g: PartGeom) => Math.hypot(g.bbox.max[0] - g.bbox.min[0], g.bbox.max[1] - g.bbox.min[1], g.bbox.max[2] - g.bbox.min[2]);

/**
 * The resolution at which two parts count as the same part: the identity package's counting default (compare.ts,
 * samePart), the larger of 0.05 mm and 0.2 percent of the part's diagonal. The key's mesh is made at a quarter of it,
 * so the resolution the comparison states (measured distance plus both accuracies) stays within it.
 */
const resolutionOf = (g: PartGeom) => Math.max(IDENTITY_RESOLUTION_MIN, IDENTITY_RESOLUTION_SHARE * diagOf(g));

/**
 * Every face of the reference, moved by t, matches a face of the member: same kind, the same box moved by t, and the
 * same surface (plane normal and centroid, cylinder axis, radius, range and arc), each within the contact tolerance.
 */
function translateOf(ref: PartGeom, m: PartGeom, t: Vec3, tol: number): boolean {
  if (ref.faces.length !== m.faces.length) return false;
  const near = (a: Vec3, b: Vec3, s = 1) => Math.abs(a[0] + s * t[0] - b[0]) <= tol && Math.abs(a[1] + s * t[1] - b[1]) <= tol && Math.abs(a[2] + s * t[2] - b[2]) <= tol;
  const same = (a: Vec3, b: Vec3) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol && Math.abs(a[2] - b[2]) <= tol;
  const used = new Array<boolean>(m.faces.length).fill(false);
  for (const f of ref.faces) {
    const k = m.faces.findIndex((g, i) => {
      if (used[i] || g.kind !== f.kind || !near(f.bbox.min, g.bbox.min) || !near(f.bbox.max, g.bbox.max)) return false;
      if (f.plane && g.plane) return same(f.plane.normal, g.plane.normal) && near(f.plane.centroid, g.plane.centroid);
      if (f.cyl && g.cyl) {
        // canonical axes: the point is the foot nearest the origin, so a translate moves it by t less its axial part
        const d = f.cyl.axis.direction;
        const ta = t[0] * d[0] + t[1] * d[1] + t[2] * d[2];
        const foot: Vec3 = [f.cyl.axis.point[0] + t[0] - ta * d[0], f.cyl.axis.point[1] + t[1] - ta * d[1], f.cyl.axis.point[2] + t[2] - ta * d[2]];
        return same(d, g.cyl.axis.direction) && same(foot, g.cyl.axis.point) && Math.abs(f.cyl.radius - g.cyl.radius) <= tol && Math.abs(f.cyl.range[0] + ta - g.cyl.range[0]) <= tol && Math.abs(f.cyl.range[1] + ta - g.cyl.range[1]) <= tol && Math.abs(f.cyl.arc - g.cyl.arc) <= tol / Math.max(f.cyl.radius, tol);
      }
      if (f.rev && g.rev) return f.rev.convex === g.rev.convex && (!f.rev.centre || !g.rev.centre || near(f.rev.centre, g.rev.centre)) && Math.abs((f.rev.radius ?? 0) - (g.rev.radius ?? 0)) <= tol;
      return f.kind === "other" ? false : true;
    });
    if (k < 0) return false;
    used[k] = true;
  }
  return true;
}

/** Group parts that are the same part (confirmed by geometry), with each member's placement relative to the first. */
export function instanceGroups(geoms: PartGeom[], tol: Tolerances): InstanceResult {
  const n = geoms.length;
  const groups: InstanceGroup[] = [];
  const groupOf = new Array<number>(n).fill(-1);
  const placements: Placement[] = geoms.map(() => IDENTITY);
  const codes: (string | null)[] = geoms.map(() => null);
  const work = { meshed: 0, compared: 0, byTranslation: 0 };
  // 1. volume windows: a mesh within c of the surface moves the volume by at most c times the area
  const chord = geoms.map((g) => resolutionOf(g) * IDENTITY_MESH_SHARE);
  const solid = geoms.map((g) => g.shapeKind === "solid" && g.volume > 0);
  const partner = geoms.map((g, i) => solid[i] && geoms.some((h, j) => j !== i && solid[j] && Math.abs(g.volume - h.volume) <= chord[i] * g.area + chord[j] * h.area));
  // 2. keys from a mesh, only for parts with a partner
  const bodies: (Body | null)[] = geoms.map((g, i) => {
    if (!partner[i]) return null;
    try {
      const m = (g.raw as unknown as { mesh(o: object): { vertices: number[]; triangles: number[] } }).mesh({ tolerance: chord[i], angularTolerance: MESH_ANGLE });
      work.meshed++;
      const b = bodyOfMesh({ positions: m.vertices, indices: m.triangles }, { accuracy: chord[i] });
      codes[i] = displayCode(b.key);
      return b;
    } catch {
      return null;
    }
  });
  for (let i = 0; i < n; i++) {
    const bi = bodies[i];
    let placed = false;
    if (bi) {
      for (const g of groups) {
        const r = g.parts[0];
        const ref = bodies[r];
        if (!ref || !keysAgree(ref.key, bi.key)) continue;
        // 3. the keys agree: confirm, by the exact faces when a translate, else by the identity comparison
        const t: Vec3 = [geoms[i].centroid[0] - geoms[r].centroid[0], geoms[i].centroid[1] - geoms[r].centroid[1], geoms[i].centroid[2] - geoms[r].centroid[2]];
        if (translateOf(geoms[r], geoms[i], t, tol.contact)) {
          work.byTranslation++;
          placements[i] = { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: t };
          g.parts.push(i);
          g.basis = "confirmed-identical";
          g.confirmedBy.push({ part: i, by: "translation of the exact faces" });
          groupOf[i] = g.index;
          placed = true;
          break;
        }
        work.compared++;
        const c = compare(ref, bi, { faces: false });
        if (samePart(c, { maxResolution: Math.max(resolutionOf(geoms[r]), resolutionOf(geoms[i])) }) && c.transform && !c.mirrored) {
          const R = c.transform.rotation, tt = c.transform.translation, cb = c.transform.centroidB;
          // x_ref = R (x_b - cb) + t  =>  x_b = R^T (x_ref - t) + cb
          const Rt = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
          const Rtt: Vec3 = [Rt[0] * tt[0] + Rt[1] * tt[1] + Rt[2] * tt[2], Rt[3] * tt[0] + Rt[4] * tt[1] + Rt[5] * tt[2], Rt[6] * tt[0] + Rt[7] * tt[1] + Rt[8] * tt[2]];
          placements[i] = { rotation: Rt, translation: [cb[0] - Rtt[0], cb[1] - Rtt[1], cb[2] - Rtt[2]] };
          g.parts.push(i);
          g.basis = "confirmed-identical";
          g.maxDeviation = Math.max(g.maxDeviation, c.maxDistance);
          g.confirmedBy.push({ part: i, by: "identity comparison" });
          groupOf[i] = g.index;
          placed = true;
          break;
        }
        if (c.verdict === "opposite-hand" || c.mirrored) g.mirrored.push(i);
        else g.unconfirmed.push({ part: i, verdict: c.verdict, reason: c.reason });
      }
    }
    if (!placed) {
      groupOf[i] = groups.length;
      groups.push({ index: groups.length, parts: [i], code: codes[i], basis: "single", maxDeviation: 0, unconfirmed: [], mirrored: [], confirmedBy: [] });
    }
  }
  return { groups, groupOf, placements, codes, work };
}
