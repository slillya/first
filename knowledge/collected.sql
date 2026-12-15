-- Public records collected from the open web by the collectors (package 22) and
-- turned into rows by the ingestion step (package 23). Plain SQL, valid on SQLite
-- and Cloudflare D1. These tables are deliberately separate from the owner's own
-- PLM tables (plm.sql): nothing here is a record of the owner's products.
-- Keep this file free of semicolons inside comments and string literals, because
-- the statement splitter in driver.ts splits on every semicolon.

-- Ledger: one row per finished item and handler version. An item whose sha256 is
-- already here with status ok or skipped for the same handler and version is
-- not processed again. Status error rows are retried on the next run.
CREATE TABLE IF NOT EXISTS ingested (
  sha256 TEXT NOT NULL,
  source TEXT NOT NULL,
  url TEXT NOT NULL,
  handler TEXT NOT NULL,
  handler_version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'skipped', 'error')),
  detail TEXT,
  rows_written INTEGER NOT NULL DEFAULT 0,
  ingested_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (sha256, handler, handler_version)
);
CREATE INDEX IF NOT EXISTS ingested_source ON ingested (source, status);

-- Recalls, complaints and closed bug reports: what failed in the field and what fixed it.
CREATE TABLE IF NOT EXISTS external_failures (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  kind TEXT NOT NULL,            -- recall, complaint or bug report
  title TEXT NOT NULL,
  product TEXT,
  component TEXT,
  hazard TEXT,                   -- hazard or failure text
  remedy TEXT,
  event_date TEXT,
  units_affected INTEGER,
  url TEXT,
  license TEXT NOT NULL,
  document_id TEXT,              -- document holding the narrative as searchable text
  model_id TEXT                  -- corpus model this record is about, when known
);
CREATE INDEX IF NOT EXISTS external_failures_source ON external_failures (source, kind);
CREATE INDEX IF NOT EXISTS external_failures_model ON external_failures (model_id);

-- Commits of public hardware repositories: what changed in a part and why.
CREATE TABLE IF NOT EXISTS external_changes (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  repository TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  change_date TEXT,
  message TEXT NOT NULL,
  files TEXT NOT NULL DEFAULT '[]',   -- JSON array of file paths
  reason TEXT NOT NULL,               -- reason category from the keyword table, unknown when none matches
  url TEXT,
  license TEXT NOT NULL,
  document_id TEXT,
  model_id TEXT
);
CREATE INDEX IF NOT EXISTS external_changes_repo ON external_changes (repository);
CREATE INDEX IF NOT EXISTS external_changes_reason ON external_changes (reason);
CREATE INDEX IF NOT EXISTS external_changes_model ON external_changes (model_id);

-- Questions with an accepted answer. The two texts are the document's two chunks.
CREATE TABLE IF NOT EXISTS qa_pairs (
  id TEXT PRIMARY KEY,
  site TEXT NOT NULL,
  question_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  score INTEGER,
  answer_score INTEGER,
  tags TEXT NOT NULL DEFAULT '[]',    -- JSON array
  url TEXT,
  license TEXT NOT NULL,
  attribution TEXT NOT NULL,
  document_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS qa_pairs_site ON qa_pairs (site, question_id);
