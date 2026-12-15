// Acceptance test of package 99 (plan 9.8, last paragraph): a synthetic population with known frequencies, collected
// through routes biased on purpose (src/counts/simulation.ts fixes the population and the biases). The default run is
// small and seeded; COUNTS_FULL=1 runs the full grid of 1,000 collections per cell, the sweep over true shares, the
// several-names table and the search-entered table (COUNTS_FULL_RHO=0.3 limits the grid and the sweep to one
// correlation, to split the run over processes). No assertion depends on wall-clock time.
//
// Which numbers rest on this simulation only (no derivation): the starting thresholds of 30 designs from 10 origins,
// the effective size m at shares 0 and 1, and the claim that the one-origin union with Korn-Graubard limits covers at
// least 0.90 at every share swept; the 2.5 origins per tail is derived (src/counts/types.ts) and checked here.
import { describe, expect, it } from "vitest";
import { buildIndex, proportion, DEFAULT_THRESHOLDS } from "../src/counts";
import { PLANTS, SIM_KEY, TARGET, collect, coverageCell, makePopulation, sweepCell, type CellResult, type CollectExtra, type Plant, type SweepResult } from "../src/counts/simulation";

const FULL = process.env.COUNTS_FULL === "1";
const f3 = (x: number) => (Number.isFinite(x) ? x.toFixed(3) : "  -  ");
const popSeed = (pi: number, rho: number) => 1000 + Math.round(pi * 100) * 10 + Math.round(rho * 10);

const plantName = (p: CellResult["plants"]) => (p === true ? "all five" : p === false ? "honest" : p.join("+"));
function cellLine(c: CellResult): string {
  const pc = c.percentile.map((p) => `q${p.q}: rep ${f3(p.reported)} W ${f3(p.woodruff)} (all ${f3(p.woodruffAllOrigins)}, x${f3(p.widthRatio)}) B ${f3(p.bootstrap)}`).join(" | ");
  return `rho ${c.rho} m ${String(c.m).padStart(3)} pi ${String(c.pi).padEnd(4)} ${plantName(c.plants).padEnd(8)} truth ${f3(c.truth)} reported ${f3(c.reported)} ` +
    `cov robust ${f3(c.coverage.robust)} all-origins ${f3(c.coverage.allOrigins)} kish ${f3(c.coverage.kishWilson)} origin-count ${f3(c.coverage.originWilson)} ` +
    `mean ${f3(c.meanEstimate)} width ${f3(c.meanWidth)} ratio ${f3(c.widthRatio)} || ${pc}`;
}

describe("headline: the honest figure stays near the truth while the raw count is off by the planted factor", () => {
  const pop = makePopulation(0.2, 0.3, popSeed(0.2, 0.3));
  const scenarios: [string, boolean | readonly Plant[]][] = [["none", false], ...PLANTS.map((p) => [p, [p]] as [string, Plant[]]), ["all five", true]];
  const rows = scenarios.map(([name, plants]) => {
    const { collection, raw } = collect(pop, 60, plants, 99);
    const st = proportion(buildIndex(collection), SIM_KEY, TARGET);
    const withKey = new Set(collection.sightings.filter((s) => s.key === SIM_KEY).map((s) => s.design));
    return { name, st, raw, naiveDesignShare: withKey.size / collection.designs.length };
  });
  const truth = pop.truth.proportion;

  it("prints the comparison", () => {
    const lines = rows.map(({ name, st, raw, naiveDesignShare }) => {
      const f = st.figure;
      const est = f.verdict === "estimate" ? `${f3(f.estimate)} [${f3(f.interval[0])}, ${f3(f.interval[1])}] ${f.interval[0] <= truth && truth <= f.interval[1] ? "inside" : "OUTSIDE"}` : f.verdict;
      return `${name.padEnd(9)} estimate ${est} | raw sightings ${raw.sightings} (browsed ${raw.sightingsBrowsedFolded}, x${(raw.sightings / raw.sightingsBrowsedFolded).toFixed(2)}) ` +
        `| file share ${f3(raw.fileShare)} (x${(raw.fileShare / truth).toFixed(2)}) | plain design share ${f3(naiveDesignShare)} (x${(naiveDesignShare / truth).toFixed(2)})`;
    });
    console.log(`truth ${f3(truth)} (pi 0.2, rho 0.3, 60 browsed origins)\n${lines.join("\n")}`);
    expect(rows.length).toBe(7);
  });

  it("with all five biases planted, the truth is inside the stated interval and the raw figures are far off", () => {
    const all = rows.at(-1)!;
    expect(all.st.figure.verdict).toBe("estimate");
    if (all.st.figure.verdict !== "estimate") return;
    expect(all.st.figure.interval[0]).toBeLessThanOrEqual(truth);
    expect(all.st.figure.interval[1]).toBeGreaterThanOrEqual(truth);
    expect(all.raw.sightings / all.raw.sightingsBrowsedFolded).toBeGreaterThan(2);
    expect(all.raw.fileShare / truth).toBeGreaterThan(1.5);
    expect(all.naiveDesignShare / truth).toBeGreaterThan(1.5);
    // every rule fired and was counted as left out
    expect(all.st.excluded.searchedForThisKey.designs).toBeGreaterThan(0);
    expect(all.st.excluded.catalogue.designs).toBe(120);
    expect(all.st.excluded.owner.designs).toBe(65);
    expect(all.st.listedInCatalogues).toBe(1);
  });
});

describe("coverage of nominal 95% intervals (small default run)", () => {
  // With N collections, the observed coverage of an interval whose true coverage is 0.90 has standard error
  // sqrt(0.9 x 0.1 / N). The assertion allows three standard errors below 0.90 (one-sided, false alarm under 0.2%):
  // N = 150 gives 0.90 - 0.073 = 0.827; N = 200 gives 0.90 - 0.064 = 0.836.
  const floor = (n: number) => 0.9 - 3 * Math.sqrt((0.9 * 0.1) / n);
  const cells: [number, number, number, boolean | readonly Plant[], number][] = [
    [0.2, 0.3, 30, true, 150],
    [0.5, 0.8, 30, true, 150],
    [0.02, 0.3, 100, ["flood"], 200], // a rare key with a flooding origin: the case the one-origin interval is for
  ];
  for (const [pi, rho, m, plants, n] of cells) {
    it(`pi ${pi}, rho ${rho}, ${m} origins, ${plantName(plants)}: at least ${floor(n).toFixed(3)} of ${n} collections`, () => {
      const c = coverageCell(makePopulation(pi, rho, popSeed(pi, rho)), m, plants, n, 200, 5000);
      console.log(cellLine(c));
      expect(c.coverage.robust).toBeGreaterThanOrEqual(floor(n));
      for (const p of c.percentile) if (p.reported * n >= 50) expect(p.woodruff).toBeGreaterThanOrEqual(floor(p.reported * n));
    }, 120_000);
  }
});

// Coverage with a fresh population every 25 collections, so that a figure is not tied to one population draw.
function sweepLine(r: SweepResult, label = ""): string {
  return `${label}rho ${r.rho} m ${String(r.m).padStart(3)} pi ${String(r.pi).padEnd(5)} ${plantName(r.plants).padEnd(8)} n ${r.collections} reported ${f3(r.reported)} ` +
    `cov ${f3(r.coverage)} (se ${f3(r.se)}) all-origins ${f3(r.allOrigins)} union/all width x${f3(r.unionRatio)} KG/Wilson width x${f3(r.kgOverWilson)}`;
}
const floorSE = (n: number) => 0.9 - 3 * Math.sqrt((0.9 * 0.1) / n);

describe("rare keys held all-or-nothing by few origins (small default run)", () => {
  // The cells where a Wilson interval on the effective size covered only about 0.90 in review (shares 0.003 to 0.017,
  // correlation 0.8): Korn-Graubard limits are wider at the low end.
  for (const [pi, m] of [[0.003, 30], [0.017, 30], [0.005, 100]] as const) {
    it(`pi ${pi}, rho 0.8, ${m} origins, honest: at least ${floorSE(200).toFixed(3)} of 200 collections over 8 populations`, () => {
      const r = sweepCell(pi, 0.8, m, false, 8, 25, 61_000 + Math.round(pi * 1000) + m);
      console.log(sweepLine(r));
      expect(r.coverage).toBeGreaterThanOrEqual(floorSE(r.reported * r.collections));
    }, 120_000);
  }
});

describe("what the interval does not allow for, and what the origin table fixes (small default run)", () => {
  it("one author under three origin names: the interval fails unless the names are linked", () => {
    const run = (link: boolean) => sweepCell(0.02, 0.3, 30, ["flood"], 5, 40, 71_000, { sizes: "pareto", extra: { floodNames: 3, linkFloodNames: link } });
    const unlinked = run(false);
    const linked = run(true);
    console.log(sweepLine(unlinked, "names 3 unlinked | ") + "\n" + sweepLine(linked, "names 3 linked   | "));
    expect(linked.coverage).toBeGreaterThanOrEqual(floorSE(linked.collections));
    expect(unlinked.coverage).toBeLessThan(linked.coverage);
  }, 120_000);

  it("ten of 100 origins entered through a search for the key: covered once the entry route is recorded", () => {
    const run = (rec: boolean) => sweepCell(0.02, 0.3, 100, false, 5, 40, 72_000, { extra: { searchEntered: 10, recordEntry: rec } });
    const before = run(false);
    const after = run(true);
    console.log(sweepLine(before, "search-entered, entry not recorded | ") + "\n" + sweepLine(after, "search-entered, entry recorded     | "));
    expect(after.coverage).toBeGreaterThanOrEqual(floorSE(after.collections));
  }, 120_000);
});

describe.runIf(FULL)("coverage: full grid, 1,000 collections per cell", () => {
  const rhoOnly = process.env.COUNTS_FULL_RHO;
  const rhos = rhoOnly ? [Number(rhoOnly)] : [0, 0.3, 0.8];
  for (const rho of rhos) {
    it(`rho ${rho}`, () => {
      const cells: CellResult[] = [];
      for (const pi of [0.02, 0.2, 0.5, 0.9]) {
        const pop = makePopulation(pi, rho, popSeed(pi, rho));
        for (const m of [10, 30, 100]) {
          for (const plants of [false, ["flood"] as const, true]) {
            const c = coverageCell(pop, m, plants, 1000, 500, 20_000);
            console.log(cellLine(c));
            cells.push(c);
          }
        }
      }
      // The requirement, at and above the thresholds: the reported proportion and Woodruff percentile intervals cover
      // the truth in at least 90% of the collections that report a number (percentile points where at least 50 did).
      const failing = cells.filter(
        (c) => (c.reported > 0 && !(c.coverage.robust >= 0.9)) || c.percentile.some((p) => p.reported * c.collections >= 50 && !(p.woodruff >= 0.9)),
      );
      expect(failing.map(cellLine)).toEqual([]);
    }, 3_600_000);
  }
  // The sweep the claim on the page rests on: 14 true shares from 0.002 to 0.98, three correlations, 10, 30 and 100
  // origins, honest and with a flooding origin; 1,000 collections per cell from 40 fresh populations. The minimum over
  // all cells, with its Monte Carlo standard error, is what may be claimed.
  for (const rho of rhos) {
    it(`share sweep, rho ${rho}`, () => {
      const out: SweepResult[] = [];
      for (const pi of [0.002, 0.005, 0.01, 0.017, 0.03, 0.05, 0.1, 0.2, 0.35, 0.5, 0.7, 0.9, 0.95, 0.98]) {
        for (const m of [10, 30, 100]) {
          for (const plants of [false, ["flood"] as const]) {
            const r = sweepCell(pi, rho, m, plants, 40, 25, 90_000 + Math.round(pi * 1000) * 7 + m + (plants === false ? 0 : 1) + rho * 10);
            console.log(sweepLine(r, "SWEEP "));
            out.push(r);
          }
        }
      }
      const reported = out.filter((r) => r.reported > 0);
      const min = reported.reduce((a, b) => (b.coverage < a.coverage ? b : a));
      console.log(sweepLine(min, `SWEEP MINIMUM rho ${rho} | `));
      expect(reported.filter((r) => !(r.coverage >= 0.9)).map((r) => sweepLine(r))).toEqual([]);
    }, 3_600_000);
  }
  it.runIf(!rhoOnly)("one author under k origin names (share 0.02, heavy-tailed sizes, rho 0.3), 1,000 collections per cell", () => {
    for (const m of [30, 100]) {
      for (const link of [false, true]) {
        const row = [1, 2, 3, 5].map((k) => {
          const r = sweepCell(0.02, 0.3, m, ["flood"], 20, 50, 73_000 + m, { sizes: "pareto", extra: { floodNames: k, linkFloodNames: link } as CollectExtra });
          return `k ${k}: ${f3(r.coverage)} (se ${f3(r.se)})`;
        });
        console.log(`NAMES m ${m} ${link ? "linked  " : "unlinked"} | ${row.join(" | ")}`);
      }
    }
  }, 3_600_000);
  it.runIf(!rhoOnly)("origins entered through a search for the key (share 0.02, rho 0.3, 100 origins), 1,000 collections per cell", () => {
    for (const n of [5, 10, 20]) {
      const row = [false, true].map((rec) => sweepCell(0.02, 0.3, 100, false, 20, 50, 74_000 + n, { extra: { searchEntered: n, recordEntry: rec } }));
      console.log(`SEARCH-ENTERED ${n}: entry not recorded ${f3(row[0].coverage)} (se ${f3(row[0].se)}) | recorded ${f3(row[1].coverage)} (se ${f3(row[1].se)})`);
    }
  }, 3_600_000);
  it.runIf(!rhoOnly || process.env.COUNTS_FULL_LIMITS === "1")("limits, outside the guarantee: two flooding origins; a share-0 flood against a common key", () => {
    for (const rho of [0, 0.3, 0.8]) {
      for (const [pi, flood] of [[0.02, { count: 2, share: 1 }], [0.2, { count: 2, share: 1 }], [0.9, { count: 1, share: 0 }]] as const) {
        const pop = makePopulation(pi, rho, popSeed(pi, rho), 4000, flood);
        for (const m of [30, 100]) console.log(`LIMIT floods ${flood.count} share ${flood.share} | ${cellLine(coverageCell(pop, m, ["flood"], 1000, 500, 30_000))}`);
      }
    }
  }, 3_600_000);
});
