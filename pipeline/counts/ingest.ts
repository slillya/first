// Ingestion side of the seen-before counts (package 99 part B, section 2): one analysed model becomes rows of count_files,
// count_holes, count_shapes and count_holdings. Called by the model handler right after the model itself is stored.
import type { SqlDriver } from "../../knowledge/driver";
import type { ShapeKey } from "../../src/identity";
import type { HoleFeature } from "../../src/review/types";
import { unitSystemEvidence } from "../../src/standards";
import type { BodyLoader, FileFormat } from "./bodies";
import { assignShapeClass, encodeKey } from "./classes";
import { CK_OFFSIZE, holeKey, type Geometry } from "./holes";

/** Version of the counts analysis (what is written for a file). A file analysed under an older one is written again. */
export const COUNTS_VERSION = 1;

/** Where one file was found, from the manifest entry of the collector (its `meta`). */
export interface Holding {
  /** The account that owns the repository, lower case: one author with five repositories is one origin. */
  origin: string;
  originKind: "author" | "site";
  /** The collecting source (connector id). */
  source: string;
  /** browse, catalogue, owner-registry or search:<query text>. */
  route: string;
  itemUrl: string;
  sourceClass: string;
  process: string;
  domain: string;
}

/** What the worker read from one file, or why it could not. */
export type CountsFile =
  | { sha256: string; format: FileFormat; ok: true; holes: Pick<HoleFeature, "diameter" | "depth" | "through">[]; dims: number[]; shapeKey: ShapeKey | null; bytes?: Uint8Array }
  | { sha256: string; format: FileFormat; ok: false; reason: string };

export const geometryOf = (format: FileFormat): Geometry => (format === "step" ? "solid" : "mesh");

/** Route text of a manifest entry's meta: browse unless the connector says otherwise. */
export const ROUTE_RE = /^(browse|catalogue|owner-registry|search:.+)$/;

/** The holding a manifest entry declares in its meta, or null when the connector did not declare an origin kind (nothing is counted then). */
export function holdingOf(e: { source: string; url: string; meta?: Record<string, unknown> }, itemUrl: string): Holding | null {
  const m = e.meta ?? {};
  const str = (k: string): string => (typeof m[k] === "string" ? (m[k] as string).trim() : "");
  const kind = str("originKind");
  if (kind !== "author" && kind !== "site") return null;
  const origin = (str("owner") || str("origin") || e.source).toLowerCase();
  const route = str("route") || "browse";
  if (!ROUTE_RE.test(route)) return null;
  return { origin, originKind: kind, source: e.source, route, itemUrl, sourceClass: str("sourceClass") || "unknown", process: str("process") || "unknown", domain: str("domain") || "unknown" };
}

async function one<T>(db: SqlDriver, sql: string, params: (string | number | null)[] = []): Promise<T | undefined> {
  return (await db.all<T>(sql, params))[0];
}

/** Key rows for the keys a file's holes use, created on first sight. */
async function keyId(db: SqlDriver, cache: Map<string, number>, k: NonNullable<ReturnType<typeof holeKey>["key"]>): Promise<number> {
  const hit = cache.get(k.name);
  if (hit !== undefined) return hit;
  await db.run("INSERT OR IGNORE INTO count_keys (key, window, rounds_from, nominal) VALUES (?, ?, ?, ?)", [k.name, k.window, JSON.stringify(k.roundsFrom), k.nominal]);
  const row = (await one<{ key_id: number }>(db, "SELECT key_id FROM count_keys WHERE key = ?", [k.name]))!;
  cache.set(k.name, row.key_id);
  return row.key_id;
}

export interface RecordOptions {
  /** Write the file again even when it is stored under this version of the analysis (a re-run). */
  force?: boolean;
  /** Rebuilds bodies for the shape-class rule. Without it a file always starts a class of its own. */
  bodyOf?: BodyLoader;
  version?: number;
}

export interface Recorded {
  fileId: number;
  /** False when the file was already stored and only the holding was added. */
  written: boolean;
}

/** Add the holding of a file: its origin, the route as an entry route of the origin, and one holdings row. */
export async function addHolding(db: SqlDriver, fileId: number, h: Holding): Promise<void> {
  await db.run("INSERT OR IGNORE INTO count_origins (origin, kind, source) VALUES (?, ?, ?)", [h.origin, h.originKind, h.source]);
  await db.run("INSERT OR IGNORE INTO count_origin_entries (origin, route) VALUES (?, ?)", [h.origin, h.route]);
  await db.run("INSERT OR IGNORE INTO count_holdings (file_id, origin, route, item_url, source_class, process, domain) VALUES (?, ?, ?, ?, ?, ?, ?)", [fileId, h.origin, h.route, h.itemUrl, h.sourceClass, h.process, h.domain]);
}

/** The file id of a stored content hash, if any, and whether it is stored under the current version of the analysis. */
export async function storedFile(db: SqlDriver, sha256: string, version = COUNTS_VERSION): Promise<{ fileId: number; current: boolean; status: string } | null> {
  const r = await one<{ file_id: number; analysis_version: number; status: string }>(db, "SELECT file_id, analysis_version, status FROM count_files WHERE sha256 = ?", [sha256]);
  return r ? { fileId: r.file_id, current: r.analysis_version === version, status: r.status } : null;
}

/**
 * Write one file. A file stored before under the same version only gains the holding (it is not read again); a re-run (force)
 * or an older version deletes its hole and shape rows and writes them again. The version number is written last, so a crash in
 * between leaves a file that is written again, never one that looks finished and is empty.
 */
export async function recordCounts(db: SqlDriver, file: CountsFile, holding: Holding | null, opts: RecordOptions = {}): Promise<Recorded> {
  const version = opts.version ?? COUNTS_VERSION;
  const have = await storedFile(db, file.sha256, version);
  // Stored under this version: only the holding is added. A refused file that is now read is written, a read file is never replaced by a refusal.
  if (have?.current && !opts.force && (have.status === "analysed" || !file.ok)) {
    if (holding) await addHolding(db, have.fileId, holding);
    return { fileId: have.fileId, written: false };
  }
  const geometry = geometryOf(file.format);
  await db.run(
    `INSERT INTO count_files (sha256, format, geometry, status, refused_reason, p_inch, analysis_version, n_offsize) VALUES (?, ?, ?, ?, ?, NULL, 0, 0)
     ON CONFLICT(sha256) DO UPDATE SET format = excluded.format, geometry = excluded.geometry, status = excluded.status, refused_reason = excluded.refused_reason, p_inch = NULL, analysis_version = 0, n_offsize = 0`,
    [file.sha256, file.format, geometry, file.ok ? "analysed" : "refused", file.ok ? null : file.reason],
  );
  const { file_id: fileId } = (await one<{ file_id: number }>(db, "SELECT file_id FROM count_files WHERE sha256 = ?", [file.sha256]))!;
  await db.run("DELETE FROM count_holes WHERE file_id = ?", [fileId]);
  await db.run("DELETE FROM count_shapes WHERE file_id = ?", [fileId]);
  if (file.ok) {
    const cache = new Map<string, number>();
    let offsize = 0;
    for (let i = 0; i < file.holes.length; i++) {
      const h = file.holes[i];
      const k = holeKey(h.diameter, geometry);
      if (k.ck === CK_OFFSIZE) offsize++;
      await db.run("INSERT INTO count_holes (file_id, hole, d, depth, through, ck, key_id) VALUES (?, ?, ?, ?, ?, ?, ?)", [fileId, i, h.diameter, h.depth, h.through ? 1 : 0, k.ck, k.key ? await keyId(db, cache, k.key) : null]);
    }
    if (file.shapeKey) {
      const key = file.shapeKey;
      const { shapeClass } = opts.bodyOf ? await assignShapeClass(db, { fileId, sha256: file.sha256, format: file.format, key, bytes: file.bytes }, opts.bodyOf) : { shapeClass: fileId };
      await db.run("INSERT INTO count_shapes (file_id, exact, volume, area, accuracy, numeric, family, shape_class, key_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        fileId, key.exact ? 1 : 0, key.volume, key.area, key.accuracy, key.numeric, key.family ?? null, shapeClass, encodeKey(key),
      ]);
    }
    await db.run("UPDATE count_files SET p_inch = ?, n_offsize = ?, analysis_version = ? WHERE file_id = ?", [unitSystemEvidence(file.dims), offsize, version, fileId]);
  } else {
    await db.run("UPDATE count_files SET analysis_version = ? WHERE file_id = ?", [version, fileId]);
  }
  if (holding) await addHolding(db, fileId, holding);
  return { fileId, written: true };
}
