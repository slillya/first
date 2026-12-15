// Seen-before counts wiring, specification 6.6: the hand case through the real tables. One file per design, ingested into the
// counts tables, built into count_stats, and read back. Every expected number is worked out by hand in tests/counts.test.ts (sample())
// and tests/counts-round5.test.ts; nothing here is computed by the code under test.
import { beforeAll, describe, expect, it } from "vitest";
import type { KnowledgeStore } from "../knowledge/store";
import { buildCounts } from "../pipeline/counts/build";
import { addFake, holding, memoryBodies, openMemoryDb, pInchOf } from "../pipeline/counts/testkit";

const small = { minDesigns: 4, minOrigins: 2, minOriginsPerTail: 0.4 };
const KEY = "hole-size/5.1054";
const near = (a: number | null, b: number, abs: number) => expect(Math.abs((a as number) - b)).toBeLessThanOrEqual(abs);

// Every design has 10 holes of no standard size. A1 holds the four that lie within 0.5 mm of the key and six at 7.7777; every other
// design five at 7.7777 and five at 12.3456. E1 holds the key and nothing else. The designs with the key hold one hole at 5.1054.
const BAND = [4.6543, 4.7321, 5.4321, 5.5432];
const filler = [7.7777, 7.7777, 7.7777, 7.7777, 7.7777, 12.3456, 12.3456, 12.3456, 12.3456, 12.3456];
const designs: { id: string; origin: string; key: boolean; offsize: number[]; route?: string }[] = [
  { id: "A1", origin: "A", key: true, offsize: [...BAND, ...Array(6).fill(7.7777)] },
  { id: "A2", origin: "A", key: true, offsize: filler },
  { id: "A3", origin: "A", key: false, offsize: filler },
  { id: "B1", origin: "B", key: true, offsize: filler },
  { id: "C1", origin: "C", key: false, offsize: filler },
  { id: "C2", origin: "C", key: false, offsize: filler },
  { id: "C3", origin: "C", key: true, offsize: filler },
  { id: "D1", origin: "D", key: true, offsize: filler },
  { id: "D2", origin: "D", key: false, offsize: filler },
  { id: "E1", origin: "E", key: true, offsize: [], route: "search:widget" },
];
// dimensions in round inches, so that every file says the same about the unit system
const DIMS = [25.4, 12.7, 6.35];

async function fill(kb: KnowledgeStore, bodies: Map<string, Uint8Array>): Promise<void> {
  let i = 0;
  for (const d of designs) {
    i++;
    await addFake(kb, bodies, { box: [20 + i, 30 + 2 * i, 40 + 3 * i], holes: [...(d.key ? [5.1054] : []), ...d.offsize], dims: DIMS }, holding(d.origin, { route: d.route ?? "browse" }));
  }
}

describe("the hand case, through the tables", () => {
  let kb: KnowledgeStore;
  const bodies = new Map<string, Uint8Array>();
  beforeAll(async () => {
    kb = await openMemoryDb();
    await fill(kb, bodies);
  });

  it("writes the files, the holes and the keys as the specification says", async () => {
    const files = await kb.db.all<{ n: number; off: number }>("SELECT COUNT(*) AS n, SUM(n_offsize) AS off FROM count_files");
    expect(files[0].n).toBe(10);
    expect(files[0].off).toBe(90); // nine designs of ten holes of no standard size
    const [k] = await kb.db.all<{ key: string; window: number; nominal: number }>("SELECT key, window, nominal FROM count_keys");
    expect(k.key).toBe(KEY);
    near(k.window, 0.003, 1e-12);
    near(k.nominal, 5.1054, 1e-12);
    const cks = await kb.db.all<{ ck: number; n: number }>("SELECT ck, COUNT(*) AS n FROM count_holes GROUP BY ck ORDER BY ck");
    expect(cks).toEqual([{ ck: 0, n: 6 }, { ck: 3, n: 90 }]);
    // the origins and the route E was reached by
    expect(await kb.db.all("SELECT origin, route FROM count_origin_entries ORDER BY origin")).toEqual(["A", "B", "C", "D"].map((origin) => ({ origin, route: "browse" })).concat([{ origin: "E", route: "search:widget" }]));
  });

  it("gives the published figure with its chance allowance, thresholds as the test sets them", async () => {
    const r = await buildCounts(kb.db, { thresholds: small, bodyOf: memoryBodies(bodies) });
    const unit = pInchOf(DIMS) >= 0.9 ? "inch" : pInchOf(DIMS) <= 0.1 ? "metric" : "undetermined";
    const [p] = await kb.db.all<Record<string, number | string | null>>("SELECT * FROM count_stats WHERE key = ? AND statistic = 'proportion' AND geometry = 'solid' AND stratum = ?", [KEY, `*|*|*|${unit}|*`]);
    expect(p.gate).toBe("published");
    expect(p.verdict).toBe("estimate");
    near(p.estimate as number, 0.625, 1e-12);
    near(p.ess_kish as number, 96 / 13, 1e-9);
    near(p.ess_used as number, 96 / 13, 1e-9);
    near(p.lo_all_origins as number, 0.068558, 1e-6);
    near(p.hi_all_origins as number, 0.988912, 1e-6);
    near(p.lo as number, 0.001825, 1e-6);
    near(p.hi as number, 0.999999, 1e-6);
    expect(p.influential_origin).toBe("B");
    expect(p.influential_designs).toBe(1);
    near(p.estimate_without as number, 0.5, 1e-12);
    expect([p.designs, p.origins, p.sample_designs, p.sample_origins]).toEqual([5, 4, 9, 4]);
    expect(p.excluded_search_other_keys).toBe(1); // E1
    expect([p.chance_n, p.chance_h]).toEqual([90, 4]);
    near(p.chance_lambda as number, 0.0855799, 1e-7);
    near(p.chance_f as number, 0.0025641, 1e-7);
    expect(p.lo_widened).toBe(0);
    expect(r.openPairs).toEqual([]);
    // the depth and per-design rows exist too: one proportion, three value percentiles and two per-design percentiles
    const rows = await kb.db.all<{ statistic: string; q: number }>("SELECT statistic, q FROM count_stats WHERE key = ? AND geometry = 'solid' AND stratum = ? ORDER BY statistic, q", [KEY, `*|*|*|${unit}|*`]);
    expect(rows.map((x) => `${x.statistic}/${x.q}`)).toEqual(["perDesign/0.5", "perDesign/0.9", "proportion/0", "value/0.1", "value/0.5", "value/0.9"]);
  });

  it("with the default thresholds says too few, and the gate follows", async () => {
    await buildCounts(kb.db, { bodyOf: memoryBodies(bodies) });
    const unit = pInchOf(DIMS) >= 0.9 ? "inch" : pInchOf(DIMS) <= 0.1 ? "metric" : "undetermined";
    const [p] = await kb.db.all<{ gate: string; wording: string; verdict: string }>("SELECT gate, wording, verdict FROM count_stats WHERE key = ? AND statistic = 'proportion' AND stratum = ?", [KEY, `*|*|*|${unit}|*`]);
    expect(p.gate).toBe("too-few");
    expect(p.wording).toContain("too few independent sightings (9 designs from 4 origins; a figure needs 30 designs from 10 origins)");
  });
});
