// Confirmation: is body b the same part as body a? The two are aligned
// (align.ts) and the largest distance between their surfaces is measured in
// both directions. Keys only narrow the search; the verdict comes from geometry.
//
// Why a fine tessellation and not exact kernel distance queries: the review
// mesh's chord error (0.1% of the diagonal) is as large as the changes to be
// found, so the confirmation surface of an exact solid is a separate, finer
// tessellation (solid.ts, confirmChord: 1e-4 of the diagonal, at most 0.02 mm
// below 1 m), whose deviation from the true surface is measured, not assumed
// (chord.ts). Every vertex lies on the exact surface, so a distance measured
// between two such surfaces is within the sum of their deviations of the true
// one; that sum is the tolerance. An exact point query through the kernel
// (BRepExtrema_DistShapeShape) took 0.1 to 0.5 ms per point on the test parts,
// the mesh query 2 to 9 microseconds; a comparison measures several thousand
// points, so the mesh is 50 to 200 times faster for an error that is stated.
// Cost of the fine surface on the test parts: key 25 to 50 ms (median), 400 ms
// for a sphere; 400 to 4,000 triangles, 30,000 to 60,000 for a sphere, which
// holds 1.8 MB of arrays, 7 MB with the search caches (distance grid, BVH).
import type { FaceKind, Vec3 } from "../review/types";
import { candidateRotations, fieldScore, pickDistinct, refineExact, refineOnField, type Frame, type PointSet, type Pose } from "./align";
import { closestOf, gridOf, type Body } from "./body";
import type { ClosestPoint } from "./closest";
import { rng } from "./hash";
import { keyErrors, keysAgree, scaleFreeAgree } from "./key";
import { apply3, eigSym3, expRot, mul3, scale3, transpose3, type Mat3 } from "./linalg";
import { faceBalancedMoments, sampleFaces, sampleSurface } from "./surface";

export type Verdict = "identical" | "opposite-hand" | "scaled" | "changed" | "different" | "not-determined";

export interface FaceChange {
  /** Which body the face belongs to */
  side: "a" | "b";
  /** Face index in that body's confirmation surface, and its source id */
  face: number;
  faceId: number;
  kind: FaceKind | null;
  area: number;
  /** Largest distance of the face from the other body, mm */
  maxDistance: number;
  /** Share of the face within tolerance of the other body */
  share: number;
  /** The face of the other body it lies nearest to, mostly */
  counterpart: { face: number; faceId: number; kind: FaceKind | null } | null;
}

export interface FaceChanges {
  /** Faces of b with no counterpart in a */
  added: FaceChange[];
  /** Faces of a with no counterpart in b */
  removed: FaceChange[];
  /** Faces present in both, displaced or resized (same surface type) */
  moved: FaceChange[];
  /** Faces that mostly coincide but whose outline changed */
  modified: FaceChange[];
}

export interface Comparison {
  verdict: Verdict;
  /** Plain-language reason with the numbers */
  reason: string;
  /** Distances up to this count as coincident (sum of the accuracies of the two surfaces), mm in a's units */
  tolerance: number;
  /** Largest distance between the surfaces at the chosen alignment, in both directions, mm in a's units */
  maxDistance: number;
  /** Largest distance of a point of a from b, and of b from a */
  maxAtoB: number;
  maxBtoA: number;
  /** Area share of each surface within tolerance of the other */
  coincident: { a: number; b: number };
  /** Size of b over size of a */
  scale: number;
  /** For a scale of 25.4, 1/25.4, 1000, 0.001, 10 or 0.1: the probable unit error */
  unitError: string | null;
  /** The alignment that fits is a mirror image */
  mirrored: boolean;
  /** Maps b onto a: x_a = rotation * (x_b - centroid_b) / scale + translation */
  transform: { rotation: Mat3; translation: Vec3; scale: number; centroidB: Vec3 } | null;
  /** Point of the largest difference in a's and in b's coordinates */
  where: { a: Vec3; b: Vec3; on: "a" | "b" } | null;
  faces: FaceChanges | null;
  timeMs: number;
}

/** "Most of the surface coincides": more than half the area of each body lies within tolerance of the other. */
export const CHANGED_SHARE = 0.5;
/** Points farther than this many tolerances are taken as the changed part and do not pull the final fit. */
const TRIM_FACTOR = 3;

const UNIT_RATIOS: { ratio: number; label: string }[] = [
  { ratio: 25.4, label: "x25.4: millimetre values read as inches" },
  { ratio: 1 / 25.4, label: "x1/25.4: inch values read as millimetres" },
  { ratio: 1000, label: "x1000: millimetre values read as metres" },
  { ratio: 0.001, label: "x0.001: metre values read as millimetres" },
  { ratio: 10, label: "x10: millimetre values read as centimetres" },
  { ratio: 0.1, label: "x0.1: centimetre values read as millimetres" },
];

// ---------------------------------------------------------------- samples

interface AlignSamples {
  /** raw coordinates, 3 per point; the first `coarse` are used for scoring */
  p: Float64Array;
  n: number;
}

interface MeasureSamples {
  p: Float64Array;
  /** triangle each sample lies on */
  tri: Int32Array;
  /** area weight (0 for vertex samples, which only serve the maximum) */
  w: Float64Array;
  n: number;
  /** index of the first area sample (vertices come first) */
  firstArea: number;
}

const alignCache = new WeakMap<Body, AlignSamples>();
const measureCache = new WeakMap<Body, MeasureSamples>();

const ALIGN_AREA = 160, ALIGN_FACES = 224, ALIGN_VERTS = 128, AREA_SAMPLES = 2000, MAX_VERTS = 40000;
/** Samples for the first scoring of long candidate lists */
const PRESCORE_POINTS = 48;

/**
 * Points of a body that drive its alignment: area-uniform points, the same number of points on every face (so a
 * small hole that breaks a symmetry weighs as much as the large faces that do not), and vertices (dense at
 * edges and curved features). Interleaved so that any prefix mixes all three.
 */
function alignSamples(b: Body): AlignSamples {
  let s = alignCache.get(b);
  if (s) return s;
  const S = b.surface;
  const area = sampleSurface(S, ALIGN_AREA, 0x51a7);
  const nFaces = S.faceIds.length;
  const faces = sampleFaces(S, Math.max(1, Math.floor(ALIGN_FACES / nFaces)), 0x2f4c);
  const nv = S.P.length / 3;
  const rand = rng(0x7e47);
  const verts = Array.from({ length: Math.min(ALIGN_VERTS, nv) }, () => Math.floor(rand() * nv));
  const lists: Float64Array[] = [area.p, faces.p, Float64Array.from(verts.flatMap((v) => [S.P[3 * v], S.P[3 * v + 1], S.P[3 * v + 2]]))];
  const total = lists.reduce((n, l) => n + l.length / 3, 0);
  const p = new Float64Array(3 * total);
  let k = 0;
  for (let i = 0; k < total; i++)
    for (const l of lists)
      if (i < l.length / 3) {
        p.set(l.subarray(3 * i, 3 * i + 3), 3 * k);
        k++;
      }
  s = { p, n: total };
  alignCache.set(b, s);
  return s;
}

function measureSamples(b: Body): MeasureSamples {
  let s = measureCache.get(b);
  if (s) return s;
  const S = b.surface;
  const nv = S.P.length / 3;
  const vTri = new Int32Array(nv).fill(-1);
  for (let t = 0; t < S.T.length / 3; t++) for (let k = 0; k < 3; k++) if (vTri[S.T[3 * t + k]] < 0) vTri[S.T[3 * t + k]] = t;
  const stride = Math.max(1, Math.ceil(nv / MAX_VERTS));
  const verts: number[] = [];
  for (let v = 0; v < nv; v += stride) verts.push(v);
  const area = sampleSurface(S, AREA_SAMPLES, 0x3a5e);
  const n = verts.length + area.count;
  const p = new Float64Array(3 * n), tri = new Int32Array(n), w = new Float64Array(n);
  verts.forEach((v, i) => {
    p.set(S.P.subarray(3 * v, 3 * v + 3), 3 * i);
    tri[i] = vTri[v];
  });
  const off = verts.length;
  for (let i = 0; i < area.count; i++) {
    p.set(area.p.subarray(3 * i, 3 * i + 3), 3 * (off + i));
    tri[off + i] = area.tri[i];
    w[off + i] = S.area / area.count;
  }
  s = { p, tri, w, n, firstArea: off };
  measureCache.set(b, s);
  return s;
}

// ---------------------------------------------------------------- alignment search

/** A pose maps b's centred, scaled coordinates (x_b - c_b) / s into a's coordinates. */
interface Placed extends Pose {
  s: number;
  cb: Vec3;
  mirrored: boolean;
}

function toSource(b: Body, s: number, cb: Vec3, count: number): PointSet {
  const src = alignSamples(b);
  const n = Math.min(count, src.n);
  const p = new Float64Array(3 * n);
  for (let i = 0; i < 3 * n; i++) p[i] = (src.p[i] - cb[i % 3]) / s;
  return { p, n };
}

const balancedCache = new WeakMap<Body, Frame>();

function balancedFrame(b: Body): Frame {
  let f = balancedCache.get(b);
  if (!f) {
    const m = faceBalancedMoments(b.surface);
    const e = eigSym3(m.S);
    f = { c: m.c, E: e.vectors, lam: e.values };
    balancedCache.set(b, f);
  }
  return f;
}

function search(a: Body, b: Body, s: number, handed: 1 | -1, tol: number): Placed {
  const fa: Frame = { c: a.key.centroid, E: a.key.axes, lam: a.key.volumeMoments };
  const fb: Frame = { c: b.key.centroid, E: b.key.axes, lam: b.key.volumeMoments };
  const byVolume = candidateRotations(fa, fb, handed);
  let { list, mode } = byVolume;
  if (mode !== "axes") {
    // The volume's axes are not defined: add candidates from the face-balanced frames, whose axes a small
    // symmetry-breaking feature defines.
    const byFaces = candidateRotations(balancedFrame(a), balancedFrame(b), handed);
    list = [...list, ...byFaces.list];
    if (byFaces.mode === "axes") mode = "sweep";
  }
  const grid = gridOf(a);
  const cap = 4 * grid.h;
  const coarse = toSource(b, s, fb.c, mode === "sphere" ? 192 : 256);
  const fine = toSource(b, s, fb.c, 512);
  // Keep at least as many distinct starts as a near-symmetry has equivalent poses, so the one a small feature
  // singles out is among them: 4 sign choices of defined axes; 2N for an N-fold pattern about a free axis
  // (N up to 12, both directions of the axis); 2 x 24 for cube-like bodies (the proper rotations of a cube).
  const keep = mode === "axes" ? 4 : mode === "sweep" ? 24 : 48;
  // Long candidate lists (sweeps, rotation samples) are scored first on a short prefix of the samples (which
  // mixes area, face and vertex samples); the best eighth, at least 16 per start to keep, is scored in full.
  if (list.length > 16 * keep) {
    const pre: PointSet = { p: coarse.p.subarray(0, 3 * Math.min(PRESCORE_POINTS, coarse.n)), n: Math.min(PRESCORE_POINTS, coarse.n) };
    const s0 = list.map((R) => fieldScore(grid, pre, R, fa.c, cap));
    const cut = [...s0].sort((x, y) => x - y)[Math.max(16 * keep, Math.ceil(list.length / 8)) - 1];
    list = list.filter((_, i) => s0[i] <= cut);
  }
  const scores = list.map((R) => fieldScore(grid, coarse, R, fa.c, cap));
  const picks = pickDistinct(list, scores, keep, (10 * Math.PI) / 180);
  const refined = picks.map((R) => {
    const pose = refineOnField(grid, coarse, { R, t: fa.c }, 8, cap);
    return { pose, score: fieldScore(grid, coarse, pose.R, pose.t, cap) };
  });
  refined.sort((x, y) => x.score - y.score);
  const cp = closestOf(a);
  // The field cannot tell apart poses whose surfaces differ by less than its cell (about 1/64 of the diagonal):
  // a nearly square plate turned a quarter turn scores as well as the right pose. With undefined axes several
  // starts therefore go on to the exact fit, which separates them.
  const exact = refined.slice(0, mode === "axes" ? 2 : 8).map((r) => refineExact(cp, a.surface.N, fine, r.pose, 2 * grid.h, TRIM_FACTOR * tol, 18));
  exact.sort((x, y) => y.inliers - x.inliers || x.rms - y.rms);
  const best = exact[0];
  return { R: best.R, t: best.t, s, cb: fb.c, mirrored: handed < 0 };
}

/** Placements that miss by less than this many tolerances are polished towards the minimax fit. */
const POLISH_RANGE = 2;
/** Worst samples per side the polish works on, and its budget of evaluations */
const POLISH_ACTIVE = 64, POLISH_EVALS = 3000, POLISH_RANDOM = 48;

/**
 * Polish a placement towards the smallest largest distance (the RMS fit is not the minimax fit: the uneven facets
 * of a coarse mesh pull it sideways by a few micrometres, which matters when a copy sits right at its
 * tolerance). Pattern search with expanding steps over translations, rotations about b's centroid and rotations
 * about points a largest radius away (the largest distance is not smooth in the pose, so moves along single
 * parameters stall at its ridges), on the largest distance of the currently worst samples of both sides; the
 * worst samples are taken again from the quick (or, with `full`, the full) measurement each time the step is
 * halved.
 */
function polish(a: Body, b: Body, x0: Placed, tol: number, full = false): { x: Placed; max: number } {
  const rmax = a.key.rmax;
  const moves: { w: Vec3; d: Vec3 }[] = [];
  const e = (i: number, v: number): Vec3 => [i === 0 ? v : 0, i === 1 ? v : 0, i === 2 ? v : 0];
  for (let k = 0; k < 3; k++) {
    moves.push({ w: [0, 0, 0], d: e(k, 1) }, { w: e(k, 1 / rmax), d: [0, 0, 0] });
    for (let j = 0; j < 3; j++)
      if (j !== k)
        for (const side of [1, -1]) {
          // rotation w about the point t + o: R' = exp(w) R, t' = t - w x o
          const w = e(k, 1 / rmax), o = e(j, side * rmax);
          moves.push({ w, d: [-(w[1] * o[2] - w[2] * o[1]), -(w[2] * o[0] - w[0] * o[2]), -(w[0] * o[1] - w[1] * o[0])] });
        }
  }
  const apply = (x: Placed, mv: { w: Vec3; d: Vec3 }, v: number): Placed => ({
    ...x,
    R: mul3(expRot([mv.w[0] * v, mv.w[1] * v, mv.w[2] * v]), x.R),
    t: [x.t[0] + mv.d[0] * v, x.t[1] + mv.d[1] * v, x.t[2] + mv.d[2] * v],
  });
  // Worst samples of each side under placement x
  // (with `full`, from the full measurement, whose refined maximum is added to its side)
  const worst = (x: Placed) => {
    const m = measure(a, b, x, tol, !full);
    const pick = (side: Side, body: Body) => {
      const ms = measureSamples(body);
      const idx = Array.from({ length: ms.n }, (_, i) => i).filter((i) => side.d[i] >= 0).sort((i, j) => side.d[j] - side.d[i] || i - j).slice(0, POLISH_ACTIVE);
      return idx.map((i): Vec3 => [ms.p[3 * i], ms.p[3 * i + 1], ms.p[3 * i + 2]]);
    };
    const pa = pick(m.a, a), pb = pick(m.b, b);
    if (m.where) (m.where.on === "a" ? pa : pb).push(m.where.on === "a" ? m.where.a : m.where.b);
    return { max: m.max, pa, pb };
  };
  const cpA = closestOf(a), cpB = closestOf(b);
  const activeMax = (x: Placed, pa: Vec3[], pb: Vec3[]) => {
    const fa = distFn(x, "a", cpB), fb = distFn(x, "b", cpA);
    let m = 0;
    for (const p of pa) m = Math.max(m, fa(p));
    for (const p of pb) m = Math.max(m, fb(p));
    return m;
  };
  const rand = rng(0x9011);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  let x = x0;
  let w = worst(x);
  let bestQuick = w.max, bestX = x;
  let cur = activeMax(x, w.pa, w.pb);
  let step = tol / 2, evals = 0;
  while (step >= tol / 1000 && evals < POLISH_EVALS) {
    let improved = false;
    for (const mv of moves) {
      for (const sgn of [1, -1]) {
        let v = sgn * step;
        let y = apply(x, mv, v);
        let m = activeMax(y, w.pa, w.pb);
        evals++;
        if (m >= cur) continue;
        // expand along a successful move
        while (evals < POLISH_EVALS) {
          const y2 = apply(x, mv, 2 * v);
          const m2 = activeMax(y2, w.pa, w.pb);
          evals++;
          if (m2 >= m) break;
          [y, m, v] = [y2, m2, 2 * v];
        }
        x = y;
        cur = m;
        improved = true;
        break;
      }
      if (improved) break;
    }
    if (!improved) {
      // Stalled on the fixed moves: random directions mixing all six parameters (a corner of the largest
      // distance can need several at once), then a smaller step.
      for (let k = 0; k < POLISH_RANDOM && !improved; k++) {
        const g = Array.from({ length: 6 }, () => gauss());
        const l = Math.hypot(...g);
        const mv = { w: [g[0] / l / rmax, g[1] / l / rmax, g[2] / l / rmax] as Vec3, d: [g[3] / l, g[4] / l, g[5] / l] as Vec3 };
        for (const sgn of [1, -1]) {
          const y = apply(x, mv, sgn * step);
          const m = activeMax(y, w.pa, w.pb);
          evals++;
          if (m < cur) {
            [x, cur, improved] = [y, m, true];
            break;
          }
        }
      }
      if (improved) continue;
      step /= 2;
      w = worst(x);
      if (w.max < bestQuick) [bestQuick, bestX] = [w.max, x];
      cur = activeMax(x, w.pa, w.pb);
    }
  }
  const final = measure(a, b, x, tol, !full).max;
  if (final < bestQuick) [bestQuick, bestX] = [final, x];
  return { x: bestX, max: bestQuick };
}

// ---------------------------------------------------------------- measurement

interface Side {
  d: Float64Array;
  /** face of the other body nearest to each sample */
  other: Int32Array;
  max: number;
  maxAt: number;
  share: number;
}

interface Measured {
  a: Side;
  b: Side;
  max: number;
  /** refined location of the maximum */
  where: { a: Vec3; b: Vec3; on: "a" | "b" } | null;
}

const toA = (x: Placed, p: Vec3): Vec3 => {
  const q = apply3(x.R, [(p[0] - x.cb[0]) / x.s, (p[1] - x.cb[1]) / x.s, (p[2] - x.cb[2]) / x.s]);
  return [q[0] + x.t[0], q[1] + x.t[1], q[2] + x.t[2]];
};
const toB = (x: Placed, q: Vec3): Vec3 => {
  const p = apply3(transpose3(x.R), [q[0] - x.t[0], q[1] - x.t[1], q[2] - x.t[2]]);
  return [p[0] * x.s + x.cb[0], p[1] * x.s + x.cb[1], p[2] * x.s + x.cb[2]];
};

/** Distance in a's units from a point given in `from`'s coordinates to the other body. */
function distFn(x: Placed, from: "a" | "b", cpOther: ClosestPoint): (p: Vec3) => number {
  return from === "b"
    ? (p) => Math.sqrt(cpOther.query(...toA(x, p)))
    : (q) => Math.sqrt(cpOther.query(...toB(x, q))) / x.s;
}

function measureSide(x: Placed, from: Body, to: Body, fromName: "a" | "b", tol: number, quick: boolean): Side {
  const ms = measureSamples(from);
  const cp = closestOf(to);
  const n = ms.n;
  const d = new Float64Array(n).fill(-1), other = new Int32Array(n).fill(-1);
  const f = distFn(x, fromName, cp);
  // Quick: a quarter of the area samples and about 400 vertices.
  const vStep = quick ? Math.max(1, Math.ceil(ms.firstArea / 400)) : 1;
  const aStep = quick ? 4 : 1;
  const idx: number[] = [];
  for (let i = 0; i < ms.firstArea; i += vStep) idx.push(i);
  for (let i = ms.firstArea; i < n; i += aStep) idx.push(i);
  let max = 0, maxAt = -1, inW = 0, allW = 0;
  for (const i of idx) {
    const dist = f([ms.p[3 * i], ms.p[3 * i + 1], ms.p[3 * i + 2]]);
    d[i] = dist;
    other[i] = cp.tri >= 0 ? to.surface.triFace[cp.tri] : -1;
    if (dist > max) {
      max = dist;
      maxAt = i;
    }
    if (ms.w[i] > 0) {
      allW += ms.w[i];
      if (dist <= tol) inW += ms.w[i];
    }
  }
  return { d, other, max, maxAt, share: allW > 0 ? inW / allW : 0 };
}

/** Pattern search for the largest distance on the triangle of a sample (the distance to a surface is 1-Lipschitz). */
function climb(body: Body, tri: number, start: Vec3, f: (p: Vec3) => number): { p: Vec3; d: number } {
  const S = body.surface;
  const A = 3 * S.T[3 * tri], B = 3 * S.T[3 * tri + 1], C = 3 * S.T[3 * tri + 2];
  const pt = (u: number, v: number): Vec3 => {
    const w = 1 - u - v;
    return [w * S.P[A] + u * S.P[B] + v * S.P[C], w * S.P[A + 1] + u * S.P[B + 1] + v * S.P[C + 1], w * S.P[A + 2] + u * S.P[B + 2] + v * S.P[C + 2]];
  };
  // barycentric coordinates of the start point (least squares on the triangle plane)
  const e1: Vec3 = [S.P[B] - S.P[A], S.P[B + 1] - S.P[A + 1], S.P[B + 2] - S.P[A + 2]];
  const e2: Vec3 = [S.P[C] - S.P[A], S.P[C + 1] - S.P[A + 1], S.P[C + 2] - S.P[A + 2]];
  const r: Vec3 = [start[0] - S.P[A], start[1] - S.P[A + 1], start[2] - S.P[A + 2]];
  const d11 = e1[0] * e1[0] + e1[1] * e1[1] + e1[2] * e1[2], d12 = e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2], d22 = e2[0] * e2[0] + e2[1] * e2[1] + e2[2] * e2[2];
  const r1 = r[0] * e1[0] + r[1] * e1[1] + r[2] * e1[2], r2 = r[0] * e2[0] + r[1] * e2[1] + r[2] * e2[2];
  const den = d11 * d22 - d12 * d12;
  let u = den > 0 ? (d22 * r1 - d12 * r2) / den : 1 / 3, v = den > 0 ? (d11 * r2 - d12 * r1) / den : 1 / 3;
  u = Math.min(1, Math.max(0, u));
  v = Math.min(1 - u, Math.max(0, v));
  let best = f(pt(u, v));
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
  for (let h = 0.25; h > 1e-4; ) {
    let moved = false;
    for (const [du, dv] of dirs) {
      const nu = u + du * h, nv = v + dv * h;
      if (nu < 0 || nv < 0 || nu + nv > 1) continue;
      const val = f(pt(nu, nv));
      if (val > best) {
        best = val;
        u = nu;
        v = nv;
        moved = true;
        break;
      }
    }
    if (!moved) h /= 2;
  }
  return { p: pt(u, v), d: best };
}

function measure(a: Body, b: Body, x: Placed, tol: number, quick: boolean): Measured {
  const sa = measureSide(x, a, b, "a", tol, quick);
  const sb = measureSide(x, b, a, "b", tol, quick);
  const at: { a: Vec3 | null; b: Vec3 | null } = { a: null, b: null };
  for (const [side, body, name] of [
    [sa, a, "a"],
    [sb, b, "b"],
  ] as const) {
    const ms = measureSamples(body);
    if (side.maxAt >= 0) at[name] = [ms.p[3 * side.maxAt], ms.p[3 * side.maxAt + 1], ms.p[3 * side.maxAt + 2]];
  }
  if (!quick) {
    // The samples can miss the exact maximum: climb from the worst samples of each side.
    for (const [side, body, other, name] of [
      [sa, a, b, "a"],
      [sb, b, a, "b"],
    ] as const) {
      const ms = measureSamples(body);
      const f = distFn(x, name, closestOf(other));
      const order = Array.from({ length: ms.n }, (_, i) => i).filter((i) => side.d[i] > 0).sort((i, j) => side.d[j] - side.d[i] || i - j);
      const seen = new Set<number>();
      for (const i of order) {
        if (seen.size >= 8) break;
        const tri = ms.tri[i];
        if (tri < 0 || seen.has(tri)) continue;
        seen.add(tri);
        const c = climb(body, tri, [ms.p[3 * i], ms.p[3 * i + 1], ms.p[3 * i + 2]], f);
        if (c.d > side.max) {
          side.max = c.d;
          at[name] = c.p;
        }
      }
    }
  }
  const on: "a" | "b" = sa.max >= sb.max ? "a" : "b";
  const p = at[on];
  const where: Measured["where"] = p ? (on === "a" ? { a: p, b: toB(x, p), on } : { a: toA(x, p), b: p, on }) : null;
  return { a: sa, b: sb, max: Math.max(sa.max, sb.max), where };
}

// ---------------------------------------------------------------- faces

interface FaceStat {
  w: number;
  inW: number;
  n: number;
  inN: number;
  max: number;
  votes: Map<number, number>;
}

function faceStats(body: Body, side: Side, tol: number): FaceStat[] {
  const ms = measureSamples(body);
  const stats: FaceStat[] = body.surface.faceIds.map(() => ({ w: 0, inW: 0, n: 0, inN: 0, max: 0, votes: new Map() }));
  for (let i = 0; i < ms.n; i++) {
    if (side.d[i] < 0 || ms.tri[i] < 0) continue;
    const f = body.surface.triFace[ms.tri[i]];
    const st = stats[f];
    st.n++;
    if (side.d[i] <= tol) st.inN++;
    st.w += ms.w[i];
    if (side.d[i] <= tol) st.inW += ms.w[i];
    if (side.d[i] > st.max) st.max = side.d[i];
    if (side.other[i] >= 0) st.votes.set(side.other[i], (st.votes.get(side.other[i]) ?? 0) + 1);
  }
  return stats;
}

function faceAreas(body: Body): number[] {
  const areas = body.surface.faceIds.map(() => 0);
  for (let t = 0; t < body.surface.T.length / 3; t++) areas[body.surface.triFace[t]] += body.surface.triArea[t];
  return areas;
}

function faceChanges(a: Body, b: Body, m: Measured, tol: number): FaceChanges {
  const out: FaceChanges = { added: [], removed: [], moved: [], modified: [] };
  const sides = [
    { name: "a" as const, body: a, other: b, side: m.a },
    { name: "b" as const, body: b, other: a, side: m.b },
  ];
  for (const { name, body, other, side } of sides) {
    const stats = faceStats(body, side, tol);
    const areas = faceAreas(body);
    stats.forEach((st, f) => {
      if (st.n === 0 || st.max <= tol) return;
      const share = st.w > 0 ? st.inW / st.w : st.inN / st.n;
      let cf = -1, cv = -1;
      for (const [g, v] of [...st.votes.entries()].sort((x, y) => x[0] - y[0])) if (v > cv) {
        cf = g;
        cv = v;
      }
      const kind = body.faces[f]?.kind ?? null;
      const ck = cf >= 0 ? other.faces[cf]?.kind ?? null : null;
      const change: FaceChange = {
        side: name, face: f, faceId: body.surface.faceIds[f], kind, area: areas[f], maxDistance: st.max, share,
        counterpart: cf >= 0 ? { face: cf, faceId: other.surface.faceIds[cf], kind: ck } : null,
      };
      if (share >= CHANGED_SHARE) out.modified.push(change);
      else if (kind && ck && kind === ck) out.moved.push(change);
      else (name === "a" ? out.removed : out.added).push(change);
    });
  }
  return out;
}

// ---------------------------------------------------------------- verdict

function unitLabel(s: number, tolRel: number): string | null {
  for (const u of UNIT_RATIOS) if (Math.abs(s / u.ratio - 1) <= tolRel) return u.label;
  return null;
}

const fmt = (x: number) => (x === 0 ? "0" : Math.abs(x) >= 0.01 ? x.toFixed(3) : x.toExponential(2));

function result(partial: Partial<Comparison> & Pick<Comparison, "verdict" | "reason">, t0: number): Comparison {
  return {
    tolerance: NaN, maxDistance: NaN, maxAtoB: NaN, maxBtoA: NaN, coincident: { a: 0, b: 0 }, scale: NaN, unitError: null,
    mirrored: false, transform: null, where: null, faces: null, ...partial, timeMs: performance.now() - t0,
  };
}

export interface CompareOptions {
  /** Also report the face changes for a changed verdict (default true) */
  faces?: boolean;
}

/**
 * Compare body b with reference body a. Never throws on bad geometry: a failure gives "not-determined" with the reason.
 */
export function compare(a: Body, b: Body, opts: CompareOptions = {}): Comparison {
  const t0 = performance.now();
  try {
    return compareInner(a, b, opts, t0);
  } catch (e) {
    return result({ verdict: "not-determined", reason: `the comparison failed: ${e instanceof Error ? e.message : String(e)}` }, t0);
  }
}

function compareInner(a: Body, b: Body, opts: CompareOptions, t0: number): Comparison {
  const ka = a.key, kb = b.key;
  for (const [k, name] of [[ka, "a"], [kb, "b"]] as const)
    if (!(k.volume > 0) || !(k.area > 0) || !Number.isFinite(k.rmax) || ![...k.volumeMoments, ...k.centroid].every(Number.isFinite))
      return result({ verdict: "not-determined", reason: `body ${name} has no valid volume or moments` }, t0);
  const ea = a.surface.accuracy, eb = b.surface.accuracy;
  const s0 = Math.cbrt(kb.volume / ka.volume);
  // Uncertainty of the scale from the volume error bounds of both keys.
  const ws = (keyErrors(ka).volume / ka.volume + keyErrors(kb).volume / kb.volume) / 3;

  const tol1 = ea + eb;
  const finish = (x: Placed, m: Measured, verdict: Comparison["verdict"], reason: string, tol: number, extra: Partial<Comparison> = {}): Comparison =>
    result({
      verdict, reason, tolerance: tol, maxDistance: m.max, maxAtoB: m.a.max, maxBtoA: m.b.max,
      coincident: { a: m.a.share, b: m.b.share }, scale: x.s, mirrored: x.mirrored,
      transform: { rotation: x.R, translation: x.t, scale: x.s, centroidB: x.cb }, where: m.where, ...extra,
    }, t0);

  // Fit test: quick measurement first, the full one only if the quick one fits. A placement that misses by less
  // than POLISH_RANGE times the tolerance is polished towards the smallest largest distance and measured again
  // (the RMS fit is not the minimax fit; the polish never replaces a placement it does not improve).
  const tryFit = (x0: Placed, tol: number): { fits: boolean; quick: Measured; full: Measured | null; x: Placed } => {
    let x = x0;
    let quick = measure(a, b, x, tol, true);
    if (quick.max > tol && quick.max <= POLISH_RANGE * tol) {
      const p = polish(a, b, x, tol);
      if (p.max < quick.max) [x, quick] = [p.x, measure(a, b, p.x, tol, true)];
    }
    if (quick.max > tol) return { fits: false, quick, full: null, x };
    let full = measure(a, b, x, tol, false);
    if (full.max > tol && full.max <= POLISH_RANGE * tol) {
      // The full measurement found a larger distance than the quick one: polish, then measure in full again.
      const p = polish(a, b, x, tol, true);
      const fp = measure(a, b, p.x, tol, false);
      if (fp.max < full.max) [x, full] = [p.x, fp];
    }
    return { fits: full.max <= tol, quick, full, x };
  };

  const prop = search(a, b, 1, 1, tol1);
  const fp = tryFit(prop, tol1);
  if (fp.fits) {
    return finish(fp.x, fp.full!, "identical", `identical within ${fmt(fp.full!.max)} mm (tolerance ${fmt(tol1)} mm)`, tol1, { scale: 1 });
  }
  const mir = search(a, b, 1, -1, tol1);
  const fm = tryFit(mir, tol1);
  if (fm.fits) {
    const direct = fp.full?.max ?? fp.quick.max;
    // A direct alignment that misses by less than POLISH_RANGE tolerances means a nearly mirror-symmetric body
    // at the edge of its tolerance: the hand is not decided by a margin that small.
    if (direct <= POLISH_RANGE * tol1)
      return finish(fm.x, fm.full!, "not-determined",
        `the mirrored alignment fits within ${fmt(fm.full!.max)} mm and the direct one misses by ${fmt(direct)} mm, within ${POLISH_RANGE} tolerances (${fmt(tol1)} mm): the body is nearly mirror-symmetric at the edge of its tolerance and its hand is not decided`, tol1, { scale: 1 });
    return finish(fm.x, fm.full!, "opposite-hand", `mirror image: only the mirrored alignment fits, within ${fmt(fm.full!.max)} mm; the best direct alignment leaves ${fmt(direct)} mm`, tol1, { scale: 1 });
  }

  const scaleTolRel = Math.max(ws, tol1 / ka.rmax);
  if (Math.abs(s0 - 1) > scaleTolRel && scaleFreeAgree(ka, kb)) {
    const tolS = ea + eb / s0;
    const relS = Math.max(ws, tolS / ka.rmax);
    for (const handed of [1, -1] as const) {
      const xs = search(a, b, s0, handed, tolS);
      const fs = tryFit(xs, tolS);
      if (fs.fits) {
        const unit = unitLabel(s0, relS);
        return finish(fs.x, fs.full!, "scaled",
          `the same shape at scale ${s0.toPrecision(6)}${handed < 0 ? ", mirrored" : ""}, within ${fmt(fs.full!.max)} mm${unit ? `; probable unit error (${unit})` : ""}`,
          tolS, { unitError: unit });
      }
    }
  }

  const shareOf = (m: Measured) => Math.min(m.a.share, m.b.share);
  const [bx, bq] = shareOf(fp.quick) >= shareOf(fm.quick) ? [fp.x, fp.quick] : [fm.x, fm.quick];
  if (shareOf(bq) >= CHANGED_SHARE) {
    const full = measure(a, b, bx, tol1, false);
    if (shareOf(full) >= CHANGED_SHARE) {
      const faces = opts.faces === false ? null : faceChanges(a, b, full, tol1);
      const at = full.where ? ` at (${full.where.a.map((v) => v.toFixed(2)).join(", ")}) in a` : "";
      return finish(bx, full, "changed",
        `changed: ${Math.round(100 * Math.min(full.a.share, full.b.share))}% of the surface coincides within ${fmt(tol1)} mm; the largest difference is ${fmt(full.max)} mm${at}${bx.mirrored ? " (mirrored alignment)" : ""}`,
        tol1, { faces });
    }
  }
  if (keysAgree(ka, kb))
    return finish(bx, bq, "not-determined",
      `the shape keys agree but no alignment could be established (best: ${Math.round(100 * shareOf(bq))}% coincides)`, tol1);
  return finish(bx, bq, "different", `different: at the best alignment ${Math.round(100 * shareOf(bq))}% of the surface coincides`, tol1);
}

/** Map a point of b into a's coordinates with a comparison's transform. */
export function mapBtoA(c: Comparison, p: Vec3): Vec3 | null {
  if (!c.transform) return null;
  const { rotation, translation, scale, centroidB } = c.transform;
  const q = apply3(rotation, scale3([p[0] - centroidB[0], p[1] - centroidB[1], p[2] - centroidB[2]], 1 / scale) as Vec3);
  return [q[0] + translation[0], q[1] + translation[1], q[2] + translation[2]];
}
