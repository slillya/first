// Seen-before counts wiring, specification section 10 (forks, with the round 5b amendment): a file of a fork counts under whoever made
// it. The expected figures are the section's own: 1/10 with no forks, 1/11 with twenty unchanged forks and one that adds a design,
// 0.692-ish when the forks' files are counted under the fork owners, 1/10 again when the forks carry only a stale revision, 2/11 when
// their comparisons are unknown and the copies are folded. Collected by the real collector against synthetic responses, no network.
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

async function world(forks: ForkSpec[], opts: { maker?: boolean; record?: boolean } = {}): Promise<KnowledgeStore> {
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
  await buildCounts(kb.db, { thresholds: small, bodyOf: memoryBodies(bodies) });
  return kb;
}

const figure = async (kb: KnowledgeStore) => {
  const [r] = await kb.db.all<{ estimate: number; origins: number; designs: number; sample_origins: number }>("SELECT estimate, origins, designs, sample_origins FROM count_stats WHERE key = ? AND statistic = 'proportion' AND geometry = 'solid' AND stratum = '*|*|*|inch|*'", [KEY]);
  return r;
};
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
    const withRule = await figure(await world(forks));
    expect(withRule.estimate).toBeCloseTo(1 / 11, 12);
    const without = await figure(await world(forks, { record: false }));
    expect(without.estimate).toBeGreaterThan(0.6);
    expect(without.estimate).toBeLessThan(0.75);
  });

  it("a maker that is not in the collection still counts once, from its files that forks hold", async () => {
    const f = await figure(await world(unchanged(20), { maker: false }));
    expect(f.estimate).toBeCloseTo(0.1, 12);
    expect(f.origins).toBe(1);
  });

  it("forks 0 ahead that carry a stale revision change nothing when the comparison is known, and add one origin when it is not", async () => {
    const stale = (n: number, known: boolean): ForkSpec[] => Array.from({ length: n }, (_, i) => ({ name: `fork${String(i).padStart(2, "0")}`, created: `2021-01-${String(i + 1).padStart(2, "0")}`, ahead: known ? 0 : null, changed: known ? [] : null, files: [{ part: 40, path: "a1.step", blob: "old1" }] }));
    const base = await figure(await world([]));
    const known = await figure(await world(stale(20, true)));
    expect(known).toEqual(base);
    const folded = await figure(await world(stale(20, false)));
    expect(folded.estimate).toBeCloseTo(2 / 11, 12);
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
    await store.save({ source: "open-hardware", url: "http://x.test/tree", body: Buffer.from(JSON.stringify(tree)), contentType: "application/json", license: "MIT", robots: "allowed", status: 200, kind: "tree", meta: { kind: "tree", owner: "Maker", repo: "Proj" } });
    await store.save({ source: "open-hardware", url: "https://github.com/fork/proj.git", body: Buffer.from("x"), contentType: "application/x-git-repository", license: "MIT", robots: "allowed", status: 200, kind: "clone", meta: { kind: "clone", owner: "Fork", repo: "proj", fork: { parent: "Maker/Proj", source: "Maker/Proj", created: "2020-02-02T00:00:00Z", aheadBy: 2, changedPaths: ["x.step"] } } });
    const kb = await openMemoryDb();
    const manifest = await store.readManifest();
    expect(await syncForks(kb.db, dir, manifest)).toBe(1);
    expect(await kb.db.all("SELECT repo, origin, parent, source, ahead_by, changed_paths FROM count_forks")).toEqual([{ repo: "fork/proj", origin: "fork", parent: "maker/proj", source: "maker/proj", ahead_by: 2, changed_paths: JSON.stringify(["x.step"]) }]);
    expect(await kb.db.all("SELECT repo, path, blob FROM count_trees")).toEqual([{ repo: "maker/proj", path: "a.step", blob: "b1" }]);
    expect(forkMetaOf({ fork: { parent: "a" } })).toBeNull();
    expect(gitBlobId(new TextEncoder().encode("hello\n"))).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });
});
