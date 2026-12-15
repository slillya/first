// Seen-before counts that resist bias (plan section 9.8). Pure: plain data in, plain data out, no file or network
// access, deterministic for a given seed and independent of the order of the input rows.
//
// ESTIMAND. For a key K and a stratum S, the units that vote are the origins of S as recorded (author or organisation;
// a design with no known author counts under its source site, as one origin), with origins linked into one group
// (one author under several names) counting as one. Unit u has designs D_u in S; y_d = 1 when design d contains K.
// The figure is the average over units of their share of designs with K,
//     theta = mean over units u of  ybar_u,   ybar_u = (1 / |D_u|) sum_{d in D_u} y_d,
// worded "on average an origin has it in X of its designs", shown beside "k of m origins use it at all". It differs
// from the share of all designs and from the share of origins using K at all whenever large origins use K more or
// less than small ones. A percentile is the q-quantile of the mixture in which every unit carries weight 1, split
// equally over its designs that contain K, of the per-design summary (median of the values measured on K's sightings
// in the design). Every figure is "of what has been collected": weighting cannot reach origins no route collects.
//
// INTERVAL FOR A PROPORTION. Units are the independent draws, so thetaHat = mean_u z_u (z_u the share in the collected
// designs of unit u) is a mean of m independent values, with variance estimated by
//     v = s^2 / m,   s^2 = sum_u (z_u - thetaHat)^2 / (m - 1)                     (between-unit variance).
// The plan's Kish size, nKish = (sum w)^2 / sum w^2 = m^2 / sum_u (1 / n_u) with w = 1 / n_u, is right only when designs
// of one unit are independent; with alike designs it is too large. The effective size is
//     nEff = min(nKish, thetaHat (1 - thetaHat) / v)                (= nKish / deff, deff floored at 1),
//     nEff = m        when thetaHat is 0 or 1 or v = 0 (one vote per unit, as if every unit were all-or-nothing),
// and the interval is Korn and Graubard's (stats.ts kornGraubard): Clopper-Pearson limits at x = p nStar on
// nStar = nEff (z / t)^2, t on m - 1 degrees of freedom. An earlier Wilson interval on nEff covered only about 0.90
// for rare keys held all-or-nothing by one or two units: its lower end is too high there.
//
// INTERVAL FOR A PERCENTILE. Default: Woodruff's method, the inversion of the score test for the distribution function.
// The true q-quantile xi satisfies F(xi) = q, and Fhat(xi) has variance close to q (1 - q) / nEff, so the set
// {x : |Fhat(x) - q| <= c sqrt(q (1 - q) / nEff)} covers xi with the stated probability. nEff is the corrected size
// above from the unit shares z_u(xiHat) of designs at or below the estimate, and c the same t value. With
// h = c sqrt(q (1 - q) / nEff) the interval is
//     [ smallest value whose weighted share reaches q - h,  smallest value whose weighted share exceeds q + h ),
// reported as those two design values (the smallest or largest value seen when q - h <= 0 or q + h >= 1). The plan's
// bootstrap over origins is available as method "bootstrap-origins"; it under-covers the 10th and 90th percentiles
// (about 0.75 to 0.86 at 30 origins) and is not widened for one origin, so it is not the default.
//
// ONE-ORIGIN-ROBUST INTERVAL (proportion and Woodruff percentile). A unit collected because of what it holds (a flood
// of one author's parts) still carries one vote in m and can shift a share by about 1/m, more than the interval's width
// for a rare key. The interval reported is the union of the all-units interval and the intervals with each single
// unit left out: it holds even if any one unit, as recorded, is unrepresentative. An author recorded under several
// origin names that are not linked counts as several units and is not allowed for (a review measured coverage 0.44 at
// three names, 0.00 at five); possiblyOneAuthor reports candidate links. The estimate stays the all-units estimate and
// "too few" is judged on the full sample only. Both leave-one-out unions are exact, at any number of units.
//
// QUESTIONED DESIGNS (round 6, specification section 11). A design marked questioned (CollectedDesign.questioned) is one
// whose independence the data leave open: a shape several unlinked origins hold, a fork owner's part. The figure, the
// interval, the counts and the sample rest on the certain designs only; an origin with no certain design is not in the
// sample. Each statistic also gives outer bounds: the lowest and the highest figure that any settlement of the questioned
// designs could give, each questioned design counted for its holder or not, an origin that exists only through questioned
// designs present or absent (proportionBounds and quantileBounds below). The build publishes a figure only when its bounds
// lie inside its interval (rows.ts gateOf).
//
// WHAT RESTS ON SIMULATION ONLY (tests/counts-simulation.test.ts), not on a derivation: the starting thresholds of
// 30 designs from 10 origins; nEff = m at shares 0 and 1; the 2.5 origins per tail of a percentile is derived (types.ts,
// Thresholds.minOriginsPerTail) and confirmed by simulation.
import { kishEss, kornGraubard, makeRng, median, tQuantile, weightedQuantileSorted } from "./stats";
import {
  STRATUM_FIELDS, TOO_FEW,
  type CollectedDesign, type CollectedOrigin, type Collection, type Counts, type EstimatorOptions, type Excluded, type Exclusions,
  type FramedCount, type Influence, type OwnerCount, type PercentileMethod, type PercentilePoint, type PercentileStat, type PossibleLink,
  type ProportionStat, type ChanceAllowance, type ChanceInput, type QuestionedReason, type QuestionedSummary, type RateResult, type RepostCandidate, type SearchSplit, type Route, type Sighting, type SourceMix, type StatSettings, type Stratum, type StratumField,
  type StratumFilter, type Thresholds,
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
  /** The voting unit, as a tagged key ("g:" + group id, else "o:" + origin name), so that a group id and an origin
   * name can never coincide. */
  unit: string;
  /** The unit as shown: the group id, else the origin name. */
  unitLabel: string;
  originKind?: "author" | "site";
  /** The origin's entry routes (a set, equal routes merged). */
  entries: Route[];
  /** Every entry route is a search: the origin counts as reached by a search for all its designs. */
  originSearchOnly: boolean;
  stratum: Stratum;
  routes: Route[];
  ownerDerived: boolean;
  /** Section 11: set when the design's independence is in question; it is then outside every figure. */
  questioned?: QuestionedReason;
  byKey: Map<string, KeyTally>;
}
export interface CountIndex {
  /** Sorted by design id, so that results do not depend on the order of the input rows. */
  readonly designs: readonly DesignEntry[];
  readonly options: Readonly<Required<EstimatorOptions>>;
  readonly linkedOrigins: boolean;
  /** Candidate same-author pairs (possiblyOneAuthor, computed once) that are neither reviewed nor in one group. */
  readonly openCandidates: readonly (readonly [string, string])[];
}

const routeId = (r: Route) => (r.kind === "search" ? `search:${r.searchedKey}` : r.kind);
const sameStratum = (a: Stratum, b: Stratum) => STRATUM_FIELDS.every((f) => a[f] === b[f]);
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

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
    if (d.origin !== s.origin) throw new Error(`design ${s.design} has two origins (${d.origin}, ${s.origin}); fold the repost into the original design upstream and assign one`);
    if (!sameStratum(d.stratum, s.stratum)) throw new Error(`design ${s.design} has two strata; assign one upstream`);
    addRoute(d.routes, s.route);
    if (s.ownerDerived) d.ownerDerived = true;
  }
  return [...out.values()].sort((a, b) => byText(a.design, b.design));
}

/** Index a collection once; every statistic is then a pass over the index. */
export function buildIndex(collection: Collection, options: EstimatorOptions = {}): CountIndex {
  const thresholds = { minOriginsPerTail: DEFAULT_THRESHOLDS.minOriginsPerTail, ...(options.thresholds ?? DEFAULT_THRESHOLDS) };
  if (!(thresholds.minOrigins >= 2 && thresholds.minDesigns >= thresholds.minOrigins)) {
    throw new Error("thresholds need at least 2 origins and at least as many designs as origins");
  }
  const level = options.level ?? 0.95;
  if (!(level > 0 && level < 1)) throw new Error(`level must be in (0, 1), got ${level}`);
  const reviewed = options.reviewedLinks ?? [];
  const opts: Required<EstimatorOptions> = { thresholds, level, excludeSearchedForOtherKeys: options.excludeSearchedForOtherKeys ?? true, reviewedLinks: reviewed.map((r) => ({ ...r })) };
  if (!Array.isArray(collection.origins)) throw new Error("the collection has no origin table: every origin needs its entry route");
  const origins = new Map<string, { o: CollectedOrigin; entries: Route[] }>();
  for (const o of collection.origins) {
    if (origins.has(o.origin)) throw new Error(`origin ${o.origin} listed twice`);
    if (o.entry !== undefined && o.entries !== undefined) throw new Error(`origin ${o.origin} gives both entry and entries; give one`);
    const given = o.entries !== undefined ? o.entries : o.entry !== undefined ? [o.entry] : [];
    if (!Array.isArray(given) || given.length === 0 || given.some((r) => !r || !r.kind)) throw new Error(`origin ${o.origin} has no entry route (give entry or a non-empty entries)`);
    const entries: Route[] = [];
    for (const r of given) addRoute(entries, r);
    origins.set(o.origin, { o, entries });
  }
  const byId = new Map<string, DesignEntry>();
  for (const d of collection.designs) {
    if (byId.has(d.design)) throw new Error(`design ${d.design} listed twice`);
    if (d.routes.length === 0) throw new Error(`design ${d.design} has no route`);
    const oe = origins.get(d.origin);
    if (!oe) throw new Error(`design ${d.design} names origin ${d.origin}, which has no entry route in the origin table`);
    const routes: Route[] = [];
    for (const r of d.routes) addRoute(routes, r);
    const g = oe.o.group;
    byId.set(d.design, {
      design: d.design, origin: d.origin, unit: g !== undefined ? `g:${g}` : `o:${d.origin}`, unitLabel: g ?? d.origin,
      ...(oe.o.kind ? { originKind: oe.o.kind } : {}), entries: oe.entries, originSearchOnly: oe.entries.every((r) => r.kind === "search"), stratum: { ...d.stratum }, routes, ownerDerived: !!d.ownerDerived, ...(d.questioned ? { questioned: d.questioned } : {}), byKey: new Map() });
  }
  const raw = new Map<DesignEntry, Map<string, RawTally>>();
  for (const s of collection.sightings) {
    const d = byId.get(s.design);
    if (!d) throw new Error(`sighting of ${s.key} names design ${s.design}, which is not in the design table`);
    if (d.origin !== s.origin) throw new Error(`sighting in design ${s.design} names origin ${s.origin}, the design table ${d.origin}; a design has one origin: fold the repost into the original design upstream`);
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
  // Fold reposts: for each part, the file with the most sightings of the key (on a tie, the first file id).
  for (const [d, byKey] of raw) {
    for (const [key, parts] of byKey) {
      const t: KeyTally = { sightings: 0, parts: new Set(), values: [] };
      for (const [part, items] of parts) {
        let best: { id: string; n: number; values: number[] } | undefined;
        for (const [id, it] of items) if (!best || it.n > best.n || (it.n === best.n && id < best.id)) best = { id, ...it };
        t.sightings += best!.n;
        t.parts.add(part);
        for (const v of best!.values) t.values.push(v);
      }
      d.byKey.set(key, t);
    }
  }
  const designs = [...byId.values()].sort((a, b) => byText(a.design, b.design));
  // Groups with at least two origin names are links; a lone origin under a group id is not.
  const members = new Map<string, number>();
  for (const { o } of origins.values()) if (o.group !== undefined) members.set(o.group, (members.get(o.group) ?? 0) + 1);
  const inOneGroup = (a: string, b: string) => {
    const ga = origins.get(a)?.o.group;
    return ga !== undefined && ga === origins.get(b)?.o.group;
  };
  const pairId = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
  const seen = new Set<string>();
  for (const r of reviewed) {
    if (r.decision !== "same-author" && r.decision !== "different") throw new Error(`reviewed link ${r.a} / ${r.b} has the decision ${String(r.decision)}; use "same-author" or "different"`);
    if (r.decision === "same-author" && !inOneGroup(r.a, r.b)) throw new Error(`origins ${r.a} and ${r.b} are decided to be one author but are not in one group; give them the same group id`);
    seen.add(pairId(r.a, r.b));
  }
  const open = new Map<string, [string, string]>();
  for (const l of possiblyOneAuthor(collection)) {
    const id = pairId(l.a, l.b);
    if (!seen.has(id) && !inOneGroup(l.a, l.b)) open.set(id, [l.a, l.b]);
  }
  return { designs, options: opts, linkedOrigins: [...members.values()].some((n) => n > 1), openCandidates: [...open.values()] };
}

type Klass = "included" | "owner" | "catalogue" | "searchedForThisKey" | "searchedForOtherKeys";

/** Which rule, if any, sets a design aside for the key, and whether the design was found by a search itself or only
 * crawled from an origin reached by a search. Owner first (the system's own output never counts as collected), then
 * catalogue (a listing is never use, whatever else found it), then search. An origin whose entry routes are all
 * searches is treated as found by those searches for every one of its designs, whatever routes the crawled designs
 * carry. An origin with some entry route that is not a search does nothing at origin level: a design is left out
 * when every route that found it was a search, and stays when any unselective route found it too. */
function classify(d: DesignEntry, key: string, excludeOther: boolean): { k: Klass; crawled: boolean } {
  if (d.ownerDerived || d.entries.some((r) => r.kind === "owner-registry") || d.routes.some((r) => r.kind === "owner-registry")) return { k: "owner", crawled: false };
  if (d.entries.some((r) => r.kind === "catalogue") || d.routes.some((r) => r.kind === "catalogue")) return { k: "catalogue", crawled: false };
  const own = d.routes.every((r) => r.kind === "search");
  const searchOnly: Route[] | null = d.originSearchOnly ? d.entries : own ? d.routes : null;
  if (searchOnly) {
    const crawled = d.originSearchOnly && !own;
    if (searchOnly.some((r) => r.kind === "search" && r.searchedKey === key)) return { k: "searchedForThisKey", crawled };
    if (excludeOther) return { k: "searchedForOtherKeys", crawled };
  }
  return { k: "included", crawled: false };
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
  /** Designs that pass the route rules but whose independence is questioned: outside the figure, inside the bounds. */
  questioned: DesignEntry[];
  excluded: Exclusions;
  listedInCatalogues: number;
  searchSplit: { thisKey: SearchSplit; otherKeys: SearchSplit };
}
function split(index: CountIndex, key: string, filter: StratumFilter): Split {
  const blank = (): Excluded => ({ designs: 0, designsWithKey: 0, sightings: 0 });
  const excluded: Exclusions = { searchedForThisKey: blank(), searchedForOtherKeys: blank(), catalogue: blank(), owner: blank() };
  const sample: DesignEntry[] = [];
  const questioned: DesignEntry[] = [];
  const searchSplit = { thisKey: { found: 0, crawled: 0 }, otherKeys: { found: 0, crawled: 0 } };
  for (const d of index.designs) {
    if (!matches(d.stratum, filter)) continue;
    const { k, crawled } = classify(d, key, index.options.excludeSearchedForOtherKeys);
    if (k === "searchedForThisKey") searchSplit.thisKey[crawled ? "crawled" : "found"]++;
    if (k === "searchedForOtherKeys") searchSplit.otherKeys[crawled ? "crawled" : "found"]++;
    if (k === "included") {
      (d.questioned ? questioned : sample).push(d);
      continue;
    }
    const t = d.byKey.get(key);
    excluded[k].designs++;
    if (t) {
      excluded[k].designsWithKey++;
      excluded[k].sightings += t.sightings;
    }
  }
  return { sample, questioned, excluded, listedInCatalogues: excluded.catalogue.designsWithKey, searchSplit };
}

/** The four counts; origins counts voting units (linked origins once). */
function keyCounts(designs: readonly DesignEntry[], key: string): Counts {
  let sightings = 0;
  let n = 0;
  const parts = new Set<string>();
  const units = new Set<string>();
  for (const d of designs) {
    const t = d.byKey.get(key);
    if (!t) continue;
    n++;
    sightings += t.sightings;
    for (const p of t.parts) parts.add(p);
    units.add(d.unit);
  }
  return { sightings, parts: parts.size, designs: n, origins: units.size };
}

/** Designs grouped by voting unit, units in order of their first design (designs are sorted by id). */
function byUnit(designs: readonly DesignEntry[]): Map<string, number[]> {
  const m = new Map<string, number[]>();
  designs.forEach((d, i) => {
    const g = m.get(d.unit);
    if (g) g.push(i);
    else m.set(d.unit, [i]);
  });
  return m;
}

function sourceMix(designs: readonly DesignEntry[], filter: StratumFilter): SourceMix {
  const groups = byUnit(designs);
  const weight = new Map<DesignEntry, number>();
  for (const g of groups.values()) for (const i of g) weight.set(designs[i], 1 / g.length);
  const fields = new Set<StratumField>(["sourceClass", ...pooledFields(filter)]);
  const mix: SourceMix = {};
  for (const f of STRATUM_FIELDS) {
    if (!fields.has(f)) continue;
    const rows: Record<string, { designs: number; origins: number; weightShare: number }> = {};
    const unitSets = new Map<string, Set<string>>();
    for (const d of designs) {
      const v = d.stratum[f];
      const r = (rows[v] ??= { designs: 0, origins: 0, weightShare: 0 });
      r.designs++;
      r.weightShare += weight.get(d)! / groups.size;
      let s = unitSets.get(v);
      if (!s) unitSets.set(v, (s = new Set()));
      s.add(d.unit);
    }
    for (const [v, s] of unitSets) rows[v].origins = s.size;
    mix[f] = rows;
  }
  return mix;
}

/** Effective size (see the header): nKish / deff with deff >= 1; m at the edges. */
function correctedSize(p: number, v: number, nKish: number, m: number): number {
  if (p <= 0 || p >= 1 || !(v > 0) || !Number.isFinite(v)) return m;
  return Math.min(nKish, (p * (1 - p)) / v);
}

const ONE_ORIGIN = "the interval allows for any one origin, as recorded, being unrepresentative, not for several; an author recorded under several origin names that are not linked counts as several and is not allowed for";
const LINKED = "Origins linked as one author count as one.";
const NO_AUTHOR = "Designs without a known author count under their source site, as one origin.";
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const nDesigns = (n: number) => plural(n, "design", "designs");
const fmt = (x: number, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : String(x));
const pct = (x: number) => `${Math.round(x * 100)}%`;
/** A share as a percentage, with two decimals below 1%. */
const share = (x: number) => `${(x * 100).toFixed(x > 0 && x < 0.01 ? 2 : 1)}%`;

function mixWords(mix: SourceMix): string {
  const rows = mix.sourceClass ?? {};
  return Object.entries(rows)
    .sort((a, b) => b[1].weightShare - a[1].weightShare || byText(a[0], b[0]))
    .map(([v, r]) => `${v} ${pct(r.weightShare)}`)
    .join(", ");
}
function exclusionWords(e: Exclusions, sp: { thisKey: SearchSplit; otherKeys: SearchSplit }): string {
  const parts: string[] = [];
  if (sp.thisKey.found) parts.push(`${nDesigns(sp.thisKey.found)} found by searching for this key`);
  if (sp.thisKey.crawled) parts.push(`${nDesigns(sp.thisKey.crawled)} crawled from an origin reached only by a search for this key`);
  if (sp.otherKeys.found) parts.push(`${sp.otherKeys.found} found only by searches for other keys`);
  if (sp.otherKeys.crawled) parts.push(`${sp.otherKeys.crawled} crawled from an origin reached only by searches for other keys`);
  if (e.catalogue.designs) parts.push(plural(e.catalogue.designs, "catalogue entry", "catalogue entries"));
  if (e.owner.designs) parts.push(`${e.owner.designs} of your own parts or copies changed from them`);
  return parts.length ? ` Left out: ${parts.join("; ")}.` : "";
}
/** The closing sentence when candidate same-author pairs voting here have not been looked at. */
const openWords = (n: number) =>
  n > 0 ? ` ${n} possible same-author ${n === 1 ? "pair has" : "pairs have"} not been reviewed; if they are one author the interval is too narrow.` : "";
/** Candidate pairs, both origins voting in this statistic, that nobody reviewed. */
function openLinks(index: CountIndex, designs: readonly DesignEntry[]): number {
  if (index.openCandidates.length === 0) return 0;
  const voting = new Set(designs.map((d) => d.origin));
  let n = 0;
  for (const [a, b] of index.openCandidates) if (voting.has(a) && voting.has(b)) n++;
  return n;
}
/** Section 11: the questioned designs of a statistic (after the route rules) and the units they belong to. */
function questionedSummary(sample: readonly DesignEntry[], questioned: readonly DesignEntry[], key: string): QuestionedSummary {
  const certain = new Set(sample.map((d) => d.unit));
  const units = new Set(questioned.map((d) => d.unit));
  let only = 0;
  for (const u of units) if (!certain.has(u)) only++;
  return { designs: questioned.length, designsWithKey: questioned.filter((d) => d.byKey.has(key)).length, origins: units.size, onlyQuestioned: only };
}

/**
 * Outer bounds of the proportion over every settlement of the questioned designs (section 11.3). Each questioned design is
 * counted for its holder or not, independently. A unit with c certain designs, cK of them with the key, and qK, qN
 * questioned designs with and without the key has a share between cK / (c + qN) (every questioned design without the key
 * counted, none with it) and (cK + qK) / (c + qK); both ends are reached. A unit with no certain design is absent or
 * present; present, its share is 0 only if it has a questioned design without the key and 1 only if it has one with the
 * key. With m certain units, L and H the sums of their lowest and highest shares, n0 the questioned-only units with a
 * design without the key and n1 those with one with the key, every settlement gives a figure in
 *     [ L / (m + n0),  (H + n1) / (m + n1) ]
 * (for fixed shares the mean is lowest with every unit that can be 0 present and highest with every unit that can be 1
 * present). The ends are reached when settlements of different designs are independent; when one design's settlement
 * fixes another's (a shape is one holder's, so it is not the others'), the true range is narrower: outer, as required.
 */
function proportionBounds(sample: readonly DesignEntry[], questioned: readonly DesignEntry[], key: string): [number, number] {
  const t = new Map<string, { c: number; cK: number; qK: number; qN: number }>();
  const get = (u: string) => t.get(u) ?? t.set(u, { c: 0, cK: 0, qK: 0, qN: 0 }).get(u)!;
  for (const d of sample) {
    const x = get(d.unit);
    x.c++;
    if (d.byKey.has(key)) x.cK++;
  }
  for (const d of questioned) {
    const x = get(d.unit);
    if (d.byKey.has(key)) x.qK++;
    else x.qN++;
  }
  let m = 0;
  let L = 0;
  let H = 0;
  let n0 = 0;
  let n1 = 0;
  for (const x of t.values()) {
    if (x.c > 0) {
      m++;
      L += x.cK / (x.c + x.qN);
      H += (x.cK + x.qK) / (x.c + x.qK);
    } else {
      if (x.qN > 0) n0++;
      if (x.qK > 0) n1++;
    }
  }
  return [L / (m + n0), (H + n1) / (m + n1)];
}

/**
 * Outer bounds of each q-quantile over every settlement of the questioned designs (section 11.3). The estimate is the
 * smallest x with F(x) >= q, F(x) = (1/M) sum_u F_u(x) over the M units with designs in the statistic, F_u(x) the share of
 * unit u's designs with a value <= x. For a unit with c certain designs (a of them <= x) and q questioned (b of them <= x),
 * any settlement gives F_u(x) between a / (c + q - b) and (a + b) / (c + b); a unit with no certain design is absent, or
 * present with F_u(x) = 1 (possible when b > 0) or 0 (possible when b < q). So every settlement has
 *     F-(x) = sum_u a/(c+q-b) / (m + n0(x))  <=  F(x)  <=  F+(x) = (sum_u (a+b)/(c+b) + n1(x)) / (m + n1(x)),
 * n1(x) the questioned-only units with a value <= x, n0(x) those with a value > x. Both are nondecreasing step functions,
 * so the q-quantile of every settlement lies between the smallest x with F+(x) >= q and the smallest x with F-(x) >= q.
 * One pass over the sorted values; the same tolerance as the estimate's own quantile.
 */
function quantileBounds(certain: readonly { u: string; v: number }[], questioned: readonly { u: string; v: number }[], qs: readonly number[]): [number, number][] {
  if (questioned.length === 0) return [];
  interface T { c: number; q: number; a: number; b: number; plus: number; minus: number }
  const units = new Map<string, T>();
  const get = (u: string) => units.get(u) ?? units.set(u, { c: 0, q: 0, a: 0, b: 0, plus: 0, minus: 0 }).get(u)!;
  for (const x of certain) get(x.u).c++;
  for (const x of questioned) get(x.u).q++;
  let m = 0;
  let n0 = 0;
  let n1 = 0;
  for (const t of units.values()) {
    if (t.c > 0) m++;
    else n0++;
  }
  const ev = [...certain.map((x) => ({ ...x, sure: true })), ...questioned.map((x) => ({ ...x, sure: false }))].sort((x, y) => x.v - y.v);
  let Sp = 0;
  let Sm = 0;
  const xs: number[] = [];
  const Fp: number[] = [];
  const Fm: number[] = [];
  for (let i = 0; i < ev.length; ) {
    const v = ev[i].v;
    for (; i < ev.length && ev[i].v === v; i++) {
      const t = units.get(ev[i].u)!;
      if (ev[i].sure) t.a++;
      else t.b++;
      if (t.c > 0) {
        Sp -= t.plus;
        Sm -= t.minus;
        t.plus = (t.a + t.b) / (t.c + t.b);
        t.minus = t.a / (t.c + t.q - t.b);
        Sp += t.plus;
        Sm += t.minus;
      } else {
        if (t.b === 1) n1++;
        if (t.b === t.q) n0--;
      }
    }
    xs.push(v);
    Fp.push((Sp + n1) / (m + n1));
    Fm.push(m + n0 > 0 ? Sm / (m + n0) : 1);
  }
  const first = (F: number[], q: number) => {
    const i = F.findIndex((f) => f >= q * (1 - 1e-12));
    return xs[i < 0 ? xs.length - 1 : i];
  };
  return qs.map((q) => [first(Fp, q), first(Fm, q)]);
}

const QUESTIONED = "it is not settled that they are independent designs of those origins (a shape other origins hold too, or a fork owner's part)";
/** The sentence about questioned designs (section 11), with the bounds when there is a figure. */
function questionedWords(s: QuestionedSummary, bounds: string | null): string {
  if (s.designs === 0) return "";
  const only = s.onlyQuestioned ? `; ${plural(s.onlyQuestioned, "origin has", "origins have")} no other design and ${s.onlyQuestioned === 1 ? "is" : "are"} not in the sample` : "";
  return ` Not counted: ${nDesigns(s.designs)} (${s.designsWithKey} with the key) of ${plural(s.origins, "origin", "origins")}, because ${QUESTIONED}${only}${bounds ? `; settled either way, ${bounds}` : ""}.`;
}

/** The sentence about sites, only when some voting origin is a site or says nothing of its kind. */
const noAuthorWords = (designs: readonly DesignEntry[]) => (designs.some((d) => d.originKind !== "author") ? ` ${NO_AUTHOR}` : "");
const tooFewWords = (have: { designs: number; origins: number }, t: Thresholds) =>
  `${TOO_FEW} (${nDesigns(have.designs)} from ${plural(have.origins, "origin", "origins")}; a figure needs ${t.minDesigns} designs from ${t.minOrigins} origins)`;
const originWords = (sample: { origins: number; originNames: number }) =>
  plural(sample.origins, "origin", "origins") + (sample.originNames !== sample.origins ? ` (${sample.originNames} origin names, linked as one author where known)` : "");

function settingsOf(index: CountIndex): StatSettings {
  const o = index.options;
  return { level: o.level, thresholds: { ...(o.thresholds as Required<Thresholds>) }, excludeSearchedForOtherKeys: o.excludeSearchedForOtherKeys, linkedOrigins: index.linkedOrigins };
}

/** Pick the most influential unit: largest move of the estimate, then of the interval ends, then the larger unit,
 * then the first name. None when nothing moves. */
function pickInfluence(cands: { name: string; size: number; est: number; iv: [number, number] }[], est: number, iv: [number, number]): Influence | undefined {
  const tol = 1e-12 * Math.max(1, Math.abs(est));
  let best: (typeof cands)[number] | undefined;
  let bd = 0;
  let be = 0;
  for (const c of cands) {
    const d = Math.abs(c.est - est);
    const e = Math.max(Math.abs(c.iv[0] - iv[0]), Math.abs(c.iv[1] - iv[1]));
    const better = !best || d > bd + tol || (Math.abs(d - bd) <= tol && (e > be + tol || (Math.abs(e - be) <= tol && (c.size > best.size || (c.size === best.size && c.name < best.name)))));
    if (better) {
      best = c;
      bd = d;
      be = e;
    }
  }
  if (!best || bd <= tol) return undefined;
  return { origin: best.name, designs: best.size, estimateWithout: best.est, intervalWithout: best.iv };
}

/** Average over origins of their share of designs that contain the key, of what has been collected. */
export interface ProportionOptions {
  /** Chance-match allowance (chance.ts): widens the reported lower end only, using this figure's own sample and weights. */
  chance?: ChanceInput;
}

export function proportion(index: CountIndex, key: string, filter: StratumFilter = {}, options: ProportionOptions = {}): ProportionStat {
  const { thresholds: t, level } = index.options;
  const { sample, questioned: qd, excluded, listedInCatalogues, searchSplit } = split(index, key, filter);
  const counts = keyCounts(sample, key);
  const questioned = questionedSummary(sample, qd, key);
  const groups = byUnit(sample);
  const m = groups.size;
  const names = [...groups.values()].map((g) => sample[g[0]].unitLabel);
  const sizes: number[] = [];
  const z: number[] = [];
  for (const g of groups.values()) {
    let k = 0;
    for (const i of g) if (sample[i].byKey.has(key)) k++;
    sizes.push(g.length);
    z.push(k / g.length);
  }
  const R = sizes.reduce((a, n) => a + 1 / n, 0);
  const essKish = m > 0 ? (m * m) / R : 0;
  const have = { designs: sample.length, origins: m, originNames: new Set(sample.map((d) => d.origin)).size };
  const where = stratumLabel(filter);
  const mix = sourceMix(sample, filter);
  const open = openLinks(index, sample);
  const common = {
    kind: "proportion" as const, intervalMethod: "korn-graubard" as const, key, stratum: { ...filter }, pooledOver: pooledFields(filter), counts,
    sample: have, settings: settingsOf(index), essKish, excluded, questioned, mix, listedInCatalogues, searchSplit, openAuthorLinks: open,
  };
  const listed = listedInCatalogues ? ` Listed in ${plural(listedInCatalogues, "catalogue entry", "catalogue entries")}: it exists as a standard size (not counted as use).` : "";
  const linked = index.linkedOrigins ? ` ${LINKED}` : "";
  if (sample.length < t.minDesigns || m < t.minOrigins || m < 3) {
    return {
      ...common, essUsed: 0, figure: { verdict: TOO_FEW, need: { ...t }, have: { designs: have.designs, origins: have.origins } },
      wording: `${key}, of what has been collected (${where}): ${tooFewWords(have, t)}.${questionedWords(questioned, null)}${exclusionWords(excluded, searchSplit)}${listed}${openWords(open)}`,
    };
  }
  // All units, then each unit left out, from running sums (O(m)): S = sum z, S2 = sum z^2, R = sum 1/n_u (sum of
  // squared weights). Leaving out j: m' = m - 1, p_j = (S - z_j) / m', s_j^2 = (S2 - z_j^2 - m' p_j^2) / (m' - 1),
  // v_j = s_j^2 / m', nKish_j = m'^2 / (R - 1/n_j); the same corrected size and Korn-Graubard interval, df m' - 1.
  let S = 0;
  let S2 = 0;
  for (const x of z) {
    S += x;
    S2 += x * x;
  }
  const at = (mm: number, s1: number, s2: number, r: number) => {
    const p = s1 / mm;
    const v = Math.max(0, s2 - mm * p * p) / (mm - 1) / mm;
    const n = correctedSize(p, v, (mm * mm) / r, mm);
    return { p, n, iv: kornGraubard(p, n, mm - 1, level) };
  };
  const all = at(m, S, S2, R);
  const p = all.p;
  const interval: [number, number] = [all.iv[0], all.iv[1]];
  const cands: { name: string; size: number; est: number; iv: [number, number] }[] = [];
  for (let j = 0; j < m; j++) {
    const r = at(m - 1, S - z[j], S2 - z[j] * z[j], R - 1 / sizes[j]);
    interval[0] = Math.min(interval[0], r.iv[0]);
    interval[1] = Math.max(interval[1], r.iv[1]);
    cands.push({ name: names[j], size: sizes[j], est: r.p, iv: r.iv });
  }
  const mostInfluential = pickInfluence(cands, p, all.iv);
  let chance: ChanceAllowance | undefined;
  if (options.chance) {
    const c = options.chance;
    if ("notEstimable" in c) chance = { estimable: false, reason: c.notEstimable, lowerBefore: interval[0], lower: 0 };
    else {
      // f = (1/m) sum_u (1/n_u) sum_{j in u} f_j over exactly this sample: the estimate's own weights.
      let f = 0;
      for (const g of groups.values()) {
        let su = 0;
        for (const i of g) {
          const fj = c.perDesign.get(sample[i].design);
          if (fj === undefined || !(fj >= 0 && fj < 1)) throw new Error(`chance for design ${sample[i].design} is missing or not in [0, 1)`);
          su += fj;
        }
        f += su / g.length;
      }
      f /= m;
      chance = { estimable: true, f, lowerBefore: interval[0], lower: Math.max(0, (interval[0] - f) / (1 - f)) };
    }
  }
  const moves = mostInfluential ? ` The most influential origin (${nDesigns(mostInfluential.designs)}) moves the average from ${share(p)} to ${share(mostInfluential.estimateWithout)}.` : "";
  const bounds: [number, number] = qd.length ? proportionBounds(sample, qd, key) : [p, p];
  return {
    ...common, essUsed: all.n,
    figure: { verdict: "estimate", level, estimate: p, interval, intervalAllOrigins: all.iv, ...(mostInfluential ? { mostInfluential } : {}), bounds },
    ...(chance ? { chance } : {}),
    wording:
      `${key}, of what has been collected (${where}): on average an origin has it in ${share(p)} of its designs, each origin weighted equally ` +
      `(${pct(level)} interval ${share(interval[0])} to ${share(interval[1])}); ${counts.origins} of ${originWords(have)} use it at all, ` +
      `in ${counts.designs} of ${nDesigns(sample.length)}. Effective size ${fmt(all.n, 1)} designs (${m - 1} degrees of freedom from ${plural(m, "origin", "origins")}); ${ONE_ORIGIN}.${linked}${moves}${noAuthorWords(sample)} ` +
      `Sources: ${mixWords(mix)}.${questionedWords(questioned, `the average would lie between ${share(bounds[0])} and ${share(bounds[1])}`)}${exclusionWords(excluded, searchSplit)}${listed}${openWords(open)}`,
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

/** Sorted design values with their units, and prefix sums that give every leave-one-unit-out quantity exactly in
 * O(log N log n_j): cumulative weight W(i) = sum_u z_u(i) and S2(i) = sum_u z_u(i)^2, where z_u(i) is the share of
 * unit u's designs at sorted positions <= i. Leaving out j subtracts z_j(i) and z_j(i)^2, found by a binary search in
 * j's own sorted positions. */
interface Sorted {
  sv: Float64Array;
  so: Int32Array;
  size: number[];
  pos: Int32Array[];
  W: Float64Array;
  S2: Float64Array;
  R: number;
  m: number;
}
function sortedOf(val: readonly number[], unitOf: Int32Array, size: number[]): Sorted {
  const N = val.length;
  const m = size.length;
  const order = val.map((_, i) => i).sort((a, b) => val[a] - val[b] || a - b);
  const sv = Float64Array.from(order, (i) => val[i]);
  const so = Int32Array.from(order, (i) => unitOf[i]);
  const cnt = new Float64Array(m);
  const W = new Float64Array(N);
  const S2 = new Float64Array(N);
  const posL: number[][] = size.map(() => []);
  let w = 0;
  let s2 = 0;
  for (let i = 0; i < N; i++) {
    const u = so[i];
    const before = cnt[u] / size[u];
    cnt[u] += 1;
    const after = cnt[u] / size[u];
    w += 1 / size[u];
    s2 += after * after - before * before;
    W[i] = w;
    S2[i] = s2;
    posL[u].push(i);
  }
  return { sv, so, size, pos: posL.map((p) => Int32Array.from(p)), W, S2, R: size.reduce((a, n) => a + 1 / n, 0), m };
}
/** Number of entries of a sorted list <= x. */
function countLE(a: Int32Array, x: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
/** Woodruff interval for each q with unit ex left out (-1: none). Exact, without re-sorting. */
function woodruffLeaveOut(S: Sorted, ex: number, qs: readonly number[], level: number) {
  const { sv, so, size, pos, W, S2, R } = S;
  const N = sv.length;
  const mA = ex >= 0 ? S.m - 1 : S.m;
  const zj = (i: number) => (ex >= 0 && i >= 0 ? countLE(pos[ex], i) / size[ex] : 0);
  const cum = (i: number) => W[i] - zj(i);
  const total = ex >= 0 ? W[N - 1] - 1 : W[N - 1];
  const active = (i: number) => so[i] !== ex;
  const nextActive = (i: number) => {
    while (i < N && !active(i)) i++;
    return i;
  };
  let first = nextActive(0);
  let last = N - 1;
  while (last >= 0 && !active(last)) last--;
  // smallest active i with cum(i) satisfying pred (cum is nondecreasing)
  const search = (pred: (c: number) => boolean) => {
    let lo = 0;
    let hi = N;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pred(cum(mid))) hi = mid;
      else lo = mid + 1;
    }
    return lo >= N ? -1 : nextActive(lo);
  };
  const quantile = (q: number) => {
    const i = search((c) => c >= q * total * (1 - 1e-12));
    return i < 0 || i >= N ? sv[last] : sv[i];
  };
  const firstAbove = (u: number) => {
    const i = search((c) => c > u * total * (1 + 1e-12));
    return i < 0 || i >= N ? sv[last] : sv[i];
  };
  const kish = (mA * mA) / (R - (ex >= 0 ? 1 / size[ex] : 0));
  const c = tQuantile((1 + level) / 2, mA - 1);
  first = Math.min(first, N - 1);
  return qs.map((q) => {
    const est = quantile(q);
    // last position with value <= est
    let lo = 0;
    let hi = N;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sv[mid] <= est) lo = mid + 1;
      else hi = mid;
    }
    const i = lo - 1;
    const s1 = cum(i);
    const s2 = S2[i] - zj(i) * zj(i);
    const mean = s1 / mA;
    const v = Math.max(0, s2 - mA * mean * mean) / (mA - 1) / mA;
    const n = correctedSize(q, v, kish, mA);
    const h = c * Math.sqrt((q * (1 - q)) / n);
    const iv: [number, number] = [q - h > 0 ? quantile(q - h) : sv[first], q + h < 1 ? firstAbove(q + h) : sv[last]];
    return { est, iv, n };
  });
}

/** Origin-weighted percentiles across designs that contain the key, of what has been collected. */
export function percentile(index: CountIndex, key: string, filter: StratumFilter, qs: readonly number[], options: PercentileOptions = {}): PercentileStat {
  const { thresholds: t, level } = index.options;
  const of = options.of ?? "value";
  const method = options.method ?? "woodruff";
  if (qs.length === 0) throw new Error("percentile needs at least one q");
  for (const q of qs) if (!(q > 0 && q < 1)) throw new Error(`percentile q must be in (0, 1), got ${q}`);
  const { sample: all, questioned: allQ, excluded, searchSplit } = split(index, key, filter);
  const valueOf = (d: DesignEntry): number | null => {
    const tl = d.byKey.get(key);
    if (!tl) return null;
    if (of === "value") return tl.values.length === 0 ? null : median(tl.values);
    return tl.sightings;
  };
  const sample: DesignEntry[] = [];
  const val: number[] = [];
  for (const d of all) {
    const v = valueOf(d);
    if (v === null) continue;
    val.push(v);
    sample.push(d);
  }
  const qd: DesignEntry[] = [];
  const qval: number[] = [];
  for (const d of allQ) {
    const v = valueOf(d);
    if (v === null) continue;
    qval.push(v);
    qd.push(d);
  }
  const questioned = questionedSummary(sample, qd, key);
  const counts = keyCounts(sample, key);
  const groups = byUnit(sample);
  const m = groups.size;
  const names = [...groups.values()].map((g) => sample[g[0]].unitLabel);
  const unitOf = new Int32Array(sample.length);
  const size: number[] = [];
  let gi = 0;
  for (const g of groups.values()) {
    for (const i of g) unitOf[i] = gi;
    size.push(g.length);
    gi++;
  }
  const have = { designs: sample.length, origins: m, originNames: new Set(sample.map((d) => d.origin)).size };
  const where = stratumLabel(filter);
  const mix = sourceMix(sample, filter);
  const open = openLinks(index, sample);
  const what = of === "value" ? "value per design" : "sightings per design";
  const essKish = m > 0 ? (m * m) / size.reduce((a, n) => a + 1 / n, 0) : 0;
  const common = {
    kind: "percentile" as const, of, method, qs: [...qs], key, stratum: { ...filter }, pooledOver: pooledFields(filter), counts, sample: have,
    settings: settingsOf(index), essKish, excluded, questioned, mix, searchSplit, openAuthorLinks: open,
  };
  if (sample.length < t.minDesigns || m < t.minOrigins || m < 3) {
    // A key that is seen but carries no measured value is said so, not as too few sightings.
    const seen = of === "value" && sample.length === 0 ? all.filter((d) => d.byKey.has(key)) : [];
    const lead = seen.length > 0
      ? `seen in ${nDesigns(seen.length)} from ${plural(new Set(seen.map((d) => d.unit)).size, "origin", "origins")}, but none carries a measured value`
      : tooFewWords(have, t);
    return {
      ...common, essUsed: 0, figure: { verdict: TOO_FEW, need: { ...t }, have: { designs: have.designs, origins: have.origins } },
      wording: `${key}, ${what}, of what has been collected (${where}): ${lead}.${questionedWords(questioned, null)}${exclusionWords(excluded, searchSplit)}${openWords(open)}`,
    };
  }
  const S = sortedOf(val, unitOf, size);
  const full = woodruffLeaveOut(S, -1, qs, level);
  const estimates = full.map((r) => r.est);
  const intervalsAll: [number, number][] = full.map((r) => r.iv);
  let intervals: [number, number][] = intervalsAll.map((iv) => [iv[0], iv[1]]);
  const influence: (Influence | undefined)[] = qs.map(() => undefined);
  if (method === "woodruff") {
    // Exact leave-one-unit-out union: O(N log N) to sort and build prefix sums, then O(log N log n_j) per unit and q.
    const cands = qs.map(() => [] as { name: string; size: number; est: number; iv: [number, number] }[]);
    for (let u = 0; u < m; u++) {
      woodruffLeaveOut(S, u, qs, level).forEach((r, i) => {
        intervals[i] = [Math.min(intervals[i][0], r.iv[0]), Math.max(intervals[i][1], r.iv[1])];
        cands[i].push({ name: names[u], size: size[u], est: r.est, iv: r.iv });
      });
    }
    qs.forEach((_, i) => (influence[i] = pickInfluence(cands[i], estimates[i], intervalsAll[i])));
  } else {
    const B = options.resamples ?? 1000;
    const rng = makeRng(options.seed ?? 1);
    const sw = Float64Array.from(S.so, (u) => 1 / size[u]);
    const boots = qs.map(() => new Float64Array(B));
    const cnt = new Float64Array(m);
    const bw = new Float64Array(S.sv.length);
    for (let b = 0; b < B; b++) {
      cnt.fill(0);
      for (let k = 0; k < m; k++) cnt[Math.floor(rng() * m)] += 1;
      for (let j = 0; j < S.sv.length; j++) bw[j] = cnt[S.so[j]] * sw[j];
      qs.forEach((q, i) => (boots[i][b] = weightedQuantileSorted(S.sv, bw, q)));
    }
    const a = (1 - level) / 2;
    intervals = boots.map((bs) => {
      const s = Array.from(bs).sort((x, y) => x - y);
      const pick = (p: number) => s[Math.min(B - 1, Math.max(0, Math.ceil(p * B) - 1))];
      return [pick(a), pick(1 - a)];
    });
  }
  const robust = method === "woodruff";
  const essUsed = woodruffLeaveOut(S, -1, [0.5], level)[0].n;
  const perTail = t.minOriginsPerTail ?? DEFAULT_THRESHOLDS.minOriginsPerTail;
  const qb = quantileBounds(sample.map((d, i) => ({ u: d.unit, v: val[i] })), qd.map((d, i) => ({ u: d.unit, v: qval[i] })), qs);
  const points: PercentilePoint[] = qs.map((q, i) =>
    Math.min(q, 1 - q) * m >= perTail - 1e-9
      ? { q, verdict: "estimate", estimate: estimates[i], interval: intervals[i], intervalAllOrigins: robust ? intervalsAll[i] : intervals[i], essUsed: full[i].n, ...(influence[i] ? { mostInfluential: influence[i] } : {}), bounds: qb.length ? qb[i] : [estimates[i], estimates[i]] }
      : { q, verdict: TOO_FEW, needOrigins: Math.ceil(perTail / Math.min(q, 1 - q) - 1e-9) },
  );
  const ord = (q: number) => `${Math.round(q * 100)}th percentile`;
  const allEqual = S.sv[0] === S.sv[S.sv.length - 1];
  const pts = allEqual
    ? `all collected values equal ${fmt(S.sv[0])}`
    : points.map((p) => `${ord(p.q)} ` + (p.verdict === "estimate" ? `${fmt(p.estimate)} (${fmt(p.interval[0])} to ${fmt(p.interval[1])})${p.interval[0] === p.interval[1] ? " (tied values in the collection; not a certainty)" : ""}` : `${TOO_FEW} (needs ${p.needOrigins} origins)`)).join("; ");
  // The influence line names the point nearest the median that has one.
  const mid = allEqual
    ? undefined
    : ([...points].sort((a, b) => Math.abs(a.q - 0.5) - Math.abs(b.q - 0.5) || a.q - b.q).find((p) => p.verdict === "estimate" && p.mostInfluential) as Extract<PercentilePoint, { verdict: "estimate" }> | undefined);
  const moves = mid?.mostInfluential ? ` The most influential origin (${nDesigns(mid.mostInfluential.designs)}) moves the ${ord(mid.q)} from ${fmt(mid.estimate)} to ${fmt(mid.mostInfluential.estimateWithout)}.` : "";
  const qbWords = points.some((p) => p.verdict === "estimate")
    ? points.flatMap((p) => (p.verdict === "estimate" ? [`the ${ord(p.q)} would lie between ${fmt(p.bounds[0])} and ${fmt(p.bounds[1])}`] : [])).join(", ")
    : null;
  const how = robust ? `${pct(level)} intervals; ${ONE_ORIGIN}` : `${pct(level)} intervals by bootstrap over origins, not widened for an unrepresentative origin and known to be too narrow at the 10th and 90th percentiles`;
  const linked = index.linkedOrigins ? ` ${LINKED}` : "";
  return {
    ...common, essUsed, figure: { verdict: "estimate", level, points },
    wording:
      `${key}, ${what}, of what has been collected (${where}), across ${nDesigns(sample.length)} from ${originWords(have)}, each origin weighted equally: ` +
      `${pts}; ${how}.${linked}${moves}${noAuthorWords(sample)} Sources: ${mixWords(mix)}.${questionedWords(questioned, qbWords)}${exclusionWords(excluded, searchSplit)}${openWords(open)}`,
  };
}

/** The owner's own parts: registry designs and copies changed from them. A count, not an estimate. */
export function ownerCount(index: CountIndex, key: string, filter: StratumFilter = {}): OwnerCount {
  const own = index.designs.filter((d) => matches(d.stratum, filter) && classify(d, key, false).k === "owner");
  const c = keyCounts(own, key);
  return {
    key, designsWithKey: c.designs, designs: own.length, parts: c.parts, sightings: c.sightings,
    wording: `${key}, in your parts: ${c.designs} of ${nDesigns(own.length)} (a count of your registry and copies changed from it, not an estimate).`,
  };
}

/** A rate (for example failures per exposed part) only when both counts are declared to come from the same frame;
 * otherwise the bare count, worded as exactly that. The interval is Clopper-Pearson: it treats the exposed units as
 * independent trials. */
export function rate(numerator: FramedCount, denominator: FramedCount, level = 0.95): RateResult {
  for (const f of [numerator, denominator]) {
    if (!Number.isInteger(f.count) || f.count < 0) throw new Error(`a count of ${f.what} must be a whole number, zero or more; got ${f.count}`);
  }
  const bare = (reason: string): RateResult => ({ verdict: "count only", count: numerator.count, reason, wording: `Seen in ${numerator.count} ${numerator.what}. No rate: ${reason}.` });
  if (!numerator.frame || !denominator.frame || numerator.frame !== denominator.frame) {
    return bare(`the ${numerator.what} and the ${denominator.what} are not declared to come from the same frame`);
  }
  const n = denominator.count;
  const k = numerator.count;
  if (!(Number.isInteger(n) && Number.isInteger(k) && n > 0 && k >= 0 && k <= n)) {
    return bare(`the counts (${k} of ${n}) are not a whole number of ${numerator.what} out of a larger whole number of ${denominator.what}`);
  }
  const interval = kornGraubard(k / n, n, Infinity, level);
  return {
    verdict: "rate", rate: k / n, interval, level, numerator: { ...numerator }, denominator: { ...denominator },
    wording: `${k} ${numerator.what} per ${n} ${denominator.what} in frame ${numerator.frame}: ${fmt(k / n)} (${pct(level)} interval ${fmt(interval[0])} to ${fmt(interval[1])}).`,
  };
}

export interface LinkOptions {
  /** Origins that both hold a key in every one of more than this many designs are reported. Default 20. */
  minDesignsAllWithKey?: number;
  /** A part or file seen under more than this many origins is taken as a standard or widely shared item and not
   * reported (it says nothing about one author). Default 3. */
  maxOriginsPerItem?: number;
}

/** Pairs of origins that may be one author: they share a part identity key or a file, or both hold some key in every
 * one of many designs. Only reports; linking is the caller's decision (CollectedOrigin.group). */
export function possiblyOneAuthor(collection: Collection, options: LinkOptions = {}): PossibleLink[] {
  const minAll = options.minDesignsAllWithKey ?? 20;
  const maxPer = options.maxOriginsPerItem ?? 3;
  const out = new Map<string, PossibleLink>();
  const add = (a: string, b: string, reason: PossibleLink["reason"], evidence: string) => {
    const [x, y] = a < b ? [a, b] : [b, a];
    const id = `${x}\u0000${y}\u0000${reason}`;
    const cur = out.get(id);
    if (!cur) out.set(id, { a: x, b: y, reason, evidence, count: 1 });
    else {
      cur.count++;
      if (evidence < cur.evidence) cur.evidence = evidence;
    }
  };
  const pairs = (m: Map<string, Set<string>>, reason: PossibleLink["reason"]) => {
    for (const [ev, set] of m) {
      if (set.size < 2 || set.size > maxPer) continue;
      const os = [...set].sort(byText);
      for (let i = 0; i < os.length; i++) for (let j = i + 1; j < os.length; j++) add(os[i], os[j], reason, ev);
    }
  };
  const parts = new Map<string, Set<string>>();
  const files = new Map<string, Set<string>>();
  for (const s of collection.sightings) {
    (parts.get(s.part) ?? parts.set(s.part, new Set()).get(s.part)!).add(s.origin);
    if (s.item !== undefined) (files.get(s.item) ?? files.set(s.item, new Set()).get(s.item)!).add(s.origin);
  }
  pairs(parts, "shared part");
  pairs(files, "shared file");
  const nDes = new Map<string, number>();
  for (const d of collection.designs) nDes.set(d.origin, (nDes.get(d.origin) ?? 0) + 1);
  const withKey = new Map<string, Map<string, Set<string>>>();
  for (const s of collection.sightings) {
    let byO = withKey.get(s.key);
    if (!byO) withKey.set(s.key, (byO = new Map()));
    (byO.get(s.origin) ?? byO.set(s.origin, new Set()).get(s.origin)!).add(s.design);
  }
  for (const [key, byO] of withKey) {
    const full = [...byO].filter(([o, ds]) => ds.size > minAll && ds.size === nDes.get(o)).map(([o]) => o).sort(byText);
    for (let i = 0; i < full.length; i++) for (let j = i + 1; j < full.length; j++) add(full[i], full[j], "both hold a key in every design", key);
  }
  return [...out.values()].sort((p, q) => byText(p.a, q.a) || byText(p.b, q.b) || byText(p.reason, q.reason));
}

/** Origins that look like a repost site: linked by a shared part or file to two or more origins that are not linked
 * to each other. Takes the result of possiblyOneAuthor. Only reports; a repost site is not grouped (a group is one
 * author under several names): its copies are folded upstream into the original designs. */
export function possibleRepostSites(links: readonly PossibleLink[]): RepostCandidate[] {
  const near = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    (near.get(a) ?? near.set(a, new Set()).get(a)!).add(b);
    (near.get(b) ?? near.set(b, new Set()).get(b)!).add(a);
  };
  for (const l of links) if (l.reason === "shared part" || l.reason === "shared file") link(l.a, l.b);
  const out: RepostCandidate[] = [];
  for (const [origin, set] of near) {
    const ns = [...set].sort(byText);
    const apart = ns.some((x, i) => ns.slice(i + 1).some((y) => !near.get(x)!.has(y)));
    if (apart) out.push({ origin, copiesFrom: ns, note: "possible repost site: fold its copies into the originals upstream; do not group" });
  }
  return out.sort((x, y) => byText(x.origin, y.origin));
}
