// Direction-dependent analyses: draft and undercuts against a mould pull
// direction, overhangs against a print build direction.
import type { DraftAnalysis, OverhangAnalysis, UndercutAnalysis, Vec3 } from "../types";
import type { Budget } from "../budget";
import type { BVH } from "./bvh";
import type { SurfaceFit } from "./fit";
import { type MeshModel, triCentroid, triNormal, vertex } from "./model";
import type { Topology } from "./topology";
import { add, cross, dot, madd, norm, perp, rng, round, roundVec, scale } from "./vec";

/** Engineering judgement, not from a standard: what the analyses list. The rules apply the process limits. */
export const DIRECTION_THRESHOLDS = {
  /** Faces with less draft than this are listed (above every process minimum in processes.json) */
  draftListBelowDeg: 5,
  /** Undercut rays per face: proportional to area out of this total, at least min, at most max */
  undercutSamples: 2000,
  undercutMinPerFace: 8,
  undercutMaxPerFace: 64,
  /** A face is listed as undercut when at least this fraction of its samples is released by neither mould half */
  undercutFraction: 0.05,
  /** Downward faces steeper than this from vertical are listed (below every process limit in processes.json) */
  overhangListAboveDeg: 30,
};

export interface DirectionInput {
  m: MeshModel;
  bvh: BVH;
  fits: SurfaceFit[];
  topo: Topology;
  tol: number;
  /** Time budget, checked as the work goes */
  budget?: Budget;
}

const deg = (rad: number) => (rad * 180) / Math.PI;

export function unitDirection(d: Vec3, what: string): Vec3 {
  const n = norm(d);
  if (!d.every(Number.isFinite) || (n[0] === 0 && n[1] === 0 && n[2] === 0)) throw new Error(`${what} must be a non-zero vector`);
  return n;
}

function faceCentroid(m: MeshModel, tris: number[]): { center: Vec3; area: number } {
  let c: Vec3 = [0, 0, 0], a = 0;
  for (const t of tris) {
    c = madd(c, triCentroid(m, t), m.triArea[t]);
    a += m.triArea[t];
  }
  return { center: a > 0 ? scale(c, 1 / a) : c, area: a };
}

/** Face indices on enclosed void shells (closed, inward): they can be neither moulded nor released. */
function voidFaces(inp: DirectionInput): Set<number> {
  const out = new Set<number>();
  inp.topo.shells.forEach((tris, si) => {
    if (inp.topo.shellVolume[si] < 0 && inp.topo.shellClosed[si]) for (const t of tris) out.add(inp.m.triFace[t]);
  });
  return out;
}

// ---------------------------------------------------------------------------
// Draft

export function draftAnalysis(inp: DirectionInput, pull: Vec3): DraftAnalysis {
  const { m, fits } = inp;
  const limit = DIRECTION_THRESHOLDS.draftListBelowDeg;
  const skip = voidFaces(inp);
  const faces: DraftAnalysis["faces"] = [];
  m.faces.forEach((f, i) => {
    inp.budget?.tick(1 + f.tris.length);
    if (!f.tris.length || f.area <= inp.tol * inp.tol || skip.has(i)) return;
    const fit = fits[i];
    let draft: number | null = null;
    if (fit.kind === "plane") draft = deg(Math.asin(Math.min(1, Math.abs(dot(fit.normal, pull)))));
    else if (fit.kind === "cylinder") draft = Math.abs(dot(fit.axis, pull)) > 0.9995 ? 0 : null;
    else {
      // A cone coaxial with the pull has one angle on every facet.
      const as = f.tris.map((t) => deg(Math.asin(Math.min(1, Math.abs(dot(triNormal(m, t), pull))))));
      // A loop, not Math.max(...as): spreading a face of 100,000+ triangles overflows the call stack.
      let hi = -Infinity, lo = Infinity;
      for (const a of as) {
        hi = Math.max(hi, a);
        lo = Math.min(lo, a);
      }
      if (hi - lo <= 0.5) draft = as.reduce((a, x) => a + x, 0) / as.length;
    }
    if (draft == null || draft >= limit) return;
    const { center, area } = faceCentroid(m, f.tris);
    faces.push({ faceId: f.faceId, draftDeg: round(draft, 3), area: round(area, 4), center: roundVec(center) });
  });
  return { pull: roundVec(pull, 6), listBelowDeg: limit, faces };
}

// ---------------------------------------------------------------------------
// Undercuts

export function undercutAnalysis(inp: DirectionInput, pull: Vec3): UndercutAnalysis {
  const { m, bvh, tol } = inp;
  const T = DIRECTION_THRESHOLDS;
  const skip = voidFaces(inp);
  const rand = rng(777);
  const total = m.faces.reduce((a, f) => a + (skip.has(f.index) ? 0 : f.area), 0) || 1;
  const back = scale(pull, -1);
  const faces: UndercutAnalysis["faces"] = [];
  let totalArea = 0;
  const releasedBy = (p: Vec3, n: Vec3, dir: Vec3, tri: number) => {
    if (dot(n, dir) < -1e-3) return false; // faces against the moving half
    const o = madd(p, n, tol * 2);
    return !bvh.raycast(o, dir, tol, Infinity, (x) => x === tri);
  };
  for (const f of m.faces) {
    if (!f.tris.length || f.area <= 0 || skip.has(f.index)) continue;
    const k = Math.min(T.undercutMaxPerFace, Math.max(T.undercutMinPerFace, Math.round((T.undercutSamples * f.area) / total)));
    const cum: number[] = [];
    let acc = 0;
    for (const t of f.tris) cum.push((acc += m.triArea[t]));
    let stuck = 0;
    const stuckTris: number[] = [];
    inp.budget?.tick(k + f.tris.length);
    for (let s = 0; s < k; s++) {
      const r = rand() * acc;
      let lo = 0, hi = cum.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] < r) lo = mid + 1;
        else hi = mid;
      }
      const t = f.tris[lo];
      let u = rand(), v = rand();
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      const a = vertex(m, m.T[3 * t]), b = vertex(m, m.T[3 * t + 1]), c = vertex(m, m.T[3 * t + 2]);
      const p: Vec3 = [a[0] + (b[0] - a[0]) * u + (c[0] - a[0]) * v, a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v, a[2] + (b[2] - a[2]) * u + (c[2] - a[2]) * v];
      const n = triNormal(m, t);
      if (!releasedBy(p, n, pull, t) && !releasedBy(p, n, back, t)) {
        stuck++;
        stuckTris.push(t);
      }
    }
    if (stuck / k < T.undercutFraction) continue;
    const area = (f.area * stuck) / k;
    totalArea += area;
    const { center } = faceCentroid(m, stuckTris);
    faces.push({ faceId: f.faceId, area: round(area, 4), center: roundVec(center) });
  }
  return { pull: roundVec(pull, 6), faces, totalArea: round(totalArea, 4) };
}

// ---------------------------------------------------------------------------
// Overhangs

/** Narrowest width of a point set in a plane, by trying directions a degree apart. */
function narrowest(points: Vec3[], n: Vec3): number {
  const u = perp(n), v = cross(n, u);
  let best = Infinity;
  for (let k = 0; k < 180; k++) {
    const a = (k * Math.PI) / 180;
    const d = add(scale(u, Math.cos(a)), scale(v, Math.sin(a)));
    let lo = Infinity, hi = -Infinity;
    for (const p of points) {
      const x = dot(p, d);
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    best = Math.min(best, hi - lo);
  }
  return best;
}

export function overhangAnalysis(inp: DirectionInput, build: Vec3): OverhangAnalysis {
  const { m, fits, tol } = inp;
  const limit = DIRECTION_THRESHOLDS.overhangListAboveDeg;
  let plate = Infinity;
  for (let v = 0; v < m.P.length / 3; v++) plate = Math.min(plate, dot(vertex(m, v), build));
  const onPlate = (t: number) => [0, 1, 2].every((k) => dot(vertex(m, m.T[3 * t + k]), build) <= plate + tol);
  const faces: OverhangAnalysis["faces"] = [];
  m.faces.forEach((f, i) => {
    inp.budget?.tick(1 + f.tris.length);
    if (f.area <= tol * tol) return;
    const tris: number[] = [];
    let worst = 0;
    for (const t of f.tris) {
      const down = -dot(triNormal(m, t), build);
      if (down <= 0) continue;
      const a = deg(Math.asin(Math.min(1, down)));
      if (a <= limit || onPlate(t)) continue;
      tris.push(t);
      worst = Math.max(worst, a);
    }
    if (!tris.length) return;
    const { center, area } = faceCentroid(m, tris);
    const fit = fits[i];
    let span: number | null = null;
    if (fit.kind === "plane" && -dot(fit.normal, build) > Math.cos((1 * Math.PI) / 180)) {
      const pts = [...new Set(tris.flatMap((t) => [m.T[3 * t], m.T[3 * t + 1], m.T[3 * t + 2]]))].map((v) => vertex(m, v));
      span = round(narrowest(pts, fit.normal), 4);
    }
    faces.push({ faceId: f.faceId, angleDeg: round(worst, 2), area: round(area, 4), center: roundVec(center), span });
  });
  return { build: roundVec(build, 6), listAboveDeg: limit, faces };
}
