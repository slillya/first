// Timings measured on the built files through the reader. Node only.
import { rng } from "./ivf";
import { openBundle, type Bundle } from "./reader";
import { int8FromBlob } from "./vec";

export interface Timing {
  n: number;
  medianMs: number;
  p95Ms: number;
}

export interface BundleTimings {
  /** A new handle with statements prepared and rules loaded. The operating system's file cache is warm: this is not a cold-disk figure. */
  openFreshHandleWarmFileCache: Timing;
  ruleLookup: Timing | null;
  statsLookup: Timing | null;
  fullText: Timing | null;
  /** First vector search on a fresh handle: includes loading the vector file and checking it is current. */
  vectorFirstLoad: Timing | null;
  vectorBruteForce: Timing | null;
  vectorIvf: Timing | null;
  /**
   * Recall at 10 of the inverted-file index against an exhaustive scan, for queries that are not in the result
   * set: each query is a stored vector, and that vector's own row is removed from both result lists.
   */
  ivfRecallAt10HeldOutQueries: { recall: number; queries: number; nprobe: number } | null;
  hybrid: Timing | null;
  /** How the queries were made, so the numbers can be reproduced. */
  method: string;
}

function summarise(ms: number[]): Timing {
  const s = [...ms].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { n: s.length, medianMs: r(at(50)), p95Ms: r(at(95)) };
}

function timeEach<T>(items: T[], fn: (x: T) => unknown, maxMs = Infinity, minN = 1): Timing | null {
  const out: number[] = [];
  const start = performance.now();
  for (const it of items) {
    const t0 = performance.now();
    fn(it);
    out.push(performance.now() - t0);
    if (out.length >= minN && performance.now() - start > maxMs) break;
  }
  return out.length ? summarise(out) : null;
}

const WORDS = /[a-z]{4,}/g;

export interface MeasureOptions {
  vecPath?: string;
  seed?: number;
  /** Scales the number of queries. */
  scale?: number;
  log?: (s: string) => void;
}

export async function measureBundle(dbPath: string, o: MeasureOptions = {}): Promise<{ timings: BundleTimings; nprobe: number | null; notes: string[] }> {
  const rand = rng((o.seed ?? 1) ^ 0xabcdef);
  const scale = o.scale ?? 1;
  const n = (base: number) => Math.max(5, Math.round(base * scale));
  const log = o.log ?? (() => {});
  const notes: string[] = [];
  const open = () => openBundle(dbPath, { vecPath: o.vecPath });

  const openTimes: number[] = [];
  for (let i = 0; i < n(20); i++) {
    const t0 = performance.now();
    open().close();
    openTimes.push(performance.now() - t0);
  }
  const b = open();
  try {
    const db = b.db;
    // Query material drawn from the data itself.
    const range = db.prepare("SELECT MIN(id) AS lo, MAX(id) AS hi FROM chunks").get() as { lo: number | null; hi: number | null };
    const pickChunk = db.prepare("SELECT id, text FROM chunks WHERE id >= ? ORDER BY id LIMIT 1");
    const pickVec = db.prepare("SELECT chunk_id, vec FROM chunk_vectors WHERE chunk_id >= ? ORDER BY chunk_id LIMIT 1");
    const textQueries: string[] = [];
    if (range.lo != null) {
      for (let i = 0; i < n(200); i++) {
        const r = pickChunk.get(Math.floor(range.lo + rand() * (Number(range.hi) - range.lo))) as { text: string } | undefined;
        const words = [...new Set(r?.text.toLowerCase().match(WORDS) ?? [])];
        if (words.length < 2) continue;
        const take = 2 + Math.floor(rand() * 3);
        const q: string[] = [];
        for (let j = 0; j < take; j++) q.push(words[Math.floor(rand() * words.length)]);
        textQueries.push(q.join(" "));
      }
    }
    const info = b.vectorInfo();
    const vecRange = db.prepare("SELECT MIN(chunk_id) AS lo, MAX(chunk_id) AS hi FROM chunk_vectors").get() as { lo: number | null; hi: number | null };
    const vectorQueries: Float32Array[] = [];
    if (info.count > 0 && vecRange.lo != null) {
      for (let i = 0; i < n(300); i++) {
        const r = pickVec.get(Math.floor(vecRange.lo + rand() * (Number(vecRange.hi) - vecRange.lo))) as { vec: Uint8Array } | undefined;
        if (!r) continue;
        const v = Float32Array.from(int8FromBlob(r.vec));
        let n2 = 0;
        for (const x of v) n2 += x * x;
        const noise = new Float32Array(v.length);
        let m2 = 0;
        for (let d = 0; d < v.length; d++) {
          noise[d] = (rand() + rand() + rand() - 1.5) * 2;
          m2 += noise[d] * noise[d];
        }
        // Stored vector plus noise of half its length: a query near, but not at, a stored vector.
        const s = (0.5 * Math.sqrt(n2)) / Math.sqrt(m2 || 1);
        for (let d = 0; d < v.length; d++) v[d] += noise[d] * s;
        vectorQueries.push(v);
      }
    }
    const features = (db.prepare("SELECT DISTINCT feature_type AS t FROM observation_stats").all() as { t: string }[]).map((r) => r.t);
    const ruleFeatures = new Set<string>();
    const ruleProcesses = new Set<string>();
    for (const r of b.rules({ statuses: ["seed", "verified", "candidate", "rejected"] })) {
      r.applies.features.forEach((f) => ruleFeatures.add(f));
      r.applies.processes.forEach((p) => ruleProcesses.add(p));
    }
    const rf = [...ruleFeatures], rp = [...ruleProcesses];
    const ruleQueries = Array.from({ length: n(2000) }, () => ({ feature: rf[Math.floor(rand() * rf.length)], process: rp[Math.floor(rand() * rp.length)] }));
    const statQueries = features.length ? Array.from({ length: n(2000) }, () => features[Math.floor(rand() * features.length)]) : [];

    log("measuring lookups and text search");
    const ruleLookup = rf.length || rp.length ? timeEach(ruleQueries, (q) => b.rules(q)) : null;
    const statsLookup = statQueries.length ? timeEach(statQueries, (q) => b.stats(q)) : null;
    const fullText = textQueries.length ? timeEach(textQueries, (q) => b.searchText(q, { k: 10 })) : null;

    let vectorFirstLoad: Timing | null = null;
    let vectorBruteForce: Timing | null = null;
    let vectorIvf: Timing | null = null;
    let recall: BundleTimings["ivfRecallAt10HeldOutQueries"] = null;
    let hybrid: Timing | null = null;
    let nprobe: number | null = null;
    if (vectorQueries.length) {
      const firsts: number[] = [];
      for (let i = 0; i < n(5); i++) {
        const fresh = open();
        const t0 = performance.now();
        fresh.searchVector(vectorQueries[i % vectorQueries.length], { k: 10 });
        firsts.push(performance.now() - t0);
        fresh.close();
      }
      vectorFirstLoad = summarise(firsts);
      b.searchVector(vectorQueries[0], { k: 10 }); // load the file into this handle

      log("measuring brute-force vector search");
      const truth: number[][] = [];
      vectorBruteForce = timeEach(
        vectorQueries.slice(0, n(100)),
        (q) => truth.push(b.searchVector(q, { k: 10, exact: true }).map((h) => h.id)),
        30_000,
        10,
      );
      if (info.backend === "ivf") {
        nprobe = b.defaultNprobe();
        log("measuring inverted-file vector search");
        vectorIvf = timeEach(vectorQueries, (q) => b.searchVector(q, { k: 10 }));
        // Held-out recall: query with stored vectors, drop each query's own row from both lists.
        let hit = 0, done = 0;
        const t0 = performance.now();
        for (let i = 0; i < n(100); i++) {
          const r = pickVec.get(Math.floor(vecRange.lo! + rand() * (Number(vecRange.hi) - vecRange.lo!))) as { chunk_id: number; vec: Uint8Array } | undefined;
          if (!r) continue;
          const q = Float32Array.from(int8FromBlob(r.vec));
          const top = (exact: boolean) =>
            b
              .searchVector(q, { k: 11, exact })
              .map((h) => h.id)
              .filter((id) => id !== r.chunk_id)
              .slice(0, 10);
          const want = top(true);
          const got = new Set(top(false));
          for (const id of want) if (got.has(id)) hit++;
          done++;
          if (done >= 10 && performance.now() - t0 > 30_000) break;
        }
        recall = { recall: Math.round((hit / Math.max(1, done * 10)) * 10000) / 10000, queries: done, nprobe };
      } else if (info.backend === "table") {
        notes.push("vector file missing or stale: vector search ran as a scan of chunk_vectors");
      }
      const pairs = vectorQueries.map((v, i) => ({ v, q: textQueries[i % Math.max(1, textQueries.length)] ?? "" }));
      hybrid = timeEach(pairs, (p) => b.searchHybrid(p.q, p.v, { k: 10 }), 60_000, 10);
    } else {
      hybrid = textQueries.length ? timeEach(textQueries, (q) => b.searchHybrid(q, null, { k: 10 })) : null;
    }

    const timings: BundleTimings = {
      openFreshHandleWarmFileCache: summarise(openTimes),
      ruleLookup,
      statsLookup,
      fullText,
      vectorFirstLoad,
      vectorBruteForce,
      vectorIvf,
      ivfRecallAt10HeldOutQueries: recall,
      hybrid,
      method:
        "Medians and 95th percentiles over n queries on the built files with a warm operating-system file cache. Text queries are 2-4 words taken from random chunks (OR of prefix terms, BM25, k=10). " +
        "Vector timing queries are stored vectors plus noise of half their length (k=10, cosine over int8). Recall uses held-out queries: a stored vector is the query and its own row is removed from both result lists, so the query is not in the answer; it is compared with an exhaustive scan of the same int8 vectors at the default probe count. " +
        "openFreshHandleWarmFileCache is a new handle with the file already in the operating system cache, not a cold disk.",
    };
    if (fullText && fullText.p95Ms > 100) notes.push(`full-text p95 is ${fullText.p95Ms} ms: queries are an OR of prefix terms, so BM25 must score every row that matches a common term; the cost grows with the number of matching chunks`);
    if (vectorBruteForce && vectorBruteForce.medianMs > 150) notes.push(`brute-force vector search takes ${vectorBruteForce.medianMs} ms median: pure JavaScript over ${info.count} int8 vectors; this is why the inverted-file index exists`);
    if (vectorIvf && vectorIvf.p95Ms > 30) notes.push(`inverted-file search p95 is ${vectorIvf.p95Ms} ms at nprobe ${nprobe}`);
    if (recall && recall.recall < 0.9) notes.push(`inverted-file recall at 10 is ${recall.recall} at nprobe ${recall.nprobe}: raise nprobe to trade time for recall`);
    return { timings, nprobe, notes };
  } finally {
    b.close();
  }
}
