// Opens the bundle database: the knowledge schema plus the collected-data tables.
import { readFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openLocalStore } from "../../knowledge/node";
import type { KnowledgeStore } from "../../knowledge/store";

export const COLLECTED_SQL_PATH = fileURLToPath(new URL("../../knowledge/collected.sql", import.meta.url));

export const collectedSql = (): string => readFileSync(COLLECTED_SQL_PATH, "utf8");

/** Add the collected-data tables to an open store. Safe to call on every run. */
export async function initCollected(kb: KnowledgeStore): Promise<void> {
  await kb.db.exec(collectedSql());
  // A database made by the first version of this step has no attempts column.
  const cols = await kb.db.all<{ name: string }>("SELECT name FROM pragma_table_info('ingested')");
  if (!cols.some((c) => c.name === "attempts")) await kb.db.run("ALTER TABLE ingested ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1");
}

/** Open (creating if needed) <data>/dezeigner.sqlite with the knowledge schema and the collected tables. */
export async function openBundleStore(file: string, opts: Parameters<typeof openLocalStore>[1] = {}): Promise<KnowledgeStore> {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });
  const kb = await openLocalStore(file, opts);
  await initCollected(kb);
  return kb;
}
