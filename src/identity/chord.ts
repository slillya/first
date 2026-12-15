// Chord error of a tessellation, measured where the surface is known. The vertices of a tessellation lie on
// the true surface, so its deviation is in the facet interiors: for a cylinder the radius less the facet's least
// distance from the axis, for a sphere the radius less its least distance from the centre, zero for a plane.
// An exact solid gives the analytic surface of each face; a mesh (review mesh or STL) gets one by fitting a plane,
// cylinder or sphere to each face's vertices, accepted only when every vertex lies on it to within float
// rounding. Faces that fit none (cones, tori, splines, fillet blends merged with their planes, scanned data)
// fall back to the estimate from the facet folds (surface.ts, estimateChordError).
import type { Vec3 } from "../review/types";
import { pointTriangleDistance } from "./closest";
import { eigSym3, solveSPD, type Mat3 } from "./linalg";

export type Analytic = { type: "plane" } | { type: "cylinder"; o: Vec3; d: Vec3; R: number } | { type: "sphere"; c: Vec3; R: number } | null;

/** The parts of a surface this module reads (kept structural to avoid an import cycle with surface.ts). */
export interface ChordSurface {
  P: Float64Array;
  T: Uint32Array;
  triFace: Int32Array;
  faceIds: number[];
  triArea: Float64Array;
  N: Float64Array;
}

/** Largest deviation of one facet from an analytic surface through its vertices. */
function facetDeviation(g: Exclude<Analytic, null>, a: Vec3, b: Vec3, c: Vec3): number {
  if (g.type === "plane") return 0;
  if (g.type === "sphere") return g.R - pointTriangleDistance(g.c, a, b, c);
  const flat = (p: Vec3): Vec3 => {
    const w: Vec3 = [p[0] - g.o[0], p[1] - g.o[1], p[2] - g.o[2]];
    const k = w[0] * g.d[0] + w[1] * g.d[1] + w[2] * g.d[2];
    return [w[0] - k * g.d[0], w[1] - k * g.d[1], w[2] - k * g.d[2]];
  };
  return g.R - pointTriangleDistance([0, 0, 0], flat(a), flat(b), flat(c));
}

/**
 * Largest chord error of the surface: measured on faces with a known (or fitted) analytic surface, estimated on
 * the others with `estimate(face)`. `fitTolerance` is how far a vertex may be from a fitted surface (float
 * rounding of the coordinates).
 */
export function measuredChordError(s: ChordSurface, analytic: Analytic[], fitTolerance: number, estimate: (face: number) => number): number {
  const nF = s.faceIds.length;
  const surf: Analytic[] = new Array(nF).fill(null);
  for (let f = 0; f < nF; f++) surf[f] = analytic[f] ?? null;
  const verts = facesVertices(s);
  for (let f = 0; f < nF; f++) if (!surf[f]) surf[f] = fitFace(s, f, verts[f], fitTolerance);
  let worst = 0;
  const v = (i: number): Vec3 => [s.P[3 * i], s.P[3 * i + 1], s.P[3 * i + 2]];
  const nT = s.T.length / 3;
  for (let t = 0; t < nT; t++) {
    const g = surf[s.triFace[t]];
    if (!g) continue;
    const dev = facetDeviation(g, v(s.T[3 * t]), v(s.T[3 * t + 1]), v(s.T[3 * t + 2]));
    if (dev > worst) worst = dev;
  }
  for (let f = 0; f < nF; f++) if (!surf[f]) worst = Math.max(worst, estimate(f));
  return worst;
}

function facesVertices(s: ChordSurface): number[][] {
  const out: Set<number>[] = s.faceIds.map(() => new Set<number>());
  const nT = s.T.length / 3;
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) out[s.triFace[t]].add(s.T[3 * t + k]);
  return out.map((x) => [...x].sort((a, b) => a - b));
}

/** Plane, cylinder or sphere through every vertex of the face to within tol; null if none fits. */
export function fitFace(s: ChordSurface, f: number, verts: number[], tol: number): Analytic {
  if (verts.length < 4) return null;
  // Area-weighted normal scatter: one direction for a plane, a plane of directions for a cylinder.
  const M = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  let area = 0;
  const nT = s.T.length / 3;
  for (let t = 0; t < nT; t++) {
    if (s.triFace[t] !== f) continue;
    const w = s.triArea[t], n = [s.N[3 * t], s.N[3 * t + 1], s.N[3 * t + 2]];
    area += w;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[3 * i + j] += w * n[i] * n[j];
  }
  if (!(area > 0)) return null;
  const e = eigSym3(M as Mat3);
  // centred coordinates for conditioning
  const m: Vec3 = [0, 0, 0];
  for (const i of verts) for (let k = 0; k < 3; k++) m[k] += s.P[3 * i + k] / verts.length;
  const pts = verts.map((i): Vec3 => [s.P[3 * i] - m[0], s.P[3 * i + 1] - m[1], s.P[3 * i + 2] - m[2]]);

  // Plane: every vertex on the plane through the mean across the main normal direction
  const n: Vec3 = [e.vectors[2], e.vectors[5], e.vectors[8]];
  if (pts.every((p) => Math.abs(p[0] * n[0] + p[1] * n[1] + p[2] * n[2]) <= tol)) return { type: "plane" };
  // Cylinder: axis along the direction no normal has (smallest eigenvalue), circle fitted across it.
  const d: Vec3 = [e.vectors[0], e.vectors[3], e.vectors[6]];
  if (e.values[0] <= 1e-6 * area) {
    const u: Vec3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const k0 = u[0] * d[0] + u[1] * d[1] + u[2] * d[2];
    const ux: Vec3 = [u[0] - k0 * d[0], u[1] - k0 * d[1], u[2] - k0 * d[2]];
    const ul = Math.hypot(...ux);
    const ex: Vec3 = [ux[0] / ul, ux[1] / ul, ux[2] / ul];
    const ey: Vec3 = [d[1] * ex[2] - d[2] * ex[1], d[2] * ex[0] - d[0] * ex[2], d[0] * ex[1] - d[1] * ex[0]];
    const q = pts.map((p) => [p[0] * ex[0] + p[1] * ex[1] + p[2] * ex[2], p[0] * ey[0] + p[1] * ey[1] + p[2] * ey[2]]);
    const c2 = fitCircle(q);
    if (c2) {
      const o: Vec3 = [m[0] + c2.c[0] * ex[0] + c2.c[1] * ey[0], m[1] + c2.c[0] * ex[1] + c2.c[1] * ey[1], m[2] + c2.c[0] * ex[2] + c2.c[1] * ey[2]];
      if (q.every((p) => Math.abs(Math.hypot(p[0] - c2.c[0], p[1] - c2.c[1]) - c2.R) <= tol)) return { type: "cylinder", o, d, R: c2.R };
    }
  }
  // Sphere
  const sp = fitSphere(pts);
  if (sp && pts.every((p) => Math.abs(Math.hypot(p[0] - sp.c[0], p[1] - sp.c[1], p[2] - sp.c[2]) - sp.R) <= tol))
    return { type: "sphere", c: [m[0] + sp.c[0], m[1] + sp.c[1], m[2] + sp.c[2]], R: sp.R };
  return null;
}

/** Algebraic least-squares circle |q|^2 = 2 c.q + k. */
function fitCircle(q: number[][]): { c: [number, number]; R: number } | null {
  const A = new Array(9).fill(0), b = [0, 0, 0];
  for (const p of q) {
    const row = [2 * p[0], 2 * p[1], 1], r = p[0] * p[0] + p[1] * p[1];
    for (let i = 0; i < 3; i++) {
      b[i] += row[i] * r;
      for (let j = 0; j < 3; j++) A[3 * i + j] += row[i] * row[j];
    }
  }
  const x = solveSPD(A, b, 3);
  if (!x) return null;
  const R2 = x[2] + x[0] * x[0] + x[1] * x[1];
  return R2 > 0 ? { c: [x[0], x[1]], R: Math.sqrt(R2) } : null;
}

/** Algebraic least-squares sphere |p|^2 = 2 c.p + k. */
function fitSphere(pts: Vec3[]): { c: Vec3; R: number } | null {
  const A = new Array(16).fill(0), b = [0, 0, 0, 0];
  for (const p of pts) {
    const row = [2 * p[0], 2 * p[1], 2 * p[2], 1], r = p[0] * p[0] + p[1] * p[1] + p[2] * p[2];
    for (let i = 0; i < 4; i++) {
      b[i] += row[i] * r;
      for (let j = 0; j < 4; j++) A[4 * i + j] += row[i] * row[j];
    }
  }
  const x = solveSPD(A, b, 4);
  if (!x) return null;
  const R2 = x[3] + x[0] * x[0] + x[1] * x[1] + x[2] * x[2];
  return R2 > 0 ? { c: [x[0], x[1], x[2]], R: Math.sqrt(R2) } : null;
}
