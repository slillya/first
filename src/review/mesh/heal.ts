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
// The healing limit (healLimit) is the larger of 1e-5 of the bounding-box diagonal (about ten times the rounding
// of a six-digit ASCII STL at that size) and four single-precision steps at the largest coordinate (far from the
// origin, the file's own numbers cannot be closer than that).
// Only vertices on open edges move, so a closed wall is never moved. Where cracks lie closer together than the
// limit, so that welding would join edges of different cracks (an edge then used by more than two triangles),
// nothing is healed and the refusal says so.
//
// Slivers (repairSlivers): an exporter may close a T-junction with a triangle of no area (a, b and a point m on the
// edge ab), or of almost none. The mesh is then closed and healing never runs, but the sliver has no true normal and
// splits a face. Every triangle whose height (twice its area over its longest edge) is at most the healing limit is
// looked at, whatever its normal: where its tip m is used only by it and the two halves (a, m, c), (m, b, c) of one
// triangle, the halves are joined again into (a, b, c) and m goes; where m lies within the limit of a or b, it is
// merged into that corner (the edge between them is shorter than the limit); otherwise the triangle is dropped and
// the one across its longest edge is split at m (the usual T-junction repair), unless that one is thin too or a
// piece would be left as thin. Each repair moves the surface by at most the limit. A thin triangle neither repair can take
// is kept when it lies within STRIP_DEG of the triangle across (a needle or a narrow band of a finely tessellated
// curve), with a note, and refused when it turns further.
import type { Budget } from "../budget";
import { MeshDefectError } from "./gate";

const fmt = (v: number) => (v === 0 ? "0" : v >= 0.01 ? Number(v.toPrecision(3)).toString() : v.toExponential(2));

/** Healing limit, as a fraction of the bounding-box diagonal (see the file comment). */
export const HEAL_EPS_FRACTION = 1e-5;
/**
 * Healing limit far from the origin, in single-precision steps at the largest coordinate. Two roundings of one
 * corner differ by at most one step on each axis (sqrt 3 = 1.7 steps in space); four leaves room for a corner
 * computed twice through different arithmetic before it was rounded.
 */
export const HEAL_STEPS = 4;
/**
 * A triangle thinner than the limit that cannot be repaired (the triangle across its longest edge is thin too, or
 * splitting that one at its tip would leave a piece as thin) is part of the surface, and kept, when its normal lies
 * within this angle of that triangle's; turning further, it is a defect. The angle at which segmentation starts a
 * new face.
 */
export const STRIP_DEG = 20;

/** The spacing of single-precision numbers at x (one step), mm. */
export function float32Step(x: number): number {
  const a = Math.abs(x);
  if (!(a >= 2 ** -126)) return 2 ** -149;
  let e = Math.floor(Math.log2(a));
  if (2 ** e > a) e--;
  if (2 ** (e + 1) <= a) e++;
  return 2 ** (e - 23);
}

export interface HealLimit {
  /** The limit, mm */
  mm: number;
  /** How it was set, in words: "1e-5 of its size" or "four single-precision steps at 1000 mm from the origin" */
  why: string;
}

/** The healing limit for a part of this diagonal whose largest stored coordinate is maxAbs (both mm). */
export function healLimit(diag: number, maxAbs: number): HealLimit {
  const bySize = HEAL_EPS_FRACTION * diag, byStep = HEAL_STEPS * float32Step(maxAbs);
  return bySize >= byStep ? { mm: bySize, why: "1e-5 of its size" } : { mm: byStep, why: `four single-precision steps at ${fmt(maxAbs)} mm from the origin` };
}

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


/** Open half-edges of the live triangles ([from, to, triangle, edge] each, sorted by (low, high) vertex) and the number of edges used by more than two. */
function edgeStats(T: Uint32Array, live: Uint8Array, budget?: Budget): { open: number[][]; multi: number } {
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
  const open: number[][] = [];
  let multi = 0;
  for (let i = 0; i < keys.length; ) {
    budget?.tick();
    let j = i + 1;
    while (j < keys.length && keys[j][0] === keys[i][0] && keys[j][1] === keys[i][1]) j++;
    if (j - i === 1) open.push([keys[i][2], keys[i][3], keys[i][4], keys[i][5]]);
    else if (j - i > 2) multi++;
    i = j;
  }
  return { open, multi };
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
 * Rebuild the mesh with some triangles dropped and some split at points on their edges: `splits` maps a triangle to
 * its points per edge ([parameter along the edge as the triangle runs it, vertex]). A triangle split on one edge
 * becomes a fan from the opposite corner; on several, a fan from a new vertex at its centroid. Winding is kept.
 * Vertices no triangle uses any more are dropped, keeping the order of the rest.
 */
function rebuild(P0: Float64Array, T: Uint32Array, keep: Uint8Array, splits: Map<number, [number, number][][]>): { P: Float64Array; T: Uint32Array; parent: Uint32Array } {
  const nV = P0.length / 3;
  const outT: number[] = [];
  const parent: number[] = [];
  const extra: number[] = [];
  const nTri = T.length / 3;
  for (let t = 0; t < nTri; t++) {
    if (!keep[t]) continue;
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
      const e = used.indexOf(true);
      const chain = [c[e], ...per[e].map((p) => p[1]), c[(e + 1) % 3]];
      const apex = c[(e + 2) % 3];
      for (let i = 0; i + 1 < chain.length; i++) {
        outT.push(chain[i], chain[i + 1], apex);
        parent.push(t);
      }
    } else {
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
  const usedV = new Uint8Array(Pall.length / 3);
  for (const v of outT) usedV[v] = 1;
  const newIndex = new Int32Array(usedV.length).fill(-1);
  let n = 0;
  for (let v = 0; v < usedV.length; v++) if (usedV[v]) newIndex[v] = n++;
  const P = new Float64Array(3 * n);
  for (let v = 0; v < usedV.length; v++) if (usedV[v]) for (let k = 0; k < 3; k++) P[3 * newIndex[v] + k] = Pall[3 * v + k];
  return { P, T: Uint32Array.from(outT, (v) => newIndex[v]), parent: Uint32Array.from(parent) };
}

/**
 * Heal the welded mesh (P, T; `limit` the healing limit). Returns the healed mesh, or throws MeshDefectError("open")
 * describing what is still open, or saying that cracks lie too close together to be told apart.
 */
export function healMesh(P0: Float64Array, T0: Uint32Array, limit: HealLimit, budget?: Budget): HealResult {
  const epsW = limit.mm;
  const nV = P0.length / 3;
  let T: Uint32Array = T0.slice();
  let live = liveTriangles(T);
  const stats0 = edgeStats(T, live, budget);
  const open0 = stats0.open;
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
    budget?.tick();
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
  const tooClose = (multi: number) =>
    new MeshDefectError(
      "open",
      before,
      `the mesh is not closed: ${before} edge${before === 1 ? " is" : "s are"} used by only one triangle, and cracks or walls lie closer together than the healing limit ` +
        `(${fmt(epsW)} mm on this part, ${limit.why}), so it cannot be told which edges belong together: closing them would join ${multi} edge${multi === 1 ? "" : "s"} of different cracks. ` +
        `Nothing was healed; it does not enclose a solid`,
    );
  let open1 = open0;
  if (welded) {
    for (let i = 0; i < T.length; i++) T[i] = find(T[i]);
    live = liveTriangles(T);
    const st = edgeStats(T, live, budget);
    // Welding may close a crack only with the edges of that crack: an edge used by more than two triangles means
    // edges of two cracks (or two walls) were joined.
    if (st.multi > stats0.multi) throw tooClose(st.multi - stats0.multi);
    open1 = st.open;
  }

  // 2. Split open edges at boundary vertices lying on them (T-junctions).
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
  const out = rebuild(P0, T, live, splits);
  const P = out.P;
  T = out.T;

  // What is still open?
  const after = edgeStats(T, liveTriangles(T), budget);
  if (after.multi > stats0.multi) throw tooClose(after.multi - stats0.multi);
  if (after.open.length) throw describeOpen(P, after.open, limit, budget);
  const closed = before;
  const note =
    `The mesh had cracks: ${closed} open edge${closed === 1 ? "" : "s"} closed by welding ${welded} ${welded === 1 ? "vertex" : "vertices"} and ` +
    `splitting edges at ${inserted} T-junction${inserted === 1 ? "" : "s"}; the largest gap closed was ${fmt(largestGap)} mm (healing closes gaps up to ${fmt(epsW)} mm on this part, ${limit.why}).`;
  return { P, T, parent: out.parent, welded, inserted, closed, largestGap, note };
}

/**
 * The refusal for what is still open: the open boundaries (simple loops, or webs where open edges branch at a
 * vertex), the longest one's length, the largest gap and the healing limit.
 */
export function describeOpen(P: Float64Array, open: number[][], limit: HealLimit, budget?: Budget): MeshDefectError {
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
  const groups = new Map<number, number[][]>();
  for (const e of open) {
    const r = find(idx.get(e[0])!);
    const l = groups.get(r);
    if (l) l.push(e);
    else groups.set(r, [e]);
  }
  const degree = new Map<number, number>();
  for (const [a, b] of open) {
    degree.set(a, (degree.get(a) ?? 0) + 1);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }
  let longest = 0, webs = 0;
  for (const edges of groups.values()) {
    longest = Math.max(longest, edges.reduce((s, [a, b]) => s + dist(P, a, b), 0));
    if (edges.some(([a, b]) => degree.get(a) !== 2 || degree.get(b) !== 2)) webs++;
  }
  // The gap at an open vertex: its distance to the nearest open edge that does not touch it (across a crack, the
  // other side; in a missing triangle, the far side). Where the boundary folds back on itself at a vertex (two of its
  // open edges within 30 degrees of each other), the two sides of a crack meet there: the gap is 0. The largest gap
  // is the largest of those. Edges are searched outward in order of their midpoints along x.
  const mids = open.map(([a, b]) => (P[3 * a] + P[3 * b]) / 2);
  const hMax = open.reduce((m, [a, b]) => Math.max(m, dist(P, a, b) / 2), 0);
  const order = open.map((_, i) => i).sort((i, j) => mids[i] - mids[j] || i - j);
  const sortedMid = order.map((i) => mids[i]);
  const lower = (x: number) => {
    let lo = 0, hi = order.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (sortedMid[m] < x) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  const others = new Map<number, number[]>();
  for (const [a, b] of open) {
    (others.get(a) ?? others.set(a, []).get(a)!).push(b);
    (others.get(b) ?? others.set(b, []).get(b)!).push(a);
  }
  const COS_FOLD = Math.cos((30 * Math.PI) / 180);
  let gap = 0;
  for (const v of verts) {
    const nb = others.get(v)!;
    // Two of its open edges folded onto each other (within 30 degrees): the sides of a crack meet here.
    const u = nb.map((w) => [0, 1, 2].map((k) => P[3 * w + k] - P[3 * v + k]));
    const lu = u.map((x) => Math.hypot(x[0], x[1], x[2]) || 1);
    let folded = false;
    for (let i = 0; i < u.length && !folded; i++)
      for (let j = i + 1; j < u.length && !folded; j++) if ((u[i][0] * u[j][0] + u[i][1] * u[j][1] + u[i][2] * u[j][2]) / (lu[i] * lu[j]) >= COS_FOLD) folded = true;
    if (folded) continue;
    const x = P[3 * v];
    const lo = lower(x);
    let best = Infinity;
    for (let i = lo - 1, j = lo; i >= 0 || j < order.length; ) {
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
  const n = open.length, L = groups.size;
  const where = webs
    ? `in ${L} open boundar${L === 1 ? "y" : "ies"} (${webs} of them ${webs === 1 ? "a web" : "webs"} where open edges branch at a vertex, not a simple loop)`
    : `in ${L} open loop${L === 1 ? "" : "s"}`;
  return new MeshDefectError(
    "open",
    n,
    `the mesh is not closed: ${n} edge${n === 1 ? " is" : "s are"} used by only one triangle (holes or gaps in the surface), ${where}, ` +
      `the longest ${fmt(longest)} mm round; the largest gap is ${fmt(gap)} mm, ` +
      `and cracks are closed only up to ${fmt(limit.mm)} mm on this part (${limit.why}); it does not enclose a solid`,
  );
}

function pointSegment(P: Float64Array, v: number, a: number, b: number): number {
  const ex = P[3 * b] - P[3 * a], ey = P[3 * b + 1] - P[3 * a + 1], ez = P[3 * b + 2] - P[3 * a + 2];
  const wx = P[3 * v] - P[3 * a], wy = P[3 * v + 1] - P[3 * a + 1], wz = P[3 * v + 2] - P[3 * a + 2];
  const l2 = ex * ex + ey * ey + ez * ez;
  const s = l2 > 0 ? Math.max(0, Math.min(1, (wx * ex + wy * ey + wz * ez) / l2)) : 0;
  return Math.hypot(wx - s * ex, wy - s * ey, wz - s * ez);
}

export interface SliverResult {
  P: Float64Array;
  T: Uint32Array;
  /** Per new triangle, the input triangle it comes from */
  parent: Uint32Array;
  /** Triangles repaired (0: the mesh is unchanged and only strips were found) */
  repaired: number;
  notes: string[];
}

/**
 * Find and repair slivers (see the file comment). Returns null when there are none. Repairs run in rounds (a split
 * can leave a new sliver); a sliver whose long-edge neighbour is a sliver too waits for that one. What cannot be
 * repaired is refused (MeshDefectError "sliver").
 */
export function repairSlivers(P0: Float64Array, T0: Uint32Array, limit: HealLimit, budget?: Budget): SliverResult | null {
  let P: Float64Array = P0, T: Uint32Array = T0;
  let parent: Uint32Array | null = null;
  let repaired = 0;
  const cosStrip = Math.cos((STRIP_DEG * Math.PI) / 180);
  const strips = new Set<number>();
  for (let round = 0; ; round++) {
    const nT = T.length / 3;
    const nV = P.length / 3;
    const live = liveTriangles(T);
    // Thin triangles: height (twice the area over the longest edge) at most the limit.
    const thin: number[] = [];
    const longestEdge = (t: number) => {
      let best = 0, e = 0;
      for (let k = 0; k < 3; k++) {
        const d = dist(P, T[3 * t + k], T[3 * t + ((k + 1) % 3)]);
        if (d > best) {
          best = d;
          e = k;
        }
      }
      return { e, len: best };
    };
    const lim2 = limit.mm * limit.mm;
    for (let t = 0; t < nT; t++) {
      if ((t & 1023) === 0) budget?.tick(1024);
      if (!live[t]) continue;
      const a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const wx = P[c] - P[b], wy = P[c + 1] - P[b + 1], wz = P[c + 2] - P[b + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l2 = Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz, wx * wx + wy * wy + wz * wz);
      // (2 area)^2 <= limit^2 * longest^2: the height is at most the limit.
      if (nx * nx + ny * ny + nz * nz <= lim2 * l2) thin.push(t);
    }
    if (!thin.length) break;
    // Neighbours of the thin triangles across each of their edges, and the triangles at each thin triangle's tip.
    const ek = (a: number, b: number) => Math.min(a, b) * nV + Math.max(a, b);
    const want = new Map<number, number[]>();
    const atTip = new Map<number, number[]>();
    const tipOf = new Map<number, { e: number; a: number; b: number; m: number }>();
    for (const t of thin) {
      const { e } = longestEdge(t);
      const tip = { e, a: T[3 * t + e], b: T[3 * t + ((e + 1) % 3)], m: T[3 * t + ((e + 2) % 3)] };
      tipOf.set(t, tip);
      atTip.set(tip.m, []);
      for (let k = 0; k < 3; k++) want.set(ek(T[3 * t + k], T[3 * t + ((k + 1) % 3)]), []);
    }
    for (let t = 0; t < nT; t++) {
      if ((t & 1023) === 0) budget?.tick(1024);
      if (!live[t]) continue;
      for (let k = 0; k < 3; k++) {
        want.get(ek(T[3 * t + k], T[3 * t + ((k + 1) % 3)]))?.push(t);
        atTip.get(T[3 * t + k])?.push(t);
      }
    }
    const across = (t: number, k: number) => {
      const l = want.get(ek(T[3 * t + k], T[3 * t + ((k + 1) % 3)]))!;
      return l.length === 2 ? (l[0] === t ? l[1] : l[0]) : -1;
    };
    const keep = Uint8Array.from(live);
    const touched = new Uint8Array(nT);
    const splits = new Map<number, [number, number][][]>();
    let T2: Uint32Array | null = null;
    let done = 0;
    const blocked: number[] = [];
    strips.clear();
    for (const t of thin) {
      if (touched[t]) continue;
      const { e, a, b, m } = tipOf.get(t)!;
      // (1) The tip is a T-junction vertex used only by the sliver and the two halves (a, m, c), (m, b, c) of one
      // triangle: drop the sliver and join the halves again into (a, b, c), so the tip vertex goes.
      const fan = atTip.get(m)!.filter((u) => u !== t);
      if (fan.length === 2 && !touched[fan[0]] && !touched[fan[1]]) {
        const corners = (u: number) => [T[3 * u], T[3 * u + 1], T[3 * u + 2]];
        const rot = (u: number, first: number) => {
          const c = corners(u);
          const i = c.indexOf(first);
          return [c[i], c[(i + 1) % 3], c[(i + 2) % 3]];
        };
        // In the halves' own winding: (a, m, c) and (m, b, c).
        const h1 = fan.find((u) => corners(u).includes(a)), h2 = fan.find((u) => corners(u).includes(b));
        const p1 = h1 !== undefined ? rot(h1, a) : null, p2 = h2 !== undefined ? rot(h2, m) : null;
        if (h1 !== undefined && h2 !== undefined && h1 !== h2 && p1![1] === m && p2![1] === b && p1![2] === p2![2] && p1![2] !== a && p1![2] !== b) {
          T2 ??= Uint32Array.from(T);
          T2[3 * h1] = a;
          T2[3 * h1 + 1] = b;
          T2[3 * h1 + 2] = p1![2];
          keep[t] = 0;
          keep[h2] = 0;
          touched[t] = touched[h1] = touched[h2] = 1;
          done++;
          continue;
        }
      }
      // (2) The tip within the limit of an end of the edge (a needle on an edge shorter than the limit): the tip is
      // merged into that end, and the triangles on that short edge go.
      const end = dist(P, m, a) <= limit.mm ? a : dist(P, m, b) <= limit.mm ? b : -1;
      if (end >= 0) {
        const around = atTip.get(m)!;
        if (around.some((u) => touched[u])) continue;
        T2 ??= Uint32Array.from(T);
        for (const u of around) {
          for (let k = 0; k < 3; k++) if (T2[3 * u + k] === m) T2[3 * u + k] = end;
          touched[u] = 1;
          const c0 = T2[3 * u], c1 = T2[3 * u + 1], c2 = T2[3 * u + 2];
          if (c0 === c1 || c1 === c2 || c0 === c2) keep[u] = 0;
        }
        done++;
        continue;
      }
      // (3) Otherwise drop it and split the triangle across its longest edge at its tip.
      const x = across(t, e);
      // No single neighbour across the longest edge: an open or shared edge, left to healing and the gate.
      if (x < 0) continue;
      // Taken by another repair in this round: next round.
      if (!tipOf.has(x) && (touched[x] || !keep[x])) continue;
      let ex = -1;
      for (let k = 0; k < 3; k++) {
        const p = T[3 * x + k], q = T[3 * x + ((k + 1) % 3)];
        if ((p === a && q === b) || (p === b && q === a)) ex = k;
      }
      if (ex < 0) continue;
      const p = T[3 * x + ex], q = T[3 * x + ((ex + 1) % 3)], r = T[3 * x + ((ex + 2) % 3)];
      // The split must leave no piece as thin (a needle whose tip is near an end of the edge would): where it would,
      // or where the triangle across is thin too, a thin triangle lying within STRIP_DEG of the one across is a
      // needle or a band of the surface (a fine tessellation of a curve leaves them): kept, and said. One that
      // turns away from it, or has no normal at all, cannot be repaired: refused.
      if (tipOf.has(x) || height(P, p, m, r) <= limit.mm || height(P, m, q, r) <= limit.mm) {
        const nt = unitNormal(P, T, t), nx = unitNormal(P, T, x);
        if (nt && nx && nt[0] * nx[0] + nt[1] * nx[1] + nt[2] * nx[2] >= cosStrip) strips.add(t);
        else blocked.push(t);
        continue;
      }
      const dx = [0, 1, 2].map((k) => P[3 * q + k] - P[3 * p + k]);
      const l2 = dx[0] ** 2 + dx[1] ** 2 + dx[2] ** 2;
      const s = ((P[3 * m] - P[3 * p]) * dx[0] + (P[3 * m + 1] - P[3 * p + 1]) * dx[1] + (P[3 * m + 2] - P[3 * p + 2]) * dx[2]) / l2;
      keep[t] = 0;
      touched[t] = 1;
      let per = splits.get(x);
      if (!per) splits.set(x, (per = [[], [], []]));
      per[ex].push([Math.min(1, Math.max(0, s)), m]);
      done++;
    }
    if (blocked.length)
      throw new MeshDefectError(
        "sliver",
        blocked.length,
        `${blocked.length} triangle${blocked.length === 1 ? "" : "s"} thinner than ${fmt(limit.mm)} mm (${limit.why}) could not be repaired: ` +
          `the triangle across the longest edge of each is as thin, or would be left as thin by splitting it at the tip, and each turns more than ${STRIP_DEG} degrees from it (or has no direction at all), so it is not part of the surface; the part cannot be analysed until they are removed`,
      );
    if (!done) break;
    if (round >= 8)
      throw new MeshDefectError(
        "sliver",
        thin.length,
        `repairing triangles thinner than ${fmt(limit.mm)} mm (${limit.why}) did not finish: after 8 rounds ${thin.length} were still left, each repair leaving another; the part cannot be analysed until they are removed`,
      );
    if (T2) T = T2;
    const out = rebuild(P, T, keep, splits);
    parent = parent ? Uint32Array.from(out.parent, (i) => parent![i]) : out.parent;
    P = out.P;
    T = out.T;
    repaired += done;
  }
  if (!repaired && !strips.size) return null;
  const notes: string[] = [];
  if (repaired)
    notes.push(
      `${repaired} triangle${repaired === 1 ? "" : "s"} thinner than the healing limit of ${fmt(limit.mm)} mm (${limit.why}) ${repaired === 1 ? "was" : "were"} repaired (an exporter leaves such slivers to close T-junctions): ` +
        `each was dropped and the triangle it closed joined again, its tip merged into the corner it lay within the limit of, or the triangle across its longest edge split at its tip, moving the surface by no more than the limit.`,
    );
  if (strips.size)
    notes.push(
      `${strips.size} triangle${strips.size === 1 ? " is" : "s are"} thinner than the healing limit of ${fmt(limit.mm)} mm but lie${strips.size === 1 ? "s" : ""} within ${STRIP_DEG} degrees of the triangle across ${strips.size === 1 ? "its" : "their"} longest edge, ` +
        `where a repair would only leave another as thin: needles and bands of the surface, as a fine tessellation of a curve leaves them. They were kept.`,
    );
  return { P, T, parent: parent ?? Uint32Array.from({ length: T.length / 3 }, (_, i) => i), repaired, notes };
}

function unitNormal(P: Float64Array, T: Uint32Array, t: number): number[] | null {
  const a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
  const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const l = Math.hypot(n[0], n[1], n[2]);
  return l > 0 ? [n[0] / l, n[1] / l, n[2] / l] : null;
}

/** Height of the triangle (a, b, c) over its longest edge: twice its area over that edge. */
function height(P: Float64Array, a: number, b: number, c: number): number {
  const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
  const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
  const l = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), dist(P, b, c));
  return l > 0 ? Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / l : 0;
}
