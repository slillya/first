// The `ingested` ledger: which item (by sha256) a handler version has finished.
import type { SqlDriver } from "../../knowledge/driver";

export interface LedgerRow {
  sha256: string;
  source: string;
  url: string;
  handler: string;
  handler_version: number;
  status: "ok" | "skipped" | "error";
  detail: string | null;
  rows_written: number;
}

export class Ledger {
  constructor(private db: SqlDriver) {}

  async get(sha256: string, handler: string, version: number): Promise<LedgerRow | undefined> {
    const rows = await this.db.all<LedgerRow>("SELECT * FROM ingested WHERE sha256 = ? AND handler = ? AND handler_version = ?", [sha256, handler, version]);
    return rows[0];
  }

  /** Finished items are not processed again: ok and skipped. Error rows are retried. */
  async isDone(sha256: string, handler: string, version: number): Promise<boolean> {
    const r = await this.get(sha256, handler, version);
    return !!r && r.status !== "error";
  }

  /** Write the outcome. An identical row is left alone, so a repeated run writes nothing. */
  async record(row: LedgerRow): Promise<void> {
    const old = await this.get(row.sha256, row.handler, row.handler_version);
    if (old && old.status === row.status && (old.detail ?? "") === (row.detail ?? "") && old.rows_written === row.rows_written && old.url === row.url) return;
    await this.db.run(
      `INSERT INTO ingested (sha256, source, url, handler, handler_version, status, detail, rows_written) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sha256, handler, handler_version) DO UPDATE SET source = excluded.source, url = excluded.url, status = excluded.status,
         detail = excluded.detail, rows_written = excluded.rows_written, ingested_at = datetime('now')`,
      [row.sha256, row.source, row.url, row.handler, row.handler_version, row.status, row.detail, row.rows_written],
    );
  }
}
