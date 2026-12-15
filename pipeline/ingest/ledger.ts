// The `ingested` ledger: which item (by sha256) a handler version has finished.
import type { SqlDriver } from "../../knowledge/driver";

/** After this many failed attempts an item is left alone unless --retry-errors is given. */
export const MAX_ATTEMPTS = 3;

export interface LedgerRow {
  sha256: string;
  source: string;
  url: string;
  handler: string;
  handler_version: number;
  status: "ok" | "skipped" | "error";
  detail: string | null;
  rows_written: number;
  attempts?: number;
}

/** done: finished. gave-up: failed MAX_ATTEMPTS times. todo: never tried, or failed fewer times. */
export type LedgerState = "done" | "gave-up" | "todo";

export class Ledger {
  constructor(private db: SqlDriver) {}

  async get(sha256: string, handler: string, version: number): Promise<(LedgerRow & { attempts: number }) | undefined> {
    const rows = await this.db.all<LedgerRow & { attempts: number }>("SELECT * FROM ingested WHERE sha256 = ? AND handler = ? AND handler_version = ?", [sha256, handler, version]);
    return rows[0];
  }

  /** Finished items (ok and skipped) are not processed again. Error rows are retried until they have failed MAX_ATTEMPTS times. */
  async state(sha256: string, handler: string, version: number, retryErrors = false): Promise<LedgerState> {
    const r = await this.get(sha256, handler, version);
    if (!r) return "todo";
    if (r.status !== "error") return "done";
    return !retryErrors && r.attempts >= MAX_ATTEMPTS ? "gave-up" : "todo";
  }

  /** Write the outcome. An identical finished row is left alone, so a repeated run writes nothing. A repeated failure counts an attempt. */
  async record(row: LedgerRow): Promise<void> {
    const old = await this.get(row.sha256, row.handler, row.handler_version);
    if (row.status !== "error" && old && old.status === row.status && (old.detail ?? "") === (row.detail ?? "") && old.rows_written === row.rows_written && old.url === row.url) return;
    const attempts = row.status === "error" ? (old?.status === "error" ? old.attempts + 1 : 1) : 1;
    await this.db.run(
      `INSERT INTO ingested (sha256, source, url, handler, handler_version, status, detail, rows_written, attempts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sha256, handler, handler_version) DO UPDATE SET source = excluded.source, url = excluded.url, status = excluded.status,
         detail = excluded.detail, rows_written = excluded.rows_written, attempts = excluded.attempts, ingested_at = datetime('now')`,
      [row.sha256, row.source, row.url, row.handler, row.handler_version, row.status, row.detail, row.rows_written, attempts],
    );
  }
}
