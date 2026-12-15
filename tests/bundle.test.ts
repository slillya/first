import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync, writeSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildBundle } from "../knowledge/bundle/build";
import { openBundle } from "../knowledge/bundle/reader";
import { createSyntheticDatabase, syntheticClusters, syntheticQueryVectors } from "../knowledge/bundle/synthetic";
import { floatsFromBlob, quantise, vecLayout, vecPathFor } from "../knowledge/bundle/vec";
import { OpenAICompatibleEmbedder } from "../knowledge/embedders/openai-compatible";
import { openLocalStore } from "../knowledge/node";
import { cosine } from "../knowledge/text";
import { runEmbed } from "../pipeline/embed";
import { runBundle } from "../pipeline/bundle";

const DIM = 128;
const N = 4000;
const SEED = 7;
const root = mkdtempSync(join(tmpdir(), "bundle-test-"));
const dir = (name: string) => join(root, name);
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** One synthetic database, built once with the float embeddings kept and the index threshold lowered. */
const main = { db: dir("main.sqlite"), planted: 0, vector: new Float32Array(0) as Float32Array, query: "fretting-corrosion zyxwvu coupling" };
beforeAll(async () => {
  await createSyntheticDatabase(main.db, { chunks: N, dim: DIM, seed: SEED });
  const store = await openLocalStore(main.db);
  await store.addDocument(
    { id: "planted", title: "Coupling failures handbook", uri: "https://example.org/planted", sourceId: "nasa-ntrs", license: "public-domain" },
    [{ text: "The zyxwvu coupling resists fretting-corrosion under cyclic torque.", locator: "p.9" }],
  );
  await store.db.close();
  const db = new DatabaseSync(main.db);
  main.planted = Number((db.prepare("SELECT id FROM chunks WHERE document_id = 'planted'").get() as { id: number }).id);
  main.vector = syntheticQueryVectors(1, { dim: DIM, seed: SEED + 2, clusters: syntheticClusters(N) })[0];
  db.prepare("UPDATE chunks SET embedding = ? WHERE id = ?").run(new Uint8Array(main.vector.buffer), main.planted);
  db.close();
  await buildBundle(main.db, { keepFloat: true, annThreshold: 1000, seed: SEED, measure: false });
}, 60_000);

describe("quantisation", () => {
  it("keeps cosine similarity within 0.02 of the float result", () => {
    const db = new DatabaseSync(main.db, { readOnly: true });
    const floats = (db.prepare("SELECT id, embedding FROM chunks WHERE embedding IS NOT NULL ORDER BY id LIMIT 300").all() as { id: number; embedding: Uint8Array }[]).map((r) => ({
      id: r.id,
      v: floatsFromBlob(r.embedding),
    }));
    db.close();
    let worst = 0;
    for (let i = 0; i + 1 < floats.length; i += 2) {
      const a = quantise(floats[i].v)!, b = quantise(floats[i + 1].v)!;
      const exact = cosine(floats[i].v, floats[i + 1].v);
      let dot = 0, na = 0, nb = 0;
      for (let d = 0; d < DIM; d++) {
        dot += a[d] * b[d];
        na += a[d] * a[d];
        nb += b[d] * b[d];
      }
      worst = Math.max(worst, Math.abs(dot / Math.sqrt(na * nb) - exact));
    }
    expect(worst).toBeLessThan(0.02);
  });

  it("makes reader scores agree with float cosine, and drops the float blobs unless asked to keep them", async () => {
    const b = openBundle(main.db);
    const q = syntheticQueryVectors(1, { dim: DIM, seed: SEED, clusters: syntheticClusters(N) })[0];
    const hits = b.searchVector(q, { k: 15, exact: true });
    expect(hits).toHaveLength(15);
    const raw = new DatabaseSync(main.db, { readOnly: true });
    for (const h of hits) {
      const e = raw.prepare("SELECT embedding FROM chunks WHERE id = ?").get(h.id) as { embedding: Uint8Array };
      expect(Math.abs(cosine(q, floatsFromBlob(e.embedding)) - h.score)).toBeLessThan(0.02);
    }
    raw.close();
    b.close();

    const copy = dir("nofloat.sqlite");
    await createSyntheticDatabase(copy, { chunks: 300, dim: 32, seed: 3 });
    await buildBundle(copy, { measure: false });
    const db = new DatabaseSync(copy, { readOnly: true });
    expect((db.prepare("SELECT COUNT(*) AS n FROM chunks WHERE embedding IS NOT NULL").get() as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT COUNT(*) AS n FROM chunk_vectors").get() as { n: number }).n).toBe(300);
    const meta = Object.fromEntries((db.prepare("SELECT key, value FROM bundle_meta").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    expect(meta.dimension).toBe("32");
    expect(meta.embedding_model).toBe("synthetic-32");
    db.close();
  }, 30_000);
});

describe("precomputed statistics", () => {
  it("equal KnowledgeStore.stats() on the same data", async () => {
    const store = await openLocalStore(main.db);
    const b = openBundle(main.db);
    const types = ["hole", "shaft", "cantilever", "thin-wall"];
    let compared = 0;
    for (const t of types) {
      const expected = await store.stats(t);
      expect(expected.length).toBeGreaterThan(0);
      const got = b.stats(t).filter((s) => s.kind === "number");
      expect(got.map((s) => s.metric)).toEqual(expected.map((s) => s.metric));
      for (const e of expected) {
        const g = got.find((s) => s.metric === e.metric)!;
        expect({ n: g.n, min: g.min, p10: g.p10, p50: g.p50, p90: g.p90, max: g.max }).toEqual({ n: e.n, min: e.min, p10: e.p10, p50: e.p50, p90: e.p90, max: e.max });
        expect(g.p05!).toBeLessThanOrEqual(g.p25!);
        expect(g.p75!).toBeLessThanOrEqual(g.p95!);
        compared++;
      }
    }
    expect(compared).toBeGreaterThanOrEqual(8);
    const through = b.stats("hole").find((s) => s.metric === "through")!;
    expect(through.kind).toBe("boolean");
    expect(through.shareTrue!).toBeGreaterThan(0.5);
    expect(through.shareTrue!).toBeLessThan(0.7);
    // Known distribution: shaft diameter is uniform(2, 30).
    const d = b.stats("shaft").find((s) => s.metric === "diameter")!;
    expect(d.p50!).toBeGreaterThan(14);
    expect(d.p50!).toBeLessThan(18);
    expect(b.stats("no-such-feature")).toEqual([]);
    b.close();
    await store.db.close();
  });
});

describe("vector search", () => {
  it("uses an inverted-file index above the threshold with recall at 10 of at least 0.9 at default settings", () => {
    const b = openBundle(main.db);
    const info = b.vectorInfo();
    expect(info.backend).toBe("ivf");
    expect(info.count).toBe(N + 1);
    expect(info.centroids).toBeGreaterThanOrEqual(32);
    const queries = syntheticQueryVectors(60, { dim: DIM, seed: SEED + 1, clusters: syntheticClusters(N) });
    let hit = 0;
    for (const q of queries) {
      const truth = b.searchVector(q, { k: 10, exact: true }).map((h) => h.id);
      const got = new Set(b.searchVector(q, { k: 10 }).map((h) => h.id));
      for (const id of truth) if (got.has(id)) hit++;
    }
    expect(hit / (queries.length * 10)).toBeGreaterThanOrEqual(0.9);
    // More lists never lowers recall; all lists equals the exhaustive scan.
    const q = queries[0];
    const all = b.searchVector(q, { k: 10, nprobe: info.centroids }).map((h) => h.id);
    expect(all).toEqual(b.searchVector(q, { k: 10, exact: true }).map((h) => h.id));
    b.close();
  });

  it("stays flat below the threshold and every hit carries provenance", async () => {
    const small = dir("small.sqlite");
    await createSyntheticDatabase(small, { chunks: 500, dim: 32, seed: 5 });
    await buildBundle(small, { measure: false });
    const b = openBundle(small);
    expect(b.vectorInfo().backend).toBe("flat");
    const q = syntheticQueryVectors(1, { dim: 32, seed: 5, clusters: syntheticClusters(500) })[0];
    const hits = b.searchVector(q, { k: 5 });
    expect(hits).toHaveLength(5);
    for (const h of hits) {
      expect(h.text.length).toBeGreaterThan(10);
      expect(h.title).toBeTruthy();
      expect(h.license).toBeTruthy();
      expect(h.url).toMatch(/^https:\/\/example\.org\//);
      expect(h.source).toBeTruthy();
      expect(h.documentId).toMatch(/^doc-/);
    }
    expect(hits[0].score).toBeGreaterThanOrEqual(hits[4].score);
    expect(() => b.searchVector(new Float32Array(31).fill(1))).toThrow(RangeError);
    b.close();
  }, 30_000);

  it("detects a stale vector file and falls back to scanning chunk_vectors", async () => {
    const stale = dir("stale.sqlite");
    await createSyntheticDatabase(stale, { chunks: 600, dim: 32, seed: 9 });
    await buildBundle(stale, { annThreshold: 100, measure: false });
    const q = syntheticQueryVectors(1, { dim: 32, seed: 9, clusters: syntheticClusters(600) })[0];
    let b = openBundle(stale);
    expect(b.vectorInfo()).toMatchObject({ backend: "ivf", fileIgnored: null });
    const fresh = b.searchVector(q, { k: 10, exact: true }).map((h) => h.id);
    b.close();

    // The database changes after the file was written: one vector removed.
    const w = new DatabaseSync(stale);
    w.exec("DELETE FROM chunk_vectors WHERE chunk_id = (SELECT MAX(chunk_id) FROM chunk_vectors)");
    w.close();
    b = openBundle(stale);
    expect(b.vectorInfo()).toMatchObject({ backend: "table", fileIgnored: "stale", count: 599 });
    const viaTable = b.searchVector(q, { k: 10 }).map((h) => h.id);
    expect(viaTable.filter((id) => fresh.includes(id)).length).toBeGreaterThanOrEqual(9);
    b.close();

    // A rebuild makes it current again; a truncated file and a missing file are also ignored.
    await buildBundle(stale, { annThreshold: 100, measure: false });
    b = openBundle(stale);
    expect(b.vectorInfo().backend).toBe("ivf");
    b.close();
    const vec = vecPathFor(stale);
    truncateSync(vec, 1000);
    b = openBundle(stale);
    expect(b.vectorInfo()).toMatchObject({ backend: "table", fileIgnored: "stale" });
    b.close();
    writeFileSync(vec, "not a vector file at all, but long enough to hold a header ...............................");
    b = openBundle(stale);
    expect(b.vectorInfo().fileIgnored).toBe("unreadable");
    expect(b.searchVector(q, { k: 3 })).toHaveLength(3);
    b.close();
    rmSync(vec);
    b = openBundle(stale);
    expect(b.vectorInfo()).toMatchObject({ backend: "table", fileIgnored: "missing" });
    b.close();
  }, 30_000);
});

describe("full-text search", () => {
  it("finds the expected chunk with its provenance", () => {
    const b = openBundle(main.db);
    const hits = b.searchText(main.query, { k: 5 });
    expect(hits[0].id).toBe(main.planted);
    expect(hits[0]).toMatchObject({ title: "Coupling failures handbook", license: "public-domain", url: "https://example.org/planted", source: "nasa-ntrs", locator: "p.9" });
    expect(b.chunk(main.planted)?.text).toContain("zyxwvu");
    expect(b.chunk(-5)).toBeNull();
    expect(b.searchText("zyxw")[0]?.id).toBe(main.planted); // prefix match
    b.close();
  });

  it("turns arbitrary text into a safe query and never throws", () => {
    const b = openBundle(main.db);
    const nasty = ['"unterminated', "foo*bar", "a-b:c", "NEAR(", "AND OR NOT", "''", "(((", "^caret", "title:zyxwvu", "x".repeat(5000), "", "   ", "the and", "SELECT * FROM chunks; --", "\u0000zero", "日本語 テキスト", '"zyxwvu" - fretting*'];
    for (const q of nasty) {
      expect(() => b.searchText(q, { k: 5 })).not.toThrow();
      expect(Array.isArray(b.searchText(q))).toBe(true);
      expect(() => b.searchHybrid(q, null)).not.toThrow();
    }
    expect(b.searchText('"zyxwvu" - fretting*')[0]?.id).toBe(main.planted);
    expect(b.searchText("")).toEqual([]);
    b.close();
  });

  it("brings a missing full-text index up to date during the build", async () => {
    const p = dir("nofts.sqlite");
    await createSyntheticDatabase(p, { chunks: 400, dim: 16, seed: 2, fts: false });
    const before = openBundle(p);
    expect(before.searchText("wall thickness")).toHaveLength(0);
    before.close();
    const r = await buildBundle(p, { measure: false });
    expect(r.fts.chunksRebuilt).toBe(true);
    const b = openBundle(p);
    expect(b.searchText("wall thickness").length).toBeGreaterThan(0);
    b.close();
    expect((await buildBundle(p, { measure: false })).fts.chunksRebuilt).toBe(false);
  }, 30_000);

  it("fuses text and vector ranks", () => {
    const b = openBundle(main.db);
    const hits = b.searchHybrid(main.query, main.vector, { k: 5 });
    expect(hits[0].id).toBe(main.planted); // top of both lists
    expect(hits.length).toBe(5);
    expect(hits[0].score).toBeGreaterThan(hits[1].score);
    expect(b.searchHybrid(main.query, null, { k: 3 })[0].id).toBe(main.planted);
    b.close();
  });
});

describe("reader", () => {
  it("is read-only", () => {
    const b = openBundle(main.db);
    expect(() => b.db.exec("INSERT INTO bundle_meta (key, value) VALUES ('x', 'y')")).toThrow(/readonly|read-only|query_only/i);
    expect(() => b.db.exec("DELETE FROM chunks")).toThrow();
    expect(() => b.db.exec("DROP TABLE rules")).toThrow();
    b.close();
    const db = new DatabaseSync(main.db, { readOnly: true });
    expect((db.prepare("SELECT COUNT(*) AS n FROM chunks").get() as { n: number }).n).toBe(N + 1);
    db.close();
  });

  it("returns the same rules as the store and the same counts as the tables", async () => {
    const store = await openLocalStore(main.db);
    const b = openBundle(main.db);
    for (const filter of [{}, { feature: "cantilever" }, { feature: "hole", process: "fdm" }, { family: "amorphous", includeCandidates: true }]) {
      expect(b.rules(filter).map((r) => r.id)).toEqual((await store.listRules(filter)).map((r) => r.id));
    }
    expect(b.rules({ feature: "cantilever" }).length).toBeGreaterThan(0);
    const counts = b.counts();
    expect(counts.chunks).toBe(N + 1);
    expect(counts.chunk_vectors).toBe(N + 1);
    expect(counts.observation_stats).toBeGreaterThan(8);
    b.close();
    await store.db.close();
    expect(() => openBundle(dir("missing.sqlite"))).toThrow(/no bundle/);
  });
});

describe("building", () => {
  it("twice gives the same result", async () => {
    const p = dir("twice.sqlite");
    await createSyntheticDatabase(p, { chunks: 1500, dim: 32, seed: 4 });
    const snapshot = () => {
      const db = new DatabaseSync(p, { readOnly: true });
      const h = createHash("sha256");
      for (const t of ["chunk_vectors ORDER BY chunk_id", "observation_stats ORDER BY feature_type, metric", "bundle_meta ORDER BY key", "chunks ORDER BY id", "rules ORDER BY id"])
        h.update(JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all()));
      db.close();
      return { db: h.digest("hex"), vec: createHash("sha256").update(readFileSync(vecPathFor(p))).digest("hex") };
    };
    const r1 = await buildBundle(p, { annThreshold: 500, measure: false });
    const a = snapshot();
    const r2 = await buildBundle(p, { annThreshold: 500, measure: false });
    expect(snapshot()).toEqual(a);
    expect(r1.vectors.quantisedNow).toBe(1500);
    expect(r2.vectors.quantisedNow).toBe(0);
    expect(r2.rows).toEqual(r1.rows);
    expect(r2.ann).toEqual(r1.ann);
    expect(r1.ann.built).toBe(true);
    // The same data built in a second place gives the same vector file, byte for byte.
    const p2 = dir("twice-b.sqlite");
    await createSyntheticDatabase(p2, { chunks: 1500, dim: 32, seed: 4 });
    await buildBundle(p2, { annThreshold: 500, measure: false });
    expect(readFileSync(vecPathFor(p2)).equals(readFileSync(vecPathFor(p)))).toBe(true);
  }, 30_000);

  it("writes a report with measured timings and runs from the command line", async () => {
    const d = dir("cli");
    const lines: string[] = [];
    const code = await runBundle(["--data", d, "--synthetic", "800", "--dim", "32", "--ann-threshold", "300"], (s) => lines.push(s));
    expect(code).toBe(0);
    const rep = JSON.parse(readFileSync(join(d, "bundle-report.json"), "utf8"));
    expect(rep.rows.chunks).toBe(800);
    expect(rep.files.sqliteBytes).toBeGreaterThan(10_000);
    expect(rep.files.vecBytes).toBeGreaterThan(800 * 32);
    expect(rep.ann.built).toBe(true);
    for (const k of ["openFreshHandleWarmFileCache", "ruleLookup", "statsLookup", "fullText", "vectorBruteForce", "vectorIvf", "hybrid"]) {
      expect(rep.timings[k].n).toBeGreaterThan(0);
      expect(rep.timings[k].p95Ms).toBeGreaterThanOrEqual(rep.timings[k].medianMs);
    }
    // Held-out queries (the query's own row is removed from both lists), default probe count, no tuning.
    expect(rep.timings.ivfRecallAt10HeldOutQueries.nprobe).toBe(12);
    expect(rep.timings.ivfRecallAt10HeldOutQueries.queries).toBeGreaterThanOrEqual(5);
    expect(rep.timings.ivfRecallAt10HeldOutQueries.recall).toBeGreaterThanOrEqual(0.9);
    expect(rep.timings.openCold).toBeUndefined();
    expect(rep.timings.ivfRecallAt10).toBeUndefined();
    expect(rep.timings.method).toMatch(/held-out/);
    expect(rep.timings.method).toMatch(/not a cold disk/);
    expect(lines.join("\n")).toContain("full-text search");
    expect(existsSync(join(d, "dezeigner.vec"))).toBe(true);
    expect(await runBundle(["--data", join(d, "nothing-here-yet", "x"), "--bogus"], () => {})).toBe(1);
    // --verify checks the vector file against the hash recorded at build time.
    expect(await runBundle(["--data", d, "--verify"], (s) => lines.push(s))).toBe(0);
    const fd = openSync(join(d, "dezeigner.vec"), "r+");
    const last = statSync(join(d, "dezeigner.vec")).size - 1;
    const one = Buffer.alloc(1);
    writeSync(fd, Buffer.from([one[0] ^ 0x55]), 0, 1, last);
    closeSync(fd);
    expect(await runBundle(["--data", d, "--verify"], (s) => lines.push(s))).toBe(1);
    expect(lines.join("\n")).toMatch(/FAILED: .*hash/);
  }, 60_000);
});

// ---- embedding against a stub server ----------------------------------------

const STUB_DIM = 12;
function stubVector(text: string): number[] {
  const h = createHash("sha256").update(text).digest();
  return Array.from({ length: STUB_DIM }, (_, i) => h[i] / 255 - 0.5);
}

interface Stub {
  server: Server;
  url: string;
  calls: { model: string; n: number; auth: string | undefined }[];
  failFirst: number[];
  dim: number;
}

async function startStub(): Promise<Stub> {
  const stub = { calls: [], failFirst: [], dim: STUB_DIM } as unknown as Stub;
  stub.server = createServer((req: IncomingMessage, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.method !== "POST" || req.url !== "/v1/embeddings") {
        res.writeHead(404).end();
        return;
      }
      const j = JSON.parse(body) as { model: string; input: string[] };
      stub.calls.push({ model: j.model, n: j.input.length, auth: req.headers.authorization });
      const fail = stub.failFirst.shift();
      if (fail) {
        res.writeHead(fail, fail === 429 ? { "retry-after": "0" } : {}).end("busy");
        return;
      }
      const data = j.input.map((t, index) => ({ object: "embedding", index, embedding: stubVector(t).concat(Array(stub.dim - STUB_DIM).fill(0.1)) }));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", model: j.model, data }));
    });
  });
  await new Promise<void>((r) => stub.server.listen(0, "127.0.0.1", r));
  stub.url = `http://127.0.0.1:${(stub.server.address() as AddressInfo).port}/v1`;
  return stub;
}

describe("embedding", () => {
  let stub: Stub;
  beforeAll(async () => {
    stub = await startStub();
  });
  afterAll(() => {
    stub.server.close();
  });

  it("batches, retries 429 and 5xx with backoff, sends the key, and does not leak it", async () => {
    const e = new OpenAICompatibleEmbedder({ baseUrl: stub.url + "/", model: "m", batchSize: 3, backoffMs: 1, env: { EMBEDDINGS_API_KEY: "sekret-key-123" } });
    expect(e.dim).toBe(0);
    stub.failFirst.push(429, 503);
    const out = await e.embed(["a", "b", "c", "d", "e"]);
    expect(out).toHaveLength(5);
    expect(e.dim).toBe(STUB_DIM);
    expect(Array.from(out[3])).toEqual(Array.from(Float32Array.from(stubVector("d"))));
    expect(stub.calls.map((c) => c.n)).toEqual([3, 3, 3, 2]); // two failed attempts of the first batch, then 3 + 2
    expect(stub.calls.every((c) => c.auth === "Bearer sekret-key-123")).toBe(true);

    stub.failFirst.push(500, 500, 500);
    const bad = new OpenAICompatibleEmbedder({ baseUrl: stub.url, model: "m", retries: 2, backoffMs: 1, env: { EMBEDDINGS_API_KEY: "sekret-key-123" } });
    const err = await bad.embed(["x"]).then(() => new Error("no error"), (x: Error) => x);
    expect(err).toBeInstanceOf(Error);
    expect(String(err.message)).toContain("500");
    expect(String(err.message)).not.toContain("sekret");
    const none = new OpenAICompatibleEmbedder({ baseUrl: stub.url, model: "m", env: {} });
    stub.calls.length = 0;
    await none.embed(["y"]);
    expect(stub.calls[0].auth).toBeUndefined();
    // A 4xx is not retried; a dead port fails after the retries; a slow server times out.
    const missing = new OpenAICompatibleEmbedder({ baseUrl: stub.url.replace("/v1", "/nope"), model: "m", backoffMs: 1 });
    stub.calls.length = 0;
    await expect(missing.embed(["z"])).rejects.toThrow(/404/);
    const dead = new OpenAICompatibleEmbedder({ baseUrl: "http://127.0.0.1:1/v1", model: "m", retries: 1, backoffMs: 1, timeoutMs: 500 });
    await expect(dead.embed(["z"])).rejects.toThrow(/failed/);
  });

  it("fills missing embeddings, resumes, records model and dimension, and refuses to mix", async () => {
    const p = dir("embed.sqlite");
    await createSyntheticDatabase(p, { chunks: 40, dim: 8, seed: 6, withVectors: false });
    const logs: string[] = [];
    const run = (args: string[]) => runEmbed(["--base-url", stub.url, "--data", dir("embed-data"), ...args], { log: (s) => logs.push(s), env: {} });
    mkdirSync(dir("embed-data"), { recursive: true });
    copyFileSync(p, join(dir("embed-data"), "dezeigner.sqlite"));
    const db = () => new DatabaseSync(join(dir("embed-data"), "dezeigner.sqlite"));
    const count = (sql: string) => {
      const d = db();
      const n = Number((d.prepare(sql).get() as { n: number }).n);
      d.close();
      return n;
    };
    stub.calls.length = 0;
    expect(await run(["--model", "stub-a", "--batch", "7", "--limit", "15"])).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM chunks WHERE embedding IS NOT NULL")).toBe(15);
    expect(await run(["--model", "stub-a", "--batch", "7"])).toBe(0); // resumes: only the remaining 25
    expect(count("SELECT COUNT(*) AS n FROM chunks WHERE embedding IS NOT NULL")).toBe(40);
    expect(stub.calls.reduce((s, c) => s + c.n, 0)).toBe(40);
    const d = db();
    const meta = Object.fromEntries((d.prepare("SELECT key, value FROM bundle_meta").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    const first = d.prepare("SELECT text, embedding FROM chunks WHERE id = 1").get() as { text: string; embedding: Uint8Array };
    d.close();
    expect(meta).toMatchObject({ embedding_model: "stub-a", dimension: String(STUB_DIM) });
    expect(Array.from(floatsFromBlob(first.embedding))).toEqual(Array.from(Float32Array.from(stubVector(first.text))));
    expect(await run(["--model", "stub-a"])).toBe(0); // nothing left to do

    // Mixing models or dimensions is refused without --reembed.
    logs.length = 0;
    expect(await run(["--model", "stub-b"])).toBe(1);
    expect(logs.join("\n")).toMatch(/stub-a/);
    stub.dim = 20;
    const d2 = db();
    d2.exec("UPDATE chunks SET embedding = NULL WHERE id <= 5");
    d2.close();
    expect(await run(["--model", "stub-a"])).toBe(1);
    expect(logs.join("\n")).toMatch(/12-dimensional|20-dimensional/);
    expect(count("SELECT COUNT(*) AS n FROM chunks WHERE embedding IS NOT NULL")).toBe(35);

    // --reembed replaces everything with the new model and dimension; interrupted, it resumes without wiping.
    expect(await run(["--model", "stub-b", "--reembed", "--limit", "10"])).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM chunks WHERE embedding IS NOT NULL")).toBe(10);
    expect(await run(["--model", "stub-b", "--reembed"])).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM chunks WHERE embedding IS NOT NULL")).toBe(40);
    const d3 = db();
    const m3 = Object.fromEntries((d3.prepare("SELECT key, value FROM bundle_meta").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    d3.close();
    expect(m3).toMatchObject({ embedding_model: "stub-b", dimension: "20" });
    expect(m3.reembed_in_progress).toBeUndefined();

    // The bundle step then quantises them and records the model.
    const r = await buildBundle(join(dir("embed-data"), "dezeigner.sqlite"), { measure: false });
    expect(r.vectors).toMatchObject({ count: 40, dimension: 20, model: "stub-b" });
    expect(await run(["--model", "stub-b"])).toBe(0); // quantised vectors count as embedded
    expect(stub.calls.at(-1)!.model).toBe("stub-b");
    stub.dim = STUB_DIM;
  }, 60_000);
});

// ---- review fixes --------------------------------------------------------------

function patch(path: string, pos: number, bytes: Buffer) {
  const fd = openSync(path, "r+");
  writeSync(fd, bytes, 0, bytes.length, pos);
  closeSync(fd);
}

describe("a corrupt vector file", () => {
  async function fixture(name: string) {
    const p = dir(name);
    await createSyntheticDatabase(p, { chunks: 600, dim: 32, seed: 11 });
    await buildBundle(p, { annThreshold: 100, measure: false });
    const b = openBundle(p);
    const info = b.vectorInfo();
    b.close();
    expect(info.backend).toBe("ivf");
    return { p, vec: vecPathFor(p), lay: vecLayout(32, info.count, info.centroids), q: syntheticQueryVectors(1, { dim: 32, seed: 11, clusters: syntheticClusters(600) })[0] };
  }

  it("with an overwritten list offset is reported and never hangs", async () => {
    const f = await fixture("corrupt-offsets.sqlite");
    const off = Buffer.alloc(4);
    off.writeUInt32LE(0xfffffff0);
    patch(f.vec, f.lay.offsets + 4 * 3, off);
    const t0 = performance.now();
    const b = openBundle(f.p);
    const hits = b.searchVector(f.q, { k: 5 });
    const info = b.vectorInfo();
    b.close();
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(info).toMatchObject({ backend: "table", fileIgnored: "unreadable" });
    expect(info.reason).toMatch(/offsets/);
    expect(hits).toHaveLength(5);
    // Offsets that do not end at the count, and ones that start above zero, are also caught.
    const f2 = await fixture("corrupt-offsets2.sqlite");
    const z = Buffer.alloc(4);
    z.writeUInt32LE(7);
    patch(f2.vec, f2.lay.offsets, z);
    const b2 = openBundle(f2.p);
    expect(b2.vectorInfo().reason).toMatch(/start at 0/);
    b2.close();
  }, 30_000);

  it("with corrupt ids is reported, and a flipped vector byte is found by verify", async () => {
    const f = await fixture("corrupt-ids.sqlite");
    const nan = Buffer.alloc(8);
    nan.writeDoubleLE(NaN);
    patch(f.vec, f.lay.ids + 8 * 5, nan);
    let b = openBundle(f.p);
    expect(b.vectorInfo()).toMatchObject({ backend: "table", fileIgnored: "unreadable" });
    expect(b.vectorInfo().reason).toMatch(/id/);
    expect(b.verify().ok).toBe(false);
    expect(b.searchVector(f.q, { k: 4 })).toHaveLength(4);
    b.close();
    const huge = Buffer.alloc(8);
    huge.writeDoubleLE(9e15);
    patch(f.vec, f.lay.ids + 8 * 5, huge);
    b = openBundle(f.p);
    expect(b.vectorInfo().reason).toMatch(/range/);
    b.close();

    const g = await fixture("flipped.sqlite");
    b = openBundle(g.p);
    expect(b.verify()).toEqual({ ok: true, reason: null });
    b.close();
    patch(g.vec, g.lay.vectors + 100, Buffer.from([0x7f]));
    b = openBundle(g.p);
    expect(b.vectorInfo().fileIgnored).toBeNull(); // opening does not hash the file
    const v = b.verify();
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/hash/);
    b.close();
  }, 30_000);

  it("clamps k to 1..1000 in every search method", async () => {
    const f = await fixture("clamp.sqlite");
    const b = openBundle(f.p);
    for (const k of [-1, 0, NaN, 1e9, 2.7, Infinity]) {
      expect(() => b.searchVector(f.q, { k })).not.toThrow();
      expect(() => b.searchText("wall thickness", { k })).not.toThrow();
      expect(() => b.searchHybrid("wall thickness", f.q, { k })).not.toThrow();
    }
    expect(b.searchVector(f.q, { k: -1 })).toHaveLength(1);
    expect(b.searchVector(f.q, { k: 2.7 })).toHaveLength(2);
    expect(b.searchVector(f.q, { k: 1e9, exact: true })).toHaveLength(600);
    expect(b.searchText("wall", { k: 1e9 }).length).toBeLessThanOrEqual(1000);
    expect(b.searchHybrid("wall", f.q, { k: 1e9 }).length).toBeLessThanOrEqual(1000);
    b.close();
  }, 30_000);
});

describe("query text that names object properties", () => {
  it("does not throw", () => {
    const b = openBundle(main.db);
    for (const q of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf prototype", "constructor snap"]) {
      expect(() => b.searchText(q)).not.toThrow();
      expect(() => b.searchHybrid(q, main.vector)).not.toThrow();
    }
    expect(b.searchText("constructor").length).toBeGreaterThanOrEqual(0);
    b.close();
  });
});

describe("vectors of deleted chunks", () => {
  it("are removed at build time so vector search still returns k hits", async () => {
    const p = dir("orphans.sqlite");
    await createSyntheticDatabase(p, { chunks: 200, dim: 16, seed: 12, documents: 4 });
    await buildBundle(p, { annThreshold: 50, measure: false });
    // Delete a document's chunks the way an older store or another tool would, leaving chunk_vectors alone.
    const w = new DatabaseSync(p);
    w.exec("DELETE FROM chunks WHERE document_id = 'doc-0'");
    w.close();
    const orphans = (sql: string) => {
      const d = new DatabaseSync(p, { readOnly: true });
      const n = Number((d.prepare(sql).get() as { n: number }).n);
      d.close();
      return n;
    };
    const ORPH = "SELECT COUNT(*) AS n FROM chunk_vectors WHERE chunk_id NOT IN (SELECT id FROM chunks)";
    expect(orphans(ORPH)).toBeGreaterThan(30);
    const q = syntheticQueryVectors(1, { dim: 16, seed: 12, clusters: syntheticClusters(200) })[0];
    const r = await buildBundle(p, { annThreshold: 50, measure: false });
    expect(orphans(ORPH)).toBe(0);
    expect(r.vectors.count).toBe(orphans("SELECT COUNT(*) AS n FROM chunks"));
    expect(r.notes.join(" ")).toMatch(/no longer exist/);
    const b = openBundle(p);
    for (const exact of [true, false]) expect(b.searchVector(q, { k: 25, exact, nprobe: 1000 })).toHaveLength(25);
    b.close();
  }, 30_000);
});

describe("the synthetic command", () => {
  it("refuses to run without --data, and refuses to replace an existing database without --overwrite", async () => {
    const lines: string[] = [];
    const log = (s: string) => lines.push(s);
    expect(await runBundle(["--synthetic", "50"], log)).toBe(1);
    expect(lines.join("\n")).toMatch(/--data/);
    const d = dir("precious");
    mkdirSync(d, { recursive: true });
    const real = join(d, "dezeigner.sqlite");
    writeFileSync(real, "this stands in for the real database");
    lines.length = 0;
    expect(await runBundle(["--synthetic", "50", "--data", d], log)).toBe(1);
    expect(lines.join("\n")).toMatch(/--overwrite/);
    expect(readFileSync(real, "utf8")).toBe("this stands in for the real database");
    await expect(createSyntheticDatabase(real, { chunks: 10, dim: 8 })).rejects.toThrow(/already exists/);
    expect(readFileSync(real, "utf8")).toBe("this stands in for the real database");
    expect(await runBundle(["--synthetic", "50", "--dim", "8", "--data", d, "--overwrite", "--no-measure"], log)).toBe(0);
    expect(statSync(real).size).toBeGreaterThan(1000);
  }, 30_000);
});

describe("embedder safety", () => {
  it("does not follow a redirect, so passage text never reaches another host", async () => {
    let elsewhere = 0, asked = 0;
    const target = createServer((_q, res) => {
      elsewhere++;
      res.writeHead(200).end("{}");
    });
    await new Promise<void>((r) => target.listen(0, "127.0.0.1", r));
    const tport = (target.address() as AddressInfo).port;
    for (const code of [307, 308]) {
      const redirector = createServer((_q, res) => {
        asked++;
        res.writeHead(code, { location: `http://127.0.0.1:${tport}/v1/embeddings` }).end();
      });
      await new Promise<void>((r) => redirector.listen(0, "127.0.0.1", r));
      const e = new OpenAICompatibleEmbedder({ baseUrl: `http://127.0.0.1:${(redirector.address() as AddressInfo).port}/v1`, model: "m", backoffMs: 1, env: {} });
      await expect(e.embed(["secret passage"])).rejects.toThrow(/redirect/);
      redirector.close();
    }
    target.close();
    expect(elsewhere).toBe(0);
    expect(asked).toBe(2); // asked once each: a redirect is not retried
  });

  it("refuses plain http to a non-local host when a key is set", () => {
    const env = { EMBEDDINGS_API_KEY: "k" };
    expect(() => new OpenAICompatibleEmbedder({ baseUrl: "http://embeddings.example.com/v1", model: "m", env })).toThrow(/https/);
    expect(() => new OpenAICompatibleEmbedder({ baseUrl: "http://10.0.0.5:11434/v1", model: "m", env })).toThrow(/https/);
    expect(() => new OpenAICompatibleEmbedder({ baseUrl: "https://embeddings.example.com/v1", model: "m", env })).not.toThrow();
    expect(() => new OpenAICompatibleEmbedder({ baseUrl: "http://localhost:11434/v1", model: "m", env })).not.toThrow();
    expect(() => new OpenAICompatibleEmbedder({ baseUrl: "http://127.0.0.1:1234/v1", model: "m", env })).not.toThrow();
    expect(() => new OpenAICompatibleEmbedder({ baseUrl: "http://[::1]:1234/v1", model: "m", env })).not.toThrow();
    // Without a key nothing secret is sent, so a plain-http remote is allowed.
    expect(() => new OpenAICompatibleEmbedder({ baseUrl: "http://embeddings.example.com/v1", model: "m", env: {} })).not.toThrow();
  });
});
