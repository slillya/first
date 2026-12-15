// Synthetic population and biased collections for the acceptance test of package 99 (plan section 9.8, last
// paragraph). Pure and seeded. The population, the routes and the planted biases are fixed here, before any coverage
// is looked at; tests/counts-simulation.test.ts only chooses the grid and the number of collections.
//
// Population (one per scenario: true share pi, within-origin correlation rho):
//   target stratum: 4000 origins plus one prolific "flood" origin; origin o has n_o = 1 + floor(exp(0.8 + Z)) designs
//     (Z standard normal, capped at 150), and a probability p_o that a design contains the key, drawn from
//     Beta(pi (1 - rho) / rho, (1 - pi)(1 - rho) / rho) so that the correlation of two designs of one origin is rho
//     (p_o = pi when rho = 0). A design with the key has 1 + Poisson(3) holes on 1 to 3 parts; each hole's value
//     (depth over diameter) is 2.0 + a_o + b_d + e, a_o ~ N(0, 0.5 sqrt(rho)), b_d ~ N(0, 0.5 sqrt(1 - rho)), e ~ N(0, 0.1).
//     The flood origin has 300 designs, every one with the key (p = 1). It is a member of the population.
//   other stratum: 1000 origins, true share pi / 4, same law (a second stratum that a stratified query must leave out).
//   Truth: theta = mean over the target origins of their share of designs with the key, over all their designs; a
//   percentile is the origin-weighted percentile over all target designs with the key of the median hole value per design.
//
// Collection (one per seed): browsing samples m target origins and ceil(m / 2) other-stratum origins uniformly without
// replacement, and each of their designs with probability 0.7 (at least one); 30% of collected designs are reposted in
// 1 to 4 further files. With plants on, these are added, each with a known effect on the raw count:
//   flood     the flood origin floods the collection with all 300 designs, each in 3 near-copy files;
//   500 holes one browsed design with the key gets a further part with 500 holes;
//   search    150 target designs with the key are found by searching for the key;
//   catalogue a catalogue of 120 sizes, one of them the key;
//   feedback  the owner's registry, 40 designs of which 31 have the key, and 25 copies changed from them, all with the
//             key, collected again by browsing a site that reposted them (marked as changed from the owner's parts).
// With plants off, the flood origin is an ordinary member and is sampled like any other.
// Limit measurements (outside the one-origin guarantee) use makePopulation's flood option: two flooding origins, or a
// flooding origin whose designs never have the key (share 0) against a common key.
// Review scenarios (collect's extra options): the flooding author recorded under several origin names, linked into one
// group or not; origins that entered through a search for the key and were then crawled, with the entry recorded or
// not; and heavy-tailed origin sizes (discrete Pareto, n = ceil(1 / U) capped at 1000, half the origins of size 1).
// Every collection's origin table records the route by which each origin first came in.
import { buildIndex, percentile, proportion } from "./estimator";
import { makeRng, median, normalQuantile, tQuantile, weightedQuantile, wilson } from "./stats";
import type { CollectedDesign, CollectedOrigin, Collection, Route, Sighting, Stratum } from "./types";

export const SIM_KEY = "thread-internal/UNC/0.250-20";
export const TARGET: Stratum = { sourceClass: "hobby", process: "cnc-router", domain: "furniture", unitSystem: "inch", decade: "2010s" };
export const OTHER: Stratum = { sourceClass: "industry", process: "cnc-mill", domain: "machinery", unitSystem: "metric", decade: "2010s" };
export const SIM_QS = [0.1, 0.5, 0.9] as const;

interface PopDesign {
  id: string;
  has: boolean;
  parts: number;
  /** Values of the holes of the key, part by part. */
  holes: number[][];
  mu: number;
}
interface PopOrigin {
  id: string;
  designs: PopDesign[];
}
export interface Population {
  pi: number;
  rho: number;
  target: PopOrigin[];
  other: PopOrigin[];
  /** The flooding origins (one unless the flood option asks for more); all are members of the population. */
  floods: PopOrigin[];
  truth: { proportion: number; quantiles: number[] };
}

type Rng = () => number;
function normal(r: Rng): number {
  let u = 0;
  while (u === 0) u = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}
function gamma(r: Rng, shape: number): number {
  if (shape < 1) return gamma(r, shape + 1) * Math.pow(r() || 1e-300, 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normal(r);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = r();
    if (Math.log(u || 1e-300) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}
function beta(r: Rng, a: number, b: number): number {
  const x = gamma(r, a);
  const y = gamma(r, b);
  return x + y > 0 ? x / (x + y) : r() < a / (a + b) ? 1 : 0;
}
function poisson(r: Rng, lambda: number): number {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = r();
  while (p > L) {
    k++;
    p *= r();
  }
  return k;
}

export type Sizes = "lognormal" | "pareto";
function makeOrigin(r: Rng, id: string, pi: number, rho: number, n?: number, p?: number, sizes: Sizes = "lognormal"): PopOrigin {
  const size = n ?? (sizes === "pareto" ? Math.min(1000, Math.ceil(1 / (1 - r()))) : Math.min(150, 1 + Math.floor(Math.exp(0.8 + normal(r)))));
  const po = p ?? (rho === 0 ? pi : beta(r, (pi * (1 - rho)) / rho, ((1 - pi) * (1 - rho)) / rho));
  const a = 0.5 * Math.sqrt(rho) * normal(r);
  const designs: PopDesign[] = [];
  for (let i = 0; i < size; i++) {
    const has = r() < po;
    const parts = 1 + Math.floor(r() * 3);
    const mu = 2.0 + a + 0.5 * Math.sqrt(1 - rho) * normal(r);
    const holes: number[][] = Array.from({ length: parts }, () => []);
    if (has) {
      const h = 1 + poisson(r, 3);
      for (let j = 0; j < h; j++) holes[Math.floor(r() * parts)].push(mu + 0.1 * normal(r));
    }
    designs.push({ id: `${id}/d${i}`, has, parts, holes, mu });
  }
  return { id, designs };
}

const designValue = (d: PopDesign) => median(d.holes.flat());

export function makePopulation(pi: number, rho: number, seed: number, nOrigins = 4000, flood = { count: 1, share: 1 }, sizes: Sizes = "lognormal"): Population {
  const r = makeRng(seed);
  const target: PopOrigin[] = [];
  for (let i = 0; i < nOrigins; i++) target.push(makeOrigin(r, `t${i}`, pi, rho, undefined, undefined, sizes));
  const floods = [makeOrigin(r, "flood", pi, rho, 300, flood.share)];
  target.push(floods[0]);
  const other: PopOrigin[] = [];
  for (let i = 0; i < 1000; i++) other.push(makeOrigin(r, `x${i}`, pi / 4, rho));
  for (let i = 1; i < flood.count; i++) {
    const f = makeOrigin(r, `flood${i + 1}`, pi, rho, 300, flood.share);
    floods.push(f);
    target.push(f);
  }
  let s = 0;
  const vals: number[] = [];
  const ws: number[] = [];
  for (const o of target) {
    const withKey = o.designs.filter((d) => d.has);
    s += withKey.length / o.designs.length;
    for (const d of withKey) {
      vals.push(designValue(d));
      ws.push(1 / withKey.length);
    }
  }
  const quantiles = SIM_QS.map((q) => (vals.length ? weightedQuantile(vals, ws, q) : NaN));
  return { pi, rho, target, other, floods, truth: { proportion: s / target.length, quantiles } };
}

export interface Raw {
  /** Every sighting row of the key, as a plain tally would count it. */
  sightings: number;
  /** Sighting rows of the key from the browsed sample alone, reposts folded (what the plants add to). */
  sightingsBrowsedFolded: number;
  /** Files containing the key over all files, pooled, every file a model (today's bundle statistic). */
  fileShare: number;
  files: number;
}

export const PLANTS = ["flood", "holes500", "search", "catalogue", "feedback"] as const;
export type Plant = (typeof PLANTS)[number];

export interface CollectExtra {
  /** The flooding author's designs are recorded under this many origin names (default 1). */
  floodNames?: number;
  /** Link those names into one group (CollectedOrigin.group). Default false. */
  linkFloodNames?: boolean;
  /** This many further origins enter through a search for the key (a design with the key found, its origin then
   * crawled: the other designs kept with probability 0.7 and marked browse). Default 0. */
  searchEntered?: number;
  /** Record such origins' entry as the search (true, default) or as browsing (false: the old behaviour). */
  recordEntry?: boolean;
}

/** One collection. plants: true for all five, false for none, or a list (to show one bias at a time). */
export function collect(pop: Population, m: number, plants: boolean | readonly Plant[], seed: number, extra: CollectExtra = {}): { collection: Collection; raw: Raw } {
  const entries = new Map<string, CollectedOrigin>();
  const enter = (origin: string, entry: Route, group?: string) => {
    if (!entries.has(origin)) entries.set(origin, { origin, entry, ...(group !== undefined ? { group } : {}) });
  };
  const on = new Set<Plant>(plants === true ? PLANTS : plants === false ? [] : plants);
  const r = makeRng(seed);
  const designs: CollectedDesign[] = [];
  const sightings: Sighting[] = [];
  const index = new Map<string, CollectedDesign>();
  let files = 0;
  let filesWithKey = 0;
  let browsedFolded = 0;
  const browse: Route = { kind: "browse" };
  const emit = (o: string, d: PopDesign, stratum: Stratum, route: Route, copies: number, ownerDerived = false, extra?: number[][]) => {
    enter(o, route);
    let cd = index.get(d.id);
    if (!cd) {
      cd = { design: d.id, origin: o, stratum, routes: [route], ...(ownerDerived ? { ownerDerived } : {}) };
      index.set(d.id, cd);
      designs.push(cd);
    } else if (!cd.routes.some((x) => JSON.stringify(x) === JSON.stringify(route))) cd.routes.push(route);
    const holes = extra ? [...d.holes, ...extra] : d.holes;
    for (let c = 0; c < copies; c++) {
      files++;
      const item = `${d.id}#${route.kind}${c}`;
      if (holes.some((h) => h.length)) filesWithKey++;
      holes.forEach((h, p) => {
        for (const v of h) sightings.push({ key: SIM_KEY, part: `${d.id}/p${p}`, design: d.id, origin: o, route, stratum, value: v, item, ...(ownerDerived ? { ownerDerived } : {}) });
      });
    }
  };
  const pick = <T>(xs: readonly T[], k: number): T[] => {
    const a = [...xs];
    for (let i = 0; i < k && i < a.length; i++) {
      const j = i + Math.floor(r() * (a.length - i));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a.slice(0, k);
  };
  const browsed: { o: string; d: PopDesign }[] = [];
  const browseOrigins = (pool: PopOrigin[], k: number, stratum: Stratum) => {
    for (const o of pick(pool, k)) {
      let got = o.designs.filter(() => r() < 0.7);
      if (got.length === 0) got = [o.designs[Math.floor(r() * o.designs.length)]];
      for (const d of got) {
        const copies = r() < 0.3 ? 2 + Math.floor(r() * 4) : 1;
        emit(o.id, d, stratum, browse, copies);
        if (stratum === TARGET) {
          browsed.push({ o: o.id, d });
          browsedFolded += d.holes.flat().length;
        }
      }
    }
  };
  const isFlood = (o: PopOrigin) => pop.floods.includes(o);
  const pool = on.has("flood") ? pop.target.filter((o) => !isFlood(o)) : pop.target;
  browseOrigins(pool, m, TARGET);
  browseOrigins(pop.other, Math.ceil(m / 2), OTHER);
  if (on.has("flood")) {
    const k = Math.max(1, extra.floodNames ?? 1);
    for (const f of pop.floods) {
      f.designs.forEach((d, i) => {
        const name = k === 1 ? f.id : `${f.id}~${Math.floor((i * k) / f.designs.length)}`;
        if (k > 1) enter(name, browse, extra.linkFloodNames ? f.id : undefined);
        emit(name, d, TARGET, browse, 3);
      });
    }
  }
  if ((extra.searchEntered ?? 0) > 0) {
    const search: Route = { kind: "search", searchedKey: SIM_KEY };
    const have = new Set(designs.map((d) => d.origin));
    const keyDesigns: { o: PopOrigin; d: PopDesign }[] = [];
    for (const o of pop.target) if (!isFlood(o)) for (const d of o.designs) if (d.has) keyDesigns.push({ o, d });
    let added = 0;
    for (let tries = 0; added < extra.searchEntered! && tries < 10000 && keyDesigns.length; tries++) {
      const hit = keyDesigns[Math.floor(r() * keyDesigns.length)];
      if (have.has(hit.o.id)) continue;
      have.add(hit.o.id);
      added++;
      enter(hit.o.id, extra.recordEntry === false ? browse : search);
      emit(hit.o.id, hit.d, TARGET, search, 1);
      for (const d of hit.o.designs) if (d !== hit.d && r() < 0.7) emit(hit.o.id, d, TARGET, browse, 1);
    }
  }
  {
    const withKey = browsed.filter((b) => b.d.has);
    if (on.has("holes500") && withKey.length) {
      const b = withKey[Math.floor(r() * withKey.length)];
      const big = Array.from({ length: 500 }, () => b.d.mu + 0.1 * normal(r));
      // a further part, seen in one file of the design
      emit(b.o, b.d, TARGET, browse, 0);
      files++;
      filesWithKey++;
      for (const v of big) sightings.push({ key: SIM_KEY, part: `${b.d.id}/p500`, design: b.d.id, origin: b.o, route: browse, stratum: TARGET, value: v, item: `${b.d.id}#big` });
    }
  }
  if (on.has("search")) {
    const candidates: { o: string; d: PopDesign }[] = [];
    for (const o of pop.target) if (!isFlood(o)) for (const d of o.designs) if (d.has) candidates.push({ o: o.id, d });
    const search: Route = { kind: "search", searchedKey: SIM_KEY };
    for (const c of pick(candidates, 150)) emit(c.o, c.d, TARGET, search, 1);
  }
  if (on.has("catalogue")) {
    const catalogue: Route = { kind: "catalogue" };
    for (let i = 0; i < 120; i++) {
      const has = i === 0;
      emit("catalogue", { id: `cat/s${i}`, has, parts: 1, holes: [has ? [2.0] : []], mu: 2 }, TARGET, catalogue, 1);
    }
  }
  if (on.has("feedback")) {
    const reg: Route = { kind: "owner-registry" };
    const ownerDesign = (id: string, has: boolean): PopDesign => {
      const mu = 1.5 + 0.1 * normal(r);
      return { id, has, parts: 1, holes: [has ? Array.from({ length: 4 }, () => mu + 0.05 * normal(r)) : []], mu };
    };
    for (let i = 0; i < 40; i++) emit("owner", ownerDesign(`own/d${i}`, i < 31), TARGET, reg, 1);
    for (let i = 0; i < 25; i++) emit("repost-site", ownerDesign(`own/d${i}-changed`, true), TARGET, browse, 1, true);
  }
  let rawSightings = 0;
  for (const s of sightings) if (s.key === SIM_KEY) rawSightings++;
  return {
    collection: { origins: [...entries.values()], designs, sightings },
    raw: { sightings: rawSightings, sightingsBrowsedFolded: browsedFolded, fileShare: filesWithKey / files, files },
  };
}

export interface CellResult {
  pi: number;
  rho: number;
  m: number;
  plants: boolean | readonly Plant[];
  collections: number;
  truth: number;
  /** Share of collections that gave a number (not "too few"). */
  reported: number;
  /** Coverage of the 95% interval, among collections that gave a number, for each proportion method. */
  /** robust: the reported (one-origin-robust) interval; allOrigins: the corrected interval from all origins alone. */
  coverage: { robust: number; allOrigins: number; kishWilson: number; originWilson: number };
  meanEstimate: number;
  meanWidth: number;
  /** Mean over collections of (reported width) / (all-origins width): the cost of the one-origin guarantee. */
  widthRatio: number;
  /** Percentile points given (not "too few", including the per-tail rule) and their coverage. */
  percentile: { q: number; truth: number; reported: number; woodruff: number; woodruffAllOrigins: number; bootstrap: number; widthRatio: number }[];
}

/** Coverage of the proportion and percentile intervals over many collections from one population. */
export function coverageCell(
  pop: Population, m: number, plants: boolean | readonly Plant[], collections: number, resamples: number, seed: number,
  opts: { percentiles?: boolean; extra?: CollectExtra } = {},
): CellResult {
  const z = normalQuantile(0.975);
  let rep = 0;
  let cCor = 0;
  let cAll = 0;
  let sumRatio = 0;
  let cKish = 0;
  let cOrig = 0;
  let sumEst = 0;
  let sumW = 0;
  const pq = SIM_QS.map(() => ({ rep: 0, w: 0, wa: 0, b: 0, ratio: 0 }));
  const width = (iv: [number, number]) => iv[1] - iv[0];
  const inside = (x: number, iv: [number, number]) => iv[0] <= x && x <= iv[1];
  for (let k = 0; k < collections; k++) {
    const { collection } = collect(pop, m, plants, seed + 7919 * k, opts.extra);
    const idx = buildIndex(collection);
    const st = proportion(idx, SIM_KEY, TARGET);
    if (st.figure.verdict === "estimate") {
      rep++;
      const p = st.figure.estimate;
      sumEst += p;
      sumW += st.figure.interval[1] - st.figure.interval[0];
      if (inside(pop.truth.proportion, st.figure.interval)) cCor++;
      if (inside(pop.truth.proportion, st.figure.intervalAllOrigins)) cAll++;
      sumRatio += width(st.figure.interval) / width(st.figure.intervalAllOrigins);
      if (inside(pop.truth.proportion, wilson(p, st.essKish, z))) cKish++;
      if (inside(pop.truth.proportion, wilson(p, st.sample.origins, tQuantile(0.975, st.sample.origins - 1)))) cOrig++;
    }
    if (opts.percentiles === false) continue;
    const w = percentile(idx, SIM_KEY, TARGET, SIM_QS, { method: "woodruff" });
    if (w.figure.verdict === "estimate") {
      const b = percentile(idx, SIM_KEY, TARGET, SIM_QS, { method: "bootstrap-origins", resamples, seed: seed + k });
      w.figure.points.forEach((pt, i) => {
        const bp = b.figure.verdict === "estimate" ? b.figure.points[i] : undefined;
        if (pt.verdict !== "estimate" || bp?.verdict !== "estimate") return;
        pq[i].rep++;
        if (inside(pop.truth.quantiles[i], pt.interval)) pq[i].w++;
        if (inside(pop.truth.quantiles[i], pt.intervalAllOrigins)) pq[i].wa++;
        pq[i].ratio += width(pt.intervalAllOrigins) > 0 ? width(pt.interval) / width(pt.intervalAllOrigins) : 1;
        if (inside(pop.truth.quantiles[i], bp.interval)) pq[i].b++;
      });
    }
  }
  const frac = (a: number, b: number) => (b ? a / b : NaN);
  return {
    pi: pop.pi, rho: pop.rho, m, plants, collections, truth: pop.truth.proportion, reported: rep / collections,
    coverage: { robust: frac(cCor, rep), allOrigins: frac(cAll, rep), kishWilson: frac(cKish, rep), originWilson: frac(cOrig, rep) },
    meanEstimate: frac(sumEst, rep), meanWidth: frac(sumW, rep), widthRatio: frac(sumRatio, rep),
    percentile: SIM_QS.map((q, i) => ({
      q, truth: pop.truth.quantiles[i], reported: pq[i].rep / collections,
      woodruff: frac(pq[i].w, pq[i].rep), woodruffAllOrigins: frac(pq[i].wa, pq[i].rep), bootstrap: frac(pq[i].b, pq[i].rep), widthRatio: frac(pq[i].ratio, pq[i].rep),
    })),
  };
}

export interface SweepResult {
  pi: number;
  rho: number;
  m: number;
  plants: boolean | readonly Plant[];
  populations: number;
  collections: number;
  reported: number;
  /** Coverage of the reported interval and its Monte Carlo standard error sqrt(c (1 - c) / reported collections). */
  coverage: number;
  se: number;
  allOrigins: number;
  /** Mean (reported width) / (all-origins width), and mean (Korn-Graubard all-origins width) / (Wilson width on the
   * same effective size and t value): the cost of the one-origin union and of the change from Wilson. */
  unionRatio: number;
  kgOverWilson: number;
}

/** Proportion coverage with a fresh population for every few collections (populations x perPop collections), so that
 * the figure is not tied to one population draw; the truth is each population's own. */
export function sweepCell(
  pi: number, rho: number, m: number, plants: boolean | readonly Plant[], populations: number, perPop: number, seed: number,
  opts: { sizes?: Sizes; nOrigins?: number; extra?: CollectExtra } = {},
): SweepResult {
  const sizes = opts.sizes ?? "lognormal";
  const nOrigins = opts.nOrigins ?? 4000;
  let rep = 0;
  let cov = 0;
  let covAll = 0;
  let ur = 0;
  let kw = 0;
  const inside = (x: number, iv: [number, number]) => iv[0] <= x && x <= iv[1];
  for (let p = 0; p < populations; p++) {
    const pop = makePopulation(pi, rho, seed + 104729 * p, nOrigins, { count: 1, share: 1 }, sizes);
    for (let k = 0; k < perPop; k++) {
      const { collection } = collect(pop, m, plants, seed + 104729 * p + 7919 * (k + 1), opts.extra);
      const st = proportion(buildIndex(collection), SIM_KEY, TARGET);
      if (st.figure.verdict !== "estimate") continue;
      rep++;
      if (inside(pop.truth.proportion, st.figure.interval)) cov++;
      if (inside(pop.truth.proportion, st.figure.intervalAllOrigins)) covAll++;
      const wA = st.figure.intervalAllOrigins[1] - st.figure.intervalAllOrigins[0];
      ur += wA > 0 ? (st.figure.interval[1] - st.figure.interval[0]) / wA : 1;
      const w = wilson(st.figure.estimate, st.essUsed, tQuantile(0.975, st.sample.origins - 1));
      kw += w[1] - w[0] > 0 ? wA / (w[1] - w[0]) : 1;
    }
  }
  const c = rep ? cov / rep : NaN;
  return {
    pi, rho, m, plants, populations, collections: populations * perPop, reported: rep / (populations * perPop),
    coverage: c, se: rep ? Math.sqrt((c * (1 - c)) / rep) : NaN, allOrigins: rep ? covAll / rep : NaN,
    unionRatio: rep ? ur / rep : NaN, kgOverWilson: rep ? kw / rep : NaN,
  };
}
