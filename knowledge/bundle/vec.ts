// Shared pieces of the vector index: file layout, int8 quantisation, the dot-product kernel,
// a top-k collector and the signature that ties a vector file to the database content. Node only.
import { createHash } from "node:crypto";
import { closeSync, openSync, readSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

/** Unit vectors have components in [-1, 1]; one fixed scale keeps stored vectors comparable. */
export const QUANT_SCALE = 127;

export const VEC_MAGIC = "DZVEC1\0\0";
export const VEC_VERSION = 1;
export const HEADER_BYTES = 64;

/**
 * File layout (little endian):
 *   header (64 bytes): magic[8] version u32 dim u32 count u32 ncent u32 checksum[32]
 *   centroids  float32 ncent*dim      (absent when ncent = 0)
 *   offsets    uint32  ncent+1        (list boundaries, in vectors; absent when ncent = 0)
 *   ids        float64 count          (chunk ids, in file order)
 *   vectors    int8    count*dim      (file order: grouped by centroid when ncent > 0, else by id)
 * Every section starts on an 8-byte boundary.
 */
export interface VecHeader {
  version: number;
  dim: number;
  count: number;
  ncent: number;
  checksum: Buffer;
}

const pad8 = (n: number) => (n + 7) & ~7;

export function vecLayout(dim: number, count: number, ncent: number) {
  const centroids = HEADER_BYTES;
  const offsets = pad8(centroids + ncent * dim * 4);
  const ids = pad8(offsets + (ncent > 0 ? (ncent + 1) * 4 : 0));
  const vectors = pad8(ids + count * 8);
  return { centroids, offsets, ids, vectors, size: vectors + count * dim };
}

export function encodeHeader(h: VecHeader): Buffer {
  const b = Buffer.alloc(HEADER_BYTES);
  b.write(VEC_MAGIC, 0, "latin1");
  b.writeUInt32LE(h.version, 8);
  b.writeUInt32LE(h.dim, 12);
  b.writeUInt32LE(h.count, 16);
  b.writeUInt32LE(h.ncent, 20);
  h.checksum.copy(b, 24, 0, 32);
  return b;
}

export function decodeHeader(b: Uint8Array): VecHeader | null {
  if (b.length < HEADER_BYTES) return null;
  const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  if (buf.toString("latin1", 0, 8) !== VEC_MAGIC) return null;
  return {
    version: buf.readUInt32LE(8),
    dim: buf.readUInt32LE(12),
    count: buf.readUInt32LE(16),
    ncent: buf.readUInt32LE(20),
    checksum: Buffer.from(buf.subarray(24, 56)),
  };
}

/** Where the vector file lives for a database: dezeigner.sqlite -> dezeigner.vec. */
export function vecPathFor(dbPath: string): string {
  return /\.(sqlite3?|db)$/i.test(dbPath) ? dbPath.replace(/\.(sqlite3?|db)$/i, ".vec") : `${dbPath}.vec`;
}

/** Normalise to unit length, scale to int8. Null for a zero, empty or non-finite vector. */
export function quantise(v: ArrayLike<number>): Int8Array | null {
  let n2 = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (!Number.isFinite(x)) return null;
    n2 += x * x;
  }
  if (!(n2 > 0)) return null;
  const inv = QUANT_SCALE / Math.sqrt(n2);
  const out = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = Math.max(-127, Math.min(127, Math.round(v[i] * inv)));
  return out;
}

/** Unit-length copy of a float vector, or null when it cannot be normalised. */
export function unit(v: ArrayLike<number>): Float32Array | null {
  let n2 = 0;
  for (let i = 0; i < v.length; i++) {
    if (!Number.isFinite(v[i])) return null;
    n2 += v[i] * v[i];
  }
  if (!(n2 > 0)) return null;
  const inv = 1 / Math.sqrt(n2);
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] * inv;
  return out;
}

export function floatsFromBlob(b: Uint8Array): Float32Array {
  const copy = new Uint8Array(b.byteLength);
  copy.set(b);
  return new Float32Array(copy.buffer, 0, Math.floor(b.byteLength / 4));
}

export function int8FromBlob(b: Uint8Array): Int8Array {
  return new Int8Array(b.buffer, b.byteOffset, b.byteLength);
}

export function blobFromInt8(v: Int8Array): Uint8Array {
  return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
}

/** Dot product of a float vector with `dim` int8 values starting at `off`. Divide by QUANT_SCALE for cosine. */
export function dotF32I8(q: Float32Array, v: Int8Array, off: number, dim: number): number {
  let a = 0, b = 0, c = 0, d = 0;
  let i = 0;
  for (; i + 4 <= dim; i += 4) {
    a += q[i] * v[off + i];
    b += q[i + 1] * v[off + i + 1];
    c += q[i + 2] * v[off + i + 2];
    d += q[i + 3] * v[off + i + 3];
  }
  for (; i < dim; i++) a += q[i] * v[off + i];
  return a + b + c + d;
}

/** Keeps the k best (id, score) pairs; ties keep the earlier one. */
export class TopK {
  readonly ids: Float64Array;
  readonly scores: Float64Array;
  n = 0;
  constructor(readonly k: number) {
    this.ids = new Float64Array(k);
    this.scores = new Float64Array(k);
  }
  push(id: number, score: number): void {
    if (this.n === this.k && score <= this.scores[this.n - 1]) return;
    let i = this.n < this.k ? this.n++ : this.n - 1;
    while (i > 0 && this.scores[i - 1] < score) {
      this.scores[i] = this.scores[i - 1];
      this.ids[i] = this.ids[i - 1];
      i--;
    }
    this.scores[i] = score;
    this.ids[i] = id;
  }
  result(): { id: number; score: number }[] {
    return Array.from({ length: this.n }, (_, i) => ({ id: this.ids[i], score: this.scores[i] }));
  }
}

/**
 * Cheap fingerprint of chunk_vectors: row count, id range and sum, and the bytes of 128 rows spread
 * evenly across the id range. A vector file whose header carries a different fingerprint is stale.
 * It cannot see a single vector replaced outside the sample; the bundle step is the only writer.
 */
export function vectorSignature(db: DatabaseSync, dim: number): Buffer {
  const agg = db.prepare("SELECT COUNT(*) AS n, MIN(chunk_id) AS lo, MAX(chunk_id) AS hi, SUM(chunk_id) AS s FROM chunk_vectors").get() as {
    n: number;
    lo: number | null;
    hi: number | null;
    s: number | null;
  };
  const h = createHash("sha256");
  h.update(`dzvec1|${dim}|${agg.n}|${agg.lo}|${agg.hi}|${agg.s}`);
  if (agg.n > 0) {
    const lo = Number(agg.lo), hi = Number(agg.hi);
    const pick = db.prepare("SELECT chunk_id, vec FROM chunk_vectors WHERE chunk_id >= ? ORDER BY chunk_id LIMIT 1");
    const samples = Math.min(128, agg.n);
    for (let i = 0; i < samples; i++) {
      const target = samples === 1 ? lo : lo + Math.floor(((hi - lo) * i) / (samples - 1));
      const r = pick.get(target) as { chunk_id: number; vec: Uint8Array } | undefined;
      if (!r) continue;
      h.update(`|${r.chunk_id}|`);
      h.update(r.vec);
    }
  }
  return h.digest();
}

/** SHA-256 of a whole file, read in blocks. Used to verify the vector file on demand, not at every open. */
export function hashFile(path: string): string {
  const h = createHash("sha256");
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.allocUnsafe(8 << 20);
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      h.update(buf.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return h.digest("hex");
}

export const MAX_K = 1000;

/** Result count limited to 1..1000; anything that is not a number becomes 10. */
export function clampK(k: unknown, fallback = 10): number {
  const n = typeof k === "number" && Number.isFinite(k) ? Math.floor(k) : fallback;
  return Math.min(MAX_K, Math.max(1, n));
}
