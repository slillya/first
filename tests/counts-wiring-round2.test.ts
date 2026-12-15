// Seen-before counts wiring, round 2, figures, gate and decisions: what a withheld block may say (W1 to W3), the review command (W4),
// derived rows (W5), contradicting decisions (W6), the chance allowance of the figure's own sample (W7), the unit system of a design
// whose files disagree (W8), rows left behind (W10), and a database that cannot be read (W12).
import { describe, expect, it } from "vitest";
import type { KnowledgeStore } from "../knowledge/store";
import { buildCounts } from "../pipeline/counts/build";
import { seenBeforeCard, type PartAnalysis } from "../pipeline/counts/card";
import { holeKey, SOLID_OBSERVATION } from "../pipeline/counts/holes";
import { applyReview, listOpen, parseReviewArgs } from "../pipeline/counts/review";
import { countKeyOf } from "../src/standards";
import { readFileSync } from "node:fs";
import { addWorld, INCH_DIMS, memoryBodies, openMemoryDb, statsOf, type WorldDesign } from "../pipeline/counts/testkit";

const KEY = "hole-size/5.1054";
const STRATUM = "*|*|*|inch|*";
const WHO = { reviewer: "test", at: "2026-01-01T00:00:00Z" };
const proportion = async (kb: KnowledgeStore) => (await statsOf(kb, KEY, `AND statistic = 'proportion' AND stratum = '${STRATUM}' AND geometry = 'solid'`))[0];
const part = (holes: number[], dims = INCH_DIMS): PartAnalysis => ({ format: "step", holes: holes.map((d) => ({ diameter: d, depth: 10, through: true })), dims, shapeKey: null });

/** Forty origins with two designs each, none with the key, and five origins that hold the same two keyed parts: those two shapes are questioned. */
function shared(): WorldDesign[] {
  const out: WorldDesign[] = [];
  for (let o = 0; o < 40; o++) for (let j = 0; j < 2; j++) out.push({ origin: `N${String(o).padStart(2, "0")}`, part: 1000 + 2 * o + j, offsize: [7.7777, 12.3456] });
  for (let z = 0; z < 5; z++) for (const p of [2000, 2001]) out.push({ origin: `Z${z}`, part: p, key: true, offsize: [7.7777], tag: `z${z}` });
  return out;
}
/** Two origins that share two parts and have one design each of their own, among six ordinary origins. */
function linked(): WorldDesign[] {
  const out: WorldDesign[] = [];
  for (let o = 0; o < 6; o++) for (let j = 0; j < 3; j++) out.push({ origin: `O${o + 1}`, part: 100 + 3 * o + j, key: (o < 3 && j === 0) || (o === 3 && j === 1), offsize: [7.7777, 12.3456] });
  out.push({ origin: "P", part: 800, key: true }, { origin: "P", part: 801, key: true }, { origin: "P", part: 802 }, { origin: "Q", part: 800, key: true, tag: "q" }, { origin: "Q", part: 801, key: true, tag: "q" }, { origin: "Q", part: 803 });
  return out;
}
const small = { minDesigns: 4, minOrigins: 2, minOriginsPerTail: 0.4 };

describe("a withheld block (W1 to W3)", () => {
  it("says it is withheld for questioned designs, with sightings and no share", async () => {
    const kb = await openMemoryDb();
    await addWorld(kb, new Map(), shared());
    await buildCounts(kb.db);
    const p = await proportion(kb);
    expect(p.gate).toBe("withheld");
    expect(p.gate_reason).toBe("questioned-designs");
    const card = await seenBeforeCard(kb.db, part([5.1054]), { matchShape: false });
    const block = card.blocks![0];
    const line = block.lines.find((l) => l.startsWith("Collected: "))!;
    expect(line).toBe(`Collected: not shown. ${p.questioned_designs} designs of ${p.questioned_origins} origins are not settled as independent designs (shapes other origins hold too, or fork owners' parts), and settling them could move the figure outside its interval. Seen in ${p.designs} designs from ${p.sample_origin_names} origin names whose designs are settled. These are sightings, not a frequency: no share is given, because it could change.`);
    expect(line).not.toMatch(/same-author pair/);
    const s = block.stat!;
    expect(s.gate).toBe("withheld");
    expect(s.gateReason).toBe("questioned-designs");
    expect(s.designs).toBe(p.designs);
    expect(s.sampleOriginNames).toBe(p.sample_origin_names);
    expect(s.questionedDesigns).toBe(p.questioned_designs);
    expect(s.questionedOrigins).toBe(p.questioned_origins);
    expect(s.questionedOnlyOrigins).toBe(p.questioned_only_origins);
    // nothing a share can be worked out from
    for (const k of ["estimate", "lo", "hi", "loWidened", "loAllOrigins", "hiAllOrigins", "essUsed", "boundLo", "boundHi", "origins", "sampleOrigins", "sampleDesigns", "influentialDesigns", "estimateWithout", "mix"] as const) expect(s[k], k).toBeNull();
    expect(JSON.stringify(block)).not.toMatch(/"(estimate|lo|hi|sampleDesigns|sampleOrigins|boundLo|boundHi)":-?\d/);
    expect(block.lines.join("\n")).not.toMatch(/%/);
    expect(block.chance).toBeNull();
  }, 120_000);

  it("says it is withheld for open author links, with the same discipline", async () => {
    const kb = await openMemoryDb();
    await addWorld(kb, new Map(), linked());
    await buildCounts(kb.db, { thresholds: small });
    const p = await proportion(kb);
    expect(p.gate).toBe("withheld");
    expect(p.gate_reason).toBe("open-author-links");
    const card = await seenBeforeCard(kb.db, part([5.1054]), { matchShape: false });
    const block = card.blocks![0];
    expect(block.lines.find((l) => l.startsWith("Collected: "))).toBe(`Collected: not shown. 1 possible same-author pair(s) among the origins of this figure have not been reviewed, and the interval could be too narrow until they are. Seen in ${p.designs} designs from ${p.sample_origin_names} origin names. These are sightings, not a frequency: no share is given until the pairs are reviewed.`);
    expect(block.stat!.gateReason).toBe("open-author-links");
    expect(block.stat!.openAuthorLinks).toBe(1);
    expect(block.stat!.estimate).toBeNull();
    expect(block.stat!.sampleDesigns).toBeNull();
    expect(block.stat!.designs).toBe(p.designs);
  }, 120_000);

  it("names no origin anywhere, on a published block either", async () => {
    const kb = await openMemoryDb();
    await addWorld(kb, new Map(), linked());
    await applyReview(kb.db, { kind: "pair", a: "P", b: "Q", decision: "different" }, WHO);
    await buildCounts(kb.db, { thresholds: small });
    const p = await proportion(kb);
    expect(p.gate).toBe("published");
    expect(p.influential_origin).not.toBeNull(); // kept in the database for the review command
    const card = await seenBeforeCard(kb.db, part([5.1054]), { matchShape: false });
    const text = JSON.stringify(card);
    for (const o of ["O1", "O2", "O3", "O4", "O5", "O6", "P", "Q"]) expect(text, o).not.toMatch(new RegExp(`"${o}"|\\b${o}\\b`));
    expect(card.blocks![0].stat).not.toHaveProperty("influentialOrigin");
    expect(card.blocks![0].stat!.influentialDesigns).not.toBeNull();
    expect(card.blocks![0].stat!.estimateWithout).not.toBeNull();
    expect(card.blocks![0].stat!.gateReason).toBeNull();
    expect(card.blocks![0].stat!.boundLo).not.toBeNull();
  }, 120_000);
});

describe("the review command (W4)", () => {
  it("writes or deletes exactly one row per decision", async () => {
    const kb = await openMemoryDb();
    const sha = "ab".repeat(32);
    const count = async () => ({
      a: (await kb.db.all("SELECT * FROM count_author_reviews")).length,
      s: (await kb.db.all("SELECT * FROM count_shape_reviews")).length,
      l: (await kb.db.all("SELECT * FROM count_link_reviews")).length,
      o: (await kb.db.all("SELECT * FROM count_origin_reviews")).length,
    });
    await applyReview(kb.db, { kind: "author", origin: "x", decision: "independent-author" }, WHO);
    expect(await count()).toEqual({ a: 1, s: 0, l: 0, o: 0 });
    await applyReview(kb.db, { kind: "shape", sha256: sha, decision: "owner", origin: "x" }, WHO);
    expect(await count()).toEqual({ a: 1, s: 1, l: 0, o: 0 });
    expect(await kb.db.all("SELECT decision, origin FROM count_shape_reviews")).toEqual([{ decision: "owner", origin: "x" }]);
    await applyReview(kb.db, { kind: "shape", sha256: sha, decision: "nobody" }, WHO);
    expect(await kb.db.all("SELECT decision, origin FROM count_shape_reviews")).toEqual([{ decision: "nobody", origin: null }]);
    await applyReview(kb.db, { kind: "shape", sha256: sha, decision: "each" }, WHO);
    expect(await kb.db.all("SELECT decision FROM count_shape_reviews")).toEqual([{ decision: "each" }]);
    await applyReview(kb.db, { kind: "shape", sha256: sha, decision: "clear" }, WHO);
    await applyReview(kb.db, { kind: "author", origin: "x", decision: "clear" }, WHO);
    expect(await count()).toEqual({ a: 0, s: 0, l: 0, o: 0 });
  });

  it("parses its arguments and refuses what it does not know", () => {
    const sha = "cd".repeat(32);
    expect(parseReviewArgs(["--author", "x", "independent-author"]).review).toEqual({ kind: "author", origin: "x", decision: "independent-author" });
    expect(parseReviewArgs(["--author", "x", "clear"]).review).toEqual({ kind: "author", origin: "x", decision: "clear" });
    expect(parseReviewArgs(["--shape", sha, "owner", "y"]).review).toEqual({ kind: "shape", sha256: sha, decision: "owner", origin: "y" });
    expect(parseReviewArgs(["--shape", sha, "nobody"]).review).toEqual({ kind: "shape", sha256: sha, decision: "nobody" });
    expect(parseReviewArgs(["--shape", sha, "each"]).review).toEqual({ kind: "shape", sha256: sha, decision: "each" });
    expect(parseReviewArgs(["--shape", sha, "clear"]).review).toEqual({ kind: "shape", sha256: sha, decision: "clear" });
    expect(parseReviewArgs(["--list"]).review).toEqual({ kind: "list" });
    expect(() => parseReviewArgs(["--shape", "short", "nobody"])).toThrow(/sha256/);
    expect(() => parseReviewArgs(["--shape", sha, "owner"])).toThrow(/origin/);
    expect(() => parseReviewArgs(["--author", "x", "maybe"])).toThrow(/independent-author or clear/);
  });

  it("lists the questioned shapes and the open links of the last build, and what deciding each would change", async () => {
    const kb = await openMemoryDb();
    await addWorld(kb, new Map(), linked());
    const r = await buildCounts(kb.db, { thresholds: small });
    expect(r.questionedShapes.length).toBe(2);
    const text = (await listOpen(kb.db)).join("\n");
    for (const q of r.questionedShapes) expect(text).toContain(q.sha256);
    expect(text).toContain("open author link: P and Q");
    expect(text).toContain("owner <origin>");
    expect(text).toContain("same-author:");
    // a decision turns up in the next build, and the list follows it
    const q = r.questionedShapes[0];
    await applyReview(kb.db, { kind: "shape", sha256: q.sha256, decision: "each" }, WHO);
    await buildCounts(kb.db, { thresholds: small });
    expect((await listOpen(kb.db)).join("\n")).not.toContain(q.sha256);
  }, 120_000);
});

describe("derived rows are rebuilt (W5)", () => {
  const authors = (): WorldDesign[] => {
    const out = linked().filter((d) => d.origin !== "P" && d.origin !== "Q");
    out.push({ origin: "O1", part: 700, key: true }, { origin: "O2", part: 701, key: true }, { origin: "O3", part: 702, key: true });
    return out;
  };
  const site = (): WorldDesign[] => [700, 701, 702].map((p) => ({ origin: "SITE", part: p, key: true, tag: "copy", originKind: "site" as const }));
  const strip = (rows: Record<string, unknown>[]) => rows.map((r) => ({ ...r, build_id: 0 }));
  const all = async (kb: KnowledgeStore) => ({
    stats: strip(await kb.db.all("SELECT * FROM count_stats ORDER BY key, stratum, statistic, q, geometry")),
    reviews: await kb.db.all("SELECT * FROM count_link_reviews ORDER BY a, b"),
    groups: await kb.db.all("SELECT * FROM count_groups ORDER BY origin"),
  });

  it("a repost site marked and then reversed leaves exactly the build of a world that never had the decision", async () => {
    const withSite = await openMemoryDb();
    await addWorld(withSite, new Map(), [...authors(), ...site()]);
    await applyReview(withSite.db, { kind: "origin", origin: "SITE", decision: "repost-site" }, WHO);
    await buildCounts(withSite.db, { thresholds: small });
    expect((await withSite.db.all("SELECT * FROM count_link_reviews WHERE reviewer = 'build'")).length).toBeGreaterThan(0);
    await applyReview(withSite.db, { kind: "origin", origin: "SITE", decision: "not-repost-site" }, WHO);
    await buildCounts(withSite.db, { thresholds: small });
    expect(await withSite.db.all("SELECT * FROM count_link_reviews WHERE reviewer = 'build'")).toEqual([]);

    const never = await openMemoryDb();
    await addWorld(never, new Map(), [...authors(), ...site()]);
    await applyReview(never.db, { kind: "origin", origin: "SITE", decision: "not-repost-site" }, WHO);
    await buildCounts(never.db, { thresholds: small });
    expect(await all(withSite)).toEqual(await all(never));
  }, 120_000);

  it("never touches a person's row", async () => {
    const kb = await openMemoryDb();
    await addWorld(kb, new Map(), [...authors(), ...site()]);
    await applyReview(kb.db, { kind: "pair", a: "O1", b: "O2", decision: "different" }, WHO);
    await applyReview(kb.db, { kind: "origin", origin: "SITE", decision: "repost-site" }, WHO);
    await buildCounts(kb.db, { thresholds: small });
    await buildCounts(kb.db, { thresholds: small });
    expect(await kb.db.all("SELECT a, b, decision, reviewer FROM count_link_reviews WHERE reviewer = 'test'")).toEqual([{ a: "O1", b: "O2", decision: "different", reviewer: "test" }]);
  }, 120_000);
});

describe("contradicting decisions (W6)", () => {
  it("keeps same-author transitive, does not apply the different that contradicts it, and reports it with the chain", async () => {
    const kb = await openMemoryDb();
    const world = linked();
    await addWorld(kb, new Map(), world);
    await applyReview(kb.db, { kind: "pair", a: "O1", b: "O2", decision: "same-author" }, WHO);
    await applyReview(kb.db, { kind: "pair", a: "O2", b: "O3", decision: "same-author" }, WHO);
    await applyReview(kb.db, { kind: "pair", a: "O1", b: "O3", decision: "different" }, WHO);
    const r = await buildCounts(kb.db, { thresholds: small });
    expect(r.ignoredDecisions).toEqual(["O1 and O3 marked different, not applied: they are the same author through O1 - O2 - O3"]);
    expect(await kb.db.all("SELECT origin, grp FROM count_groups ORDER BY origin")).toEqual([{ origin: "O1", grp: "grp:O1" }, { origin: "O2", grp: "grp:O1" }, { origin: "O3", grp: "grp:O1" }]);
    const p = await proportion(kb);
    expect(p.linked_origins).toBe(1);
    expect((await listOpen(kb.db)).join("\n")).toContain("decision not applied: O1 and O3 marked different");
    // without the contradiction nothing is reported
    await kb.db.run("DELETE FROM count_link_reviews WHERE decision = 'different'");
    expect((await buildCounts(kb.db, { thresholds: small })).ignoredDecisions).toEqual([]);
  }, 120_000);
});

describe("one setting for the hole classification (W11)", () => {
  it("is the setting countKeyOf is called with, and the one the density is computed with", () => {
    expect(SOLID_OBSERVATION).toEqual({ kind: "exact-solid", sigma: 1e-6, systematic: null });
    for (const d of [0.5, 3.1749, 4.8, 5.1054, 5.1056, 6.35, 8.0001, 12.3456, 19.05])
      expect(holeKey(d, "solid").countKey, String(d)).toEqual(countKeyOf({ diameter: d, unit: "mm", kind: SOLID_OBSERVATION.kind, sigma: SOLID_OBSERVATION.sigma }));
    // the build reads the same constant, and carries no setting of its own
    const build = readFileSync(new URL("../pipeline/counts/build.ts", import.meta.url), "utf8");
    expect(build).toContain("kind: SOLID_OBSERVATION.kind, sigma: SOLID_OBSERVATION.sigma, systematic: SOLID_OBSERVATION.systematic");
    expect(build).not.toMatch(/sigma: 1e-6|"exact-solid"/);
  });
});
