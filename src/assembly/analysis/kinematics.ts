// Motion analysis of an assembly from its mates (kernel-free).
//
// Each part has a small motion (a twist): an angular velocity w and the velocity v of a reference point c. A mate
// between parts a and b constrains the relative twist t_b - t_a by rows r . (t_b - t_a) = 0 (bilateral) or >= 0
// (unilateral: a contact that may open but not close further). The velocity of b relative to a at point p along
// direction n is n . v + w . ((p - c) x n); w is scaled by a length L so all entries are of order one.
//
// The feasible small motions form a cone. Motions possible both ways are its lineality (every row taken as an
// equation); motions possible one way only are found by linear programs (phase-one simplex). Two parts are one rigid
// group only when the cone holds no relative motion of them at all, either way (ruling RA3). Assumptions: rigid
// parts, frictionless contacts, small motions about the modelled position; size-on-size fits are read as joints at
// zero play (the default) or as fastened (the other reading), and the report gives both when any exists (RA2).
import { coneFeasible, complement, dot, LpUndetermined, norm, nullspace, orthonormalize, rank, type Vec } from "./linalg";
import {
  ANGULAR_ZERO,
  DET_TOL,
  DIRECTION_TOL,
  KINEMATICS_MAX_PARTS,
  NEARBY_SEED,
  NEARBY_SHARE,
  NEARBY_TRIALS,
  PRINT_ZERO,
  RANK_TOL,
  SIGN_TOL,
  TWIST_SAME_TOL,
} from "./tolerances";
import type { Axis, ConnectedSet, Freedom, FreedomKind, GroupJoint, OneSided, RigidGroup, Vec3 } from "./types";

export interface Frame {
  /** Reference point of the velocities */
  c: Vec3;
  /** Length scale of the angular part */
  L: number;
  /** Pitch below which a turn-and-slide is a turn (mm per radian; the contact tolerance) */
  pitchTol?: number;
}

/** Where a mate's constraints come from, so they can be rebuilt with the joint moved (mobility nearby). */
export type MateGeom =
  /** unilateral: b may move along the normal (outward of a) at every point */
  | { type: "planar"; normal: Vec3; points: Vec3[] }
  /** bilateral: no radial motion at either end of the range on the axis */
  | { type: "coaxial"; axis: Axis; range: [number, number] }
  /** bilateral: no motion along the axis */
  | { type: "axial"; axis: Axis }
  /** bilateral: no motion along the normal at every point (a width fit read at zero play) */
  | { type: "width"; normal: Vec3; points: Vec3[] }
  /** unilateral: b may move along each sample's normal at its point */
  | { type: "surface"; samples: { point: Vec3; normal: Vec3 }[] }
  | { type: "fixed" }
  /** rows given directly (not moved by the perturbation) */
  | { type: "rows"; bilateral: Vec[]; unilateral: Vec[] };

export interface KinMate {
  a: number;
  b: number;
  kind: "planar" | "coaxial" | "bearing" | "fixed" | "width" | "surface" | "undetermined";
  geoms: MateGeom[];
  /** A size-on-size fit that nothing decides: a joint in the joint reading, fixed in the fastened reading */
  undecided?: boolean;
  /** Why the mate holds rigidly (fixed mates), or why it is undetermined */
  basis?: string;
  label: string;
}

export type Reading = "joint" | "fastened";

const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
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
  // the helper axis is the coordinate axis least aligned with d (|d_x| < 0.6 leaves it well away from d)
  const t: Vec3 = Math.abs(d[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0];
  const u = unit3(cross3(d, t));
  return [u, cross3(d, u)];
}

/** Rows of a coaxial mate: no radial motion at either end of the engaged length. */
export function coaxialRows(f: Frame, axis: Axis, range: [number, number]): Vec[] {
  const [u1, u2] = perpendiculars(axis.direction);
  const at = (s: number): Vec3 => [axis.point[0] + s * axis.direction[0], axis.point[1] + s * axis.direction[1], axis.point[2] + s * axis.direction[2]];
  const ends = range[1] !== range[0] ? [range[0], range[1]] : [range[0]];
  return ends.flatMap((s) => [pointRow(f, at(s), u1), pointRow(f, at(s), u2)]);
}

/** Row of an axial stop both ways. */
export function axialRow(f: Frame, axis: Axis): Vec {
  return pointRow(f, axis.point, axis.direction);
}

export function fixedRows(): Vec[] {
  return [0, 1, 2, 3, 4, 5].map((i) => [0, 1, 2, 3, 4, 5].map((j) => (i === j ? 1 : 0)));
}

/** Unilateral rows of a planar contact: b may move along n at every outline point (the convex hull is enough). */
export function planarRows(f: Frame, n: Vec3, outline: Vec3[], dedupe = 0): Vec[] {
  return hull2d(outline, n, dedupe).map((p) => pointRow(f, p, n));
}

/** Convex hull of coplanar points (normal n), as the points themselves; points closer than `dedupe` are one. */
export function hull2d(points: Vec3[], n: Vec3, dedupe = 0): Vec3[] {
  const [u, v] = perpendiculars(unit3(n));
  const pts = points.map((p) => ({ p, x: dot(p, u), y: dot(p, v) }));
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const uniq: typeof pts = [];
  for (const q of pts) if (!uniq.some((r) => Math.hypot(r.x - q.x, r.y - q.y) <= dedupe)) uniq.push(q);
  if (uniq.length < 3) return uniq.map((q) => q.p);
  const crossz = (o: (typeof pts)[0], a: (typeof pts)[0], b: (typeof pts)[0]) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: typeof pts = [], upper: typeof pts = [];
  for (const q of uniq) {
    while (lower.length >= 2 && crossz(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  for (let i = uniq.length - 1; i >= 0; i--) {
    const q = uniq[i];
    while (upper.length >= 2 && crossz(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)].map((q) => q.p);
}

/** The rows of a mate (positions moved by `shift`, directions kept). */
export function rowsOf(f: Frame, m: KinMate, shift: Vec3 = [0, 0, 0], dedupe = 0): { bilateral: Vec[]; unilateral: Vec[] } {
  const bilateral: Vec[] = [], unilateral: Vec[] = [];
  const mv = (p: Vec3) => add3(p, shift);
  for (const g of m.geoms) {
    if (g.type === "planar") unilateral.push(...planarRows(f, g.normal, g.points.map(mv), dedupe));
    else if (g.type === "coaxial") bilateral.push(...coaxialRows(f, { point: mv(g.axis.point), direction: g.axis.direction }, g.range));
    else if (g.type === "axial") bilateral.push(axialRow(f, { point: mv(g.axis.point), direction: g.axis.direction }));
    else if (g.type === "width") bilateral.push(...hull2d(g.points.map(mv), g.normal, dedupe).map((p) => pointRow(f, p, g.normal)));
    else if (g.type === "surface") unilateral.push(...g.samples.map((s) => pointRow(f, mv(s.point), s.normal)));
    else if (g.type === "fixed") bilateral.push(...fixedRows());
    else {
      bilateral.push(...g.bilateral);
      unilateral.push(...g.unilateral);
    }
  }
  return { bilateral, unilateral };
}

// ---------------------------------------------------------------------------------------------------------
// Classification of a space of twists

const fmt = (x: number) => (Math.abs(x) < PRINT_ZERO ? "0" : Number(x.toPrecision(6)).toString());
const fv = (v: Vec3) => `(${v.map(fmt).join(", ")})`;

/** Make a direction's sign canonical (first significant component positive) so reports compare. */
export function canonical(d: Vec3): Vec3 {
  for (const x of d) if (Math.abs(x) > SIGN_TOL) return x < 0 ? [-d[0], -d[1], -d[2]] : d;
  return d;
}

/**
 * The origin of the file's coordinates in the coordinates the analysis runs in (ruling A6: the analysis runs relative
 * to the assembly; points are reported, and printed, in the file's coordinates). Set by analyzeAssembly for its run.
 */
let printOrigin: Vec3 = [0, 0, 0];
export function setPrintOrigin(o: Vec3): void {
  printOrigin = o;
}
/** A point printed in the file's coordinates. */
const fp = (p: Vec3) => fv([p[0] + printOrigin[0], p[1] + printOrigin[1], p[2] + printOrigin[2]]);

/** Point of an axis nearest the origin of the file's coordinates, for a canonical report. */
function axisFoot(p0: Vec3, d: Vec3): Vec3 {
  const p = add3(p0, printOrigin);
  const s = dot(p, d);
  return [p[0] - s * d[0] - printOrigin[0], p[1] - s * d[1] - printOrigin[1], p[2] - s * d[2] - printOrigin[2]];
}

function split(f: Frame, t: Vec): { w: Vec3; v: Vec3 } {
  return { w: [t[0] / f.L, t[1] / f.L, t[2] / f.L], v: [t[3], t[4], t[5]] };
}

/** Classify a space of twists given by an orthonormal basis (scaled coordinates). */
export function classify(f: Frame, S: Vec[]): Omit<Freedom, "oneSided"> {
  const k = S.length;
  const pitchTol = f.pitchTol ?? 0;
  if (k === 0) return { kind: "fixed", dof: 0, text: "fixed: no relative motion" };
  if (k === 6) return { kind: "free", dof: 6, text: "free: no constraint" };
  const parts = S.map((s) => split(f, s));
  // translations: combinations with zero angular part
  const W = [0, 1, 2].map((i) => parts.map((p) => p.w[i] * f.L));
  const alphas = nullspace(W, k, ANGULAR_ZERO);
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
      if (Math.abs(pitch) <= pitchTol) return { kind: "revolute", dof: 1, axis, text: `revolute about the axis through ${fp(point)} along ${fv(d)}` };
      return { kind: "screw", dof: 1, axis, pitch, text: `screw about the axis through ${fp(point)} along ${fv(d)}, pitch ${fmt(pitch)} mm/rad` };
    }
    if (k === 2 && T.length === 1 && Math.abs(Math.abs(dot(T[0], d)) - 1) < DIRECTION_TOL)
      return { kind: "cylindrical", dof: 2, axis, text: `cylindrical: turns about and slides along the axis through ${fp(point)} along ${fv(d)}` };
    if (k === 3 && T.length === 2 && T.every((t) => Math.abs(dot(t, d)) < DIRECTION_TOL))
      return { kind: "planar", dof: 3, normal: d, text: `planar: slides in the plane normal to ${fv(d)} and turns about that normal` };
  }
  if (rw === 3 && k === 3) {
    // spherical if one point is fixed by all: v_i = r x w_i, solve for r by least squares
    const A: number[][] = [], b: number[] = [];
    for (const p of parts) {
      const [a, bb, c] = p.w;
      A.push([0, c, -bb], [-c, 0, a], [bb, -a, 0]);
      b.push(p.v[0], p.v[1], p.v[2]);
    }
    const r = lsq3(A, b);
    if (r) {
      let res = 0;
      for (let i = 0; i < A.length; i++) res = Math.max(res, Math.abs(dot(A[i], r) - b[i]));
      if (res < DIRECTION_TOL) {
        const point: Vec3 = [f.c[0] + r[0], f.c[1] + r[1], f.c[2] + r[2]];
        return { kind: "spherical", dof: 3, axis: { point, direction: [0, 0, 1] }, text: `spherical: turns every way about ${fp(point)}` };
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
  if (Math.abs(D) < DET_TOL) return null;
  return [0, 1, 2].map((c) => det(N.map((row, i) => row.map((x, j) => (j === c ? y[i] : x)))) / D) as Vec3;
}

/** Describe a one-way motion (scaled twist). */
export function oneSidedOf(f: Frame, t: Vec): OneSided {
  const { w, v } = split(f, t);
  const wl = norm(w) * f.L, vl = norm(v);
  if (wl <= ANGULAR_ZERO * vl) {
    const d = unit3(v);
    return { kind: "translation", direction: d, text: `can move along ${fv(d)}` };
  }
  const w2 = dot(w, w);
  const r = cross3(w, v).map((x) => x / w2) as Vec3;
  const pitch = dot(w, v) / w2;
  const d = unit3(w);
  const point = axisFoot([f.c[0] + r[0], f.c[1] + r[1], f.c[2] + r[2]], d);
  if (Math.abs(pitch) <= (f.pitchTol ?? 0)) return { kind: "rotation", direction: d, point, text: `can turn about the axis through ${fp(point)} along ${fv(d)}` };
  return { kind: "general", direction: d, point, text: `can move by a combined turn and slide about ${fp(point)} along ${fv(d)}` };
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
  /** Per pair "a,b": the mate rows (as equations, on t_b - t_a) */
  pairRows: Map<string, Vec[]>;
}

type Use = (m: KinMate, i: number) => { bilateral: Vec[]; unilateral: Vec[] } | null;

function buildSystem(parts: number[], mates: KinMate[], use: Use): System {
  const ground = parts[0];
  const col = new Map<number, number>();
  parts.slice(1).forEach((p, i) => col.set(p, 6 * i));
  const inSet = new Set(parts);
  const nv = 6 * (parts.length - 1);
  const E: Vec[] = [];
  const U: { rows: Vec[]; mate: number }[] = [];
  const pairRows = new Map<string, Vec[]>();
  const expand = (r: Vec, a: number, b: number): Vec => {
    const x = new Array<number>(nv).fill(0);
    const cb = col.get(b), ca = col.get(a);
    if (cb !== undefined) for (let i = 0; i < 6; i++) x[cb + i] += r[i];
    if (ca !== undefined) for (let i = 0; i < 6; i++) x[ca + i] -= r[i];
    return x;
  };
  mates.forEach((m, i) => {
    if (!inSet.has(m.a) || !inSet.has(m.b)) return;
    const u = use(m, i);
    if (!u) return;
    for (const r of u.bilateral) E.push(expand(r, m.a, m.b));
    if (u.unilateral.length) U.push({ rows: u.unilateral.map((r) => expand(r, m.a, m.b)), mate: i });
    const key = m.a < m.b ? `${m.a},${m.b}` : `${m.b},${m.a}`;
    const list = pairRows.get(key) ?? [];
    list.push(...u.bilateral, ...u.unilateral);
    pairRows.set(key, list);
  });
  return { parts, ground, nv, col, E, U, pairRows };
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

/** The relative twist of b with respect to a as a linear map of the system's twist. */
function relRow(sys: System, a: number, b: number, d6: Vec): Vec {
  const q = new Array<number>(sys.nv).fill(0);
  const cb = sys.col.get(b), ca = sys.col.get(a);
  if (cb !== undefined) for (let i = 0; i < 6; i++) q[cb + i] += d6[i];
  if (ca !== undefined) for (let i = 0; i < 6; i++) q[ca + i] -= d6[i];
  return q;
}

/**
 * Is the relative motion d (6, scaled) of b with respect to a itself feasible (the ray in the projected cone)? The six
 * equations "relative twist = t d" are solved first (their null space parametrises z and t), so the cone problem
 * holds the contact rows only: the equations written as pairs of inequalities made it degenerate.
 */
function rayFeasible(sys: System, NE: Vec[], a: number, b: number, d: Vec): boolean {
  const m = NE.length;
  if (m === 0) return false;
  const proj = (r: Vec) => NE.map((n) => dot(r, n));
  const M: Vec[] = [];
  for (let i = 0; i < 6; i++) {
    const e = [0, 0, 0, 0, 0, 0];
    e[i] = 1;
    M.push([...proj(relRow(sys, a, b, e)), -d[i]]);
  }
  const N2 = nullspace(M, m + 1);
  if (!N2.length) return false;
  const G: Vec[] = sys.U.flatMap((u) => u.rows.map((r) => {
    const g = [...proj(r), 0];
    return N2.map((n) => dot(g, n));
  }));
  const h = N2.map((n) => n[m]);
  if (norm(h) === 0) return false;
  return coneFeasible(G, h, N2.length) !== null;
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

/** Can b move relative to a at all (either way) in the cone? */
function relativeMotionExists(sys: System, NE: Vec[], a: number, b: number): boolean {
  for (let i = 0; i < 6; i++)
    for (const sgn of [1, -1]) {
      const e = [0, 0, 0, 0, 0, 0];
      e[i] = sgn;
      if (feasibleAlong(sys, NE, relRow(sys, a, b, e))) return true;
    }
  return false;
}

const sameOneSided = (o: OneSided, p: OneSided, dedupe: number) =>
  o.kind === p.kind && dot(o.direction, p.direction) > 1 - DIRECTION_TOL && (!o.point || !p.point || Math.hypot(...sub3(o.point, p.point)) <= dedupe);

/** Relative freedom of b with respect to a in a system (both-way motions, then one-way motions). */
function relativeFreedom(f: Frame, sys: System, L: Vec[], a: number, b: number, dedupe: number): Freedom {
  const rel = (T: Vec) => {
    const ta = twistOf(sys, T, a), tb = twistOf(sys, T, b);
    return tb.map((x, i) => x - ta[i]);
  };
  let R = orthonormalize(L.map(rel), ORTHO_REL);
  const NE = sys.nv ? nullspace(sys.E, sys.nv) : [];
  let found: { d: Vec; os: OneSided; pure: boolean }[] = [];
  for (let round = 0; round < 6; round++) {
    found = [];
    for (const q6 of complement(R, 6)) {
      for (const sgn of [1, -1]) {
        const dir = q6.map((x) => sgn * x);
        const T = feasibleAlong(sys, NE, relRow(sys, a, b, dir));
        if (!T) continue;
        // prefer the pure direction of the basis when it is itself feasible; otherwise the motion found
        let d: Vec;
        const pure = rayFeasible(sys, NE, a, b, dir);
        if (pure) d = dir;
        else {
          d = rel(T);
          for (const r of R) {
            const s = dot(d, r);
            d = d.map((x, i) => x - s * r[i]);
          }
          const l = norm(d);
          if (l === 0) continue;
          d = d.map((x) => x / l);
        }
        const os = oneSidedOf(f, d);
        if (!found.some((o) => sameOneSided(o.os, os, dedupe))) found.push({ d, os, pure });
      }
    }
    // a motion whose opposite is also feasible is free both ways (ruling RA3)
    const both = found.filter((x) => rayFeasible(sys, NE, a, b, x.d.map((v) => -v)));
    if (!both.length) break;
    R = orthonormalize([...R, ...both.map((x) => x.d)], ORTHO_REL);
  }
  const base = classify(f, R);
  // A contact that can lift off along a direction can also be tipped off about the edges of its patch; those tipping
  // motions add nothing for the reader once the lift-off is stated, so they are kept out of the list and mentioned.
  // Likewise, when a lift along a direction of the basis is possible, lifts found at a slant to it (a cone seat lets
  // the cone leave along any direction near its axis) are summarised rather than listed. A turn about an axis along a
  // lift direction is not a tip but a turn in the plane of the contact (a plate between pegs set as a pinwheel): it is
  // listed with its axis and its sense (ruling A5), with any lift taken out of it when the turn alone is possible.
  const all = found.map((x) => x.os);
  const lifts = found.filter((x) => x.os.kind === "translation");
  const pureLifts = lifts.filter((x) => x.pure);
  const shownLifts = pureLifts.length ? pureLifts : lifts;
  const liftDirs = shownLifts.map((x) => x.os.direction);
  const turns: OneSided[] = [];
  let tips = 0;
  for (const x of found) {
    if (x.os.kind === "translation") continue;
    const n = liftDirs.find((d) => Math.abs(dot(x.os.direction, d)) > 1 - DIRECTION_TOL);
    if (!n) {
      tips++;
      continue;
    }
    let os = x.os;
    const l: Vec = [0, 0, 0, n[0], n[1], n[2]];
    const s = dot(x.d, l);
    const d2 = x.d.map((v, i) => v - s * l[i]);
    const l2 = norm(d2);
    if (l2 > 0) {
      const d2n = d2.map((v) => v / l2);
      if (rayFeasible(sys, NE, a, b, d2n)) {
        const o2 = oneSidedOf(f, d2n);
        if (o2.kind === "rotation") os = o2;
      }
    }
    const sense = dot(os.direction, n) > 0 ? "anticlockwise" : "clockwise";
    const turn: OneSided = { ...os, text: `turns one way only in the plane of the contact: ${sense} seen from ${fv(n)}, about the axis through ${fp(os.point ?? [0, 0, 0])} along ${fv(n)}${os.kind === "general" ? " (with a lift)" : ""}` };
    // turns of one sense about parallel axes through other points are the same freedom: the first is listed
    const same = turns.find((t) => dot(t.direction, turn.direction) > 1 - DIRECTION_TOL);
    if (!same) turns.push(turn);
    else if (!same.text.endsWith("(and about other axes parallel to it)")) same.text += " (and about other axes parallel to it)";
  }
  const shown = shownLifts.length ? [...shownLifts.map((x) => x.os), ...turns] : all;
  const slants = lifts.length - shownLifts.length;
  const ways = shown.map((o) => o.text).join("; ");
  const extra = [slants ? "along other directions at a slant to it" : "", tips && shownLifts.length ? "it can tip off about the edges of the contact" : ""].filter(Boolean);
  const tipText = extra.length ? ` (and ${extra.join("; and ")})` : "";
  if (base.kind === "fixed" && shown.length)
    return { kind: "resting", dof: 0, oneSided: shown, text: `rests: no motion both ways; held one way only: ${ways}${tipText}` };
  return { ...base, oneSided: shown, text: base.text + (shown.length ? `; one way only: ${ways}${tipText}` : "") };
}

/** Orthonormalisation threshold for relative twists (taken from a null space already orthonormal to RANK_TOL). */
const ORTHO_REL = TWIST_SAME_TOL;

function useFor(f: Frame, reading: Reading, held: Set<number> = new Set(), shifts?: Vec3[], dedupe = 0): Use {
  return (m, i) => {
    if (m.kind === "undetermined") return null;
    if (held.has(i) || (reading === "fastened" && m.undecided)) return { bilateral: fixedRows(), unilateral: [] };
    return rowsOf(f, m, shifts ? shifts[i] : undefined, dedupe);
  };
}

function orient(mates: KinMate[], a: number): KinMate[] {
  return mates.map((m) => (m.a === a ? m : { ...m, a: m.b, b: m.a, geoms: m.geoms.map(flipGeom) }));
}

/** The same constraint seen from the other part: unilateral normals reverse, rows change sign. */
function flipGeom(g: MateGeom): MateGeom {
  if (g.type === "planar") return { ...g, normal: [-g.normal[0], -g.normal[1], -g.normal[2]] };
  if (g.type === "surface") return { ...g, samples: g.samples.map((s) => ({ point: s.point, normal: [-s.normal[0], -s.normal[1], -s.normal[2]] as Vec3 })) };
  if (g.type === "rows") return { ...g, bilateral: g.bilateral.map(neg), unilateral: g.unilateral.map(neg) };
  return g;
}
const neg = (r: Vec) => r.map((x) => -x);

/** Freedom of b relative to a from the mates between them alone. */
export function pairFreedom(f: Frame, mates: KinMate[], reading: Reading = "joint", dedupe = 0): Freedom {
  if (!mates.length) return { kind: "free", dof: 6, oneSided: [], text: "free: the parts do not touch and no mate joins them" };
  const known = mates.filter((m) => m.kind !== "undetermined");
  const unknown = mates.filter((m) => m.kind === "undetermined");
  if (!known.length) return { kind: "undetermined", dof: null, oneSided: [], text: unknown.map((m) => m.basis ?? m.label).join("; ") };
  const a = mates[0].a, b = mates[0].b;
  const sys = buildSystem([a, b], orient(known, a), useFor(f, reading, new Set(), undefined, dedupe));
  const fr = relativeFreedom(f, sys, lineality(sys), a, b, dedupe);
  const why = unknown.map((m) => m.basis ?? m.label).join("; ");
  // an open relation lies between free and rigid: with it rigid the pair is fixed, so unless the recognised mates fix
  // the pair already, the freedom is not determined (rulings A1, A7)
  if (unknown.length && fr.kind !== "fixed") return { kind: "undetermined", dof: null, oneSided: [], text: `not determined: fixed if the open relation holds rigidly; ${fr.text} if it is free (open: ${why})` };
  if (unknown.length) fr.text += ` (from the recognised mates alone; open: ${why})`;
  return fr;
}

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

/** A part that is a body of revolution: the axes it may turn about without changing the assembly's geometry. */
export interface RoundPart {
  part: number;
  axis: Axis;
}

export interface SystemOptions {
  reading?: Reading;
  /** Parts that are bodies of revolution (their spin about that axis is idle) */
  round?: RoundPart[];
  /** Run the perturbation for mobilityNearby (default true) */
  nearby?: boolean;
  /** Points closer than this are one (mm) */
  dedupe?: number;
  /** Two round axes closer than this are one (mm); default ten times dedupe (the contact tolerance) */
  axisTol?: number;
  names?: string[];
}

export interface SystemResult {
  reading: Reading;
  rigidGroups: RigidGroup[];
  joints: GroupJoint[];
  sets: ConnectedSet[];
  unconnected: number[];
  restingContacts: number;
  skipped: { parts: number[]; reason: string }[];
  clamped: Set<number>;
}

/** Seeded uniform numbers in [0, 1) (a linear congruential generator: the same model gives the same report). */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Idle motions in a basis of both-way motions: a rigid group whose parts are all round about one axis turning about it,
 * nothing else moving (a pin spinning in its bores, a shaft with its pressed rings spinning in its bearings).
 */
function idleMotions(f: Frame, sys: System, L: Vec[], round: RoundPart[], names: string[], groups: number[][], axisTol: number): { group: number; part: number; text: string }[] {
  const out: { group: number; part: number; text: string }[] = [];
  const kept: Vec[] = [];
  if (!L.length) return out;
  const sameLine = (a: Axis, b: Axis) => {
    const c = cross3(a.direction, b.direction);
    if (Math.hypot(...c) > DIRECTION_TOL) return false;
    const d = sub3(b.point, a.point);
    const t = d[0] * a.direction[0] + d[1] * a.direction[1] + d[2] * a.direction[2];
    return Math.hypot(d[0] - t * a.direction[0], d[1] - t * a.direction[1], d[2] - t * a.direction[2]) <= axisTol;
  };
  groups.forEach((g, gi) => {
    for (const r of round.filter((x) => x.part === g[0])) {
      if (!g.every((p) => round.some((x) => x.part === p && sameLine(x.axis, r.axis)))) continue;
      // the twist turning the group about the axis relative to every other part of the set
      const w = r.axis.direction;
      const vc = cross3(w, sub3(f.c, r.axis.point)); // velocity at c of a unit turn about the axis
      const tw: Vec = [w[0] * f.L, w[1] * f.L, w[2] * f.L, vc[0], vc[1], vc[2]];
      const T = new Array<number>(sys.nv).fill(0);
      if (g.includes(sys.ground)) {
        for (const p of sys.parts) if (!g.includes(p)) { const c = sys.col.get(p)!; for (let i = 0; i < 6; i++) T[c + i] = -tw[i]; }
      } else for (const p of g) { const c = sys.col.get(p)!; for (let i = 0; i < 6; i++) T[c + i] = tw[i]; }
      const nT = norm(T);
      if (nT === 0) continue;
      let res = T.map((x) => x / nT);
      for (const q of L) {
        const s = dot(res, q);
        res = res.map((x, i) => x - s * q[i]);
      }
      if (norm(res) >= TWIST_SAME_TOL) continue;
      // count only independent idle turns: coaxial round groups turning together are the rigid turn of the whole set
      const T1 = T.map((x) => x / nT);
      if (rank([...kept, T1], sys.nv, RANK_TOL) <= kept.length) continue;
      kept.push(T1);
      out.push({ group: gi, part: g[0], text: "" });
    }
  });
  // one phrase per group (a sphere turns about three axes of its own)
  for (const o of out) {
    const k = out.filter((x) => x.group === o.group).length;
    const name = groups[o.group].map((p) => names[p] ?? `part ${p}`).join(" + ");
    const one = groups[o.group].length === 1;
    o.text = k > 1 ? `${name} turns about ${k} axes of its own (round about each): nothing else moves` : `${name} turns about ${one ? "its" : "their common"} own axis (${one ? "a body" : "bodies"} of revolution): nothing else moves`;
  }
  return out;
}

/** Rotation matrix (row-major) of the rotation vector r (radians), by Rodrigues' formula. */
function rotation(r: Vec3): number[] {
  const th = Math.hypot(r[0], r[1], r[2]);
  if (th === 0) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const [x, y, z] = [r[0] / th, r[1] / th, r[2] / th];
  const c = Math.cos(th), s = Math.sin(th), C = 1 - c;
  return [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C];
}
const apply3 = (R: number[], v: Vec3): Vec3 => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];

/** A mate's geometry carried by a rigid motion (points by P, directions by D); rows given directly stay. */
function moveGeom(g: MateGeom, P: (x: Vec3) => Vec3, D: (d: Vec3) => Vec3): MateGeom {
  if (g.type === "planar" || g.type === "width") return { ...g, normal: D(g.normal), points: g.points.map(P) };
  if (g.type === "coaxial" || g.type === "axial") return { ...g, axis: { point: P(g.axis.point), direction: D(g.axis.direction) } };
  if (g.type === "surface") return { ...g, samples: g.samples.map((x) => ({ point: P(x.point), normal: D(x.normal) })) };
  return g;
}

/**
 * The mates at a pose nearby: every part moved by the small motion s T of the system (a rigid motion, the rotation
 * exact), each mate's geometry carried by its first part. The joints hold there to second order in s.
 */
function movedMates(f: Frame, sys: System, mates: KinMate[], T: Vec, s: number): KinMate[] {
  return mates.map((m) => {
    const t = twistOf(sys, T, m.a);
    if (t.every((x) => x === 0)) return m;
    const R = rotation([(s * t[0]) / f.L, (s * t[1]) / f.L, (s * t[2]) / f.L]);
    const v: Vec3 = [s * t[3], s * t[4], s * t[5]];
    const P = (x: Vec3) => add3(add3(f.c, apply3(R, sub3(x, f.c))), v);
    return { ...m, geoms: m.geoms.map((g) => moveGeom(g, P, (d) => apply3(R, d))) };
  });
}

/**
 * A generic small motion the system allows: a seeded random combination of its both-way motions and of one motion
 * opening each unilateral contact that can open (a sum of allowed motions is allowed: the cone is convex).
 */
function genericMotion(sys: System, L: Vec[], NE: Vec[], rnd: () => number, bothWaysOnly: boolean): Vec | null {
  const T = new Array<number>(sys.nv).fill(0);
  for (const q of L) {
    const c = 2 * rnd() - 1;
    for (let i = 0; i < sys.nv; i++) T[i] += c * q[i];
  }
  if (!bothWaysOnly) for (const u of sys.U) {
    const q = new Array<number>(sys.nv).fill(0);
    for (const r of u.rows) for (let i = 0; i < sys.nv; i++) q[i] += r[i];
    const t = feasibleAlong(sys, NE, q);
    if (!t) continue;
    const n = norm(t), c = rnd();
    if (n > 0) for (let i = 0; i < sys.nv; i++) T[i] += (c * t[i]) / n;
  }
  return norm(T) > 0 ? T : null;
}

interface Solved {
  sys: System;
  L: Vec[];
  NE: Vec[];
}
const solve = (sys: System): Solved => ({ sys, L: lineality(sys), NE: sys.nv ? nullspace(sys.E, sys.nv) : [] });

/** Rigid groups of a system: equal twists in every both-way motion, and no relative motion in the cone either way. */
function groupsOf(s: Solved, parts: number[]): number[][] {
  const same = (p: number, q: number) => s.L.every((T) => {
    const a = twistOf(s.sys, T, p), b = twistOf(s.sys, T, q);
    return a.every((x, i) => Math.abs(x - b[i]) < TWIST_SAME_TOL);
  }) && !relativeMotionExists(s.sys, s.NE, p, q);
  const groups: number[][] = [];
  for (const p of parts) {
    const g = groups.find((gr) => same(gr[0], p));
    if (g) g.push(p);
    else groups.push([p]);
  }
  return groups;
}

/** Dimension of the relative motions of b with respect to a among the both-way motions L. */
function relRank(sys: System, L: Vec[], a: number, b: number): number {
  const rows = L.map((T) => {
    const ta = twistOf(sys, T, a), tb = twistOf(sys, T, b);
    return tb.map((x, i) => x - ta[i]);
  });
  // entries below TWIST_SAME_TOL are zero (the same test that joins two parts into a group); the basis is orthonormal
  const big = rows.filter((r) => r.some((x) => Math.abs(x) >= TWIST_SAME_TOL));
  return big.length ? rank(big, 6) : 0;
}

const partitionKey = (gs: number[][]) => gs.map((g) => [...g].sort((x, y) => x - y).join("+")).sort().join(" ");
const sameFreedom = (a: Freedom, b: Freedom) => a.kind === b.kind && a.dof === b.dof && a.oneSided.length === b.oneSided.length && a.oneSided.every((o, i) => o.text === b.oneSided[i].text);

/**
 * Round pins that locate one part on another through a second: for each two parts X and Y, the pins with a coaxial
 * mate to Y and a mate to X, on distinct parallel axes. Two or more such pins over-constrain X on Y (ruling A13).
 */
function pinPatterns(mates: KinMate[], inSet: Set<number>, nm: (i: number) => string, round: RoundPart[]): string[] {
  const coax = mates.filter((m) => m.kind === "coaxial" && inSet.has(m.a) && inSet.has(m.b));
  const located = new Map<string, { x: number; y: number; axes: Axis[]; pins: number[] }>();
  for (const m of coax)
    for (const [pin, y] of [[m.a, m.b], [m.b, m.a]]) {
      const g = m.geoms.find((x) => x.type === "coaxial");
      if (!g || g.type !== "coaxial") continue;
      // a pin: a part that is a body of revolution about the fit's axis
      if (!round.some((r) => r.part === pin && Math.abs(Math.abs(dot(r.axis.direction, g.axis.direction)) - 1) < DIRECTION_TOL)) continue;
      for (const o of mates) {
        if (o === m || o.kind === "undetermined" || (o.a !== pin && o.b !== pin)) continue;
        if (o.kind !== "coaxial" && o.kind !== "fixed") continue;
        const x = o.a === pin ? o.b : o.a;
        if (x === y || !inSet.has(x)) continue;
        const key = x < y ? `${x},${y}` : `${y},${x}`;
        const e = located.get(key) ?? { x: Math.min(x, y), y: Math.max(x, y), axes: [], pins: [] };
        const ax = g.axis;
        if (!e.pins.includes(pin) && e.axes.every((b) => Math.abs(Math.abs(dot(b.direction, ax.direction)) - 1) < DIRECTION_TOL && Math.hypot(...cross3(sub3(b.point, ax.point), b.direction)) > 0)) {
          e.axes.push(ax);
          e.pins.push(pin);
        }
        located.set(key, e);
      }
    }
  const out: string[] = [];
  for (const e of located.values())
    if (e.pins.length >= 2)
      out.push(`${e.pins.length} round pins (${e.pins.map(nm).join(", ")}) locate ${nm(e.x)} on ${nm(e.y)}: one round pin and a planar face locate it; each further round pin constrains the same motions again, so the hole spacing must match the pin spacing; a diamond (relieved) pin or a slotted hole for the second removes that`);
  return out;
}

/**
 * Rigid groups, joints and mobility of every connected set, in one reading:
 * - joint (default): a size-on-size fit is a cylindrical joint at zero play; contacts are frictionless;
 * - fastened: a size-on-size fit holds rigidly, and a planar contact that can open without the fastened fits but not
 *   with them is clamped and taken to hold by friction under preload (assumptions of that reading).
 * Decided fits (press fit as modelled, thread drawn plain, a caller's hint) hold the same in both readings.
 *
 * Open pairs (rulings A1, A7): a relation not determined (time limit, an overlap with no reading, a contact not
 * classified) is bounded by its two extremes, free (no constraint) and rigid (fixed): the true constraint lies between,
 * so the set's motions lie between those of the two extremes. Where the extremes differ, mobility is a range and a joint
 * is not determined; nothing is stated from one extreme alone.
 *
 * Singular poses (ruling A2): two parts are one rigid group only when they also stay together at a pose nearby that the
 * joints allow (the parts moved by a generic small motion of the set). A part with no velocity at the pose drawn
 * although the mechanism moves (a crank and coupler in line: a dead centre) is reported as such, not as rigid.
 */
export function analyzeSystem(f: Frame, nParts: number, mates: KinMate[], opts: SystemOptions = {}): SystemResult {
  const reading = opts.reading ?? "joint";
  const dedupe = opts.dedupe ?? 0;
  const names = opts.names ?? [];
  const nm = (i: number) => names[i] ?? `part ${i}`;
  const comps = components(nParts, mates);
  const rigidGroups: RigidGroup[] = [];
  const joints: GroupJoint[] = [];
  const sets: ConnectedSet[] = [];
  const unconnected: number[] = [];
  const skipped: { parts: number[]; reason: string }[] = [];
  const clamped = new Set<number>();
  const groupOf = new Array<number>(nParts).fill(-1);
  const delta = NEARBY_SHARE * f.L;
  const nearbyInfo = {
    size: delta,
    trials: NEARBY_TRIALS,
    why: `every joint position moved by ${fmt(delta)} mm (0.1 percent of the model's half diagonal) in a seeded random direction, directions kept: far above the rank threshold, small against the geometry`,
  };
  const empty = (parts: number[], reason: string): ConnectedSet => ({ parts, mobility: null, mobilityRange: null, idle: [], redundant: null, mobilityNearby: null, nearby: nearbyInfo, notDetermined: [reason], singular: [], rigidIfOpenHold: null, text: reason });
  for (const parts of comps) {
    if (parts.length === 1) {
      unconnected.push(parts[0]);
      continue;
    }
    if (parts.length > KINEMATICS_MAX_PARTS) {
      const reason = `${parts.length} connected parts exceed the motion-analysis limit of ${KINEMATICS_MAX_PARTS}`;
      skipped.push({ parts, reason });
      sets.push({ ...empty(parts, reason), text: `not analysed: ${reason}` });
      continue;
    }
    const g0 = rigidGroups.length, j0 = joints.length;
    try {
      const inSet = new Set(parts);
      const local = new Set<number>();
      if (reading === "fastened") {
        const geo = buildSystem(parts, mates, useFor(f, "joint", new Set(), undefined, dedupe));
        const fast = buildSystem(parts, mates, useFor(f, "fastened", new Set(), undefined, dedupe));
        const openG = openable(geo);
        const openF = openable(fast);
        for (const i of openG) if (!openF.has(i) && mates[i].kind === "planar") local.add(i);
        for (const i of local) clamped.add(i);
      }
      const use = useFor(f, reading, local, undefined, dedupe);
      const held = solve(buildSystem(parts, mates, use));
      const L = held.L;
      // open pairs: their rigid extreme
      const open = mates.filter((m) => m.kind === "undetermined" && inSet.has(m.a) && inSet.has(m.b));
      const notDetermined = open.map((m) => `${nm(m.a)} / ${nm(m.b)}: ${m.basis ?? m.label}`);
      const fix = open.length ? solve(buildSystem(parts, mates, (m, i) => (m.kind === "undetermined" ? { bilateral: fixedRows(), unilateral: [] } : use(m, i)))) : null;
      let groups = groupsOf(held, parts);
      // singular pose: regroup at a pose nearby
      const singular: string[] = [];
      const split = new Set<number>();
      let moved: Solved | null = null;
      if (groups.length > 1) {
        const T = genericMotion(held.sys, L, held.NE, lcg(NEARBY_SEED + 1 + parts[0]), L.length > 0);
        if (T) {
          let big = 0;
          for (const p of parts) {
            const t = twistOf(held.sys, T, p);
            big = Math.max(big, Math.hypot(t[0], t[1], t[2]) + Math.hypot(t[3], t[4], t[5]));
          }
          moved = solve(buildSystem(parts, movedMates(f, held.sys, mates, T, delta / big), use));
          const regrouped: number[][] = [];
          for (const g of groups) {
            if (g.length === 1) {
              regrouped.push(g);
              continue;
            }
            const sub = groupsOf(moved, g);
            for (const x of sub.slice(1)) {
              for (const p of x) split.add(p);
              singular.push(`${x.map(nm).join(" + ")} ${x.length > 1 ? "do" : "does"} not move at this instant although the mechanism does: the pose drawn is singular (a dead centre or a toggle position), and ${x.length > 1 ? "they move" : "it moves"} relative to ${sub[0].map(nm).join(" + ")} at poses nearby`);
            }
            regrouped.push(...sub);
          }
          groups = regrouped;
        }
      }
      const fixGroups = fix ? groupsOf(fix, parts) : null;
      const rigidIfOpenHold = fixGroups && partitionKey(fixGroups) !== partitionKey(groups) ? fixGroups : null;
      const base = rigidGroups.length;
      for (const g of groups) {
        const idx = rigidGroups.length;
        const inG = new Set(g);
        const basis: string[] = [];
        mates.forEach((m, i) => {
          if (!inG.has(m.a) || !inG.has(m.b) || m.kind === "undetermined") return;
          if (m.kind === "fixed") basis.push(`${m.label}: ${m.basis ?? "holds rigidly"}`);
          else if (m.undecided && reading === "fastened") basis.push(`${m.label}: size-on-size fit taken as fastened (an assumption of the fastened reading)`);
          else if (local.has(i)) basis.push(`${m.label}: clamped, taken to hold by friction under preload (an assumption of the fastened reading)`);
        });
        if (g.length > 1 && !basis.length) basis.push(`no relative motion is possible either way, at the pose drawn and at a pose nearby: the contacts and fits between them hold them${open.length ? " (from the recognised mates; the open pairs can only join parts further)" : ""}`);
        for (const p of g) groupOf[p] = idx;
        rigidGroups.push({ index: idx, parts: g, basis });
      }
      // joints between groups that share a mate
      const firstJoint = joints.length;
      const links = new Map<string, { known: boolean; unknown: string[] }>();
      for (const m of mates) {
        if (!inSet.has(m.a) || !inSet.has(m.b)) continue;
        const ga = groupOf[m.a], gb = groupOf[m.b];
        if (ga === gb || ga < base || gb < base) continue;
        const key = ga < gb ? `${ga},${gb}` : `${gb},${ga}`;
        const e = links.get(key) ?? { known: false, unknown: [] };
        if (m.kind === "undetermined") e.unknown.push(m.basis ?? m.label);
        else e.known = true;
        links.set(key, e);
      }
      for (const [key, e] of links) {
        const [ga, gb] = key.split(",").map(Number);
        const ra = rigidGroups[ga].parts[0], rb = rigidGroups[gb].parts[0];
        let freedom: Freedom;
        if (!e.known) freedom = { kind: "undetermined", dof: null, oneSided: [], text: `not determined: ${e.unknown.join("; ")}` };
        else {
          freedom = relativeFreedom(f, held.sys, L, ra, rb, dedupe);
          const ff = fix ? relativeFreedom(f, fix.sys, fix.L, ra, rb, dedupe) : null;
          if (ff && !sameFreedom(freedom, ff))
            freedom = { kind: "undetermined", dof: null, oneSided: [], text: `not determined: it depends on ${open.length} open pair${open.length > 1 ? "s" : ""} of the set (see notDetermined): ${ff.text} if they hold rigidly; ${freedom.text} if they are free` };
          else {
            if (e.unknown.length) freedom.text += ` (from the recognised mates only: ${e.unknown.join("; ")})`;
            // singular: fewer relative motions both ways at the pose drawn than at the pose nearby
            if (moved && ([...rigidGroups[ga].parts, ...rigidGroups[gb].parts].some((p) => split.has(p)) || relRank(held.sys, L, ra, rb) < relRank(moved.sys, moved.L, ra, rb))) {
              const fm = relativeFreedom(f, moved.sys, moved.L, ra, rb, dedupe);
              freedom = { ...fm, text: `${fm.text}, at a pose nearby; at the pose drawn the relative motion vanishes for a small motion of the others although the mechanism moves: a singular pose (a dead centre or a toggle position)` };
              const who = `${rigidGroups[gb].parts.map(nm).join(" + ")} relative to ${rigidGroups[ga].parts.map(nm).join(" + ")}`;
              if (!singular.some((x) => x.includes(who))) singular.push(`${who}: no motion at this instant although the mechanism moves; the pose drawn is singular (a dead centre or a toggle position) and ${fm.kind} at poses nearby`);
            }
          }
        }
        joints.push({ groupA: ga, groupB: gb, freedom });
      }
      // mobility, idle turns, redundancy, mobility nearby (rulings RA7, A7)
      const idle = idleMotions(f, held.sys, L, opts.round ?? [], names, groups, opts.axisTol ?? 10 * dedupe);
      const mobFree = L.length - idle.length;
      let mobility: number | null = mobFree;
      let mobilityRange: [number, number] | null = null;
      if (fix) {
        const idleFix = idleMotions(f, fix.sys, fix.L, opts.round ?? [], names, fixGroups!, opts.axisTol ?? 10 * dedupe);
        const mobFix = fix.L.length - idleFix.length;
        mobility = null;
        mobilityRange = [Math.min(mobFix, mobFree), Math.max(mobFix, mobFree)];
      }
      // a joint that turns a round group about its own axis says so, so that the joint and the set's mobility agree (RA6)
      for (const j of joints.slice(firstJoint)) {
        if (j.freedom.dof === null || j.freedom.dof === 0) continue;
        for (const g of [j.groupA, j.groupB]) {
          const k = idle.filter((x) => x.group === g - base).length;
          if (!k) continue;
          const name = rigidGroups[g].parts.map(nm).join(" + ");
          j.freedom.text += `; ${name} ${rigidGroups[g].parts.length > 1 ? "are" : "is"} round about ${k > 1 ? `${k} axes of ${rigidGroups[g].parts.length > 1 ? "their" : "its"} own` : `${rigidGroups[g].parts.length > 1 ? "their common" : "its own"} axis`}: ${k > 1 ? "those turns move" : "that turn moves"} nothing else and ${k > 1 ? "are" : "is"} counted as idle, not as mobility`;
        }
      }
      let redundant: number | null = null;
      if (!open.length) {
        let pairSum = 0;
        for (const rows of held.sys.pairRows.values()) pairSum += rank(rows, 6);
        const allRows = [...held.sys.E, ...held.sys.U.flatMap((u) => u.rows)];
        redundant = pairSum - rank(allRows, held.sys.nv);
      }
      let mobilityNearby: number | null = null;
      if (opts.nearby !== false && !open.length) {
        const rnd = lcg(NEARBY_SEED + parts[0]);
        for (let t = 0; t < NEARBY_TRIALS; t++) {
          const shifts: Vec3[] = mates.map(() => {
            const z = 2 * rnd() - 1, th = 2 * Math.PI * rnd(), s = Math.sqrt(1 - z * z);
            return [delta * s * Math.cos(th), delta * s * Math.sin(th), delta * z];
          });
          const sys = buildSystem(parts, mates, useFor(f, reading, local, shifts, dedupe));
          const m = Math.max(0, lineality(sys).length - idle.length);
          mobilityNearby = mobilityNearby === null ? m : Math.min(mobilityNearby, m);
        }
      }
      const words: string[] = [];
      if (mobilityRange) {
        const n = open.length, they = n > 1 ? "they" : "it";
        words.push(mobilityRange[0] === mobilityRange[1]
          ? `mobility ${mobilityRange[0]} whether the ${n} open pair${n > 1 ? "s" : ""} (not determined: see notDetermined) hold rigidly or are free`
          : `mobility not determined: between ${mobilityRange[0]} (if the ${n} open pair${n > 1 ? "s" : ""} hold rigidly) and ${mobilityRange[1]} (if ${they} ${n > 1 ? "are" : "is"} free); see notDetermined`);
      } else words.push(`mobility ${mobility}`);
      if (idle.length) words.push(`besides ${idle.length} idle turn${idle.length > 1 ? "s" : ""} (${[...new Set(idle.map((x) => x.text))].join("; ")})`);
      words.push(...singular);
      if (rigidIfOpenHold) words.push(`rigid groups not determined in full: if the open pairs hold rigidly, the groups are ${rigidIfOpenHold.filter((g) => g.length > 1).map((g) => g.map(nm).join(" + ")).join("; ")}`);
      if (redundant !== null && redundant > 0) {
        words.push(`redundant constraints ${redundant} (information, not a fault): the joints constrain ${redundant} motion${redundant > 1 ? "s" : ""} more than once, so the parts go together only with matching positions and sizes, or with play; designs keep this on purpose for stiffness or remove it`);
        words.push(...pinPatterns(mates, inSet, nm, opts.round ?? []));
      }
      if (mobilityNearby !== null && mobility !== null && mobilityNearby < mobility)
        words.push(`mobility ${mobilityNearby} once the joints are moved slightly: moves only with these exact dimensions, or only infinitesimally (a dead-centre position or a parallel linkage): not told apart here`);
      sets.push({ parts, mobility, mobilityRange, idle: idle.map(({ part, text }) => ({ part, text })), redundant, mobilityNearby, nearby: nearbyInfo, notDetermined, singular, rigidIfOpenHold, text: words.join("; ") });
    } catch (e) {
      if (!(e instanceof LpUndetermined)) throw e;
      // the motion solver did not settle: the set is reported as not determined, each part on its own
      rigidGroups.length = g0;
      joints.length = j0;
      const reason = `the motion solver did not settle (${e.message})`;
      for (const p of parts) {
        groupOf[p] = rigidGroups.length;
        rigidGroups.push({ index: rigidGroups.length, parts: [p], basis: [`not determined: ${reason}`] });
      }
      sets.push({ ...empty(parts, reason), text: `not determined: ${reason}` });
    }
  }
  const restingContacts = joints.filter((j) => j.freedom.kind === "resting").length;
  return { reading, rigidGroups, joints, sets, unconnected, restingContacts, skipped, clamped };
}

export const JOINT_READING_ASSUMPTIONS = [
  "Parts are rigid; motions are small motions about the modelled position.",
  "Contacts are frictionless. A planar contact is unilateral: the parts may separate along its normal, not press further; motions possible one way only are listed as such, and a motion feasible both ways is free.",
  "A coaxial fit with a guiding clearance is read at its nominal (zero-play) position: it locates the shaft radially; the clearance is reported separately as play. A wider clearance (beyond H11/c11 at the size) does not locate.",
  "A size-on-size cylinder fit is read as a joint at zero play (it turns and slides unless stopped): geometry cannot tell a running fit from a press fit or a thread. Each such fit is listed as undecided and the fastened reading is given in short.",
  "Two nested coaxial rings with flush end faces and a wide gap are read as a rolling bearing whose rolling elements are not modelled: radial and axial location assumed.",
  "Two parts are one rigid group only when no relative motion is possible either way; parts that can still separate one way are joined by a joint with no motion both ways (a resting contact).",
];

export const FASTENED_READING_ASSUMPTIONS = [
  ...JOINT_READING_ASSUMPTIONS.slice(0, 3),
  "Fastened reading: a size-on-size cylinder fit is taken as fastened (a thread or a press fit); a planar contact that can open without the fastened fits but not with them is clamped and taken to hold by friction under preload.",
  ...JOINT_READING_ASSUMPTIONS.slice(4),
];
