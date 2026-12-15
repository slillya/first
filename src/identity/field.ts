// A coarse distance field around a surface for the alignment search: cells
// crossed by the surface are marked, then the exact Euclidean distance
// transform of the grid (Felzenszwalb and Huttenlocher, "Distance transforms of
// sampled functions", Theory of Computing 8, 2012) gives every cell its distance
// to the nearest marked cell. Lookups interpolate trilinearly. The error is
// about one cell, which is enough to rank candidate rotations; the exact
// closest-point search (closest.ts) finishes the alignment.
import type { Surface } from "./surface";

const INF = 1e20;

export class DistanceGrid {
  readonly h: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly ox: number;
  readonly oy: number;
  readonly oz: number;
  readonly d: Float32Array;

  constructor(s: Surface, maxCells = 64) {
    const { min, max } = s.bbox;
    const ext = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    const pad = ext * 0.15;
    this.h = (ext + 2 * pad) / maxCells;
    const h = this.h;
    this.ox = min[0] - pad;
    this.oy = min[1] - pad;
    this.oz = min[2] - pad;
    this.nx = Math.max(2, Math.ceil((max[0] - min[0] + 2 * pad) / h) + 1);
    this.ny = Math.max(2, Math.ceil((max[1] - min[1] + 2 * pad) / h) + 1);
    this.nz = Math.max(2, Math.ceil((max[2] - min[2] + 2 * pad) / h) + 1);
    const { nx, ny, nz } = this;
    const f = new Float64Array(nx * ny * nz).fill(INF);
    const mark = (x: number, y: number, z: number) => {
      const i = Math.round((x - this.ox) / h), j = Math.round((y - this.oy) / h), k = Math.round((z - this.oz) / h);
      if (i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz) f[(k * ny + j) * nx + i] = 0;
    };
    const { P, T } = s;
    const nT = T.length / 3;
    for (let t = 0; t < nT; t++) {
      const a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
      const lab = Math.hypot(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]);
      const lac = Math.hypot(P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]);
      const lbc = Math.hypot(P[c] - P[b], P[c + 1] - P[b + 1], P[c + 2] - P[b + 2]);
      const m = Math.max(1, Math.ceil(Math.max(lab, lac, lbc) / (h / 2)));
      for (let i = 0; i <= m; i++)
        for (let j = 0; j <= m - i; j++) {
          const u = i / m, v = j / m, w = 1 - u - v;
          mark(w * P[a] + u * P[b] + v * P[c], w * P[a + 1] + u * P[b + 1] + v * P[c + 1], w * P[a + 2] + u * P[b + 2] + v * P[c + 2]);
        }
    }
    const n = Math.max(nx, ny, nz);
    const tmpIn = new Float64Array(n), tmpOut = new Float64Array(n), vv = new Int32Array(n), zz = new Float64Array(n + 1);
    // x
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++) {
        const base = (k * ny + j) * nx;
        for (let i = 0; i < nx; i++) tmpIn[i] = f[base + i];
        dt1d(tmpIn, nx, tmpOut, vv, zz);
        for (let i = 0; i < nx; i++) f[base + i] = tmpOut[i];
      }
    // y
    for (let k = 0; k < nz; k++)
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) tmpIn[j] = f[(k * ny + j) * nx + i];
        dt1d(tmpIn, ny, tmpOut, vv, zz);
        for (let j = 0; j < ny; j++) f[(k * ny + j) * nx + i] = tmpOut[j];
      }
    // z
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        for (let k = 0; k < nz; k++) tmpIn[k] = f[(k * ny + j) * nx + i];
        dt1d(tmpIn, nz, tmpOut, vv, zz);
        for (let k = 0; k < nz; k++) f[(k * ny + j) * nx + i] = tmpOut[k];
      }
    this.d = new Float32Array(f.length);
    for (let i = 0; i < f.length; i++) this.d[i] = Math.sqrt(f[i]) * h;
  }

  /** Approximate distance from a point to the surface, mm. */
  dist(x: number, y: number, z: number): number {
    const { h, nx, ny, nz } = this;
    let fx = (x - this.ox) / h, fy = (y - this.oy) / h, fz = (z - this.oz) / h;
    // Outside the grid: distance to the grid plus the value at the nearest boundary cell.
    let out = 0;
    if (fx < 0) { out += fx * fx; fx = 0; } else if (fx > nx - 1) { out += (fx - nx + 1) ** 2; fx = nx - 1; }
    if (fy < 0) { out += fy * fy; fy = 0; } else if (fy > ny - 1) { out += (fy - ny + 1) ** 2; fy = ny - 1; }
    if (fz < 0) { out += fz * fz; fz = 0; } else if (fz > nz - 1) { out += (fz - nz + 1) ** 2; fz = nz - 1; }
    const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(ny - 2, Math.floor(fy)), k = Math.min(nz - 2, Math.floor(fz));
    const u = fx - i, v = fy - j, w = fz - k;
    const d = this.d;
    const b = (k * ny + j) * nx + i, sy = nx, sz = nx * ny;
    const c00 = d[b] * (1 - u) + d[b + 1] * u;
    const c10 = d[b + sy] * (1 - u) + d[b + sy + 1] * u;
    const c01 = d[b + sz] * (1 - u) + d[b + sz + 1] * u;
    const c11 = d[b + sy + sz] * (1 - u) + d[b + sy + sz + 1] * u;
    const val = (c00 * (1 - v) + c10 * v) * (1 - w) + (c01 * (1 - v) + c11 * v) * w;
    return out > 0 ? val + Math.sqrt(out) * h : val;
  }
}

/** One-dimensional squared distance transform of f (lower envelope of parabolas). */
function dt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    if (f[q] >= INF) continue;
    if (f[v[0]] >= INF) {
      v[0] = q;
      continue;
    }
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  if (f[v[0]] >= INF) {
    for (let q = 0; q < n; q++) d[q] = INF;
    return;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}
