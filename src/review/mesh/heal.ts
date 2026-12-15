// Healing cracks before the mesh gate. CAD exports (STL above all) often leave small cracks: the same corner
// written twice a rounding apart, or an edge on one face split by a vertex the face across does not have (a
// T-junction). Both leave edges used by one triangle, and the gate would refuse the part as open.
//
// Healing runs only when the gate finds open edges, so a mesh that was already closed is never touched. It works on
// the open boundary alone:
//  1. Weld: boundary vertices closer than epsW (Euclidean) are merged, every pair within epsW joining one group
//     (union-find, so the groups do not depend on the order of the triangles); a group takes the coordinates of
//     its lexicographically smallest member.
//  2. T-junctions: a boundary vertex lying within epsW of the inside of an open edge (and farther than epsW from
//     both its ends) splits that edge: the triangle on it is split into a fan at those points.
// If open edges remain, the mesh is refused with a description of them (MeshDefectError "open").
//
// epsW = 1e-5 of the bounding-box diagonal: about ten times the rounding of a six-digit ASCII STL at that size.
// Only vertices on open edges move, so two closed walls however close are never joined.
import type { Budget } from "../budget";
import { MeshDefectError } from "./gate";

/** Weld tolerance for healing, as a fraction of the bounding-box diagonal (see the file comment). */
export const HEAL_EPS_FRACTION = 1e-5;

export interface HealResult {
  /** Positions of the healed mesh (unused vertices dropped), xyz */
  P: Float64Array;
  /** Triangles of the healed mesh (degenerate ones dropped) */
  T: Uint32Array;
  /** Per healed triangle, the input triangle it comes from */
  parent: Uint32Array;
  welded: number;
  /** Points inserted into open edges (T-junctions) */
  inserted: number;
  closed: number;
  /** Largest distance closed, mm */
  largestGap: number;
  note: string;
}

const fmt = (v: number) => (v === 0 ? "0" : v >= 0.01 ? Number(v.toPrecision(3)).toString() : v.toExponential(2));

/** Open half-edges of the live triangles: [from, to, triangle] per open edge, sorted by (low, high) vertex. */
function openEdges(T: Uint32Array, live: Uint8Array, budget?: Budget): number[][] {
  const keys: number[][] = [];
  for (let t = 0; t < live.length; t++) {
    if (!live[t]) continue;
    budget?.tick();
    for (let e = 0; e < 3; e++) {
      const a = T[3 * t + e], b = T[3 * t + ((e + 1) % 3)];
      keys.push([Math.min(a, b), Math.max(a, b), a, b, t, e]);
    }
  }
  keys.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[4] - y[4] || x[5] - y[5]);
  const out: number[][] = [];
  for (let i = 0; i < keys.length; ) {
    let j = i + 1;
    while (j < keys.length && keys[j][0] === keys[i][0] && keys[j][1] === keys[i][1]) j++;
    if (j - i === 1) out.push([keys[i][2], keys[i][3], keys[i][4], keys[i][5]]);
    i = j;
  }
  return out;
}

/** Same rule as the gate: a triangle with a repeated vertex is no part of the surface; every other one is. */
function liveTriangles(T: Uint32Array): Uint8Array {
  const n = T.length / 3;
  const live = new Uint8Array(n);
  for (let t = 0; t < n; t++) {
    const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
    if (a !== b && b !== c && a !== c) live[t] = 1;
  }
  return live;
}

const dist = (P: Float64Array, a: number, b: number) => Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
const lexLess = (P: Float64Array, a: number, b: number) => {
  for (let k = 0; k < 3; k++) if (P[3 * a + k] !== P[3 * b + k]) return P[3 * a + k] < P[3 * b + k];
  return a < b;
};

/**
 * Heal the welded mesh (P, T; `eps` the gate's weld tolerance, `epsW` the healing tolerance). Returns the healed
 * mesh, or throws MeshDefectError("open") describing what is still open.
 */
export function healMesh(P0: Float64Array, T0: Uint32Array, eps: number, epsW: number, budget?: Budget): HealResult {
  const nV = P0.length / 3;
  let T = T0.slice();
  let live = liveTriangles(T);
  const open0 = openEdges(T, live, budget);
  const before = open0.length;

  // 1. Weld the boundary vertices within epsW of one another.
  const bnd = [...new Set(open0.flatMap((e) => [e[0], e[1]]))].sort((x, y) => x - y);
  const parentOf = new Int32Array(nV).map((_, i) => i);
  const find = (v: number): number => {
    while (parentOf[v] !== v) {
      parentOf[v] = parentOf[parentOf[v]];
      v = parentOf[v];
    }
    return v;
  };
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra === rb) return;
    if (lexLess(P0, ra, rb)) parentOf[rb] = ra;
    else parentOf[ra] = rb;
  };
  const cell = epsW;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  for (const v of bnd) {
    const g = [0, 1, 2].map((k) => Math.floor(P0[3 * v + k] / cell));
    const k0 = key(g[0], g[1], g[2]);
    const list = grid.get(k0);
    if (list) list.push(v);
    else grid.set(k0, [v]);
  }
  let largestGap = 0;
  for (const v of bnd) {
    budget?.tick();
    const g = [0, 1, 2].map((k) => Math.floor(P0[3 * v + k] / cell));
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const u of grid.get(key(g[0] + dx, g[1] + dy, g[2] + dz)) ?? []) {
            if (u <= v) continue;
            const d = dist(P0, u, v);
            if (d <= epsW) {
              union(u, v);
              largestGap = Math.max(largestGap, d);
            }
          }
  }
  let welded = 0;
  for (const v of bnd) if (find(v) !== v) welded++;
  if (welded) {
    for (let i = 0; i < T.length; i++) T[i] = find(T[i]);
    live = liveTriangles(T);
  }

  // 2. Split open edges at boundary vertices lying on them (T-junctions).
  const open1 = welded ? openEdges(T, live, budget) : open0;
  const cand = [...new Set(open1.flatMap((e) => [e[0], e[1]]))].sort((a, b) => P0[3 * a] - P0[3 * b] || a - b);
  const xs = cand.map((v) => P0[3 * v]);
  const lowerBound = (x: number) => {
    let lo = 0, hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  // Per triangle, per edge (0..2): the points to insert, with their parameter along the edge as the triangle runs it.
  const splits = new Map<number, [number, number][][]>();
  let inserted = 0;
  for (const [a, b, t, e] of open1) {
    const ax = P0[3 * a], bx = P0[3 * b];
    const ex = P0[3 * b] - ax, ey = P0[3 * b + 1] - P0[3 * a + 1], ez = P0[3 * b + 2] - P0[3 * a + 2];
    const l2 = ex * ex + ey * ey + ez * ez;
    if (!(l2 > 0)) continue;
    for (let i = lowerBound(Math.min(ax, bx) - epsW); i < cand.length && xs[i] <= Math.max(ax, bx) + epsW; i++) {
      budget?.tick();
      const v = cand[i];
      if (v === a || v === b || dist(P0, v, a) <= epsW || dist(P0, v, b) <= epsW) continue;
      const wx = P0[3 * v] - ax, wy = P0[3 * v + 1] - P0[3 * a + 1], wz = P0[3 * v + 2] - P0[3 * a + 2];
      const s = (wx * ex + wy * ey + wz * ez) / l2;
      if (!(s > 0 && s < 1)) continue;
      const d = Math.hypot(wx - s * ex, wy - s * ey, wz - s * ez);
      if (d > epsW) continue;
      largestGap = Math.max(largestGap, d);
      let per = splits.get(t);
      if (!per) splits.set(t, (per = [[], [], []]));
      per[e].push([s, v]);
      inserted++;
    }
  }

  // Rebuild: live triangles in order, each split one replaced in place by its fan.
  const outT: number[] = [];
  const parent: number[] = [];
  const extra: number[] = [];
  const nTri = T.length / 3;
  for (let t = 0; t < nTri; t++) {
    if (!live[t]) continue;
    const c = [T[3 * t], T[3 * t + 1], T[3 * t + 2]];
    const per = splits.get(t);
    if (!per) {
      outT.push(c[0], c[1], c[2]);
      parent.push(t);
      continue;
    }
    for (const list of per) list.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const used = per.map((l) => l.length > 0);
    if (used.filter(Boolean).length === 1) {
      // Fan from the corner opposite the split edge.
      const e = used.indexOf(true);
      const chain = [c[e], ...per[e].map((p) => p[1]), c[(e + 1) % 3]];
      const apex = c[(e + 2) % 3];
      for (let i = 0; i + 1 < chain.length; i++) {
        outT.push(chain[i], chain[i + 1], apex);
        parent.push(t);
      }
    } else {
      // Several edges split: fan from a new vertex at the centroid.
      const g = nV + extra.length / 3;
      for (let k = 0; k < 3; k++) extra.push((P0[3 * c[0] + k] + P0[3 * c[1] + k] + P0[3 * c[2] + k]) / 3);
      const ring: number[] = [];
      for (let e = 0; e < 3; e++) ring.push(c[e], ...per[e].map((p) => p[1]));
      for (let i = 0; i < ring.length; i++) {
        outT.push(ring[i], ring[(i + 1) % ring.length], g);
        parent.push(t);
      }
    }
  }
  const Pall = new Float64Array(P0.length + extra.length);
  Pall.set(P0);
  Pall.set(extra, P0.length);
  // Drop unused vertices (those welded into another), keeping the order of the rest.
  const used = new Uint8Array(Pall.length / 3);
  for (const v of outT) used[v] = 1;
  const newIndex = new Int32Array(used.length).fill(-1);
  let n = 0;
  for (let v = 0; v < used.length; v++) if (used[v]) newIndex[v] = n++;
  const P = new Float64Array(3 * n);
  for (let v = 0; v < used.length; v++) if (used[v]) for (let k = 0; k < 3; k++) P[3 * newIndex[v] + k] = Pall[3 * v + k];
  T = Uint32Array.from(outT, (v) => newIndex[v]);

  // What is still open?
  const liveAfter = liveTriangles(T);
  const rest = openEdges(T, liveAfter, budget);
  if (rest.length) throw describeOpen(P, rest, epsW, budget);
  const closed = before;
  const note =
    `The mesh had cracks: ${closed} open edge${closed === 1 ? "" : "s"} closed by welding ${welded} ${welded === 1 ? "vertex" : "vertices"} and ` +
    `splitting edges at ${inserted} T-junction${inserted === 1 ? "" : "s"}; the largest gap closed was ${fmt(largestGap)} mm (healing closes gaps up to ${fmt(epsW)} mm on this part, 1e-5 of its size).`;
  return { P, T, parent: Uint32Array.from(parent), welded, inserted, closed, largestGap, note };
}

/** The refusal for what is still open: loops, the longest loop's length, the largest gap and the healing tolerance. */
export function describeOpen(P: Float64Array, open: number[][], epsW: number, budget?: Budget): MeshDefectError {
  // Loops: connected groups of open edges.
  const verts = [...new Set(open.flatMap((e) => [e[0], e[1]]))];
  const idx = new Map(verts.map((v, i) => [v, i]));
  const up = verts.map((_, i) => i);
  const find = (i: number): number => {
    while (up[i] !== i) {
      up[i] = up[up[i]];
      i = up[i];
    }
    return i;
  };
  for (const [a, b] of open) up[find(idx.get(a)!)] = find(idx.get(b)!);
  const loops = new Map<number, number[][]>();
  for (const e of open) {
    const r = find(idx.get(e[0])!);
    const l = loops.get(r);
    if (l) l.push(e);
    else loops.set(r, [e]);
  }
  let longest = 0;
  for (const edges of loops.values()) longest = Math.max(longest, edges.reduce((s, [a, b]) => s + dist(P, a, b), 0));
  // The gap at an open vertex: its distance to the nearest open edge that does not touch it (across a crack, the
  // edge on the other side; in a missing triangle, the far side). The largest gap is the largest of those. Edges are
  // searched outward from the vertex in order of their midpoints along x, stopping once no closer edge can come.
  const mids = open.map(([a, b]) => (P[3 * a] + P[3 * b]) / 2);
  const half = open.map(([a, b]) => dist(P, a, b) / 2);
  const hMax = half.reduce((m, h) => Math.max(m, h), 0);
  const order = open.map((_, i) => i).sort((i, j) => mids[i] - mids[j] || i - j);
  const sortedMid = order.map((i) => mids[i]);
  let gap = 0;
  for (const v of verts) {
    const x = P[3 * v];
    let lo = 0, hi = order.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (sortedMid[m] < x) lo = m + 1;
      else hi = m;
    }
    let best = Infinity;
    for (let step = 0, i = lo - 1, j = lo; i >= 0 || j < order.length; step++) {
      budget?.tick();
      const left = i >= 0 ? x - sortedMid[i] : Infinity, right = j < order.length ? sortedMid[j] - x : Infinity;
      if (Math.min(left, right) > best + hMax) break;
      const k = left <= right ? order[i--] : order[j++];
      const [a, b] = open[k];
      if (a === v || b === v) continue;
      best = Math.min(best, pointSegment(P, v, a, b));
    }
    if (Number.isFinite(best)) gap = Math.max(gap, best);
  }
  const n = open.length, L = loops.size;
  return new MeshDefectError(
    "open",
    n,
    `the mesh is not closed: ${n} edge${n === 1 ? " is" : "s are"} used by only one triangle (holes or gaps in the surface), in ${L} open loop${L === 1 ? "" : "s"}, ` +
      `the longest ${fmt(longest)} mm round; the largest gap is ${fmt(gap)} mm, ` +
      `and cracks are closed only up to ${fmt(epsW)} mm on this part (1e-5 of its size); it does not enclose a solid`,
  );
}

function pointSegment(P: Float64Array, v: number, a: number, b: number): number {
  const ex = P[3 * b] - P[3 * a], ey = P[3 * b + 1] - P[3 * a + 1], ez = P[3 * b + 2] - P[3 * a + 2];
  const wx = P[3 * v] - P[3 * a], wy = P[3 * v + 1] - P[3 * a + 1], wz = P[3 * v + 2] - P[3 * a + 2];
  const l2 = ex * ex + ey * ey + ez * ez;
  const s = l2 > 0 ? Math.max(0, Math.min(1, (wx * ex + wy * ey + wz * ez) / l2)) : 0;
  return Math.hypot(wx - s * ex, wy - s * ey, wz - s * ez);
}
