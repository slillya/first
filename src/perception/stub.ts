// Deterministic stand-in encoder for tests and for running with no model installed. Pure: browser-safe.
//
// It is a classical hand-crafted shape descriptor, not a learned model:
//   - D2 shape distribution (Osada et al. 2002): histogram of distances between random surface point pairs,
//     invariant to rotation, translation and (after unit-sphere normalisation) scale;
//   - principal extents: sorted standard deviations of the points along their principal axes (rotation invariant);
//   - silhouette coverage of the rendered views, sorted (approximately rotation invariant).
// It is good enough to test retrieval plumbing and to separate plates from rods from blocks; it does not
// understand parts the way a learned encoder would.

import { renderViews, samplePoints } from "./render";
import { l2normalise } from "./similarity";
import type { EncoderInput, ShapeEncoder } from "./types";

const D2_BINS = 32;
const VIEW_COUNT = 10;

function d2(points: Float32Array, pairs = 4096): number[] {
  const n = points.length / 3;
  const h = new Array(D2_BINS).fill(0);
  // Deterministic pair choice: a fixed stride walk.
  let i = 0, j = Math.floor(n / 2);
  for (let k = 0; k < pairs; k++) {
    i = (i + 7919) % n;
    j = (j + 104729) % n;
    if (i === j) continue;
    const dx = points[3 * i] - points[3 * j], dy = points[3 * i + 1] - points[3 * j + 1], dz = points[3 * i + 2] - points[3 * j + 2];
    const d = Math.hypot(dx, dy, dz) / 2; // in [0, 1] inside the unit sphere
    h[Math.min(D2_BINS - 1, Math.floor(d * D2_BINS))]++;
  }
  const s = h.reduce((a, b) => a + b, 0) || 1;
  return h.map((x) => x / s);
}

/** Sorted square roots of the eigenvalues of the point covariance (Jacobi iteration on 3x3). */
export function principalExtents(points: Float32Array): [number, number, number] {
  const n = points.length / 3;
  const m = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) m[k] += points[3 * i + k] / n;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++)
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r][c] += ((points[3 * i + r] - m[r]) * (points[3 * i + c] - m[c])) / n;
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += Math.abs(C[p][q]);
    if (off < 1e-12) break;
    for (let p = 0; p < 3; p++)
      for (let q = p + 1; q < 3; q++) {
        if (Math.abs(C[p][q]) < 1e-15) continue;
        const theta = (C[q][q] - C[p][p]) / (2 * C[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < 3; k++) {
          const ckp = C[k][p], ckq = C[k][q];
          C[k][p] = c * ckp - s * ckq;
          C[k][q] = s * ckp + c * ckq;
        }
        for (let k = 0; k < 3; k++) {
          const cpk = C[p][k], cqk = C[q][k];
          C[p][k] = c * cpk - s * cqk;
          C[q][k] = s * cpk + c * cqk;
        }
      }
  }
  const e = [C[0][0], C[1][1], C[2][2]].map((x) => Math.sqrt(Math.max(0, x))).sort((a, b) => b - a);
  return [e[0], e[1], e[2]];
}

export class StubShapeEncoder implements ShapeEncoder {
  readonly id = "stub-d2-extents-silhouette";
  readonly modality = "hand-crafted" as const;
  readonly dim = D2_BINS + 3 + VIEW_COUNT;
  readonly needs = { views: true, points: true };
  readonly license = { license: "project code", confirmed: true };

  constructor(private readonly opts: { points?: number; size?: number } = {}) {}

  async embed(input: EncoderInput): Promise<Float32Array> {
    const pts = input.points ?? samplePoints(input.mesh, this.opts.points ?? 2048);
    const views = input.views ?? renderViews(input.mesh, { size: this.opts.size ?? 48 });
    const cover = views
      .slice(0, VIEW_COUNT)
      .map((v) => v.mask.reduce((a, b) => a + b, 0) / (v.width * v.height))
      .sort((a, b) => b - a);
    while (cover.length < VIEW_COUNT) cover.push(0);
    // Weights put the three blocks on a comparable footing.
    const v = [...d2(pts.points).map((x) => 3 * x), ...principalExtents(pts.points).map((x) => 2 * x), ...cover.map((x) => 0.5 * x)];
    return l2normalise(Float32Array.from(v));
  }
}
