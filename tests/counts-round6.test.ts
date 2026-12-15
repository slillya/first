// Seen-before counts, round 6 (specification section 11): a published figure rests only on designs whose independence is not in
// question, and is published only if no settlement of the open questions could move it outside its interval.
//   1. The bounds against brute force: every settlement of the questioned designs of small random collections, enumerated.
//   2. The gate (gateOf).
//   3. The lead's acceptance table, through the tables: copies outside fork networks, the fork probes, the owner's decisions.
//   4. The owner's decisions: their effect, and a reversal that gives exactly the build without the decision.
//   5. A property over seeded random worlds: independent origins with unique shapes, then unreviewed copies and forks of many
//      kinds; every row is withheld or its interval holds the figure of the world without the additions.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { KnowledgeStore } from "../knowledge/store";
import { buildCounts } from "../pipeline/counts/build";
import { addForkFile } from "../pipeline/counts/forks";
import { COUNTS_SQL_PATH } from "../pipeline/ingest/db";
import { addFake, boxOfPart, fakeFile, holding, INCH_DIMS, memoryBodies, openMemoryDb } from "../pipeline/counts/testkit";
import {
  buildIndex, gateOf, makeRng, percentile, proportion, statRows,
  type CollectedDesign, type CollectedOrigin, type Collection, type QuestionedReason, type Sighting, type Stratum,
} from "../src/counts";

const small = { minDesigns: 4, minOrigins: 2, minOriginsPerTail: 0.4 };
const KEY = "hole-size/5.1054";
const filler = [7.7777, 7.7777, 12.3456];
const STRATUM = "*|*|*|inch|*";
const S: Stratum = { sourceClass: "hobby", process: "cnc-router", domain: "furniture", unitSystem: "inch", decade: "2010s" };

// ---------------------------------------------------------------------------------------------------------------------------
// 1. Bounds against brute force
// ---------------------------------------------------------------------------------------------------------------------------

interface ToyDesign { origin: string; key: boolean; value: number; questioned: boolean }
/** A toy collection: every certain design, the questioned designs for which keep(i) is true, and the questioned mark on them
 * when mark is true (the world as the build gives it) or not (a settled world, in which the kept designs are certain). */
function toyCollection(ds: ToyDesign[], keep: (i: number) => boolean, mark: boolean): Collection {
  const designs: CollectedDesign[] = [];
  const sightings: Sighting[] = [];
  ds.forEach((d, i) => {
    if (d.questioned && !keep(i)) return;
    const id = `d${String(i).padStart(3, "0")}`;
    designs.push({ design: id, origin: d.origin, stratum: S, routes: [{ kind: "browse" }], ...(d.questioned && mark ? { questioned: "shared-shape" as QuestionedReason } : {}) });
    sightings.push({ key: "part", part: `${id}/p`, design: id, origin: d.origin, route: { kind: "browse" }, stratum: S });
    if (d.key) sightings.push({ key: KEY, part: `${id}/p`, design: id, origin: d.origin, route: { kind: "browse" }, stratum: S, value: d.value });
  });
  const origins: CollectedOrigin[] = [...new Set(designs.map((d) => d.origin))].sort().map((o) => ({ origin: o, entry: { kind: "browse" } }));
  return { origins, designs, sightings };
}
const marked = (ds: ToyDesign[]) => toyCollection(ds, () => true, true);
const toyThresholds = { thresholds: { minDesigns: 3, minOrigins: 3, minOriginsPerTail: 0.4 } };
const QS = [0.1, 0.5, 0.9];

function randomToy(seed: number): ToyDesign[] {
  const r = makeRng(seed);
  const ds: ToyDesign[] = [];
  const nOrigins = 4 + Math.floor(r() * 4);
  let nq = 0;
  for (let o = 0; o < nOrigins; o++) {
    const n = 1 + Math.floor(r() * 3);
    for (let j = 0; j < n; j++) {
      const questioned = nq < 9 && r() < 0.3;
      if (questioned) nq++;
      ds.push({ origin: `o${o}`, key: r() < 0.5, value: Math.round((1.3 + r() * 6.1) * 1000) / 1000, questioned });
    }
  }
  // origins that exist only through questioned designs
  const extra = Math.floor(r() * 3);
  for (let e = 0; e < extra && nq < 11; e++) {
    ds.push({ origin: `x${e}`, key: r() < 0.6, value: Math.round((1.3 + r() * 6.1) * 1000) / 1000, questioned: true });
    nq++;
  }
  return ds;
}

describe("section 11.3: outer bounds against every settlement", () => {
  it("the proportion's bounds hold every settlement's figure and are reached (independent settlements); the quantiles' hold every settlement's quantile", () => {
    let worlds = 0;
    let settlements = 0;
    for (let seed = 1; seed <= 120; seed++) {
      const ds = randomToy(seed);
      const qi = ds.map((d, i) => (d.questioned ? i : -1)).filter((i) => i >= 0);
      const idx = buildIndex(marked(ds), toyThresholds);
      const p = proportion(idx, KEY, {});
      const v = percentile(idx, KEY, {}, QS);
      if (p.figure.verdict !== "estimate") continue;
      worlds++;
      const [lo, hi] = p.figure.bounds;
      let seenLo = Infinity;
      let seenHi = -Infinity;
      for (let mask = 0; mask < 1 << qi.length; mask++) {
        const keep = (i: number) => !ds[i].questioned || ((mask >> qi.indexOf(i)) & 1) === 1;
        // the settled world: the kept questioned designs are now certain, the others are gone
        const c = toyCollection(ds, keep, false);
        const ix = buildIndex(c, toyThresholds);
        const pp = proportion(ix, KEY, {});
        // a settlement with fewer than 3 origins has no figure; the bounds are computed for any number, so compare the mean itself
        const units = new Map<string, { n: number; k: number }>();
        for (const d of c.designs) units.set(d.origin, { n: (units.get(d.origin)?.n ?? 0) + 1, k: (units.get(d.origin)?.k ?? 0) });
        for (const s of c.sightings) if (s.key === KEY) units.get(s.origin)!.k++;
        const mean = [...units.values()].reduce((a, u) => a + u.k / u.n, 0) / units.size;
        if (pp.figure.verdict === "estimate") expect(pp.figure.estimate).toBeCloseTo(mean, 12);
        expect(mean).toBeGreaterThanOrEqual(lo - 1e-12);
        expect(mean).toBeLessThanOrEqual(hi + 1e-12);
        seenLo = Math.min(seenLo, mean);
        seenHi = Math.max(seenHi, mean);
        const pv = percentile(ix, KEY, {}, QS);
        if (pv.figure.verdict === "estimate" && v.figure.verdict === "estimate") {
          pv.figure.points.forEach((pt, i) => {
            const own = v.figure.verdict === "estimate" ? v.figure.points[i] : undefined;
            if (pt.verdict !== "estimate" || !own || own.verdict !== "estimate") return;
            expect(pt.estimate).toBeGreaterThanOrEqual(own.bounds[0]);
            expect(pt.estimate).toBeLessThanOrEqual(own.bounds[1]);
          });
        }
        settlements++;
      }
      // independent settlements reach both ends
      expect(seenLo).toBeCloseTo(lo, 12);
      expect(seenHi).toBeCloseTo(hi, 12);
    }
    expect(worlds).toBeGreaterThan(80);
    expect(settlements).toBeGreaterThan(5000);
  });

  it("a hand case: certain shares 1/2 and 0, questioned designs widen them as the formula says", () => {
    // A: 2 certain (1 with the key), 1 questioned with the key, 1 without; B: 1 certain without; C: questioned only, 1 with the key;
    // D: certain 1 with the key. L = 1/3 + 0 + 1 = 4/3 over m + n0 = 3 + 0; H = 2/3 + 0 + 1 = 5/3, plus C: (5/3 + 1) / 4 = 2/3.
    const ds: ToyDesign[] = [
      { origin: "A", key: true, value: 2.11, questioned: false }, { origin: "A", key: false, value: 0, questioned: false },
      { origin: "A", key: true, value: 3.17, questioned: true }, { origin: "A", key: false, value: 0, questioned: true },
      { origin: "B", key: false, value: 0, questioned: false },
      { origin: "C", key: true, value: 5.23, questioned: true },
      { origin: "D", key: true, value: 4.07, questioned: false },
    ];
    const p = proportion(buildIndex(marked(ds), toyThresholds), KEY, {});
    expect(p.figure.verdict).toBe("estimate");
    if (p.figure.verdict !== "estimate") return;
    expect(p.figure.estimate).toBeCloseTo((1 / 2 + 0 + 1) / 3, 12);
    expect(p.figure.bounds[0]).toBeCloseTo(4 / 9, 12);
    expect(p.figure.bounds[1]).toBeCloseTo(2 / 3, 12);
    expect(p.questioned).toEqual({ designs: 3, designsWithKey: 2, origins: 2, onlyQuestioned: 1 });
    expect(p.sample).toEqual({ designs: 4, origins: 3, originNames: 3 });
    expect(p.wording).toContain("Not counted: 3 designs (2 with the key) of 2 origins");
    expect(p.wording).toContain("the average would lie between 44.4% and 66.7%");
  });

  it("with nothing questioned, figures, rows and wording are those of the earlier rounds (bounds are the estimate)", () => {
    const ds = randomToy(7).map((d) => ({ ...d, questioned: false }));
    const idx = buildIndex(marked(ds), toyThresholds);
    const p = proportion(idx, KEY, {});
    if (p.figure.verdict !== "estimate") throw new Error("expected a figure");
    expect(p.figure.bounds).toEqual([p.figure.estimate, p.figure.estimate]);
    expect(p.wording).not.toContain("Not counted");
    const [row] = statRows(p);
    expect(row.boundLo).toBe(row.estimate);
    expect(gateOf(row)).toEqual({ gate: "published", reason: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// 2. The gate
// ---------------------------------------------------------------------------------------------------------------------------
describe("section 11.4: the gate", () => {
  const row = { openAuthorLinks: 0, verdict: "estimate", lo: 0.0213, hi: 0.3171, boundLo: 0.0213, boundHi: 0.3171 };
  it("publishes bounds inside the interval, ends included; withholds bounds outside it with a reason of their own", () => {
    expect(gateOf(row)).toEqual({ gate: "published", reason: null });
    expect(gateOf({ ...row, boundHi: 0.3172 })).toEqual({ gate: "withheld", reason: "questioned-designs" });
    expect(gateOf({ ...row, boundLo: 0.0212 })).toEqual({ gate: "withheld", reason: "questioned-designs" });
  });
  it("keeps the open-links gate first, and too few stays too few", () => {
    expect(gateOf({ ...row, openAuthorLinks: 2, boundHi: 0.9 })).toEqual({ gate: "withheld", reason: "open-author-links" });
    expect(gateOf({ ...row, verdict: "too few independent sightings", lo: null, hi: null, boundLo: null, boundHi: null })).toEqual({ gate: "too-few", reason: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// 3. Acceptance through the tables
// ---------------------------------------------------------------------------------------------------------------------------
type Row = Record<string, unknown> & { gate: string; gate_reason: string | null; estimate: number | null; lo: number | null; hi: number | null; bound_lo: number | null; bound_hi: number | null };
const rowsOf = async (kb: KnowledgeStore): Promise<Row[]> =>
  kb.db.all<Row>("SELECT * FROM count_stats WHERE key = ? AND geometry = 'solid' AND stratum = ? ORDER BY statistic, q", [KEY, STRATUM]);
const proportionRow = async (kb: KnowledgeStore): Promise<Row> => (await rowsOf(kb)).find((r) => r.statistic === "proportion")!;
const holds = (r: Row, x: number) => r.lo! <= x + 1e-12 && x <= r.hi! + 1e-12;
const inBounds = (r: Row, x: number) => r.bound_lo! <= x + 1e-12 && x <= r.bound_hi! + 1e-12;

/** The lead's copies world: twelve origins without the key, one author with it in 1 of 2 designs (0.5/13), k copies elsewhere. */
async function copiesWorld(k: number, o: { which: "key" | "plain" | "both"; reexport?: boolean; honest?: number; authors?: number; honestKeyEvery?: number; decide?: (kb: KnowledgeStore, sha: (part: number) => string) => Promise<void> }) {
  const kb = await openMemoryDb();
  const bodies = new Map<string, Uint8Array>();
  const add = (part: number, who: string, key: boolean, tag?: string) =>
    addFake(kb, bodies, { box: boxOfPart(part), holes: [...(key ? [5.1054] : []), ...filler], dims: INCH_DIMS, tag: tag ?? `p${part}` }, holding(who));
  for (let i = 0; i < (o.honest ?? 12); i++) await add(1000 + i, `h${String(i).padStart(3, "0")}`, o.honestKeyEvery ? i % o.honestKeyEvery === 0 : false);
  for (let a = 0; a < (o.authors ?? 1); a++) {
    await add(1 + 2 * a, `author${a}`, true);
    await add(2 + 2 * a, `author${a}`, false);
    for (let i = 0; i < k; i++) {
      const who = `copy${a}x${String(i).padStart(2, "0")}`;
      if (o.which !== "plain") await add(1 + 2 * a, who, true, o.reexport ? `re${a}x${i}` : undefined);
      if (o.which !== "key") await add(2 + 2 * a, who, false, o.reexport ? `rf${a}x${i}` : undefined);
    }
  }
  const sha = (part: number) => fakeFile({ box: boxOfPart(part), holes: [...(part % 2 === 1 ? [5.1054] : []), ...filler], dims: INCH_DIMS, tag: `p${part}` }).file.sha256;
  if (o.decide) await o.decide(kb, sha);
  const report = await buildCounts(kb.db, { thresholds: small, bodyOf: memoryBodies(bodies) });
  return { kb, report };
}

describe("acceptance: copies outside fork networks (no decision of the owner)", () => {
  const truth = 0.5 / 13;
  for (const which of ["key", "plain", "both"] as const)
    for (const reexport of [false, true])
      it(`copies of the ${which} design${reexport ? ", re-exported" : ""}: k = 0 published at 3.85%; k = 1 to 30 withheld or the interval holds 3.85%`, async () => {
        for (const k of [0, 1, 2, 3, 4, 6, 10, 30]) {
          const r = await proportionRow((await copiesWorld(k, { which, reexport })).kb);
          if (k === 0) {
            expect(r.gate).toBe("published");
            expect(r.estimate).toBeCloseTo(truth, 12);
            continue;
          }
          expect(r.gate === "withheld" || (r.gate === "published" && holds(r, truth)), `k ${k}: ${JSON.stringify(r)}`).toBe(true);
          // the world without the copies is one settlement: inside the bounds
          expect(inBounds(r, truth), `k ${k}`).toBe(true);
          if (r.gate === "withheld") expect(r.gate_reason).toBe("questioned-designs");
        }
      }, 300_000);

  it("303 origins, three authors, four copies of each keyed part: withheld, or the interval holds 0.495%", async () => {
    const r = await proportionRow((await copiesWorld(4, { which: "key", honest: 300, authors: 3 })).kb);
    expect(r.gate === "withheld" || holds(r, 1.5 / 303)).toBe(true);
    expect(inBounds(r, 1.5 / 303)).toBe(true);
  }, 600_000);

  it("a large world where the key is common: published, bounds stated, within one point of the figure without the copies", async () => {
    const before = await proportionRow((await copiesWorld(0, { which: "key", honest: 300, authors: 3, honestKeyEvery: 3 })).kb);
    const r = await proportionRow((await copiesWorld(4, { which: "key", honest: 300, authors: 3, honestKeyEvery: 3 })).kb);
    expect(r.gate).toBe("published");
    expect(Math.abs(r.estimate! - before.estimate!)).toBeLessThanOrEqual(0.01);
    expect(r.bound_lo!).toBeLessThan(r.bound_hi!);
    expect(inBounds(r, before.estimate!)).toBe(true);
    expect(r.wording as string).toContain("settled either way, the average would lie between");
  }, 600_000);
});

interface FF { part: number; path: string; blob: string; key?: boolean; tag?: string; family?: string }
interface F { name: string; parent: string; source: string; created: string; ahead: number | null; changed: string[] | null; files: FF[] }
async function forkWorld(w: { maker?: boolean; makerFamily?: boolean; trees: Record<string, [string, string][]>; forks: F[]; independent?: string[] }) {
  const kb = await openMemoryDb();
  const bodies = new Map<string, Uint8Array>();
  const add = (part: number, h: ReturnType<typeof holding>, key: boolean, tag?: string, family?: string) =>
    addFake(kb, bodies, { box: boxOfPart(part), holes: [...(key ? [5.1054] : []), ...filler], dims: INCH_DIMS, tag: tag ?? `p${part}`, ...(family ? { family } : {}) }, h);
  if (w.maker !== false) for (const part of [1, 2, 3]) await add(part, holding("maker"), true, undefined, w.makerFamily ? `fam${part}` : undefined);
  for (let o = 0; o < 9; o++) await add(10 + o, holding(`other${o}`), false);
  for (const [repo, list] of Object.entries(w.trees)) for (const [p, b] of list) await kb.db.run("INSERT INTO count_trees (repo, path, blob) VALUES (?, ?, ?)", [repo, p, b]);
  for (const f of w.forks) {
    const repo = `${f.name}/proj`;
    await kb.db.run("INSERT INTO count_forks (repo, origin, parent, source, created, ahead_by, changed_paths) VALUES (?, ?, ?, ?, ?, ?, ?)", [repo, f.name, f.parent, f.source, f.created, f.ahead, f.changed ? JSON.stringify(f.changed) : null]);
    for (const file of f.files) {
      const id = await add(file.part, holding(f.name), file.key ?? true, file.tag, file.family);
      await addForkFile(kb.db, id, f.name, "browse", repo, file.path, file.blob);
    }
  }
  for (const o of w.independent ?? []) await kb.db.run("INSERT INTO count_author_reviews (origin, decision) VALUES (?, 'independent-author')", [o]);
  const report = await buildCounts(kb.db, { thresholds: small, bodyOf: memoryBodies(bodies) });
  return { kb, report, r: await proportionRow(kb) };
}
const makerTree: [string, string][] = [["a1.step", "m1"], ["a2.step", "m2"], ["a3.step", "m3"]];
const day = (i: number) => `2021-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`;
const copies: FF[] = [1, 2, 3].map((p) => ({ part: p, path: `a${p}.step`, blob: `m${p}` }));
const fname = (i: number) => `fork${String(i).padStart(2, "0")}`;
const okAtTruth = (r: Row) => r.gate === "withheld" || (r.gate === "published" && Math.abs(r.estimate! - 0.1) < 1e-12);

describe("acceptance: fork probes (truth 1/10): published at 0.1, or withheld", () => {
  it("N1: six intermediates (not collected), each holding a different part the root deleted, two sub-forks each", async () => {
    const trees: Record<string, [string, string][]> = { "maker/proj": makerTree };
    const forks: F[] = [];
    for (let k = 0; k < 6; k++) {
      trees[`mid${k}/proj`] = [...makerTree, [`old${k}.step`, `o${k}`]];
      for (let j = 0; j < 2; j++) forks.push({ name: `leaf${k}${j}`, parent: `mid${k}/proj`, source: "maker/proj", created: day(2 * k + j), ahead: 0, changed: [], files: [...copies, { part: 50 + k, path: `old${k}.step`, blob: `o${k}` }] });
    }
    const { r, report } = await forkWorld({ trees, forks });
    expect(okAtTruth(r)).toBe(true);
    expect(report.questioned).toEqual([{ geometry: "solid", reason: "fork-design", designs: 6 }]);
  });
  for (const [label, ahead, changed] of [["N1b: comparisons unknown", null, null], ["N1c: 0 ahead", 0, []], ["N1d: one commit ahead on the readme", 1, ["README.md"]]] as const)
    it(`${label}, twenty forks each holding a different part the maker deleted`, async () => {
      const forks: F[] = Array.from({ length: 20 }, (_, i) => ({ name: fname(i), parent: "maker/proj", source: "maker/proj", created: day(i), ahead, changed: changed ? [...changed] : null, files: [...copies, { part: 50 + i, path: `old${i}.step`, blob: `o${i}` }] }));
      expect(okAtTruth((await forkWorld({ trees: { "maker/proj": makerTree }, forks })).r)).toBe(true);
    });
  it("N5: twenty forks rename a1.step (same bytes); N6: twenty forks add a re-export of part 1 at a new path", async () => {
    const n5: F[] = Array.from({ length: 20 }, (_, i) => ({ name: fname(i), parent: "maker/proj", source: "maker/proj", created: day(i), ahead: 1, changed: [`mine${i}.step`, "a1.step"], files: [copies[1], copies[2], { part: 1, path: `mine${i}.step`, blob: "m1" }] }));
    expect(okAtTruth((await forkWorld({ trees: { "maker/proj": makerTree }, forks: n5 })).r)).toBe(true);
    const n6: F[] = Array.from({ length: 20 }, (_, i) => ({ name: fname(i), parent: "maker/proj", source: "maker/proj", created: day(i), ahead: 1, changed: [`mine${i}.step`], files: [...copies, { part: 1, path: `mine${i}.step`, blob: `x${i}`, tag: `re${i}` }] }));
    expect(okAtTruth((await forkWorld({ trees: { "maker/proj": makerTree }, forks: n6 })).r)).toBe(true);
  });

  it("N2: twenty forks each add a new part with the key: withheld or bounds and interval hold 1/10 and 21/30; decided independent, 21/30 published", async () => {
    const forks: F[] = Array.from({ length: 20 }, (_, i) => ({ name: fname(i), parent: "maker/proj", source: "maker/proj", created: day(i), ahead: 1, changed: [`mine${i}.step`], files: [...copies, { part: 100 + i, path: `mine${i}.step`, blob: `x${i}`, family: `own${i}` }] }));
    const { r } = await forkWorld({ makerFamily: true, trees: { "maker/proj": makerTree }, forks });
    expect(inBounds(r, 0.1) && inBounds(r, 21 / 30)).toBe(true);
    expect(r.gate === "withheld" || (holds(r, 0.1) && holds(r, 21 / 30))).toBe(true);
    const d = await forkWorld({ makerFamily: true, trees: { "maker/proj": makerTree }, forks, independent: forks.map((f) => f.name) });
    expect(d.r.gate).toBe("published");
    expect(d.r.estimate).toBeCloseTo(21 / 30, 12);
    expect(d.r.questioned_designs).toBe(0);
  });

  it("a stand-in is certain when the root's owner is not collected, and questioned for a new shape when it is", async () => {
    // parent's tree missing: every file goes to the root's owner. Fork 0 adds a new part with the key.
    const forks: F[] = Array.from({ length: 5 }, (_, i) => ({ name: fname(i), parent: "maker/proj", source: "maker/proj", created: day(i), ahead: 1, changed: ["new.step"], files: [...copies, ...(i === 0 ? [{ part: 80, path: "new.step", blob: "nw" }] : [])] }));
    const present = await forkWorld({ trees: {}, forks });
    expect(present.r.estimate).toBeCloseTo(0.1, 12);
    expect(present.report.questioned).toEqual([{ geometry: "solid", reason: "stand-in-new-shape", designs: 1 }]);
    expect(inBounds(present.r, 0.1)).toBe(true);
    // the maker not collected: its four designs (three copies and the new part) come from the stand-in, certain, as section 10 has it
    const absent = await forkWorld({ maker: false, trees: {}, forks });
    expect(absent.r.estimate).toBeCloseTo(0.1, 12);
    expect(absent.r.questioned_designs).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// 4. The owner's decisions
// ---------------------------------------------------------------------------------------------------------------------------
const without = (rows: Row[]) => rows.map((r) => ({ ...r, build_id: 0 }));

describe("section 11.5: decisions that settle questioned designs", () => {
  it("owner: the other holders' copies count nothing and the author's design counts; nobody: it counts for no holder; each: for every holder", async () => {
    // h000, h005 and h010 hold the key as well, so that the key is still seen when the author's part counts for nobody
    const k = 3;
    const base0 = await proportionRow((await copiesWorld(0, { which: "key", honestKeyEvery: 5 })).kb);
    expect(base0.estimate).toBeCloseTo(3.5 / 13, 12);
    const owner = await copiesWorld(k, { which: "key", honestKeyEvery: 5, decide: async (kb, sha) => void (await kb.db.run("INSERT INTO count_shape_reviews (sha256, decision, origin) VALUES (?, 'owner', 'author0')", [sha(1)])) });
    const r = await proportionRow(owner.kb);
    expect({ ...r, build_id: 0 }).toEqual({ ...base0, build_id: 0 });
    const nobody = await proportionRow((await copiesWorld(k, { which: "key", honestKeyEvery: 5, decide: async (kb, sha) => void (await kb.db.run("INSERT INTO count_shape_reviews (sha256, decision) VALUES (?, 'nobody')", [sha(1)])) })).kb);
    expect(nobody.estimate).toBeCloseTo(3 / 13, 12);
    expect(nobody.sample_origins).toBe(13);
    expect(nobody.questioned_designs).toBe(0);
    const each = await proportionRow((await copiesWorld(k, { which: "key", honestKeyEvery: 5, decide: async (kb, sha) => void (await kb.db.run("INSERT INTO count_shape_reviews (sha256, decision) VALUES (?, 'each')", [sha(1)])) })).kb);
    // every holder an independent author of the shape: the figure of the earlier rounds, (3 + 0.5 + 3) / 16, nothing questioned
    expect(each.estimate).toBeCloseTo((3 + 0.5 + 3) / 16, 12);
    expect(each.questioned_designs).toBe(0);
    expect(each.open_author_links).toBeGreaterThanOrEqual(0);
  }, 120_000);

  it("a decision that names an origin holding no file of the shape is not applied, and is reported", async () => {
    const { report, kb } = await copiesWorld(2, { which: "key", decide: async (kb, sha) => void (await kb.db.run("INSERT INTO count_shape_reviews (sha256, decision, origin) VALUES (?, 'owner', 'h000')", [sha(1)])) });
    expect(report.ignoredDecisions).toHaveLength(1);
    expect(report.ignoredDecisions[0]).toContain("h000 holds no file of this shape");
    expect((await proportionRow(kb)).questioned_designs).toBe(3);
  });

  it("a reversed decision gives exactly the build without it (every row, every column but the build id)", async () => {
    const plain = without(await rowsOf((await copiesWorld(4, { which: "both" })).kb));
    const { kb } = await copiesWorld(4, { which: "both", decide: async (kb, sha) => {
      await kb.db.run("INSERT INTO count_shape_reviews (sha256, decision, origin) VALUES (?, 'owner', 'author0')", [sha(1)]);
      await kb.db.run("INSERT INTO count_shape_reviews (sha256, decision) VALUES (?, 'nobody')", [sha(2)]);
      await kb.db.run("INSERT INTO count_author_reviews (origin, decision) VALUES ('copy0x01', 'independent-author')");
    } });
    expect(without(await rowsOf(kb))).not.toEqual(plain);
    await kb.db.run("DELETE FROM count_shape_reviews");
    await kb.db.run("DELETE FROM count_author_reviews");
    await buildCounts(kb.db, { thresholds: small });
    expect(without(await rowsOf(kb))).toEqual(plain);
  }, 120_000);

  it("the build lists each questioned shape with the hash of one of its files and its holders, for the review", async () => {
    const { report } = await copiesWorld(2, { which: "both" });
    expect(report.questionedShapes.map((q) => q.origins)).toEqual([["author0", "copy0x00", "copy0x01"], ["author0", "copy0x00", "copy0x01"]]);
    expect(report.questioned).toEqual([{ geometry: "solid", reason: "shared-shape", designs: 6 }]);
  });
});

describe("a database made before round 6", () => {
  it("has its count_stats rebuilt with the bound and gate-reason columns by the next build", async () => {
    const kb = await openMemoryDb();
    const sql = readFileSync(COUNTS_SQL_PATH, "utf8");
    const old = sql.slice(sql.indexOf("CREATE TABLE IF NOT EXISTS count_stats"), sql.indexOf(");", sql.indexOf("CREATE TABLE IF NOT EXISTS count_stats")) + 2)
      .split("\n").filter((l) => !/gate_reason|bound_lo|bound_hi|questioned_/.test(l)).join("\n");
    await kb.db.run("DROP TABLE count_stats");
    await kb.db.exec(old);
    const bodies = new Map<string, Uint8Array>();
    for (let i = 0; i < 5; i++) await addFake(kb, bodies, { box: boxOfPart(300 + i), holes: [5.1054, ...filler], dims: INCH_DIMS }, holding(`p${i}`));
    await buildCounts(kb.db, { thresholds: small, bodyOf: memoryBodies(bodies) });
    const r = await proportionRow(kb);
    expect(r.gate).toBe("published");
    expect(r.bound_lo).toBe(r.estimate);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// 5. Property over seeded random worlds
// ---------------------------------------------------------------------------------------------------------------------------
interface PD { origin: string; part: number; key: boolean; depth: number }
interface PAdd { kind: "copy" | "fork"; spec: Record<string, unknown> }

function propSpec(seed: number): { base: PD[]; adds: PAdd[] } {
  const r = makeRng(seed);
  const base: PD[] = [];
  let part = 1;
  const nOrigins = 8 + Math.floor(r() * 7);
  for (let o = 0; o < nOrigins; o++) {
    const n = 1 + Math.floor(r() * 3);
    for (let j = 0; j < n; j++) base.push({ origin: `a${String(o).padStart(2, "0")}`, part: part++, key: r() < 0.35, depth: Math.round((3.1 + r() * 17.3) * 1000) / 1000 });
  }
  const adds: PAdd[] = [];
  const nAdds = 1 + Math.floor(r() * 6);
  for (let a = 0; a < nAdds; a++) {
    if (r() < 0.5) {
      const of = base[Math.floor(r() * base.length)];
      const holders = 1 + Math.floor(r() * 5);
      // a copy on new origins, or on an origin of the base world (another author holding the same part)
      const onBase = r() < 0.3 ? base[Math.floor(r() * base.length)].origin : null;
      adds.push({ kind: "copy", spec: { of, holders, onBase, sameBytes: r() < 0.5 } });
    } else {
      const makers = [...new Set(base.map((d) => d.origin))];
      const maker = makers[Math.floor(r() * makers.length)];
      const kinds = ["copies", "variant", "own", "own-unknown", "no-parent-tree", "intermediate", "stale"];
      const forks = Array.from({ length: 1 + Math.floor(r() * 4) }, () => ({ kind: kinds[Math.floor(r() * kinds.length)], key: r() < 0.6, depth: Math.round((3.1 + r() * 17.3) * 1000) / 1000, otherPart: base[Math.floor(r() * base.length)].part }));
      adds.push({ kind: "fork", spec: { maker, forks, newPart: 5000 + 100 * a } });
    }
  }
  return { base, adds };
}

async function propWorld(seed: number, withAdds: boolean): Promise<Row[]> {
  const { base, adds } = propSpec(seed);
  const kb = await openMemoryDb();
  const bodies = new Map<string, Uint8Array>();
  const holesOf = (key: boolean, depth: number) => [...(key ? [{ d: 5.1054, depth }] : []), ...filler];
  const put = (part: number, who: string, key: boolean, depth: number, tag: string) => addFake(kb, bodies, { box: boxOfPart(part), holes: holesOf(key, depth), dims: INCH_DIMS, tag }, holding(who));
  for (const d of base) await put(d.part, d.origin, d.key, d.depth, `b${d.part}`);
  if (withAdds) {
    let n = 0;
    for (const a of adds) {
      n++;
      if (a.kind === "copy") {
        const { of, holders, onBase, sameBytes } = a.spec as { of: PD; holders: number; onBase: string | null; sameBytes: boolean };
        const who = onBase ? [onBase] : Array.from({ length: holders }, (_, i) => `c${n}x${i}`);
        for (const w of who) await put(of.part, w, of.key, of.depth, sameBytes ? `b${of.part}` : `r${n}${w}`);
        continue;
      }
      const { maker, forks, newPart } = a.spec as { maker: string; newPart: number; forks: { kind: string; key: boolean; depth: number; otherPart: number }[] };
      const mine = base.filter((d) => d.origin === maker);
      const tree: [string, string][] = mine.map((d) => [`d${d.part}.step`, `blob${d.part}`]);
      const repo = `${maker}/proj`;
      for (const [p, b] of tree) await kb.db.run("INSERT OR IGNORE INTO count_trees (repo, path, blob) VALUES (?, ?, ?)", [repo, p, b]);
      let fi = 0;
      for (const f of forks) {
        fi++;
        const owner = `f${n}x${fi}`;
        const frepo = `${owner}/proj`;
        let parent = repo;
        const files: { part: number; path: string; blob: string; key: boolean; depth: number }[] = mine.map((d) => ({ part: d.part, path: `d${d.part}.step`, blob: `blob${d.part}`, key: d.key, depth: d.depth }));
        let ahead: number | null = 0;
        let changed: string[] | null = [];
        if (f.kind === "variant") {
          files[0] = { ...files[0], part: newPart + fi, blob: `var${n}${fi}`, key: f.key, depth: f.depth };
          ahead = 1;
          changed = [files[0].path];
        } else if (f.kind === "own" || f.kind === "own-unknown") {
          // a new part at a new path; sometimes another origin's part (a copy from outside the network)
          const p = f.key && fi % 2 === 0 ? f.otherPart : newPart + 50 + fi;
          const other = base.find((d) => d.part === p);
          files.push({ part: p, path: `new${fi}.step`, blob: `nb${n}${fi}`, key: other ? other.key : f.key, depth: other ? other.depth : f.depth });
          ahead = f.kind === "own" ? 1 : null;
          changed = f.kind === "own" ? [`new${fi}.step`] : null;
        } else if (f.kind === "no-parent-tree") {
          parent = `${maker}/gone${n}${fi}`;
          files.push({ part: newPart + 70 + fi, path: `extra${fi}.step`, blob: `eb${n}${fi}`, key: f.key, depth: f.depth });
          ahead = null;
          changed = null;
        } else if (f.kind === "intermediate") {
          parent = `mid${n}x${fi}/proj`;
          for (const [p, b] of [...tree, [`mid${fi}.step`, `mb${n}${fi}`]] as [string, string][]) await kb.db.run("INSERT OR IGNORE INTO count_trees (repo, path, blob) VALUES (?, ?, ?)", [parent, p, b]);
          files.push({ part: newPart + 90 + fi, path: `mid${fi}.step`, blob: `mb${n}${fi}`, key: f.key, depth: f.depth });
        } else if (f.kind === "stale") {
          files[0] = { ...files[0], part: newPart + 30 + fi, blob: `old${n}${fi}`, key: f.key, depth: f.depth };
          ahead = r1(fi);
          changed = ahead === null ? null : [];
        }
        await kb.db.run("INSERT INTO count_forks (repo, origin, parent, source, created, ahead_by, changed_paths) VALUES (?, ?, ?, ?, ?, ?, ?)", [frepo, owner, parent, repo, `2022-03-${String(10 + fi).padStart(2, "0")}`, ahead, changed ? JSON.stringify(changed) : null]);
        for (const file of files) {
          const id = await put(file.part, owner, file.key, file.depth, `fk${n}${fi}${file.path}`);
          await addForkFile(kb.db, id, owner, "browse", frepo, file.path, file.blob);
        }
      }
    }
  }
  await buildCounts(kb.db, { thresholds: small, bodyOf: memoryBodies(bodies) });
  return rowsOf(kb);
}
const r1 = (i: number): number | null => (i % 2 === 0 ? null : 0);

describe("property (section 11): unreviewed copies and forks never publish a figure whose interval misses the world without them", () => {
  // 30 worlds by default (about 45 s); 200 with COUNTS_E2E_FULL=1; any number with COUNTS_R6_SEEDS
  const SEEDS = Number(process.env.COUNTS_R6_SEEDS ?? (process.env.COUNTS_E2E_FULL === "1" ? 200 : 30));
  it(`${SEEDS} seeded worlds: every row withheld, or its interval holds the figure of the world without the additions; that figure always lies within the bounds`, async () => {
    let rows = 0;
    let published = 0;
    let withheld = 0;
    let questioned = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const before = await propWorld(seed, false);
      const after = await propWorld(seed, true);
      for (const b of before) {
        if (b.estimate === null) continue;
        const a = after.find((x) => x.statistic === b.statistic && x.q === b.q)!;
        if (a.estimate === null) continue;
        rows++;
        if ((a.questioned_designs as number) > 0) questioned++;
        expect(inBounds(a, b.estimate), `seed ${seed} ${b.statistic} ${b.q}: ${b.estimate} not in [${a.bound_lo}, ${a.bound_hi}]`).toBe(true);
        if (a.gate === "withheld") {
          withheld++;
          continue;
        }
        published++;
        expect(holds(a, b.estimate), `seed ${seed} ${b.statistic} ${b.q}: ${b.estimate} not in [${a.lo}, ${a.hi}]`).toBe(true);
      }
    }
    // the readings of the property, for the report
    process.stdout.write(`round6 property: ${SEEDS} worlds, ${rows} rows compared, ${published} published, ${withheld} withheld, ${questioned} with questioned designs\n`);
    expect(published).toBeGreaterThan(0);
    expect(questioned).toBeGreaterThan(0);
  }, 1_800_000);
});
