// The bundle step: pack a knowledge database so the app can read it fast, then measure it.
// Quantise embeddings, precompute corpus statistics, bring full-text indexes up to date,
// write the vector index file, compact the database and write bundle-report.json. Node only.
import { existsSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { schemaSql } from "../node";
import { percentile } from "../store";
import { measureBundle, type BundleTimings } from "./bench";
import { writeVecFile } from "./ivf";
import { deleteMeta, ensureBundleTables, getMeta, setMeta, tableExists } from "./tables";
import { blobFromInt8, floatsFromBlob, hashFile, quantise, QUANT_SCALE, vecPathFor } from "./vec";

export interface BuildOptions {
  /** Keep the float embedding blobs in chunks after quantising. Default false: they are cleared. */
  keepFloat?: boolean;
  /** Build the inverted-file index above this many vectors. Default 100000. */
  annThreshold?: number;
  /** Number of centroids; default about sqrt(count), clamped to [32, 2048]. */
  ncentroids?: number;
  /** Seed for k-means and the benchmark queries. Default 1. */
  seed?: number;
  /** Name of the embedding model, recorded in bundle_meta when none is recorded yet. */
  embeddingModel?: string;
  /** Vector file path; default beside the database. */
  vecPath?: string;
  /** Report path; default bundle-report.json beside the database. */
  reportPath?: string;
  /** Measure timings through the reader and write the report. Default true. */
  measure?: boolean;
  /** Scale the number of benchmark queries (1 = default). */
  benchScale?: number;
  /** Rebuild the chunk full-text index even if it looks complete. */
  rebuildFts?: boolean;
  /** Skip VACUUM (tests). */
  vacuum?: boolean;
  log?: (s: string) => void;
}

export interface BundleReport {
  builtAt: string;
  database: string;
  rows: Record<string, number>;
  files: { sqliteBytes: number; vecBytes: number; vecPath: string | null };
  vectors: { count: number; dimension: number | null; model: string | null; quantisedNow: number; skipped: number; keptFloat: boolean };
  ann: { built: boolean; threshold: number; centroids: number; nprobe: number | null };
  fts: { chunksRebuilt: boolean; chunkRows: number };
  buildSeconds: Record<string, number>;
  timings: BundleTimings | null;
  notes: string[];
}

const BATCH = 2000;

function scalar(db: DatabaseSync, sql: string, ...params: (string | number)[]): number {
  const r = db.prepare(sql).get(...params) as Record<string, number> | undefined;
  return r ? Number(Object.values(r)[0]) : 0;
}

/** Step 1: float embeddings to unit-length int8 in chunk_vectors. */
function quantiseChunks(db: DatabaseSync, opts: BuildOptions): { done: number; skipped: number; dim: number | null } {
  let dim = getMeta(db, "dimension") ? Number(getMeta(db, "dimension")) : null;
  const existing = scalar(db, "SELECT COUNT(*) FROM chunk_vectors");
  if (dim == null && existing > 0) {
    const r = db.prepare("SELECT length(vec) AS n FROM chunk_vectors LIMIT 1").get() as { n: number };
    dim = Number(r.n);
  }
  const sel = db.prepare("SELECT id, embedding FROM chunks WHERE embedding IS NOT NULL AND id > ? ORDER BY id LIMIT ?");
  const put = db.prepare("INSERT OR REPLACE INTO chunk_vectors (chunk_id, vec) VALUES (?, ?)");
  const clear = db.prepare("UPDATE chunks SET embedding = NULL WHERE id = ?");
  let last = -1, done = 0, skipped = 0;
  for (;;) {
    const rows = sel.all(last, BATCH) as { id: number; embedding: Uint8Array }[];
    if (!rows.length) break;
    db.exec("BEGIN");
    try {
      for (const r of rows) {
        last = r.id;
        if (r.embedding.byteLength % 4 !== 0) {
          skipped++;
          continue;
        }
        const f = floatsFromBlob(r.embedding);
        if (dim == null) dim = f.length;
        if (f.length !== dim) throw new Error(`chunk ${r.id} has a ${f.length}-dimensional embedding but the bundle holds ${dim}-dimensional vectors; re-embed with one model (npm run embed -- --reembed)`);
        const q = quantise(f);
        if (!q) {
          skipped++;
          continue;
        }
        put.run(r.id, blobFromInt8(q));
        if (!opts.keepFloat) clear.run(r.id);
        done++;
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return { done, skipped, dim };
}

/** Step 2: percentiles and share-true per (feature type, metric), computed with the store's percentile rule. */
export function computeObservationStats(db: DatabaseSync): number {
  const types = (db.prepare("SELECT DISTINCT feature_type AS t FROM observations ORDER BY t").all() as { t: string }[]).map((r) => r.t);
  const rows = db.prepare("SELECT metrics FROM observations WHERE feature_type = ?");
  const ins = db.prepare(
    "INSERT INTO observation_stats (feature_type, metric, n, min, p05, p10, p25, p50, p75, p90, p95, max, share_true) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  let written = 0;
  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM observation_stats");
    for (const type of types) {
      const nums = new Map<string, number[]>();
      const bools = new Map<string, { n: number; t: number }>();
      for (const row of rows.iterate(type) as Iterable<{ metrics: string }>) {
        let m: unknown;
        try {
          m = JSON.parse(row.metrics);
        } catch {
          continue;
        }
        if (!m || typeof m !== "object" || Array.isArray(m)) continue;
        for (const [k, v] of Object.entries(m)) {
          if (typeof v === "number" && Number.isFinite(v)) {
            let a = nums.get(k);
            if (!a) nums.set(k, (a = []));
            a.push(v);
          } else if (typeof v === "boolean") {
            const b = bools.get(k) ?? { n: 0, t: 0 };
            b.n++;
            if (v) b.t++;
            bools.set(k, b);
          }
        }
      }
      for (const [k, vs] of [...nums].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        const s = Float64Array.from(vs).sort() as unknown as number[];
        const p = (x: number) => percentile(s, x);
        ins.run(type, k, s.length, s[0], p(5), p(10), p(25), p(50), p(75), p(90), p(95), s[s.length - 1], null);
        written++;
      }
      for (const [k, b] of [...bools].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        if (nums.has(k)) continue;
        ins.run(type, k, b.n, null, null, null, null, null, null, null, null, null, b.t / b.n);
        written++;
      }
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return written;
}

/** Step 3: make chunks_fts agree with chunks, then optimise it and rules_fts. */
function refreshFts(db: DatabaseSync, force: boolean): { rebuilt: boolean; rows: number } {
  let rebuilt = false, rows = 0;
  if (tableExists(db, "chunks_fts")) {
    const chunks = scalar(db, "SELECT COUNT(*) FROM chunks");
    let ok = !force;
    if (ok) {
      try {
        const indexed = scalar(db, "SELECT COUNT(*) FROM chunks_fts_docsize");
        const missing = scalar(db, "SELECT COUNT(*) FROM chunks c WHERE NOT EXISTS (SELECT 1 FROM chunks_fts_docsize d WHERE d.id = c.id)");
        ok = indexed === chunks && missing === 0;
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      db.exec("INSERT INTO chunks_fts (chunks_fts) VALUES ('rebuild')");
      rebuilt = true;
    }
    db.exec("INSERT INTO chunks_fts (chunks_fts) VALUES ('optimize')");
    rows = chunks;
  }
  if (tableExists(db, "rules_fts")) db.exec("INSERT INTO rules_fts (rules_fts) VALUES ('optimize')");
  return { rebuilt, rows };
}

function countRows(db: DatabaseSync): Record<string, number> {
  const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
    .map((r) => r.name)
    .filter((n) => !n.startsWith("sqlite_") && !/_fts(_|$)/.test(n));
  const out: Record<string, number> = {};
  for (const n of names) out[n] = scalar(db, `SELECT COUNT(*) FROM "${n}"`);
  return out;
}

const size = (p: string) => (existsSync(p) ? statSync(p).size : 0);

export async function buildBundle(dbPath: string, options: BuildOptions = {}): Promise<BundleReport> {
  const log = options.log ?? (() => {});
  const annThreshold = options.annThreshold ?? 100_000;
  const vecPath = options.vecPath ?? vecPathFor(dbPath);
  const reportPath = options.reportPath ?? join(dirname(dbPath), "bundle-report.json");
  if (!existsSync(dbPath)) throw new Error(`no database at ${dbPath}`);
  const steps: Record<string, number> = {};
  const time = <T>(name: string, fn: () => T): T => {
    const t0 = performance.now();
    const r = fn();
    steps[name] = Math.round(performance.now() - t0) / 1000;
    log(`${name}: ${steps[name]} s`);
    return r;
  };

  const db = new DatabaseSync(dbPath);
  let report: BundleReport;
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(schemaSql());
    ensureBundleTables(db);

    const orphans = db.prepare("DELETE FROM chunk_vectors WHERE NOT EXISTS (SELECT 1 FROM chunks c WHERE c.id = chunk_vectors.chunk_id)").run().changes;
    const q = time("quantise", () => quantiseChunks(db, options));
    time("statistics", () => computeObservationStats(db));
    const fts = time("fulltext", () => refreshFts(db, !!options.rebuildFts));

    const vectorCount = scalar(db, "SELECT COUNT(*) FROM chunk_vectors");
    const dim = q.dim;
    if (vectorCount > 0 && dim != null) {
      setMeta(db, "dimension", dim);
      if (!getMeta(db, "embedding_model")) setMeta(db, "embedding_model", options.embeddingModel ?? "unknown");
      else if (options.embeddingModel && options.embeddingModel !== getMeta(db, "embedding_model"))
        throw new Error(`database vectors were made by "${getMeta(db, "embedding_model")}", not "${options.embeddingModel}"; re-embed to change models`);
      setMeta(db, "quantisation", `int8, unit length, scale ${QUANT_SCALE}`);
    }
    setMeta(db, "vector_count", vectorCount);
    setMeta(db, "ann_threshold", annThreshold);

    const vec =
      vectorCount > 0 && dim != null
        ? time("vector_file", () => writeVecFile(db, vecPath, { dim, annThreshold, ncentroids: options.ncentroids, seed: options.seed ?? 1, log }))
        : (rmSync(vecPath, { force: true }), null);
    setMeta(db, "ann_centroids", vec?.ncent ?? 0);
    if (vec) {
      setMeta(db, "vec_checksum", vec.checksum);
      setMeta(db, "vec_sha256", hashFile(vecPath));
    } else {
      deleteMeta(db, "vec_checksum");
      deleteMeta(db, "vec_sha256");
    }

    time("analyze", () => db.exec("ANALYZE"));
    if (options.vacuum !== false) {
      db.exec("PRAGMA journal_mode = DELETE");
      time("vacuum", () => db.exec("VACUUM"));
    }

    const notes: string[] = [];
    if (Number(orphans)) notes.push(`${orphans} vectors belonged to chunks that no longer exist and were removed`);
    if (q.skipped) notes.push(`${q.skipped} embeddings were empty, non-finite or malformed and were skipped`);
    report = {
      builtAt: new Date().toISOString(),
      database: dbPath,
      rows: countRows(db),
      files: { sqliteBytes: 0, vecBytes: vec?.bytes ?? 0, vecPath: vec ? vecPath : null },
      vectors: { count: vectorCount, dimension: vectorCount ? dim : null, model: getMeta(db, "embedding_model"), quantisedNow: q.done, skipped: q.skipped, keptFloat: !!options.keepFloat },
      ann: { built: !!vec && vec.ncent > 0, threshold: annThreshold, centroids: vec?.ncent ?? 0, nprobe: null },
      fts: { chunksRebuilt: fts.rebuilt, chunkRows: fts.rows },
      buildSeconds: steps,
      timings: null,
      notes,
    };
  } finally {
    db.close();
  }
  report.files.sqliteBytes = size(dbPath);
  if (options.measure !== false) {
    const t0 = performance.now();
    const m = await measureBundle(dbPath, { vecPath, seed: options.seed ?? 1, scale: options.benchScale ?? 1, log });
    report.timings = m.timings;
    report.ann.nprobe = m.nprobe;
    report.notes.push(...m.notes);
    report.buildSeconds.measure = Math.round(performance.now() - t0) / 1000;
  }
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
  return report;
}
