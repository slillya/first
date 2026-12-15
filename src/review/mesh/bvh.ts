// Bounding-volume hierarchy over triangles for ray casting (thickness, hole
// ends, point containment). Median split on the longest axis, flat arrays.
import type { Vec3 } from "../types";
import type { MeshModel } from "./model";

export interface Hit {
  t: number;
  tri: number;
}

const LEAF = 4;

export class BVH {
  private readonly m: MeshModel;
  private readonly order: Uint32Array;
  // Per node: bounds (6), then left/first (int), right/count (int), isLeaf flag
  private bmin: Float64Array;
  private bmax: Float64Array;
  private left: Int32Array;
  private right: Int32Array;
  private start: Int32Array;
  private count: Int32Array;
  private nodes = 0;

  constructor(m: MeshModel) {
    this.m = m;
    const n = m.T.length / 3;
    this.order = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.order[i] = i;
    const cap = Math.max(1, 2 * Math.ceil(n / LEAF) + 1) * 2;
    this.bmin = new Float64Array(cap * 3);
    this.bmax = new Float64Array(cap * 3);
    this.left = new Int32Array(cap);
    this.right = new Int32Array(cap);
    this.start = new Int32Array(cap);
    this.count = new Int32Array(cap);
    const cent = new Float64Array(n * 3);
    const tmin = new Float64Array(n * 3);
    const tmax = new Float64Array(n * 3);
    const { P, T } = m;
    for (let t = 0; t < n; t++)
      for (let k = 0; k < 3; k++) {
        const a = P[3 * T[3 * t] + k], b = P[3 * T[3 * t + 1] + k], c = P[3 * T[3 * t + 2] + k];
        tmin[3 * t + k] = Math.min(a, b, c);
        tmax[3 * t + k] = Math.max(a, b, c);
        cent[3 * t + k] = (a + b + c) / 3;
      }
    if (n) this.build(0, n, cent, tmin, tmax);
  }

  private build(lo: number, hi: number, cent: Float64Array, tmin: Float64Array, tmax: Float64Array): number {
    const node = this.nodes++;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    const cmn = [Infinity, Infinity, Infinity], cmx = [-Infinity, -Infinity, -Infinity];
    for (let i = lo; i < hi; i++) {
      const t = this.order[i];
      for (let k = 0; k < 3; k++) {
        mn[k] = Math.min(mn[k], tmin[3 * t + k]);
        mx[k] = Math.max(mx[k], tmax[3 * t + k]);
        cmn[k] = Math.min(cmn[k], cent[3 * t + k]);
        cmx[k] = Math.max(cmx[k], cent[3 * t + k]);
      }
    }
    for (let k = 0; k < 3; k++) {
      this.bmin[3 * node + k] = mn[k];
      this.bmax[3 * node + k] = mx[k];
    }
    if (hi - lo <= LEAF) {
      this.start[node] = lo;
      this.count[node] = hi - lo;
      this.left[node] = this.right[node] = -1;
      return node;
    }
    let axis = 0;
    for (let k = 1; k < 3; k++) if (cmx[k] - cmn[k] > cmx[axis] - cmn[axis]) axis = k;
    const mid = (lo + hi) >> 1;
    // Partial sort around the median centroid (nth_element by quickselect).
    this.select(lo, hi - 1, mid, axis, cent);
    this.count[node] = 0;
    this.left[node] = this.build(lo, mid, cent, tmin, tmax);
    this.right[node] = this.build(mid, hi, cent, tmin, tmax);
    return node;
  }

  private select(lo: number, hi: number, k: number, axis: number, cent: Float64Array) {
    const o = this.order;
    while (hi > lo) {
      const pivot = cent[3 * o[(lo + hi) >> 1] + axis];
      let i = lo, j = hi;
      while (i <= j) {
        while (cent[3 * o[i] + axis] < pivot) i++;
        while (cent[3 * o[j] + axis] > pivot) j--;
        if (i <= j) {
          const tmp = o[i];
          o[i] = o[j];
          o[j] = tmp;
          i++;
          j--;
        }
      }
      if (k <= j) hi = j;
      else if (k >= i) lo = i;
      else return;
    }
  }

  /** Nearest triangle hit along the ray with t in (tMin, tMax). Two-sided. */
  raycast(o: Vec3, d: Vec3, tMin = 1e-9, tMax = Infinity, skip?: (tri: number) => boolean): Hit | null {
    if (!this.nodes) return null;
    const { P, T } = this.m;
    const inv = [1 / d[0], 1 / d[1], 1 / d[2]];
    let best: Hit | null = null;
    let bestT = tMax;
    const stack = [0];
    while (stack.length) {
      const node = stack.pop()!;
      // Slab test
      let t0 = tMin, t1 = bestT;
      let miss = false;
      for (let k = 0; k < 3; k++) {
        let a = (this.bmin[3 * node + k] - o[k]) * inv[k];
        let b = (this.bmax[3 * node + k] - o[k]) * inv[k];
        if (a > b) [a, b] = [b, a];
        if (Number.isNaN(a)) a = -Infinity;
        if (Number.isNaN(b)) b = Infinity;
        t0 = Math.max(t0, a);
        t1 = Math.min(t1, b);
        if (t0 > t1 + 1e-12) {
          miss = true;
          break;
        }
      }
      if (miss) continue;
      if (this.left[node] < 0) {
        for (let i = this.start[node]; i < this.start[node] + this.count[node]; i++) {
          const tri = this.order[i];
          if (skip?.(tri)) continue;
          const a = 3 * T[3 * tri], b = 3 * T[3 * tri + 1], c = 3 * T[3 * tri + 2];
          const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
          const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
          const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-14) continue;
          const id = 1 / det;
          const sx = o[0] - P[a], sy = o[1] - P[a + 1], sz = o[2] - P[a + 2];
          const u = (sx * px + sy * py + sz * pz) * id;
          if (u < -1e-9 || u > 1 + 1e-9) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
          const v = (d[0] * qx + d[1] * qy + d[2] * qz) * id;
          if (v < -1e-9 || u + v > 1 + 1e-9) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * id;
          if (t > tMin && t < bestT) {
            bestT = t;
            best = { t, tri };
          }
        }
      } else {
        stack.push(this.left[node], this.right[node]);
      }
    }
    return best;
  }

  /** Count crossings along a ray (for parity tests). */
  private crossings(o: Vec3, d: Vec3): number {
    let n = 0;
    let from = 1e-9;
    const seen: number[] = [];
    for (let guard = 0; guard < 10000; guard++) {
      const h = this.raycast(o, d, from, Infinity);
      if (!h) break;
      // Hits on a shared edge come back twice at the same t: count once.
      if (!seen.length || Math.abs(h.t - seen[seen.length - 1]) > 1e-9) n++;
      seen.push(h.t);
      from = h.t + 1e-9;
    }
    return n;
  }

  /** Point-in-solid by ray parity, majority over three skewed directions. Assumes a closed mesh. */
  inside(p: Vec3): boolean {
    const dirs: Vec3[] = [
      [0.5773, 0.5774, 0.57735],
      [-0.6231, 0.2187, 0.7509],
      [0.3127, -0.8436, 0.4365],
    ];
    let votes = 0;
    for (const d of dirs) if (this.crossings(p, d) % 2 === 1) votes++;
    return votes >= 2;
  }
}
