// Shared types for the collector framework.

export type RobotsDecision = "allowed" | "disallowed" | "unknown";

/** One line of manifest.jsonl: one fetch attempt. */
export interface ManifestEntry {
  source: string;
  url: string;
  fetchedAt: string;
  /** Empty string when nothing was stored (failed or refused fetch). */
  sha256: string;
  bytes: number;
  contentType: string;
  /** Relative to the data root; empty when nothing was stored. */
  path: string;
  license: string;
  licenseNote: string;
  robots: RobotsDecision;
  /** HTTP status; 0 when no response was received or the request was refused. */
  status: number;
  title?: string;
  meta?: Record<string, unknown>;
}

export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

/** An entry of a seeds/<id>.json list. Seeds are data the owner edits. */
export interface Seed {
  url: string;
  title: string;
  license: string;
  licenseNote?: string;
  note?: string;
  /** False until a person has opened the URL and confirmed it is what the note says. */
  verified: boolean;
  /** Connector-specific variant, e.g. "ntrs-search" or "github-repo". */
  kind?: string;
  /** For page walkers: follow same-host links on the fetched HTML page. */
  follow?: { pattern: string; max?: number };
  /** For the datasets connector: the dataset id this entry belongs to. */
  dataset?: string;
  /** Free-form extras (search query, category name). */
  query?: string;
  /**
   * How the item was reached, for the seen-before counts: "browse" (the default for a list of repositories), "catalogue", or
   * "search:<query text>" when the entry stands for a search. Recorded in the manifest meta of model and clone entries.
   */
  route?: string;
  /** Class of source ("open-hardware (hand-picked)"), process and domain of the items this seed leads to. Default "unknown". */
  sourceClass?: string;
  process?: string;
  domain?: string;
}

export interface FetchRequestOptions {
  license: string;
  licenseNote?: string;
  title?: string;
  meta?: Record<string, unknown>;
  /** "model" stores under models/ instead of raw/<source>/. */
  kind?: "raw" | "model";
  accept?: string;
  /** Extra request headers (never cookies). Dropped on cross-host redirects. */
  headers?: Record<string, string>;
  maxBytes?: number;
  /** Fetch even if the manifest already has a success for this URL. */
  force?: boolean;
}

export type OutcomeStatus = "fetched" | "skipped" | "planned" | "failed" | "refused" | "limit";

export interface FetchOutcome {
  status: OutcomeStatus;
  url: string;
  entry?: ManifestEntry;
  /** Body for fetched and skipped (read back from the raw store) outcomes. */
  body?: Buffer;
  contentType?: string;
  message?: string;
}

export interface Summary {
  fetched: number;
  skipped: number;
  planned: number;
  failed: number;
  refused: number;
  limitHit: boolean;
  /** Notices worth showing in the run summary (waits, skipped hosts). */
  notes: string[];
}

export interface CollectContext {
  source: string;
  seeds: Seed[];
  /** Maximum number of new network fetches in this run (Infinity when unset). */
  limit: number;
  dryRun: boolean;
  log: Logger;
  /** Parsed CLI options such as only, accept-license, models, clone-depth. */
  options: Record<string, string | boolean>;
  /** Fetch one URL through the polite fetcher and record it. */
  fetch(url: string, opts: FetchRequestOptions): Promise<FetchOutcome>;
  /** Fetches still allowed under --limit. */
  remaining(): number;
  sleep(ms: number): Promise<void>;
  /** Record a non-HTTP item (e.g. a git clone) in the manifest. Counts as one fetch against the limit. */
  record(entry: ManifestEntry): Promise<void>;
  /** Move a local file into the content-addressed store with a manifest line. No-op in a dry run. */
  adoptFile(file: string, opts: Omit<FetchRequestOptions, "headers" | "accept" | "force"> & { url: string; contentType: string }): Promise<ManifestEntry | undefined>;
  dataRoot: string;
}

export interface Connector {
  id: string;
  description: string;
  /** What this source stands in for, from the plan's table. */
  standsInFor: string;
  licensePosition: string;
  /** True only when the connector has been run against the live service. */
  liveTested: boolean;
  /** Per-source download size cap in bytes; --max-mb overrides it. */
  maxBytes?: number;
  /** Opt-in sources are skipped by "collect all". */
  optIn?: boolean;
  /** Seeds used when seeds/<id>.json is absent. */
  defaultSeeds?: Seed[];
  collect(ctx: CollectContext): Promise<void> | AsyncIterable<FetchOutcome>;
}

export const SUCCESS = (status: number): boolean => status >= 200 && status < 300;
