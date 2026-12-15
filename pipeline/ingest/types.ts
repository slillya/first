// Shared types for the ingestion step (package 23).
import type { LicenseClass } from "../../knowledge/license";
import type { KnowledgeStore } from "../../knowledge/store";
import type { ManifestEntry } from "../collect/types";
import type { Store } from "../collect/store";
import type { ModelClient } from "../extract-rules";

/** Numbers of rows a handler wrote, by kind (documents, chunks, qa_pairs, failures, changes, models, observations, candidates, ...). */
export type Counts = Record<string, number>;

export interface HandlerResult {
  counts: Counts;
  /** Why an item was skipped, or a note worth keeping in the ledger. */
  detail?: string;
  /**
   * Default "ok". "skipped" is a deliberate decision that is not retried until the handler version changes.
   * "error" is a failure the handler caught and recorded itself: it is counted as failed and retried on the next run.
   * "timeout" and "memory" are a model that ran out of time or memory: retried only on request (see the ledger).
   */
  status?: "ok" | "skipped" | "error" | "timeout" | "memory";
  /** For "error": the failure is not the item's fault (busy database, worker would not start), so it is not counted as an attempt. */
  transient?: boolean;
}

export interface IngestLimits {
  /** Models larger than this are recorded with a reason and not analysed. */
  maxModelBytes: number;
  /** Models with more triangles than this are recorded with a reason and not analysed. */
  maxTriangles: number;
  /** Time budget of one model, in milliseconds, for engines that can stop an analysis. */
  timeLimitMs?: number;
}

// Segmentation time grows faster than the triangle count (2,000 disjoint triangles took 36 s), so the
// triangle limit is low and the time limit is what really protects the run.
export const DEFAULT_LIMITS: IngestLimits = { maxModelBytes: 50 * 1024 * 1024, maxTriangles: 20_000, timeLimitMs: 30_000 };

export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
}

/** Tables whose rows an item can write and a version change can remove again. */
export type TrackedTable = "documents" | "qa_pairs" | "external_failures" | "external_changes" | "models";

export interface IngestContext {
  kb: KnowledgeStore;
  /** The collector's store: manifest and raw files under the data root. */
  store: Store;
  root: string;
  manifest: ManifestEntry[];
  force: boolean;
  /** Set only with --extract-rules and a configured client. */
  extractRules?: ModelClient;
  limits: IngestLimits;
  log: Logger;
  /** Directory for temporary files, removed at the end of the run. */
  tmpDir(): Promise<string>;
  /** Id of the downloaded model for a repository file (open-hardware "model" entries), if there is one. */
  modelIdFor(owner: string, repo: string, path: string): string | undefined;
  /** Known downloaded model paths of one repository. */
  modelPathsOf(owner: string, repo: string): string[];
  /** Note a row this item wrote, so that it can be removed when the handler version changes. */
  track(table: TrackedTable, id: string): void;
  /** Make sure a `sources` row exists for a manifest source, and return its id. */
  ensureSource(source: string): Promise<string>;
}

/** One handler per kind of collected item. */
export interface IngestHandler {
  id: string;
  /** Bump when the handler's output changes: finished items are then processed again. */
  version: number;
  /**
   * License classes this handler accepts. Absent: any entry with a non-empty license (text kept for
   * private reference, whatever its class). An entry of another class is refused under the license gate.
   */
  licenseClasses?: LicenseClass[];
  matches(entry: ManifestEntry): boolean;
  /** Throw to record a failed item. `body` is empty for items that are directories (clones). */
  ingest(ctx: IngestContext, entry: ManifestEntry, body: Buffer): Promise<HandlerResult>;
}
