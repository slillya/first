// Read side of the bundle: opens dezeigner.sqlite read-only, keeps prepared statements, holds the
// rules in memory and loads the vector file on first use. Synchronous on purpose: every call is a
// handful of indexed reads or one scan of an in-memory array. Node only.
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { type Rule, type RuleFilter, ruleApplies, type RuleStatus } from "../types";
import { SYNONYMS } from "../text";
import { clampK, decodeHeader, dotF32I8, hashFile, HEADER_BYTES, int8FromBlob, QUANT_SCALE, TopK, unit, vecLayout, vecPathFor, vectorSignature, type VecHeader } from "./vec";

export interface OpenOptions {
  /** Vector file; default beside the database. */
  vecPath?: string;
  /** Inverted-file lists to probe by default. Default max(8, ceil(2 * sqrt(centroids))). */
  nprobe?: number;
  /** Vector sections up to this size are held in memory; larger ones are read from the file per query. Default 512 MB. */
  vectorCacheBytes?: number;
  /** SQLite page cache in KiB. Default 65536. */
  cacheKib?: number;
}

/** A chunk of reference text with where it came from. */
export interface ChunkRecord {
  id: number;
  text: string;
  ord: number;
  locator: string | null;
  documentId: string;
  title: string | null;
  url: string | null;
  license: string | null;
  source: string | null;
  sourceTitle: string | null;
}

export interface Hit extends ChunkRecord {
  /** BM25 (negated, larger is better), cosine similarity, or fused reciprocal-rank score, by method. */
  score: number;
}

export interface BundleMetricStats {
  metric: string;
  kind: "number" | "boolean";
  n: number;
  min: number | null;
  p05: number | null;
  p10: number | null;
  p25: number | null;
  p50: number | null;
  p75: number | null;
  p90: number | null;
  p95: number | null;
  max: number | null;
  shareTrue: number | null;
}

export type VectorBackend = "ivf" | "flat" | "table" | "none";

export interface VectorInfo {
  backend: VectorBackend;
  count: number;
  dimension: number | null;
  centroids: number;
  /** Why the vector file is not in use: missing, stale, unreadable, or null when it is used. */
  fileIgnored: "missing" | "stale" | "unreadable" | null;
  /** Why the file is ignored, in words; null when it is used. */
  reason: string | null;
}

interface RuleRow {
  id: string;
  title: string;
  statement: string;
  applies_features: string;
  applies_families: string;
  applies_processes: string;
  check_expr: string | null;
  severity: Rule["severity"];
  source_id: string | null;
  confidence: string | null;
  status: RuleStatus;
  quote: string | null;
  locator: string | null;
  document_id: string | null;
  review_note: string | null;
}

const STOP = new Set(
  "a an and are as at be but by can do does for from has have how i if in into is it its my of on or our so than that the their then there these this to too very was we what when where which while why will with would should could not no".split(
    " ",
  ),
);

/** Turn arbitrary user text into a safe FTS5 MATCH expression, or "" when nothing searchable remains. Never throws. */
export function safeMatch(query: string, expand = true): string {
  const words = String(query ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms: string[] = [];
  const seen = new Set<string>();
  const add = (t: string) => {
    if (t.length > 1 && t.length <= 40 && !seen.has(t)) {
      seen.add(t);
      terms.push(t);
    }
  };
  const base = words.filter((w) => !STOP.has(w)).slice(0, 32);
  for (const w of base) add(w);
  if (expand) for (const w of base) for (const s of Object.hasOwn(SYNONYMS, w) ? SYNONYMS[w] : []) add(s);
  return terms
    .slice(0, 48)
    .map((t) => (t.length >= 3 ? `"${t}"*` : `"${t}"`))
    .join(" OR ");
}

const RRF_K = 60;

class VecFile {
  private cache: Int8Array | null = null;
  private scratch: Buffer = Buffer.alloc(0);
  centroids: Float32Array | null = null;
  offsets: Uint32Array | null = null;
  ids!: Float64Array;
  private lay: ReturnType<typeof vecLayout>;
  constructor(
    private fd: number,
    readonly header: VecHeader,
    private cacheLimit: number,
  ) {
    this.lay = vecLayout(header.dim, header.count, header.ncent);
  }
  get dim() {
    return this.header.dim;
  }
  get count() {
    return this.header.count;
  }
  get ncent() {
    return this.header.ncent;
  }
  private read(len: number, pos: number): Buffer {
    const buf = Buffer.allocUnsafe(len);
    if (len && readSync(this.fd, buf, 0, len, pos) !== len) throw new Error("vector file is truncated");
    return buf;
  }
  /** Read the index sections and check they are self-consistent. Throws with the reason when they are not. */
  load(idLo: number, idHi: number): void {
    const { dim, count, ncent } = this.header;
    const ids = this.read(count * 8, this.lay.ids);
    this.ids = new Float64Array(ids.buffer.slice(ids.byteOffset, ids.byteOffset + ids.byteLength));
    for (let i = 0; i < count; i++) {
      const id = this.ids[i];
      if (!Number.isInteger(id) || id < idLo || id > idHi) throw new Error(`id ${id} at position ${i} is outside the database's id range`);
    }
    if (ncent > 0) {
      const c = this.read(ncent * dim * 4, this.lay.centroids);
      this.centroids = new Float32Array(c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength));
      for (let i = 0; i < this.centroids.length; i++) if (!Number.isFinite(this.centroids[i])) throw new Error("a centroid holds a non-finite value");
      const o = this.read((ncent + 1) * 4, this.lay.offsets);
      this.offsets = new Uint32Array(o.buffer.slice(o.byteOffset, o.byteOffset + o.byteLength));
      if (this.offsets[0] !== 0) throw new Error("list offsets do not start at 0");
      for (let i = 1; i <= ncent; i++) if (this.offsets[i] < this.offsets[i - 1]) throw new Error(`list offsets decrease at list ${i}`);
      if (this.offsets[ncent] !== count) throw new Error(`list offsets end at ${this.offsets[ncent]}, not at the vector count ${count}`);
    }
    if (count * dim <= this.cacheLimit) {
      const v = this.read(count * dim, this.lay.vectors);
      this.cache = new Int8Array(v.buffer, v.byteOffset, v.byteLength);
    }
  }
  /** `n` vectors starting at vector index `start`, as a view valid until the next call. */
  block(start: number, n: number): Int8Array {
    const dim = this.dim;
    if (this.cache) return this.cache.subarray(start * dim, (start + n) * dim);
    const len = n * dim;
    if (this.scratch.length < len) this.scratch = Buffer.allocUnsafe(len);
    if (readSync(this.fd, this.scratch, 0, len, this.lay.vectors + start * dim) !== len) throw new Error("vector file is truncated");
    return new Int8Array(this.scratch.buffer, this.scratch.byteOffset, len);
  }
  close() {
    closeSync(this.fd);
  }
}

export class Bundle {
  readonly db: DatabaseSync;
  private readonly vecPath: string;
  private stmt: Record<string, StatementSync | null> = {};
  private ruleRows: Rule[] = [];
  private vecFile: VecFile | null = null;
  private vecState: { loaded: boolean; ignored: VectorInfo["fileIgnored"]; reason: string | null } = { loaded: false, ignored: null, reason: null };
  private tableCount: number | null = null;
  private dimension: number | null = null;
  private closed = false;

  constructor(
    readonly path: string,
    private opts: OpenOptions = {},
  ) {
    this.db = new DatabaseSync(path, { readOnly: true });
    this.db.exec(`PRAGMA cache_size = -${opts.cacheKib ?? 65536}; PRAGMA temp_store = MEMORY; PRAGMA query_only = ON`);
    this.vecPath = opts.vecPath ?? vecPathFor(path);
    const prep = (name: string, sql: string) => {
      try {
        this.stmt[name] = this.db.prepare(sql);
      } catch {
        this.stmt[name] = null; // the table is missing in this database
      }
    };
    prep("fts", "SELECT rowid AS id, bm25(chunks_fts) AS s FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY s LIMIT ?");
    prep(
      "chunks",
      `SELECT c.id, c.text, c.ord, c.locator, c.document_id, d.title, d.uri, d.license, d.source_id, s.title AS source_title
       FROM chunks c LEFT JOIN documents d ON d.id = c.document_id LEFT JOIN sources s ON s.id = d.source_id
       WHERE c.id IN (SELECT value FROM json_each(?))`,
    );
    prep("stats", "SELECT * FROM observation_stats WHERE feature_type = ? ORDER BY metric");
    prep("vecPage", "SELECT chunk_id, vec FROM chunk_vectors WHERE chunk_id > ? ORDER BY chunk_id LIMIT ?");
    prep("meta", "SELECT value FROM bundle_meta WHERE key = ?");
    this.loadRules();
  }

  private loadRules(): void {
    try {
      const rows = this.db
        .prepare(
          "SELECT id, title, statement, applies_features, applies_families, applies_processes, check_expr, severity, source_id, confidence, status, quote, locator, document_id, review_note FROM rules ORDER BY id",
        )
        .all() as unknown as RuleRow[];
      this.ruleRows = rows.map((r) => ({
        id: r.id,
        title: r.title,
        statement: r.statement,
        applies: { features: JSON.parse(r.applies_features), families: JSON.parse(r.applies_families), processes: JSON.parse(r.applies_processes) },
        check: r.check_expr,
        severity: r.severity,
        source: r.source_id,
        confidence: r.confidence,
        status: r.status,
        quote: r.quote,
        locator: r.locator,
        documentId: r.document_id,
        reviewNote: r.review_note,
      }));
    } catch {
      this.ruleRows = [];
    }
  }

  meta(key: string): string | null {
    const r = this.stmt.meta?.get(key) as { value: string } | undefined;
    return r?.value ?? null;
  }

  // ---- rules and statistics ---------------------------------------------------

  /** Rules that apply to a feature / family / process; same semantics as KnowledgeStore.listRules. */
  rules(filter: RuleFilter = {}): Rule[] {
    return this.ruleRows.filter((r) => ruleApplies(r, filter));
  }

  /** Precomputed distributions for a feature type. Numeric metrics carry the same numbers as KnowledgeStore.stats(). */
  stats(featureType: string): BundleMetricStats[] {
    const rows = (this.stmt.stats?.all(featureType) ?? []) as Record<string, number | string | null>[];
    return rows.map((r) => ({
      metric: String(r.metric),
      kind: r.share_true != null ? "boolean" : "number",
      n: Number(r.n),
      min: r.min as number | null,
      p05: r.p05 as number | null,
      p10: r.p10 as number | null,
      p25: r.p25 as number | null,
      p50: r.p50 as number | null,
      p75: r.p75 as number | null,
      p90: r.p90 as number | null,
      p95: r.p95 as number | null,
      max: r.max as number | null,
      shareTrue: r.share_true as number | null,
    }));
  }

  counts(): Record<string, number> {
    const names = (this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
      .map((r) => r.name)
      .filter((n) => !n.startsWith("sqlite_") && !/_fts(_|$)/.test(n));
    const out: Record<string, number> = {};
    for (const n of names) out[n] = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM "${n}"`).get() as { n: number }).n);
    return out;
  }

  // ---- chunks ---------------------------------------------------------------------

  private records(ids: number[]): Map<number, ChunkRecord> {
    const out = new Map<number, ChunkRecord>();
    if (!ids.length || !this.stmt.chunks) return out;
    for (const r of this.stmt.chunks.all(JSON.stringify(ids)) as Record<string, unknown>[]) {
      out.set(Number(r.id), {
        id: Number(r.id),
        text: String(r.text),
        ord: Number(r.ord),
        locator: (r.locator as string | null) ?? null,
        documentId: String(r.document_id),
        title: (r.title as string | null) ?? null,
        url: (r.uri as string | null) ?? null,
        license: (r.license as string | null) ?? null,
        source: (r.source_id as string | null) ?? null,
        sourceTitle: (r.source_title as string | null) ?? null,
      });
    }
    return out;
  }

  private withProvenance(ranked: { id: number; score: number }[]): Hit[] {
    const recs = this.records(ranked.map((r) => r.id));
    const hits: Hit[] = [];
    for (const r of ranked) {
      const rec = recs.get(r.id);
      if (rec) hits.push({ ...rec, score: r.score });
    }
    return hits;
  }

  /** One chunk with its provenance, or null. */
  chunk(id: number): ChunkRecord | null {
    return this.records([id]).get(id) ?? null;
  }

  // ---- text search ----------------------------------------------------------------

  private textIds(query: string, k: number, expand: boolean): { id: number; score: number }[] {
    const match = safeMatch(query, expand);
    if (!match || !this.stmt.fts) return [];
    try {
      return (this.stmt.fts.all(match, k) as { id: number; s: number }[]).map((r) => ({ id: Number(r.id), score: -r.s }));
    } catch {
      return [];
    }
  }

  /** BM25 full-text search. Any text is accepted: it becomes a quoted OR query of prefix terms. Never throws. */
  searchText(query: string, opts: { k?: number; expand?: boolean } = {}): Hit[] {
    return this.withProvenance(this.textIds(query, clampK(opts.k), opts.expand ?? true));
  }

  // ---- vector search --------------------------------------------------------------

  private ensureVectors(): void {
    if (this.vecState.loaded) return;
    this.vecState.loaded = true;
    const dimMeta = this.meta("dimension");
    this.dimension = dimMeta ? Number(dimMeta) : null;
    if (!existsSync(this.vecPath)) {
      this.vecState.ignored = "missing";
      this.vecState.reason = "no vector file beside the database";
      return;
    }
    let fd = -1;
    try {
      fd = openSync(this.vecPath, "r");
      const head = Buffer.alloc(HEADER_BYTES);
      readSync(fd, head, 0, HEADER_BYTES, 0);
      const h = decodeHeader(head);
      if (!h || h.dim <= 0) throw new Error("bad header");
      if (statSync(this.vecPath).size !== vecLayout(h.dim, h.count, h.ncent).size) {
        this.vecState.ignored = "stale";
        this.vecState.reason = "file size does not match its header";
        closeSync(fd);
        return;
      }
      const sig = vectorSignature(this.db, h.dim);
      if (!sig.equals(h.checksum) || (this.dimension != null && this.dimension !== h.dim)) {
        this.vecState.ignored = "stale";
        this.vecState.reason = "the database vectors changed after the file was written; run the bundle step";
        closeSync(fd);
        return;
      }
      const range = this.db.prepare("SELECT MIN(chunk_id) AS lo, MAX(chunk_id) AS hi FROM chunk_vectors").get() as { lo: number | null; hi: number | null };
      const f = new VecFile(fd, h, this.opts.vectorCacheBytes ?? 512 * 1024 * 1024);
      try {
        f.load(Number(range.lo ?? 0), Number(range.hi ?? 0));
      } catch (e) {
        closeSync(fd);
        throw e;
      }
      this.vecFile = f;
      this.dimension = h.dim;
    } catch (e) {
      if (!this.vecFile && fd >= 0) {
        try {
          closeSync(fd);
        } catch {
          /* already closed */
        }
      }
      this.vecState.ignored = "unreadable";
      this.vecState.reason = e instanceof Error ? e.message : "the vector file could not be read";
    }
  }

  /** Which vector backend is in use, loading the vector file if it has not been touched yet. */
  vectorInfo(): VectorInfo {
    this.ensureVectors();
    const f = this.vecFile;
    if (f) return { backend: f.ncent > 0 ? "ivf" : "flat", count: f.count, dimension: f.dim, centroids: f.ncent, fileIgnored: null, reason: null };
    const n = Number((this.db.prepare("SELECT COUNT(*) AS n FROM chunk_vectors").get() as { n: number } | undefined)?.n ?? 0);
    return { backend: n > 0 ? "table" : "none", count: n, dimension: this.dimension, centroids: 0, fileIgnored: this.vecState.ignored, reason: this.vecState.reason };
  }

  /**
   * Check the vector file against the hash recorded when it was built. Reads the whole file, so it is
   * a separate step and not part of opening. Also reports a missing, stale or inconsistent file.
   */
  verify(): { ok: boolean; reason: string | null } {
    const info = this.vectorInfo();
    if (info.backend === "none") return { ok: true, reason: null };
    if (!this.vecFile) return { ok: false, reason: `vector file not in use (${info.fileIgnored}): ${info.reason}` };
    const want = this.meta("vec_sha256");
    if (!want) return { ok: false, reason: "no file hash is recorded in bundle_meta; run the bundle step" };
    const got = hashFile(this.vecPath);
    return got === want ? { ok: true, reason: null } : { ok: false, reason: "the vector file does not match the hash recorded when it was built" };
  }

  /** The nprobe used when a search does not give one. */
  defaultNprobe(): number {
    this.ensureVectors();
    const c = this.vecFile?.ncent ?? 0;
    return this.opts.nprobe ?? Math.max(8, Math.ceil(2 * Math.sqrt(c)));
  }

  private vectorIds(vector: ArrayLike<number>, k: number, nprobe: number | undefined, exact: boolean): { id: number; score: number }[] {
    const q = unit(vector);
    if (!q) return [];
    this.ensureVectors();
    const f = this.vecFile;
    if (this.dimension != null && q.length !== this.dimension) throw new RangeError(`query vector has ${q.length} dimensions, the bundle has ${this.dimension}`);
    const top = new TopK(k);
    const inv = 1 / QUANT_SCALE;
    if (f) {
      const dim = f.dim;
      if (f.ncent > 0 && !exact) {
        const nc = f.ncent;
        const cs = new Float64Array(nc);
        const cen = f.centroids!;
        for (let c = 0; c < nc; c++) {
          let s = 0;
          for (let d = 0; d < dim; d++) s += q[d] * cen[c * dim + d];
          cs[c] = s;
        }
        const probe = new TopK(Math.min(nc, nprobe ?? this.defaultNprobe()));
        for (let c = 0; c < nc; c++) probe.push(c, cs[c]);
        const off = f.offsets!;
        for (let p = 0; p < probe.n; p++) {
          const c = probe.ids[p];
          const start = off[c], len = off[c + 1] - off[c];
          if (!len) continue;
          const blk = f.block(start, len);
          for (let i = 0; i < len; i++) top.push(f.ids[start + i], dotF32I8(q, blk, i * dim, dim) * inv);
        }
      } else {
        const STEP = 8192;
        for (let start = 0; start < f.count; start += STEP) {
          const n = Math.min(STEP, f.count - start);
          const blk = f.block(start, n);
          for (let i = 0; i < n; i++) top.push(f.ids[start + i], dotF32I8(q, blk, i * dim, dim) * inv);
        }
      }
      return top.result();
    }
    // Fallback: scan chunk_vectors. Correct for any database, slower than the file.
    const page = this.stmt.vecPage;
    if (!page) return [];
    let last = -1;
    for (;;) {
      const rows = page.all(last, 4096) as { chunk_id: number; vec: Uint8Array }[];
      if (!rows.length) break;
      for (const r of rows) {
        const v = int8FromBlob(r.vec);
        if (v.length !== q.length) throw new RangeError(`stored vector has ${v.length} dimensions, query has ${q.length}`);
        top.push(r.chunk_id, dotF32I8(q, v, 0, v.length) * inv);
      }
      last = rows[rows.length - 1].chunk_id;
    }
    return top.result();
  }

  /**
   * Nearest chunks by cosine similarity. Uses the inverted-file index when the file has one and `exact`
   * is not set; otherwise scans every vector. `nprobe` is the number of lists to scan.
   */
  searchVector(vector: ArrayLike<number>, opts: { k?: number; nprobe?: number; exact?: boolean } = {}): Hit[] {
    return this.withProvenance(this.vectorIds(vector, clampK(opts.k), opts.nprobe, !!opts.exact));
  }

  /** Reciprocal-rank fusion of text and vector results. Without a vector it is text only. */
  searchHybrid(query: string, vector?: ArrayLike<number> | null, opts: { k?: number; pool?: number; nprobe?: number } = {}): Hit[] {
    const k = clampK(opts.k);
    const pool = clampK(Math.max(opts.pool ?? 50, k));
    const lists: number[][] = [this.textIds(query, pool, true).map((r) => r.id)];
    if (vector) lists.push(this.vectorIds(vector, pool, opts.nprobe, false).map((r) => r.id));
    const score = new Map<number, number>();
    for (const l of lists) l.forEach((id, rank) => score.set(id, (score.get(id) ?? 0) + 1 / (RRF_K + rank + 1)));
    const ranked = [...score].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, k).map(([id, s]) => ({ id, score: s }));
    return this.withProvenance(ranked);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.vecFile?.close();
    this.vecFile = null;
    this.db.close();
  }
}

/** Open a bundle database read-only. The vector file is loaded on first vector search. */
export function openBundle(path: string, options: OpenOptions = {}): Bundle {
  if (!existsSync(path)) throw new Error(`no bundle at ${path}`);
  return new Bundle(path, options);
}
