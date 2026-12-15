-- Knowledge base schema. One schema for local SQLite (node:sqlite) and Cloudflare D1.
-- JSON columns hold arrays/objects as text; FTS5 provides BM25 full-text search.

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  publisher TEXT,
  year INTEGER,
  url TEXT,
  license TEXT NOT NULL
);

-- Design rules with explicit trust status. applies_* are JSON arrays; empty means "any".
CREATE TABLE IF NOT EXISTS rules (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  statement TEXT NOT NULL,
  applies_features TEXT NOT NULL DEFAULT '[]',
  applies_families TEXT NOT NULL DEFAULT '[]',
  applies_processes TEXT NOT NULL DEFAULT '[]',
  check_expr TEXT,
  severity TEXT NOT NULL CHECK (severity IN ('error', 'warn', 'info')),
  source_id TEXT,
  confidence TEXT,
  status TEXT NOT NULL CHECK (status IN ('seed', 'candidate', 'verified', 'rejected')),
  quote TEXT,          -- verbatim supporting quote for extracted candidates
  locator TEXT,        -- where in the source the quote is (page, section)
  document_id TEXT,    -- document the candidate was extracted from
  review_note TEXT,
  embedding BLOB,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE VIRTUAL TABLE IF NOT EXISTS rules_fts USING fts5(id UNINDEXED, title, statement, tags);

-- Ingested reference documents and their chunks.
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  uri TEXT,
  source_id TEXT,
  license TEXT NOT NULL,
  sha256 TEXT,
  ingested_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL,
  ord INTEGER NOT NULL,
  text TEXT NOT NULL,
  locator TEXT,
  embedding BLOB
);
CREATE INDEX IF NOT EXISTS chunks_doc ON chunks (document_id, ord);

CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, content='chunks', content_rowid='id');

-- Corpus of analysed models and one observation per recognised feature.
CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  uri TEXT,
  title TEXT,
  license TEXT NOT NULL,
  format TEXT,
  triangles INTEGER,
  error TEXT,
  analyzed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model_id TEXT NOT NULL,
  feature_type TEXT NOT NULL,
  metrics TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS observations_type ON observations (feature_type);

-- User accept / reject on findings, for the learning loop.
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  finding_id TEXT NOT NULL,
  rule_id TEXT,
  verdict TEXT NOT NULL CHECK (verdict IN ('accept', 'reject')),
  note TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
