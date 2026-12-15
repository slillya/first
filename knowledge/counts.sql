-- Seen-before counts (package 99 part B): what the collected CAD files hold, as tables the counts estimator reads.
-- Plain SQL, valid on SQLite and Cloudflare D1, loaded by initCollected. Keep this file free of semicolons inside
-- comments and string literals, because the statement splitter in driver.ts splits on every semicolon.
-- Nothing here names a person or a licence: an origin is the account name a repository host shows in its address.

-- Where the collected files come from. kind: an author or organisation account, or a site that stands for unknown authors.
CREATE TABLE IF NOT EXISTS count_origins (
  origin TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('author', 'site')),
  source TEXT NOT NULL
);

-- The routes by which an origin was reached. route is browse, catalogue, owner-registry or search: followed by the query text.
CREATE TABLE IF NOT EXISTS count_origin_entries (
  origin TEXT NOT NULL,
  route TEXT NOT NULL,
  PRIMARY KEY (origin, route)
);

-- One row per distinct file content. n_offsize is the number of holes of no standard size (ck 3).
-- A file the recogniser refused has status refused and the reason, and no holes and no shape.
CREATE TABLE IF NOT EXISTS count_files (
  file_id INTEGER PRIMARY KEY,
  sha256 TEXT NOT NULL UNIQUE,
  format TEXT NOT NULL CHECK (format IN ('step', 'stl')),
  geometry TEXT NOT NULL CHECK (geometry IN ('solid', 'mesh')),
  status TEXT NOT NULL CHECK (status IN ('analysed', 'refused', 'unsupported')),
  refused_reason TEXT,
  p_inch REAL,
  analysis_version INTEGER NOT NULL,
  n_offsize INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS count_files_status ON count_files (status, geometry);

-- Where a file was found: one row per origin and route. A file seen again from another entry adds a row here only.
CREATE TABLE IF NOT EXISTS count_holdings (
  file_id INTEGER NOT NULL,
  origin TEXT NOT NULL,
  route TEXT NOT NULL,
  item_url TEXT NOT NULL DEFAULT '',
  source_class TEXT NOT NULL DEFAULT 'unknown',
  process TEXT NOT NULL DEFAULT 'unknown',
  domain TEXT NOT NULL DEFAULT 'unknown',
  PRIMARY KEY (file_id, origin, route)
);
CREATE INDEX IF NOT EXISTS count_holdings_origin ON count_holdings (origin);

-- The shape of a file: the numbers of its shape key (key_json holds the whole key) and its shape class.
CREATE TABLE IF NOT EXISTS count_shapes (
  file_id INTEGER PRIMARY KEY,
  exact INTEGER NOT NULL,
  volume REAL NOT NULL,
  area REAL NOT NULL,
  accuracy REAL NOT NULL,
  numeric REAL NOT NULL,
  family TEXT,
  shape_class INTEGER NOT NULL,
  key_json BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS count_shapes_volume ON count_shapes (volume);
CREATE INDEX IF NOT EXISTS count_shapes_class ON count_shapes (shape_class);
CREATE INDEX IF NOT EXISTS count_shapes_family ON count_shapes (family);
CREATE INDEX IF NOT EXISTS count_shapes_accuracy ON count_shapes (accuracy);

-- One row per hole in the order the recogniser reported them. d and depth in mm.
-- ck: 0 size, 1 ambiguous, 2 none, 3 off-size. key_id is set for 0 and 1 only.
CREATE TABLE IF NOT EXISTS count_holes (
  file_id INTEGER NOT NULL,
  hole INTEGER NOT NULL,
  d REAL NOT NULL,
  depth REAL NOT NULL,
  through INTEGER NOT NULL,
  ck INTEGER NOT NULL,
  key_id INTEGER,
  PRIMARY KEY (file_id, hole)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS count_holes_ck ON count_holes (ck, d);

-- The count keys: hole-size/ and the nominal diameter in mm with four decimals, or hole-sizes/ and the sorted diameters joined by plus signs.
-- nominal is the exact tabled diameter of a size key, kept because the four-decimal name cannot be turned back into it.
CREATE TABLE IF NOT EXISTS count_keys (
  key_id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  window REAL NOT NULL,
  rounds_from TEXT NOT NULL DEFAULT '[]',
  nominal REAL
);

-- What a person decided about a pair of origins (a is before b) or about a possible repost site.
CREATE TABLE IF NOT EXISTS count_link_reviews (
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('same-author', 'different')),
  reviewer TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (a, b)
);
CREATE TABLE IF NOT EXISTS count_origin_reviews (
  origin TEXT PRIMARY KEY,
  decision TEXT NOT NULL CHECK (decision IN ('repost-site', 'not-repost-site')),
  reviewer TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL DEFAULT ''
);

-- Section 11 (round 6): decisions that settle questioned designs. Each row is read as it stands by the next build and nothing is
-- derived from it in other tables, so deleting a row gives exactly the build without that decision.
-- An origin decided to be an independent author: the designs the fork rule gives it count (they are questioned without this).
CREATE TABLE IF NOT EXISTS count_author_reviews (
  origin TEXT PRIMARY KEY,
  decision TEXT NOT NULL CHECK (decision IN ('independent-author')),
  reviewer TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL DEFAULT ''
);
-- Whose a shape held by several origins is, named by the hash of one file of the shape class. owner: the design of origin
-- (or of its linked group), the other holders' files are copies and count nothing. nobody: a part nobody in the collection
-- designed (a vendor or standard part), counted for no holder. each: an independent design of every holder.
CREATE TABLE IF NOT EXISTS count_shape_reviews (
  sha256 TEXT PRIMARY KEY,
  decision TEXT NOT NULL CHECK (decision IN ('owner', 'nobody', 'each')),
  origin TEXT,
  reviewer TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL DEFAULT '',
  CHECK ((decision = 'owner') = (origin IS NOT NULL))
);

-- Origins known to be one author under several names. Written only for same-author decisions.
CREATE TABLE IF NOT EXISTS count_groups (
  origin TEXT PRIMARY KEY,
  grp TEXT NOT NULL
);

-- The figures, one row per key, stratum, statistic, level and geometry: the columns of the estimator's flat rows, then the chance allowance and the gate.
CREATE TABLE IF NOT EXISTS count_stats (
  key TEXT NOT NULL,
  stratum TEXT NOT NULL,
  statistic TEXT NOT NULL,
  q REAL NOT NULL,
  geometry TEXT NOT NULL,
  sightings INTEGER NOT NULL,
  parts INTEGER NOT NULL,
  designs INTEGER NOT NULL,
  origins INTEGER NOT NULL,
  sample_designs INTEGER NOT NULL,
  sample_origins INTEGER NOT NULL,
  sample_origin_names INTEGER NOT NULL,
  ess_kish REAL NOT NULL,
  ess_used REAL,
  estimate REAL,
  lo REAL,
  hi REAL,
  lo_all_origins REAL,
  hi_all_origins REAL,
  influential_origin TEXT,
  influential_designs INTEGER,
  estimate_without REAL,
  verdict TEXT NOT NULL,
  level REAL NOT NULL,
  interval_method TEXT NOT NULL,
  robust_to TEXT NOT NULL,
  min_designs INTEGER NOT NULL,
  min_origins INTEGER NOT NULL,
  min_origins_per_tail REAL NOT NULL,
  exclude_searched_for_other_keys INTEGER NOT NULL,
  linked_origins INTEGER NOT NULL,
  entry_handling TEXT NOT NULL,
  open_author_links INTEGER NOT NULL,
  excluded_search_this_key INTEGER NOT NULL,
  excluded_search_other_keys INTEGER NOT NULL,
  excluded_catalogue INTEGER NOT NULL,
  excluded_owner INTEGER NOT NULL,
  listed_in_catalogues INTEGER NOT NULL,
  mix TEXT NOT NULL,
  wording TEXT NOT NULL,
  chance_f REAL,
  chance_lambda REAL,
  chance_h INTEGER,
  chance_n INTEGER,
  chance_note TEXT,
  lo_widened REAL,
  gate TEXT NOT NULL CHECK (gate IN ('published', 'withheld', 'too-few')),
  build_id INTEGER NOT NULL,
  gate_reason TEXT CHECK (gate_reason IN ('open-author-links', 'questioned-designs')),
  bound_lo REAL,
  bound_hi REAL,
  questioned_designs INTEGER NOT NULL DEFAULT 0,
  questioned_origins INTEGER NOT NULL DEFAULT 0,
  questioned_only_origins INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, stratum, statistic, q, geometry)
);

-- One row per build of the figures. shapes_signature says which shape rows the shape classes were computed from.
CREATE TABLE IF NOT EXISTS count_builds (
  build_id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  counts_version TEXT NOT NULL,
  designs INTEGER NOT NULL,
  origins INTEGER NOT NULL,
  files_refused INTEGER NOT NULL,
  shapes_signature TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '{}'
);

-- Forks (specification section 10). One row per repository the host marks as a fork: its parent and the root of its fork network,
-- when it was made, the commits it has that the parent's default branch does not, and the paths its own commits changed (null when unknown)
CREATE TABLE IF NOT EXISTS count_forks (
  repo TEXT PRIMARY KEY,
  origin TEXT NOT NULL,
  parent TEXT NOT NULL,
  source TEXT NOT NULL,
  created TEXT NOT NULL DEFAULT '',
  ahead_by INTEGER,
  changed_paths TEXT
);

-- The tree of a repository's default branch as the collector listed it: path and blob id of every file, recorded for the parent and the root of a fork network whether or not they are in the collection
CREATE TABLE IF NOT EXISTS count_trees (
  repo TEXT NOT NULL,
  path TEXT NOT NULL,
  blob TEXT NOT NULL,
  PRIMARY KEY (repo, path)
) WITHOUT ROWID;

-- The path and blob id of every counted file a fork holds
CREATE TABLE IF NOT EXISTS count_fork_files (
  file_id INTEGER NOT NULL,
  origin TEXT NOT NULL,
  route TEXT NOT NULL,
  repo TEXT NOT NULL,
  path TEXT NOT NULL,
  blob TEXT NOT NULL,
  PRIMARY KEY (file_id, repo, path)
);
