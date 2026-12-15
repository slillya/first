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

// Whole analysis of one model in the worker (parse, segment, recognize, rules), seconds and peak resident memory of
// the child, measured on the build machine on 2026-12-15 with a load average of about 11 (busy machine):
//   triangles   many separate bodies   unwelded soup        one body, many features
//     20,000        0.9 s / 149 MB       0.6 s / 143 MB       (51,000: 1.3 s / 158 MB)
//    100,000        2.4 s / 315 MB       2.5 s / 363 MB       (109,000: 1.9 s / 226 MB)
//    200,000        4.2 s / 548 MB       5.2 s / 661 MB       not measured
//    500,000       12.4 s / 1213 MB     19.5 s / 1296 MB      not measured
// The limit is the largest size whose worst family finishes within a third of the time limit (10 s of 30 s): 200,000.
// At 500,000 the soup took twice that on this machine. The recognizer also stops itself 5 s before the time limit
// (see analysis.ts), and the kill after the time limit stays as the backstop.
export const DEFAULT_LIMITS: IngestLimits = { maxModelBytes: 50 * 1024 * 1024, maxTriangles: 200_000, timeLimitMs: 30_000 };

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
