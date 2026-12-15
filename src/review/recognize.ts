// Mesh -> PartFeatures: holes, shafts, cantilever snap arms and thin walls,
// measured from the triangles. Deterministic; runs in the browser worker, in
// Node for the pipeline, on kernel meshes (STEP) and on segmented STL.
import type { CantileverFeature, Feature, HoleFeature, PartFeatures, ReviewMesh, ShaftFeature, ThinWallFeature, Vec3 } from "./types";
import { BVH } from "./mesh/bvh";
import { type CylinderFit, fitFace, type PlaneFit, type SurfaceFit } from "./mesh/fit";
import { buildModel, type MeshModel, triNormal, vertex } from "./mesh/model";
import { frameOf, slice, straightEdges, to3, type Edge2 } from "./mesh/slice";
import { bossesAndPairs, type FeatureInput, insideCorners, ribs, voids } from "./mesh/features";
import { topology } from "./mesh/topology";
import { type DirectionInput, draftAnalysis, overhangAnalysis, undercutAnalysis, unitDirection } from "./mesh/direction";
import { add, canonicalDir, dot, madd, median, norm, rng, round, roundVec, scale, sub } from "./mesh/vec";

export interface RecognizeOptions {
  /** Ray samples for thickness, spread over the surface by area. Default 4000. */
  samples?: number;
  /**
   * Mould pull direction for the draft and undercut analyses. Omitted: +Z. null: skip both.
   * The direction is a line: the two mould halves move along +pull and -pull.
   */
  pullDirection?: Vec3 | null;
  /** Print build direction (up, away from the plate) for the overhang analysis. Omitted: +Z. null: skip it. */
  buildDirection?: Vec3 | null;
}

/**
 * Thresholds. Engineering judgement, not from a standard; listed here so they can be reviewed.
 */
export const THRESHOLDS = {
  /** A cylinder group covering at least this fraction of a full turn is a hole or a shaft (fillets and slot ends are less). */
  fullCylinder: 0.9,
  /** Two planar faces are a wall pair when their normals are this close to opposite (cos ~ 11 degrees, admits tapered arms). */
  antiparallel: -0.98,
  /** A wall pair is reported as a thin wall when sqrt(area) / thickness is at least this. */
  thinWallAspect: 6,
  /** A wall pair is searched for cantilevers when sqrt(area) / thickness is at least this. */
  slabAspect: 2,
  /** Cantilever: minimum length / thickness, width / thickness and length / width. */
  minLengthOverT: 2,
  minWidthOverT: 0.8,
  minLengthOverWidth: 0.5,
  /** The free end of an arm may run on past its straight sides by up to this fraction of the width (rounded tips). */
  tipRunout: 0.6,
  /** Side faces whose outward ray meets material within this many widths make an in-wall (U-slot) tab. */
  inWallGap: 2,
  /** A thickness ray counts only when the exit surface faces within about 45 degrees of opposite (not a wedge apex). */
  opposed: -0.7,
  /** The hook is looked for beyond this fraction of the arm's length from the root. */
  hookFrom: 0.25,
};

interface Sample {
  face: number;
  p: Vec3;
  n: Vec3;
  dist: number | null;
  hitFace: number;
  hitTri: number;
}

interface Pair {
  a: number;
  b: number;
  t: number;
  /** Area of face a that sees face b across the wall */
  area: number;
  center: Vec3;
}

interface Ctx {
  m: MeshModel;
  bvh: BVH;
  fits: SurfaceFit[];
  tol: number;
}

const r4 = (v: number) => round(v, 4);

export function recognize(mesh: ReviewMesh, opts: RecognizeOptions = {}): PartFeatures {
  const m = buildModel(mesh);
  const bvh = new BVH(m);
  const fits = m.faces.map((f) => fitFace(m, f));
  const ctx: Ctx = { m, bvh, fits, tol: Math.max(1e-3, m.diag * 1e-4) };

  const samples = sampleThickness(ctx, opts.samples ?? 4000);
  const dists = samples.filter((s) => s.dist != null).map((s) => s as Sample & { dist: number });
  let min = { t: NaN, at: [0, 0, 0] as Vec3 };
  for (const s of dists) if (!(s.dist >= min.t)) min = { t: s.dist, at: madd(s.p, s.n, -s.dist / 2) };
  const pairs = wallPairs(ctx, samples);

  const features: Feature[] = [];
  const roundFeats = cylinders(ctx);
  features.push(...roundFeats);
  const cantilevers = findCantilevers(ctx, pairs);
  features.push(...cantilevers);
  features.push(...thinWalls(ctx, pairs, cantilevers));

  // Second tier: bosses, same-part pairs, ribs, inside corners, voids.
  const byFace = new Map<number, number[]>();
  for (const s of dists) {
    const l = byFace.get(s.face);
    if (l) l.push(s.dist);
    else byFace.set(s.face, [s.dist]);
  }
  const topo = topology(m);
  const fin: FeatureInput = {
    m, fits, tol: ctx.tol, topo,
    faceThickness: m.faces.map((f) => (byFace.has(f.index) ? median(byFace.get(f.index)!) : null)),
    pairs,
    holes: roundFeats.filter((f): f is HoleFeature => f.type === "hole"),
    shafts: roundFeats.filter((f): f is ShaftFeature => f.type === "shaft"),
    cantilevers,
  };
  features.push(...bossesAndPairs(fin), ...ribs(fin), ...insideCorners(fin), ...voids(fin));

  const out: PartFeatures = {
    bbox: { min: roundVec(m.bbox.min), max: roundVec(m.bbox.max) },
    thickness: { min: r4(dists.length ? min.t : 0), minAt: roundVec(min.at), median: r4(dists.length ? median(dists.map((s) => s.dist)) : 0) },
    features,
  };
  const din: DirectionInput = { m, bvh, fits, topo, tol: ctx.tol };
  const pull = opts.pullDirection === undefined ? ([0, 0, 1] as Vec3) : opts.pullDirection;
  if (pull) {
    const d = unitDirection(pull, "pullDirection");
    out.draft = draftAnalysis(din, d);
    out.undercuts = undercutAnalysis(din, d);
  }
  const build = opts.buildDirection === undefined ? ([0, 0, 1] as Vec3) : opts.buildDirection;
  if (build) out.overhangs = overhangAnalysis(din, unitDirection(build, "buildDirection"));
  return out;
}

// ---------------------------------------------------------------------------
// Thickness by inward rays

function sampleThickness(ctx: Ctx, budget: number): Sample[] {
  const { m, bvh } = ctx;
  const rand = rng(12345);
  const total = m.faces.reduce((a, f) => a + f.area, 0) || 1;
  const out: Sample[] = [];
  for (const f of m.faces) {
    if (!f.tris.length || f.area <= 0) continue;
    const k = Math.min(400, Math.max(3, Math.round((budget * f.area) / total)));
    const cum: number[] = [];
    let acc = 0;
    for (const t of f.tris) cum.push((acc += m.triArea[t]));
    for (let i = 0; i < k; i++) {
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
      const h = bvh.raycast(p, scale(n, -1), m.eps, Infinity, (tri) => tri === t);
      let dist: number | null = null, hitFace = -1, hitTri = -1;
      // Only an exit through a surface facing the other way is a wall thickness.
      if (h && dot(triNormal(m, h.tri), n) < THRESHOLDS.opposed) {
        dist = h.t;
        hitFace = m.triFace[h.tri];
        hitTri = h.tri;
      }
      out.push({ face: f.index, p, n, dist, hitFace, hitTri });
    }
  }
  return out;
}

/** Opposed planar faces and the distance between them, from the thickness rays. */
function wallPairs(ctx: Ctx, samples: Sample[]): Pair[] {
  const { m, fits } = ctx;
  const groups = new Map<string, Sample[]>();
  const counts = new Map<number, number>();
  for (const s of samples) {
    counts.set(s.face, (counts.get(s.face) ?? 0) + 1);
    if (s.dist == null) continue;
    const fa = fits[s.face], fb = fits[s.hitFace];
    if (fa.kind !== "plane" || fb.kind !== "plane") continue;
    if (dot(fa.normal, fb.normal) > THRESHOLDS.antiparallel) continue;
    const key = `${s.face}:${s.hitFace}`;
    const g = groups.get(key);
    if (g) g.push(s);
    else groups.set(key, [s]);
  }
  const pairs: Pair[] = [];
  for (const [key, g] of groups) {
    const [a, b] = key.split(":").map(Number);
    const frac = g.length / (counts.get(a) ?? 1);
    if (g.length < 3 || frac < 0.1) continue;
    const center: Vec3 = scale(g.reduce<Vec3>((acc, s) => add(acc, madd(s.p, s.n, -(s.dist ?? 0) / 2)), [0, 0, 0]), 1 / g.length);
    pairs.push({ a, b, t: median(g.map((s) => s.dist!)), area: m.faces[a].area * frac, center });
  }
  return pairs;
}

// ---------------------------------------------------------------------------
// Holes and shafts

function cylinders(ctx: Ctx): (HoleFeature | ShaftFeature)[] {
  const { m, fits, bvh, tol } = ctx;
  const cyl = fits.map((f, i) => ({ f, i })).filter((x): x is { f: CylinderFit; i: number } => x.f.kind === "cylinder");
  const used = new Set<number>();
  const out: (HoleFeature | ShaftFeature)[] = [];
  let nh = 0, ns = 0;
  for (const { f, i } of cyl) {
    if (used.has(i)) continue;
    const group = [{ f, i }];
    used.add(i);
    let smin = f.smin, smax = f.smax;
    // Grow the group with coaxial faces of the same radius and sense that touch along the axis.
    for (let changed = true; changed; ) {
      changed = false;
      for (const o of cyl) {
        if (used.has(o.i) || o.f.concave !== f.concave) continue;
        if (Math.abs(o.f.radius - f.radius) > Math.max(tol, f.radius * 0.01)) continue;
        if (Math.abs(dot(o.f.axis, f.axis)) < 0.9995) continue;
        const d = sub(o.f.origin, f.origin);
        const off = sub(d, scale(f.axis, dot(d, f.axis)));
        if (Math.hypot(...off) > Math.max(tol, f.radius * 0.01)) continue;
        const shift = dot(d, f.axis);
        const s0 = Math.sign(dot(o.f.axis, f.axis)) > 0 ? o.f.smin + shift : -o.f.smax + shift;
        const s1 = Math.sign(dot(o.f.axis, f.axis)) > 0 ? o.f.smax + shift : -o.f.smin + shift;
        if (s0 > smax + tol || s1 < smin - tol) continue;
        group.push(o);
        used.add(o.i);
        smin = Math.min(smin, s0);
        smax = Math.max(smax, s1);
        changed = true;
      }
    }
    const coverage = Math.min(1, group.reduce((a, g) => a + g.f.coverage, 0));
    if (coverage < THRESHOLDS.fullCylinder) continue;
    const radius = group.reduce((a, g) => a + g.f.radius * m.faces[g.i].area, 0) / group.reduce((a, g) => a + m.faces[g.i].area, 0);
    const axis = norm(f.axis);
    const center = madd(f.origin, axis, (smin + smax) / 2);
    const len = smax - smin;
    const faceIds = group.map((g) => m.faces[g.i].faceId);
    if (f.concave) {
      // An end is closed when a ray along the axis from the middle meets material soon after the cylinder ends
      // (a flat or drill-point bottom).
      const closedAt = (dir: Vec3) => {
        const h = bvh.raycast(center, dir, tol);
        return !!h && h.t <= len / 2 + 0.6 * 2 * radius;
      };
      const plusClosed = closedAt(axis), minusClosed = closedAt(scale(axis, -1));
      const through = !plusClosed && !minusClosed;
      // Blind holes: axis points from the bottom out of the opening.
      const holeAxis = through ? canonicalDir(axis) : plusClosed ? scale(axis, -1) : axis;
      out.push({ type: "hole", id: `hole-${++nh}`, diameter: r4(2 * radius), depth: r4(len), through, axis: roundVec(holeAxis), center: roundVec(center), faceIds });
    } else {
      out.push({ type: "shaft", id: `shaft-${++ns}`, diameter: r4(2 * radius), length: r4(len), axis: roundVec(canonicalDir(axis)), center: roundVec(center), faceIds });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Thin walls

function thinWalls(ctx: Ctx, pairs: Pair[], cantilevers: CantileverFeature[]): ThinWallFeature[] {
  const { m, fits } = ctx;
  const inCantilever = new Set(cantilevers.flatMap((c) => c.faceIds));
  const seen = new Set<string>();
  const out: ThinWallFeature[] = [];
  const sorted = pairs.slice().sort((p, q) => q.area - p.area);
  for (const p of sorted) {
    const key = p.a < p.b ? `${p.a}:${p.b}` : `${p.b}:${p.a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const back = pairs.find((q) => q.a === p.b && q.b === p.a);
    const area = back ? Math.min(p.area, back.area) : p.area;
    const t = back ? (p.t + back.t) / 2 : p.t;
    if (Math.sqrt(area) / t < THRESHOLDS.thinWallAspect) continue;
    const ids = [m.faces[p.a].faceId, m.faces[p.b].faceId];
    if (ids.every((id) => inCantilever.has(id))) continue;
    const big = m.faces[p.a].area >= m.faces[p.b].area ? p.a : p.b;
    out.push({
      type: "thin-wall",
      id: `wall-${out.length + 1}`,
      thickness: r4(t),
      area: r4(area),
      center: roundVec(p.center),
      normal: roundVec((fits[big] as PlaneFit).normal),
      faceIds: ids,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cantilevers

interface Strip {
  frame: ReturnType<typeof frameOf>;
  /** In-plane: width direction (outward normal of side 1), axis from root to tip */
  w2: [number, number];
  axis2: [number, number];
  cMid: number;
  b: number;
  sRoot: number;
  sTip: number;
}

function findCantilevers(ctx: Ctx, pairs: Pair[]): CantileverFeature[] {
  const { m, fits, tol } = ctx;
  const planes = new Set<string>();
  const found: CantileverFeature[] = [];
  for (const p of pairs.slice().sort((x, y) => x.t - y.t)) {
    if (Math.sqrt(p.area) / p.t < THRESHOLDS.slabAspect) continue;
    const fa = fits[p.a] as PlaneFit, fb = fits[p.b] as PlaneFit;
    const n = norm(sub(fa.normal, fb.normal));
    const origin = p.center;
    const key = `${roundVec(canonicalDir(n), 3).join(",")}:${Math.round(Math.abs(dot(n, origin)) / (tol * 10))}`;
    if (planes.has(key)) continue;
    planes.add(key);
    const frame = frameOf(origin, n);
    const edges = straightEdges(slice(m, frame), tol).filter((e) => e.s1 - e.s0 >= Math.max(p.t * 0.5, tol * 10));
    for (const strip of strips(ctx, frame, edges, p.t)) {
      const c = measureCantilever(ctx, strip, p, fa, fb);
      if (!c) continue;
      if (found.some((o) => Math.hypot(...sub(o.rootCenter, c.rootCenter)) < 0.5 * c.width && dot(o.axis, c.axis) > 0.9)) continue;
      found.push({ ...c, id: `cantilever-${found.length + 1}` });
    }
  }
  return found;
}

function strips(ctx: Ctx, frame: Strip["frame"], edges: Edge2[], t: number): Strip[] {
  const { bvh, tol } = ctx;
  const out: Strip[] = [];
  const inside = (s: number, w: number, w2: [number, number], ax: [number, number]) =>
    bvh.inside(to3(frame, w2[0] * w + ax[0] * s, w2[1] * w + ax[1] * s));
  for (let i = 0; i < edges.length; i++)
    for (let j = 0; j < edges.length; j++) {
      const e1 = edges[i], e2 = edges[j];
      if (i === j || e1.m[0] * e2.m[0] + e1.m[1] * e2.m[1] > -0.9995) continue;
      // Count each unordered pair once: the one whose first edge has the larger angle.
      if (Math.atan2(e1.m[1], e1.m[0]) < Math.atan2(e2.m[1], e2.m[0])) continue;
      const b = e1.c + e2.c;
      if (b <= tol || b < THRESHOLDS.minWidthOverT * t) continue;
      // Along e1's tangent, e2 runs the other way.
      const lo1 = e1.s0, hi1 = e1.s1, lo2 = -e2.s1, hi2 = -e2.s0;
      const o0 = Math.max(lo1, lo2), o1 = Math.min(hi1, hi2);
      if (o1 - o0 < Math.max(THRESHOLDS.minLengthOverT * t * 0.5, tol * 10)) continue;
      const endTol = Math.max(tol * 5, 0.3 * b);
      const lowEnds = Math.abs(lo1 - o0) <= endTol && Math.abs(lo2 - o0) <= endTol;
      const highEnds = Math.abs(hi1 - o1) <= endTol && Math.abs(hi2 - o1) <= endTol;
      if (!lowEnds || !highEnds) continue;
      const w2: [number, number] = e1.m;
      const tau = e1.tau;
      const cMid = e1.c - b / 2;
      const ds = Math.min(0.25 * b, 0.25 * (o1 - o0));
      // The strip must be material.
      if (!inside(o0 + ds, cMid, w2, tau) || !inside(o1 - ds, cMid, w2, tau)) continue;
      const ends = [
        { s: o0, dir: -1 },
        { s: o1, dir: 1 },
      ].map(({ s, dir }) => {
        const ax: [number, number] = [tau[0] * dir, tau[1] * dir];
        const start = s - dir * ds;
        const o3 = to3(frame, w2[0] * cMid + tau[0] * start, w2[1] * cMid + tau[1] * start);
        const d3 = norm(sub(to3(frame, ax[0], ax[1]), frame.origin));
        const h = bvh.raycast(o3, d3, tol);
        const beyond = (h ? h.t : Infinity) - ds;
        const tip = beyond <= THRESHOLDS.tipRunout * b + tol;
        // A root has material on both sides of the strip just past the end of its sides.
        const past = s + dir * Math.min(0.25 * t, 0.1 * b, 0.5) + dir * tol;
        const dw = b / 2 + Math.min(0.25 * t, 0.1 * b, 0.5) + tol;
        const root = !tip && inside(past, cMid + dw, w2, tau) && inside(past, cMid - dw, w2, tau);
        return { s, dir, tip, root, beyond };
      });
      const tipEnd = ends.find((e) => e.tip);
      const rootEnd = ends.find((e) => e.root);
      if (!tipEnd || !rootEnd || tipEnd === rootEnd) continue;
      const axis2: [number, number] = [tau[0] * tipEnd.dir, tau[1] * tipEnd.dir];
      // Positions along axis2, root at its end of the sides, tip where the material runs out.
      const sRoot = rootEnd.s * tipEnd.dir;
      const sTip = tipEnd.s * tipEnd.dir + Math.max(0, tipEnd.beyond);
      out.push({ frame, w2, axis2, cMid, b, sRoot, sTip });
    }
  return out;
}

function measureCantilever(ctx: Ctx, st: Strip, pair: Pair, fa: PlaneFit, fb: PlaneFit): Omit<CantileverFeature, "id"> | null {
  const { m, bvh, fits, tol } = ctx;
  const { frame, b } = st;
  const n = frame.n;
  const dir3 = (v: [number, number]) => norm(sub(to3(frame, v[0], v[1]), frame.origin));
  const axis = dir3(st.axis2);
  const wdir = dir3(st.w2);
  // 2D point (s along axis2, w along w2) -> 3D on the mid-plane
  const at = (s: number, w: number): Vec3 => to3(frame, st.w2[0] * w + st.axis2[0] * s, st.w2[1] * w + st.axis2[1] * s);
  const root3 = at(st.sRoot, st.cMid);
  const Lb = st.sTip - st.sRoot;
  const t0 = pair.t;
  if (Lb < THRESHOLDS.minLengthOverT * t0 || Lb < THRESHOLDS.minLengthOverWidth * b) return null;

  // Slab check part way along: thickness across the mid-plane must be about the pair's.
  const thick = (s: number) => {
    const p = at(st.sRoot + s, st.cMid);
    const up = bvh.raycast(p, n, tol);
    const dn = bvh.raycast(p, scale(n, -1), tol);
    return up && dn ? up.t + dn.t : Infinity;
  };
  const mid = thick(0.3 * Lb);
  if (!(mid >= 0.4 * t0 && mid <= 1.6 * t0)) return null;

  const local = (p: Vec3) => {
    const d = sub(p, root3);
    return { s: dot(d, axis), w: dot(d, wdir), h: dot(d, n) };
  };
  const tolW = Math.max(tol * 5, 0.02 * b);

  // Hook: material standing proud of either beam face near the tip.
  type HookSide = { sign: 1 | -1; H: number; crestS: number; startS: number; verts: number[]; face: PlaneFit };
  const sides: HookSide[] = [];
  for (const sign of [1, -1] as const) {
    const face = dot(fa.normal, n) * sign > 0 ? fa : fb;
    const tolH = Math.max(tol * 5, 0.02 * t0);
    const verts: number[] = [];
    let H = 0;
    for (let v = 0; v < m.P.length / 3; v++) {
      const p = vertex(m, v);
      const l = local(p);
      if (l.s < THRESHOLDS.hookFrom * Lb || l.s > Lb + 2 * t0 || Math.abs(l.w) > b / 2 + tolW) continue;
      const h = dot(face.normal, p) - face.d;
      if (h <= tolH) continue;
      verts.push(v);
      H = Math.max(H, h);
    }
    if (!verts.length) continue;
    const crestTol = Math.max(tolH, 0.01 * H);
    let crestS = Infinity, startS = Infinity;
    for (const v of verts) {
      const p = vertex(m, v);
      const l = local(p);
      startS = Math.min(startS, l.s);
      if (dot(face.normal, p) - face.d >= H - crestTol) crestS = Math.min(crestS, l.s);
    }
    sides.push({ sign, H, crestS, startS, verts, face });
  }
  const hookSide = sides.sort((x, y) => y.H - x.H)[0] ?? null;
  // With a hook, the beam is described in the frame of the face the hook stands on: on a tapered arm that face,
  // not the mid-plane, is what the mating part slides along, so hook angles and the crest position use it.
  const bendNormal = hookSide ? hookSide.face.normal : canonicalDir(n);
  const beamAxis = hookSide ? norm(sub(axis, scale(bendNormal, dot(axis, bendNormal)))) : axis;
  const along = (p: Vec3) => dot(sub(p, root3), beamAxis);
  if (hookSide) {
    const crestTol = Math.max(tol * 5, 0.02 * t0, 0.01 * hookSide.H);
    hookSide.crestS = Math.min(...hookSide.verts.filter((v) => dot(bendNormal, vertex(m, v)) - hookSide.face.d >= hookSide.H - crestTol).map((v) => along(vertex(m, v))));
  }
  const L = hookSide ? hookSide.crestS : Lb;

  let hook: CantileverFeature["hook"] = null;
  if (hookSide) {
    const hn = bendNormal;
    let lead: { a: number; area: number } | null = null, ret: { a: number; area: number } | null = null;
    const tolH = Math.max(tol * 5, 0.02 * t0);
    let hookStartS = Infinity;
    m.faces.forEach((f, fi) => {
      const fit = fits[fi];
      if (fit.kind !== "plane") return;
      let proud = false;
      for (const v of f.verts) {
        const p = vertex(m, v);
        const l = local(p);
        const h = dot(hookSide.face.normal, p) - hookSide.face.d;
        if (l.s < THRESHOLDS.hookFrom * Lb - tolW || l.s > Lb + 2 * t0 || Math.abs(l.w) > b / 2 + tolW || h < -tolH) return;
        if (h > tolH) proud = true;
      }
      if (!proud) return;
      // The hook starts where its faces leave the beam face, including vertices at beam level.
      for (const v of f.verts) hookStartS = Math.min(hookStartS, along(vertex(m, v)));
      const na = dot(fit.normal, beamAxis), nn = dot(fit.normal, hn);
      if (na > 0.05 && nn > 0.05) {
        const a = (Math.atan2(na, nn) * 180) / Math.PI;
        if (!lead || f.area > lead.area) lead = { a, area: f.area };
      } else if (na < -0.05) {
        const a = (Math.atan2(-na, nn) * 180) / Math.PI;
        if (!ret || f.area > ret.area) ret = { a, area: f.area };
      }
    });
    const leadA = lead as { a: number } | null, retA = ret as { a: number } | null;
    if (hookStartS < hookSide.startS) hookSide.startS = hookStartS;
    hook = { height: r4(hookSide.H), leadAngleDeg: leadA ? round(leadA.a, 2) : null, returnAngleDeg: retA ? round(retA.a, 2) : null };
  }

  // Root fillet: a concave partial cylinder along the width, at the root, beside the beam faces.
  let rootRadius: number | null = null;
  fits.forEach((fit, fi) => {
    if (fit.kind !== "cylinder" || !fit.concave || fit.coverage > 0.5) return;
    if (Math.abs(dot(fit.axis, wdir)) < 0.98) return;
    const r = fit.radius;
    const ok = m.faces[fi].verts.every((v) => {
      const l = local(vertex(m, v));
      return l.s >= -tol * 5 && l.s <= r + tol * 5 && Math.abs(l.w) <= b / 2 + tolW && Math.abs(l.h) >= t0 / 2 - tolW && Math.abs(l.h) <= t0 / 2 + r + tolW;
    });
    if (ok && (rootRadius == null || r < rootRadius)) rootRadius = r;
  });

  // Thickness along the beam, hook excluded, fitted with a line.
  const sA = Math.max(rootRadius ?? 0, 0.05 * Lb) + tol;
  const sB = (hookSide ? Math.min(hookSide.startS, L) : Lb) - 0.05 * Lb;
  const stations: [number, number][] = [];
  const K = 7;
  for (let k = 0; k < K; k++) {
    const s = sB > sA ? sA + ((sB - sA) * k) / (K - 1) : Math.max(sA, 0.5 * Lb);
    const tt = thick(s);
    if (Number.isFinite(tt)) stations.push([s, tt]);
    if (!(sB > sA)) break;
  }
  if (!stations.length) return null;
  const ms = stations.reduce((a, x) => a + x[0], 0) / stations.length;
  const mt = stations.reduce((a, x) => a + x[1], 0) / stations.length;
  const sxx = stations.reduce((a, x) => a + (x[0] - ms) ** 2, 0);
  const slope = sxx > 1e-12 ? stations.reduce((a, x) => a + (x[0] - ms) * (x[1] - mt), 0) / sxx : 0;
  const tAt = (s: number) => mt + slope * (s - ms);

  // In-wall: material close across the gap on both sides.
  const sMid = 0.5 * L;
  const across = (sign: 1 | -1) => {
    const o = madd(add(root3, scale(beamAxis, sMid)), wdir, sign * (b / 2 + tol * 2));
    const h = bvh.raycast(o, scale(wdir, sign), 0);
    return !!h && h.t <= THRESHOLDS.inWallGap * b;
  };
  const inWall = across(1) && across(-1);

  // Faces of the arm: everything inside its envelope.
  const hookH = hookSide?.H ?? 0;
  const rr: number = rootRadius ?? 0;
  const tHalf = Math.max(t0, tAt(0), tAt(L)) / 2;
  const faceIds: number[] = [];
  for (const f of m.faces) {
    if (!f.verts.length) continue;
    const inside = f.verts.every((v) => {
      const p = vertex(m, v);
      const l = { s: along(p), w: dot(sub(p, root3), wdir) };
      const hs = dot(sub(p, root3), bendNormal);
      return l.s >= -tol * 5 && l.s <= Lb + 2 * t0 && Math.abs(l.w) <= b / 2 + tolW + (l.s < rr + tol ? rr : 0) && hs <= tHalf + hookH + rr + tolW && hs >= -(tHalf + rr + tolW);
    });
    if (inside) faceIds.push(f.faceId);
  }

  return {
    type: "cantilever",
    length: r4(L),
    width: r4(b),
    thicknessRoot: r4(tAt(0)),
    thicknessTip: r4(tAt(L)),
    rootCenter: roundVec(root3),
    tipCenter: roundVec(madd(root3, beamAxis, L)),
    axis: roundVec(beamAxis, 6),
    bendNormal: roundVec(bendNormal, 6),
    inWall,
    rootRadius: rootRadius == null ? null : r4(rootRadius),
    hook,
    faceIds,
  };
}

