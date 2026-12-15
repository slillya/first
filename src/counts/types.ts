// Types of the seen-before counts (plan section 9.8). Plain data: every field can be filled from a database row.
//
// A sighting is one occurrence of a counted key (a feature key such as "thread-internal/UNC/0.250-20", or a part key)
// on one part, inside one design, from one origin, collected by one route. Designs arrive already merged upstream: by
// Shape or Assembly key across files and, within one origin, by Family or close Likeness. The estimator never merges.

/** How the item was collected. A design merged from several files carries the routes of all of them. */
export type Route =
  | { kind: "browse" } // collected without regard to what it contains (a crawl, a site listing, a dump)
  | { kind: "search"; searchedKey: string } // found by searching for this key (a keyword or size search)
  | { kind: "catalogue" } // a vendor or standards catalogue: one entry per size
  | { kind: "owner-registry" }; // the owner's registry (section 9.9)

/** Class of source and the four other stratum fields. Values are free strings chosen by the builder
 * (for example sourceClass "hobby" | "open-hardware" | "industry"; unitSystem "inch" | "metric"; decade "2010s"). */
export interface Stratum {
  sourceClass: string;
  process: string;
  domain: string;
  unitSystem: string;
  decade: string;
}
export const STRATUM_FIELDS = ["sourceClass", "process", "domain", "unitSystem", "decade"] as const;
export type StratumField = (typeof STRATUM_FIELDS)[number];
/** A query stratum: the fields given are matched exactly; a field left out is pooled over. */
export type StratumFilter = Partial<Stratum>;

export interface Sighting {
  /** The key counted: a feature key or a part key. */
  key: string;
  /** The part it was seen on (the part's Shape key). */
  part: string;
  /** The design the part is used in, merged upstream. */
  design: string;
  /** Author or organisation, else the source site. One per design. */
  origin: string;
  /** The route of the item this sighting came from. */
  route: Route;
  /** The design's stratum. One per design. */
  stratum: Stratum;
  /** A value measured on this feature, for example depth over diameter. */
  value?: number;
  /** The item is a copy changed from a part in the owner's registry (matched upstream by Shape, Family or Likeness). */
  ownerDerived?: boolean;
  /** The file the sighting came from. When given, a part of one design seen in several files (reposts, mirrors, saved
   * copies) is counted once: the sightings of that part and key are taken from the one file with the most of them. */
  item?: string;
}

/** One collected design: the denominator of every proportion. A design in which nothing of interest was seen still
 * belongs here. The builder fills it from the design table; designsFromSightings derives it when every design has at
 * least one sighting (for example a part-key sighting for each part). */
export interface CollectedDesign {
  design: string;
  origin: string;
  stratum: Stratum;
  routes: Route[];
  ownerDerived?: boolean;
}

export interface Collection {
  designs: CollectedDesign[];
  sightings: Sighting[];
}

/** Starting thresholds of section 9.8, below which "too few independent sightings" replaces a number. */
export interface Thresholds {
  minDesigns: number;
  minOrigins: number;
  /** A percentile q is given only when min(q, 1 - q) x origins reaches this (default 2.5: a 10th or 90th percentile
   * needs 25 origins, a median 5). Set from the simulation, where tail intervals under-covered below it. */
  minOriginsPerTail?: number;
}

export interface EstimatorOptions {
  thresholds?: Thresholds;
  /** Two-sided interval level. Default 0.95. */
  level?: number;
  /** Leave out designs reached only by a search for a different key too (default true): a batch found by searching
   * for one size is not a sample of anything else either. False keeps only the plan's minimum rule. */
  excludeSearchedForOtherKeys?: boolean;
}

/** The four counts of section 9.8. */
export interface Counts {
  sightings: number;
  parts: number;
  designs: number;
  origins: number;
}

/** Designs (and their origins) set aside for one statistic, by rule. */
export interface Exclusions {
  /** Reached only by a search for this key. */
  searchedForThisKey: Excluded;
  /** Reached only by searches for other keys (empty when excludeSearchedForOtherKeys is false). */
  searchedForOtherKeys: Excluded;
  /** In a catalogue: evidence that a size exists as a standard, never use. */
  catalogue: Excluded;
  /** In the owner's registry or changed from it: counted in the owner's stratum only. */
  owner: Excluded;
}
/** Designs of the asked stratum set aside by one rule, how many of them contain the key, and its sightings there. */
export interface Excluded {
  designs: number;
  designsWithKey: number;
  sightings: number;
}

/** Share of the statistic's sample by one stratum field: designs, origins and share of the origin weight. */
export type SourceMix = Partial<Record<StratumField, Record<string, { designs: number; origins: number; weightShare: number }>>>;

export const TOO_FEW = "too few independent sightings" as const;

export type Figure<T> =
  | ({ verdict: "estimate"; level: number } & T)
  | { verdict: typeof TOO_FEW; need: Thresholds; have: { designs: number; origins: number } };

interface StatCommon {
  key: string;
  /** The stratum asked for. */
  stratum: StratumFilter;
  /** Stratum fields pooled over; empty when the figure is for one full stratum. */
  pooledOver: StratumField[];
  /** Sightings, parts, designs and origins of the key, after the exclusions. */
  counts: Counts;
  /** Designs and origins the figure is computed over (the denominator for a proportion). */
  sample: { designs: number; origins: number };
  /** Kish effective sample size of the origin weights (plan formula); it assumes designs are independent. */
  essKish: number;
  /** The effective sample size the interval uses: corrected for designs from one origin being alike. */
  essUsed: number;
  excluded: Exclusions;
  mix: SourceMix;
  /** Plain words for the owner; always says "of what has been collected" and names a pooled figure as pooled. */
  wording: string;
}

/** Origin-weighted share of designs that contain the key. */
export interface ProportionStat extends StatCommon {
  kind: "proportion";
  figure: Figure<{ estimate: number; interval: [number, number] }>;
  /** Catalogue designs listing the key: it exists as a standard size. Not use. */
  listedInCatalogues: number;
}

/** Origin-weighted percentiles across designs of a per-design summary: the median of the values measured on the
 * key's sightings in the design ("value"), or the number of sightings of the key in the design ("perDesign"). */
export interface PercentileStat extends StatCommon {
  kind: "percentile";
  of: "value" | "perDesign";
  method: PercentileMethod;
  figure: Figure<{ points: PercentilePoint[] }>;
}

export type PercentilePoint =
  | { q: number; verdict: "estimate"; estimate: number; interval: [number, number] }
  | { q: number; verdict: typeof TOO_FEW; needOrigins: number };

export type PercentileMethod = "woodruff" | "bootstrap-origins";

/** The owner's own parts: a count of the registry, not an estimate, so it carries no interval. */
export interface OwnerCount {
  key: string;
  designsWithKey: number;
  designs: number;
  parts: number;
  sightings: number;
  wording: string;
}

/** A count from a declared frame, for example failure records from one shop's log. */
export interface FramedCount {
  count: number;
  /** Identifier of the frame the count comes from. A rate needs the same identifier on both sides. */
  frame: string;
  /** Plural noun for the wording, for example "failure records" or "parts exposed". */
  what: string;
}

export type RateResult =
  | { verdict: "rate"; rate: number; interval: [number, number]; level: number; numerator: FramedCount; denominator: FramedCount; wording: string }
  | { verdict: "count only"; count: number; reason: string; wording: string };
