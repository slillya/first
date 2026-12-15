import { describe, expect, it } from "vitest";
import { d1Driver, type D1Like, type SqlValue } from "../knowledge/driver";
import { nodeSqliteDriver } from "../knowledge/drivers/node-sqlite";
import { openLocalStore, schemaSql } from "../knowledge/node";
import { SEED_RULES, SEED_SOURCES, searchSeedRules } from "../knowledge/seed-search";
import { KnowledgeStore, percentile } from "../knowledge/store";
import { ftsQuery, queryTerms } from "../knowledge/text";
import type { Embedder } from "../knowledge/types";
import { runKb } from "../pipeline/kb";

describe("seed data", () => {
  it("has every rule from the plan with a known source and valid fields", () => {
    expect(SEED_RULES).toHaveLength(34);
    const ids = new Set(SEED_SOURCES.map((s) => s.id));
    for (const id of ["bayer-snapfit", "basf-snapfit", "ticona-fundamentals", "bayer-partmold", "protolabs-im", "hubs-kb", "iso-286", "ansi-b4.2", "iso-273", "iso-2768", "mmpds", "peterson", "datasheets"])
      expect(ids.has(id)).toBe(true);
    for (const r of SEED_RULES) {
      expect(ids.has(r.source!)).toBe(true);
      expect(["error", "warn", "info"]).toContain(r.severity);
      expect(r.statement.length).toBeGreaterThan(20);
    }
    for (const s of SEED_SOURCES) expect(s.license.length).toBeGreaterThan(5);
    expect(new Set(SEED_RULES.map((r) => r.id)).size).toBe(SEED_RULES.length);
  });

  it("query expansion reaches handbook terms", () => {
    expect(queryTerms("latch too stiff")).toEqual(expect.arrayContaining(["latch", "stiff", "snap", "strain", "stiffness"]));
    expect(queryTerms("the and")).toEqual([]);
    expect(ftsQuery("snap-fit")).toContain('"snapfit"*');
  });
});

describe("in-memory seed search (browser)", () => {
  it("returns snap rules for 'latch too stiff'", () => {
    const hits = searchSeedRules("latch too stiff");
    expect(hits.length).toBeGreaterThan(2);
    expect(hits.slice(0, 3).every((h) => h.id.startsWith("snap."))).toBe(true);
  });

  it("filters by feature and process", () => {
    const fdm = searchSeedRules("orientation layers", { feature: "cantilever", process: "fdm" });
    expect(fdm.map((h) => h.id)).toContain("snap.fdm-orientation");
    const im = searchSeedRules("orientation layers", { feature: "cantilever", process: "im" });
    expect(im.map((h) => h.id)).not.toContain("snap.fdm-orientation");
    const holes = searchSeedRules("wall thickness", { feature: "hole" });
    expect(holes.every((h) => !h.id.startsWith("snap."))).toBe(true);
  });
});

/** A deterministic toy embedder: hashed bag of words. */
const toyEmbedder: Embedder = {
  dim: 64,
  async embed(texts) {
    return texts.map((t) => {
      const v = new Float32Array(64);
      for (const w of t.toLowerCase().match(/[a-z]+/g) ?? []) {
        let h = 0;
        for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        v[h % 64] += 1;
      }
      return v;
    });
  },
};

describe("KnowledgeStore on node:sqlite", () => {
  it("search returns snap rules for 'latch too stiff'", async () => {
    const store = await openLocalStore(":memory:", { seed: true });
    const hits = await store.search("latch too stiff", { kinds: ["rule"] });
    expect(hits.length).toBeGreaterThan(2);
    expect(hits.slice(0, 3).every((h) => h.id.startsWith("snap."))).toBe(true);
    await store.db.close();
  });

  it("filters by feature and process; candidates are excluded unless asked for", async () => {
    const store = await openLocalStore(":memory:", { seed: true });
    const fdm = await store.listRules({ feature: "cantilever", process: "fdm" });
    expect(fdm.map((r) => r.id)).toContain("snap.fdm-orientation");
    expect(fdm.map((r) => r.id)).not.toContain("snap.im-undercut");
    expect((await store.listRules({ feature: "hole" })).every((r) => r.applies.features.includes("hole") || !r.applies.features.length)).toBe(true);
    expect((await store.listRules({ feature: "cantilever", family: "metal" })).length).toBeGreaterThan(5);
    expect((await store.listRules({ feature: "shaft", family: "metal" })).map((r) => r.id)).not.toContain("fit.press-in-plastic");

    await store.upsertRule({
      id: "cand.snap-latch",
      title: "Candidate latch rule",
      statement: "A latch arm that is too stiff should be lengthened.",
      applies: { features: ["cantilever"], families: [], processes: [] },
      severity: "info",
      source: null,
      confidence: null,
      status: "candidate",
      quote: "lengthen the arm",
      locator: "p. 3",
    });
    const without = await store.search("latch stiff lengthened", { kinds: ["rule"], limit: 50 });
    expect(without.map((h) => h.id)).not.toContain("cand.snap-latch");
    const withC = await store.search("latch stiff lengthened", { kinds: ["rule"], limit: 50, filter: { includeCandidates: true } });
    expect(withC.map((h) => h.id)).toContain("cand.snap-latch");
    expect(await store.listRules({ statuses: ["candidate"] })).toHaveLength(1);

    await store.setRuleStatus("cand.snap-latch", "verified", "checked against source");
    expect((await store.getRule("cand.snap-latch"))!.status).toBe("verified");
    expect((await store.search("latch stiff lengthened", { kinds: ["rule"], limit: 50 })).map((h) => h.id)).toContain("cand.snap-latch");
    // Re-seeding keeps a reviewer's verdict.
    await store.setRuleStatus("snap.taper", "rejected");
    await store.seed(SEED_RULES, SEED_SOURCES);
    expect((await store.getRule("snap.taper"))!.status).toBe("rejected");
    await store.db.close();
  });

  it("chunks: requires a license, searches hybrid with an embedder, replaces on re-ingest", async () => {
    const store = await openLocalStore(":memory:", { seed: true, embedder: toyEmbedder });
    await expect(store.addDocument({ id: "d0", title: "x", license: "" }, [{ text: "abc" }])).rejects.toThrow(/license/);
    await store.addDocument({ id: "d1", title: "Beam notes", license: "CC BY 4.0" }, [
      { text: "A cantilever beam deflects under a tip load; deflection grows with the cube of length.", locator: "p. 1" },
      { text: "Gear teeth fail by bending at the root or by surface pitting.", locator: "p. 2" },
    ]);
    const hits = await store.search("cantilever deflection", { kinds: ["chunk"] });
    expect(hits[0].text).toContain("cantilever");
    expect(hits[0].locator).toBe("p. 1");
    await store.addDocument({ id: "d1", title: "Beam notes", license: "CC BY 4.0" }, [{ text: "Replaced text about springs." }]);
    expect((await store.counts()).chunks).toBe(1);
    // Cosine ranks every chunk, so the replacement can still come back, but the old text is gone.
    expect((await store.search("cantilever deflection", { kinds: ["chunk"] })).map((h) => h.text)).toEqual(["Replaced text about springs."]);
    // Rules carry embeddings too, so the cosine list contributes.
    const ruleHits = await store.search("snap arm strain", { kinds: ["rule"] });
    expect(ruleHits[0].id.startsWith("snap.")).toBe(true);
    await store.db.close();
  });

  it("corpus statistics are percentiles per feature type", async () => {
    const store = await openLocalStore(":memory:");
    await expect(store.addModel({ id: "m0", source: "local", license: "" })).rejects.toThrow(/license/);
    await store.addModel({ id: "m1", source: "local", license: "CC0" });
    for (let i = 1; i <= 10; i++) await store.addObservation("m1", "cantilever", { lOverT: i, inWall: i % 2 === 0 });
    const s = await store.stats("cantilever");
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ metric: "lOverT", n: 10, min: 1, p10: 1, p50: 5, p90: 9, max: 10 });
    expect(await store.shareWithin("cantilever", "lOverT", 5, 12)).toEqual({ n: 10, share: 0.6 });
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    await store.addFeedback("f1", "snap.strain", "accept");
    await store.addFeedback("f2", "snap.strain", "reject");
    expect(await store.feedbackByRule()).toEqual([{ rule_id: "snap.strain", accept: 1, reject: 1 }]);
    await store.db.close();
  });
});

describe("D1 driver", () => {
  it("runs the same store over a D1-shaped binding", async () => {
    // Back a fake D1 binding with node:sqlite, to check the adapter's calls and result mapping.
    const inner = nodeSqliteDriver(":memory:");
    const fake: D1Like = {
      prepare(sql: string) {
        let params: SqlValue[] = [];
        const stmt = {
          bind(...v: unknown[]) {
            params = v as SqlValue[];
            return stmt;
          },
          async run() {
            const r = await inner.run(sql, params);
            return { meta: { changes: r.changes, last_row_id: r.lastRowId ?? undefined } };
          },
          async all<T>() {
            return { results: await inner.all<T>(sql, params) };
          },
        };
        return stmt;
      },
      async exec(sql: string) {
        await inner.exec(sql);
      },
    };
    const store = new KnowledgeStore(d1Driver(fake));
    await store.init(schemaSql());
    await store.seed(SEED_RULES.slice(0, 5), SEED_SOURCES);
    const hits = await store.search("snap strain", { kinds: ["rule"] });
    expect(hits[0].id).toBe("snap.strain");
    await inner.close();
  });
});

describe("kb CLI", () => {
  it("init, search, stats, review", async () => {
    const lines: string[] = [];
    const log = (s: string) => lines.push(s);
    const db = `/tmp/kb-test-${process.pid}-${Date.now()}.sqlite`;
    expect(await runKb(["init", "--db", db], log)).toBe(0);
    expect(lines[0]).toMatch(/34 rules, 13 sources/);
    expect(await runKb(["search", "latch", "too", "stiff", "--db", db], log)).toBe(0);
    expect(lines.slice(1).join("\n")).toMatch(/snap\./);
    expect(await runKb(["stats", "--db", db], log)).toBe(0);
    expect(await runKb(["review", "list", "--db", db], log)).toBe(0);
    expect(lines.join("\n")).toContain("No candidate rules");
    expect(await runKb(["bogus", "--db", db], log)).toBe(1);
  });
});
