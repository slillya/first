// Bounding-volume hierarchy over triangles for ray casting (thickness, hole
// ends, point containment). Median split on the longest axis, flat arrays.
import type { Vec3 } from "../types";
import type { Budget } from "../budget";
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
  /** Per slot of `order`: the position at which a depth-first walk, right child first, meets it */
  private rank: Int32Array;
  private stack = new Int32Array(64);
  private stackT = new Float64Array(64);
  private readonly budget?: Budget;

  constructor(m: MeshModel, budget?: Budget) {
    this.m = m;
    this.budget = budget;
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
    this.rank = new Int32Array(n);
    if (n) {
      let next = 0;
      const walk = [0];
      while (walk.length) {
        const node = walk.pop()!;
        if (this.left[node] < 0) for (let i = this.start[node]; i < this.start[node] + this.count[node]; i++) this.rank[i] = next++;
        else walk.push(this.left[node], this.right[node]);
      }
    }
    budget?.tick(n);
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

  /**
   * Nearest triangle hit along the ray with t in (tMin, tMax). Two-sided.
   * Nodes are visited nearest first, and a node is entered under the same slab test as a plain depth-first walk
   * (right child first) would use. Hits at exactly the same t go to the triangle that walk would have met first
   * (its rank), so the answer is the same as the plain walk's, found sooner.
   */
  raycast(o: Vec3, d: Vec3, tMin = 1e-9, tMax = Infinity, skip?: (tri: number) => boolean): Hit | null {
    if (!this.nodes) return null;
    const { P, T } = this.m;
    const ox = o[0], oy = o[1], oz = o[2], dx = d[0], dy = d[1], dz = d[2];
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    const { bmin, bmax, left, right, start, count, order, rank } = this;
    let bestT = tMax, bestTri = -1, bestRank = Infinity;
    let stack = this.stack, stackT = this.stackT;
    let sp = 0;
    let visited = 0;
    // Entry t of a node's box, or NaN when the ray misses it whatever the best hit (old test: t0 > t1 + 1e-12).
    const enter = (node: number): number => {
      const n3 = 3 * node;
      let t0 = tMin, t1 = Infinity;
      let a = (bmin[n3] - ox) * ix, b = (bmax[n3] - ox) * ix;
      if (a > b) {
        const tmp = a;
        a = b;
        b = tmp;
      }
      if (a > t0) t0 = a; // NaN never passes, as when the old walk replaced it by -Infinity
      if (b < t1) t1 = b;
      a = (bmin[n3 + 1] - oy) * iy;
      b = (bmax[n3 + 1] - oy) * iy;
      if (a > b) {
        const tmp = a;
        a = b;
        b = tmp;
      }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      a = (bmin[n3 + 2] - oz) * iz;
      b = (bmax[n3 + 2] - oz) * iz;
      if (a > b) {
        const tmp = a;
        a = b;
        b = tmp;
      }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      return t0 > t1 + 1e-12 ? NaN : t0;
    };
    const r0 = enter(0);
    if (Number.isNaN(r0)) return null;
    stack[sp] = 0;
    stackT[sp++] = r0;
    while (sp > 0) {
      const node = stack[--sp];
      // The rest of the old test: the box must start before the best hit so far.
      if (stackT[sp] > bestT + 1e-12) continue;
      visited++;
      if (left[node] < 0) {
        for (let i = start[node]; i < start[node] + count[node]; i++) {
          const tri = order[i];
          if (skip?.(tri)) continue;
          const a = 3 * T[3 * tri], b = 3 * T[3 * tri + 1], c = 3 * T[3 * tri + 2];
          const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
          const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-14) continue;
          const id = 1 / det;
          const sx = ox - P[a], sy = oy - P[a + 1], sz = oz - P[a + 2];
          const u = (sx * px + sy * py + sz * pz) * id;
          if (u < -1e-9 || u > 1 + 1e-9) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * id;
          if (v < -1e-9 || u + v > 1 + 1e-9) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * id;
          if (t > tMin && (t < bestT || (t === bestT && bestTri >= 0 && rank[i] < bestRank))) {
            bestT = t;
            bestTri = tri;
            bestRank = rank[i];
          }
        }
      } else {
        const l = left[node], r = right[node];
        const tl = enter(l), tr = enter(r);
        if (sp + 2 > stack.length) {
          const s2 = new Int32Array(stack.length * 2), t2 = new Float64Array(stack.length * 2);
          s2.set(stack);
          t2.set(stackT);
          this.stack = stack = s2;
          this.stackT = stackT = t2;
        }
        // Push the farther child first so the nearer one is popped next.
        const lOk = !Number.isNaN(tl), rOk = !Number.isNaN(tr);
        if (lOk && rOk) {
          if (tl <= tr) {
            stack[sp] = r;
            stackT[sp++] = tr;
            stack[sp] = l;
            stackT[sp++] = tl;
          } else {
            stack[sp] = l;
            stackT[sp++] = tl;
            stack[sp] = r;
            stackT[sp++] = tr;
          }
        } else if (lOk) {
          stack[sp] = l;
          stackT[sp++] = tl;
        } else if (rOk) {
          stack[sp] = r;
          stackT[sp++] = tr;
        }
      }
    }
    this.budget?.tick(visited);
    return bestTri < 0 ? null : { t: bestT, tri: bestTri };
  }

  /** Every triangle the ray crosses with t > tMin, two-sided, in no particular order. */
  forEachHit(o: Vec3, d: Vec3, visit: (tri: number, t: number) => void, tMin = 0): void {
    if (!this.nodes) return;
    const { P, T } = this.m;
    const { bmin, bmax, left, right, start, count, order } = this;
    const ix = 1 / d[0], iy = 1 / d[1], iz = 1 / d[2];
    const stack = [0];
    let visited = 0;
    while (stack.length) {
      const node = stack.pop()!;
      visited++;
      let t0 = tMin, t1 = Infinity;
      for (let k = 0; k < 3; k++) {
        const inv = k === 0 ? ix : k === 1 ? iy : iz;
        let a = (bmin[3 * node + k] - o[k]) * inv, b = (bmax[3 * node + k] - o[k]) * inv;
        if (a > b) [a, b] = [b, a];
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
      }
      if (t0 > t1 + 1e-12) continue;
      if (left[node] >= 0) {
        stack.push(left[node], right[node]);
        continue;
      }
      for (let i = start[node]; i < start[node] + count[node]; i++) {
        const tri = order[i];
        const a = 3 * T[3 * tri], b = 3 * T[3 * tri + 1], c = 3 * T[3 * tri + 2];
        const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
        const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
        const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-300) continue;
        const sx = o[0] - P[a], sy = o[1] - P[a + 1], sz = o[2] - P[a + 2];
        const u = (sx * px + sy * py + sz * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
        if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (t > tMin) visit(tri, t);
      }
    }
    this.budget?.tick(visited);
  }

  /**
   * Triangles whose bounding box comes within `halfWidth` of the plane through `origin` with unit normal `n`
   * (a superset of the triangles that cross the plane or have a vertex that close), in no particular order.
   */
  trianglesNearPlane(origin: Vec3, n: Vec3, halfWidth: number): number[] {
    const out: number[] = [];
    if (!this.nodes) return out;
    const { bmin, bmax, left, right, start, count, order } = this;
    const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
    const walk = [0];
    let visited = 0;
    while (walk.length) {
      const node = walk.pop()!;
      visited++;
      const n3 = 3 * node;
      const cx = (bmin[n3] + bmax[n3]) / 2, cy = (bmin[n3 + 1] + bmax[n3 + 1]) / 2, cz = (bmin[n3 + 2] + bmax[n3 + 2]) / 2;
      const r = (ax * (bmax[n3] - bmin[n3]) + ay * (bmax[n3 + 1] - bmin[n3 + 1]) + az * (bmax[n3 + 2] - bmin[n3 + 2])) / 2;
      const sd = (cx - origin[0]) * n[0] + (cy - origin[1]) * n[1] + (cz - origin[2]) * n[2];
      if (!(Math.abs(sd) <= r + halfWidth)) continue;
      if (left[node] < 0) for (let i = start[node]; i < start[node] + count[node]; i++) out.push(order[i]);
      else walk.push(left[node], right[node]);
    }
    this.budget?.tick(visited + out.length);
    return out;
  }

  /**
   * Triangles whose bounding box meets every slab lo - margin <= n . p <= hi + margin (n need not be unit; lo or
   * hi may be infinite): a superset of the triangles with a vertex inside all the slabs. Ascending order.
   */
  trianglesInSlabs(slabs: { n: Vec3; lo: number; hi: number }[], margin: number): number[] {
    const out: number[] = [];
    if (!this.nodes) return out;
    const { bmin, bmax, left, right, start, count, order } = this;
    const walk = [0];
    let visited = 0;
    while (walk.length) {
      const node = walk.pop()!;
      visited++;
      const n3 = 3 * node;
      let pass = true;
      for (const { n, lo, hi } of slabs) {
        const c = ((bmin[n3] + bmax[n3]) / 2) * n[0] + ((bmin[n3 + 1] + bmax[n3 + 1]) / 2) * n[1] + ((bmin[n3 + 2] + bmax[n3 + 2]) / 2) * n[2];
        const r = (Math.abs(n[0]) * (bmax[n3] - bmin[n3]) + Math.abs(n[1]) * (bmax[n3 + 1] - bmin[n3 + 1]) + Math.abs(n[2]) * (bmax[n3 + 2] - bmin[n3 + 2])) / 2;
        if (c + r < lo - margin || c - r > hi + margin) {
          pass = false;
          break;
        }
      }
      if (!pass) continue;
      if (left[node] < 0) for (let i = start[node]; i < start[node] + count[node]; i++) out.push(order[i]);
      else walk.push(left[node], right[node]);
    }
    this.budget?.tick(visited + out.length);
    return out.sort((a, b) => a - b);
  }

  /** Every triangle whose bounding box comes within r of p (on each axis), in no particular order. */
  forEachNear(p: Vec3, r: number, visit: (tri: number) => void): void {
    if (!this.nodes) return;
    const { bmin, bmax, left, right, start, count, order } = this;
    const stack = [0];
    let visited = 0;
    while (stack.length) {
      const node = stack.pop()!;
      visited++;
      const n3 = 3 * node;
      if (p[0] < bmin[n3] - r || p[0] > bmax[n3] + r || p[1] < bmin[n3 + 1] - r || p[1] > bmax[n3 + 1] + r || p[2] < bmin[n3 + 2] - r || p[2] > bmax[n3 + 2] + r) continue;
      if (left[node] >= 0) {
        stack.push(left[node], right[node]);
        continue;
      }
      for (let i = start[node]; i < start[node] + count[node]; i++) visit(order[i]);
    }
    this.budget?.tick(visited);
  }

  /** Every hit t > tMin along the ray (unsorted), under the same node and triangle tests as raycast. */
  private allHits(o: Vec3, d: Vec3, tMin: number): number[] {
    const out: number[] = [];
    if (!this.nodes) return out;
    const { P, T } = this.m;
    const ox = o[0], oy = o[1], oz = o[2], dx = d[0], dy = d[1], dz = d[2];
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    const { bmin, bmax, left, right, start, count, order } = this;
    const walk = [0];
    let visited = 0;
    while (walk.length) {
      const node = walk.pop()!;
      const n3 = 3 * node;
      let t0 = tMin, t1 = Infinity;
      for (let k = 0; k < 3; k++) {
        const ok = k === 0 ? ox : k === 1 ? oy : oz, ik = k === 0 ? ix : k === 1 ? iy : iz;
        let a = (bmin[n3 + k] - ok) * ik, b = (bmax[n3 + k] - ok) * ik;
        if (a > b) {
          const tmp = a;
          a = b;
          b = tmp;
        }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
      }
      if (t0 > t1 + 1e-12) continue;
      visited++;
      if (left[node] >= 0) {
        walk.push(left[node], right[node]);
        continue;
      }
      for (let i = start[node]; i < start[node] + count[node]; i++) {
        const tri = order[i];
        const a = 3 * T[3 * tri], b = 3 * T[3 * tri + 1], c = 3 * T[3 * tri + 2];
        const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
        const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-14) continue;
        const id = 1 / det;
        const sx = ox - P[a], sy = oy - P[a + 1], sz = oz - P[a + 2];
        const u = (sx * px + sy * py + sz * pz) * id;
        if (u < -1e-9 || u > 1 + 1e-9) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * id;
        if (v < -1e-9 || u + v > 1 + 1e-9) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * id;
        if (t > tMin) out.push(t);
      }
    }
    this.budget?.tick(visited + out.length);
    return out;
  }

  /**
   * Count crossings along a ray (for parity tests). The same count as stepping from hit to hit with raycast
   * (next hit beyond the last one plus 1e-9, hits within 1e-9 of the previous counted once, at most 10000 steps),
   * from one walk that collects every hit.
   */
  private crossings(o: Vec3, d: Vec3): number {
    const ts = new Float64Array(this.allHits(o, d, 1e-9)).sort();
    let n = 0;
    let from = 1e-9;
    let last = NaN;
    let k = 0;
    for (let guard = 0; guard < 10000; guard++) {
      while (k < ts.length && !(ts[k] > from)) k++;
      if (k >= ts.length) break;
      const t = ts[k];
      // Hits on a shared edge come back twice at the same t: count once.
      if (Number.isNaN(last) || Math.abs(t - last) > 1e-9) n++;
      last = t;
      from = t + 1e-9;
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
