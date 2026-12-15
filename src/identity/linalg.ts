// Small dense linear algebra for part identity: 3x3 matrices (row-major, 9
// numbers), symmetric eigen-decomposition, rotations, and a 6x6 solver.
// Everything is deterministic: fixed iteration order, no randomness.
import type { Vec3 } from "../review/types";

export type Mat3 = number[]; // row-major, length 9

export const I3 = (): Mat3 => [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function mul3(a: Mat3, b: Mat3): Mat3 {
  const o = new Array<number>(9);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) o[3 * i + j] = a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j];
  return o;
}

export const transpose3 = (a: Mat3): Mat3 => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];

export const apply3 = (m: Mat3, v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];

export const det3 = (m: Mat3): number =>
  m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);

export const scale3 = (m: Mat3, s: number): Mat3 => m.map((x) => x * s);

/** Columns of m as vectors. */
export const col3 = (m: Mat3, j: number): Vec3 => [m[j], m[3 + j], m[6 + j]];

export function fromCols(a: Vec3, b: Vec3, c: Vec3): Mat3 {
  return [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]];
}

/** Rotation by angle (radians) about a unit axis (Rodrigues). */
export function axisAngle(axis: Vec3, angle: number): Mat3 {
  const [x, y, z] = axis;
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ];
}

/** Rotation for a small rotation vector w (exact, via axis-angle). */
export function expRot(w: Vec3): Mat3 {
  const a = Math.hypot(w[0], w[1], w[2]);
  if (a < 1e-300) return I3();
  return axisAngle([w[0] / a, w[1] / a, w[2] / a], a);
}

export function quatToMat(q: [number, number, number, number]): Mat3 {
  const [w, x, y, z] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  ];
}

/** Angle of the rotation a^T b (radians), for orthogonal a and b of the same handedness. */
export function rotationAngle(a: Mat3, b: Mat3): number {
  const m = mul3(transpose3(a), b);
  const c = (m[0] + m[4] + m[8] - 1) / 2;
  return Math.acos(Math.max(-1, Math.min(1, c)));
}

/** Re-orthogonalise a nearly orthogonal matrix (Gram-Schmidt on rows), keeping its handedness. */
export function orthonormalize(m: Mat3): Mat3 {
  const r0: Vec3 = [m[0], m[1], m[2]];
  const r1: Vec3 = [m[3], m[4], m[5]];
  const n0 = Math.hypot(...r0);
  const a: Vec3 = [r0[0] / n0, r0[1] / n0, r0[2] / n0];
  const d = a[0] * r1[0] + a[1] * r1[1] + a[2] * r1[2];
  const b0: Vec3 = [r1[0] - d * a[0], r1[1] - d * a[1], r1[2] - d * a[2]];
  const n1 = Math.hypot(...b0);
  const b: Vec3 = [b0[0] / n1, b0[1] / n1, b0[2] / n1];
  let c: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  if (det3(m) < 0) c = [-c[0], -c[1], -c[2]];
  return [...a, ...b, ...c];
}

/**
 * Eigen-decomposition of a symmetric 3x3 matrix by cyclic Jacobi rotations.
 * Returns eigenvalues ascending and the matching unit eigenvectors as the columns of `vectors`.
 */
export function eigSym3(s: Mat3): { values: Vec3; vectors: Mat3 } {
  const a = [
    [s[0], (s[1] + s[3]) / 2, (s[2] + s[6]) / 2],
    [(s[1] + s[3]) / 2, s[4], (s[5] + s[7]) / 2],
    [(s[2] + s[6]) / 2, (s[5] + s[7]) / 2, s[8]],
  ];
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const scale = Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2]) + 1e-300;
  for (let sweep = 0; sweep < 60; sweep++) {
    const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    if (off <= 1e-17 * scale) break;
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ]) {
      if (Math.abs(a[p][q]) <= 1e-300) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), sn = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - sn * akq;
        a[k][q] = sn * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - sn * aqk;
        a[q][k] = sn * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - sn * vkq;
        v[k][q] = sn * vkp + c * vkq;
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j] || i - j);
  const values: Vec3 = [a[order[0]][order[0]], a[order[1]][order[1]], a[order[2]][order[2]]];
  const vectors: Mat3 = new Array(9);
  for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) vectors[3 * k + j] = v[k][order[j]];
  return { values, vectors };
}

/** Solve the symmetric positive (semi)definite system A x = b (n x n, row-major) by Cholesky with a small ridge. */
export function solveSPD(A: number[], b: number[], n: number): number[] | null {
  let tr = 0;
  for (let i = 0; i < n; i++) tr += A[i * n + i];
  const ridge = Math.max(1e-300, (tr / n) * 1e-10);
  const L = new Array<number>(n * n).fill(0);
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = A[i * n + j] + (i === j ? ridge : 0);
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (!(s > 0)) return null;
        L[i * n + i] = Math.sqrt(s);
      } else L[i * n + j] = s / L[j * n + j];
    }
  const y = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k];
    y[i] = s / L[i * n + i];
  }
  const x = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k];
    x[i] = s / L[i * n + i];
  }
  return x;
}
