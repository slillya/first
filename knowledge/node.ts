// Node helpers: open a local knowledge base file with the schema and seed loaded. Node only.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { nodeSqliteDriver } from "./drivers/node-sqlite";
import { SEED_RULES, SEED_SOURCES } from "./seed-search";
import { KnowledgeStore } from "./store";
import type { Embedder } from "./types";

export const SCHEMA_PATH = fileURLToPath(new URL("./schema.sql", import.meta.url));
export const DEFAULT_DB = fileURLToPath(new URL("./kb.sqlite", import.meta.url));

export function schemaSql(): string {
  return readFileSync(SCHEMA_PATH, "utf8");
}

/** Open a store on a SQLite file (":memory:" for tests), creating tables. Seeds rules and sources when `seed` is true. */
export async function openLocalStore(path = DEFAULT_DB, opts: { seed?: boolean; embedder?: Embedder | null } = {}): Promise<KnowledgeStore> {
  const store = new KnowledgeStore(nodeSqliteDriver(path), opts.embedder ?? null);
  await store.init(schemaSql());
  if (opts.seed) await store.seed(SEED_RULES, SEED_SOURCES);
  return store;
}
