// Shape classes (package 99 part B, 2.3): files that are the same part share a class, and a design is a class within one origin.
// The rule, at ingestion and again from scratch at bundle time: look up stored keys whose volume lies in keyRanges and that agree
// (keysAgree), take at most 5 of them, rebuild their bodies from the stored raw files and compare. The file takes the smallest class
// id among those that are samePart at max(0.05 mm, 0.2% of the diagonal), else it starts a class of its own (its file id).
import type { SqlDriver } from "../../knowledge/driver";
import { compare, keyRanges, keysAgree, samePart, type Body, type ShapeKey } from "../../src/identity";
import type { BodyLoader, FileFormat } from "./bodies";

/** Most stored keys compared with one new file. */
export const CLASS_CANDIDATES = 5;

export const decodeKey = (blob: unknown): ShapeKey => JSON.parse(typeof blob === "string" ? blob : new TextDecoder().decode(blob as Uint8Array)) as ShapeKey;
export const encodeKey = (key: ShapeKey): Uint8Array => new TextEncoder().encode(JSON.stringify(key));

export interface ClassifyFile {
  fileId: number;
  sha256: string;
  format: FileFormat;
  key: ShapeKey;
  /** The file's own bytes, when the caller has them (ingestion), else the loader finds them. */
  bytes?: Uint8Array;
}

/**
 * The shape class of a file among the stored shapes (all other files, or only those with a smaller file id when `before` is
 * given: the rebuild goes through the files in id order, so that two runs give the same classes).
 */
export async function assignShapeClass(db: SqlDriver, file: ClassifyFile, bodyOf: BodyLoader, opts: { before?: number } = {}): Promise<{ shapeClass: number; compared: number; matched: number[] }> {
  const [acc] = await db.all<{ a: number | null }>("SELECT MAX(accuracy) AS a FROM count_shapes");
  const range = keyRanges(file.key, Math.max(acc?.a ?? 0, file.key.accuracy)).volume;
  const rows = await db.all<{ file_id: number; shape_class: number; key_json: unknown; sha256: string; format: FileFormat }>(
    `SELECT s.file_id, s.shape_class, s.key_json, f.sha256, f.format FROM count_shapes s JOIN count_files f ON f.file_id = s.file_id
     WHERE s.volume BETWEEN ? AND ? AND s.file_id != ?${opts.before === undefined ? "" : " AND s.file_id < ?"} ORDER BY s.file_id`,
    opts.before === undefined ? [range[0], range[1], file.fileId] : [range[0], range[1], file.fileId, opts.before],
  );
  const seen = new Set<number>();
  const cands: typeof rows = [];
  for (const r of rows) {
    if (seen.has(r.shape_class) || !keysAgree(decodeKey(r.key_json), file.key)) continue;
    seen.add(r.shape_class);
    cands.push(r);
    if (cands.length === CLASS_CANDIDATES) break;
  }
  if (!cands.length) return { shapeClass: file.fileId, compared: 0, matched: [] };
  const own = await bodyOf({ fileId: file.fileId, sha256: file.sha256, format: file.format }, file.bytes);
  if (!own) return { shapeClass: file.fileId, compared: 0, matched: [] };
  const maxResolution = Math.max(0.05, 0.002 * own.surface.diag);
  const matched: number[] = [];
  let compared = 0;
  for (const c of cands) {
    const other: Body | null = await bodyOf({ fileId: c.file_id, sha256: c.sha256, format: c.format });
    if (!other) continue;
    compared++;
    if (samePart(compare(other, own), { maxResolution })) matched.push(c.shape_class);
  }
  return { shapeClass: matched.length ? Math.min(...matched) : file.fileId, compared, matched };
}

/** Signature of the stored shapes: when it has not changed since the last build, the classes need no recomputing. */
export async function shapesSignature(db: SqlDriver): Promise<string> {
  const [r] = await db.all<{ n: number; m: number | null; v: number | null; i: number | null }>("SELECT COUNT(*) AS n, MAX(file_id) AS m, SUM(volume) AS v, SUM(file_id) AS i FROM count_shapes");
  return `${r.n}:${r.m ?? 0}:${r.v ?? 0}:${r.i ?? 0}`;
}

/**
 * Recompute every shape class from scratch, in file-id order (the rule above, `before` = the file's own id), and write them.
 * Returns the number of files whose class changed.
 */
export async function rebuildShapeClasses(db: SqlDriver, bodyOf: BodyLoader): Promise<number> {
  const files = await db.all<{ file_id: number; shape_class: number; key_json: unknown; sha256: string; format: FileFormat }>(
    "SELECT s.file_id, s.shape_class, s.key_json, f.sha256, f.format FROM count_shapes s JOIN count_files f ON f.file_id = s.file_id ORDER BY s.file_id",
  );
  let changed = 0;
  for (const f of files) {
    const { shapeClass } = await assignShapeClass(db, { fileId: f.file_id, sha256: f.sha256, format: f.format, key: decodeKey(f.key_json) }, bodyOf, { before: f.file_id });
    if (shapeClass !== f.shape_class) {
      await db.run("UPDATE count_shapes SET shape_class = ? WHERE file_id = ?", [shapeClass, f.file_id]);
      changed++;
    }
  }
  return changed;
}
