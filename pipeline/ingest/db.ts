// Opens the bundle database: the knowledge schema plus the collected-data tables.
import { readFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openLocalStore } from "../../knowledge/node";
import type { KnowledgeStore } from "../../knowledge/store";

/** How long a statement waits for a lock held by another connection. */
export const BUSY_TIMEOUT_MS = 5000;

export const COLLECTED_SQL_PATH = fileURLToPath(new URL("../../knowledge/collected.sql", import.meta.url));

export const collectedSql = (): string => readFileSync(COLLECTED_SQL_PATH, "utf8");

/** The seen-before counts tables (package 99 part B). */
export const COUNTS_SQL_PATH = fileURLToPath(new URL("../../knowledge/counts.sql", import.meta.url));

export const countsSql = (): string => readFileSync(COUNTS_SQL_PATH, "utf8");

/** Add the collected-data tables to an open store. Safe to call on every run. */
export async function initCollected(kb: KnowledgeStore): Promise<void> {
  await kb.db.exec(collectedSql());
  // A database made by the first version of this step has no attempts column.
  const cols = await kb.db.all<{ name: string }>("SELECT name FROM pragma_table_info('ingested')");
  if (!cols.some((c) => c.name === "attempts")) await kb.db.run("ALTER TABLE ingested ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1");
  // The status check of the first version did not allow timeout and memory: rebuild the table with the new check.
  const [def] = await kb.db.all<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ingested'");
  if (def && !def.sql.includes("'timeout'")) {
    await kb.db.run("ALTER TABLE ingested RENAME TO ingested_old");
    await kb.db.run("DROP INDEX IF EXISTS ingested_source");
    await kb.db.exec(collectedSql());
    await kb.db.run("INSERT INTO ingested (sha256, source, url, handler, handler_version, status, detail, rows_written, attempts, ingested_at) SELECT sha256, source, url, handler, handler_version, status, detail, rows_written, attempts, ingested_at FROM ingested_old");
    await kb.db.run("DROP TABLE ingested_old");
  }
  await kb.db.exec(countsSql());
}

/** Open (creating if needed) <data>/dezeigner.sqlite with the knowledge schema and the collected tables. */
export async function openBundleStore(file: string, opts: Parameters<typeof openLocalStore>[1] & { busyTimeoutMs?: number } = {}): Promise<KnowledgeStore> {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const kb = await openLocalStore(file, opts);
  // Another process (embedding, the bundle step) may hold the database for a moment: wait instead of failing at once.
  await kb.db.all(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(opts.busyTimeoutMs ?? BUSY_TIMEOUT_MS))}`);
  await initCollected(kb);
  return kb;
}
