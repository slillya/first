// Browser-safe entry point: types and pure functions. ExpertStore (./store) has no Node imports either,
// but needs a SQL driver.
export * from "./types";
export * from "./similarity";
export * from "./scoring";
export * from "./precedent";
export * from "./interview";
export * from "./evaluate";
export { syntheticDataset, SYNTHETIC_PERMISSIBLE_STRAIN } from "./synthetic";
export { ExpertStore, ExpertError, type JudgementInput, type ExpertStoreOptions } from "./store";
