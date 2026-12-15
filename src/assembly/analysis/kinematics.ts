// Motion analysis of an assembly from its mates (kernel-free).
//
// Each part has a small motion (a twist): an angular velocity w and the velocity v of a reference point c. A
// mate between parts a and b constrains the relative twist t_b - t_a by rows r . (t_b - t_a) = 0 (bilateral) or
// >= 0 (unilateral: a contact that may open but not close further). The velocity of b relative to a at point p
// along direction n is n . v + w . ((p - c) x n); w is scaled by a length L so all entries are of order one.
//
// Freedoms are read in two parts: the motions possible both ways (the null space of every row taken as an
// equation: the lineality of the cone of feasible motions) and the motions possible one way only (a cone
// feasibility problem solved by the simplex method). Assumptions: rigid parts, no friction except where a
// clamped joint is assumed to hold (fastened reading, below), small motions about the modelled position.
import { coneFeasible, complement, dot, norm, nullspace, orthonormalize, type Vec } from "./linalg";
import { KINEMATICS_MAX_PARTS, PITCH_TOL } from "./tolerances";
import type { Axis, Freedom, FreedomKind, GroupJoint, OneSided, RigidGroup, Vec3 } from "./types";

export interface Frame {
  /** Reference point of the velocities */
  c: Vec3;
  /** Length scale of the angular part */
  L: number;
}

export interface KinMate {
  a: number;
  b: number;
  kind: "planar" | "coaxial" | "bearing" | "fixed";
  /** Rows on t_b - t_a that hold as equations */
  bilateral: Vec[];
  /** Rows on t_b - t_a that hold as >= 0 (one contact) */
  unilateral: Vec[];
  /** In the fastened reading this mate holds rigidly (a size-on-size or interference fit) */
  fastened?: boolean;
  label: string;
}

const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit3 = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Row: velocity of b relative to a at point p along direction n. */
export function pointRow(f: Frame, p: Vec3, n: Vec3): Vec {
  const m = cross3(sub3(p, f.c), n);
  return [m[0] / f.L, m[1] / f.L, m[2] / f.L, n[0], n[1], n[2]];
}

/** Two unit vectors perpendicular to d. */
export function perpendiculars(d: Vec3): [Vec3, Vec3] {
  const t: Vec3 = Math.abs(d[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0];
  const u = unit3(cross3(d, t));
  return [u, cross3(d, u)];
}

/** Rows of a coaxial mate: no radial motion at either end of the engaged length. */
export function coaxialRows(f: Frame, axis: Axis, range: [number, number]): Vec[] {
  const [u1, u2] = perpendiculars(axis.direction);
  const at = (s: number): Vec3 => [axis.point[0] + s * axis.direction[0], axis.point[1] + s * axis.direction[1], axis.point[2] + s * axis.direction[2]];
  const ends = Math.abs(range[1] - range[0]) > 1e-9 ? [range[0], range[1]] : [range[0]];
  return ends.flatMap((s) => [pointRow(f, at(s), u1), pointRow(f, at(s), u2)]);
}

/** Row of an axial stop both ways. */
export function axialRow(f: Frame, axis: Axis): Vec {
  return pointRow(f, axis.point, axis.direction);
}

export function fixedRows(): Vec[] {
  return [0, 1, 2, 3, 4, 5].map((i) => [0, 1, 2, 3, 4, 5].map((j) => (i === j ? 1 : 0)));
}

/** Unilateral rows of a planar contact: b may move along n at every outline point (convex hull is enough). */
export function planarRows(f: Frame, n: Vec3, outline: Vec3[]): Vec[] {
  return hull2d(outline, n).map((p) => pointRow(f, p, n));
}

/** Convex hull of coplanar points (normal n), as the points themselves; duplicates closer than 1e-6 mm dropped. */
export function hull2d(points: Vec3[], n: Vec3): Vec3[] {
  const [u, v] = perpendiculars(unit3(n));
  const pts = points.map((p) => ({ p, x: dot(p, u), y: dot(p, v) }));
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const uniq: typeof pts = [];
  for (const q of pts) if (!uniq.some((r) => Math.hypot(r.x - q.x, r.y - q.y) < 1e-6)) uniq.push(q);
  if (uniq.length < 3) return uniq.map((q) => q.p);
  const crossz = (o: (typeof pts)[0], a: (typeof pts)[0], b: (typeof pts)[0]) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: typeof pts = [], upper: typeof pts = [];
  for (const q of uniq) {
    while (lower.length >= 2 && crossz(lower[lower.length - 2], lower[lower.length - 1], q) <= 1e-12) lower.pop();
    lower.push(q);
  }
  for (let i = uniq.length - 1; i >= 0; i--) {
    const q = uniq[i];
    while (upper.length >= 2 && crossz(upper[upper.length - 2], upper[upper.length - 1], q) <= 1e-12) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)].map((q) => q.p);
}

// ---------------------------------------------------------------------------------------------------------
// Classification of a space of twists

const fmt = (x: number) => (Math.abs(x) < 5e-7 ? "0" : Number(x.toPrecision(6)).toString());
const fv = (v: Vec3) => `(${v.map(fmt).join(", ")})`;

/** Make a direction's sign canonical (first significant component positive) so reports compare. */
export function canonical(d: Vec3): Vec3 {
  for (const x of d) if (Math.abs(x) > 1e-9) return x < 0 ? [-d[0], -d[1], -d[2]] : d;
  return d;
}

/** Point of an axis nearest the origin, for a canonical report. */
function axisFoot(p: Vec3, d: Vec3): Vec3 {
  const s = dot(p, d);
  return [p[0] - s * d[0], p[1] - s * d[1], p[2] - s * d[2]];
}

function split(f: Frame, t: Vec): { w: Vec3; v: Vec3 } {
  return { w: [t[0] / f.L, t[1] / f.L, t[2] / f.L], v: [t[3], t[4], t[5]] };
}

/** Classify a space of twists given by an orthonormal basis (scaled coordinates). */
export function classify(f: Frame, S: Vec[]): Omit<Freedom, "oneSided"> {
  const k = S.length;
  if (k === 0) return { kind: "fixed", dof: 0, text: "fixed: no relative motion" };
  if (k === 6) return { kind: "free", dof: 6, text: "free: no constraint" };
  const parts = S.map((s) => split(f, s));
  // translations: combinations with zero angular part
  const W = [0, 1, 2].map((i) => parts.map((p) => p.w[i]));
  const alphas = nullspace(W, k, 1e-7);
  const T = orthonormalize(alphas.map((a) => [0, 1, 2].map((i) => a.reduce((s, ai, j) => s + ai * parts[j].v[i], 0))));
  const rw = k - alphas.length;
  const dirs = T.map((t) => canonical(t as Vec3));
  if (rw === 0) {
    if (k === 1) return { kind: "prismatic", dof: 1, directions: dirs, axis: { point: [0, 0, 0], direction: dirs[0] }, text: `prismatic: slides along ${fv(dirs[0])}` };
    return { kind: "translation", dof: k, directions: dirs, text: `translation in ${k} directions: ${dirs.map(fv).join(", ")}` };
  }
  if (rw === 1) {
    // a member with the largest angular part, with the translations projected out of its velocity
    let best = parts[0];
    for (const p of parts) if (norm(p.w) > norm(best.w)) best = p;
    const w = best.w;
    let v = best.v.slice() as Vec3;
    for (const t of T) {
      const d = dot(v, t);
      v = [v[0] - d * t[0], v[1] - d * t[1], v[2] - d * t[2]];
    }
    const w2 = dot(w, w);
    const r = cross3(w, v).map((x) => x / w2) as Vec3;
    const pitch = dot(w, v) / w2;
    const d = canonical(unit3(w));
    const point = axisFoot([f.c[0] + r[0], f.c[1] + r[1], f.c[2] + r[2]], d);
    const axis: Axis = { point, direction: d };
    if (k === 1) {
      if (Math.abs(pitch) <= PITCH_TOL) return { kind: "revolute", dof: 1, axis, text: `revolute about the axis through ${fv(point)} along ${fv(d)}` };
      return { kind: "screw", dof: 1, axis, pitch, text: `screw about the axis through ${fv(point)} along ${fv(d)}, pitch ${fmt(pitch)} mm/rad` };
    }
    if (k === 2 && T.length === 1 && Math.abs(Math.abs(dot(T[0], d)) - 1) < 1e-6)
      return { kind: "cylindrical", dof: 2, axis, text: `cylindrical: turns about and slides along the axis through ${fv(point)} along ${fv(d)}` };
    if (k === 3 && T.length === 2 && T.every((t) => Math.abs(dot(t, d)) < 1e-6))
      return { kind: "planar", dof: 3, normal: d, text: `planar: slides in the plane normal to ${fv(d)} and turns about that normal` };
  }
  if (rw === 3 && k === 3) {
    // spherical if one point is fixed by all: v_i = r x w_i, solve for r by least squares
    const A: number[][] = [], b: number[] = [];
    for (const p of parts) {
      // r x w = -(w x r) = [w]x^T r ; components
      const [a, bb, c] = p.w;
      A.push([0, c, -bb], [-c, 0, a], [bb, -a, 0]);
      b.push(p.v[0], p.v[1], p.v[2]);
    }
    const r = lsq3(A, b);
    if (r) {
      let res = 0;
      for (let i = 0; i < A.length; i++) res = Math.max(res, Math.abs(dot(A[i], r) - b[i]));
      if (res < 1e-6) {
        const point: Vec3 = [f.c[0] + r[0], f.c[1] + r[1], f.c[2] + r[2]];
        return { kind: "spherical", dof: 3, axis: { point, direction: [0, 0, 1] }, text: `spherical about ${fv(point)}` };
      }
    }
  }
  return { kind: "other" as FreedomKind, dof: k, directions: dirs, text: `${k} independent motions (${rw} rotations${dirs.length ? `, translations along ${dirs.map(fv).join(", ")}` : ""})` };
}

function lsq3(A: number[][], b: number[]): Vec3 | null {
  const N = [0, 1, 2].map((i) => [0, 1, 2].map((j) => A.reduce((s, r) => s + r[i] * r[j], 0)));
  const y = [0, 1, 2].map((i) => A.reduce((s, r, k) => s + r[i] * b[k], 0));
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(N);
  if (Math.abs(D) < 1e-12) return null;
  return [0, 1, 2].map((c) => det(N.map((row, i) => row.map((x, j) => (j === c ? y[i] : x)))) / D) as Vec3;
}

/** Describe a one-way motion (scaled twist). */
export function oneSidedOf(f: Frame, t: Vec): OneSided {
  const { w, v } = split(f, t);
  const wl = norm(w) * f.L, vl = norm(v);
  if (wl <= 1e-7 * Math.max(vl, 1e-300)) {
    const d = unit3(v);
    return { kind: "translation", direction: d, text: `can move along ${fv(d)} (one way only: held by a contact on the other side)` };
  }
  const w2 = dot(w, w);
  const r = cross3(w, v).map((x) => x / w2) as Vec3;
  const pitch = dot(w, v) / w2;
  const d = unit3(w);
  const point = axisFoot([f.c[0] + r[0], f.c[1] + r[1], f.c[2] + r[2]], d);
  if (Math.abs(pitch) <= PITCH_TOL) return { kind: "rotation", direction: d, point, text: `can turn about the axis through ${fv(point)} along ${fv(d)} (one way only)` };
  return { kind: "general", direction: d, point, text: `can move one way by a combined turn and slide about ${fv(point)} along ${fv(d)}` };
}

// ---------------------------------------------------------------------------------------------------------
// Systems of parts

interface System {
  parts: number[];
  ground: number;
  nv: number;
  col: Map<number, number>;
  E: Vec[];
  U: { rows: Vec[]; mate: number }[];
}

function buildSystem(parts: number[], mates: KinMate[], use: (m: KinMate, i: number) => { bilateral: Vec[]; unilateral: Vec[] } | null): System {
  const ground = parts[0];
  const col = new Map<number, number>();
  parts.slice(1).forEach((p, i) => col.set(p, 6 * i));
  const nv = 6 * (parts.length - 1);
  const E: Vec[] = [];
  const U: { rows: Vec[]; mate: number }[] = [];
  const expand = (r: Vec, a: number, b: number): Vec => {
    const x = new Array<number>(nv).fill(0);
    const cb = col.get(b), ca = col.get(a);
    if (cb !== undefined) for (let i = 0; i < 6; i++) x[cb + i] += r[i];
    if (ca !== undefined) for (let i = 0; i < 6; i++) x[ca + i] -= r[i];
    return x;
  };
  mates.forEach((m, i) => {
    if (!col.has(m.a) && m.a !== ground) return;
    if (!col.has(m.b) && m.b !== ground) return;
    const u = use(m, i);
    if (!u) return;
    for (const r of u.bilateral) E.push(expand(r, m.a, m.b));
    if (u.unilateral.length) U.push({ rows: u.unilateral.map((r) => expand(r, m.a, m.b)), mate: i });
  });
  return { parts, ground, nv, col, E, U };
}

function twistOf(sys: System, T: Vec, part: number): Vec {
  const c = sys.col.get(part);
  return c === undefined ? [0, 0, 0, 0, 0, 0] : T.slice(c, c + 6);
}

/** Motions free both ways: every row as an equation. */
function lineality(sys: System): Vec[] {
  if (sys.nv === 0) return [];
  return nullspace([...sys.E, ...sys.U.flatMap((u) => u.rows)], sys.nv);
}

/** Is there a feasible motion with q . T >= 1 ? Returns it in full coordinates or null. */
function feasibleAlong(sys: System, NE: Vec[], q: Vec): Vec | null {
  const m = NE.length;
  if (m === 0) return null;
  const proj = (r: Vec) => NE.map((n) => dot(r, n));
  const G = sys.U.flatMap((u) => u.rows.map(proj));
  const z = coneFeasible(G, proj(q), m);
  if (!z) return null;
  const T = new Array<number>(sys.nv).fill(0);
  NE.forEach((n, j) => { for (let i = 0; i < sys.nv; i++) T[i] += z[j] * n[i]; });
  return T;
}

/** Which unilateral contacts can open (some row strictly positive while all hold). */
function openable(sys: System): Set<number> {
  const out = new Set<number>();
  if (sys.nv === 0) return out;
  const NE = nullspace(sys.E, sys.nv);
  for (const u of sys.U) {
    const q = new Array<number>(sys.nv).fill(0);
    for (const r of u.rows) for (let i = 0; i < sys.nv; i++) q[i] += r[i];
    if (feasibleAlong(sys, NE, q)) out.add(u.mate);
  }
  return out;
}

/** Relative freedom of part (or group member) b with respect to a in a system. */
function relativeFreedom(f: Frame, sys: System, L: Vec[], a: number, b: number): Freedom {
  const R = orthonormalize(L.map((T) => {
    const ta = twistOf(sys, T, a), tb = twistOf(sys, T, b);
    return tb.map((x, i) => x - ta[i]);
  }), 1e-7);
  const base = classify(f, R);
  const oneSided: OneSided[] = [];
  const NE = sys.nv ? nullspace(sys.E, sys.nv) : [];
  for (const q6 of complement(R, 6)) {
    for (const sgn of [1, -1]) {
      const q = new Array<number>(sys.nv).fill(0);
      const cb = sys.col.get(b), ca = sys.col.get(a);
      if (cb !== undefined) for (let i = 0; i < 6; i++) q[cb + i] += sgn * q6[i];
      if (ca !== undefined) for (let i = 0; i < 6; i++) q[ca + i] -= sgn * q6[i];
      const T = feasibleAlong(sys, NE, q);
      if (!T) continue;
      const ta = twistOf(sys, T, a), tb = twistOf(sys, T, b);
      let d = tb.map((x, i) => x - ta[i]);
      for (const r of R) {
        const s = dot(d, r);
        d = d.map((x, i) => x - s * r[i]);
      }
      const l = norm(d);
      if (l < 1e-9) continue;
      d = d.map((x) => x / l);
      const os = oneSidedOf(f, d);
      if (!oneSided.some((o) => o.kind === os.kind && dot(o.direction, os.direction) > 1 - 1e-6 && (!o.point || !os.point || Math.hypot(...sub3(o.point, os.point)) < 1e-4)))
        oneSided.push(os);
    }
  }
  // A contact that can lift off along a direction can also be tipped off about the edges of its patch; those
  // tipping motions add nothing for the reader once the lift-off is stated, so they are kept out of the list.
  const lifts = oneSided.filter((o) => o.kind === "translation");
  const shown = lifts.length ? lifts : oneSided;
  const tips = oneSided.length - shown.length;
  const text = base.text + (shown.length ? `; one way only: ${shown.map((o) => o.text.replace(/ \(one way.*\)$/, "")).join("; ")}${tips ? ` (and it can tip off about the edges of the contact)` : ""}` : "");
  return { ...base, oneSided: shown, text };
}

/** Freedom of b relative to a from the mates between them alone (geometric reading). */
export function pairFreedom(f: Frame, mates: KinMate[]): Freedom {
  if (!mates.length) return { kind: "free", dof: 6, oneSided: [], text: "free: no mate between these parts" };
  const a = mates[0].a, b = mates[0].b;
  const norm2 = mates.map((m) => (m.a === a ? m : { ...m, a: m.b, b: m.a, bilateral: m.bilateral.map(neg), unilateral: m.unilateral.map(neg) }));
  const sys = buildSystem([a, b], norm2, (m) => m);
  return relativeFreedom(f, sys, lineality(sys), a, b);
}

const neg = (r: Vec) => r.map((x) => -x);

/** Connected sets of parts under the mates. */
export function components(n: number, mates: { a: number; b: number }[]): number[][] {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const m of mates) parent[find(m.a)] = find(m.b);
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(i);
  }
  return [...groups.values()];
}

export interface SystemResult {
  rigidGroups: RigidGroup[];
  joints: GroupJoint[];
  skipped: { parts: number[]; reason: string }[];
  clamped: Set<number>;
}

/**
 * Rigid groups and the joints between them, in the fastened reading:
 * - a mate marked fastened (a size-on-size fit, which geometry cannot tell from a thread or a press fit, or a
 *   modelled interference) holds rigidly;
 * - a planar contact that can open in the frictionless geometric reading but cannot once the fastened mates hold
 *   is clamped (a bolted stack under preload) and is taken to hold by friction;
 * - every other contact is frictionless.
 */
export function analyzeSystem(f: Frame, nParts: number, mates: KinMate[]): SystemResult {
  const comps = components(nParts, mates);
  const rigidGroups: RigidGroup[] = [];
  const joints: GroupJoint[] = [];
  const skipped: { parts: number[]; reason: string }[] = [];
  const clamped = new Set<number>();
  const groupOf = new Array<number>(nParts).fill(-1);
  for (const parts of comps) {
    if (parts.length === 1) {
      groupOf[parts[0]] = rigidGroups.length;
      rigidGroups.push({ index: rigidGroups.length, parts, basis: [] });
      continue;
    }
    if (parts.length > KINEMATICS_MAX_PARTS) {
      skipped.push({ parts, reason: `${parts.length} connected parts exceed the motion-analysis limit of ${KINEMATICS_MAX_PARTS}` });
      for (const p of parts) {
        groupOf[p] = rigidGroups.length;
        rigidGroups.push({ index: rigidGroups.length, parts: [p], basis: ["not analysed (size limit)"] });
      }
      continue;
    }
    const geo = buildSystem(parts, mates, (m) => m);
    const fast = buildSystem(parts, mates, (m) => (m.fastened ? { bilateral: fixedRows().map((r) => r), unilateral: [] } : m));
    // fixed rows of a fastened mate are on t_b - t_a, the same in both orientations
    const openG = openable(geo);
    const openF = openable(fast);
    const local = new Set<number>();
    for (const i of openG) if (!openF.has(i) && mates[i].kind === "planar") local.add(i);
    for (const i of local) clamped.add(i);
    const held = buildSystem(parts, mates, (m, i) => (m.fastened || local.has(i) ? { bilateral: fixedRows(), unilateral: [] } : m));
    const L = lineality(held);
    // rigid groups: equal twists in every free motion
    const same = (p: number, q: number) => L.every((T) => {
      const a = twistOf(held, T, p), b = twistOf(held, T, q);
      return a.every((x, i) => Math.abs(x - b[i]) < 1e-7);
    });
    const local2: number[][] = [];
    for (const p of parts) {
      const g = local2.find((gr) => same(gr[0], p));
      if (g) g.push(p);
      else local2.push([p]);
    }
    const base = rigidGroups.length;
    for (const g of local2) {
      const idx = rigidGroups.length;
      const inG = new Set(g);
      const basis: string[] = [];
      mates.forEach((m, i) => {
        if (!inG.has(m.a) || !inG.has(m.b)) return;
        if (m.kind === "fixed") basis.push(`${m.label}: the parts overlap, so they are taken as joined`);
        else if (m.fastened) basis.push(`${m.label}: taken as fastened`);
        else if (local.has(i)) basis.push(`${m.label}: clamped, taken to hold by friction under preload`);
      });
      for (const p of g) groupOf[p] = idx;
      rigidGroups.push({ index: idx, parts: g, basis });
    }
    // joints between groups with a direct mate
    const pairs = new Set<string>();
    for (const m of mates) {
      const ga = groupOf[m.a], gb = groupOf[m.b];
      if (ga === gb || ga < base || gb < base) continue;
      const key = ga < gb ? `${ga},${gb}` : `${gb},${ga}`;
      pairs.add(key);
    }
    for (const key of pairs) {
      const [ga, gb] = key.split(",").map(Number);
      const freedom = relativeFreedom(f, held, L, rigidGroups[ga].parts[0], rigidGroups[gb].parts[0]);
      joints.push({ groupA: ga, groupB: gb, freedom });
    }
  }
  return { rigidGroups, joints, skipped, clamped };
}

export const KINEMATIC_ASSUMPTIONS = [
  "Parts are rigid; motions are small motions about the modelled position.",
  "Contacts are frictionless. A planar contact is unilateral: the parts may separate along its normal, not press further; motions possible one way only are listed as such.",
  "A coaxial fit with clearance is read at its nominal (zero-play) position: it locates the shaft radially; the clearance is reported separately as play.",
  "Rigid groups use the fastened reading: a size-on-size fit (a nut on a bolt, a ring on a seat) is taken as fastened, because geometry cannot tell a thread or a press fit from a sliding fit; a modelled interference holds; a planar contact that can open without the fastened fits but not with them is clamped and taken to hold by friction under preload.",
  "Two nested coaxial rings with flush end faces and a wide gap are read as a rolling bearing whose rolling elements are not modelled: radial and axial location assumed.",
];
