// Surface fitting on mesh faces: planes and cylinders. Tessellation vertices
// lie on the exact surface, so fits through them recover the B-rep values.
import type { Vec3 } from "../types";
import { cross, dot, norm, perp, sub } from "./vec";
import { type MeshFace, type MeshModel, triNormal, vertex } from "./model";

export interface PlaneFit {
  kind: "plane";
  normal: Vec3; // outward, area-weighted
  d: number; // normal . p for p on the plane
  maxDev: number;
}

export interface CylinderFit {
  kind: "cylinder";
  axis: Vec3;
  /** A point on the axis */
  origin: Vec3;
  radius: number;
  maxDev: number;
  /** Normals point toward the axis (a hole) rather than away (a shaft) */
  concave: boolean;
  /** Fraction of the full circle covered by the face, 0 to 1 */
  coverage: number;
  /** Extent along the axis, measured from origin */
  smin: number;
  smax: number;
}

export type SurfaceFit = PlaneFit | CylinderFit | { kind: "other" };

export function fitPlane(m: MeshModel, f: MeshFace): PlaneFit {
  let n: Vec3 = [0, 0, 0];
  for (const t of f.tris) {
    const tn = triNormal(m, t);
    const a = m.triArea[t];
    n = [n[0] + tn[0] * a, n[1] + tn[1] * a, n[2] + tn[2] * a];
  }
  // A plane's normals all agree; on a curved face they partly cancel.
  const agree = Math.hypot(n[0], n[1], n[2]) / (f.area || 1);
  n = norm(n);
  let d = 0;
  for (const v of f.verts) d += dot(n, vertex(m, v));
  d /= f.verts.length || 1;
  let maxDev = 0;
  for (const v of f.verts) maxDev = Math.max(maxDev, Math.abs(dot(n, vertex(m, v)) - d));
  if (agree < 0.9999) maxDev = Math.max(maxDev, Infinity);
  return { kind: "plane", normal: n, d, maxDev };
}

/** Eigen-decomposition of a symmetric 3x3 matrix (Jacobi). Returns eigenvalues ascending with vectors. */
export function eigSym3(a: number[][]): { values: number[]; vectors: Vec3[] } {
  const A = a.map((r) => r.slice());
  const V = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(A[0][1]) + Math.abs(A[0][2]) + Math.abs(A[1][2]);
    if (off < 1e-15) break;
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ]) {
      if (Math.abs(A[p][q]) < 1e-18) continue;
      const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = A[k][p], akq = A[k][q];
        A[k][p] = c * akp - s * akq;
        A[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = A[p][k], aqk = A[q][k];
        A[p][k] = c * apk - s * aqk;
        A[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = V[k][p], vkq = V[k][q];
        V[k][p] = c * vkp - s * vkq;
        V[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const idx = [0, 1, 2].sort((i, j) => A[i][i] - A[j][j]);
  return { values: idx.map((i) => A[i][i]), vectors: idx.map((i) => [V[0][i], V[1][i], V[2][i]] as Vec3) };
}

/** Least-squares circle through 2D points (Kasa), refined geometrically. */
export function fitCircle(pts: [number, number][]): { cx: number; cy: number; r: number } | null {
  const n = pts.length;
  if (n < 3) return null;
  let mx = 0, my = 0;
  for (const [x, y] of pts) {
    mx += x;
    my += y;
  }
  mx /= n;
  my /= n;
  // Solve [sum xx xy x; xy yy y; x y n] [D E F] = -[sum x z; y z; z], z = x^2 + y^2 (centered)
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, sxz = 0, syz = 0, sz = 0;
  for (const [px, py] of pts) {
    const x = px - mx, y = py - my, z = x * x + y * y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
    sx += x;
    sy += y;
    sxz += x * z;
    syz += y * z;
    sz += z;
  }
  const M = [
    [sxx, sxy, sx],
    [sxy, syy, sy],
    [sx, sy, n],
  ];
  const b = [-sxz, -syz, -sz];
  const sol = solve3(M, b);
  if (!sol) return null;
  let cx = -sol[0] / 2, cy = -sol[1] / 2;
  let r = Math.sqrt(Math.max(0, cx * cx + cy * cy - sol[2]));
  // Gauss-Newton on geometric distance
  for (let it = 0; it < 10; it++) {
    let j11 = 0, j12 = 0, j13 = 0, j22 = 0, j23 = 0, j33 = 0, g1 = 0, g2 = 0, g3 = 0;
    for (const [px, py] of pts) {
      const x = px - mx - cx, y = py - my - cy;
      const di = Math.hypot(x, y) || 1e-12;
      const res = di - r;
      const a1 = -x / di, a2 = -y / di, a3 = -1;
      j11 += a1 * a1;
      j12 += a1 * a2;
      j13 += a1 * a3;
      j22 += a2 * a2;
      j23 += a2 * a3;
      j33 += a3 * a3;
      g1 += a1 * res;
      g2 += a2 * res;
      g3 += a3 * res;
    }
    const step = solve3(
      [
        [j11, j12, j13],
        [j12, j22, j23],
        [j13, j23, j33],
      ],
      [-g1, -g2, -g3],
    );
    if (!step) break;
    cx += step[0];
    cy += step[1];
    r += step[2];
    if (Math.abs(step[0]) + Math.abs(step[1]) + Math.abs(step[2]) < 1e-12) break;
  }
  return { cx: cx + mx, cy: cy + my, r };
}

function solve3(A: number[][], b: number[]): number[] | null {
  const m = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-300) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k];
    }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}

/**
 * A facet of a tessellated cylinder faces along the radius through its centroid to within half its angular step;
 * 30 degrees allows steps up to 60 degrees (a 6-sided tessellation of a small fillet).
 */
const COS_FACET_RADIAL = Math.cos((30 * Math.PI) / 180);

export function fitCylinder(m: MeshModel, f: MeshFace): CylinderFit | null {
  if (f.verts.length < 4) return null;
  // Axis: the direction most perpendicular to every face normal.
  const C = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (const t of f.tris) {
    const n = triNormal(m, t);
    const a = m.triArea[t];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += a * n[i] * n[j];
  }
  const { values, vectors } = eigSym3(C);
  const total = values[0] + values[1] + values[2] || 1;
  // A cylinder spreads its normals in a plane: the smallest eigenvalue is near zero, the middle one is not.
  if (values[0] / total > 0.02 || values[1] / total < 0.05) return null;
  const axis = norm(vectors[0]);
  const e1 = perp(axis);
  const e2 = cross(axis, e1);
  const pts: [number, number][] = f.verts.map((v) => {
    const p = vertex(m, v);
    return [dot(p, e1), dot(p, e2)];
  });
  const c = fitCircle(pts);
  if (!c || !(c.r > 0)) return null;
  const origin: Vec3 = [e1[0] * c.cx + e2[0] * c.cy, e1[1] * c.cx + e2[1] * c.cy, e1[2] * c.cx + e2[2] * c.cy];
  let maxDev = 0, smin = Infinity, smax = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    maxDev = Math.max(maxDev, Math.abs(Math.hypot(pts[i][0] - c.cx, pts[i][1] - c.cy) - c.r));
    const s = dot(sub(vertex(m, f.verts[i]), origin), axis);
    smin = Math.min(smin, s);
    smax = Math.max(smax, s);
  }
  // Concavity and angular coverage from the triangles.
  let inward = 0, misfacing = 0;
  const BINS = 72;
  const bins = new Uint8Array(BINS);
  const ang = (p: Vec3) => {
    const a = Math.atan2(dot(p, e2) - c.cy, dot(p, e1) - c.cx);
    return a < 0 ? a + 2 * Math.PI : a;
  };
  for (const t of f.tris) {
    const n = triNormal(m, t);
    const vs = [m.T[3 * t], m.T[3 * t + 1], m.T[3 * t + 2]].map((v) => vertex(m, v));
    const cen: Vec3 = [(vs[0][0] + vs[1][0] + vs[2][0]) / 3, (vs[0][1] + vs[1][1] + vs[2][1]) / 3, (vs[0][2] + vs[1][2] + vs[2][2]) / 3];
    const rx = dot(cen, e1) - c.cx, ry = dot(cen, e2) - c.cy;
    const radial: Vec3 = [e1[0] * rx + e2[0] * ry, e1[1] * rx + e2[1] * ry, e1[2] * rx + e2[2] * ry];
    inward += dot(n, radial) < 0 ? m.triArea[t] : -m.triArea[t];
    // On a cylinder every facet faces along the radius through it. A plane with a small fillet beside it fits a
    // circle of huge radius within that radius's tolerance, but its fillet facets face every way: not a cylinder.
    const rl = Math.hypot(rx, ry);
    if (rl > 0 && Math.abs(dot(n, radial)) / rl < COS_FACET_RADIAL) misfacing += m.triArea[t];
    // Mark the angular span of the triangle (shortest way round).
    const as = vs.map(ang);
    const wrap = (x: number) => (x > Math.PI ? x - 2 * Math.PI : x <= -Math.PI ? x + 2 * Math.PI : x);
    const d1 = wrap(as[1] - as[0]), d2 = wrap(as[2] - as[0]);
    const lo = as[0] + Math.min(0, d1, d2), hi = as[0] + Math.max(0, d1, d2);
    const step = (2 * Math.PI) / BINS;
    for (let k = Math.floor(lo / step); k <= Math.floor((hi - 1e-9) / step); k++) bins[((k % BINS) + BINS) % BINS] = 1;
  }
  if (misfacing > 0.02 * f.area) return null;
  let covered = 0;
  for (const b of bins) covered += b;
  return { kind: "cylinder", axis, origin, radius: c.r, maxDev, concave: inward > 0, coverage: covered / BINS, smin, smax };
}

/** Classify and fit a face. Uses the B-rep kind when given, else tries a plane then a cylinder. */
export function fitFace(m: MeshModel, f: MeshFace): SurfaceFit {
  const tol = Math.max(1e-4, m.diag * 1e-5);
  if (f.kind === "plane") return fitPlane(m, f);
  if (f.kind === "cylinder") return fitCylinder(m, f) ?? { kind: "other" };
  if (f.kind) return { kind: "other" };
  const p = fitPlane(m, f);
  if (p.maxDev <= tol) return p;
  const c = fitCylinder(m, f);
  if (c && c.maxDev <= Math.max(tol, c.radius * 2e-3)) return c;
  return { kind: "other" };
}
