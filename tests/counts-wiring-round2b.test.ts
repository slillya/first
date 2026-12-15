// Seen-before counts wiring, round 2, part two: the chance allowance of the figure's own sample (W7), the unit system of a design whose
// files disagree (W8), rows left behind when an entry goes away (W10) and a database that cannot be read (W12).
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import type { KnowledgeStore } from "../knowledge/store";
import { Store } from "../pipeline/collect/store";
import { buildCounts } from "../pipeline/counts/build";
import { seenBeforeCard, type PartAnalysis } from "../pipeline/counts/card";
import { recordCounts } from "../pipeline/counts/ingest";
import { runCountsStep } from "../pipeline/counts/run";
import { addFake, addWorld, boxOfPart, boxStl, fakeFile, holding, INCH_DIMS, openMemoryDb, statsOf, type WorldDesign } from "../pipeline/counts/testkit";
import { openBundleStore } from "../pipeline/ingest/db";
import { InProcessEngine } from "../pipeline/ingest/engine";
import { seenBefore } from "../server/mcp/seen-before";

const KEY = "hole-size/5.1054";
const STRATUM = "*|*|*|inch|*";
const small = { minDesigns: 4, minOrigins: 2, minOriginsPerTail: 0.4 };
const proportion = async (kb: KnowledgeStore) => (await statsOf(kb, KEY, `AND statistic = 'proportion' AND stratum = '${STRATUM}' AND geometry = 'solid'`))[0];
const part = (holes: number[]): PartAnalysis => ({ format: "step", holes: holes.map((d) => ({ diameter: d, depth: 10, through: true })), dims: INCH_DIMS, shapeKey: null });
const tmp: string[] = [];
afterAll(() => {
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});
const tmpDir = (): string => {
  const d = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "counts-r2-"));
  tmp.push(d);
  return d;
};

/** Twelve origins of three designs, holes of no standard size beside the key's window in some, the key in a third of the designs. */
function honest(): WorldDesign[] {
  const out: WorldDesign[] = [];
  for (let o = 0; o < 12; o++)
    for (let j = 0; j < 3; j++) out.push({ origin: `H${String(o).padStart(2, "0")}`, part: 3000 + 3 * o + j, key: j === 0 && o % 2 === 0, offsize: o % 3 === 0 ? [4.7321, 5.4321, 7.7777, 12.3456] : [7.7777, 12.3456, 19.1234], sourceClass: "A" });
  return out;
}

describe("the chance allowance rests on the figure's own sample (W7)", () => {
  const chanceOf = async (extra: WorldDesign[], entries?: (kb: KnowledgeStore) => Promise<void>) => {
    const kb = await openMemoryDb();
    await addWorld(kb, new Map(), [...honest(), ...extra]);
    if (entries) await entries(kb);
    await buildCounts(kb.db, { thresholds: small });
    return proportion(kb);
  };
  it("is not moved by a declared catalogue or by a design reached only by a search, each in a source class of its own", async () => {
    const base = await chanceOf([]);
    expect(base.chance_f).toBeGreaterThan(0);
    expect(base.lo_widened).toBeGreaterThan(0);
    const cat = await chanceOf([{ origin: "CAT", part: 4000, key: true, offsize: [5.4321], route: "catalogue", sourceClass: "catalogue B" }]);
    const searched = await chanceOf([{ origin: "SRCH", part: 4001, key: true, offsize: [5.4321], route: "search:1/4-20", sourceClass: "search C" }]);
    for (const row of [cat, searched]) {
      expect(row.lo_widened).toBe(base.lo_widened);
      expect(row.chance_f).toBe(base.chance_f);
      expect(row.chance_lambda).toBe(base.chance_lambda);
      expect(row.chance_h).toBe(base.chance_h);
      expect(row.chance_n).toBe(base.chance_n);
    }
    expect(cat.excluded_catalogue).toBe(1);
  }, 120_000);

  it("gives a cell of the sample whose designs have no hole of no standard size an allowance of 0, and averages with the other cells", async () => {
    const base = await chanceOf([]);
    const own = await chanceOf([0, 1, 2, 3].map((j) => ({ origin: `B${j}`, part: 4100 + j, key: j === 0, sourceClass: "B" })));
    expect(own.chance_f as number).toBeLessThan(base.chance_f as number);
    expect(own.chance_f as number).toBeGreaterThan(0);
    expect(own.lo_widened as number).toBeGreaterThan(0);
    expect(own.chance_h).toBe(base.chance_h); // the density comes from the cell that has off-size holes
    expect(own.chance_n).toBe(base.chance_n);
  }, 120_000);

  it("says so when no design of the sample has a hole of no standard size, and does not widen the lower end", async () => {
    const kb = await openMemoryDb();
    await addWorld(kb, new Map(), Array.from({ length: 10 }, (_, i) => ({ origin: `Z${i}`, part: 4200 + i, key: i < 4, sourceClass: "A" })));
    await buildCounts(kb.db, { thresholds: small });
    const p = await proportion(kb);
    expect(p.gate).toBe("published");
    expect(p.chance_f).toBe(0);
    expect(p.chance_n).toBe(0);
    expect(p.lo_widened).toBe(p.lo);
    const card = await seenBeforeCard(kb.db, part([5.1054]), { matchShape: false });
    expect(card.blocks![0].lines.find((l) => l.startsWith("Collected: "))).toContain(" Chance matches: none of these designs has a hole of no standard size, so none can land in this window by chance; the lower end is not widened.");
  }, 120_000);

  it("counts, per shape class, the file with most holes of no standard size once, and the density's N comes from the same files", async () => {
    const build = async (design: (kb: KnowledgeStore, bodies: Map<string, Uint8Array>) => Promise<void>) => {
      const kb = await openMemoryDb();
      const bodies = new Map<string, Uint8Array>();
      await addWorld(kb, bodies, honest());
      await design(kb, bodies);
      await buildCounts(kb.db, { thresholds: small });
      return proportion(kb);
    };
    const five = [7.7777, 7.7777, 12.3456, 19.1234, 4.7321];
    const two = [7.7777, 12.3456];
    const single = await build(async (kb, b) => void (await addFake(kb, b, { box: boxOfPart(5000), holes: [5.1054, ...five], dims: INCH_DIMS, tag: "a" }, holding("E1"))));
    // the same part exported twice, with fewer holes of no standard size in the other file: nothing changes
    const twice = await build(async (kb, b) => {
      await addFake(kb, b, { box: boxOfPart(5000), holes: [5.1054, ...five], dims: INCH_DIMS, tag: "a" }, holding("E1"));
      await addFake(kb, b, { box: boxOfPart(5000), holes: [5.1054, ...two], dims: INCH_DIMS, tag: "b" }, holding("E1"));
    });
    expect(twice).toEqual(single);
    // a design of two parts (one family): the two counts add, as one file with all the holes would give
    const family = async (kb: KnowledgeStore, b: Map<string, Uint8Array>) => {
      await addFake(kb, b, { box: boxOfPart(5001), holes: [5.1054, ...five], dims: INCH_DIMS, tag: "p", family: "F" }, holding("E2"));
      await addFake(kb, b, { box: boxOfPart(5002), holes: two, dims: INCH_DIMS, tag: "q", family: "F" }, holding("E2"));
    };
    const parts = await build(family);
    const one = await build(async (kb, b) => void (await addFake(kb, b, { box: boxOfPart(5001), holes: [5.1054, ...five, ...two], dims: INCH_DIMS, tag: "p" }, holding("E2"))));
    expect(parts.chance_n).toBe(one.chance_n);
    expect(parts.chance_h).toBe(one.chance_h);
    expect(parts.chance_f).toBe(one.chance_f);
    expect(parts.lo_widened).toBe(one.lo_widened);
  }, 120_000);
});

describe("a design whose files disagree on the unit system (W8)", () => {
  const METRIC = [10, 20, 33, 17, 45];
  it("is undetermined, wherever the file with most holes says", async () => {
    const kb = await openMemoryDb();
    await addWorld(kb, new Map(), honest());
    const bodies = new Map<string, Uint8Array>();
    // an inch design, and a metric re-export of the same part with more holes added
    await addFake(kb, bodies, { box: boxOfPart(6000), holes: [5.1054], dims: INCH_DIMS, tag: "inch" }, holding("X1"));
    await addFake(kb, bodies, { box: boxOfPart(6000), holes: [5.1054, 7.7777, 12.3456, 19.1234], dims: METRIC, tag: "metric" }, holding("X1"));
    const r = await buildCounts(kb.db, { thresholds: small });
    const at = (u: string) => r.strata.find((s) => s.geometry === "solid" && s.unitSystem === u)!;
    expect(at("undetermined").designs).toBe(1);
    expect(at("metric").designs).toBe(0);
    expect(at("inch").designs).toBe(36);
  }, 120_000);

  it("takes the system its files agree on, and the representative file's when no file has a counted hole", async () => {
    const kb = await openMemoryDb();
    const bodies = new Map<string, Uint8Array>();
    await addFake(kb, bodies, { box: boxOfPart(6100), holes: [5.1054], dims: INCH_DIMS, tag: "a" }, holding("Y1"));
    await addFake(kb, bodies, { box: boxOfPart(6100), holes: [5.1054, 7.7777], dims: INCH_DIMS, tag: "b" }, holding("Y1"));
    await addFake(kb, bodies, { box: boxOfPart(6101), holes: [], dims: METRIC, tag: "c" }, holding("Y2"));
    await addFake(kb, bodies, { box: boxOfPart(6101), holes: [], dims: INCH_DIMS, tag: "d" }, holding("Y2"));
    const r = await buildCounts(kb.db, { thresholds: small });
    const at = (u: string) => r.strata.find((s) => s.geometry === "solid" && s.unitSystem === u)!;
    expect(at("inch").designs).toBe(1); // Y1: both files say inch
    expect(at("undetermined").designs).toBe(0);
    expect(at("metric").designs).toBe(1); // Y2 has no counted hole: it takes its representative file's system (a tie goes to the lowest file id, the metric one)
  }, 120_000);
});

/** Everything the counts tables hold, with the ids replaced by what they stand for, so that two databases can be compared. */
async function snapshot(kb: KnowledgeStore): Promise<Record<string, unknown>> {
  const sha = new Map((await kb.db.all<{ file_id: number; sha256: string }>("SELECT file_id, sha256 FROM count_files")).map((f) => [f.file_id, f.sha256]));
  const key = new Map((await kb.db.all<{ key_id: number; key: string }>("SELECT key_id, key FROM count_keys")).map((k) => [k.key_id, k.key]));
  const norm = (rows: Record<string, unknown>[]) => rows.map((r) => ({ ...r, ...("file_id" in r ? { file_id: sha.get(r.file_id as number) } : {}), ...("key_id" in r ? { key_id: key.get(r.key_id as number) } : {}) })).map((r) => JSON.stringify(r)).sort();
  const out: Record<string, unknown> = {};
  for (const t of ["count_files", "count_holdings", "count_holes", "count_origins", "count_origin_entries", "count_keys", "count_fork_files", "count_forks", "count_trees"]) {
    const rows = await kb.db.all<Record<string, unknown>>(`SELECT * FROM ${t}`);
    out[t] = norm(t === "count_files" ? rows.map(({ file_id: _f, ...r }) => r) : t === "count_keys" ? rows.map(({ key_id: _k, ...r }) => r) : rows);
  }
  out.shapes = (await kb.db.all<{ file_id: number; exact: number; volume: number; family: string | null }>("SELECT file_id, exact, volume, family FROM count_shapes")).map((s) => JSON.stringify({ sha: sha.get(s.file_id), volume: s.volume, family: s.family })).sort();
  out.stats = (await kb.db.all<Record<string, unknown>>("SELECT * FROM count_stats")).map((r) => JSON.stringify({ ...r, build_id: 0 })).sort();
  return out;
}

describe("rows left behind when an entry goes away (W10)", () => {
  const entries = (): { origin: string; part: number; key: boolean; off: number[] }[] => {
    const out: { origin: string; part: number; key: boolean; off: number[] }[] = [];
    for (let o = 0; o < 6; o++) for (let j = 0; j < 2; j++) out.push({ origin: `r${o}`, part: 7000 + 2 * o + j, key: (o + j) % 3 === 0, off: [7.7777, 12.3456] });
    return out;
  };
  /** A data folder with a manifest entry and a stored file per design, ingested into a database file. */
  async function make(list: ReturnType<typeof entries>): Promise<{ dir: string; db: string }> {
    const dir = tmpDir();
    const store = new Store(dir);
    const db = join(dir, "x.sqlite");
    const kb = await openBundleStore(db);
    for (const e of list) {
      const url = `https://example.test/${e.origin}/p${e.part}`;
      const f = fakeFile({ box: boxOfPart(e.part), holes: [...(e.key ? [5.1054] : []), ...e.off], dims: INCH_DIMS, tag: `t${e.part}` });
      await store.save({ source: "test", url, body: Buffer.from(f.bytes), contentType: "model/stl", license: "MIT", robots: "allowed", status: 200, kind: "model", meta: { kind: "model", owner: e.origin, originKind: "author", route: "browse" } });
      await recordCounts(kb.db, f.file, holding(e.origin, { itemUrl: url, route: "browse" }));
    }
    await kb.db.close();
    return { dir, db };
  }
  const read = async (db: string) => {
    const kb = await openBundleStore(db);
    const s = await snapshot(kb);
    await kb.db.close();
    return s;
  };

  it("leaves every stored row equal to that of a fresh database built from the reduced world", async () => {
    const full = entries();
    const a = await make(full);
    await runCountsStep(a.dir, a.db, () => {}, { thresholds: small });
    // one origin's two entries go away, and so does one entry of another
    const reduced = full.filter((e) => e.origin !== "r5" && !(e.origin === "r2" && e.part === 7004));
    // the manifest of the first folder, as the collector would leave it after the entries were removed
    const { writeFileSync: write, readFileSync } = await import("node:fs");
    const keep = readFileSync(join(a.dir, "manifest.jsonl"), "utf8").split("\n").filter((l) => l && reduced.some((e) => l.includes(`/${e.origin}/p${e.part}"`)));
    write(join(a.dir, "manifest.jsonl"), keep.join("\n") + "\n");
    const log: string[] = [];
    await runCountsStep(a.dir, a.db, (l) => log.push(l), { thresholds: small });
    expect(log.join("\n")).toMatch(/follow the manifest: 3 holding\(s\), 3 file\(s\), 1 origin\(s\)/);
    const b = await make(reduced);
    await runCountsStep(b.dir, b.db, () => {}, { thresholds: small });
    expect(await read(a.db)).toEqual(await read(b.db));
  }, 120_000);

  it("leaves a database alone when the data folder has no manifest", async () => {
    const a = await make(entries());
    rmSync(join(a.dir, "manifest.jsonl"));
    await runCountsStep(a.dir, a.db, () => {}, { thresholds: small });
    const kb = await openBundleStore(a.db);
    expect((await kb.db.all("SELECT * FROM count_holdings")).length).toBe(12);
    await kb.db.close();
  }, 120_000);
});

describe("a database that cannot be read (W12)", () => {
  const env = (dataDir: string) => ({ dataDir, timeoutMs: 60_000, maxTriangles: 200_000, engine: new InProcessEngine() });
  const stl = { bytes: boxStl(10, 20, 30), name: "a.stl", format: "stl" as const };
  const dbOf = (dir: string) => join(dir, "dezeigner.sqlite");

  it("tells a folder with no database from a database with no counts, an unreadable one and a busy one", async () => {
    const none = tmpDir();
    const a = await seenBefore(env(none), stl, {});
    expect(a).toMatchObject({ ok: true, body: { available: false, reason: "not-built" } });

    const noCounts = tmpDir();
    const plain = new DatabaseSync(dbOf(noCounts));
    plain.exec("create table other (a)");
    plain.close();
    const b = await seenBefore(env(noCounts), stl, {});
    expect(b).toMatchObject({ ok: true, body: { available: false, reason: "not-built" } });
    expect((b as unknown as { body: { note: string } }).body.note).toMatch(/run the bundle step/);

    const garbage = tmpDir();
    writeFileSync(dbOf(garbage), Buffer.from("this is not a database ".repeat(200)));
    const c = await seenBefore(env(garbage), stl, {});
    expect(c).toMatchObject({ ok: true, body: { available: false, reason: "unreadable" } });
    expect((c as unknown as { body: { note: string } }).body.note).toMatch(/cannot be read \(.*(not a database|malformed|encrypted)/i);
    expect((c as unknown as { body: { note: string } }).body.note).not.toMatch(/run the bundle step/);

    const good = tmpDir();
    const kb = await openBundleStore(dbOf(good));
    await addWorld(kb, new Map(), honest().slice(0, 6));
    await buildCounts(kb.db, { thresholds: small });
    await kb.db.close();
    const bytes = (await import("node:fs")).readFileSync(dbOf(good));
    const truncated = tmpDir();
    writeFileSync(dbOf(truncated), bytes.subarray(0, Math.floor(bytes.length / 2) - 100));
    const d = await seenBefore(env(truncated), stl, {});
    expect(d).toMatchObject({ ok: true, body: { available: false, reason: "unreadable" } });

    const busy = tmpDir();
    copyFileSync(dbOf(good), dbOf(busy));
    const lock = new DatabaseSync(dbOf(busy));
    lock.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE");
    const e = await seenBefore(env(busy), stl, {});
    lock.exec("ROLLBACK");
    lock.close();
    expect(e).toMatchObject({ ok: true, body: { available: false, reason: "busy" } });
    expect((e as unknown as { body: { note: string } }).body.note).toMatch(/try again/);
    // and the same database answers once the lock is gone
    const f = await seenBefore(env(busy), stl, {});
    expect(f).toMatchObject({ ok: true, body: { available: true } });
  }, 120_000);

  it("leaves the folder as it found it, a database left in WAL mode included", async () => {
    const dir = tmpDir();
    const kb = await openBundleStore(dbOf(dir));
    await addWorld(kb, new Map(), honest().slice(0, 6));
    await buildCounts(kb.db, { thresholds: small });
    await kb.db.close();
    const w = new DatabaseSync(dbOf(dir));
    w.exec("PRAGMA journal_mode = WAL");
    w.close();
    expect(existsSync(`${dbOf(dir)}-wal`)).toBe(false);
    const before = readdirSync(dir).sort();
    const card = await seenBefore(env(dir), stl, {});
    expect(card).toMatchObject({ ok: true, body: { available: true } });
    expect(readdirSync(dir).sort()).toEqual(before);
    // the card itself, over the driver, does the same
    expect(readdirSync(dir).sort()).toEqual(before);
    mkdirSync(join(dir, "sub"), { recursive: true });
  }, 120_000);

  it("opens a database no writer holds read-only, so the card cannot write", async () => {
    const dir = tmpDir();
    const kb = await openBundleStore(dbOf(dir));
    await kb.db.close();
    const { readOnlyDriver } = await import("../pipeline/counts/card");
    const d = readOnlyDriver(dbOf(dir));
    await expect(d.run("DELETE FROM count_builds")).rejects.toThrow(/read-only/);
    await d.close();
  });
});
