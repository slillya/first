// Alignment of one body (the source) onto another (the target).
//
// 1. Candidate rotations from the principal axes of the volume moments. Where
//    two principal moments are equal or nearly so (solids of revolution, N-fold
//    bolt circles, square sections) the axes in that plane are arbitrary, so the
//    rotation about the remaining axis is swept in 3 degree steps; where all
//    three are (spheres, cubes) rotations are drawn evenly over all of SO(3).
// 2. Each candidate is scored on a coarse distance field of the target, the best
//    distinct ones are refined on the field (Gauss-Newton on the distance), then
//    by trimmed point-to-plane ICP on the exact closest points (Chen and Medioni
//    1992; trimmed ICP: Chetverikov et al. 2002). Points farther than a shrinking
//    threshold are ignored, so the fit settles on the part that agrees and a
//    local change does not drag the alignment.
// Proper (rotation) and improper (mirror) alignments are searched separately.
import type { Vec3 } from "../review/types";
import type { ClosestPoint } from "./closest";
import type { DistanceGrid } from "./field";
import { apply3, axisAngle, det3, expRot, mul3, quatToMat, rotationAngle, scale3, solveSPD, transpose3, type Mat3 } from "./linalg";

export interface Frame {
  c: Vec3;
  /** principal axes as columns */
  E: Mat3;
  /** principal moments, ascending */
  lam: Vec3;
}

/**
 * Two principal moments closer than this share of the largest count as equal. A change that moves the moments by
 * up to 3% of the largest turns the principal axes by up to about 0.03 / gap radians; with a gap of at least 10%
 * that stays within 0.3 rad (17 degrees), inside the reach of the refinement. Closer moments get the full sweep.
 */
export const DEGENERATE_GAP = 0.1;
/** Sweep step about a free axis: every rotation is within 1.5 degrees of a candidate. */
export const SWEEP_STEP = (3 * Math.PI) / 180;
/** Rotations over SO(3) when all three moments are equal: about 10 degrees apart. */
export const SO3_SAMPLES = 2000;

export interface PointSet {
  /** source points in centred, scaled source coordinates */
  p: Float64Array;
  n: number;
}

export interface Pose {
  R: Mat3;
  t: Vec3;
}

export type SearchMode = "axes" | "sweep" | "sphere";

export function searchMode(fa: Frame, fb: Frame): { mode: SearchMode; axis: number } {
  const gaps = (l: Vec3) => [(l[1] - l[0]) / l[2], (l[2] - l[1]) / l[2]];
  const ga = gaps(fa.lam), gb = gaps(fb.lam);
  const d12 = Math.min(ga[0], gb[0]) < DEGENERATE_GAP, d23 = Math.min(ga[1], gb[1]) < DEGENERATE_GAP;
  if (d12 && d23) return { mode: "sphere", axis: -1 };
  if (d12) return { mode: "sweep", axis: 2 };
  if (d23) return { mode: "sweep", axis: 0 };
  return { mode: "axes", axis: -1 };
}

const diag = (a: number, b: number, c: number): Mat3 => [a, 0, 0, 0, b, 0, 0, 0, c];

/** Candidate rotations (source principal-centred to target), with determinant `handed`. */
export function candidateRotations(fa: Frame, fb: Frame, handed: 1 | -1): { list: Mat3[]; mode: SearchMode } {
  const { mode, axis } = searchMode(fa, fb);
  const need = handed * Math.sign(det3(fa.E)) * Math.sign(det3(fb.E));
  const Gs: Mat3[] = [];
  if (mode === "axes") {
    for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) if (sx * sy * sz === need) Gs.push(diag(sx, sy, sz));
  } else if (mode === "sweep") {
    const e: Vec3 = [0, 0, 0];
    e[axis] = 1;
    const steps = Math.round((2 * Math.PI) / SWEEP_STEP);
    for (const sk of [1, -1]) {
      const sp = need / sk;
      const d = [1, 1, 1];
      d[axis] = sk;
      d[(axis + 1) % 3] = sp; // a flip within the plane when needed
      const D = diag(d[0], d[1], d[2]);
      for (let i = 0; i < steps; i++) Gs.push(mul3(axisAngle(e, i * SWEEP_STEP), D));
    }
  } else {
    // Super-Fibonacci spiral over unit quaternions (Alexa, "Super-Fibonacci Spirals", CVPR 2022).
    const phi = Math.SQRT2, psi = 1.533751168755204;
    for (let i = 0; i < SO3_SAMPLES; i++) {
      const s = i + 0.5;
      const r = Math.sqrt(s / SO3_SAMPLES), R = Math.sqrt(1 - s / SO3_SAMPLES);
      const al = (2 * Math.PI * s) / phi, be = (2 * Math.PI * s) / psi;
      const q = quatToMat([r * Math.sin(al), r * Math.cos(al), R * Math.sin(be), R * Math.cos(be)]);
      Gs.push(need > 0 ? q : scale3(q, -1));
    }
  }
  const EbT = transpose3(fb.E);
  return { list: Gs.map((G) => mul3(mul3(fa.E, G), EbT)), mode };
}

/** Robust coarse score: mean of the squared field distance, each capped. Lower is better. */
export function fieldScore(grid: DistanceGrid, pts: PointSet, R: Mat3, t: Vec3, cap: number): number {
  let s = 0;
  const p = pts.p;
  for (let i = 0; i < pts.n; i++) {
    const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
    const d = grid.dist(R[0] * x + R[1] * y + R[2] * z + t[0], R[3] * x + R[4] * y + R[5] * z + t[1], R[6] * x + R[7] * y + R[8] * z + t[2]);
    s += Math.min(d, cap) ** 2;
  }
  return s / pts.n;
}

/** Keep the best `k` candidates that are at least `minSep` radians apart. */
export function pickDistinct(cands: Mat3[], scores: number[], k: number, minSep: number): Mat3[] {
  const order = cands.map((_, i) => i).sort((a, b) => scores[a] - scores[b] || a - b);
  const out: Mat3[] = [];
  for (const i of order) {
    if (out.length >= k) break;
    if (out.every((R) => rotationAngle(R, cands[i]) > minSep)) out.push(cands[i]);
  }
  return out;
}

/** Gauss-Newton on the field distance (gradient by central differences), with a Huber weight. */
export function refineOnField(grid: DistanceGrid, pts: PointSet, pose: Pose, iters: number, cap: number): Pose {
  let { R, t } = pose;
  const h = grid.h * 0.5;
  for (let it = 0; it < iters; it++) {
    const JtJ = new Array<number>(36).fill(0), Jtr = new Array<number>(6).fill(0);
    let used = 0;
    for (let i = 0; i < pts.n; i++) {
      const p: Vec3 = [pts.p[3 * i], pts.p[3 * i + 1], pts.p[3 * i + 2]];
      const q = apply3(R, p);
      q[0] += t[0]; q[1] += t[1]; q[2] += t[2];
      const d = grid.dist(q[0], q[1], q[2]);
      const w = d <= cap ? 1 : cap / d;
      const g: Vec3 = [
        (grid.dist(q[0] + h, q[1], q[2]) - grid.dist(q[0] - h, q[1], q[2])) / (2 * h),
        (grid.dist(q[0], q[1] + h, q[2]) - grid.dist(q[0], q[1] - h, q[2])) / (2 * h),
        (grid.dist(q[0], q[1], q[2] + h) - grid.dist(q[0], q[1], q[2] - h)) / (2 * h),
      ];
      const u: Vec3 = [q[0] - t[0], q[1] - t[1], q[2] - t[2]];
      const J = [u[1] * g[2] - u[2] * g[1], u[2] * g[0] - u[0] * g[2], u[0] * g[1] - u[1] * g[0], g[0], g[1], g[2]];
      for (let a = 0; a < 6; a++) {
        Jtr[a] += w * J[a] * d;
        for (let b = 0; b < 6; b++) JtJ[6 * a + b] += w * J[a] * J[b];
      }
      used++;
    }
    if (!used) break;
    const x = solveSPD(JtJ, Jtr, 6);
    if (!x) break;
    const step = expRot([-x[0], -x[1], -x[2]]);
    R = mul3(step, R);
    t = [t[0] - x[3], t[1] - x[4], t[2] - x[5]];
    if (Math.hypot(x[0], x[1], x[2]) < 1e-7 && Math.hypot(x[3], x[4], x[5]) < 1e-6 * grid.h) break;
  }
  return { R, t };
}

export interface ExactFit extends Pose {
  /** share of points within the final threshold */
  inliers: number;
  /** RMS of the point-to-plane residual over the inliers */
  rms: number;
}

/**
 * Trimmed point-to-plane ICP on exact closest points. The inlier threshold shrinks geometrically from `c0` to
 * `cEnd`; points beyond it do not pull the fit.
 */
export function refineExact(cp: ClosestPoint, normals: Float64Array, pts: PointSet, pose: Pose, c0: number, cEnd: number, iters: number): ExactFit {
  let { R, t } = pose;
  const hint = new Int32Array(pts.n).fill(-1);
  let c = c0;
  let inliers = 0, rms = 0;
  for (let it = 0; it < iters; it++) {
    const JtJ = new Array<number>(36).fill(0), Jtr = new Array<number>(6).fill(0);
    let used = 0, ss = 0;
    for (let i = 0; i < pts.n; i++) {
      const px = pts.p[3 * i], py = pts.p[3 * i + 1], pz = pts.p[3 * i + 2];
      const qx = R[0] * px + R[1] * py + R[2] * pz + t[0];
      const qy = R[3] * px + R[4] * py + R[5] * pz + t[1];
      const qz = R[6] * px + R[7] * py + R[8] * pz + t[2];
      const d2 = cp.query(qx, qy, qz, hint[i]);
      hint[i] = cp.tri;
      if (d2 > c * c) continue;
      const tri = cp.tri;
      const nx = normals[3 * tri], ny = normals[3 * tri + 1], nz = normals[3 * tri + 2];
      const r = (qx - cp.x) * nx + (qy - cp.y) * ny + (qz - cp.z) * nz;
      const ux = qx - t[0], uy = qy - t[1], uz = qz - t[2];
      const J = [uy * nz - uz * ny, uz * nx - ux * nz, ux * ny - uy * nx, nx, ny, nz];
      for (let a = 0; a < 6; a++) {
        Jtr[a] += J[a] * r;
        for (let b = a; b < 6; b++) JtJ[6 * a + b] += J[a] * J[b];
      }
      used++;
      ss += r * r;
    }
    for (let a = 0; a < 6; a++) for (let b = 0; b < a; b++) JtJ[6 * a + b] = JtJ[6 * b + a];
    inliers = used / pts.n;
    rms = used ? Math.sqrt(ss / used) : Infinity;
    const atEnd = c <= cEnd;
    if (used < 6) {
      // Too few points agree at this threshold: widen it again rather than fit noise.
      c = Math.min(c0, c * 2);
      continue;
    }
    const x = solveSPD(JtJ, Jtr, 6);
    if (!x) break;
    R = mul3(expRot([-x[0], -x[1], -x[2]]), R);
    t = [t[0] - x[3], t[1] - x[4], t[2] - x[5]];
    c = Math.max(cEnd, c * 0.6);
    if (atEnd && Math.hypot(x[0], x[1], x[2]) < 1e-9 && Math.hypot(x[3], x[4], x[5]) < cEnd * 1e-4) break;
  }
  return { R, t, inliers, rms };
}

/**
 * Trimmed ICP with a fixed overlap (Chetverikov et al. 2002): each step fits the share `keep` of the points that
 * lie closest, however far that is (never closer than `floor`). From a pose that splits a difference evenly (a
 * plate made thicker, aligned on its mid-plane, has no point within tolerance on its large faces) this slides
 * onto the pose on which that share coincides, which a shrinking distance threshold cannot do.
 */
export function refineOverlap(cp: ClosestPoint, normals: Float64Array, pts: PointSet, pose: Pose, keep: number, floor: number, iters: number): Pose {
  let { R, t } = pose;
  const hint = new Int32Array(pts.n).fill(-1);
  const d = new Float64Array(pts.n), r = new Float64Array(pts.n), tri = new Int32Array(pts.n);
  const q = new Float64Array(3 * pts.n);
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < pts.n; i++) {
      const px = pts.p[3 * i], py = pts.p[3 * i + 1], pz = pts.p[3 * i + 2];
      const qx = R[0] * px + R[1] * py + R[2] * pz + t[0];
      const qy = R[3] * px + R[4] * py + R[5] * pz + t[1];
      const qz = R[6] * px + R[7] * py + R[8] * pz + t[2];
      d[i] = Math.sqrt(cp.query(qx, qy, qz, hint[i]));
      hint[i] = tri[i] = cp.tri;
      const nx = normals[3 * cp.tri], ny = normals[3 * cp.tri + 1], nz = normals[3 * cp.tri + 2];
      r[i] = (qx - cp.x) * nx + (qy - cp.y) * ny + (qz - cp.z) * nz;
      q[3 * i] = qx; q[3 * i + 1] = qy; q[3 * i + 2] = qz;
    }
    const sorted = Float64Array.from(d).sort();
    const cut = Math.max(floor, sorted[Math.min(pts.n - 1, Math.floor(keep * pts.n))]);
    const JtJ = new Array<number>(36).fill(0), Jtr = new Array<number>(6).fill(0);
    let used = 0;
    for (let i = 0; i < pts.n; i++) {
      if (d[i] > cut) continue;
      const k = tri[i];
      const nx = normals[3 * k], ny = normals[3 * k + 1], nz = normals[3 * k + 2];
      const ux = q[3 * i] - t[0], uy = q[3 * i + 1] - t[1], uz = q[3 * i + 2] - t[2];
      const J = [uy * nz - uz * ny, uz * nx - ux * nz, ux * ny - uy * nx, nx, ny, nz];
      for (let a = 0; a < 6; a++) {
        Jtr[a] += J[a] * r[i];
        for (let b = a; b < 6; b++) JtJ[6 * a + b] += J[a] * J[b];
      }
      used++;
    }
    if (used < 6) break;
    for (let a = 0; a < 6; a++) for (let b = 0; b < a; b++) JtJ[6 * a + b] = JtJ[6 * b + a];
    // A light damping keeps directions the kept points do not constrain (a plate's sliding along its faces) still.
    let tr = 0;
    for (let a = 0; a < 6; a++) tr += JtJ[7 * a];
    for (let a = 0; a < 6; a++) JtJ[7 * a] += 1e-9 * tr;
    const x = solveSPD(JtJ, Jtr, 6);
    if (!x) break;
    R = mul3(expRot([-x[0], -x[1], -x[2]]), R);
    t = [t[0] - x[3], t[1] - x[4], t[2] - x[5]];
    if (Math.hypot(x[0], x[1], x[2]) < 1e-10 && Math.hypot(x[3], x[4], x[5]) < floor * 1e-4) break;
  }
  return { R, t };
}
