-- PLM records and expert capture. One schema for local SQLite (node:sqlite) and Cloudflare D1.
-- Apply with src/plm/sql.ts splitSql (trigger bodies contain semicolons; knowledge/driver.ts splitStatements does not handle them).
-- JSON columns hold objects or arrays as text. Times are ISO 8601 UTC strings written by the application.
--
-- Integrity rules enforced in the database, not only in code:
--   * a revision that has left draft cannot have its content changed, and cannot be deleted;
--   * a released revision can only become obsolete; an obsolete revision never changes;
--   * BOM lines of a revision that has left draft cannot be added, changed or removed;
--   * the audit log and per-finding dispositions are append-only.

CREATE TABLE IF NOT EXISTS plm_items (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,          -- part number
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('part', 'assembly', 'purchased')),
  description TEXT,
  supplier TEXT,                        -- purchased items
  supplier_part_number TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plm_revisions (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES plm_items (id),
  rev TEXT NOT NULL,                    -- A, B, C ... (ASME Y14.35 letters; I, O, Q, S, X, Z skipped)
  seq INTEGER NOT NULL,                 -- 1, 2, 3 ...
  state TEXT NOT NULL CHECK (state IN ('draft', 'in_review', 'released', 'obsolete')),
  previous_revision_id TEXT REFERENCES plm_revisions (id),
  document TEXT,                        -- JSON snapshot of the part or assembly document
  geometry_hash TEXT,
  features TEXT,                        -- JSON PartFeatures from the recognizer
  material TEXT,
  process TEXT,
  finish TEXT,
  mass REAL,                            -- kg
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  released_by TEXT,
  released_at TEXT,
  UNIQUE (item_id, seq),
  UNIQUE (item_id, rev)
);
CREATE INDEX IF NOT EXISTS plm_revisions_item ON plm_revisions (item_id, seq);

-- Content of a revision is frozen once it leaves draft. Only state and release stamps may change, along legal transitions.
CREATE TRIGGER IF NOT EXISTS plm_revisions_frozen
BEFORE UPDATE ON plm_revisions
WHEN OLD.state <> 'draft' AND (
  NEW.item_id IS NOT OLD.item_id OR NEW.rev IS NOT OLD.rev OR NEW.seq IS NOT OLD.seq OR
  NEW.previous_revision_id IS NOT OLD.previous_revision_id OR NEW.document IS NOT OLD.document OR
  NEW.geometry_hash IS NOT OLD.geometry_hash OR NEW.features IS NOT OLD.features OR NEW.material IS NOT OLD.material OR
  NEW.process IS NOT OLD.process OR NEW.finish IS NOT OLD.finish OR NEW.mass IS NOT OLD.mass OR
  NEW.created_by IS NOT OLD.created_by OR NEW.created_at IS NOT OLD.created_at)
BEGIN
  SELECT RAISE(ABORT, 'revision is frozen: only draft revisions can be modified');
END;

CREATE TRIGGER IF NOT EXISTS plm_revisions_transition
BEFORE UPDATE OF state ON plm_revisions
WHEN NOT (
  NEW.state = OLD.state OR
  (OLD.state = 'draft' AND NEW.state = 'in_review') OR
  (OLD.state = 'in_review' AND NEW.state IN ('draft', 'released')) OR
  (OLD.state = 'released' AND NEW.state = 'obsolete'))
BEGIN
  SELECT RAISE(ABORT, 'illegal lifecycle transition');
END;

CREATE TRIGGER IF NOT EXISTS plm_revisions_release_stamps
BEFORE UPDATE ON plm_revisions
WHEN OLD.state IN ('released', 'obsolete') AND (NEW.released_by IS NOT OLD.released_by OR NEW.released_at IS NOT OLD.released_at)
BEGIN
  SELECT RAISE(ABORT, 'release stamps cannot change');
END;

CREATE TRIGGER IF NOT EXISTS plm_revisions_no_delete
BEFORE DELETE ON plm_revisions
WHEN OLD.state <> 'draft'
BEGIN
  SELECT RAISE(ABORT, 'only draft revisions can be deleted');
END;

-- Bill of materials: lines belong to a parent revision and point at a child item (optionally pinned to a child revision).
CREATE TABLE IF NOT EXISTS plm_bom_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_revision_id TEXT NOT NULL REFERENCES plm_revisions (id),
  child_item_id TEXT NOT NULL REFERENCES plm_items (id),
  child_revision_id TEXT REFERENCES plm_revisions (id),
  quantity REAL NOT NULL CHECK (quantity > 0),
  find_number INTEGER,
  note TEXT
);
CREATE INDEX IF NOT EXISTS plm_bom_parent ON plm_bom_lines (parent_revision_id);
CREATE INDEX IF NOT EXISTS plm_bom_child ON plm_bom_lines (child_item_id);

CREATE TRIGGER IF NOT EXISTS plm_bom_frozen_insert
BEFORE INSERT ON plm_bom_lines
WHEN (SELECT state FROM plm_revisions WHERE id = NEW.parent_revision_id) IS NOT 'draft'
BEGIN
  SELECT RAISE(ABORT, 'BOM of a non-draft revision is frozen');
END;

CREATE TRIGGER IF NOT EXISTS plm_bom_frozen_update
BEFORE UPDATE ON plm_bom_lines
WHEN (SELECT state FROM plm_revisions WHERE id = OLD.parent_revision_id) IS NOT 'draft'
BEGIN
  SELECT RAISE(ABORT, 'BOM of a non-draft revision is frozen');
END;

CREATE TRIGGER IF NOT EXISTS plm_bom_frozen_delete
BEFORE DELETE ON plm_bom_lines
WHEN (SELECT state FROM plm_revisions WHERE id = OLD.parent_revision_id) IS NOT 'draft'
BEGIN
  SELECT RAISE(ABORT, 'BOM of a non-draft revision is frozen');
END;

-- Engineering change: from one revision to the next, with a reason category.
CREATE TABLE IF NOT EXISTS plm_changes (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,          -- ECO number
  item_id TEXT NOT NULL REFERENCES plm_items (id),
  from_revision_id TEXT NOT NULL REFERENCES plm_revisions (id),
  to_revision_id TEXT NOT NULL UNIQUE REFERENCES plm_revisions (id),
  reason_category TEXT NOT NULL CHECK (reason_category IN
    ('design-error', 'manufacturability', 'cost', 'performance', 'quality', 'field-failure', 'supplier', 'customer', 'regulatory', 'other')),
  description TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Reviews of a revision (automated or by a person) and what was decided about each finding.
CREATE TABLE IF NOT EXISTS plm_reviews (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES plm_revisions (id),
  reviewer TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('automated', 'expert')),
  findings TEXT NOT NULL DEFAULT '[]',  -- JSON Finding[] as presented to the reviewer
  summary TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS plm_reviews_revision ON plm_reviews (revision_id);

-- One row per decision on a finding. 'added' is an expert-raised finding the system missed.
-- Corrections are new rows; rows are never edited.
CREATE TABLE IF NOT EXISTS plm_dispositions (
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES plm_reviews (id),
  revision_id TEXT NOT NULL REFERENCES plm_revisions (id),
  finding_id TEXT,                      -- null for 'added'
  feature_id TEXT,
  feature_type TEXT,
  rule_id TEXT,
  disposition TEXT NOT NULL CHECK (disposition IN ('agree', 'disagree', 'severity-changed', 'added')),
  original_severity TEXT CHECK (original_severity IN ('error', 'warn', 'info')),
  severity TEXT CHECK (severity IN ('error', 'warn', 'info')), -- the expert's severity; null when the expert says there is no issue
  title TEXT,
  reason TEXT NOT NULL,
  fix TEXT,
  measured TEXT NOT NULL DEFAULT '{}',  -- JSON Record<string, number>: the values the judgement was made on
  expert TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS plm_dispositions_revision ON plm_dispositions (revision_id);
CREATE INDEX IF NOT EXISTS plm_dispositions_rule ON plm_dispositions (rule_id);

CREATE TRIGGER IF NOT EXISTS plm_dispositions_append_only_u
BEFORE UPDATE ON plm_dispositions
BEGIN
  SELECT RAISE(ABORT, 'dispositions are append-only');
END;
CREATE TRIGGER IF NOT EXISTS plm_dispositions_append_only_d
BEFORE DELETE ON plm_dispositions
BEGIN
  SELECT RAISE(ABORT, 'dispositions are append-only');
END;

CREATE TABLE IF NOT EXISTS plm_manufacturing (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES plm_revisions (id),
  vendor TEXT NOT NULL,
  process TEXT,                         -- catalog process id where known
  quantity INTEGER,
  unit_cost REAL,
  tooling_cost REAL,
  currency TEXT,
  lead_time_days REAL,
  dfm_feedback TEXT,
  recorded_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS plm_manufacturing_revision ON plm_manufacturing (revision_id);

CREATE TABLE IF NOT EXISTS plm_inspections (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES plm_revisions (id),
  feature_id TEXT,
  characteristic TEXT NOT NULL,         -- "bore diameter", "flatness"
  nominal REAL NOT NULL,
  tol_minus REAL NOT NULL,              -- lower deviation, signed (e.g. -0.05)
  tol_plus REAL NOT NULL,               -- upper deviation, signed (e.g. +0.05)
  measured REAL NOT NULL,
  unit TEXT NOT NULL DEFAULT 'mm',
  in_tolerance INTEGER NOT NULL CHECK (in_tolerance IN (0, 1)),
  process TEXT,
  machine TEXT,
  lot TEXT,
  instrument TEXT,
  inspector TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (tol_minus <= tol_plus)
);
CREATE INDEX IF NOT EXISTS plm_inspections_revision ON plm_inspections (revision_id);

CREATE TABLE IF NOT EXISTS plm_tests (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES plm_revisions (id),
  feature_id TEXT,
  name TEXT NOT NULL,                   -- "snap tab pull-out", "1000-cycle latch"
  method TEXT,
  result TEXT NOT NULL CHECK (result IN ('pass', 'fail', 'info')),
  value REAL,
  unit TEXT,
  lower_limit REAL,
  upper_limit REAL,
  notes TEXT,
  tested_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS plm_tests_revision ON plm_tests (revision_id);

CREATE TABLE IF NOT EXISTS plm_failures (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES plm_revisions (id),
  feature_id TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('field', 'ncr', 'test', 'fmea', 'other')),
  mode TEXT NOT NULL,                   -- "cracked at tab root"
  cause TEXT,
  corrective_action TEXT,
  severity TEXT CHECK (severity IN ('error', 'warn', 'info')),
  count INTEGER NOT NULL DEFAULT 1,
  reported_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS plm_failures_revision ON plm_failures (revision_id);

-- Append-only audit log of every write made through the PLM and expert stores.
CREATE TABLE IF NOT EXISTS plm_audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,                 -- "item.create", "revision.release", ...
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  item_id TEXT,
  detail TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS plm_audit_item ON plm_audit (item_id, seq);

CREATE TRIGGER IF NOT EXISTS plm_audit_append_only_u
BEFORE UPDATE ON plm_audit
BEGIN
  SELECT RAISE(ABORT, 'audit log is append-only');
END;
CREATE TRIGGER IF NOT EXISTS plm_audit_append_only_d
BEFORE DELETE ON plm_audit
BEGIN
  SELECT RAISE(ABORT, 'audit log is append-only');
END;

-- ---- Expert capture (package 17) -------------------------------------------------------------

-- A case: one expert judgement on one feature of one revision, with the normalised metrics used for retrieval.
CREATE TABLE IF NOT EXISTS expert_cases (
  id TEXT PRIMARY KEY,
  revision_id TEXT REFERENCES plm_revisions (id),
  disposition_id TEXT REFERENCES plm_dispositions (id),
  feature_id TEXT,
  feature_type TEXT NOT NULL,
  metrics TEXT NOT NULL,                -- JSON Record<string, number>, see src/expert/similarity.ts
  material TEXT,
  process TEXT,
  rule_id TEXT,
  verdict TEXT NOT NULL CHECK (verdict IN ('error', 'warn', 'info', 'ok')),
  title TEXT,
  reason TEXT NOT NULL,
  fix TEXT,
  expert TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS expert_cases_type ON expert_cases (feature_type);

-- Candidate rules proposed from cases or interviews. Promotion needs a named sign-off (stored here, never edited away).
CREATE TABLE IF NOT EXISTS expert_rules (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  statement TEXT NOT NULL,
  applies TEXT NOT NULL DEFAULT '{"features":[],"families":[],"processes":[]}',
  severity TEXT NOT NULL CHECK (severity IN ('error', 'warn', 'info')),
  status TEXT NOT NULL CHECK (status IN ('candidate', 'verified', 'rejected')),
  proposed_by TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]',  -- JSON array of case ids, interview ids
  signed_by TEXT,
  signed_role TEXT,
  signed_at TEXT,
  signoff_note TEXT,
  created_at TEXT NOT NULL,
  CHECK (status <> 'verified' OR (signed_by IS NOT NULL AND length(trim(signed_by)) > 0 AND signed_at IS NOT NULL))
);

CREATE TRIGGER IF NOT EXISTS expert_rules_signoff_frozen
BEFORE UPDATE ON expert_rules
WHEN OLD.status = 'verified'
BEGIN
  SELECT RAISE(ABORT, 'a signed-off rule cannot be changed; propose a new rule instead');
END;

CREATE TABLE IF NOT EXISTS expert_interviews (
  id TEXT PRIMARY KEY,
  expert TEXT NOT NULL,
  topic TEXT NOT NULL,                  -- "rule:snap.strain", "case-conflict:<id>"
  question TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '{}',   -- JSON: the cases or statistics that prompted the question
  answer TEXT,
  answered_at TEXT,
  created_at TEXT NOT NULL
);
