// Acceptance test of package 99 (plan 9.8, last paragraph): a synthetic population with known frequencies, collected
// through routes biased on purpose (src/counts/simulation.ts fixes the population and the biases). The default run is
// small and seeded; COUNTS_FULL=1 runs the full grid of 1,000 collections per cell (COUNTS_FULL_RHO=0.3 limits it to
// one correlation, to split the run over processes). No assertion depends on wall-clock time.
import { describe, expect, it } from "vitest";
import { buildIndex, proportion, DEFAULT_THRESHOLDS } from "../src/counts";
import { PLANTS, SIM_KEY, TARGET, collect, coverageCell, makePopulation, type CellResult, type Plant } from "../src/counts/simulation";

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
  it.runIf(!rhoOnly || process.env.COUNTS_FULL_LIMITS === "1")("limits, outside the guarantee: two flooding origins; a share-0 flood against a common key", () => {
    for (const rho of [0, 0.3, 0.8]) {
      for (const [pi, flood] of [[0.02, { count: 2, share: 1 }], [0.2, { count: 2, share: 1 }], [0.9, { count: 1, share: 0 }]] as const) {
        const pop = makePopulation(pi, rho, popSeed(pi, rho), 4000, flood);
        for (const m of [30, 100]) console.log(`LIMIT floods ${flood.count} share ${flood.share} | ${cellLine(coverageCell(pop, m, ["flood"], 1000, 500, 30_000))}`);
      }
    }
  }, 3_600_000);
});
