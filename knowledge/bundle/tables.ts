// Tables the bundle step owns. Plain statements, no triggers.
import type { DatabaseSync } from "node:sqlite";

export const BUNDLE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS chunk_vectors (chunk_id INTEGER PRIMARY KEY, vec BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS bundle_meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS observation_stats (
  feature_type TEXT NOT NULL,
  metric TEXT NOT NULL,
  n INTEGER NOT NULL,
  min REAL,
  p05 REAL,
  p10 REAL,
  p25 REAL,
  p50 REAL,
  p75 REAL,
  p90 REAL,
  p95 REAL,
  max REAL,
  share_true REAL,
  PRIMARY KEY (feature_type, metric)
)`;

export function ensureBundleTables(db: DatabaseSync): void {
  for (const stmt of BUNDLE_TABLES_SQL.split(";")) if (stmt.trim()) db.exec(stmt);
}

export function getMeta(db: DatabaseSync, key: string): string | null {
  const r = db.prepare("SELECT value FROM bundle_meta WHERE key = ?").get(key) as { value: string } | undefined;
  return r?.value ?? null;
}

export function setMeta(db: DatabaseSync, key: string, value: string | number): void {
  db.prepare("INSERT INTO bundle_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value));
}

export function deleteMeta(db: DatabaseSync, key: string): void {
  db.prepare("DELETE FROM bundle_meta WHERE key = ?").run(key);
}

export function tableExists(db: DatabaseSync, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(name);
}
