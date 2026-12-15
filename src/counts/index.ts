// Seen-before counts (plan section 9.8). Frequency is "common", never "good": nothing here maps a count to the status or
// grade of a rule, and nothing should be built on it that does.
export * from "./types";
export { buildIndex, designsFromSightings, proportion, percentile, ownerCount, rate, possiblyOneAuthor, possibleRepostSites, DEFAULT_THRESHOLDS } from "./estimator";
export type { CountIndex, PercentileOptions, LinkOptions } from "./estimator";
export { statRows, stratumCode, ENTRY_HANDLING } from "./rows";
export type { StatRow } from "./rows";
export { wilson, kornGraubard, betaQuantile, lnGamma, kishEss, weightedQuantile, weightedQuantileSorted, median, tQuantile, normalQuantile, makeRng } from "./stats";
