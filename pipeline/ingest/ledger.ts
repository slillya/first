// The `ingested` ledger: which item (by sha256) a handler version has finished.
import type { SqlDriver } from "../../knowledge/driver";

/** After this many failed attempts an item is left alone unless --retry-errors is given. */
export const MAX_ATTEMPTS = 3;

/** timeout and memory: a model that ran out of time or memory. They are not failures of the item, and are tried again only on request. */
export type LedgerStatus = "ok" | "skipped" | "error" | "timeout" | "memory";

export interface LedgerRow {
  sha256: string;
  source: string;
  url: string;
  handler: string;
  handler_version: number;
  status: LedgerStatus;
  detail: string | null;
  rows_written: number;
  /** An error that is not the item's fault (a busy database, a worker that would not start): it is not counted as an attempt. */
  transient?: boolean;
}

/** done: finished. gave-up: failed MAX_ATTEMPTS times. todo: never tried, or failed fewer times. */
export type LedgerState = "done" | "gave-up" | "todo";

export class Ledger {
  constructor(private db: SqlDriver) {}

  async get(sha256: string, handler: string, version: number): Promise<(LedgerRow & { attempts: number }) | undefined> {
    const rows = await this.db.all<LedgerRow & { attempts: number }>("SELECT * FROM ingested WHERE sha256 = ? AND handler = ? AND handler_version = ?", [sha256, handler, version]);
    return rows[0];
  }

  /**
   * Finished items (ok and skipped) are not processed again. Error rows are retried until they have failed MAX_ATTEMPTS times.
   * A timeout is retried with --retry-errors or when the time limit is larger than the one that failed, and a memory failure
   * with --retry-errors.
   */
  async state(sha256: string, handler: string, version: number, o: { retryErrors?: boolean; timeLimitMs?: number } = {}): Promise<LedgerState> {
    const r = await this.get(sha256, handler, version);
    if (!r) return "todo";
    if (r.status === "ok" || r.status === "skipped") return "done";
    if (o.retryErrors) return "todo";
    if (r.status === "error") return r.attempts >= MAX_ATTEMPTS ? "gave-up" : "todo";
    if (r.status === "timeout") {
      const m = /time limit of ([\d.]+) s/.exec(r.detail ?? "");
      return m && o.timeLimitMs && o.timeLimitMs > Number(m[1]) * 1000 + 50 ? "todo" : "done";
    }
    return "done"; // memory
  }

  /** Write the outcome. An identical finished row is left alone, so a repeated run writes nothing. A repeated failure counts an attempt. */
  async record(row: LedgerRow): Promise<void> {
    const old = await this.get(row.sha256, row.handler, row.handler_version);
    if (row.status !== "error" && row.status !== "timeout" && row.status !== "memory" && old && old.status === row.status && (old.detail ?? "") === (row.detail ?? "") && old.rows_written === row.rows_written && old.url === row.url) return;
    const attempts = row.status !== "error" ? 1 : row.transient ? (old?.status === "error" ? old.attempts : 0) : old?.status === "error" ? old.attempts + 1 : 1;
    await this.db.run(
      `INSERT INTO ingested (sha256, source, url, handler, handler_version, status, detail, rows_written, attempts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sha256, handler, handler_version) DO UPDATE SET source = excluded.source, url = excluded.url, status = excluded.status,
         detail = excluded.detail, rows_written = excluded.rows_written, attempts = excluded.attempts, ingested_at = datetime('now')`,
      [row.sha256, row.source, row.url, row.handler, row.handler_version, row.status, row.detail, row.rows_written, attempts],
    );
  }
}
