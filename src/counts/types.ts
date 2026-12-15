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
  /** Round 6 (specification section 11): the data leave open whether this is the origin's own independent design. A
   * questioned design is not in any figure; it moves only the bounds (each questioned design counted for its holder or
   * not). The reason is for the report and the card. Absent: certain. */
  questioned?: QuestionedReason;
}

/** Why a design is questioned (section 11.1). "shared-shape": its shape class is held by two or more origins that are not
 * one linked group, and no decision settled whose it is. "fork-design": inside a fork network, a file the lineage rule gives
 * to anyone but the network's root owner (a fork owner's own part, a part of a parent that holds bytes the root does not,
 * or a fold into one of those). "stand-in-new-shape": a stand-in file (a tree was not recorded) whose shape class the
 * root's owner, who is in the collection, does not hold itself. */
export type QuestionedReason = "shared-shape" | "fork-design" | "stand-in-new-shape";

/** The designs of a statistic whose independence is in question (after the exclusions by route), and the voting units
 * they belong to. onlyQuestioned: units that have no certain design in the statistic and exist only through questioned
 * ones (they are not in the sample). */
export interface QuestionedSummary {
  designs: number;
  designsWithKey: number;
  origins: number;
  onlyQuestioned: number;
}

/** One origin: how it entered the collection, and optionally the group of origins it is linked to.
 * entries: the set of routes that brought this origin in (not empty; equal routes are merged). An origin found both by
 * browsing and by a search for a key carries both. The old single `entry` stays valid as a one-route set; giving both
 * `entry` and `entries`, or neither, is refused. An origin is treated as reached by a search (all its designs left out
 * of the figures of the key searched for and, under excludeSearchedForOtherKeys, of other keys') only when every one of
 * its entry routes is a search. With at least one route that is not a search, each design is judged by its own routes.
 * group: origins known to be one author under several names share a group id and then vote once together. A group is
 * only that: a site or account that reposts designs of several authors is not grouped; its copy of a design is folded
 * upstream into the original design, whose origin is the original author, and the copy adds an item and a route, never
 * a second origin. A design named under two origins is refused. Absent: the origin is its own group. A group id never
 * coincides with an origin name. The estimator never links by itself; possiblyOneAuthor reports candidates.
 * kind: "author" for a named author or organisation, "site" for a source site standing in for unknown authors. */
export interface CollectedOrigin {
  origin: string;
  entry?: Route;
  entries?: Route[];
  group?: string;
  kind?: "author" | "site";
}

export interface Collection {
  /** Every origin named by a design, with its entry route. A design whose origin is missing here is refused. */
  origins: CollectedOrigin[];
  designs: CollectedDesign[];
  sightings: Sighting[];
}

/** A pair of origins that may be one author, for a person to confirm; never merged automatically. */
export interface PossibleLink {
  a: string;
  b: string;
  reason: "shared part" | "shared file" | "both hold a key in every design";
  /** The part, file or key that links them (the first in sorted order) and how many such there are. */
  evidence: string;
  count: number;
}

/** An origin linked by a shared part or file to two or more origins that are not linked to each other. */
export interface RepostCandidate {
  origin: string;
  /** The origins it shares parts or files with, sorted. */
  copiesFrom: string[];
  note: string;
}

/** Starting thresholds of section 9.8, below which "too few independent sightings" replaces a number. */
export interface Thresholds {
  minDesigns: number;
  minOrigins: number;
  /** A percentile q is given only when min(q, 1 - q) x origins reaches this (default 2.5: a 10th or 90th percentile
   * needs 25 origins, a median 5). Derivation: an interval end is always a collected value, so the interval can reach
   * past the true q-quantile only if at least one origin lies beyond it on the short side; with m independent origins
   * that fails with probability (1 - q)^m <= exp(-q m). Coverage of 0.90 needs exp(-q m) <= 0.10, q m >= ln 10 = 2.30;
   * 2.5 gives exp(-2.5) = 0.082, so the smallest (largest) collected origin falls beyond a 10th (90th) percentile
   * with probability at least 0.918. The simulation agrees: below it, tail coverage fell to 0.69 to 0.89. */
  minOriginsPerTail?: number;
}

export interface EstimatorOptions {
  thresholds?: Thresholds;
  /** Two-sided interval level. Default 0.95. */
  level?: number;
  /** Leave out designs reached only by a search for a different key too (default true): a batch found by searching
   * for one size is not a sample of anything else either. False keeps only the plan's minimum rule. */
  excludeSearchedForOtherKeys?: boolean;
  /** Candidate pairs of origins (from possiblyOneAuthor) that a person has looked at; the order of a and b does not
   * matter. A pair decided "same-author" must be in one group (CollectedOrigin.group), else it is refused. */
  reviewedLinks?: { a: string; b: string; decision: "same-author" | "different" }[];
}

/** The four counts of section 9.8. */
export interface Counts {
  sightings: number;
  parts: number;
  designs: number;
  origins: number;
}

/** The settings a figure was computed under, carried with it so that a stored row describes itself. */
export interface StatSettings {
  level: number;
  thresholds: Required<Thresholds>;
  excludeSearchedForOtherKeys: boolean;
  /** True when some origins were linked into groups that vote once. */
  linkedOrigins: boolean;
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
export interface SearchSplit {
  /** Designs whose own routes are all searches. */
  found: number;
  /** Designs crawled from an origin whose entry routes are all searches (their own routes are not). */
  crawled: number;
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
  /** Possible same-author pairs (possiblyOneAuthor), both origins voting in this statistic, not yet reviewed and not
   * already in one group. Above zero, the interval may be too narrow. */
  openAuthorLinks: number;
  /** Of the designs left out because of a search, the ones found by a search themselves and the ones crawled from an
   * origin that was reached only by a search. */
  searchSplit: { thisKey: SearchSplit; otherKeys: SearchSplit };
  /** Sightings, parts, designs and origins of the key, after the exclusions. */
  counts: Counts;
  /** Designs and origins the figure is computed over (the denominator for a proportion). origins counts the units
   * that vote (linked origins once); originNames counts the origin names as recorded. */
  sample: { designs: number; origins: number; originNames: number };
  settings: StatSettings;
  /** Kish effective sample size of the origin weights (plan formula); it assumes designs are independent. */
  essKish: number;
  /** The effective sample size the interval uses, corrected for designs from one origin being alike (for a
   * percentile, at the median; each point carries its own). */
  essUsed: number;
  excluded: Exclusions;
  /** Questioned designs (section 11): set aside from the figure; they set the bounds only. */
  questioned: QuestionedSummary;
  mix: SourceMix;
  /** Plain words for the owner; always says "of what has been collected" and names a pooled figure as pooled. */
  wording: string;
}

/** Per design, the chance f_j (in [0, 1)) that it shows the key by chance (chance.ts designChance), for every design of
 * the figure's sample; or the reason the chance could not be estimated (the lower end is then 0). */
export type ChanceInput = { perDesign: ReadonlyMap<string, number> } | { notEstimable: string };
/** The chance-match allowance of a figure: f, the figure's own origin-weighted average of f_j; the reported lower end
 * before and after (max(0, (lo - f) / (1 - f)), or 0 when not estimable). The estimate and the upper end are unchanged. */
export type ChanceAllowance =
  | { estimable: true; f: number; lowerBefore: number; lower: number }
  | { estimable: false; reason: string; lowerBefore: number; lower: 0 };

/** Origin-weighted share of designs that contain the key. */
export interface ProportionStat extends StatCommon {
  kind: "proportion";
  intervalMethod: "korn-graubard";
  /** interval: the reported interval, the union of the all-origins interval and every leave-one-origin-out interval;
   * it holds even if any one collected origin is unrepresentative (not several). intervalAllOrigins: the interval from
   * all origins alone. mostInfluential: the origin whose removal moves the estimate most.
   * bounds: the lowest and the highest figure any settlement of the questioned designs could give (outer bounds, section
   * 11.3); equal to [estimate, estimate] when nothing is questioned. */
  figure: Figure<{ estimate: number; interval: [number, number]; intervalAllOrigins: [number, number]; mostInfluential?: Influence; bounds: [number, number] }>;
  /** Catalogue designs listing the key: it exists as a standard size. Not use. */
  listedInCatalogues: number;
  /** Present only when proportion was given the chance option and the figure is an estimate. */
  chance?: ChanceAllowance;
}

/** Origin-weighted percentiles across designs of a per-design summary: the median of the values measured on the
 * key's sightings in the design ("value"), or the number of sightings of the key in the design ("perDesign"). */
export interface PercentileStat extends StatCommon {
  kind: "percentile";
  of: "value" | "perDesign";
  method: PercentileMethod;
  /** The percentile levels asked for. */
  qs: number[];
  figure: Figure<{ points: PercentilePoint[] }>;
}

/** The origin whose removal moves a figure most, and the figure without it. */
export interface Influence {
  origin: string;
  /** Designs of that origin in the figure's sample. */
  designs: number;
  estimateWithout: number;
  /** The interval computed without it. */
  intervalWithout: [number, number];
}

export type PercentilePoint =
  /** bounds: the lowest and the highest q-quantile any settlement of the questioned designs could give (section 11.3). */
  | { q: number; verdict: "estimate"; estimate: number; interval: [number, number]; intervalAllOrigins: [number, number]; essUsed: number; mostInfluential?: Influence; bounds: [number, number] }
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
