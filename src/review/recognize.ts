// Mesh -> PartFeatures: holes, shafts, cantilever snap arms and thin walls,
// measured from the triangles. Deterministic; runs in the browser worker, in
// Node for the pipeline, on kernel meshes (STEP) and on segmented STL.
import type { CantileverFeature, Feature, HoleFeature, PartFeatures, ReviewMesh, ShaftFeature, ThinWallFeature, Vec3 } from "./types";
import { BVH } from "./mesh/bvh";
import { type CylinderFit, fitFace, type PlaneFit, type SurfaceFit } from "./mesh/fit";
import { buildModel, type MeshModel, triNormal, unusedVertices, vertex } from "./mesh/model";
import { frameOf, slice, straightEdges, to3, type Edge2 } from "./mesh/slice";
import { bossesAndPairs, type FeatureInput, insideCorners, ribs, voids } from "./mesh/features";
import { type Topology, topology } from "./mesh/topology";
import { type DirectionInput, draftAnalysis, overhangAnalysis, undercutAnalysis, unitDirection } from "./mesh/direction";
import { add, canonicalDir, dot, madd, median, norm, rng, round, roundVec, scale, sub } from "./mesh/vec";
import { Budget, type BudgetOptions } from "./budget";

export { RecognizeTimeoutError, type WorkCounter } from "./budget";
export { MeshDefectError, type MeshDefect } from "./mesh/gate";

/**
 * Options. With `budgetMs` or `deadline` the recognizer checks the clock as it goes and throws
 * RecognizeTimeoutError when the time is up; the time never changes what is found, only whether it finishes, and no
 * partial result is ever returned. The overrun past the budget is at most 100 ms + 10% of the budget on meshes up to
 * 500,000 triangles (tests/recognize-scale.test.ts sweeps it). Meshing a solid in the CAD kernel (analyzeShape) is
 * one call that cannot be interrupted: for a hard limit, run the analysis in a worker and stop the worker.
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
 * Definitions (these numbers define words; they are not tuned):
 * - An arm is free on three sides: no material beside either long side or beyond the tip, over its length.
 * - A rib is a plate joined on two or more faces, or a hook-less plate with length / width at most 0.5.
 * - A spring finger is a hook-less arm with length / width at least 3 and length / thickness at least 5.
 * - Any other hook-less arm is a "plate standing on a wall": geometry cannot tell a rib from a spring there.
 * - A hooked arm is "clear" when it is free on three sides, length / thickness is at least 3, length / width at
 *   least 0.5, and its hook has a lead-in face inclined to the arm (a ramp is there to push the arm aside);
 *   otherwise "doubtful", with the reasons.
 */
export const DEFINITIONS = {
  ribMaxLengthOverWidth: 0.5,
  fingerMinLengthOverWidth: 3,
  fingerMinLengthOverT: 5,
  clearMinLengthOverT: 3,
  clearMinLengthOverWidth: 0.5,
  /** A lead-in face steeper than this to the arm axis is no ramp (90 degrees is a square step). */
  rampMaxDeg: 80,
  /**
   * The root is taken as a line across the width unless the wall under it differs in height across the width by
   * more than this fraction of the length (an arm on a curved wall): then the root is where the wall is highest,
   * the shortest free length, which gives the highest strain (RC19).
   */
  rootSpread: 0.01,
};

/**
 * What the recogniser does not look for. Every PartFeatures carries this list (`limits`) and the review prints it at
 * the end, so a clean review is not read as "nothing there".
 */
export const LIMITS: readonly string[] = [
  "Snap arms cut in a curved wall (for example a U-slot in a tube) and annular or torsional snap joints are not recognised. An arm standing on a curved wall is read from where the wall under it is highest (its shortest free length, which gives the highest strain).",
  "A hook on a narrow side of an arm (standing out across its width rather than from a broad face) is not found: the arm reads as a plain arm or plate with no hook.",
  "A crush rib or other rib with a bump near its end reads as a snap arm with a hook; judge from the use whether it deflects.",
  "Arms curved in plan or bent along their length are not recognised; an arm is a straight strip between two flat faces.",
  "Arm sections other than a rectangle (round, T, L or ribbed sections) are not recognised as snap arms.",
  "Living hinges, ball-and-socket joints, press-fit pins and other compliant joints are not recognised.",
  "A hook is found only where it is joined to the part through its arm; a catch on the mating part is not seen.",
  "Strain assumes a rigid root and small deflection (beam theory); root compliance and large deflection are not included.",
  "The assembly deflection is taken as the hook height; the mating part and the assembly direction are not known.",
  "Arms shorter than twice their thickness or a quarter of their width, or narrower than 0.8 times their thickness, are not recognised (THRESHOLDS).",
];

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
   * Cantilever detection limits: minimum length / thickness and width / thickness, and the least length / width of
   * an arm with a hook (a wide short lip with a hook, a lid lip or a bead segment, is still a snap down to a length
   * of a quarter of its width; below half its width it is reported as doubtful, see `DEFINITIONS`).
   */
  minLengthOverT: 2,
  minWidthOverT: 0.8,
  minLengthOverWidth: 0.25,
  /**
   * Detection parameter: the two sides of an arm may converge (a width taper) by up to this angle between them, and
   * the width at the end of the sides may fall to `minTipWidthRatio` of the root width (the lower limit the lead
   * set). 45 degrees covers the steepest taper in that range, a plate narrowing to a fifth over a length of one width
   * (2 atan 0.4 = 43.6 degrees). Sweep (package-105 report; 14 width tapers, root 8, end/root 0.2 to 1, lengths 6
   * to 25, and the 84 pose fixtures): at 10 / 20 / 30 degrees 7 / 3 / 1 tapers and 3 / 1 / 0 positive fixtures
   * are lost; from 40 to 89 degrees all are found and no negative fixture prints a snap error or warning.
   */
  maxSideAngleDeg: 45,
  /** Requirement value, not tuned: the lead set the range of width tapers to end-of-sides / root width 0.2. */
  minTipWidthRatio: 0.2,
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
  topo: Topology;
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
  budget.stage = "recognize: topology";
  const topo = topology(m, budget);
  const ctx: Ctx = { m, bvh, fits, tol: Math.max(1e-3, m.diag * 1e-4), budget, fillets, big, topo };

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
  out.limits = [...LIMITS];
  const notes = [...(mesh.notes ?? []), ...m.notes];
  if (notes.length) out.notes = notes;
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
  /** In-plane: width direction (outward of side 1), axis from root to tip along the centre line */
  w2: [number, number];
  axis2: [number, number];
  /** Centre line offset along w2 (constant: the axis bisects the two sides) */
  cMid: number;
  sRoot: number;
  /** Where the straight sides end at the tip end */
  sSide: number;
  /** Where the material runs out on the centre line beyond the sides */
  sTip: number;
  /** Width at the root, and its change per unit length (0 for parallel sides, negative when narrowing) */
  bRoot: number;
  db: number;
  /** A through window on the centre line, in strip coordinates (along the axis) */
  window: { s0: number; s1: number; width: number; w0: number; w1: number } | null;
}

const widthAt = (st: Strip, s: number) => st.bRoot + st.db * (s - st.sRoot);

function findCantilevers(ctx: Ctx, pairs: Pair[]): CantileverFeature[] {
  const { m, fits, tol } = ctx;
  const planes = new Set<string>();
  const found: CantileverFeature[] = [];
  for (const p of pairs.slice().sort((x, y) => x.t - y.t)) {
    // A part made to the limit (a 3 x 3 x 12 pin: sqrt(36)/3 = 2) is in, whatever the rounding of its pose.
    if (Math.sqrt(p.area) / p.t < THRESHOLDS.slabAspect * (1 - 1e-6)) continue;
    const fa = fits[p.a] as PlaneFit, fb = fits[p.b] as PlaneFit;
    const n = norm(sub(fa.normal, fb.normal));
    const origin = p.center;
    // One slice per mid-plane. The key is the plane's canonical normal and its signed offset along that same
    // normal: with |offset| two mirrored parallel planes (y = +10 and y = -10) would share a key and one be lost.
    const cn = canonicalDir(n);
    const key = `${roundVec(cn, 3).join(",")}:${Math.round(dot(cn, origin) / (tol * 10))}`;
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
 * For edge i, the edges j (ascending) whose outward normals are within `maxDeg` of opposite to i's (the sides of
 * a strip, parallel or converging), with a margin; normals that are not unit are always included.
 */
function opposedPartners(edges: Edge2[], maxDeg: number): (i: number) => Iterable<number> {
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
  const W = ((maxDeg + 0.7) * Math.PI) / 180;
  return (i: number) => {
    const out = odd.slice();
    if (Number.isFinite(ang[i])) {
      let c = ang[i] + Math.PI;
      if (c > Math.PI) c -= 2 * Math.PI;
      const ranges: [number, number][] = [[c - W, c + W]];
      if (c - W < -Math.PI) ranges.push([c - W + 2 * Math.PI, Math.PI + 1]);
      if (c + W > Math.PI) ranges.push([-Math.PI - 1, c + W - 2 * Math.PI]);
      for (const [lo, hi] of ranges) for (let k = lowerBound(lo); k < sortedAng.length && sortedAng[k] <= hi; k++) out.push(unit[k]);
    } else for (let j = 0; j < n; j++) out.push(j);
    return [...new Set(out)].sort((p, q) => p - q);
  };
}

/**
 * Candidate arms in one mid-plane slice: two straight edges facing away from each other (parallel, or converging
 * toward the tip), attached at one end (material on both sides just past it), free at the other, and free on
 * three sides over their length.
 */
function strips(ctx: Ctx, frame: Strip["frame"], edges: Edge2[], t: number): Strip[] {
  const { bvh, tol } = ctx;
  const out: Strip[] = [];
  const cosMax = Math.cos((THRESHOLDS.maxSideAngleDeg * Math.PI) / 180);
  const partners = opposedPartners(edges, THRESHOLDS.maxSideAngleDeg);
  const extent = (e: Edge2, tau: [number, number]): [number, number] => {
    const x0 = (e.c * e.m[0] + e.s0 * e.tau[0]) * tau[0] + (e.c * e.m[1] + e.s0 * e.tau[1]) * tau[1];
    const x1 = (e.c * e.m[0] + e.s1 * e.tau[0]) * tau[0] + (e.c * e.m[1] + e.s1 * e.tau[1]) * tau[1];
    return [Math.min(x0, x1), Math.max(x0, x1)];
  };
  for (let i = 0; i < edges.length; i++)
    for (const j of partners(i)) {
      ctx.budget.tick();
      const e1 = edges[i], e2 = edges[j];
      if (i === j || e1.m[0] * e2.m[0] + e1.m[1] * e2.m[1] > -cosMax) continue;
      // Count each unordered pair once: the one whose first edge has the larger angle.
      if (Math.atan2(e1.m[1], e1.m[0]) < Math.atan2(e2.m[1], e2.m[0])) continue;
      // Width direction bisects the two normals; the axis is perpendicular to it, so it bisects the two sides and
      // the centre line between them is a straight line along it.
      const dx = e1.m[0] - e2.m[0], dy = e1.m[1] - e2.m[1], dl = Math.hypot(dx, dy);
      const w2: [number, number] = [dx / dl, dy / dl];
      const tau: [number, number] = [-w2[1], w2[0]];
      const g = e1.m[0] * w2[0] + e1.m[1] * w2[1];
      const a = e1.m[0] * tau[0] + e1.m[1] * tau[1];
      const width = (s: number) => (e1.c + e2.c - 2 * a * s) / g;
      const cMid = (e1.c - e2.c) / (2 * g);
      const [lo1, hi1] = extent(e1, tau), [lo2, hi2] = extent(e2, tau);
      const o0 = Math.max(lo1, lo2), o1 = Math.min(hi1, hi2);
      if (o1 - o0 < Math.max(THRESHOLDS.minLengthOverT * t * 0.5, tol * 10)) continue;
      const b0 = width(o0), b1 = width(o1);
      if (!(Math.min(b0, b1) > tol) || Math.max(b0, b1) < THRESHOLDS.minWidthOverT * t) continue;
      const endTol = Math.max(tol * 5, 0.3 * Math.max(b0, b1));
      const lowEnds = Math.abs(lo1 - o0) <= endTol && Math.abs(lo2 - o0) <= endTol;
      const highEnds = Math.abs(hi1 - o1) <= endTol && Math.abs(hi2 - o1) <= endTol;
      if (!lowEnds || !highEnds) continue;
      const at = (s: number, w: number): [number, number] => [w2[0] * w + tau[0] * s, w2[1] * w + tau[1] * s];
      const inside = (s: number, w: number) => {
        const q = at(s, w);
        return bvh.inside(to3(frame, q[0], q[1]));
      };
      const ds = Math.min(0.25 * Math.min(b0, b1), 0.25 * (o1 - o0));
      // The strip must be material near both ends: on its centre line, or (a window there) on a side rail.
      const solidAt = (s: number) => [cMid, cMid + 0.4 * width(s), cMid - 0.4 * width(s)].find((w) => inside(s, w));
      const wLow = solidAt(o0 + ds), wHigh = solidAt(o1 - ds);
      if (wLow === undefined || wHigh === undefined) continue;
      const ends = [
        { s: o0, dir: -1, w: wLow },
        { s: o1, dir: 1, w: wHigh },
      ].map(({ s, dir, w }) => {
        const bs = width(s);
        const start = s - dir * ds;
        const q = at(start, w);
        const o3 = to3(frame, q[0], q[1]);
        const d3 = norm(sub(to3(frame, tau[0] * dir, tau[1] * dir), frame.origin));
        const h = bvh.raycast(o3, d3, tol);
        const beyond = (h ? h.t : Infinity) - ds;
        // A root is where the strip is attached: material on both sides of it just past the end of its sides.
        // That decides root and tip, not how soon the material behind the end runs out (an arm on a thin base
        // has its root end running out that soon too).
        const past = s + dir * Math.min(0.25 * t, 0.1 * bs, 0.5) + dir * tol;
        const dw = bs / 2 + Math.min(0.25 * t, 0.1 * bs, 0.5) + tol;
        const root = inside(past, cMid + dw) && inside(past, cMid - dw);
        const tip = !root && beyond <= THRESHOLDS.tipRunout * bs + tol;
        return { s, dir, tip, root, beyond };
      });
      const tipEnd = ends.find((e) => e.tip);
      const rootEnd = ends.find((e) => e.root);
      if (!tipEnd || !rootEnd || tipEnd === rootEnd) continue;
      const dir = tipEnd.dir;
      const axis2: [number, number] = [tau[0] * dir, tau[1] * dir];
      const bRoot = width(rootEnd.s), bSide = width(tipEnd.s);
      // Parallel or narrowing toward the tip, to no less than a fifth of the root width.
      if (bSide > bRoot * 1.02 + tol || bSide < THRESHOLDS.minTipWidthRatio * bRoot * (1 - 1e-6)) continue;
      const sRoot = rootEnd.s * dir, sSide = tipEnd.s * dir;
      const st: Strip = {
        frame, w2, axis2, cMid, sRoot, sSide,
        sTip: sSide + Math.max(0, tipEnd.beyond),
        bRoot, db: (bSide - bRoot) / (sSide - sRoot),
        window: null,
      };
      const win = freeOnThreeSides(ctx, st, t);
      if (win === false) continue;
      st.window = win;
      out.push(st);
    }
  return out;
}

/**
 * An arm is free on three sides: over its length nothing lies beside either long side and nothing beyond the
 * tip, and its two side rails are material. A wall joined to its neighbours along its edges fails; so does a
 * "strip" spanning the gap between two teeth of a comb (its centre is air out to the tip). A gap on the centre
 * line closed at both ends is a through window, returned. Probes sit a small step off the arm's faces, never on
 * a face or an edge.
 */
function freeOnThreeSides(ctx: Ctx, st: Strip, t: number): Strip["window"] | false {
  const { bvh, tol } = ctx;
  const p3 = (s: number, w: number) => to3(st.frame, st.w2[0] * w + st.axis2[0] * s, st.w2[1] * w + st.axis2[1] * s);
  const inside = (s: number, w: number) => bvh.inside(p3(s, w));
  const ax3 = norm(sub(p3(1, 0), p3(0, 0)));
  const w3 = norm(sub(p3(0, 1), p3(0, 0)));
  const n3 = st.frame.n;
  const L = st.sSide - st.sRoot;
  const d = Math.max(3 * tol, Math.min(0.1 * t, 0.05 * st.bRoot, 0.2));
  /** Thickness across the mid-plane at (s, w): exits along +n and -n */
  const across = (s: number, w: number) => {
    const o = p3(s, w);
    const up = bvh.raycast(o, n3, tol), dn = bvh.raycast(o, scale(n3, -1), tol);
    return up && dn ? up.t + dn.t : Infinity;
  };
  // Gaps across the width at s: rays from just inside one side to the other. Returns the gaps (w ranges).
  const gapsAcross = (s: number, half: number): [number, number][] | null => {
    const out: [number, number][] = [];
    let w = st.cMid - half + d;
    const end = st.cMid + half - d;
    for (let k = 0; k < 4 && w < end; k++) {
      const h = bvh.raycast(p3(s, w), w3, 0);
      if (!h) return null;
      const a = w + h.t;
      if (a >= end - tol) return out;
      // From just past the boundary (in air) to the next material.
      const h2 = bvh.raycast(p3(s, a + tol), w3, 0);
      if (!h2) return null;
      out.push([a, a + tol + h2.t]);
      w = a + tol + h2.t + tol;
    }
    return null;
  };
  let windowAt: { s: number; gap: [number, number] } | null = null;
  let solidAfter = false;
  for (const f of [0.21, 0.37, 0.53, 0.67, 0.83, 0.94]) {
    const s = st.sRoot + f * L;
    if (s - st.sRoot < 0.5 * t) continue;
    const half = widthAt(st, s) / 2;
    // Nothing beside either side.
    if (inside(s, st.cMid + half + d) || inside(s, st.cMid - half - d)) return false;
    // The side rails are material, as thick as the arm: a wall joined to a neighbour along its edge is thicker
    // there (the neighbour runs on across the arm's thickness direction).
    if (!inside(s, st.cMid + half - d) || !inside(s, st.cMid - half + d)) return false;
    const tr1 = across(s, st.cMid + half - d), tr2 = across(s, st.cMid - half + d);
    if (!(Math.abs(tr1 - tr2) <= 0.2 * Math.min(tr1, tr2) + 2 * tol)) return false;
    const gaps = gapsAcross(s, half);
    if (gaps === null || gaps.length > 1) return false;
    if (!gaps.length) {
      const tc = across(s, st.cMid);
      if (!(Math.abs(tc - tr1) <= 0.2 * Math.min(tc, tr1) + 2 * tol)) return false;
      if (windowAt) solidAfter = true;
    } else {
      // A gap: allowed only as one window closed toward the tip and toward the root.
      if (windowAt && solidAfter) return false;
      if (!windowAt) windowAt = { s, gap: gaps[0] };
    }
  }
  const halfTip = widthAt(st, st.sSide) / 2;
  for (const w of [0, halfTip - d, -(halfTip - d)]) if (inside(st.sTip + d, st.cMid + w)) return false;
  if (!windowAt) return null;
  // The window must be closed at both ends along the centre line of the gap.
  const wc = (windowAt.gap[0] + windowAt.gap[1]) / 2;
  const o = p3(windowAt.s, wc);
  const fwd = bvh.raycast(o, ax3, 0), back = bvh.raycast(o, scale(ax3, -1), 0);
  if (!fwd || !back) return false;
  const s0 = windowAt.s - back.t, s1 = windowAt.s + fwd.t;
  if (!(s0 > st.sRoot + tol && s1 < st.sSide - tol)) return false;
  return { s0, s1, width: windowAt.gap[1] - windowAt.gap[0], w0: windowAt.gap[0] - st.cMid, w1: windowAt.gap[1] - st.cMid };
}

/**
 * Faces of a hook on one beam face: the faces reached from the beam face across shared edges whose vertices all
 * lie over the arm (past `hookFrom` of its length, within its width) and on or above that face. Material that
 * is not joined to the arm this way (the opposite wall, the other arm of a clip pair) is never part of a hook,
 * and the hook's height is its own protrusion beyond the beam face.
 */
function hookFaces(ctx: Ctx, beamFace: number, over: (p: Vec3) => boolean, height: (p: Vec3) => number, tolH: number): { faces: number[]; verts: number[]; H: number } {
  const { m, topo } = ctx;
  const ok = new Map<number, boolean>();
  const fits = (fi: number) => {
    let r = ok.get(fi);
    if (r === undefined) {
      r = m.faces[fi].verts.length > 0 && m.faces[fi].verts.every((v) => {
        const p = vertex(m, v);
        return over(p) && height(p) >= -tolH;
      });
      ok.set(fi, r);
    }
    return r;
  };
  const seen = new Set<number>([beamFace]);
  const queue: number[] = [];
  for (const nb of topo.faceNeighbours.get(beamFace) ?? []) if (!seen.has(nb) && fits(nb)) {
    seen.add(nb);
    queue.push(nb);
  }
  for (let i = 0; i < queue.length; i++)
    for (const nb of topo.faceNeighbours.get(queue[i]) ?? []) if (!seen.has(nb) && fits(nb)) {
      seen.add(nb);
      queue.push(nb);
    }
  ctx.budget.tick(queue.length + 1);
  let H = 0;
  const verts: number[] = [];
  const vs = new Set<number>();
  for (const fi of queue)
    for (const v of m.faces[fi].verts) {
      if (vs.has(v)) continue;
      vs.add(v);
      const h = height(vertex(m, v));
      if (h > tolH) {
        verts.push(v);
        H = Math.max(H, h);
      }
    }
  const faces = H > 0 ? queue.filter((fi) => m.faces[fi].verts.some((v) => height(vertex(m, v)) > tolH)) : [];
  return { faces: faces.sort((x, y) => x - y), verts: verts.sort((x, y) => x - y), H };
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

function measureCantilever(ctx: Ctx, st: Strip, pair: Pair, fa: PlaneFit, fb: PlaneFit, rootFound = false): Omit<CantileverFeature, "id"> | null {
  const { m, bvh, fits, tol } = ctx;
  const { frame } = st;
  const n = frame.n;
  const dir3 = (v: [number, number]) => norm(sub(to3(frame, v[0], v[1]), frame.origin));
  const axis = dir3(st.axis2);
  const wdir = dir3(st.w2);
  // 2D point (s along axis2, w along w2 from the centre line) -> 3D on the mid-plane
  const at = (s: number, w: number): Vec3 => to3(frame, st.w2[0] * (st.cMid + w) + st.axis2[0] * s, st.w2[1] * (st.cMid + w) + st.axis2[1] * s);
  const root3 = at(st.sRoot, 0);
  const Lb = st.sTip - st.sRoot;
  const b = st.bRoot;
  /** Width at distance s from the root */
  const bAt = (s: number) => widthAt(st, st.sRoot + s);
  const t0 = pair.t;
  if (Lb < THRESHOLDS.minLengthOverT * t0 * (1 - 1e-6) || Lb < THRESHOLDS.minLengthOverWidth * b * (1 - 1e-6)) return null;

  // Where to measure thickness across the arm at s: the centre line, or the middle of a side rail beside a window.
  const win = st.window ? { s0: st.window.s0 - st.sRoot, s1: st.window.s1 - st.sRoot, width: st.window.width, w0: st.window.w0, w1: st.window.w1 } : null;
  // Beside a window, the middle of the wider side rail.
  const probeW = (s: number) => {
    if (!win || s <= win.s0 - tol || s >= win.s1 + tol) return 0;
    const half = bAt(s) / 2;
    return win.w0 + half >= half - win.w1 ? (win.w0 - half) / 2 : (win.w1 + half) / 2;
  };
  const thick = (s: number) => {
    const p = at(st.sRoot + s, probeW(s));
    const up = bvh.raycast(p, n, tol);
    const dn = bvh.raycast(p, scale(n, -1), tol);
    return up && dn ? up.t + dn.t : Infinity;
  };
  const mid = thick(0.3 * Lb);
  if (!(mid >= 0.4 * t0 && mid <= 1.6 * t0)) return null;
  // This arm's own two broad faces (a mid-plane slice is shared by every arm in that plane, and the pair that
  // led to it belongs to one of them): the faces the thickness rays leave through, part way along.
  const ownFaces = (() => {
    const p = at(st.sRoot + 0.3 * Lb, probeW(0.3 * Lb));
    const up = bvh.raycast(p, n, tol), dn = bvh.raycast(p, scale(n, -1), tol);
    if (!up || !dn) return null;
    const fu = m.triFace[up.tri], fd = m.triFace[dn.tri];
    const pu = fits[fu], pd = fits[fd];
    if (pu.kind !== "plane" || pd.kind !== "plane") return null;
    return [[fu, pu], [fd, pd]] as [number, PlaneFit][];
  })();
  if (!ownFaces) return null;
  [fa, fb] = [ownFaces[0][1], ownFaces[1][1]];

  // The root across the width (RC19). The strip's root is where its straight sides end; on a curved wall (an arm
  // standing on a tube) the root line across the width is not straight, and the free length is shortest where the
  // wall is highest. Along each broad face, just outside it, a ray from part way up toward the root finds the wall at
  // five points across the width; where they differ by more than ROOT_SPREAD of the length, the root is moved to
  // the highest of them, so the length, the strain (which is highest for the shortest free length), the profile and
  // the wall behind the root are read from there. A root fillet or a flat wall gives the same hit across the width.
  if (!rootFound) {
    const sFrom = Math.min(0.3 * Lb, 2.5 * t0, THRESHOLDS.hookFrom * Lb * 0.9);
    const dW = Math.max(3 * tol, 0.05 * b), dOff = Math.max(3 * tol, 0.05 * t0);
    let lo = Infinity, hi = -Infinity;
    for (const [, face] of ownFaces) {
      const dir = norm(sub(scale(axis, -1), scale(face.normal, dot(scale(axis, -1), face.normal))));
      for (const w of [-(b / 2 - dW), -b / 4, 0, b / 4, b / 2 - dW]) {
        if (win && win.s0 <= sFrom + tol && w >= win.w0 - dW && w <= win.w1 + dW) continue;
        const q = at(st.sRoot + sFrom, w);
        const o = madd(q, face.normal, face.d - dot(face.normal, q) + dOff);
        const h = bvh.raycast(o, dir, 0, sFrom + 0.5 * Lb);
        if (!h) continue;
        const sHit = sFrom - h.t * dot(dir, scale(axis, -1));
        lo = Math.min(lo, sHit);
        hi = Math.max(hi, sHit);
      }
    }
    if (hi - lo > Math.max(3 * tol, DEFINITIONS.rootSpread * Lb) && hi > 0 && hi < 0.5 * Lb)
      return measureCantilever(ctx, { ...st, sRoot: st.sRoot + hi }, pair, fa, fb, true);
  }

  const local = (p: Vec3) => {
    const d = sub(p, root3);
    return { s: dot(d, axis), w: dot(d, wdir), h: dot(d, n) };
  };
  const tolW = Math.max(tol * 5, 0.02 * b);
  const tolH = Math.max(tol * 5, 0.02 * t0);

  // Hook: on either beam face, the material joined to that face over the arm and standing proud of it.
  type HookSide = { H: number; crestS: number; startS: number; verts: number[]; faces: number[]; face: PlaneFit };
  const sides: HookSide[] = [];
  const over = (p: Vec3) => {
    const l = local(p);
    return l.s >= THRESHOLDS.hookFrom * Lb - tolW && l.s <= Lb + 2 * t0 && Math.abs(l.w) <= b / 2 + tolW;
  };
  for (const [fi, face] of ownFaces) {
    const height = (p: Vec3) => dot(face.normal, p) - face.d;
    const hk = hookFaces(ctx, fi, over, height, tolH);
    if (!hk.faces.length) continue;
    const crestTol = Math.max(tolH, 0.01 * hk.H);
    let crestS = Infinity, startS = Infinity;
    for (const v of hk.verts) {
      const p = vertex(m, v);
      const l = local(p);
      startS = Math.min(startS, l.s);
      if (height(p) >= hk.H - crestTol) crestS = Math.min(crestS, l.s);
    }
    sides.push({ H: hk.H, crestS, startS, verts: hk.verts, faces: hk.faces, face });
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
    let hookStartS = Infinity;
    for (const fi of hookSide.faces) {
      const f = m.faces[fi];
      const fit = fits[fi];
      // The hook starts where its faces leave the beam face, including vertices at beam level.
      for (const v of f.verts) hookStartS = Math.min(hookStartS, along(vertex(m, v)));
      if (fit.kind !== "plane") continue;
      const na = dot(fit.normal, beamAxis), nn = dot(fit.normal, hn);
      if (na > 0.05 && nn > 0.05) {
        const a = (Math.atan2(na, nn) * 180) / Math.PI;
        if (!lead || f.area > lead.area) lead = { a, area: f.area };
      } else if (na < -0.05) {
        const a = (Math.atan2(-na, nn) * 180) / Math.PI;
        if (!ret || f.area > ret.area) ret = { a, area: f.area };
      }
    }
    const leadA = lead as { a: number } | null, retA = ret as { a: number } | null;
    if (hookStartS < hookSide.startS) hookSide.startS = hookStartS;
    hook = { height: r4(hookSide.H), leadAngleDeg: leadA ? round(leadA.a, 2) : null, returnAngleDeg: retA ? round(retA.a, 2) : null };
  }

  // Thickness along the beam, past the root and short of the hook, fitted with a line (9 stations).
  const sA0 = 0.05 * Lb + tol;
  const sB = (hookSide ? Math.min(hookSide.startS, L) : Lb) - 0.05 * Lb;
  const measure = (sA: number) => {
    const out: [number, number][] = [];
    const K = 9;
    for (let k = 0; k < K; k++) {
      const s = sB > sA ? sA + ((sB - sA) * k) / (K - 1) : Math.max(sA, 0.5 * Lb);
      const tt = thick(s);
      if (Number.isFinite(tt)) out.push([s, tt]);
      if (!(sB > sA)) break;
    }
    return out;
  };
  const fitLine = (pts: [number, number][]) => {
    const ms = pts.reduce((a, x) => a + x[0], 0) / pts.length;
    const mt = pts.reduce((a, x) => a + x[1], 0) / pts.length;
    const sxx = pts.reduce((a, x) => a + (x[0] - ms) ** 2, 0);
    const slope = sxx > 1e-12 ? pts.reduce((a, x) => a + (x[0] - ms) * (x[1] - mt), 0) / sxx : 0;
    return (s: number) => mt + slope * (s - ms);
  };
  let stations = measure(sA0);
  if (!stations.length) return null;
  let tAt = fitLine(stations);

  // Root fillet: a concave partial cylinder along the width at the root, lying within its radius outside one of
  // the two beam faces (each face on its own, so a thickness taper does not hide it).
  let rootRadius: number | null = null;
  let rMax = -Infinity;
  for (const fi of ctx.fillets) rMax = Math.max(rMax, (fits[fi] as CylinderFit).radius);
  const tRoot0 = Math.max(t0, tAt(0));
  const rootFaces = !ctx.fillets.length
    ? []
    : nearby(ctx, [
        { n: axis, lo: dot(root3, axis) - tol * 5, hi: dot(root3, axis) + rMax + tol * 5 },
        { n: wdir, lo: dot(root3, wdir) - (b / 2 + tolW), hi: dot(root3, wdir) + b / 2 + tolW },
        { n, lo: dot(root3, n) - (tRoot0 + rMax + tolW), hi: dot(root3, n) + tRoot0 + rMax + tolW },
      ]).faces;
  for (const fi of rootFaces) {
    const fit = fits[fi];
    if (fit.kind !== "cylinder" || !fit.concave || fit.coverage > 0.5) continue;
    if (Math.abs(dot(fit.axis, wdir)) < 0.98) continue;
    const r = fit.radius;
    // The root line is square to the arm's axis on its mid-plane. A face tilted from the axis by a thickness taper
    // meets the root that much sooner or later at its own distance from the mid-plane, so the window along the axis
    // widens by that offset (geometry, nothing tuned; zero for a face parallel to the axis).
    const outside = (face: PlaneFit) => {
      const a = Math.min(0.9, Math.abs(dot(axis, face.normal)));
      const slack = tol * 5 + (tRoot0 / 2 + r) * (a / Math.sqrt(1 - a * a));
      return m.faces[fi].verts.every((v) => {
        const p = vertex(m, v);
        const l = local(p);
        const d = dot(face.normal, p) - face.d;
        return l.s >= -slack && l.s <= r + slack && Math.abs(l.w) <= b / 2 + tolW && d >= -tolW && d <= r + tolW;
      });
    };
    if ((outside(fa) || outside(fb)) && (rootRadius == null || r < rootRadius)) rootRadius = r;
  }
  if (rootRadius != null) {
    // Measure past the fillet too.
    const again = measure(Math.max(sA0, rootRadius + tol));
    if (again.length) {
      stations = again;
      tAt = fitLine(stations);
    }
  }

  // In-wall: the wall the arm is cut from lies close across the gap on both sides: a sheet in the arm's own plane
  // (both of its faces along n within about a thickness of the arm's mid-plane). A perpendicular wall nearby, such
  // as the side of a box the arm stands in, is not.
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
  const across = (sign: 1 | -1) => sheetAcross(madd(at(st.sRoot + sMid, 0), wdir, sign * (bAt(sMid) / 2 + tol * 2)), scale(wdir, sign));
  // A U-slot closes round the tip as well: the same wall lies across the gap beyond the free end. Sides alone are
  // not enough (pins or teeth in a row have coplanar material beside them too).
  const inWall = across(1) && across(-1) && sheetAcross(at(st.sTip + tol * 2, 0), axis);

  const tRoot = tAt(0);
  // The definitions are applied to the values as reported (4 decimals), so a part made exactly to a limit reads the
  // same in every pose.
  const Lr = r4(L), br = r4(b), tr = r4(tRoot);
  // Thickness of the wall the arm stands on, along the arm's axis behind the root (for the sink-mark rule). Null for
  // a tab cut in a wall, and where the material behind the root runs on for more than 20 arm thicknesses (a block).
  let baseThickness: number | null = null;
  if (!inWall) {
    const back = scale(beamAxis, -1);
    const h = bvh.raycast(madd(root3, back, tol * 2), back, 0, 20 * tRoot);
    if (h) baseThickness = h.t + tol * 2;
  }
  // A hook-less plate no longer than half its width is a rib (DEFINITIONS): not reported here.
  if (!hook && Lr <= DEFINITIONS.ribMaxLengthOverWidth * br) return null;
  const form: CantileverFeature["form"] = hook ? "snap-arm" : Lr >= DEFINITIONS.fingerMinLengthOverWidth * br && Lr >= DEFINITIONS.fingerMinLengthOverT * tr ? "spring-finger" : "plate";
  const doubts: string[] = [];
  if (hook) {
    if (Lr < DEFINITIONS.clearMinLengthOverT * tr) doubts.push(`short against its thickness (L/t ${round(Lr / tr, 2)}, under ${DEFINITIONS.clearMinLengthOverT})`);
    if (Lr < DEFINITIONS.clearMinLengthOverWidth * br) doubts.push(`a wide short plate (L/b ${round(Lr / br, 2)}, under ${DEFINITIONS.clearMinLengthOverWidth})`);
    if (hook.leadAngleDeg == null || hook.leadAngleDeg > DEFINITIONS.rampMaxDeg) doubts.push("no lead-in ramp: the hook is a square lip, which may be a stop or a shelf rather than a catch");
  } else doubts.push("no hook: nothing shows that it deflects to assemble");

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
      return l.s >= -tol * 5 && l.s <= Lb + 2 * t0 && Math.abs(l.w) <= bAt(Math.max(0, l.s)) / 2 + tolW + (l.s < rr + tol ? rr : 0) && hs <= tHalf + hookH + rr + tolW && hs >= -(tHalf + rr + tolW);
    });
    if (inside) faceIds.push(f.faceId);
  }

  // Profile: 9 stations from the root to the load point; measured thickness where it was measured, else the fit.
  const sMeasA = stations[0][0], sMeasB = stations[stations.length - 1][0];
  const profile: NonNullable<CantileverFeature["profile"]> = [];
  for (let k = 0; k <= 8; k++) {
    const s = (L * k) / 8;
    const tm = s >= sMeasA - tol && s <= sMeasB + tol ? thick(s) : NaN;
    profile.push({ s: r4(s), thickness: r4(Number.isFinite(tm) && Math.abs(tm - tAt(s)) <= 0.1 * tAt(s) ? tm : tAt(s)), width: r4(bAt(s)) });
  }
  const narrowing = st.db < -1e-9 && bAt(L) < b * 0.995;

  return {
    type: "cantilever",
    length: r4(L),
    width: r4(b),
    thicknessRoot: r4(tRoot),
    thicknessTip: r4(tAt(L)),
    rootCenter: roundVec(root3),
    tipCenter: roundVec(madd(root3, beamAxis, L)),
    axis: roundVec(beamAxis, 6),
    bendNormal: roundVec(bendNormal, 6),
    inWall,
    rootRadius: rootRadius == null ? null : r4(rootRadius),
    hook,
    faceIds,
    ...(narrowing ? { widthTip: r4(bAt(L)) } : {}),
    window: win ? { start: r4(win.s0), length: r4(win.s1 - win.s0), width: r4(win.width) } : null,
    profile,
    form,
    baseThickness: baseThickness == null ? null : r4(baseThickness),
    certainty: doubts.length ? "doubtful" : "clear",
    doubts,
  };
}
