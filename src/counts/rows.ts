// Flat rows for the data bundle: one row per (key, stratum, statistic, q), so that a lookup at run time is one
// primary-key read. The stratum is written as its five fields joined by "|" with "*" for a field pooled over.
import { STRATUM_FIELDS, type PercentileStat, type ProportionStat, type StratumFilter } from "./types";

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
  origins: number;
  sampleDesigns: number;
  sampleOrigins: number;
  essKish: number;
  essUsed: number;
  /** null when the verdict is "too few independent sightings". */
  estimate: number | null;
  lo: number | null;
  hi: number | null;
  verdict: string;
  excludedSearchThisKey: number;
  excludedSearchOtherKeys: number;
  excludedCatalogue: number;
  excludedOwner: number;
  listedInCatalogues: number;
  /** JSON of the source mix. */
  mix: string;
  wording: string;
}

export const stratumCode = (f: StratumFilter): string => STRATUM_FIELDS.map((k) => f[k] ?? "*").join("|");

export function statRows(stat: ProportionStat | PercentileStat): StatRow[] {
  const base = {
    key: stat.key, stratum: stratumCode(stat.stratum),
    sightings: stat.counts.sightings, parts: stat.counts.parts, designs: stat.counts.designs, origins: stat.counts.origins,
    sampleDesigns: stat.sample.designs, sampleOrigins: stat.sample.origins, essKish: stat.essKish, essUsed: stat.essUsed,
    verdict: stat.figure.verdict,
    excludedSearchThisKey: stat.excluded.searchedForThisKey.designs, excludedSearchOtherKeys: stat.excluded.searchedForOtherKeys.designs,
    excludedCatalogue: stat.excluded.catalogue.designs, excludedOwner: stat.excluded.owner.designs,
    listedInCatalogues: stat.kind === "proportion" ? stat.listedInCatalogues : stat.excluded.catalogue.designsWithKey,
    mix: JSON.stringify(stat.mix), wording: stat.wording,
  };
  if (stat.kind === "proportion") {
    const f = stat.figure;
    return [{ ...base, statistic: "proportion", q: 0, estimate: f.verdict === "estimate" ? f.estimate : null, lo: f.verdict === "estimate" ? f.interval[0] : null, hi: f.verdict === "estimate" ? f.interval[1] : null }];
  }
  const f = stat.figure;
  if (f.verdict !== "estimate") return [{ ...base, statistic: stat.of, q: 0, estimate: null, lo: null, hi: null }];
  return f.points.map((p) =>
    p.verdict === "estimate"
      ? { ...base, statistic: stat.of, q: p.q, estimate: p.estimate, lo: p.interval[0], hi: p.interval[1] }
      : { ...base, statistic: stat.of, q: p.q, verdict: p.verdict, estimate: null, lo: null, hi: null },
  );
}
