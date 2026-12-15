// Flat rows for the data bundle: one row per (key, stratum, statistic, q), so that a lookup at run time is one
// primary-key read. The stratum is written as its five fields joined by "|" with "*" for a field pooled over. Every
// row carries the settings it was computed under, so that it describes itself.
import { STRATUM_FIELDS, type Influence, type PercentileStat, type ProportionStat, type StratumFilter } from "./types";

export interface StatRow {
  key: string;
  stratum: string;
  /** "proportion", "value" or "perDesign". */
  statistic: string;
  /** Percentile level; 0 for a proportion. */
  q: number;
  sightings: number;
  parts: number;
  designs: number;
  /** Voting units with the key (linked origins once). */
  origins: number;
  sampleDesigns: number;
  sampleOrigins: number;
  sampleOriginNames: number;
  essKish: number;
  /** Effective size of this row's own figure (for a percentile, at this row's q); null when too few. */
  essUsed: number | null;
  /** null when the verdict is "too few independent sightings". */
  estimate: number | null;
  /** The reported interval (allowing for one unrepresentative origin when robustTo is "one origin"). */
  lo: number | null;
  hi: number | null;
  /** The interval from all origins alone. */
  loAllOrigins: number | null;
  hiAllOrigins: number | null;
  /** The origin whose removal moves the estimate most, its designs, and the estimate without it. */
  influentialOrigin: string | null;
  influentialDesigns: number | null;
  estimateWithout: number | null;
  verdict: string;
  /** Settings. */
  level: number;
  /** "korn-graubard" (proportion), "woodruff" or "bootstrap-origins" (percentile). */
  intervalMethod: string;
  /** "one origin": the union over leaving out each origin; "none": the bootstrap, not widened. */
  robustTo: string;
  minDesigns: number;
  minOrigins: number;
  minOriginsPerTail: number;
  excludeSearchedForOtherKeys: boolean;
  /** Whether origins linked as one author were counted as one. */
  linkedOrigins: boolean;
  /** How entry routes were applied. */
  entryHandling: string;
  /** Possible same-author pairs voting here that nobody has reviewed. */
  openAuthorLinks: number;
  excludedSearchThisKey: number;
  excludedSearchOtherKeys: number;
  excludedCatalogue: number;
  excludedOwner: number;
  listedInCatalogues: number;
  /** JSON of the source mix. */
  mix: string;
  wording: string;
  /** Section 11: questioned designs of this row's statistic (after the route rules), the voting units they belong to, and
   * the units that exist only through them (not in the sample). */
  questionedDesigns: number;
  questionedOrigins: number;
  questionedOnlyOrigins: number;
  /** Outer bounds of the figure over every settlement of the questioned designs; null when there is no figure. */
  boundLo: number | null;
  boundHi: number | null;
  /** Only on a proportion row computed with the chance option: f and the widened lower end (null when not estimable). */
  chanceF?: number | null;
  loWidened?: number;
}

export const stratumCode = (f: StratumFilter): string => STRATUM_FIELDS.map((k) => f[k] ?? "*").join("|");
export const ENTRY_HANDLING = "an origin is left out as reached by a search only when every one of its entry routes is a search; otherwise each design is judged by its own routes";

export function statRows(stat: ProportionStat | PercentileStat): StatRow[] {
  const s = stat.settings;
  const method = stat.kind === "proportion" ? stat.intervalMethod : stat.method;
  const base = {
    key: stat.key, stratum: stratumCode(stat.stratum),
    sightings: stat.counts.sightings, parts: stat.counts.parts, designs: stat.counts.designs, origins: stat.counts.origins,
    sampleDesigns: stat.sample.designs, sampleOrigins: stat.sample.origins, sampleOriginNames: stat.sample.originNames, essKish: stat.essKish,
    verdict: stat.figure.verdict,
    level: s.level, intervalMethod: method, robustTo: method === "bootstrap-origins" ? "none" : "one origin",
    minDesigns: s.thresholds.minDesigns, minOrigins: s.thresholds.minOrigins, minOriginsPerTail: s.thresholds.minOriginsPerTail,
    excludeSearchedForOtherKeys: s.excludeSearchedForOtherKeys, linkedOrigins: s.linkedOrigins, entryHandling: ENTRY_HANDLING, openAuthorLinks: stat.openAuthorLinks,
    excludedSearchThisKey: stat.excluded.searchedForThisKey.designs, excludedSearchOtherKeys: stat.excluded.searchedForOtherKeys.designs,
    excludedCatalogue: stat.excluded.catalogue.designs, excludedOwner: stat.excluded.owner.designs,
    listedInCatalogues: stat.kind === "proportion" ? stat.listedInCatalogues : stat.excluded.catalogue.designsWithKey,
    mix: JSON.stringify(stat.mix), wording: stat.wording,
    questionedDesigns: stat.questioned.designs, questionedOrigins: stat.questioned.origins, questionedOnlyOrigins: stat.questioned.onlyQuestioned,
  };
  const none = { essUsed: null, estimate: null, lo: null, hi: null, loAllOrigins: null, hiAllOrigins: null, influentialOrigin: null, influentialDesigns: null, estimateWithout: null, boundLo: null, boundHi: null };
  const fig = (ess: number, estimate: number, iv: [number, number], all: [number, number], bounds: [number, number], inf?: Influence) => ({
    essUsed: ess, estimate, lo: iv[0], hi: iv[1], loAllOrigins: all[0], hiAllOrigins: all[1],
    influentialOrigin: inf?.origin ?? null, influentialDesigns: inf?.designs ?? null, estimateWithout: inf?.estimateWithout ?? null, boundLo: bounds[0], boundHi: bounds[1],
  });
  if (stat.kind === "proportion") {
    const f = stat.figure;
    const ch = stat.chance ? { chanceF: stat.chance.estimable ? stat.chance.f : null, loWidened: stat.chance.lower } : {};
    return [{ ...base, statistic: "proportion", q: 0, ...(f.verdict === "estimate" ? fig(stat.essUsed, f.estimate, f.interval, f.intervalAllOrigins, f.bounds, f.mostInfluential) : none), ...ch }];
  }
  const f = stat.figure;
  if (f.verdict !== "estimate") return stat.qs.map((q) => ({ ...base, statistic: stat.of, q, ...none }));
  return f.points.map((p) =>
    p.verdict === "estimate"
      ? { ...base, statistic: stat.of, q: p.q, ...fig(p.essUsed, p.estimate, p.interval, p.intervalAllOrigins, p.bounds, p.mostInfluential) }
      : { ...base, statistic: stat.of, q: p.q, verdict: p.verdict, ...none },
  );
}

/** Why a row is withheld: same-author pairs nobody reviewed (section 3.4), or questioned designs whose settlement could move
 * the figure outside its interval (section 11.4). */
export type GateReason = "open-author-links" | "questioned-designs";
export type Gate = { gate: "published"; reason: null } | { gate: "too-few"; reason: null } | { gate: "withheld"; reason: GateReason };

/**
 * The publication gate of a row (sections 3.4 and 11.4), in order: open same-author pairs withhold; too few is too few; a
 * figure is withheld when its outer bounds are not inside its reported interval [lo, hi] (the interval before the chance
 * widening, which only lowers lo: the stricter test); otherwise it is published. With no questioned design the bounds are
 * the estimate itself, which lies inside its interval, so this changes nothing for such a row.
 */
export function gateOf(row: Pick<StatRow, "openAuthorLinks" | "verdict" | "lo" | "hi" | "boundLo" | "boundHi">): Gate {
  if (row.openAuthorLinks > 0) return { gate: "withheld", reason: "open-author-links" };
  if (row.verdict !== "estimate" || row.lo === null || row.hi === null) return { gate: "too-few", reason: null };
  const lo = row.boundLo ?? -Infinity;
  const hi = row.boundHi ?? Infinity;
  const tol = 1e-12;
  if (lo < row.lo - tol || hi > row.hi + tol) return { gate: "withheld", reason: "questioned-designs" };
  return { gate: "published", reason: null };
}
