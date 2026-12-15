// Closest point on a triangle mesh: a bounding-volume hierarchy over the
// triangles, queried best-first. Results are left in fields to avoid allocation
// in the inner loops of alignment and measurement.
import type { Surface } from "./surface";

const LEAF = 4;

export class ClosestPoint {
  /** Triangle vertices in tree order, 9 numbers per triangle */
  private readonly tv: Float64Array;
  /** Original triangle index per tree slot */
  private readonly ids: Int32Array;
  private readonly bmin: Float64Array;
  private readonly bmax: Float64Array;
  /** Left child, or -(first slot + 1) for a leaf */
  private readonly child: Int32Array;
  private readonly right: Int32Array;
  private readonly count: Int32Array;
  private nodes = 0;
  private readonly stack = new Int32Array(256);
  private readonly slotOf: Int32Array;

  // Query results
  d2 = 0;
  tri = -1;
  x = 0;
  y = 0;
  z = 0;

  constructor(readonly surface: Surface) {
    const { P, T } = surface;
    const n = T.length / 3;
    const order = new Int32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    const cent = new Float64Array(3 * n);
    const tmin = new Float64Array(3 * n), tmax = new Float64Array(3 * n);
    for (let t = 0; t < n; t++)
      for (let k = 0; k < 3; k++) {
        const a = P[3 * T[3 * t] + k], b = P[3 * T[3 * t + 1] + k], c = P[3 * T[3 * t + 2] + k];
        tmin[3 * t + k] = Math.min(a, b, c);
        tmax[3 * t + k] = Math.max(a, b, c);
        cent[3 * t + k] = (a + b + c) / 3;
      }
    const cap = 2 * Math.ceil(n / LEAF) * 2 + 2;
    this.bmin = new Float64Array(3 * cap);
    this.bmax = new Float64Array(3 * cap);
    this.child = new Int32Array(cap);
    this.right = new Int32Array(cap);
    this.count = new Int32Array(cap);
    const build = (lo: number, hi: number): number => {
      const node = this.nodes++;
      let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
      let cnx = Infinity, cny = Infinity, cnz = Infinity, cxx = -Infinity, cxy = -Infinity, cxz = -Infinity;
      for (let i = lo; i < hi; i++) {
        const t = order[i];
        mnx = Math.min(mnx, tmin[3 * t]); mny = Math.min(mny, tmin[3 * t + 1]); mnz = Math.min(mnz, tmin[3 * t + 2]);
        mxx = Math.max(mxx, tmax[3 * t]); mxy = Math.max(mxy, tmax[3 * t + 1]); mxz = Math.max(mxz, tmax[3 * t + 2]);
        cnx = Math.min(cnx, cent[3 * t]); cny = Math.min(cny, cent[3 * t + 1]); cnz = Math.min(cnz, cent[3 * t + 2]);
        cxx = Math.max(cxx, cent[3 * t]); cxy = Math.max(cxy, cent[3 * t + 1]); cxz = Math.max(cxz, cent[3 * t + 2]);
      }
      this.bmin[3 * node] = mnx; this.bmin[3 * node + 1] = mny; this.bmin[3 * node + 2] = mnz;
      this.bmax[3 * node] = mxx; this.bmax[3 * node + 1] = mxy; this.bmax[3 * node + 2] = mxz;
      if (hi - lo <= LEAF) {
        this.child[node] = -(lo + 1);
        this.count[node] = hi - lo;
        return node;
      }
      const ex = cxx - cnx, ey = cxy - cny, ez = cxz - cnz;
      const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;
      const mid = (lo + hi) >> 1;
      select(order, lo, hi - 1, mid, axis, cent);
      const l = build(lo, mid);
      const r = build(mid, hi);
      this.child[node] = l;
      this.right[node] = r;
      return node;
    };
    if (n) build(0, n);
    this.tv = new Float64Array(9 * n);
    this.ids = order;
    this.slotOf = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const t = order[i];
      this.slotOf[t] = i;
      for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) this.tv[9 * i + 3 * k + j] = P[3 * T[3 * t + k] + j];
    }
  }

  /** Closest point on the mesh to (px, py, pz). An optional triangle hint (e.g. the previous answer) speeds it up. */
  query(px: number, py: number, pz: number, hint = -1, maxD2 = Infinity): number {
    let best = maxD2, bestSlot = -1;
    if (hint >= 0) {
      const s = this.slotOf[hint];
      const d = this.pointTri(s, px, py, pz);
      if (d < best) {
        best = d;
        bestSlot = s;
        this.bx = this.cx; this.by = this.cy; this.bz = this.cz;
      }
    }
    const st = this.stack;
    let sp = 0;
    st[sp++] = 0;
    const { bmin, bmax, child, right, count } = this;
    while (sp > 0) {
      const node = st[--sp];
      const db = boxD2(bmin, bmax, node, px, py, pz);
      if (db >= best) continue;
      const c = child[node];
      if (c < 0) {
        const first = -c - 1;
        for (let s = first; s < first + count[node]; s++) {
          const d = this.pointTri(s, px, py, pz);
          if (d < best) {
            best = d;
            bestSlot = s;
            this.bx = this.cx; this.by = this.cy; this.bz = this.cz;
          }
        }
      } else {
        const r = right[node];
        const dl = boxD2(bmin, bmax, c, px, py, pz), dr = boxD2(bmin, bmax, r, px, py, pz);
        if (dl < dr) {
          if (dr < best) st[sp++] = r;
          if (dl < best) st[sp++] = c;
        } else {
          if (dl < best) st[sp++] = c;
          if (dr < best) st[sp++] = r;
        }
      }
    }
    this.d2 = best;
    this.tri = bestSlot >= 0 ? this.ids[bestSlot] : -1;
    this.x = this.bx; this.y = this.by; this.z = this.bz;
    return best;
  }

  private cx = 0; private cy = 0; private cz = 0;
  private bx = 0; private by = 0; private bz = 0;

  /** Squared distance from p to triangle in slot s; closest point left in cx, cy, cz (Ericson, Real-Time Collision Detection, 5.1.5). */
  private pointTri(s: number, px: number, py: number, pz: number): number {
    const v = this.tv, o = 9 * s;
    const ax = v[o], ay = v[o + 1], az = v[o + 2];
    const bx = v[o + 3], by = v[o + 4], bz = v[o + 5];
    const cx = v[o + 6], cy = v[o + 7], cz = v[o + 8];
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const apx = px - ax, apy = py - ay, apz = pz - az;
    const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
    let qx: number, qy: number, qz: number;
    if (d1 <= 0 && d2 <= 0) {
      qx = ax; qy = ay; qz = az;
    } else {
      const bpx = px - bx, bpy = py - by, bpz = pz - bz;
      const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
      if (d3 >= 0 && d4 <= d3) {
        qx = bx; qy = by; qz = bz;
      } else {
        const vc = d1 * d4 - d3 * d2;
        if (vc <= 0 && d1 >= 0 && d3 <= 0) {
          const t = d1 / (d1 - d3);
          qx = ax + t * abx; qy = ay + t * aby; qz = az + t * abz;
        } else {
          const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
          const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
          if (d6 >= 0 && d5 <= d6) {
            qx = cx; qy = cy; qz = cz;
          } else {
            const vb = d5 * d2 - d1 * d6;
            if (vb <= 0 && d2 >= 0 && d6 <= 0) {
              const t = d2 / (d2 - d6);
              qx = ax + t * acx; qy = ay + t * acy; qz = az + t * acz;
            } else {
              const va = d3 * d6 - d5 * d4;
              if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
                const t = (d4 - d3) / (d4 - d3 + (d5 - d6));
                qx = bx + t * (cx - bx); qy = by + t * (cy - by); qz = bz + t * (cz - bz);
              } else {
                const den = 1 / (va + vb + vc);
                const vv = vb * den, ww = vc * den;
                qx = ax + abx * vv + acx * ww; qy = ay + aby * vv + acy * ww; qz = az + abz * vv + acz * ww;
              }
            }
          }
        }
      }
    }
    this.cx = qx; this.cy = qy; this.cz = qz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return dx * dx + dy * dy + dz * dz;
  }
}

function boxD2(bmin: Float64Array, bmax: Float64Array, node: number, x: number, y: number, z: number): number {
  const o = 3 * node;
  let d = 0, e: number;
  if (x < bmin[o]) { e = bmin[o] - x; d += e * e; } else if (x > bmax[o]) { e = x - bmax[o]; d += e * e; }
  if (y < bmin[o + 1]) { e = bmin[o + 1] - y; d += e * e; } else if (y > bmax[o + 1]) { e = y - bmax[o + 1]; d += e * e; }
  if (z < bmin[o + 2]) { e = bmin[o + 2] - z; d += e * e; } else if (z > bmax[o + 2]) { e = z - bmax[o + 2]; d += e * e; }
  return d;
}

function select(o: Int32Array, lo: number, hi: number, k: number, axis: number, cent: Float64Array) {
  while (hi > lo) {
    const pivot = cent[3 * o[(lo + hi) >> 1] + axis];
    let i = lo, j = hi;
    while (i <= j) {
      while (cent[3 * o[i] + axis] < pivot) i++;
      while (cent[3 * o[j] + axis] > pivot) j--;
      if (i <= j) {
        const t = o[i];
        o[i] = o[j];
        o[j] = t;
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return;
  }
}

/** Distance from point p to triangle (a, b, c), robust to degenerate (collinear) triangles. Arrays of 3 numbers. */
export function pointTriangleDistance(p: ArrayLike<number>, a: ArrayLike<number>, b: ArrayLike<number>, c: ArrayLike<number>): number {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
  const n2 = n[0] * n[0] + n[1] * n[1] + n[2] * n[2];
  const seg = (u: ArrayLike<number>, v: ArrayLike<number>) => {
    const d = [v[0] - u[0], v[1] - u[1], v[2] - u[2]];
    const l2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - u[0]) * d[0] + (p[1] - u[1]) * d[1] + (p[2] - u[2]) * d[2]) / l2)) : 0;
    return Math.hypot(p[0] - u[0] - t * d[0], p[1] - u[1] - t * d[1], p[2] - u[2] - t * d[2]);
  };
  const edges = Math.min(seg(a, b), seg(b, c), seg(c, a));
  const scale = Math.max(ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2], ac[0] * ac[0] + ac[1] * ac[1] + ac[2] * ac[2]);
  if (n2 <= 1e-24 * scale * scale) return edges;
  // Projection onto the plane; inside the triangle if all three sub-areas agree in sign.
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const dist = (ap[0] * n[0] + ap[1] * n[1] + ap[2] * n[2]) / n2;
  const q = [p[0] - dist * n[0], p[1] - dist * n[1], p[2] - dist * n[2]];
  const side = (u: ArrayLike<number>, v: ArrayLike<number>) => {
    const e = [v[0] - u[0], v[1] - u[1], v[2] - u[2]], w = [q[0] - u[0], q[1] - u[1], q[2] - u[2]];
    return (e[1] * w[2] - e[2] * w[1]) * n[0] + (e[2] * w[0] - e[0] * w[2]) * n[1] + (e[0] * w[1] - e[1] * w[0]) * n[2];
  };
  if (side(a, b) >= 0 && side(b, c) >= 0 && side(c, a) >= 0) return Math.abs(dist) * Math.sqrt(n2);
  return edges;
}
