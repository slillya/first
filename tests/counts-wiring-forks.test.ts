// Seen-before counts wiring, specification section 10 (forks, amended in rounds 5b and 5c): a file of a fork counts under whoever made
// it, and a file a fork derived from a maker's file is the maker's. The expected figures are the section's own: 1/10 with no forks,
// 1/11 with twenty unchanged forks and one that adds a design, 0.692-ish when the forks' files are counted under the fork owners,
// 1/10 again when the forks carry only a stale revision, with the comparison known or not, and 1/10 for the lead's cases L1 to L4.
// Collected by the real collector against synthetic responses, no network.
// Round 6 (section 11): a fork owner's own part, and a part of a parent that holds bytes the root does not, are questioned designs: they
// are in no figure until the owner decides that origin is an independent author. The cases that counted such a part (1/11, 2/11) now give
// the figure without it, with bounds that hold the old figure, and give the old figure again once the decision is recorded.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { KnowledgeStore } from "../knowledge/store";
import { buildCounts } from "../pipeline/counts/build";
import { addForkFile, applyForks, forkMetaOf, gitBlobId, syncForks } from "../pipeline/counts/forks";
import { addFake, boxOfPart, holding, INCH_DIMS, memoryBodies, openMemoryDb } from "../pipeline/counts/testkit";

const small = { minDesigns: 4, minOrigins: 2, minOriginsPerTail: 0.4 };
const KEY = "hole-size/5.1054";
const filler = [7.7777, 7.7777, 12.3456];
const PARENT = "maker/proj";

interface ForkSpec { name: string; created?: string; ahead: number | null; changed: string[] | null; files: { part: number; path: string; blob: string; key?: boolean }[] }

/** Round 6: the owner's decision that these origins are independent authors (count_author_reviews), recorded before the build. */
async function independent(kb: KnowledgeStore, origins: string[] | undefined): Promise<void> {
  for (const o of origins ?? []) await kb.db.run("INSERT INTO count_author_reviews (origin, decision, reviewer, at) VALUES (?, 'independent-author', 'test', '2026-01-01')", [o]);
}

async function world(forks: ForkSpec[], opts: { maker?: boolean; record?: boolean; independent?: string[] } = {}): Promise<KnowledgeStore> {
  const kb = await openMemoryDb();
  const bodies = new Map<string, Uint8Array>();
  const add = (part: number, h: ReturnType<typeof holding>, key: boolean) =>
    addFake(kb, bodies, { box: boxOfPart(part), holes: [...(key ? [5.1054] : []), ...filler], dims: INCH_DIMS, tag: `p${part}` }, h);
  if (opts.maker !== false) for (const part of [1, 2, 3]) await add(part, holding("maker"), true);
  for (let o = 0; o < 9; o++) await add(10 + o, holding(`other${o}`), false);
  // the parent's tree lists the maker's three files, collected or not
  for (const [i, part] of [1, 2, 3].entries()) await kb.db.run("INSERT INTO count_trees (repo, path, blob) VALUES (?, ?, ?)", [PARENT, `a${part}.step`, `m${i + 1}`]);
  for (const f of forks) {
    const origin = f.name;
    const repo = `${origin}/proj`;
    if (opts.record !== false) await kb.db.run("INSERT INTO count_forks (repo, origin, parent, source, created, ahead_by, changed_paths) VALUES (?, ?, ?, ?, ?, ?, ?)", [repo, origin, PARENT, PARENT, f.created ?? "2020-01-01", f.ahead, f.changed ? JSON.stringify(f.changed) : null]);
    for (const file of f.files) {
      const id = await add(file.part, holding(origin), file.key ?? true);
      await addForkFile(kb.db, id, origin, "browse", repo, file.path, file.blob);
    }
  }
  await independent(kb, opts.independent);
  await buildCounts(kb.db, { thresholds: small, bodyOf: memoryBodies(bodies) });
  return kb;
}

const figure = async (kb: KnowledgeStore) => {
  const [r] = await kb.db.all<{ estimate: number; origins: number; designs: number; sample_origins: number }>("SELECT estimate, origins, designs, sample_origins FROM count_stats WHERE key = ? AND statistic = 'proportion' AND geometry = 'solid' AND stratum = '*|*|*|inch|*'", [KEY]);
  return r;
};
/** Round 6: the gate, the interval and the outer bounds of the same row. */
const bounds = async (kb: KnowledgeStore) => {
  const [r] = await kb.db.all<{ gate: string; gate_reason: string | null; lo: number; hi: number; bound_lo: number; bound_hi: number }>("SELECT gate, gate_reason, lo, hi, bound_lo, bound_hi FROM count_stats WHERE key = ? AND statistic = 'proportion' AND geometry = 'solid' AND stratum = '*|*|*|inch|*'", [KEY]);
  return r;
};
/** Acceptance (round 6): withheld, or published with an interval and bounds that contain both figures. */
function holdsBoth(b: { gate: string; lo: number; hi: number; bound_lo: number; bound_hi: number }, a: number, c: number) {
  const [x, y] = [Math.min(a, c), Math.max(a, c)];
  expect(b.bound_lo).toBeLessThanOrEqual(x + 1e-12);
  expect(b.bound_hi).toBeGreaterThanOrEqual(y - 1e-12);
  if (b.gate !== "withheld") {
    expect(b.gate).toBe("published");
    expect(b.lo).toBeLessThanOrEqual(x);
    expect(b.hi).toBeGreaterThanOrEqual(y);
  }
}
const unchanged = (n: number, firstWithNew = false): ForkSpec[] =>
  Array.from({ length: n }, (_, i) => ({
    name: `fork${String(i).padStart(2, "0")}`, created: `2021-01-${String(i + 1).padStart(2, "0")}`, ahead: i === 0 && firstWithNew ? 1 : 0, changed: i === 0 && firstWithNew ? ["new.step"] : [],
    files: [1, 2, 3].map((p) => ({ part: p, path: `a${p}.step`, blob: `m${p}` })).concat(i === 0 && firstWithNew ? [{ part: 30, path: "new.step", blob: "n0" }] : []),
  })) as ForkSpec[];

describe("forks in the counts build", () => {
  it("with no forks the figure is 1 of 10 origins", async () => {
    const f = await figure(await world([]));
    expect(f.estimate).toBeCloseTo(0.1, 12);
    expect(f.origins).toBe(1);
  });

  it("twenty unchanged forks and one new design give 1/11 by the rule, and about 0.69 when the forks' files are counted under the fork owners", async () => {
    const forks = unchanged(20, true);
    // fork 0's new design has no key
    forks[0].files[3].key = false;
    // round 6: fork00's new design is questioned (a fork owner's part): 1/10 with bounds that hold 1/11; 1/11 once fork00 is decided
    // an independent author (was: 1/11 without a decision)
    const kb = await world(forks);
    const withRule = await figure(kb);
    expect(withRule.estimate).toBeCloseTo(1 / 10, 12);
    holdsBoth(await bounds(kb), 1 / 11, 1 / 10);
    const decided = await world(forks, { independent: ["fork00"] });
    expect((await figure(decided)).estimate).toBeCloseTo(1 / 11, 12);
    expect((await bounds(decided)).gate).toBe("published");
    // without the fork rows the copies are shapes twenty-one origins hold: questioned for every holder, so the about 0.69 of the fork
    // owners' count is now only the upper bound, and the row is withheld (was: published at about 0.69)
    const noRows = await world(forks, { record: false });
    const b = await bounds(noRows);
    expect(b.gate).toBe("withheld");
    expect(b.gate_reason).toBe("questioned-designs");
    expect(b.bound_hi).toBeGreaterThan(0.6);
    expect(b.bound_hi).toBeLessThan(0.75);
  });

  it("a maker that is not in the collection still counts once, from its files that forks hold", async () => {
    const f = await figure(await world(unchanged(20), { maker: false }));
    expect(f.estimate).toBeCloseTo(0.1, 12);
    expect(f.origins).toBe(1);
  });

  it("forks 0 ahead that carry a stale revision change nothing, whether the comparison is known or not (round 5c: path lineage)", async () => {
    const stale = (n: number, known: boolean): ForkSpec[] => Array.from({ length: n }, (_, i) => ({ name: `fork${String(i).padStart(2, "0")}`, created: `2021-01-${String(i + 1).padStart(2, "0")}`, ahead: known ? 0 : null, changed: known ? [] : null, files: [{ part: 40, path: "a1.step", blob: "old1" }] }));
    const base = await figure(await world([]));
    const known = await figure(await world(stale(20, true)));
    expect(known).toEqual(base);
    // Round 5b folded the unknown-comparison copies into one extra origin (2/11). With path lineage the old a1.step is a variant
    // of the maker's file at that path and counts nothing: the figure is the no-fork figure.
    const unknown = await figure(await world(stale(20, false)));
    expect(unknown).toEqual(base);
  });

  it("a fork with nothing of its own adds no origin", async () => {
    const kb = await world(unchanged(3));
    const [r] = await kb.db.all<{ n: number }>("SELECT COUNT(*) AS n FROM count_forks");
    expect(r.n).toBe(3);
    expect((await figure(kb)).sample_origins).toBeGreaterThanOrEqual(10);
    const rep = await applyForks(kb.db, await kb.db.all("SELECT file_id, origin, route, item_url, source_class, process, domain FROM count_holdings"), new Set((await kb.db.all<{ file_id: number }>("SELECT file_id FROM count_files")).map((x) => x.file_id)), (id) => `f${id}`);
    expect(new Set(rep.holdings.map((h) => h.origin)).has("fork00")).toBe(false);
    expect(rep.report.withoutTrees).toEqual([]);
  });
});

describe("what the collector records", () => {
  const dirs: string[] = [];
  afterAll(async () => {
    for (const d of dirs) await rm(d, { recursive: true, force: true });
  });
  it("reads meta.fork and the tree listings from a manifest, without fetching", async () => {
    const { Store } = await import("../pipeline/collect/store");
    const dir = await mkdtemp(path.join(process.env.TMPDIR || os.tmpdir(), "counts-forks-"));
    dirs.push(dir);
    const store = new Store(dir);
    const tree = { tree: [{ path: "a.step", type: "blob", sha: "b1" }, { path: "docs", type: "tree", sha: "t" }] };
    await store.save({ source: "open-hardware", url: "http://x.test/tree", body: Buffer.from(JSON.stringify(tree)), contentType: "application/json", license: "MIT", robots: "allowed", status: 200, kind: "raw", meta: { kind: "tree", owner: "Maker", repo: "Proj" } });
    await store.save({ source: "open-hardware", url: "https://github.com/fork/proj.git", body: Buffer.from("x"), contentType: "application/x-git-repository", license: "MIT", robots: "allowed", status: 200, kind: "raw", meta: { kind: "clone", owner: "Fork", repo: "proj", fork: { parent: "Maker/Proj", source: "Maker/Proj", created: "2020-02-02T00:00:00Z", aheadBy: 2, changedPaths: ["x.step"] } } });
    const kb = await openMemoryDb();
    const manifest = await store.readManifest();
    expect(await syncForks(kb.db, dir, manifest)).toBe(1);
    expect(await kb.db.all("SELECT repo, origin, parent, source, ahead_by, changed_paths FROM count_forks")).toEqual([{ repo: "fork/proj", origin: "fork", parent: "maker/proj", source: "maker/proj", ahead_by: 2, changed_paths: JSON.stringify(["x.step"]) }]);
    expect(await kb.db.all("SELECT repo, path, blob FROM count_trees")).toEqual([{ repo: "maker/proj", path: "a.step", blob: "b1" }]);
    expect(forkMetaOf({ fork: { parent: "a" } })).toBeNull();
    expect(gitBlobId(new TextEncoder().encode("hello\n"))).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });
});

// Round 5c: the lead's probe of missing inputs and re-saved or changed files (L1 to L5), through the tables. Requirement: whatever
// recorded input is missing and whatever the forks did to the maker's files, the origins a fork network adds beyond its makers do not
// grow with the number of forks. Base world as above: 1/10.
interface F { name: string; parent: string; source: string; created: string; ahead: number | null; changed: string[] | null; files: { part: number; path: string; blob: string; key?: boolean; tag?: string; family?: string }[] }
async function world5c(w: { maker?: boolean; makerFamily?: boolean; trees: Record<string, [string, string][]>; forks: F[]; independent?: string[] }) {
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
  await independent(kb, w.independent);
  const report = await buildCounts(kb.db, { thresholds: small, bodyOf: memoryBodies(bodies) });
  const [r] = await kb.db.all<{ estimate: number; origins: number; designs: number; sample_origins: number; sample_designs: number; gate: string }>("SELECT estimate, origins, designs, sample_origins, sample_designs, gate FROM count_stats WHERE key = ? AND statistic = 'proportion' AND geometry = 'solid' AND stratum = '*|*|*|inch|*'", [KEY]);
  return { f: r, forks: report.forks, b: await bounds(kb) };
}
const makerTree: [string, string][] = [["a1.step", "m1"], ["a2.step", "m2"], ["a3.step", "m3"]];
const day = (i: number) => `2021-01-${String(i + 1).padStart(2, "0")}`;
const copies = [1, 2, 3].map((p) => ({ part: p, path: `a${p}.step`, blob: `m${p}` }));
const name = (i: number) => `fork${String(i).padStart(2, "0")}`;
const twenty = (files: (i: number) => F["files"], o: Partial<F> = {}): F[] =>
  Array.from({ length: 20 }, (_, i) => ({ name: name(i), parent: PARENT, source: PARENT, created: day(i), ahead: 0, changed: [], files: files(i), ...o }));

describe("round 5c: the figure does not grow with the number of forks", () => {
  // base: one origin with the key (maker, 3 designs) of 10 in the sample
  const base = { estimate: 0.1, origins: 1, designs: 3, sample_origins: 10, sample_designs: 12, gate: "published" };

  it("L1: twenty forks, 0 ahead, the parent's tree not recorded: the root's owner stands in once (1/10)", async () => {
    const { f, forks } = await world5c({ trees: {}, forks: twenty(() => copies) });
    expect(f).toEqual(base);
    expect(forks.withoutTrees).toHaveLength(20);
    expect(forks.standIn).toBe(60);
    // the maker absent as well: its origin is created once from the stand-in copies
    const absent = await world5c({ maker: false, trees: {}, forks: twenty(() => copies) });
    expect(absent.f).toEqual(base);
  });

  it("L2: forks of forks, the root's tree not recorded: the root's owner stands in for the intermediate forks (1/10)", async () => {
    const trees: Record<string, [string, string][]> = {};
    const forks: F[] = [];
    for (let k = 0; k < 4; k++) {
      trees[`mid${k}/proj`] = makerTree;
      for (let j = 0; j < 2; j++) forks.push({ name: `leaf${k}${j}`, parent: `mid${k}/proj`, source: "root/proj", created: day(2 * k + j), ahead: 0, changed: [], files: copies });
    }
    const { f, forks: rep } = await world5c({ maker: false, trees, forks });
    expect(f).toEqual(base);
    expect(rep.withoutSourceTrees).toHaveLength(8);
    // with the root's tree recorded the root's owner is the maker by its own bytes, no stand-in
    const rec = await world5c({ maker: false, trees: { ...trees, "root/proj": makerTree }, forks });
    expect(rec.f).toEqual(base);
    expect(rec.forks.standIn).toBe(0);
  });

  it("L3: twenty forks that each saved a1.step again (same part, other bytes): variants count nothing (1/10)", async () => {
    const { f, forks } = await world5c({ trees: { [PARENT]: makerTree }, forks: twenty((i) => [{ part: 1, path: "a1.step", blob: `resave${i}`, tag: `resave${i}` }, ...copies.slice(1)], { ahead: 1, changed: ["a1.step"] }) });
    expect(f).toEqual(base);
    expect(forks.stale).toBe(20);
    expect(forks.makerCurrentMissing).toEqual([]);
  });

  it("L4: twenty forks that each changed a1.step into a shape of their own: variants of the maker's part count nothing (1/10)", async () => {
    const { f } = await world5c({ trees: { [PARENT]: makerTree }, forks: twenty((i) => [{ part: 100 + i, path: "a1.step", blob: `variant${i}` }, ...copies.slice(1)], { ahead: 1, changed: ["a1.step"] }) });
    expect(f).toEqual(base);
  });

  it("L5: the maker's current file is missing only when nobody collected it; meanwhile nothing counts for that path", async () => {
    const stale = (i: number) => [{ part: 40, path: "a1.step", blob: "old1" }, ...(i >= 0 ? copies.slice(1) : [])];
    const present = await world5c({ trees: { [PARENT]: makerTree }, forks: twenty(stale) });
    expect(present.f).toEqual(base);
    expect(present.forks.makerCurrentMissing).toEqual([]);
    // the maker absent: its designs a2, a3 come from the forks' copies; a1 waits for the fetch of m1
    const absent = await world5c({ maker: false, trees: { [PARENT]: makerTree }, forks: twenty(stale) });
    expect(absent.f).toEqual({ ...base, designs: 2, sample_designs: 11 });
    expect(absent.forks.makerCurrentMissing).toEqual([{ origin: "maker", blob: "m1" }]);
  });

  it("a new path: a renamed re-save of the maker's part folds into it; a fork owner's genuinely new part is that owner's design", async () => {
    // every fork also saves a1 under a new name (other bytes, the maker's shape): folded into the maker, 1/10
    const renamed = await world5c({ trees: { [PARENT]: makerTree }, forks: twenty((i) => [...copies, { part: 1, path: `copy-of-a1-${i}.step`, blob: `rn${i}`, tag: `rn${i}` }], { ahead: 1, changed: null }) });
    expect(renamed.f).toEqual(base);
    expect(renamed.forks.folded).toBe(20);
    // fork03 adds a bracket of its own with the key (comparison known): maker 1, fork03 1, nine others 0 of 11 -> 2/11
    const own = twenty(() => copies);
    own[3] = { ...own[3], ahead: 1, changed: ["bracket.step"], files: [...copies, { part: 50, path: "bracket.step", blob: "br" }] };
    // round 6: the bracket is questioned until fork03 is decided an independent author (was: 2/11 and 2 origins without a decision)
    const g = await world5c({ trees: { [PARENT]: makerTree }, forks: own });
    expect(g.f.estimate).toBeCloseTo(1 / 10, 12);
    expect(g.f.origins).toBe(1);
    holdsBoth(g.b, 2 / 11, 1 / 10);
    const gd = await world5c({ trees: { [PARENT]: makerTree }, forks: own, independent: ["fork03"] });
    expect(gd.f.estimate).toBeCloseTo(2 / 11, 12);
    expect(gd.f.origins).toBe(2);
    // the bracket passed on to every later fork (copied from fork03's repository, new path for the root): still at most one origin
    const passed = twenty((i) => [...copies, ...(i >= 3 ? [{ part: 50, path: "bracket.step", blob: "br" }] : [])], { ahead: null, changed: null });
    const p = await world5c({ trees: { [PARENT]: makerTree }, forks: passed });
    expect(p.f.estimate).toBeCloseTo(1 / 10, 12);
    expect(p.f.origins).toBe(1);
    holdsBoth(p.b, 2 / 11, 1 / 10);
    const pd = await world5c({ trees: { [PARENT]: makerTree }, forks: passed, independent: ["fork03"] });
    expect(pd.f.estimate).toBeCloseTo(2 / 11, 12);
    expect(pd.f.origins).toBe(2);
  });
});

// Round 5d: the lead's second probe (M1 to M7). Bytes only an intermediate fork holds are no proof it made them, and a renamed
// size variant (same family hash, other shape class) is a variant of the maker's part.
describe("round 5d: intermediate forks and size variants", () => {
  const base = { estimate: 0.1, origins: 1, designs: 3, sample_origins: 10, sample_designs: 12, gate: "published" };
  const old = { part: 50, path: "old.step", blob: "o1" };
  const mids = (collected: boolean, n = 6) => {
    const trees: Record<string, [string, string][]> = { [PARENT]: makerTree };
    const forks: F[] = [];
    for (let k = 0; k < n; k++) {
      trees[`mid${k}/proj`] = [...makerTree, ["old.step", "o1"]];
      if (collected) forks.push({ name: `mid${k}`, parent: PARENT, source: PARENT, created: day(k), ahead: 0, changed: [], files: [...copies, old] });
      for (let j = 0; j < 2; j++) forks.push({ name: `leaf${k}${j}`, parent: `mid${k}/proj`, source: PARENT, created: day(10 + 2 * k + j), ahead: 0, changed: [], files: [...copies, old] });
    }
    return { trees, forks };
  };

  it("M1: six stale intermediates (not collected) hold a part the root deleted; their sub-forks copy it: it predates them (1/10)", async () => {
    const { f, forks } = await world5c(mids(false));
    expect(f).toEqual(base);
    expect(forks.stale).toBe(12);
    // one such intermediate alone is taken as the part's maker (step c3): a questioned design since round 6 (was: 2/11 and 2 origins
    // without a decision); 2/11 once mid0 is decided an independent author
    const one = await world5c(mids(false, 1));
    expect(one.f.estimate).toBeCloseTo(1 / 10, 12);
    expect(one.f.origins).toBe(1);
    holdsBoth(one.b, 2 / 11, 1 / 10);
    const oneD = await world5c({ ...mids(false, 1), independent: ["mid0"] });
    expect(oneD.f.estimate).toBeCloseTo(2 / 11, 12);
    expect(oneD.f.origins).toBe(2);
  });

  it("M5: the intermediates collected (0 ahead): their sub-forks' copies follow the intermediates' own lineage, nothing (1/10)", async () => {
    const { f, forks } = await world5c(mids(true));
    expect(f).toEqual(base);
    expect(forks.stale).toBe(18);
  });

  it("M2: twenty forks add a size variant of the maker's part 1 under a new name (same family, other class): nothing (1/10)", async () => {
    const forks = Array.from({ length: 20 }, (_, i) => ({ name: name(i), parent: PARENT, source: PARENT, created: day(i), ahead: 1, changed: [`a1_long${i}.step`], files: [...copies, { part: 100 + i, path: `a1_long${i}.step`, blob: `v${i}`, family: "fam1" }] }));
    const { f, forks: rep } = await world5c({ makerFamily: true, trees: { [PARENT]: makerTree }, forks });
    expect(f).toEqual(base);
    expect(rep.stale).toBe(20);
    // without a maker of that family the variants are one fork's design, the first: questioned since round 6 (was: 2/11 and 2 origins
    // without a decision); 2/11 once fork00 is decided an independent author
    const own = await world5c({ trees: { [PARENT]: makerTree }, forks });
    expect(own.f.estimate).toBeCloseTo(1 / 10, 12);
    expect(own.f.origins).toBe(1);
    holdsBoth(own.b, 2 / 11, 1 / 10);
    const ownD = await world5c({ trees: { [PARENT]: makerTree }, forks, independent: ["fork00"] });
    expect(ownD.f.estimate).toBeCloseTo(2 / 11, 12);
    expect(ownD.f.origins).toBe(2);
  });

  it("M4: a hard fork (not collected) with three parts of its own, ten sub-forks copy everything: one origin (1/11)", async () => {
    const hard: [string, string][] = [...makerTree, ["h1.step", "h1"], ["h2.step", "h2"], ["h3.step", "h3"]];
    const forks = Array.from({ length: 10 }, (_, i) => ({ name: `leaf${i}`, parent: "hard/proj", source: PARENT, created: day(i), ahead: 0, changed: [], files: [...copies, ...[1, 2, 3].map((p) => ({ part: 60 + p, path: `h${p}.step`, blob: `h${p}`, key: false }))] }));
    // round 6: the hard fork's parts are a parent's parts (step c3), questioned (was: 1/11 on 11 origins without a decision)
    const { f, b } = await world5c({ trees: { [PARENT]: makerTree, "hard/proj": hard }, forks });
    expect(f.estimate).toBeCloseTo(1 / 10, 12);
    expect(f.sample_origins).toBe(10);
    holdsBoth(b, 1 / 11, 1 / 10);
    // acceptance: after the owner marks the hard fork an independent author, published, 1/11
    const d = await world5c({ trees: { [PARENT]: makerTree, "hard/proj": hard }, forks, independent: ["hard"] });
    expect(d.f.estimate).toBeCloseTo(1 / 11, 12);
    expect(d.f.sample_origins).toBe(11);
    expect(d.f.gate).toBe("published");
  });

  it("M6 and M7: a fork's own part is questioned (1/10, bounds to 2/11); decided independent, it counts (2/11)", async () => {
    // round 6 (was: 2/11 for both without a decision)
    const m6w = { trees: { [PARENT]: makerTree }, forks: [{ name: "fork00", parent: PARENT, source: PARENT, created: day(0), ahead: 1, changed: ["mine.step"], files: [...copies, { part: 70, path: "mine.step", blob: "x1" }] }] };
    const m6 = await world5c(m6w);
    expect(m6.f.estimate).toBeCloseTo(1 / 10, 12);
    holdsBoth(m6.b, 2 / 11, 1 / 10);
    expect((await world5c({ ...m6w, independent: ["fork00"] })).f.estimate).toBeCloseTo(2 / 11, 12);
    const m7w = { trees: { [PARENT]: makerTree }, forks: twenty(() => [...copies, old], { ahead: null, changed: null }) };
    const m7 = await world5c(m7w);
    expect(m7.f.estimate).toBeCloseTo(1 / 10, 12);
    holdsBoth(m7.b, 2 / 11, 1 / 10);
    expect((await world5c({ ...m7w, independent: ["fork00"] })).f.estimate).toBeCloseTo(2 / 11, 12);
  });
});
