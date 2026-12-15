// Seen-before counts wiring, specification 6.1: the synthetic collection of src/counts/simulation (true share 0.2, within-origin correlation 0.3,
// all five plants) written into the tables by an adapter, built by the bundle step, and compared with the estimator called directly on the same
// collection. The truth is known, so it must lie inside the widened interval. The default run is one collection (m 60, seed 99);
// COUNTS_E2E_FULL=1 runs more collections and a larger m.
import { describe, expect, it } from "vitest";
import { buildIndex, proportion, statRows, type Collection, type StatRow } from "../src/counts";
import { collect, makePopulation, SIM_KEY, type Population } from "../src/counts/simulation";
import { shapeKeyOfMesh } from "../src/identity";
import type { ShapeKey } from "../src/identity";
import type { KnowledgeStore } from "../knowledge/store";
import { buildCounts } from "../pipeline/counts/build";
import { type CountsFile, recordCounts } from "../pipeline/counts/ingest";
import { boxStl, holding, openMemoryDb, sha256Of } from "../pipeline/counts/testkit";

const KEY = "hole-size/5.1054";
const FULL = process.env.COUNTS_E2E_FULL === "1";

/** The routes as the tables spell them. */
const routeText = (r: Collection["designs"][number]["routes"][number]): string => (r.kind === "search" ? `search:${r.searchedKey}` : r.kind);

/** One STEP file per distinct item of each design: holes where the collection has sightings, a few holes of no standard size everywhere. */
async function write(kb: KnowledgeStore, c: Collection): Promise<{ files: number; sightings: number }> {
  const keyOfPart = new Map<string, ShapeKey>();
  const classOfPart = new Map<string, number>();
  const stlKey = (n: number): ShapeKey => {
    const b = boxStl(10 + n, 20 + 3 * n, 30 + 7 * n);
    const dv = new DataView(b.buffer);
    const t = dv.getUint32(80, true);
    const pos = new Float32Array(t * 9);
    for (let i = 0; i < t; i++) for (let j = 0; j < 9; j++) pos[9 * i + j] = dv.getFloat32(84 + 50 * i + 12 + 4 * j, true);
    return shapeKeyOfMesh({ positions: pos });
  };
  const byDesign = new Map<string, Collection["sightings"]>();
  for (const s of c.sightings) (byDesign.get(s.design) ?? byDesign.set(s.design, []).get(s.design)!).push(s);
  const entry = new Map(c.origins.map((o) => [o.origin, o]));
  let files = 0;
  let sightings = 0;
  let nPart = 0;
  let nOff = 0;
  for (const d of c.designs) {
    const ss = byDesign.get(d.design) ?? [];
    const items = new Map<string, Collection["sightings"]>();
    for (const s of ss) {
      const k = `${s.item!}\u0000${s.part}`;
      (items.get(k) ?? items.set(k, []).get(k)!).push(s);
    }
    if (!items.size) items.set(`${d.design}#none`, []);
    for (const [item, rows] of items) {
      // the parts of this item, one part number each (the same part string is the same shape wherever it appears)
      const partNo = (p: string) => {
        if (!keyOfPart.has(p)) {
          keyOfPart.set(p, stlKey(++nPart));
          classOfPart.set(p, nPart);
        }
        return keyOfPart.get(p)!;
      };
      const part = rows.length ? rows[0].part : `${d.design}/none`;
      const base = partNo(part);
      const holes = rows.map((s) => (s.value === undefined ? { diameter: 5.1054, depth: 10, through: true } : { diameter: 5.1054, depth: s.value * 5.1054, through: false }));
      // holes of no standard size: two in every file, one more beside the key's window in every fifth
      holes.push({ diameter: 7.7777, depth: 10, through: true }, { diameter: 12.3456, depth: 10, through: true });
      if (++nOff % 5 === 0) holes.push({ diameter: 5.4321, depth: 10, through: true });
      const o = entry.get(d.origin)!;
      const file: CountsFile = {
        sha256: sha256Of(item.replace("\u0000", "|")), format: "step", ok: true, holes, dims: [], shapeKey: { ...base, family: d.design },
      };
      // the unit system of the design is written as the evidence file row says (inch 0.95, metric 0.05), the rest from the stratum
      const route = rows.length ? routeText(rows[0].route) : routeText(d.routes[0]);
      const r = await recordCounts(kb.db, file, holding(d.origin, { originKind: "author", route, sourceClass: d.stratum.sourceClass, process: d.stratum.process, domain: d.stratum.domain }));
      void o;
      await kb.db.run("UPDATE count_files SET p_inch = ? WHERE file_id = ?", [d.stratum.unitSystem === "inch" ? 0.95 : 0.05, r.fileId]);
      // the shape class of a part is the part: one class for every file that carries it
      await kb.db.run("UPDATE count_shapes SET shape_class = ? WHERE file_id = ?", [classOfPart.get(part)!, r.fileId]);
      files++;
      sightings += rows.length;
    }
  }
  // each origin's entry routes are the sim's, not the union of its files' routes
  await kb.db.run("DELETE FROM count_origin_entries");
  for (const o of c.origins) for (const r of o.entries ?? [o.entry!]) await kb.db.run("INSERT INTO count_origin_entries (origin, route) VALUES (?, ?)", [o.origin, routeText(r)]);
  return { files, sightings };
}

/** The collection as the tables can say it: strata the tables give, no owner-derived flag, every origin an author, searches by query. */
function asTables(c: Collection): Collection {
  const strat = (s: Collection["designs"][number]["stratum"]) => ({ ...s, decade: "unknown" });
  const route = (r: Collection["designs"][number]["routes"][number]) => (r.kind === "search" ? { kind: "search" as const, searchedKey: `query:${r.searchedKey}` } : r);
  return {
    origins: c.origins.map((o) => ({ origin: o.origin, entries: (o.entries ?? [o.entry!]).map(route), kind: "author" as const, ...(o.group ? { group: o.group } : {}) })),
    designs: c.designs.map((d) => ({ design: d.design, origin: d.origin, stratum: strat(d.stratum), routes: d.routes.map(route) })),
    sightings: c.sightings.map((s) => ({ ...s, key: KEY, route: route(s.route), stratum: strat(s.stratum), ...(s.ownerDerived ? { ownerDerived: false } : {}) })),
  };
}

const COLUMNS: (keyof StatRow)[] = ["sightings", "parts", "designs", "origins", "sampleDesigns", "sampleOrigins", "sampleOriginNames", "essKish", "essUsed", "estimate", "lo", "hi", "loAllOrigins", "hiAllOrigins", "influentialOrigin", "influentialDesigns", "estimateWithout", "verdict", "level", "intervalMethod", "robustTo", "minDesigns", "minOrigins", "minOriginsPerTail", "excludeSearchedForOtherKeys", "linkedOrigins", "entryHandling", "openAuthorLinks", "excludedSearchThisKey", "excludedSearchOtherKeys", "excludedCatalogue", "excludedOwner", "listedInCatalogues", "mix", "wording", "stratum", "statistic", "q"];
const snake = (s: string) => s.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);

async function one(pop: Population, m: number, seed: number): Promise<{ lo: number | null; widened: number | null; hi: number | null; truth: number }> {
  const { collection, raw } = collect(pop, m, true, seed);
  const kb = await openMemoryDb();
  const w = await write(kb, collection);
  // the raw count of sightings over every file, as a plain tally would count it, against what a browse alone gives
  expect(w.sightings).toBe(raw.sightings);
  const [{ n }] = await kb.db.all<{ n: number }>("SELECT COUNT(*) AS n FROM count_holes WHERE key_id IS NOT NULL");
  expect(n).toBe(raw.sightings);
  expect(n).toBeGreaterThan(2 * raw.sightingsBrowsedFolded);
  await buildCounts(kb.db);
  const direct = statRows(proportion(buildIndex(asTables(collection)), KEY, { unitSystem: "inch" }))[0];
  const [row] = await kb.db.all<Record<string, unknown>>("SELECT * FROM count_stats WHERE key = ? AND statistic = 'proportion' AND stratum = '*|*|*|inch|*' AND geometry = 'solid'", [KEY]);
  for (const col of COLUMNS) {
    const a = row[snake(col as string)];
    const b = direct[col];
    const norm = typeof b === "boolean" ? (b ? 1 : 0) : b;
    if (typeof norm === "number" && typeof a === "number") expect(a, `${col}`).toBeCloseTo(norm, 9);
    else expect(a, `${col}`).toEqual(norm);
  }
  expect(row.gate).toBe(direct.openAuthorLinks > 0 ? "withheld" : direct.verdict === "estimate" ? "published" : "too-few");
  return { lo: row.lo as number | null, widened: row.lo_widened as number | null, hi: row.hi as number | null, truth: pop.truth.proportion };
}

describe("the planted-truth collection, through the tables", () => {
  const pop = makePopulation(0.2, 0.3, 99);
  it("gives the estimator's own row, with the truth inside the widened interval (m 60, seed 99)", async () => {
    const r = await one(pop, 60, 99);
    expect(r.widened).not.toBeNull();
    expect(r.truth).toBeGreaterThanOrEqual(r.widened!);
    expect(r.truth).toBeLessThanOrEqual(r.hi!);
    expect(r.widened!).toBeLessThanOrEqual(r.lo!);
  }, 600_000);

  it.runIf(FULL)("holds for more collections and a larger m (COUNTS_E2E_FULL=1)", async () => {
    let inside = 0;
    const seeds = [1, 2, 3, 4, 5, 6];
    for (const seed of seeds) {
      const r = await one(pop, 200, seed);
      if (r.truth >= r.widened! && r.truth <= r.hi!) inside++;
    }
    expect(inside).toBeGreaterThanOrEqual(seeds.length - 1);
  }, 3_600_000);
});

void SIM_KEY;
