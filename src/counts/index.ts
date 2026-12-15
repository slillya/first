// Seen-before counts (plan section 9.8). Frequency is "common", never "good": nothing here maps a count to the status or
// grade of a rule, and nothing should be built on it that does.
export * from "./types";
export { buildIndex, designsFromSightings, proportion, percentile, ownerCount, rate, possiblyOneAuthor, possibleRepostSites, DEFAULT_THRESHOLDS } from "./estimator";
export type { CountIndex, PercentileOptions, ProportionOptions, LinkOptions } from "./estimator";
export { offSizeDensity, designChance, widenedLower, CHANCE_BAND_MM, CHANCE_MIN_FREE_MM, CHANCE_ADD } from "./chance";
export type { OffSizeDensity, DensityInput } from "./chance";
export { forkFileOrigin, forkNetworkRoles, forkNetworkLineage } from "./forks";
export type { ForkFile, ForkHolder, ForkAttribution, ForkFileOrigin, NetworkFile, NetworkRole, LineageTree, LineageFork, LineageFile, LineageRole } from "./forks";
export { statRows, stratumCode, gateOf, ENTRY_HANDLING } from "./rows";
export type { StatRow, Gate, GateReason } from "./rows";
export { wilson, kornGraubard, betaQuantile, lnGamma, kishEss, weightedQuantile, weightedQuantileSorted, median, tQuantile, normalQuantile, makeRng } from "./stats";
