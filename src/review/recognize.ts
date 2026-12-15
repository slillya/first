// Mesh -> PartFeatures: holes, shafts, cantilever snap arms and thin walls,
// measured from the triangles. Deterministic; runs in the browser worker, in
// Node for the pipeline, on kernel meshes (STEP) and on segmented STL.
import type { CantileverFeature, Feature, HoleFeature, PartFeatures, ReviewMesh, ShaftFeature, ThinWallFeature, Vec3 } from "./types";
import { BVH } from "./mesh/bvh";
import { type CylinderFit, fitFace, type PlaneFit, type SurfaceFit } from "./mesh/fit";
import { buildModel, type MeshModel, triNormal, unusedVertices, vertex } from "./mesh/model";
import { frameOf, slice, straightEdges, to3, type Edge2 } from "./mesh/slice";
import { bossesAndPairs, type FeatureInput, insideCorners, ribs, voids } from "./mesh/features";
import { topology } from "./mesh/topology";
import { type DirectionInput, draftAnalysis, overhangAnalysis, undercutAnalysis, unitDirection } from "./mesh/direction";
import { add, canonicalDir, dot, madd, median, norm, rng, round, roundVec, scale, sub } from "./mesh/vec";
import { Budget, type BudgetOptions } from "./budget";

export { RecognizeTimeoutError, type WorkCounter } from "./budget";

/**
 * Options. With `budgetMs` or `deadline` the recognizer checks the clock as it goes and throws
 * RecognizeTimeoutError when the time is up; the time never changes what is found, only whether it finishes.
 */
export interface RecognizeOptions extends BudgetOptions {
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
  /**
   * Cantilever: minimum length / thickness, width / thickness and length / width. The length / width limit is
   * for an arm with a hook: the hook is the evidence of a snap, and a wide short lip with a hook (a lid lip, a
   * bead segment) is still one, down to a length of a quarter of its width.
   */
  minLengthOverT: 2,
  minWidthOverT: 0.8,
  minLengthOverWidth: 0.25,
  /**
   * With no hook and not in a U-slot, nothing says the protrusion is a spring: a short rib, a gusset or a
   * locating tab has the same plain prismatic shape, and is far commoner on a moulded part. It is a cantilever
   * only when it is clearly a finger, at least this many widths long (and long against its thickness as above);
   * otherwise it is left to the rib and thin-wall checks. Not keyed on the base: thin and thick bases alike.
   */
  plainFingerLengthOverWidth: 2,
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
  budget: Budget;
  /** Faces fitted as concave cylinders of at most half a turn (root fillet candidates), ascending */
  fillets: number[];
  /** Largest coordinate magnitude, for rounding margins */
  big: number;
}

const r4 = (v: number) => round(v, 4);

export function recognize(mesh: ReviewMesh, opts: RecognizeOptions = {}): PartFeatures {
  const budget = new Budget(opts);
  try {
    return recognizeWithin(mesh, opts, budget);
  } finally {
    budget.report();
  }
}

function recognizeWithin(mesh: ReviewMesh, opts: RecognizeOptions, budget: Budget): PartFeatures {
  budget.stage = "recognize: mesh model";
  budget.check();
  const m = buildModel(mesh, budget);
  budget.stage = "recognize: ray index";
  const bvh = new BVH(m, budget);
  budget.stage = "recognize: surface fits";
  const fits = m.faces.map((f) => {
    budget.tick(f.tris.length + 1);
    return fitFace(m, f);
  });
  const big = Math.max(...m.bbox.min.map(Math.abs), ...m.bbox.max.map(Math.abs));
  const fillets = fits.flatMap((f, i) => (f.kind === "cylinder" && f.concave && f.coverage <= 0.5 ? [i] : []));
  const ctx: Ctx = { m, bvh, fits, tol: Math.max(1e-3, m.diag * 1e-4), budget, fillets, big };

  budget.stage = "recognize: thickness rays";
  const samples = sampleThickness(ctx, opts.samples ?? 4000);
  const dists = samples.filter((s) => s.dist != null).map((s) => s as Sample & { dist: number });
  let min = { t: NaN, at: [0, 0, 0] as Vec3 };
  for (const s of dists) if (!(s.dist >= min.t)) min = { t: s.dist, at: madd(s.p, s.n, -s.dist / 2) };
  const pairs = wallPairs(ctx, samples);

  const features: Feature[] = [];
  budget.stage = "recognize: holes and shafts";
  const roundFeats = cylinders(ctx);
  for (const f of roundFeats) features.push(f);
  budget.stage = "recognize: cantilevers";
  const cantilevers = findCantilevers(ctx, pairs);
  for (const f of cantilevers) features.push(f);
  budget.stage = "recognize: thin walls";
  for (const f of thinWalls(ctx, pairs, cantilevers)) features.push(f);

  // Second tier: bosses, same-part pairs, ribs, inside corners, voids.
  const byFace = new Map<number, number[]>();
  for (const s of dists) {
    const l = byFace.get(s.face);
    if (l) l.push(s.dist);
    else byFace.set(s.face, [s.dist]);
  }
  budget.stage = "recognize: topology";
  const topo = topology(m, budget);
  budget.stage = "recognize: bosses, ribs, corners and voids";
  const fin: FeatureInput = {
    m, fits, tol: ctx.tol, topo, budget,
    faceThickness: m.faces.map((f) => (byFace.has(f.index) ? median(byFace.get(f.index)!) : null)),
    pairs,
    holes: roundFeats.filter((f): f is HoleFeature => f.type === "hole"),
    shafts: roundFeats.filter((f): f is ShaftFeature => f.type === "shaft"),
    cantilevers,
  };
  // Loops, not push(...list): a list of 100,000+ features (voids of a triangle soup) overflows the call stack.
  for (const list of [bossesAndPairs(fin), ribs(fin), insideCorners(fin), voids(fin)]) for (const f of list) features.push(f);

  const out: PartFeatures = {
    bbox: { min: roundVec(m.bbox.min), max: roundVec(m.bbox.max) },
    thickness: { min: r4(dists.length ? min.t : 0), minAt: roundVec(min.at), median: r4(dists.length ? median(dists.map((s) => s.dist)) : 0) },
    features,
  };
  const din: DirectionInput = { m, bvh, fits, topo, tol: ctx.tol, budget };
  const pull = opts.pullDirection === undefined ? ([0, 0, 1] as Vec3) : opts.pullDirection;
  if (pull) {
    const d = unitDirection(pull, "pullDirection");
    budget.stage = "recognize: draft";
    out.draft = draftAnalysis(din, d);
    budget.stage = "recognize: undercuts";
    out.undercuts = undercutAnalysis(din, d);
  }
  const build = opts.buildDirection === undefined ? ([0, 0, 1] as Vec3) : opts.buildDirection;
  if (build) {
    budget.stage = "recognize: overhangs";
    out.overhangs = overhangAnalysis(din, unitDirection(build, "buildDirection"));
  }
  budget.check();
  return out;
}

// ---------------------------------------------------------------------------
// Thickness by inward rays

function sampleThickness(ctx: Ctx, rays: number): Sample[] {
  const { m, bvh, budget } = ctx;
  const rand = rng(12345);
  const total = m.faces.reduce((a, f) => a + f.area, 0) || 1;
  const out: Sample[] = [];
  for (const f of m.faces) {
    if (!f.tris.length || f.area <= 0) continue;
    const k = Math.min(400, Math.max(3, Math.round((rays * f.area) / total)));
    const cum: number[] = [];
    let acc = 0;
    for (const t of f.tris) cum.push((acc += m.triArea[t]));
    budget.tick(f.tris.length);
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
      budget.tick();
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
  const { m, fits, bvh, tol, budget } = ctx;
  const cyl = fits.map((f, i) => ({ f, i })).filter((x): x is { f: CylinderFit; i: number } => x.f.kind === "cylinder");
  const used = new Set<number>();
  const out: (HoleFeature | ShaftFeature)[] = [];
  let nh = 0, ns = 0;
  const near = coaxialCandidates(cyl, tol);
  for (const { f, i } of cyl) {
    if (used.has(i)) continue;
    const group = [{ f, i }];
    used.add(i);
    let smin = f.smin, smax = f.smax;
    // Every test below but the overlap compares o with the first face f, so only the cylinders that can pass
    // them (`near`, a superset, in the same order) need to be walked: the passes add the same faces in the same order.
    const others = near(f);
    // Grow the group with coaxial faces of the same radius and sense that touch along the axis.
    for (let changed = true; changed; ) {
      changed = false;
      budget.tick(others.length);
      for (const o of others) {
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

/**
 * For a cylinder f, the cylinders (in their original order) that can pass the coaxial tests of `cylinders`:
 * axes within |cos| 0.9995 and o's origin within max(tol, 1% of f's radius) of f's axis line.
 * A fit's origin lies on its axis in the plane through the world origin perpendicular to it (origin . axis = e,
 * small), so a coaxial o has its origin within R = (|e_o| + |e_f| + 0.0317 |f.origin| + rho) / 0.9995 + rho of
 * f's: a grid of origins finds them. If some fit is far from that (e large), every cylinder is returned.
 */
function coaxialCandidates(cyl: { f: CylinderFit; i: number }[], tol: number): (f: CylinderFit) => { f: CylinderFit; i: number }[] {
  const all = () => cyl;
  if (cyl.length < 64) return all;
  let eMax = 0, scale = 0;
  for (const { f } of cyl) {
    eMax = Math.max(eMax, Math.abs(dot(f.origin, f.axis)));
    scale = Math.max(scale, Math.abs(f.origin[0]), Math.abs(f.origin[1]), Math.abs(f.origin[2]), f.radius);
  }
  if (!(eMax <= 1e-6 * (1 + scale))) return all;
  // sqrt(2 - 2 * 0.9995) = 0.031623: the largest distance between the unit axes (signs aligned).
  const reach = (f: CylinderFit) => {
    const rho = Math.max(tol, f.radius * 0.01);
    return (2 * eMax + 0.031623 * Math.hypot(...f.origin) + rho) / 0.9995 + rho + 1e-9 * (1 + scale);
  };
  let h = 0;
  for (const { f } of cyl) h = Math.max(h, reach(f));
  if (!(h > 0 && Number.isFinite(h))) return all;
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const grid = new Map<string, number[]>();
  cyl.forEach(({ f }, k) => {
    const c = key(Math.floor(f.origin[0] / h), Math.floor(f.origin[1] / h), Math.floor(f.origin[2] / h));
    const l = grid.get(c);
    if (l) l.push(k);
    else grid.set(c, [k]);
  });
  return (f: CylinderFit) => {
    const r = reach(f);
    const ks: number[] = [];
    for (let x = Math.floor((f.origin[0] - r) / h); x <= Math.floor((f.origin[0] + r) / h); x++)
      for (let y = Math.floor((f.origin[1] - r) / h); y <= Math.floor((f.origin[1] + r) / h); y++)
        for (let z = Math.floor((f.origin[2] - r) / h); z <= Math.floor((f.origin[2] + r) / h); z++) {
          const l = grid.get(key(x, y, z));
          if (l) for (const k of l) if (Math.hypot(...sub(cyl[k].f.origin, f.origin)) <= r) ks.push(k);
        }
    return ks.sort((p, q) => p - q).map((k) => cyl[k]);
  };
}

// ---------------------------------------------------------------------------
// Thin walls

function thinWalls(ctx: Ctx, pairs: Pair[], cantilevers: CantileverFeature[]): ThinWallFeature[] {
  const { m, fits } = ctx;
  const inCantilever = new Set(cantilevers.flatMap((c) => c.faceIds));
  const seen = new Set<string>();
  const out: ThinWallFeature[] = [];
  const sorted = pairs.slice().sort((p, q) => q.area - p.area);
  // The first pair from b to a, as pairs.find would return it.
  const firstOf = new Map<string, Pair>();
  for (const q of pairs) if (!firstOf.has(`${q.a}:${q.b}`)) firstOf.set(`${q.a}:${q.b}`, q);
  for (const p of sorted) {
    ctx.budget.tick();
    const key = p.a < p.b ? `${p.a}:${p.b}` : `${p.b}:${p.a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const back = firstOf.get(`${p.b}:${p.a}`);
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
    ctx.budget.tick();
    const edges = straightEdges(slice(m, frame, ctx.bvh), tol).filter((e) => e.s1 - e.s0 >= Math.max(p.t * 0.5, tol * 10));
    for (const strip of strips(ctx, frame, edges, p.t)) {
      const c = measureCantilever(ctx, strip, p, fa, fb);
      if (!c) continue;
      if (found.some((o) => Math.hypot(...sub(o.rootCenter, c.rootCenter)) < 0.5 * c.width && dot(o.axis, c.axis) > 0.9)) continue;
      found.push({ ...c, id: `cantilever-${found.length + 1}` });
    }
  }
  return found;
}

/**
 * For edge i, the edges j (ascending) that can pass strips' first test, e1.m . e2.m <= -0.9995: unit normals
 * that far apart point within 1.82 degrees of opposite ways, so a sorted list of normal angles gives them
 * (window 2.5 degrees). Normals that are not unit are always included. Few edges: all of them.
 */
function antiparallelPartners(edges: Edge2[]): (i: number) => Iterable<number> {
  const n = edges.length;
  if (n <= 32) {
    const all = Array.from({ length: n }, (_, j) => j);
    return () => all;
  }
  const ang = edges.map((e) => Math.atan2(e.m[1], e.m[0]));
  const odd: number[] = [];
  const unit: number[] = [];
  edges.forEach((e, j) => (Math.abs(e.m[0] * e.m[0] + e.m[1] * e.m[1] - 1) < 1e-9 && Number.isFinite(ang[j]) ? unit : odd).push(j));
  unit.sort((p, q) => ang[p] - ang[q]);
  const sortedAng = unit.map((j) => ang[j]);
  const lowerBound = (x: number) => {
    let lo = 0, hi = sortedAng.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sortedAng[mid] < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const W = (2.5 * Math.PI) / 180;
  return (i: number) => {
    const out = odd.slice();
    if (Number.isFinite(ang[i])) {
      let c = ang[i] + Math.PI;
      if (c > Math.PI) c -= 2 * Math.PI;
      // The window [c - W, c + W], wrapped into [-pi, pi].
      const ranges: [number, number][] = [[c - W, c + W]];
      if (c - W < -Math.PI) ranges.push([c - W + 2 * Math.PI, Math.PI + 1]);
      if (c + W > Math.PI) ranges.push([-Math.PI - 1, c + W - 2 * Math.PI]);
      for (const [lo, hi] of ranges) for (let k = lowerBound(lo); k < sortedAng.length && sortedAng[k] <= hi; k++) out.push(unit[k]);
    } else for (let j = 0; j < n; j++) out.push(j);
    return [...new Set(out)].sort((p, q) => p - q);
  };
}

function strips(ctx: Ctx, frame: Strip["frame"], edges: Edge2[], t: number): Strip[] {
  const { bvh, tol } = ctx;
  const out: Strip[] = [];
  const inside = (s: number, w: number, w2: [number, number], ax: [number, number]) =>
    bvh.inside(to3(frame, w2[0] * w + ax[0] * s, w2[1] * w + ax[1] * s));
  const partners = antiparallelPartners(edges);
  for (let i = 0; i < edges.length; i++)
    for (const j of partners(i)) {
      ctx.budget.tick();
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
        // A root is where the strip is attached: material on both sides of it just past the end of its sides.
        // That decides root and tip, not how soon the material behind the end runs out: an arm on a base
        // thinner than tipRunout x its width has its root end running out that soon too.
        const past = s + dir * Math.min(0.25 * t, 0.1 * b, 0.5) + dir * tol;
        const dw = b / 2 + Math.min(0.25 * t, 0.1 * b, 0.5) + tol;
        const root = inside(past, cMid + dw, w2, tau) && inside(past, cMid - dw, w2, tau);
        const tip = !root && beyond <= THRESHOLDS.tipRunout * b + tol;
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

/**
 * Vertices and faces (both ascending) of the triangles that can have a vertex inside every slab
 * lo <= n . p <= hi, with a margin for rounding, plus vertices used by no triangle. A superset: callers apply
 * their own tests to each, so the result is that of looping over the whole mesh.
 */
function nearby(ctx: Ctx, slabs: { n: Vec3; lo: number; hi: number }[]): { verts: number[]; faces: number[] } {
  const { m, bvh } = ctx;
  let big = ctx.big;
  for (const s of slabs) big = Math.max(big, Number.isFinite(s.lo) ? Math.abs(s.lo) : 0, Number.isFinite(s.hi) ? Math.abs(s.hi) : 0);
  const tris = bvh.trianglesInSlabs(slabs, 1e-9 * (1 + 4 * big));
  const vs = new Set<number>(), fs = new Set<number>();
  for (const t of tris) {
    fs.add(m.triFace[t]);
    for (let k = 0; k < 3; k++) vs.add(m.T[3 * t + k]);
  }
  for (const v of unusedVertices(m)) vs.add(v);
  ctx.budget.tick(tris.length);
  return { verts: [...vs].sort((a, b) => a - b), faces: [...fs].sort((a, b) => a - b) };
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
  // Length / width is held to the hooked limit here; a hook-less arm meets the finger limit below.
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
  // Only vertices in the arm's s and w range can count (the same tests follow on each).
  const armVerts = nearby(ctx, [
    { n: axis, lo: dot(root3, axis) + THRESHOLDS.hookFrom * Lb, hi: dot(root3, axis) + Lb + 2 * t0 },
    { n: wdir, lo: dot(root3, wdir) - (b / 2 + tolW), hi: dot(root3, wdir) + b / 2 + tolW },
  ]).verts;
  for (const sign of [1, -1] as const) {
    const face = dot(fa.normal, n) * sign > 0 ? fa : fb;
    const tolH = Math.max(tol * 5, 0.02 * t0);
    const verts: number[] = [];
    let H = 0;
    for (const v of armVerts) {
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
    let crestS = Infinity, startS = Infinity, endS = -Infinity;
    for (const v of verts) {
      const p = vertex(m, v);
      const l = local(p);
      startS = Math.min(startS, l.s);
      endS = Math.max(endS, l.s);
      if (dot(face.normal, p) - face.d >= H - crestTol) crestS = Math.min(crestS, l.s);
    }
    // A hook stands on the beam face: there is material just outside that face somewhere under the proud
    // vertices. Material across a gap (a parallel rib, a wall beside the arm) is not a hook.
    const eps = Math.max(2 * tolH, Math.min(0.25 * H, 0.25 * t0));
    let attached = false;
    for (let i = 0; i < 5 && !attached; i++)
      for (const fw of [0, -0.25, 0.25]) {
        const sq = startS + ((endS - startS) * (i + 0.5)) / 5;
        const onMid = add(root3, add(scale(axis, sq), scale(wdir, fw * b)));
        const p = madd(onMid, face.normal, dot(face.normal, sub(onMid, root3)) * -1 + (face.d - dot(face.normal, root3)) + eps);
        if (bvh.inside(p)) {
          attached = true;
          break;
        }
      }
    if (!attached) continue;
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
    let crest = Infinity;
    for (const v of hookSide.verts) if (dot(bendNormal, vertex(m, v)) - hookSide.face.d >= hookSide.H - crestTol) crest = Math.min(crest, along(vertex(m, v)));
    hookSide.crestS = crest;
  }
  const L = hookSide ? hookSide.crestS : Lb;

  let hook: CantileverFeature["hook"] = null;
  if (hookSide) {
    const hn = bendNormal;
    let lead: { a: number; area: number } | null = null, ret: { a: number; area: number } | null = null;
    const tolH = Math.max(tol * 5, 0.02 * t0);
    let hookStartS = Infinity;
    // Faces with every vertex in the arm's range and above the beam face: only faces near it can qualify.
    const hookFaces = nearby(ctx, [
      { n: axis, lo: dot(root3, axis) + THRESHOLDS.hookFrom * Lb - tolW, hi: dot(root3, axis) + Lb + 2 * t0 },
      { n: wdir, lo: dot(root3, wdir) - (b / 2 + tolW), hi: dot(root3, wdir) + b / 2 + tolW },
      { n: hookSide.face.normal, lo: hookSide.face.d - tolH, hi: Infinity },
    ]).faces;
    hookFaces.forEach((fi) => {
      const f = m.faces[fi];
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
  let rMax = -Infinity;
  for (const fi of ctx.fillets) rMax = Math.max(rMax, (fits[fi] as CylinderFit).radius);
  const rootFaces = !ctx.fillets.length
    ? []
    : nearby(ctx, [
        { n: axis, lo: dot(root3, axis) - tol * 5, hi: dot(root3, axis) + rMax + tol * 5 },
        { n: wdir, lo: dot(root3, wdir) - (b / 2 + tolW), hi: dot(root3, wdir) + b / 2 + tolW },
        { n, lo: dot(root3, n) - (t0 / 2 + rMax + tolW), hi: dot(root3, n) + t0 / 2 + rMax + tolW },
      ]).faces;
  rootFaces.forEach((fi) => {
    const fit = fits[fi];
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

  // In-wall: the wall the arm is cut from lies close across the gap on both sides. The material
  // found there must be that wall, a sheet in the arm's own plane (both of its faces along n within
  // about a thickness of the arm's mid-plane); a perpendicular wall nearby, such as the side of a
  // box the arm stands in, is not.
  const sMid = 0.5 * L;
  const sheetAcross = (o: Vec3, d: Vec3) => {
    const h = bvh.raycast(o, d, 0);
    if (!h || h.t > THRESHOLDS.inWallGap * b) return false;
    const q = madd(o, d, h.t + Math.min(0.25 * t0, 0.5) + tol);
    const reach = 1.5 * t0 + tol * 2;
    const up = bvh.raycast(q, n, 0, reach);
    const dn = bvh.raycast(q, scale(n, -1), 0, reach);
    return !!up && !!dn;
  };
  const across = (sign: 1 | -1) => sheetAcross(madd(add(root3, scale(beamAxis, sMid)), wdir, sign * (b / 2 + tol * 2)), scale(wdir, sign));
  const inWall = across(1) && across(-1);
  // A U-slot also closes round the tip: the same wall lies across the gap beyond the free end. Sides alone are
  // no evidence of a spring (two ribs in line, a rib between bosses have coplanar material beside them too).
  const slotted = inWall && sheetAcross(madd(root3, axis, Lb + tol * 2), axis);
  if (!hook && !slotted && L < THRESHOLDS.plainFingerLengthOverWidth * b) return null;

  // Faces of the arm: everything inside its envelope.
  const hookH = hookSide?.H ?? 0;
  const rr: number = rootRadius ?? 0;
  const tHalf = Math.max(t0, tAt(0), tAt(L)) / 2;
  const faceIds: number[] = [];
  const armFaces = nearby(ctx, [
    { n: beamAxis, lo: dot(root3, beamAxis) - tol * 5, hi: dot(root3, beamAxis) + Lb + 2 * t0 },
    { n: wdir, lo: dot(root3, wdir) - (b / 2 + tolW + rr), hi: dot(root3, wdir) + b / 2 + tolW + rr },
    { n: bendNormal, lo: dot(root3, bendNormal) - (tHalf + rr + tolW), hi: dot(root3, bendNormal) + tHalf + hookH + rr + tolW },
  ]).faces;
  for (const fi of armFaces) {
    const f = m.faces[fi];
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

