// k-means for the inverted-file index and the writer of the vector file. Node only.
import { closeSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { dotF32I8, encodeHeader, HEADER_BYTES, int8FromBlob, VEC_VERSION, vecLayout, vectorSignature } from "./vec";

/** Small seeded generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** About the square root of the count, clamped to [32, 2048] and never more than count / 8. */
export function defaultCentroids(count: number): number {
  const wanted = Math.min(2048, Math.max(32, Math.round(Math.sqrt(count))));
  return Math.max(2, Math.min(wanted, Math.floor(count / 8)));
}

/** Index of the centroid with the largest dot product with the int8 vector at v[off..off+dim). */
export function nearestCentroid(v: Int8Array, off: number, centroids: Float32Array, k: number, dim: number): number {
  let best = 0, bestScore = -Infinity;
  for (let c = 0; c < k; c++) {
    const base = c * dim;
    let a = 0, b = 0, cc = 0, d = 0, i = 0;
    for (; i + 4 <= dim; i += 4) {
      a += centroids[base + i] * v[off + i];
      b += centroids[base + i + 1] * v[off + i + 1];
      cc += centroids[base + i + 2] * v[off + i + 2];
      d += centroids[base + i + 3] * v[off + i + 3];
    }
    for (; i < dim; i++) a += centroids[base + i] * v[off + i];
    const s = a + b + cc + d;
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return best;
}

/** Spherical k-means on int8 sample vectors (n*dim). Seeded: the same input gives the same centroids. */
export function trainKMeans(sample: Int8Array, n: number, dim: number, k: number, seed: number, iterations = 8): Float32Array {
  const rand = rng(seed);
  const centroids = new Float32Array(k * dim);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < Math.min(k, n); i++) {
    const j = i + Math.floor(rand() * (n - i));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const setFrom = (c: number, row: number) => {
    let n2 = 0;
    for (let d = 0; d < dim; d++) n2 += sample[row * dim + d] ** 2;
    const inv = n2 > 0 ? 1 / Math.sqrt(n2) : 0;
    for (let d = 0; d < dim; d++) centroids[c * dim + d] = sample[row * dim + d] * inv;
  };
  for (let c = 0; c < k; c++) setFrom(c, order[c % n]);

  const assign = new Int32Array(n).fill(-1);
  const sums = new Float64Array(k * dim);
  const counts = new Int32Array(k);
  for (let it = 0; it < iterations; it++) {
    sums.fill(0);
    counts.fill(0);
    let changed = 0;
    for (let i = 0; i < n; i++) {
      const c = nearestCentroid(sample, i * dim, centroids, k, dim);
      if (assign[i] !== c) changed++;
      assign[i] = c;
      counts[c]++;
      const base = c * dim, off = i * dim;
      for (let d = 0; d < dim; d++) sums[base + d] += sample[off + d];
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] === 0) {
        setFrom(c, Math.floor(rand() * n));
        continue;
      }
      let n2 = 0;
      for (let d = 0; d < dim; d++) n2 += sums[c * dim + d] ** 2;
      const inv = n2 > 0 ? 1 / Math.sqrt(n2) : 0;
      for (let d = 0; d < dim; d++) centroids[c * dim + d] = sums[c * dim + d] * inv;
    }
    if (it > 0 && changed <= n * 0.001) break;
  }
  return centroids;
}

export interface WriteVecOptions {
  dim: number;
  /** Build the inverted-file index when there are more vectors than this. */
  annThreshold: number;
  /** Override the number of centroids. */
  ncentroids?: number;
  seed?: number;
  log?: (s: string) => void;
}

export interface WriteVecResult {
  count: number;
  ncent: number;
  bytes: number;
  checksum: string;
  trainSeconds: number;
}

const PAGE = 8192;

function* pages(db: DatabaseSync): Generator<{ ids: number[]; blobs: Uint8Array[] }> {
  const stmt = db.prepare("SELECT chunk_id, vec FROM chunk_vectors WHERE chunk_id > ? ORDER BY chunk_id LIMIT ?");
  let last = -Infinity;
  for (;;) {
    const rows = stmt.all(last, PAGE) as { chunk_id: number; vec: Uint8Array }[];
    if (!rows.length) return;
    last = rows[rows.length - 1].chunk_id;
    yield { ids: rows.map((r) => r.chunk_id), blobs: rows.map((r) => r.vec) };
  }
}

/** Write the vector file from chunk_vectors. Returns null (and removes any old file) when there are no vectors. */
export function writeVecFile(db: DatabaseSync, outPath: string, opts: WriteVecOptions): WriteVecResult | null {
  const { dim } = opts;
  const log = opts.log ?? (() => {});
  const count = Number((db.prepare("SELECT COUNT(*) AS n FROM chunk_vectors").get() as { n: number }).n);
  if (count === 0) {
    rmSync(outPath, { force: true });
    return null;
  }
  const bad = db.prepare("SELECT COUNT(*) AS n FROM chunk_vectors WHERE length(vec) != ?").get(dim) as { n: number };
  if (Number(bad.n)) throw new Error(`chunk_vectors holds ${bad.n} vectors whose length is not ${dim}`);
  const ivf = count > opts.annThreshold;
  const ncent = ivf ? Math.max(2, Math.min(opts.ncentroids ?? defaultCentroids(count), count)) : 0;
  const lay = vecLayout(dim, count, ncent);
  const checksum = vectorSignature(db, dim);
  const tmp = `${outPath}.tmp`;
  const fd = openSync(tmp, "w");
  let trainSeconds = 0;
  try {
    // Pass A: ids, and (for the inverted-file index) a seeded reservoir sample for training.
    const ids = new Float64Array(count);
    const sampleN = ivf ? Math.min(count, Math.max(ncent * 32, 4096)) : 0;
    const sample = new Int8Array(sampleN * dim);
    const rand = rng((opts.seed ?? 1) ^ 0x9e3779b9);
    let seen = 0;
    for (const p of pages(db)) {
      for (let i = 0; i < p.ids.length; i++, seen++) {
        ids[seen] = p.ids[i];
        if (!ivf) continue;
        const slot = seen < sampleN ? seen : Math.floor(rand() * (seen + 1));
        if (slot < sampleN) sample.set(int8FromBlob(p.blobs[i]), slot * dim);
      }
    }
    if (seen !== count) throw new Error("chunk_vectors changed while the vector file was being written");

    const header = (cent: number) => encodeHeader({ version: VEC_VERSION, dim, count, ncent: cent, checksum });
    if (!ivf) {
      writeSync(fd, header(0), 0, HEADER_BYTES, 0);
      writeSync(fd, Buffer.from(ids.buffer), 0, ids.byteLength, lay.ids);
      let pos = lay.vectors;
      for (const p of pages(db)) {
        const buf = Buffer.alloc(p.blobs.length * dim);
        p.blobs.forEach((b, i) => buf.set(b, i * dim));
        writeSync(fd, buf, 0, buf.length, pos);
        pos += buf.length;
      }
    } else {
      const t0 = performance.now();
      log(`training ${ncent} centroids on ${sampleN} vectors`);
      const centroids = trainKMeans(sample, sampleN, dim, ncent, opts.seed ?? 1);
      trainSeconds = (performance.now() - t0) / 1000;
      log(`trained in ${trainSeconds.toFixed(1)} s; assigning ${count} vectors`);
      // Pass B: assignment.
      const assign = new Uint32Array(count);
      const sizes = new Uint32Array(ncent);
      let at = 0;
      for (const p of pages(db)) {
        for (const b of p.blobs) {
          const c = nearestCentroid(int8FromBlob(b), 0, centroids, ncent, dim);
          assign[at++] = c;
          sizes[c]++;
        }
      }
      const offsets = new Uint32Array(ncent + 1);
      for (let c = 0; c < ncent; c++) offsets[c + 1] = offsets[c] + sizes[c];
      const cursor = offsets.slice(0, ncent);
      const place = new Uint32Array(count);
      const idsOut = new Float64Array(count);
      for (let i = 0; i < count; i++) {
        const pos = cursor[assign[i]]++;
        place[i] = pos;
        idsOut[pos] = ids[i];
      }
      writeSync(fd, header(ncent), 0, HEADER_BYTES, 0);
      writeSync(fd, Buffer.from(centroids.buffer), 0, centroids.byteLength, lay.centroids);
      writeSync(fd, Buffer.from(offsets.buffer), 0, offsets.byteLength, lay.offsets);
      writeSync(fd, Buffer.from(idsOut.buffer), 0, idsOut.byteLength, lay.ids);
      // Pass C: vectors into their list positions.
      at = 0;
      for (const p of pages(db)) {
        for (const b of p.blobs) {
          writeSync(fd, b, 0, dim, lay.vectors + place[at++] * dim);
        }
      }
    }
  } catch (e) {
    closeSync(fd);
    rmSync(tmp, { force: true });
    throw e;
  }
  closeSync(fd);
  renameSync(tmp, outPath);
  return { count, ncent, bytes: lay.size, checksum: checksum.toString("hex"), trainSeconds };
}
