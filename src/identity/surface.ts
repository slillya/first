// A closed triangle surface checked for use as identity evidence: welded,
// validated (finite, bounded, closed, consistently oriented, non-zero volume),
// with per-triangle face labels. Mass properties, curvature and an estimate of
// the chord error come from the triangles alone, so any input (a B-rep
// tessellation, an STL) gives the same quantities.
import { weld } from "../review/mesh/model";
import type { FaceKind, ReviewMesh, Vec3 } from "../review/types";
import { measuredChordError } from "./chord";
import { rng } from "./hash";
import type { Mat3 } from "./linalg";

export class IdentityInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdentityInputError";
  }
}

/** Largest coordinate accepted, in mm (1 km). Beyond this float32 files lose the 0.1 mm the confirmation needs. */
export const MAX_COORD = 1e6;
/** Edges folding less than this (radians, about 34 degrees) are treated as facets of one smooth surface, not as creases. */
export const SMOOTH_FOLD = 0.6;
/** A facet on a doubly curved surface sags in two directions at once (see estimateChordError). */
const DOUBLE_CURVATURE = 2;

export interface Surface {
  /** Welded vertex positions */
  P: Float64Array;
  T: Uint32Array;
  /** Face index per triangle, into faceIds */
  triFace: Int32Array;
  /** Source face id for each face index (kernel face hash, or 0 for an unlabelled mesh) */
  faceIds: number[];
  faceKinds: (FaceKind | null)[];
  triArea: Float64Array;
  /** Unit normal per triangle (outward) */
  N: Float64Array;
  area: number;
  bbox: { min: Vec3; max: Vec3 };
  diag: number;
  /** Largest distance of this surface from the true surface, mm */
  accuracy: number;
  /** Whether accuracy was given by the caller (true) or estimated from the facets (false) */
  accuracyStated: boolean;
  /** Degenerate triangles dropped on input */
  dropped: number;
}

export interface RawMesh {
  positions: ArrayLike<number>;
  indices?: ArrayLike<number>;
  faceGroups?: ReviewMesh["faceGroups"];
  faceKinds?: ReviewMesh["faceKinds"];
}

/** Build and validate a surface. Throws IdentityInputError with a plain reason on bad input. */
export function surfaceFromMesh(mesh: RawMesh, opts: { accuracy?: number } = {}): Surface {
  const pos = mesh.positions;
  if (!pos || pos.length === 0 || pos.length % 3 !== 0) throw new IdentityInputError("the mesh has no vertices, or a vertex array whose length is not a multiple of 3");
  const nv = pos.length / 3;
  let idx: ArrayLike<number>;
  if (mesh.indices) idx = mesh.indices;
  else {
    const a = new Uint32Array(nv);
    for (let i = 0; i < nv; i++) a[i] = i;
    idx = a;
  }
  if (idx.length === 0 || idx.length % 3 !== 0) throw new IdentityInputError("the mesh has no triangles, or an index array whose length is not a multiple of 3");
  let maxAbs = 0;
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) {
    const x = pos[i];
    if (!Number.isFinite(x)) throw new IdentityInputError("the mesh has a coordinate that is not a finite number (NaN or infinity)");
    const ax = Math.abs(x);
    if (ax > maxAbs) maxAbs = ax;
    const k = i % 3;
    if (x < min[k]) min[k] = x;
    if (x > max[k]) max[k] = x;
  }
  if (maxAbs > MAX_COORD) throw new IdentityInputError(`the mesh reaches ${maxAbs.toExponential(2)} mm from the origin; the limit is ${MAX_COORD.toExponential(0)} mm`);
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i];
    if (!Number.isInteger(v) || v < 0 || v >= nv) throw new IdentityInputError("the mesh has a triangle index outside its vertex list");
  }
  const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  if (!(diag > 0)) throw new IdentityInputError("the mesh has zero size");
  // Face labels per input triangle
  const nTriIn = idx.length / 3;
  const faceOfIn = new Int32Array(nTriIn).fill(-1);
  const faceIds: number[] = [];
  const faceKinds: (FaceKind | null)[] = [];
  for (const g of mesh.faceGroups ?? []) {
    const fi = faceIds.length;
    faceIds.push(g.faceId);
    faceKinds.push(mesh.faceKinds?.[g.faceId] ?? null);
    const t0 = Math.floor(g.start / 3), t1 = Math.min(nTriIn, Math.floor((g.start + g.count) / 3));
    for (let t = t0; t < t1; t++) faceOfIn[t] = fi;
  }
  let unlabelled = -1;
  for (let t = 0; t < nTriIn; t++)
    if (faceOfIn[t] < 0) {
      if (unlabelled < 0) {
        unlabelled = faceIds.length;
        faceIds.push(0);
        faceKinds.push(null);
      }
      faceOfIn[t] = unlabelled;
    }

  // Weld: first vertices with identical coordinates (a tessellation repeats each shared vertex exactly), and if
  // that leaves the mesh open, within the review mesh's weld distance, well above float32 rounding.
  const eps = Math.max(diag * 2e-6, maxAbs * 2 ** -21);
  let welded = weldExact(pos);
  let c = connect(welded.P, welded.remap, idx, faceOfIn, eps);
  if (c.open || c.flipped) {
    welded = weld(pos, eps);
    c = connect(welded.P, welded.remap, idx, faceOfIn, eps);
  }
  const P = welded.P;
  const { T, triFace, dropped, open, flipped } = c;
  const nT = T.length / 3;
  if (nT < 4) throw new IdentityInputError("the mesh has fewer than four usable triangles, so it encloses no volume");
  if (open) throw new IdentityInputError(`the mesh is not closed: ${open} edge(s) are not shared by exactly two triangles`);
  if (flipped) throw new IdentityInputError(`the mesh is not consistently oriented: ${flipped} edge(s) are used twice in the same direction`);

  // Signed volume decides orientation; an inside-out mesh is turned around.
  let vol = 0;
  const o: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  for (let t = 0; t < nT; t++) {
    const a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
    const ax = P[a] - o[0], ay = P[a + 1] - o[1], az = P[a + 2] - o[2];
    const bx = P[b] - o[0], by = P[b + 1] - o[1], bz = P[b + 2] - o[2];
    const cx = P[c] - o[0], cy = P[c + 1] - o[1], cz = P[c + 2] - o[2];
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  if (vol < 0)
    for (let t = 0; t < nT; t++) {
      const x = T[3 * t + 1];
      T[3 * t + 1] = T[3 * t + 2];
      T[3 * t + 2] = x;
    }

  const N = new Float64Array(nT * 3);
  const triArea = new Float64Array(nT);
  let area = 0;
  for (let t = 0; t < nT; t++) {
    const a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    triArea[t] = l / 2;
    area += l / 2;
    N[3 * t] = nx / l;
    N[3 * t + 1] = ny / l;
    N[3 * t + 2] = nz / l;
  }
  // A closed surface of negligible volume (a flat or folded sheet) is not a solid.
  if (Math.abs(vol) <= 1e-6 * area * diag) throw new IdentityInputError("the mesh encloses no volume (it is flat or folded onto itself)");

  const surface: Surface = {
    P, T, triFace, faceIds, faceKinds, triArea, N, area, bbox: { min, max }, diag,
    accuracy: 0, accuracyStated: opts.accuracy != null, dropped,
  };
  // Float32 storage rounds each coordinate by up to 2^-24 of its magnitude.
  const rounding = maxAbs * 2 ** -23;
  // A mesh without face labels (an STL) is split into faces along its creases.
  if (!mesh.faceGroups?.length) segmentByCreases(surface);
  if (opts.accuracy != null) {
    if (!(opts.accuracy >= 0) || !Number.isFinite(opts.accuracy)) throw new IdentityInputError("the stated accuracy must be a finite number of mm, zero or more");
    surface.accuracy = opts.accuracy + rounding;
  } else {
    // Measured on faces a plane, cylinder or sphere fits through the vertices (chord.ts), estimated elsewhere.
    const fitTol = 4 * rounding + 1e-9 * diag;
    surface.accuracy = measuredChordError(surface, [], fitTol, (f) => estimateChordError(surface, f)) + rounding;
  }
  return surface;
}

function weldExact(pos: ArrayLike<number>): { P: Float64Array; remap: Uint32Array } {
  const n = pos.length / 3;
  const remap = new Uint32Array(n);
  const seen = new Map<string, number>();
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const key = `${pos[3 * i]},${pos[3 * i + 1]},${pos[3 * i + 2]}`;
    let j = seen.get(key);
    if (j == null) {
      j = out.length / 3;
      seen.set(key, j);
      out.push(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
    }
    remap[i] = j;
  }
  return { P: new Float64Array(out), remap };
}

/** Triangles on welded vertices, degenerate ones dropped, and the count of open and wrongly oriented edges. */
function connect(P: Float64Array, remap: Uint32Array, idx: ArrayLike<number>, faceOfIn: Int32Array, eps: number) {
  const nTriIn = idx.length / 3;
  const keep: number[] = [];
  let dropped = 0;
  const areaFloor = eps * eps;
  for (let t = 0; t < nTriIn; t++) {
    const a = remap[idx[3 * t]], b = remap[idx[3 * t + 1]], c = remap[idx[3 * t + 2]];
    if (a === b || b === c || a === c) {
      dropped++;
      continue;
    }
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    const l = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    if (l / 2 <= areaFloor) {
      dropped++;
      continue;
    }
    keep.push(t);
  }
  const nT = keep.length;
  const T = new Uint32Array(nT * 3);
  const triFace = new Int32Array(nT);
  keep.forEach((t, k) => {
    T[3 * k] = remap[idx[3 * t]];
    T[3 * k + 1] = remap[idx[3 * t + 1]];
    T[3 * k + 2] = remap[idx[3 * t + 2]];
    triFace[k] = faceOfIn[t];
  });
  // Closed and consistently oriented: every edge used by exactly two triangles, once in each direction.
  const nW = P.length / 3;
  const uses = new Map<number, number>();
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const a = T[3 * t + e], b = T[3 * t + ((e + 1) % 3)];
      const key = a < b ? a * nW + b : b * nW + a;
      // two uses in opposite directions sum to 2 + 0 * 4096; the same direction twice gives 2 + 2 * 4096
      uses.set(key, (uses.get(key) ?? 0) + 1 + (a < b ? 4096 : -4096));
    }
  let open = 0, flipped = 0;
  for (const v of uses.values()) {
    const count = ((v % 4096) + 4096) % 4096;
    if (count !== 2) open++;
    else if (v !== 2) flipped++;
  }
  return { T, triFace, dropped, open, flipped };
}

export interface FoldEdge {
  a: number;
  b: number;
  t1: number;
  t2: number;
  length: number;
  /** Angle between the two facet normals, radians */
  fold: number;
}

const foldCache = new WeakMap<Surface, FoldEdge[]>();

/** Interior edges with the two triangles on each side and the fold angle between them. */
export function foldEdges(s: Surface): FoldEdge[] {
  const hit = foldCache.get(s);
  if (hit) return hit;
  const nW = s.P.length / 3;
  const first = new Map<number, number>();
  const out: FoldEdge[] = [];
  const nT = s.T.length / 3;
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const a = s.T[3 * t + e], b = s.T[3 * t + ((e + 1) % 3)];
      const key = a < b ? a * nW + b : b * nW + a;
      const other = first.get(key);
      if (other == null) first.set(key, t);
      else {
        const c = s.N[3 * t] * s.N[3 * other] + s.N[3 * t + 1] * s.N[3 * other + 1] + s.N[3 * t + 2] * s.N[3 * other + 2];
        const length = Math.hypot(s.P[3 * a] - s.P[3 * b], s.P[3 * a + 1] - s.P[3 * b + 1], s.P[3 * a + 2] - s.P[3 * b + 2]);
        out.push({ a, b, t1: other, t2: t, length, fold: Math.acos(Math.max(-1, Math.min(1, c))) });
      }
    }
  foldCache.set(s, out);
  return out;
}

/**
 * Largest chord error of the facets, estimated from the folds between neighbouring facets of a smooth surface.
 * Across an edge the normal turns by theta over the distance between the two facet centroids, which sit a third
 * of each facet's height from the edge: curvature k = theta / ((h1 + h2) / 3). A facet of height h across that
 * direction lies up to k h^2 / 8 from the arc (the sagitta). The smaller of the two heights is used: where a flat
 * facet meets a curved one (a fillet tangent to a plane) the turn belongs to the curved, narrower facet, and
 * using the wide flat facet's height would report its whole width as curved. On a doubly curved surface a facet
 * deviates in both directions at once, so the figure is doubled (the sum of two sagittas is at most twice the
 * larger). Checked against the true deviation of the kernel's tessellations: it can still be up to about a fifth
 * low on spheres meshed with long thin facets, which is why planes, cylinders and spheres are measured by fitting
 * instead (chord.ts) and this estimate serves only the other faces; state the accuracy when it is known.
 * `onlyFace` restricts the estimate to edges inside one face.
 */
export function estimateChordError(s: Surface, onlyFace = -1): number {
  let worst = 0;
  for (const e of foldEdges(s)) {
    if (e.fold >= SMOOTH_FOLD || e.fold <= 1e-9) continue;
    if (onlyFace >= 0 && (s.triFace[e.t1] !== onlyFace || s.triFace[e.t2] !== onlyFace)) continue;
    const h1 = (2 * s.triArea[e.t1]) / e.length, h2 = (2 * s.triArea[e.t2]) / e.length;
    const k = e.fold / ((h1 + h2) / 3);
    const sag = (k * Math.min(h1, h2) ** 2) / 8;
    if (sag > worst) worst = sag;
  }
  return worst * DOUBLE_CURVATURE;
}

/** Float32 storage rounds each coordinate by up to 2^-24 of its magnitude; twice that bounds a difference. */
export function roundingError(s: Surface): number {
  const m = Math.max(...s.bbox.min.map(Math.abs), ...s.bbox.max.map(Math.abs));
  return m * 2 ** -23;
}

/**
 * Sensitivity of the area to a surface error eps (dA <= eps * this), in mm.
 * Smooth edges: integral of |k1| + |k2|, from the folds (length times fold).
 * Creases: offsetting the surface by eps changes the area by at most eps * fold * length there (Steiner), and
 * moving the crease sideways by eps (rounding of its vertices) changes each of the two faces by eps * length,
 * so a crease counts length * (fold + 2). Without the crease term a cube's float32 mesh fails its own area window.
 */
export function curvatureIntegral(s: Surface): number {
  let sum = 0;
  for (const e of foldEdges(s)) sum += e.fold < SMOOTH_FOLD ? e.length * e.fold : e.length * (e.fold + 2);
  return sum;
}

/**
 * Split an unlabelled mesh (an STL) into faces along its creases: triangles joined across edges that fold less
 * than SMOOTH_FOLD belong to one face. Gives the alignment and the change report a face structure to work with.
 */
export function segmentByCreases(s: Surface): void {
  const nT = s.T.length / 3;
  const parent = new Int32Array(nT);
  for (let i = 0; i < nT; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (const e of foldEdges(s))
    if (e.fold < SMOOTH_FOLD) {
      const r1 = find(e.t1), r2 = find(e.t2);
      if (r1 !== r2) parent[Math.max(r1, r2)] = Math.min(r1, r2);
    }
  const index = new Map<number, number>();
  for (let t = 0; t < nT; t++) {
    const r = find(t);
    let f = index.get(r);
    if (f == null) index.set(r, (f = index.size));
    s.triFace[t] = f;
  }
  s.faceIds = [...index.keys()].map((_, i) => i);
  s.faceKinds = s.faceIds.map(() => null);
}

export interface MassProps {
  volume: number;
  centroid: Vec3;
  /** Central second moment of the volume, integral of (x - c)(x - c)^T dV, mm^5 */
  volumeSecond: Mat3;
  area: number;
  areaCentroid: Vec3;
  /** Second moment of the surface about its own centroid, mm^4 */
  surfaceSecond: Mat3;
}

/** Exact mass properties of the closed polyhedron (divergence theorem, tetrahedra from a reference point). */
export function polyhedronProps(s: Surface): MassProps {
  const { P, T } = s;
  const o: Vec3 = [(s.bbox.min[0] + s.bbox.max[0]) / 2, (s.bbox.min[1] + s.bbox.max[1]) / 2, (s.bbox.min[2] + s.bbox.max[2]) / 2];
  let V = 0, A = 0;
  const m1 = [0, 0, 0], a1 = [0, 0, 0];
  const m2 = new Array<number>(9).fill(0), a2 = new Array<number>(9).fill(0);
  const nT = T.length / 3;
  const v = [new Array<number>(3), new Array<number>(3), new Array<number>(3)];
  for (let t = 0; t < nT; t++) {
    for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) v[k][j] = P[3 * T[3 * t + k] + j] - o[j];
    const [a, b, c] = v;
    const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    const dv = det / 6;
    const ar = s.triArea[t];
    V += dv;
    A += ar;
    const sx = [a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]];
    for (let j = 0; j < 3; j++) {
      m1[j] += (dv * sx[j]) / 4;
      a1[j] += (ar * sx[j]) / 3;
    }
    for (let i = 0; i < 3; i++)
      for (let j = i; j < 3; j++) {
        const q = a[i] * a[j] + b[i] * b[j] + c[i] * c[j] + sx[i] * sx[j];
        m2[3 * i + j] += (dv / 20) * q;
        a2[3 * i + j] += (ar / 12) * q;
      }
  }
  for (let i = 0; i < 3; i++) for (let j = 0; j < i; j++) {
    m2[3 * i + j] = m2[3 * j + i];
    a2[3 * i + j] = a2[3 * j + i];
  }
  const cv: Vec3 = [m1[0] / V, m1[1] / V, m1[2] / V];
  const ca: Vec3 = [a1[0] / A, a1[1] / A, a1[2] / A];
  const volumeSecond = m2.map((x, k) => x - V * cv[Math.floor(k / 3)] * cv[k % 3]);
  const surfaceSecond = a2.map((x, k) => x - A * ca[Math.floor(k / 3)] * ca[k % 3]);
  return {
    volume: V,
    centroid: [cv[0] + o[0], cv[1] + o[1], cv[2] + o[2]],
    volumeSecond,
    area: A,
    areaCentroid: [ca[0] + o[0], ca[1] + o[1], ca[2] + o[2]],
    surfaceSecond,
  };
}

/** Largest distance from a point to the vertices. */
export function maxRadius(s: Surface, c: Vec3): number {
  let r = 0;
  for (let i = 0; i < s.P.length; i += 3) {
    const d = Math.hypot(s.P[i] - c[0], s.P[i + 1] - c[1], s.P[i + 2] - c[2]);
    if (d > r) r = d;
  }
  return r;
}

export interface SurfaceSamples {
  /** xyz per sample */
  p: Float64Array;
  /** outward unit normal per sample */
  n: Float64Array;
  tri: Int32Array;
  count: number;
}

/** Area-uniform random points on the surface, from a fixed seed. */
export function sampleSurface(s: Surface, count: number, seed: number): SurfaceSamples {
  const nT = s.T.length / 3;
  const cum = new Float64Array(nT);
  let acc = 0;
  for (let t = 0; t < nT; t++) cum[t] = acc += s.triArea[t];
  const rand = rng(seed);
  const p = new Float64Array(count * 3), n = new Float64Array(count * 3), tri = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const r = rand() * acc;
    let lo = 0, hi = nT - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const t = lo;
    let u = rand(), v = rand();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const a = 3 * s.T[3 * t], b = 3 * s.T[3 * t + 1], c = 3 * s.T[3 * t + 2];
    for (let k = 0; k < 3; k++) {
      p[3 * i + k] = s.P[a + k] + u * (s.P[b + k] - s.P[a + k]) + v * (s.P[c + k] - s.P[a + k]);
      n[3 * i + k] = s.N[3 * t + k];
    }
    tri[i] = t;
  }
  return { p, n, tri, count };
}

/** Area-weighted vertex normals (for vertex samples). */
export function vertexNormals(s: Surface): Float64Array {
  const vn = new Float64Array(s.P.length);
  const nT = s.T.length / 3;
  for (let t = 0; t < nT; t++)
    for (let k = 0; k < 3; k++) {
      const v = s.T[3 * t + k];
      for (let j = 0; j < 3; j++) vn[3 * v + j] += s.N[3 * t + j] * s.triArea[t];
    }
  for (let i = 0; i < vn.length; i += 3) {
    const l = Math.hypot(vn[i], vn[i + 1], vn[i + 2]) || 1;
    vn[i] /= l;
    vn[i + 1] /= l;
    vn[i + 2] /= l;
  }
  return vn;
}

/** `perFace` area-uniform random points on every face, from a fixed seed, in round-robin order over the faces. */
export function sampleFaces(s: Surface, perFace: number, seed: number): SurfaceSamples {
  const nF = s.faceIds.length, nT = s.T.length / 3;
  const tris: number[][] = Array.from({ length: nF }, () => []);
  for (let t = 0; t < nT; t++) tris[s.triFace[t]].push(t);
  const rand = rng(seed);
  const live = tris.filter((l) => l.length > 0);
  const cums = live.map((list) => {
    const cum = new Float64Array(list.length);
    let acc = 0;
    list.forEach((t, k) => (cum[k] = acc += s.triArea[t]));
    return cum;
  });
  const count = live.length * perFace;
  const p = new Float64Array(count * 3), n = new Float64Array(count * 3), tri = new Int32Array(count);
  let i = 0;
  for (let j = 0; j < perFace; j++)
    live.forEach((list, f) => {
      const cum = cums[f];
      const r = rand() * cum[cum.length - 1];
      let lo = 0, hi = list.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] < r) lo = mid + 1;
        else hi = mid;
      }
      const t = list[lo];
      let u = rand(), v = rand();
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      const a = 3 * s.T[3 * t], b = 3 * s.T[3 * t + 1], c = 3 * s.T[3 * t + 2];
      for (let k = 0; k < 3; k++) {
        p[3 * i + k] = s.P[a + k] + u * (s.P[b + k] - s.P[a + k]) + v * (s.P[c + k] - s.P[a + k]);
        n[3 * i + k] = s.N[3 * t + k];
      }
      tri[i] = t;
      i++;
    });
  return { p, n, tri, count };
}

/**
 * Frame of the face-balanced distribution: every face weighs the same, whatever its area (exact moments of each
 * face from its triangles, then averaged over faces). A small feature that breaks a symmetry of the volume (a hole
 * in a sphere, an extra hole in a flange) dominates it, so its axes are defined where the volume's are not.
 */
export function faceBalancedMoments(s: Surface): { c: Vec3; S: Mat3 } {
  const nF = s.faceIds.length, nT = s.T.length / 3;
  const A = new Float64Array(nF), m1 = new Float64Array(3 * nF), m2 = new Float64Array(9 * nF);
  const o: Vec3 = [(s.bbox.min[0] + s.bbox.max[0]) / 2, (s.bbox.min[1] + s.bbox.max[1]) / 2, (s.bbox.min[2] + s.bbox.max[2]) / 2];
  for (let t = 0; t < nT; t++) {
    const f = s.triFace[t], ar = s.triArea[t];
    const v = [0, 1, 2].map((k) => [0, 1, 2].map((j) => s.P[3 * s.T[3 * t + k] + j] - o[j]));
    const sx = [0, 1, 2].map((j) => v[0][j] + v[1][j] + v[2][j]);
    A[f] += ar;
    for (let j = 0; j < 3; j++) m1[3 * f + j] += (ar * sx[j]) / 3;
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) m2[9 * f + 3 * i + j] += (ar / 12) * (v[0][i] * v[0][j] + v[1][i] * v[1][j] + v[2][i] * v[2][j] + sx[i] * sx[j]);
  }
  let n = 0;
  const c: Vec3 = [0, 0, 0];
  const S: Mat3 = new Array(9).fill(0);
  for (let f = 0; f < nF; f++) {
    if (!(A[f] > 0)) continue;
    n++;
    for (let j = 0; j < 3; j++) c[j] += m1[3 * f + j] / A[f];
    for (let k = 0; k < 9; k++) S[k] += m2[9 * f + k] / A[f];
  }
  for (let j = 0; j < 3; j++) c[j] /= n;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[3 * i + j] = S[3 * i + j] / n - c[i] * c[j];
  return { c: [c[0] + o[0], c[1] + o[1], c[2] + o[2]], S };
}
