// Shape key: numbers that do not change when a body is moved, re-exported,
// converted between units (once read in mm) or re-tessellated, each with an
// error bound derived from the stated accuracy of the geometry behind it.
// Equality of codes or hashes is never a test of identity: the numbers are
// compared within windows, and a match is confirmed by geometry (compare.ts).
import type { FaceKind, Vec3 } from "../review/types";
import { shortCode } from "./hash";
import { eigSym3, type Mat3 } from "./linalg";
import { likenessVector } from "./likeness";
import type { MassProps } from "./surface";

/** One face of an exact solid, after faces on the same underlying surface were unified. */
export interface FaceEntry {
  kind: FaceKind;
  area: number;
  /** Cylinder or sphere radius; null for other surfaces */
  radius: number | null;
  /** Distance from the face's area centroid to the solid's centroid */
  distance: number;
}

export interface ShapeKey {
  version: 1;
  /** Exact solid (kernel mass properties) or mesh (triangles only) */
  exact: boolean;
  /** Largest deviation of the geometry behind the key from the true surface, mm */
  accuracy: number;
  /** Relative numerical error of the integrals (the kernel's quadrature estimate; 1e-12 for triangle sums) */
  numeric: number;
  volume: number;
  area: number;
  centroid: Vec3;
  /** Principal values of the integral of (x - c)(x - c)^T over the volume, ascending, mm^5 */
  volumeMoments: Vec3;
  /** Principal values of the same integral over the surface, about the surface centroid, ascending, mm^4 */
  surfaceMoments: Vec3;
  /** Principal axes of the volume moments (columns), in the input's coordinates. Not an invariant. */
  axes: Mat3;
  /** Trace of the surface second moment about the volume centroid, mm^4 (error model input) */
  surfaceTrace: number;
  /** Area sensitivity: integral of |k1| + |k2| plus a term for creases (surface.ts, curvatureIntegral), mm */
  curvature: number;
  /** Largest distance from the volume centroid to the surface, mm */
  rmax: number;
  /** Distance between volume and surface centroids, mm */
  centroidOffset: number;
  /**
   * Dimensionless: area / V^(2/3), the three volume moments / V^(5/3), the three surface moments / A^2.
   */
  scaleFree: number[];
  /** Exact solids: faces sorted by kind, then area */
  faces?: FaceEntry[];
  /** Exact solids: edge lengths ascending, seam and degenerate edges left out */
  edges?: number[];
  /** Exact solids: Family hash of the face graph */
  family?: string;
  /** Likeness vector (see likeness.ts) */
  likeness: number[];
  /** Short display code from rounded values. A name for people; never a test of identity. */
  code: string;
}

export interface KeyInput {
  props: MassProps;
  exact: boolean;
  accuracy: number;
  numeric: number;
  curvature: number;
  rmax: number;
  histogram: number[];
  faces?: FaceEntry[];
  edges?: number[];
  family?: string;
}

const tr = (m: Mat3) => m[0] + m[4] + m[8];

export function makeKey(k: KeyInput): ShapeKey {
  const { props } = k;
  const V = props.volume, A = props.area;
  const ev = eigSym3(props.volumeSecond);
  const es = eigSym3(props.surfaceSecond);
  const d: Vec3 = [props.areaCentroid[0] - props.centroid[0], props.areaCentroid[1] - props.centroid[1], props.areaCentroid[2] - props.centroid[2]];
  const off = Math.hypot(...d);
  const surfaceTrace = tr(props.surfaceSecond) + A * off * off;
  const v23 = Math.cbrt(V) ** 2, v53 = V * v23;
  const scaleFree = [
    A / v23,
    ...ev.values.map((x) => Math.max(x, 0) / v53),
    ...es.values.map((x) => Math.max(x, 0) / (A * A)),
  ];
  const key: ShapeKey = {
    version: 1,
    exact: k.exact,
    accuracy: k.accuracy,
    numeric: k.numeric,
    volume: V,
    area: A,
    centroid: props.centroid,
    volumeMoments: ev.values.map((x) => Math.max(x, 0)) as Vec3,
    surfaceMoments: es.values.map((x) => Math.max(x, 0)) as Vec3,
    axes: ev.vectors,
    surfaceTrace,
    curvature: k.curvature,
    rmax: k.rmax,
    centroidOffset: off,
    scaleFree,
    faces: k.faces,
    edges: k.edges,
    family: k.family,
    likeness: likenessVector(k.histogram, scaleFree),
    code: "",
  };
  key.code = displayCode(key);
  return key;
}

/** Rounded values: size in 1% steps, scale-free numbers in 2% steps (logarithmic). Crossing a step changes the code. */
export function displayCode(k: ShapeKey): string {
  const q = (x: number, step: number) => Math.round(Math.log(Math.max(x, 1e-300)) / Math.log(1 + step));
  const parts = [q(Math.cbrt(k.volume), 0.01), ...k.scaleFree.map((x) => q(x, 0.02))];
  return shortCode(parts.join(","));
}

/** Absolute error bounds of each invariant of a key. */
export interface KeyErrors {
  volume: number;
  area: number;
  volumeMoments: Vec3;
  surfaceMoments: Vec3;
  scaleFree: number[];
}

/** Numerical error assumed for a stored key whose own figure is not known yet (range queries). */
const NUM_STORED = 1e-9;

/**
 * Error model. If every point of the surface lies within eps of the true surface:
 * - volume changes by at most eps * area;
 * - area changes by at most eps * integral of |k1| + |k2| (offsetting a surface by eps changes its area
 *   element by eps times the curvature sum; flat facets of a chordal mesh lose area only where it curves),
 *   plus eps * (fold + 2) per unit length of crease (a crease offset or moved sideways by eps);
 * - a volume moment n^T S n changes by at most eps * integral over the surface of (n . (x - c))^2, which is at
 *   most eps * trace of the surface moment about the centroid (the shift of the centroid is second order);
 * - a surface moment changes by at most dA * r^2 + 2 eps A r, with r the largest radius from the surface centroid.
 * Eigenvalues of a symmetric matrix move by no more than the norm of the perturbation (Weyl).
 */
export function keyErrors(k: ShapeKey, eps = k.accuracy, num = k.numeric): KeyErrors {
  const V = k.volume, A = k.area;
  const dV = eps * A + num * V;
  const dA = eps * k.curvature + num * A;
  const lmax = k.volumeMoments[2], mmax = k.surfaceMoments[2];
  const dl = eps * k.surfaceTrace + num * lmax;
  const ra = k.rmax + k.centroidOffset;
  const dm = dA * ra * ra + 2 * eps * A * ra + num * mmax;
  const relV = dV / V, relA = dA / A;
  const sf = k.scaleFree;
  const scaleFree = [
    sf[0] * (relA + (2 / 3) * relV),
    ...[0, 1, 2].map((i) => sf[1 + i] * (k.volumeMoments[i] > 0 ? dl / k.volumeMoments[i] : Infinity) + sf[1 + i] * (5 / 3) * relV),
    ...[0, 1, 2].map((i) => sf[4 + i] * (k.surfaceMoments[i] > 0 ? dm / k.surfaceMoments[i] : Infinity) + sf[4 + i] * 2 * relA),
  ];
  // A zero moment (a degenerate input) gets an infinite relative window; use the absolute form instead.
  for (let i = 1; i < 7; i++)
    if (!Number.isFinite(scaleFree[i])) scaleFree[i] = i < 4 ? dl / (V * Math.cbrt(V) ** 2) : dm / (A * A);
  return { volume: dV, area: dA, volumeMoments: [dl, dl, dl], surfaceMoments: [dm, dm, dm], scaleFree };
}

const within = (x: number, y: number, w: number) => Math.abs(x - y) <= w;

/** True when every shape invariant of a and b agrees within the sum of their error bounds. */
export function keysAgree(a: ShapeKey, b: ShapeKey): boolean {
  const ea = keyErrors(a), eb = keyErrors(b);
  if (!within(a.volume, b.volume, ea.volume + eb.volume)) return false;
  if (!within(a.area, b.area, ea.area + eb.area)) return false;
  for (let i = 0; i < 3; i++) {
    if (!within(a.volumeMoments[i], b.volumeMoments[i], ea.volumeMoments[i] + eb.volumeMoments[i])) return false;
    if (!within(a.surfaceMoments[i], b.surfaceMoments[i], ea.surfaceMoments[i] + eb.surfaceMoments[i])) return false;
  }
  return true;
}

/** One invariant on which two keys disagree beyond the sum of their error bounds. */
export interface KeyDifference {
  field: string;
  a: number;
  b: number;
  /** Sum of the two error bounds */
  window: number;
  unit: string;
}

/** The invariants on which a and b disagree (empty exactly when keysAgree). */
export function keyDifferences(a: ShapeKey, b: ShapeKey): KeyDifference[] {
  const ea = keyErrors(a), eb = keyErrors(b);
  const out: KeyDifference[] = [];
  const check = (field: string, x: number, y: number, w: number, unit: string) => {
    if (!within(x, y, w)) out.push({ field, a: x, b: y, window: w, unit });
  };
  check("volume", a.volume, b.volume, ea.volume + eb.volume, "mm³");
  check("area", a.area, b.area, ea.area + eb.area, "mm²");
  for (let i = 0; i < 3; i++) check(`volume moment ${i + 1}`, a.volumeMoments[i], b.volumeMoments[i], ea.volumeMoments[i] + eb.volumeMoments[i], "mm⁵");
  for (let i = 0; i < 3; i++) check(`surface moment ${i + 1}`, a.surfaceMoments[i], b.surfaceMoments[i], ea.surfaceMoments[i] + eb.surfaceMoments[i], "mm⁴");
  return out;
}

/** True when the scale-free invariants agree: the same shape at some scale. */
export function scaleFreeAgree(a: ShapeKey, b: ShapeKey): boolean {
  const ea = keyErrors(a), eb = keyErrors(b);
  for (let i = 0; i < 7; i++) if (!within(a.scaleFree[i], b.scaleFree[i], ea.scaleFree[i] + eb.scaleFree[i])) return false;
  return true;
}

export type Range = [number, number];
export interface KeyRanges {
  volume: Range;
  area: Range;
  volumeMoments: [Range, Range, Range];
  surfaceMoments: [Range, Range, Range];
  scaleFree: Range[];
}

/**
 * Allowance for a stored key's own area, curvature and moments differing from the query's when its error
 * bound is evaluated with the query's numbers: matching keys differ by their windows, a few per cent at most
 * at mesh accuracy, so 10% is a safe margin.
 */
const STORED_MARGIN = 1.1;

/**
 * Per-quantity ranges for a range query (for an index or SQL): every stored key with accuracy up to
 * `storedAccuracy` (and relative numerical error up to `storedNumeric`) that agrees with `key` (keysAgree) lies inside all of these ranges.
 */
export function keyRanges(key: ShapeKey, storedAccuracy: number, storedNumeric = NUM_STORED): KeyRanges {
  const own = keyErrors(key);
  const other = keyErrors(key, storedAccuracy, Math.max(storedNumeric, NUM_STORED));
  const r = (x: number, a: number, b: number): Range => [x - a - STORED_MARGIN * b, x + a + STORED_MARGIN * b];
  return {
    volume: r(key.volume, own.volume, other.volume),
    area: r(key.area, own.area, other.area),
    volumeMoments: [0, 1, 2].map((i) => r(key.volumeMoments[i], own.volumeMoments[i], other.volumeMoments[i])) as KeyRanges["volumeMoments"],
    surfaceMoments: [0, 1, 2].map((i) => r(key.surfaceMoments[i], own.surfaceMoments[i], other.surfaceMoments[i])) as KeyRanges["surfaceMoments"],
    scaleFree: key.scaleFree.map((x, i) => r(x, own.scaleFree[i], other.scaleFree[i])),
  };
}

export const inRange = (x: number, r: Range) => x >= r[0] && x <= r[1];
