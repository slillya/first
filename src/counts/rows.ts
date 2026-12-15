// Flat rows for the data bundle: one row per (key, stratum, statistic, q), so that a lookup at run time is one
// primary-key read. The stratum is written as its five fields joined by "|" with "*" for a field pooled over.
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
  origins: number;
  sampleDesigns: number;
  sampleOrigins: number;
  essKish: number;
  essUsed: number;
  /** null when the verdict is "too few independent sightings". */
  estimate: number | null;
  /** The reported interval, allowing for any one origin being unrepresentative. */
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
  const none = { estimate: null, lo: null, hi: null, loAllOrigins: null, hiAllOrigins: null, influentialOrigin: null, influentialDesigns: null, estimateWithout: null };
  const fig = (estimate: number, iv: [number, number], all: [number, number], inf?: Influence) => ({
    estimate, lo: iv[0], hi: iv[1], loAllOrigins: all[0], hiAllOrigins: all[1],
    influentialOrigin: inf?.origin ?? null, influentialDesigns: inf?.designs ?? null, estimateWithout: inf?.estimateWithout ?? null,
  });
  if (stat.kind === "proportion") {
    const f = stat.figure;
    return [{ ...base, statistic: "proportion", q: 0, ...(f.verdict === "estimate" ? fig(f.estimate, f.interval, f.intervalAllOrigins, f.mostInfluential) : none) }];
  }
  const f = stat.figure;
  if (f.verdict !== "estimate") return [{ ...base, statistic: stat.of, q: 0, ...none }];
  return f.points.map((p) =>
    p.verdict === "estimate"
      ? { ...base, statistic: stat.of, q: p.q, ...fig(p.estimate, p.interval, p.intervalAllOrigins, p.mostInfluential) }
      : { ...base, statistic: stat.of, q: p.q, verdict: p.verdict, ...none },
  );
}
