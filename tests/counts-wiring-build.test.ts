// Seen-before counts wiring, specification 6.2 to 6.5 and 6.7 to 6.9: copies, searches, repost sites, same-author links, idempotence,
// refused files and meshes. Files are boxes, so shape classes are decided by the real comparison of real bodies.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { KnowledgeStore } from "../knowledge/store";
import { buildCounts } from "../pipeline/counts/build";
import { recordCounts } from "../pipeline/counts/ingest";
import { applyReview } from "../pipeline/counts/review";
import { addWorld, fakeFile, holding, memoryBodies, openMemoryDb, statsOf, type WorldDesign } from "../pipeline/counts/testkit";

const small = { minDesigns: 4, minOrigins: 2, minOriginsPerTail: 0.4 };
const KEY = "hole-size/5.1054";
const STRATUM = "*|*|*|inch|*";
const WHO = { reviewer: "test", at: "2026-01-01T00:00:00Z" };

/** Six ordinary origins of three designs each (parts 100 to 117), the key in the first design of the first three origins and the second of the fourth. */
function ordinary(): WorldDesign[] {
  const out: WorldDesign[] = [];
  for (let o = 0; o < 6; o++)
    for (let j = 0; j < 3; j++) out.push({ origin: `O${o + 1}`, part: 100 + 3 * o + j, key: (o < 3 && j === 0) || (o === 3 && j === 1), offsize: [7.7777, 12.3456] });
  return out;
}
const proportion = async (kb: KnowledgeStore) => (await statsOf(kb, KEY, `AND statistic = 'proportion' AND stratum = '${STRATUM}' AND geometry = 'solid'`))[0];

describe("one origin, many copies of one file", () => {
  it("gives one design, and the same row as with one copy", async () => {
    const copies = process.env.COUNTS_E2E_FULL === "1" ? 1000 : 30;
    const row = async (n: number) => {
      const kb = await openMemoryDb();
      const bodies = new Map<string, Uint8Array>();
      await addWorld(kb, bodies, ordinary());
      await addWorld(kb, bodies, Array.from({ length: n }, (_, i) => ({ origin: "SOLO", part: 500, key: true, offsize: [7.7777], tag: `copy-${i}` })));
      await buildCounts(kb.db, { thresholds: small });
      const [{ files, classes }] = await kb.db.all<{ files: number; classes: number }>("SELECT COUNT(*) AS files, COUNT(DISTINCT shape_class) AS classes FROM count_shapes s JOIN count_holdings h ON h.file_id = s.file_id WHERE h.origin = 'SOLO'");
      expect(files).toBe(n);
      expect(classes).toBe(1);
      return proportion(kb);
    };
    const many = await row(copies);
    const one = await row(1);
    expect(many).toEqual(one);
    expect(many.sample_designs).toBe(19); // eighteen ordinary designs and the one design of SOLO
    expect(many.designs).toBe(5); // the key in five designs: four ordinary and the one of SOLO
  }, 300_000);
});

describe("an origin reached only by a search", () => {
  it("leaves all its designs out of every figure, and says why", async () => {
    const kb = await openMemoryDb();
    const bodies = new Map<string, Uint8Array>();
    await addWorld(kb, bodies, ordinary());
    // three designs crawled from an origin that was reached only by a search for 1/4-20 tapped holes (they hold the size key)
    await addWorld(kb, bodies, [0, 1, 2].map((j) => ({ origin: "SEARCHED", part: 600 + j, key: true })));
    await kb.db.run("DELETE FROM count_origin_entries WHERE origin = 'SEARCHED'");
    await kb.db.run("INSERT INTO count_origin_entries (origin, route) VALUES ('SEARCHED', 'search:1/4-20 tapped')");
    await buildCounts(kb.db, { thresholds: small });
    const p = await proportion(kb);
    expect(p.excluded_search_other_keys).toBe(3);
    expect(p.sample_designs).toBe(18);
    expect(p.designs).toBe(4);
    expect(p.wording as string).toContain("crawled from an origin reached only by searches");
  });
});

describe("a repost site", () => {
  const authors = (): WorldDesign[] => [
    ...ordinary(),
    // three authors' parts, each with the key, as the site holds copies of them
    { origin: "O1", part: 700, key: true }, { origin: "O2", part: 701, key: true }, { origin: "O3", part: 702, key: true },
  ];
  const copies = (): WorldDesign[] => [700, 701, 702].map((part) => ({ origin: "SITE", part, key: true, tag: "copy", originKind: "site" as const }));

  it("is listed before review and holds the figures back, then is folded away after review", async () => {
    const withSite = await openMemoryDb();
    const bodies = new Map<string, Uint8Array>();
    await addWorld(withSite, bodies, [...authors(), ...copies()]);
    const before = await buildCounts(withSite.db, { thresholds: small });
    expect(before.repostCandidates.map((r) => r.origin)).toContain("SITE");
    // round 6 (section 11): the three shapes the site and the authors both hold are questioned for every holder, so the site, which
    // has nothing else, is not in the sample and no unreviewed pair votes. The figure rests on the other designs and is published
    // because no settlement can move it outside its interval: the row of the world without the site lies inside the bounds.
    // (was: withheld, with open_author_links above 0)
    const held = await proportion(withSite);
    expect(held.open_author_links).toBe(0);
    expect(held.questioned_designs).toBe(6);
    expect(held.questioned_only_origins).toBe(1);
    expect(before.questionedShapes.map((q) => q.origins)).toEqual([["O1", "SITE"], ["O2", "SITE"], ["O3", "SITE"]]);
    const noSite = await openMemoryDb();
    await addWorld(noSite, new Map(), authors());
    await buildCounts(noSite.db, { thresholds: small });
    const plain = (await proportion(noSite)).estimate as number;
    expect(held.bound_lo as number).toBeLessThanOrEqual(plain);
    expect(held.bound_hi as number).toBeGreaterThanOrEqual(plain);
    expect(held.gate).toBe((held.bound_lo as number) >= (held.lo as number) && (held.bound_hi as number) <= (held.hi as number) ? "published" : "withheld");

    await applyReview(withSite.db, { kind: "origin", origin: "SITE", decision: "repost-site" }, WHO);
    const after = await buildCounts(withSite.db, { thresholds: small });
    expect(after.openPairs).toEqual([]);
    const folded = await proportion(withSite);
    expect(folded.gate).toBe("published");

    // the same collection without the site gives the same row
    const without = await openMemoryDb();
    await addWorld(without, new Map(), authors());
    await buildCounts(without.db, { thresholds: small });
    expect(folded).toEqual(await proportion(without));
    // the pairs of the site were written as different authors, so that they no longer count as open
    const reviews = await withSite.db.all<{ a: string; decision: string }>("SELECT a, decision FROM count_link_reviews WHERE b = 'SITE' OR a = 'SITE'");
    expect(reviews.length).toBeGreaterThan(0);
    expect(new Set(reviews.map((r) => r.decision))).toEqual(new Set(["different"]));
  }, 120_000);
});

describe("two origins that share two parts", () => {
  const world = (): WorldDesign[] => [
    ...ordinary(),
    { origin: "P", part: 800, key: true }, { origin: "P", part: 801, key: true }, { origin: "P", part: 802 },
    { origin: "Q", part: 800, key: true, tag: "q" }, { origin: "Q", part: 801, key: true, tag: "q" }, { origin: "Q", part: 803 },
  ];
  it("is withheld while open, then published with one vote after same-author, or with both after different", async () => {
    const kb = await openMemoryDb();
    await addWorld(kb, new Map(), world());
    const open = await buildCounts(kb.db, { thresholds: small });
    expect(open.openPairs.map((p) => `${p.a}/${p.b}`)).toEqual(["P/Q"]);
    const w = await proportion(kb);
    expect(w.gate).toBe("withheld");
    expect(w.open_author_links).toBe(1);
    expect(w.sample_origins).toBe(8);

    await applyReview(kb.db, { kind: "pair", a: "Q", b: "P", decision: "same-author" }, WHO);
    expect(await kb.db.all("SELECT origin, grp FROM count_groups ORDER BY origin")).toEqual([{ origin: "P", grp: "grp:P" }, { origin: "Q", grp: "grp:P" }]);
    await buildCounts(kb.db, { thresholds: small });
    const same = await proportion(kb);
    expect(same.gate).toBe("published");
    expect(same.sample_origins).toBe(7);
    expect(same.linked_origins).toBe(1);

    await applyReview(kb.db, { kind: "pair", a: "P", b: "Q", decision: "different" }, WHO);
    expect(await kb.db.all("SELECT * FROM count_groups")).toEqual([]);
    await buildCounts(kb.db, { thresholds: small });
    const diff = await proportion(kb);
    expect(diff.gate).toBe("published");
    expect(diff.sample_origins).toBe(8);
    expect(diff.linked_origins).toBe(0);
  }, 120_000);
});

const hashTable = async (kb: KnowledgeStore, table: string, order: string): Promise<string> => {
  const rows = await kb.db.all(`SELECT * FROM ${table} ORDER BY ${order}`);
  return createHash("sha256").update(JSON.stringify(rows, (_k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v))).digest("hex");
};

describe("idempotence", () => {
  const world = (): WorldDesign[] => [...ordinary(), { origin: "O1", part: 100, key: true, tag: "dup" }, { origin: "O2", part: 103, key: true, tag: "dup" }];

  it("ingesting twice leaves identical tables, and building twice identical figures", async () => {
    const kb = await openMemoryDb();
    const bodies = new Map<string, Uint8Array>();
    await addWorld(kb, bodies, world());
    const tables = [["count_files", "file_id"], ["count_holes", "file_id, hole"], ["count_shapes", "file_id"], ["count_holdings", "file_id, origin, route"], ["count_keys", "key"], ["count_origin_entries", "origin, route"]] as const;
    const before = await Promise.all(tables.map(([t, o]) => hashTable(kb, t, o)));
    // every file again, as a re-run of the same version does (force)
    const files = await kb.db.all<{ sha256: string }>("SELECT sha256 FROM count_files ORDER BY file_id");
    expect(files.length).toBe(world().length);
    await addWorld(kb, bodies, world());
    expect(await Promise.all(tables.map(([t, o]) => hashTable(kb, t, o)))).toEqual(before);

    await buildCounts(kb.db, { thresholds: small, bodyOf: memoryBodies(bodies) });
    const first = await statsOf(kb, KEY);
    const shapesFirst = await hashTable(kb, "count_shapes", "file_id");
    await buildCounts(kb.db, { thresholds: small, bodyOf: memoryBodies(bodies) });
    expect(await statsOf(kb, KEY)).toEqual(first);
    expect(await hashTable(kb, "count_shapes", "file_id")).toBe(shapesFirst);
    expect((await kb.db.all("SELECT * FROM count_builds")).length).toBe(2);
  }, 120_000);

  it("files fed in reverse order give the same shape classes and the same figures", async () => {
    const forward = await openMemoryDb();
    const bodiesF = new Map<string, Uint8Array>();
    await addWorld(forward, bodiesF, world(), "x");
    const reverse = await openMemoryDb();
    const bodiesR = new Map<string, Uint8Array>();
    // the same files (same boxes, same tags), the other way round
    const w = world().map((d, i) => ({ ...d, tag: d.tag ?? `x${d.origin}-${i + 1}` }));
    await addWorld(reverse, bodiesR, [...w].reverse());
    await buildCounts(forward.db, { thresholds: small, bodyOf: memoryBodies(bodiesF) });
    await buildCounts(reverse.db, { thresholds: small, bodyOf: memoryBodies(bodiesR) });
    // classes as partitions of the files, named by their files' hashes
    const partition = async (kb: KnowledgeStore) => {
      const rows = await kb.db.all<{ sha256: string; shape_class: number }>("SELECT f.sha256, s.shape_class FROM count_shapes s JOIN count_files f ON f.file_id = s.file_id");
      const by = new Map<number, string[]>();
      for (const r of rows) (by.get(r.shape_class) ?? by.set(r.shape_class, []).get(r.shape_class)!).push(r.sha256);
      return [...by.values()].map((l) => l.sort().join(",")).sort();
    };
    expect(await partition(reverse)).toEqual(await partition(forward));
    expect(await statsOf(reverse, KEY)).toEqual(await statsOf(forward, KEY));
  }, 120_000);

  it("a version bump replaces the rows of a file and leaves none of the old", async () => {
    const kb = await openMemoryDb();
    const { file } = fakeFile({ box: [20, 30, 40], holes: [5.1054, 7.7777, 8.1] });
    const first = await recordCounts(kb.db, file, holding("A"), { version: 1 });
    expect((await kb.db.all("SELECT * FROM count_holes")).length).toBe(3);
    const { file: again } = fakeFile({ box: [20, 30, 40], holes: [5.1054] });
    const second = await recordCounts(kb.db, { ...again, sha256: file.sha256 }, holding("A"), { version: 2 });
    expect(second.fileId).toBe(first.fileId);
    expect(second.written).toBe(true);
    expect(await kb.db.all("SELECT hole, d FROM count_holes")).toEqual([{ hole: 0, d: 5.1054 }]);
    expect(await kb.db.all("SELECT file_id, analysis_version, n_offsize FROM count_files")).toEqual([{ file_id: first.fileId, analysis_version: 2, n_offsize: 0 }]);
    expect((await kb.db.all("SELECT * FROM count_shapes")).length).toBe(1);
    // the same version again, from another entry: only the holding is added
    const third = await recordCounts(kb.db, { ...again, sha256: file.sha256 }, holding("B"), { version: 2 });
    expect(third.written).toBe(false);
    expect((await kb.db.all("SELECT origin FROM count_holdings ORDER BY origin")).map((r) => r.origin)).toEqual(["A", "B"]);
  });
});

describe("a refused file", () => {
  it("is a row with its reason, no holes, no design, and a number on the build", async () => {
    const kb = await openMemoryDb();
    await addWorld(kb, new Map(), ordinary());
    await recordCounts(kb.db, { sha256: "f".repeat(64), format: "step", ok: false, reason: "skipped: 60000000 bytes exceeds the size limit of 52428800" }, holding("O1"));
    const r = await buildCounts(kb.db, { thresholds: small });
    expect(await kb.db.all("SELECT status, refused_reason FROM count_files WHERE sha256 = ?", ["f".repeat(64)])).toEqual([{ status: "refused", refused_reason: "skipped: 60000000 bytes exceeds the size limit of 52428800" }]);
    expect((await kb.db.all("SELECT * FROM count_holes WHERE file_id = (SELECT file_id FROM count_files WHERE status = 'refused')")).length).toBe(0);
    expect((await kb.db.all("SELECT * FROM count_shapes WHERE file_id = (SELECT file_id FROM count_files WHERE status = 'refused')")).length).toBe(0);
    expect(r.refused).toEqual({ solid: 1, mesh: 0 });
    expect(r.strata.filter((s) => s.geometry === "solid").reduce((n, s) => n + s.designs, 0)).toBe(18); // the refused file is no design
    const [b] = await kb.db.all<{ files_refused: number }>("SELECT files_refused FROM count_builds");
    expect(b.files_refused).toBe(1);
  });
});

describe("a mesh", () => {
  it("has no counted hole without a stated bound, and no mesh figure is published", async () => {
    const kb = await openMemoryDb();
    const bodies = new Map<string, Uint8Array>();
    const world = ordinary().map((d) => ({ ...d, format: "stl" as const }));
    await addWorld(kb, bodies, world);
    expect(await kb.db.all("SELECT ck, COUNT(*) AS n, COUNT(key_id) AS keyed FROM count_holes GROUP BY ck")).toEqual([{ ck: 2, n: world.reduce((n, d) => n + (d.key ? 1 : 0) + 2, 0), keyed: 0 }]);
    expect(await kb.db.all("SELECT DISTINCT geometry FROM count_files")).toEqual([{ geometry: "mesh" }]);
    const r = await buildCounts(kb.db, { thresholds: small });
    expect(r.geometriesWithoutRows).toContain("mesh");
    expect(await kb.db.all("SELECT COUNT(*) AS n FROM count_stats WHERE gate = 'published' AND geometry = 'mesh'")).toEqual([{ n: 0 }]);
    expect(await kb.db.all("SELECT COUNT(*) AS n FROM count_stats")).toEqual([{ n: 0 }]);
  });
});

