// Seen-before counts that resist bias (plan section 9.8). Pure: plain data in, plain data out, no file or network
// access, deterministic for a given seed.
//
// ESTIMAND. For a key K and a stratum S, the population is the origins of S as they appear in what has been collected
// and could be collected by unselective routes. Origin o has designs D_o in S; y_d = 1 when design d contains K. The
// figure estimated is the origin-weighted share
//     theta = mean over origins o of  ybar_o,   ybar_o = (1 / |D_o|) sum_{d in D_o} y_d,
// which is what "a design votes once, an origin votes once" means: each origin's designs share one vote equally. A
// percentile is the q-quantile of the mixture in which every origin carries weight 1, split equally over its designs
// that contain K, of the per-design summary (median of the values measured on K's sightings in the design). Every figure
// is "of what has been collected": weighting cannot reach origins that no route collects.
//
// INTERVAL FOR A PROPORTION. Origins are the independent units, so the estimate thetaHat = mean_o z_o (z_o the share in
// the collected designs of origin o) is a mean of m independent values and its variance is estimated by
//     v = s^2 / m,   s^2 = sum_o (z_o - thetaHat)^2 / (m - 1)                     (between-origin variance).
// The plan's Kish size, nKish = (sum w)^2 / sum w^2 = m^2 / sum_o (1 / n_o) with w = 1 / n_o, is right only when designs
// of one origin are independent; with alike designs it is too large and a Wilson interval on it is too narrow. So the
// interval is a Wilson score interval on the design-effect-corrected size
//     nEff = min(nKish, thetaHat (1 - thetaHat) / v)                (= nKish / deff, deff floored at 1),
//     nEff = m                                       when thetaHat is 0 or 1 or v = 0 (one vote per origin: the
//                                                     conservative case, as if every origin were all-or-nothing),
// with the critical value of Student t on m - 1 degrees of freedom instead of the normal one, because v itself is
// estimated from m origins. Wilson keeps the interval inside [0, 1] and non-empty at 0 and 1. The simulation in
// tests/counts-simulation.test.ts measures its coverage against the plain-Kish Wilson interval and an origin-count Wilson.
//
// INTERVAL FOR A PERCENTILE. Default: Woodruff's method, the inversion of the score test for the distribution function.
// The true q-quantile xi satisfies F(xi) = q, and the share of designs at or below it, Fhat(xi), has variance close to
// q (1 - q) / nEff, so the set {x : |Fhat(x) - q| <= c sqrt(q (1 - q) / nEff)} covers xi with the stated probability.
// nEff is the corrected size above, computed from the origin shares z_o(xiHat) of designs at or below the estimate
// xiHat, and c is the same t value. With h = c sqrt(q (1 - q) / nEff), the interval is
//     [ smallest value whose weighted share reaches q - h,  smallest value whose weighted share exceeds q + h ),
// reported as those two design values (the smallest or the largest value seen when q - h <= 0 or q + h >= 1).
// The plan's bootstrap over origins (resample m origins with replacement, keep all their designs, percentile interval
// of B recomputed quantiles) is available as method "bootstrap-origins"; the simulation reports both. The bootstrap
// under-covers the 10th and 90th percentiles at 30 origins (about 0.75 to 0.86), so it is not the default.
// A percentile point is given only when min(q, 1 - q) x origins >= 2.5 (thresholds.minOriginsPerTail): with alike
// designs inside an origin, the 10th and 90th percentiles of 10 to 20 origins covered only 0.69 to 0.89.
import { kishEss, makeRng, median, tQuantile, weightedQuantileSorted, wilson } from "./stats";
import {
  STRATUM_FIELDS, TOO_FEW,
  type Collection, type CollectedDesign, type Counts, type EstimatorOptions, type Excluded, type Exclusions, type FramedCount,
  type OwnerCount, type PercentileMethod, type PercentilePoint, type PercentileStat, type ProportionStat, type RateResult, type Route, type Sighting,
  type SourceMix, type Stratum, type StratumField, type StratumFilter, type Thresholds,
} from "./types";

export const DEFAULT_THRESHOLDS: Readonly<Required<Thresholds>> = Object.freeze({ minDesigns: 30, minOrigins: 10, minOriginsPerTail: 2.5 });

interface KeyTally {
  sightings: number;
  parts: Set<string>;
  values: number[];
}
/** Per part, per file: the raw sightings before reposts are folded. */
type RawTally = Map<string, Map<string, { n: number; values: number[] }>>;
interface DesignEntry {
  design: string;
  origin: string;
  stratum: Stratum;
  routes: Route[];
  ownerDerived: boolean;
  byKey: Map<string, KeyTally>;
}
export interface CountIndex {
  readonly designs: readonly DesignEntry[];
  readonly options: Readonly<Required<EstimatorOptions>>;
}

const routeId = (r: Route) => (r.kind === "search" ? `search:${r.searchedKey}` : r.kind);
const sameStratum = (a: Stratum, b: Stratum) => STRATUM_FIELDS.every((f) => a[f] === b[f]);

function addRoute(routes: Route[], r: Route) {
  if (!routes.some((x) => routeId(x) === routeId(r))) routes.push(r);
}

/** Derive the design table from sightings, for a collection in which every design has at least one sighting.
 * Throws when one design is given two origins or two strata: that must be resolved upstream. */
export function designsFromSightings(sightings: readonly Sighting[]): CollectedDesign[] {
  const out = new Map<string, CollectedDesign>();
  for (const s of sightings) {
    const d = out.get(s.design);
    if (!d) {
      out.set(s.design, { design: s.design, origin: s.origin, stratum: { ...s.stratum }, routes: [s.route], ownerDerived: !!s.ownerDerived });
      continue;
    }
    if (d.origin !== s.origin) throw new Error(`design ${s.design} has two origins (${d.origin}, ${s.origin}); assign one upstream`);
    if (!sameStratum(d.stratum, s.stratum)) throw new Error(`design ${s.design} has two strata; assign one upstream`);
    addRoute(d.routes, s.route);
    if (s.ownerDerived) d.ownerDerived = true;
  }
  return [...out.values()];
}

/** Index a collection once; every statistic is then a pass over the index. */
export function buildIndex(collection: Collection, options: EstimatorOptions = {}): CountIndex {
  const thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
  if (!(thresholds.minOrigins >= 2 && thresholds.minDesigns >= thresholds.minOrigins)) {
    throw new Error("thresholds need at least 2 origins and at least as many designs as origins");
  }
  const level = options.level ?? 0.95;
  if (!(level > 0 && level < 1)) throw new Error(`level must be in (0, 1), got ${level}`);
  const opts: Required<EstimatorOptions> = { thresholds: { minOriginsPerTail: DEFAULT_THRESHOLDS.minOriginsPerTail, ...thresholds }, level, excludeSearchedForOtherKeys: options.excludeSearchedForOtherKeys ?? true };
  const byId = new Map<string, DesignEntry>();
  for (const d of collection.designs) {
    if (byId.has(d.design)) throw new Error(`design ${d.design} listed twice`);
    if (d.routes.length === 0) throw new Error(`design ${d.design} has no route`);
    const routes: Route[] = [];
    for (const r of d.routes) addRoute(routes, r);
    byId.set(d.design, { design: d.design, origin: d.origin, stratum: { ...d.stratum }, routes, ownerDerived: !!d.ownerDerived, byKey: new Map() });
  }
  const raw = new Map<DesignEntry, Map<string, RawTally>>();
  for (const s of collection.sightings) {
    const d = byId.get(s.design);
    if (!d) throw new Error(`sighting of ${s.key} names design ${s.design}, which is not in the design table`);
    if (d.origin !== s.origin) throw new Error(`sighting in design ${s.design} names origin ${s.origin}, the design table ${d.origin}`);
    if (!sameStratum(d.stratum, s.stratum)) throw new Error(`sighting in design ${s.design} names another stratum than the design table`);
    if (s.value !== undefined && !Number.isFinite(s.value)) throw new Error(`sighting in design ${s.design} has a value that is not a number`);
    addRoute(d.routes, s.route);
    if (s.ownerDerived) d.ownerDerived = true;
    let byKey = raw.get(d);
    if (!byKey) raw.set(d, (byKey = new Map()));
    let parts = byKey.get(s.key);
    if (!parts) byKey.set(s.key, (parts = new Map()));
    let items = parts.get(s.part);
    if (!items) parts.set(s.part, (items = new Map()));
    const itemId = s.item ?? "";
    let it = items.get(itemId);
    if (!it) items.set(itemId, (it = { n: 0, values: [] }));
    it.n++;
    if (s.value !== undefined) it.values.push(s.value);
  }
  // Fold reposts: for each part, the file with the most sightings of the key (the first such file on a tie).
  for (const [d, byKey] of raw) {
    for (const [key, parts] of byKey) {
      const t: KeyTally = { sightings: 0, parts: new Set(), values: [] };
      for (const [part, items] of parts) {
        let best: { n: number; values: number[] } | undefined;
        for (const it of items.values()) if (!best || it.n > best.n) best = it;
        t.sightings += best!.n;
        t.parts.add(part);
        for (const v of best!.values) t.values.push(v);
      }
      d.byKey.set(key, t);
    }
  }
  return { designs: [...byId.values()], options: opts };
}

type Klass = "included" | "owner" | "catalogue" | "searchedForThisKey" | "searchedForOtherKeys";

/** Which rule, if any, sets a design aside for the key. Owner first (the system's own output never counts as collected),
 * then catalogue (a listing is never use, whatever else found it), then search: a design is left out when every route
 * that found it was a search; it stays when any unselective route found it too. */
function classify(d: DesignEntry, key: string, excludeOther: boolean): Klass {
  if (d.ownerDerived || d.routes.some((r) => r.kind === "owner-registry")) return "owner";
  if (d.routes.some((r) => r.kind === "catalogue")) return "catalogue";
  if (d.routes.every((r) => r.kind === "search")) {
    if (d.routes.some((r) => r.kind === "search" && r.searchedKey === key)) return "searchedForThisKey";
    if (excludeOther) return "searchedForOtherKeys";
  }
  return "included";
}

function matches(s: Stratum, f: StratumFilter): boolean {
  for (const k of STRATUM_FIELDS) if (f[k] !== undefined && f[k] !== s[k]) return false;
  return true;
}
const pooledFields = (f: StratumFilter): StratumField[] => STRATUM_FIELDS.filter((k) => f[k] === undefined);

function stratumLabel(f: StratumFilter): string {
  const pooled = pooledFields(f);
  const fixed = STRATUM_FIELDS.filter((k) => f[k] !== undefined).map((k) => `${k} ${f[k]}`);
  if (pooled.length === 0) return `stratum ${fixed.join(", ")}`;
  return `pooled over ${pooled.join(", ")}${fixed.length ? `, within ${fixed.join(", ")}` : ""}`;
}

interface Split {
  sample: DesignEntry[];
  excluded: Exclusions;
  listedInCatalogues: number;
}
function split(index: CountIndex, key: string, filter: StratumFilter): Split {
  const blank = (): Excluded => ({ designs: 0, designsWithKey: 0, sightings: 0 });
  const excluded: Exclusions = { searchedForThisKey: blank(), searchedForOtherKeys: blank(), catalogue: blank(), owner: blank() };
  const sample: DesignEntry[] = [];
  for (const d of index.designs) {
    if (!matches(d.stratum, filter)) continue;
    const k = classify(d, key, index.options.excludeSearchedForOtherKeys);
    if (k === "included") {
      sample.push(d);
      continue;
    }
    const t = d.byKey.get(key);
    excluded[k].designs++;
    if (t) {
      excluded[k].designsWithKey++;
      excluded[k].sightings += t.sightings;
    }
  }
  return { sample, excluded, listedInCatalogues: excluded.catalogue.designsWithKey };
}

function keyCounts(designs: readonly DesignEntry[], key: string): Counts {
  let sightings = 0;
  let n = 0;
  const parts = new Set<string>();
  const origins = new Set<string>();
  for (const d of designs) {
    const t = d.byKey.get(key);
    if (!t) continue;
    n++;
    sightings += t.sightings;
    for (const p of t.parts) parts.add(p);
    origins.add(d.origin);
  }
  return { sightings, parts: parts.size, designs: n, origins: origins.size };
}

/** Designs grouped by origin, in first-seen order. */
function byOrigin(designs: readonly DesignEntry[]): Map<string, number[]> {
  const m = new Map<string, number[]>();
  designs.forEach((d, i) => {
    const g = m.get(d.origin);
    if (g) g.push(i);
    else m.set(d.origin, [i]);
  });
  return m;
}

function sourceMix(designs: readonly DesignEntry[], filter: StratumFilter): SourceMix {
  const groups = byOrigin(designs);
  const weight = new Map<DesignEntry, number>();
  for (const g of groups.values()) for (const i of g) weight.set(designs[i], 1 / g.length);
  const fields = new Set<StratumField>(["sourceClass", ...pooledFields(filter)]);
  const mix: SourceMix = {};
  for (const f of STRATUM_FIELDS) {
    if (!fields.has(f)) continue;
    const rows: Record<string, { designs: number; origins: number; weightShare: number }> = {};
    const originSets = new Map<string, Set<string>>();
    for (const d of designs) {
      const v = d.stratum[f];
      const r = (rows[v] ??= { designs: 0, origins: 0, weightShare: 0 });
      r.designs++;
      r.weightShare += weight.get(d)! / groups.size;
      let s = originSets.get(v);
      if (!s) originSets.set(v, (s = new Set()));
      s.add(d.origin);
    }
    for (const [v, s] of originSets) rows[v].origins = s.size;
    mix[f] = rows;
  }
  return mix;
}

/** Between-origin variance of the origin means z_o, divided by m: the variance of their plain mean. */
function clusterVariance(z: readonly number[]): { mean: number; v: number } {
  const m = z.length;
  let mean = 0;
  for (const x of z) mean += x;
  mean /= m;
  let ss = 0;
  for (const x of z) ss += (x - mean) * (x - mean);
  return { mean, v: m > 1 ? ss / (m - 1) / m : Infinity };
}

/** Effective size for the corrected Wilson interval (see the header): nKish / deff with deff >= 1; m at the edges. */
function correctedSize(p: number, v: number, nKish: number, m: number): number {
  if (p <= 0 || p >= 1 || !(v > 0) || !Number.isFinite(v)) return m;
  return Math.min(nKish, (p * (1 - p)) / v);
}

const fmt = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : String(x));
const pct = (x: number) => `${Math.round(x * 100)}%`;

function mixWords(mix: SourceMix): string {
  const rows = mix.sourceClass ?? {};
  return Object.entries(rows)
    .sort((a, b) => b[1].weightShare - a[1].weightShare || (a[0] < b[0] ? -1 : 1))
    .map(([v, r]) => `${v} ${pct(r.weightShare)}`)
    .join(", ");
}
function exclusionWords(e: Exclusions): string {
  const parts: string[] = [];
  if (e.searchedForThisKey.designs) parts.push(`${e.searchedForThisKey.designs} designs found by searching for this key`);
  if (e.searchedForOtherKeys.designs) parts.push(`${e.searchedForOtherKeys.designs} found only by searches for other keys`);
  if (e.catalogue.designs) parts.push(`${e.catalogue.designs} catalogue entries`);
  if (e.owner.designs) parts.push(`${e.owner.designs} of your own parts or copies changed from them`);
  return parts.length ? ` Left out: ${parts.join("; ")}.` : "";
}
const tooFewWords = (have: { designs: number; origins: number }, t: Thresholds) =>
  `${TOO_FEW} (${have.designs} designs from ${have.origins} origins; a figure needs ${t.minDesigns} designs from ${t.minOrigins} origins)`;

/** Origin-weighted share of designs in the stratum that contain the key, of what has been collected. */
export function proportion(index: CountIndex, key: string, filter: StratumFilter = {}): ProportionStat {
  const { thresholds: t, level } = index.options;
  const { sample, excluded, listedInCatalogues } = split(index, key, filter);
  const counts = keyCounts(sample, key);
  const groups = byOrigin(sample);
  const m = groups.size;
  const z: number[] = [];
  const w: number[] = [];
  for (const g of groups.values()) {
    let k = 0;
    for (const i of g) {
      if (sample[i].byKey.has(key)) k++;
      w.push(1 / g.length);
    }
    z.push(k / g.length);
  }
  const essKish = kishEss(w);
  const have = { designs: sample.length, origins: m };
  const where = stratumLabel(filter);
  const mix = sourceMix(sample, filter);
  const common = { kind: "proportion" as const, key, stratum: { ...filter }, pooledOver: pooledFields(filter), counts, sample: have, essKish, excluded, mix, listedInCatalogues };
  const listed = listedInCatalogues ? ` Listed in ${listedInCatalogues} catalogue entries: it exists as a standard size (not counted as use).` : "";
  if (sample.length < t.minDesigns || m < t.minOrigins || m < 2) {
    return {
      ...common, essUsed: 0, figure: { verdict: TOO_FEW, need: { ...t }, have },
      wording: `${key}, of what has been collected (${where}): ${tooFewWords(have, t)}.${exclusionWords(excluded)}${listed}`,
    };
  }
  const { mean: p, v } = clusterVariance(z);
  const essUsed = correctedSize(p, v, essKish, m);
  const c = tQuantile((1 + level) / 2, m - 1);
  const interval = wilson(p, essUsed, c);
  return {
    ...common, essUsed, figure: { verdict: "estimate", level, estimate: p, interval },
    wording:
      `${key}, of what has been collected (${where}): in ${counts.designs} of ${sample.length} designs from ${m} origins; ` +
      `share with each origin voting once ${fmt(p)} (${pct(level)} interval ${fmt(interval[0])} to ${fmt(interval[1])}, effective sample size ${fmt(essUsed, 1)}). ` +
      `Sources: ${mixWords(mix)}.${exclusionWords(excluded)}${listed}`,
  };
}

export interface PercentileOptions {
  /** "value": median of the values measured on the key's sightings in each design; "perDesign": sightings per design. */
  of?: "value" | "perDesign";
  method?: PercentileMethod;
  /** Bootstrap resamples (method "bootstrap-origins"). Default 1000. */
  resamples?: number;
  /** Seed of the bootstrap. Default 1. */
  seed?: number;
}

/** Origin-weighted percentiles across designs that contain the key, of what has been collected. */
export function percentile(index: CountIndex, key: string, filter: StratumFilter, qs: readonly number[], options: PercentileOptions = {}): PercentileStat {
  const { thresholds: t, level } = index.options;
  const of = options.of ?? "value";
  const method = options.method ?? "woodruff";
  for (const q of qs) if (!(q > 0 && q < 1)) throw new Error(`percentile q must be in (0, 1), got ${q}`);
  const { sample: all, excluded } = split(index, key, filter);
  const sample: DesignEntry[] = [];
  const val: number[] = [];
  for (const d of all) {
    const tl = d.byKey.get(key);
    if (!tl) continue;
    if (of === "value") {
      if (tl.values.length === 0) continue;
      val.push(median(tl.values));
    } else val.push(tl.sightings);
    sample.push(d);
  }
  const counts = keyCounts(sample, key);
  const groups = byOrigin(sample);
  const m = groups.size;
  const originOf = new Int32Array(sample.length);
  const size: number[] = [];
  let gi = 0;
  for (const g of groups.values()) {
    for (const i of g) originOf[i] = gi;
    size.push(g.length);
    gi++;
  }
  // Sorted once; every quantile below is a pass over this order.
  const order = sample.map((_, i) => i).sort((a, b) => val[a] - val[b] || a - b);
  const sv = Float64Array.from(order, (i) => val[i]);
  const so = Int32Array.from(order, (i) => originOf[i]);
  const sw = Float64Array.from(order, (i) => 1 / size[originOf[i]]);
  const essKish = kishEss(Array.from(sw));
  const have = { designs: sample.length, origins: m };
  const where = stratumLabel(filter);
  const mix = sourceMix(sample, filter);
  const what = of === "value" ? "value per design" : "sightings per design";
  const common = { kind: "percentile" as const, of, method, key, stratum: { ...filter }, pooledOver: pooledFields(filter), counts, sample: have, essKish, excluded, mix };
  if (sample.length < t.minDesigns || m < t.minOrigins || m < 2) {
    return { ...common, essUsed: 0, figure: { verdict: TOO_FEW, need: { ...t }, have }, wording: `${key}, ${what}, of what has been collected (${where}): ${tooFewWords(have, t)}.${exclusionWords(excluded)}` };
  }
  const c = tQuantile((1 + level) / 2, m - 1);
  // Woodruff: score-test acceptance region of the distribution function around q, mapped back through the values.
  const woodruff = (q: number, xi: number) => {
    const below = new Float64Array(m);
    for (let j = 0; j < sv.length && sv[j] <= xi; j++) below[so[j]] += 1;
    const z = Array.from(below, (b, o) => b / size[o]);
    const { v } = clusterVariance(z);
    const n = correctedSize(q, v, essKish, m);
    return { n, h: c * Math.sqrt((q * (1 - q)) / n) };
  };
  let total = 0;
  for (const x of sw) total += x;
  const firstAbove = (u: number) => {
    let cum = 0;
    for (let j = 0; j < sv.length; j++) {
      cum += sw[j];
      if (cum > u * total * (1 + 1e-12)) return sv[j];
    }
    return sv[sv.length - 1];
  };
  const estimates = qs.map((q) => weightedQuantileSorted(sv, sw, q));
  let intervals: [number, number][];
  if (method === "woodruff") {
    intervals = qs.map((q, i) => {
      const { h } = woodruff(q, estimates[i]);
      return [q - h > 0 ? weightedQuantileSorted(sv, sw, q - h) : sv[0], q + h < 1 ? firstAbove(q + h) : sv[sv.length - 1]];
    });
  } else {
    const B = options.resamples ?? 1000;
    const rng = makeRng(options.seed ?? 1);
    const boots = qs.map(() => new Float64Array(B));
    const cnt = new Float64Array(m);
    const bw = new Float64Array(sv.length);
    for (let b = 0; b < B; b++) {
      cnt.fill(0);
      for (let k = 0; k < m; k++) cnt[Math.floor(rng() * m)] += 1;
      for (let j = 0; j < sv.length; j++) bw[j] = cnt[so[j]] * sw[j];
      qs.forEach((q, i) => (boots[i][b] = weightedQuantileSorted(sv, bw, q)));
    }
    const a = (1 - level) / 2;
    intervals = boots.map((bs) => {
      const s = Array.from(bs).sort((x, y) => x - y);
      const pick = (p: number) => s[Math.min(B - 1, Math.max(0, Math.ceil(p * B) - 1))];
      return [pick(a), pick(1 - a)];
    });
  }
  const essUsed = woodruff(0.5, weightedQuantileSorted(sv, sw, 0.5)).n;
  const perTail = t.minOriginsPerTail ?? DEFAULT_THRESHOLDS.minOriginsPerTail;
  const points: PercentilePoint[] = qs.map((q, i) =>
    Math.min(q, 1 - q) * m >= perTail - 1e-9
      ? { q, verdict: "estimate", estimate: estimates[i], interval: intervals[i] }
      : { q, verdict: TOO_FEW, needOrigins: Math.ceil(perTail / Math.min(q, 1 - q) - 1e-9) },
  );
  const pts = points
    .map((p) => `${Math.round(p.q * 100)}th percentile ` + (p.verdict === "estimate" ? `${fmt(p.estimate)} (${fmt(p.interval[0])} to ${fmt(p.interval[1])})` : `${TOO_FEW} (needs ${p.needOrigins} origins)`))
    .join("; ");
  return {
    ...common, essUsed, figure: { verdict: "estimate", level, points },
    wording:
      `${key}, ${what} across ${sample.length} designs from ${m} origins with each origin voting once, of what has been collected (${where}): ` +
      `${pts}; ${pct(level)} intervals. Sources: ${mixWords(mix)}.${exclusionWords(excluded)}`,
  };
}

/** The owner's own parts: registry designs and copies changed from them. A count, not an estimate. */
export function ownerCount(index: CountIndex, key: string, filter: StratumFilter = {}): OwnerCount {
  const own = index.designs.filter((d) => matches(d.stratum, filter) && classify(d, key, false) === "owner");
  const c = keyCounts(own, key);
  return {
    key, designsWithKey: c.designs, designs: own.length, parts: c.parts, sightings: c.sightings,
    wording: `${key}, in your parts: ${c.designs} of ${own.length} designs (a count of your registry and copies changed from it, not an estimate).`,
  };
}

/** A rate (for example failures per exposed part) only when both counts are declared to come from the same frame;
 * otherwise the bare count, worded as exactly that. The interval treats the exposed units as independent trials. */
export function rate(numerator: FramedCount, denominator: FramedCount, level = 0.95): RateResult {
  const bare = (reason: string): RateResult => ({ verdict: "count only", count: numerator.count, reason, wording: `Seen in ${numerator.count} ${numerator.what}. No rate: ${reason}.` });
  if (!numerator.frame || !denominator.frame || numerator.frame !== denominator.frame) {
    return bare(`the ${numerator.what} and the ${denominator.what} are not declared to come from the same frame`);
  }
  const n = denominator.count;
  const k = numerator.count;
  if (!(Number.isInteger(n) && Number.isInteger(k) && n > 0 && k >= 0 && k <= n)) {
    return bare(`the counts (${k} of ${n}) are not a whole number of ${numerator.what} out of a larger whole number of ${denominator.what}`);
  }
  const interval = wilson(k / n, n, tQuantile((1 + level) / 2, 1e6));
  return {
    verdict: "rate", rate: k / n, interval, level, numerator: { ...numerator }, denominator: { ...denominator },
    wording: `${k} ${numerator.what} per ${n} ${denominator.what} in frame ${numerator.frame}: ${fmt(k / n)} (${pct(level)} interval ${fmt(interval[0])} to ${fmt(interval[1])}).`,
  };
}
