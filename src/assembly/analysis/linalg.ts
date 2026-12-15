// Small dense linear algebra for the motion analysis: null spaces by elimination with full pivoting, orthonormal
// bases, and a phase-one simplex for cone feasibility. Kernel-free.
import { COMPLEMENT_TOL, LP_ARTIFICIAL_TOL, LP_CHECK_TOL, LP_PERTURB, LP_PIVOT_TOL, LP_TIE_TOL, ORTHO_TOL, RANK_TOL } from "./tolerances";

export type Vec = number[];

export const dot = (a: Vec, b: Vec) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
export const norm = (a: Vec) => Math.sqrt(dot(a, a));

let lastRank = 0;

/** Rank of M (rows of length n), by the same elimination as nullspace. */
export function rank(M: Vec[], n: number, tol = RANK_TOL): number {
  if (!M.length) return 0;
  nullspace(M, n, tol);
  return lastRank;
}

/**
 * Orthonormal basis of the null space of M (rows of length n): vectors x with M x = 0. Reduced row echelon form
 * with full pivoting; a pivot below RANK_TOL times the largest entry ends the elimination.
 */
export function nullspace(M: Vec[], n: number, tol = RANK_TOL): Vec[] {
  const A = M.map((r) => r.slice());
  const rows = A.length;
  let scale = 0;
  for (const r of A) for (const x of r) scale = Math.max(scale, Math.abs(x));
  const pivCols: number[] = [];
  const colUsed = new Array<boolean>(n).fill(false);
  const eps = tol * Math.max(scale, Number.MIN_VALUE);
  let r = 0;
  if (scale > 0)
    for (; r < rows; r++) {
      // full pivot among remaining rows and unused columns
      let best = 0, bi = -1, bj = -1;
      for (let i = r; i < rows; i++)
        for (let j = 0; j < n; j++) {
          if (colUsed[j]) continue;
          const v = Math.abs(A[i][j]);
          if (v > best) { best = v; bi = i; bj = j; }
        }
      if (best <= eps) break;
      [A[r], A[bi]] = [A[bi], A[r]];
      const p = A[r][bj];
      for (let j = 0; j < n; j++) A[r][j] /= p;
      for (let i = 0; i < rows; i++) {
        if (i === r) continue;
        const f = A[i][bj];
        if (f === 0) continue;
        for (let j = 0; j < n; j++) A[i][j] -= f * A[r][j];
      }
      colUsed[bj] = true;
      pivCols.push(bj);
    }
  lastRank = pivCols.length;
  const free: number[] = [];
  for (let j = 0; j < n; j++) if (!colUsed[j]) free.push(j);
  const basis: Vec[] = free.map((f) => {
    const x = new Array<number>(n).fill(0);
    x[f] = 1;
    pivCols.forEach((pc, k) => { x[pc] = -A[k][f]; });
    return x;
  });
  return orthonormalize(basis);
}

/** Orthonormal basis of the span of the vectors (modified Gram-Schmidt, twice; dependent vectors dropped). */
export function orthonormalize(vs: Vec[], tol = ORTHO_TOL): Vec[] {
  const out: Vec[] = [];
  const ref = Math.max(Number.MIN_VALUE, ...vs.map(norm));
  for (const v0 of vs) {
    const v = v0.slice();
    for (let pass = 0; pass < 2; pass++)
      for (const q of out) {
        const d = dot(v, q);
        for (let i = 0; i < v.length; i++) v[i] -= d * q[i];
      }
    const l = norm(v);
    if (l > tol * ref) out.push(v.map((x) => x / l));
  }
  return out;
}

/** Orthonormal basis of the complement of span(Q) (Q orthonormal) in R^n. */
export function complement(Q: Vec[], n: number): Vec[] {
  const out: Vec[] = Q.map((q) => q.slice());
  const k = out.length;
  for (let i = 0; i < n && out.length < n; i++) {
    const e = new Array<number>(n).fill(0);
    e[i] = 1;
    for (let pass = 0; pass < 2; pass++)
      for (const q of out) {
        const d = dot(e, q);
        for (let j = 0; j < n; j++) e[j] -= d * q[j];
      }
    const l = norm(e);
    if (l > COMPLEMENT_TOL) out.push(e.map((x) => x / l));
  }
  return out.slice(k);
}

export class LpUndetermined extends Error {}

/**
 * Is there z (free, length m) with G z >= 0 for every row of G and h . z >= 1? Returns such a z, or null when
 * none exists. Phase one of the simplex method with Bland's rule (no cycling), on a dense tableau.
 */
export function coneFeasible(G: Vec[], h: Vec, m: number, maxIter = 200_000): Vec | null {
  try {
    return simplexPhaseOne(G, h, m, maxIter, 0);
  } catch (e) {
    if (!(e instanceof LpUndetermined) || e.message !== "iteration limit") throw e;
    // degenerate cycling under round-off: relax each inequality by a distinct small amount and solve again
    return simplexPhaseOne(G, h, m, maxIter, LP_PERTURB);
  }
}

function simplexPhaseOne(G: Vec[], h: Vec, m: number, maxIter: number, perturb: number): Vec | null {
  const k = G.length;
  // columns: z+ (m), z- (m), s (k), s0, a, rhs
  const nc = 2 * m + k + 2;
  const W = nc + 1;
  const T = new Float64Array((k + 1) * W);
  for (let i = 0; i < k; i++) {
    const o = i * W;
    for (let j = 0; j < m; j++) {
      T[o + j] = -G[i][j];
      T[o + m + j] = G[i][j];
    }
    T[o + 2 * m + i] = 1;
    T[o + nc] = (perturb * (i + 1)) / k;
  }
  {
    const o = k * W;
    for (let j = 0; j < m; j++) {
      T[o + j] = h[j];
      T[o + m + j] = -h[j];
    }
    T[o + 2 * m + k] = -1;
    T[o + 2 * m + k + 1] = 1;
    T[o + nc] = 1;
  }
  const basis: number[] = [];
  for (let i = 0; i < k; i++) basis.push(2 * m + i);
  basis.push(2 * m + k + 1);
  const art = 2 * m + k + 1;
  // objective: minimise a; reduced cost of column j is -T[k][j] for non-basic j (a = rhs - sum of row k terms)
  const eps = LP_PIVOT_TOL;
  for (let it = 0; it < maxIter; it++) {
    // value of a
    const aRow = basis.indexOf(art);
    if (aRow < 0) break;
    if (T[aRow * W + nc] <= eps) break;
    let enter = -1;
    for (let j = 0; j < nc; j++) {
      if (j === art || basis.includes(j)) continue;
      if (T[aRow * W + j] > eps) { enter = j; break; }
    }
    if (enter < 0) return null;
    let leave = -1, best = Infinity;
    for (let i = 0; i <= k; i++) {
      const a = T[i * W + enter];
      if (a > eps) {
        const ratio = T[i * W + nc] / a;
        if (ratio < best - LP_TIE_TOL || (Math.abs(ratio - best) <= LP_TIE_TOL && basis[i] < basis[leave])) { best = ratio; leave = i; }
      }
    }
    if (leave < 0) throw new LpUndetermined("unbounded phase-one step");
    const po = leave * W;
    const p = T[po + enter];
    for (let j = 0; j < W; j++) T[po + j] /= p;
    for (let i = 0; i <= k; i++) {
      if (i === leave) continue;
      const o = i * W;
      const f = T[o + enter];
      if (f === 0) continue;
      for (let j = 0; j < W; j++) T[o + j] -= f * T[po + j];
    }
    basis[leave] = enter;
    if (it === maxIter - 1) throw new LpUndetermined("iteration limit");
  }
  const aRow = basis.indexOf(art);
  if (aRow >= 0 && T[aRow * W + nc] > LP_ARTIFICIAL_TOL) return null;
  const x = new Array<number>(nc).fill(0);
  basis.forEach((b, i) => { x[b] = T[i * W + nc]; });
  const z = new Array<number>(m);
  for (let j = 0; j < m; j++) z[j] = x[j] - x[m + j];
  // verify in the original constraints (guards against round-off in the tableau). The check is on the solution scaled
  // to h . z = 1, against each row's own size, not against the size of z: a z that reaches h . z = 1 only by being huge
  // (h nearly orthogonal to the cone, from inconsistent rows) would otherwise pass with a large violation.
  if (dot(h, z) < 1 - LP_CHECK_TOL) return null;
  for (const g of G) if (dot(g, z) < -LP_CHECK_TOL * norm(g)) return null;
  return z;
}
