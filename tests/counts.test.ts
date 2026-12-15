// Seen-before counts (plan 9.8): small cases whose numbers are derived by hand in the comments, and seeded checks
// against independent implementations written here (a beta distribution function by its power series, a t quantile
// from it, and brute-force leave-one-out unions), so that a change to any formula in src/counts fails a test.
import { describe, expect, it } from "vitest";
import * as counts from "../src/counts";
import {
  TOO_FEW, buildIndex, designsFromSightings, kishEss, kornGraubard, makeRng, median, normalQuantile, ownerCount, percentile,
  possiblyOneAuthor, proportion, rate, statRows, stratumCode, tQuantile, weightedQuantile, wilson,
  type CollectedDesign, type CollectedOrigin, type Collection, type Route, type Sighting, type Stratum,
} from "../src/counts";

const near = (a: number, b: number, abs: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(abs);
const KEY = "thread-internal/UNC/0.250-20";
const OTHER_KEY = "thread-internal/metric/M6x1";
const S: Stratum = { sourceClass: "hobby", process: "cnc-router", domain: "furniture", unitSystem: "inch", decade: "2010s" };
const S2: Stratum = { ...S, sourceClass: "industry", unitSystem: "metric" };
const browse: Route = { kind: "browse" };
const searchKey: Route = { kind: "search", searchedKey: KEY };
const searchOther: Route = { kind: "search", searchedKey: OTHER_KEY };

// ---- Independent numerical oracle (shares no code with src/counts/stats.ts) ----
// ln Gamma by Stirling's series after shifting the argument above 10.
function lnG(x: number): number {
  let shift = 0;
  while (x < 10) {
    shift -= Math.log(x);
    x += 1;
  }
  const x2 = x * x;
  return shift + (x - 0.5) * Math.log(x) - x + 0.5 * Math.log(2 * Math.PI) + 1 / (12 * x) - 1 / (360 * x * x2) + 1 / (1260 * x * x2 * x2) - 1 / (1680 * x * x2 * x2 * x2);
}
// I_x(a, b) by the power series x^a (1-x)^b / (a B(a, b)) sum_n t_n, t_0 = 1, t_{n+1} = t_n (a + b + n) / (a + 1 + n) x,
// on the side of the mean where it converges fast.
function betaCdf(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - betaCdf(1 - x, b, a);
  let t = 1;
  let sum = 1;
  for (let n = 0; n < 2e6; n++) {
    t *= ((a + b + n) / (a + 1 + n)) * x;
    sum += t;
    if (t < 1e-17 * sum) break;
  }
  return Math.exp(a * Math.log(x) + b * Math.log(1 - x) - (lnG(a) + lnG(b) - lnG(a + b))) / a * sum;
}
const bisectUp = (f: (x: number) => number, target: number, lo: number, hi: number) => {
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
};
const betaInv = (p: number, a: number, b: number) => bisectUp((x) => betaCdf(x, a, b), p, 0, 1);
const tCache = new Map<string, number>();
// Upper t quantile: F(t) = 1 - I_{df/(df+t^2)}(df/2, 1/2) / 2.
function tq(p: number, df: number): number {
  const k = `${p}/${df}`;
  if (!tCache.has(k)) tCache.set(k, bisectUp((t) => 1 - 0.5 * betaCdf(df / (df + t * t), df / 2, 0.5), p, 0, 1e4));
  return tCache.get(k)!;
}
const Z: Record<string, number> = { "0.95": 1.959963984540054, "0.9": 1.6448536269514722 };
function kgOracle(p: number, n: number, df: number, level: number): [number, number] {
  const z = Z[String(level)];
  const t = tq((1 + level) / 2, df);
  const ns = n * (z / t) ** 2;
  const x = p * ns;
  const a = (1 - level) / 2;
  return [x <= 0 ? 0 : betaInv(a, x, ns - x + 1), x >= ns ? 1 : betaInv(1 - a, x + 1, ns - x)];
}

describe("numerical pieces", () => {
  it("normal and t quantiles from closed forms", () => {
    // df 1 (Cauchy): t = tan(pi (p - 1/2)) = tan(0.475 pi) = 12.7062. df 2: t = (2p - 1) / sqrt(2 p (1 - p))
    // = 0.95 / sqrt(0.04875) = 4.30265. df 3: F(t) = 1/2 + (t / (sqrt3 (1 + t^2/3)) + atan(t / sqrt3)) / pi = 0.975 at 3.182446.
    near(tQuantile(0.975, 1), Math.tan(0.475 * Math.PI), 1e-6);
    near(tQuantile(0.975, 2), 0.95 / Math.sqrt(0.04875), 1e-7);
    near(tQuantile(0.975, 3), 3.182446305, 1e-6);
    near(normalQuantile(0.975), 1.959963985, 1e-7);
    near(tQuantile(0.975, 1e7), 1.959963985, 1e-7);
    for (const df of [1, 2, 3, 7, 29, 99]) near(tQuantile(0.95, df), tq(0.95, df), 1e-8);
  });

  it("Korn-Graubard: Clopper-Pearson at infinite df, scaled by (z/t)^2 otherwise", () => {
    // 5 of 50 independent trials: Clopper-Pearson [Beta^-1(0.025; 5, 46), Beta^-1(0.975; 6, 45)] = [0.033275, 0.218135].
    const [a, b] = kornGraubard(0.1, 50, Infinity, 0.95);
    near(a, 0.033275094, 1e-8);
    near(b, 0.218135366, 1e-8);
    // 0 of 30: lower 0, upper 1 - 0.025^(1/30) = 0.115703 (Beta(1, 30) has distribution function 1 - (1 - x)^30).
    const [c, d] = kornGraubard(0, 30, Infinity, 0.95);
    expect(c).toBe(0);
    near(d, 1 - 0.025 ** (1 / 30), 1e-10);
    // A share a rounding error away from 0 or 1 (x or nStar - x near 1e-16) gives the edge limits, not an error.
    near(kornGraubard(1e-17, 30, 29, 0.95)[0], 0, 1e-12);
    near(kornGraubard(1 - 1e-16, 30, 29, 0.95)[1], 1, 1e-12);
    expect(counts.lnGamma(1e-13)).toBeCloseTo(-Math.log(1e-13), 9);
    for (const [p, n, df, lv] of [[0.2, 12.5, 9, 0.95], [0.03, 40, 29, 0.95], [0.97, 7.3, 4, 0.9], [0.5, 3, 2, 0.95]] as const) {
      const got = kornGraubard(p, n, df, lv);
      const want = kgOracle(p, n, df, lv);
      near(got[0], want[0], 1e-9);
      near(got[1], want[1], 1e-9);
    }
  });

  it("Wilson score interval (kept for comparison in the simulation)", () => {
    // p 0.5, n 10, c 1.96: c^2/n = 0.38416; centre 0.5; half 1.96 x 0.186021 / 1.38416 = 0.263410.
    const [lo, hi] = wilson(0.5, 10, 1.96);
    near(lo, 0.23659, 2e-6);
    near(hi, 0.76341, 2e-6);
  });

  it("Kish effective sample size of origin weights", () => {
    // weights 1, 1/2, 1/2, 1/3, 1/3, 1/3; sum 3, sum of squares 11/6; ESS = 9 / (11/6) = 54/11.
    near(kishEss([1, 0.5, 0.5, 1 / 3, 1 / 3, 1 / 3]), 54 / 11, 1e-12);
  });

  it("weighted percentile is the inverse of the weighted distribution function", () => {
    expect(weightedQuantile([3, 1, 4, 2], [1, 0.5, 2, 0.5], 0.5)).toBe(3);
    expect(weightedQuantile([1, 2, 3, 4], [0.5, 0.5, 1, 2], 0.9)).toBe(4);
    expect(weightedQuantile([1, 2, 3, 4], [0.5, 0.5, 1, 2], 0.1)).toBe(1);
    expect(weightedQuantile([1, 2, 3, 4], [1, 1, 1, 1], 0.5)).toBe(2);
    expect(median([2, 2.2])).toBeCloseTo(2.1, 12);
  });
});

// A small collection, one rule each:
//   origin A: A1 one part with 200 holes (value 3.0 each); A2 2 holes (2.0, 2.2), reposted in a second file; A3 none.
//   origin B: B1 1 hole (1.0).
//   origin C: C1, C2 none; H1 2 holes (4.0, 5.0), found by a search for the key AND by browsing (so it stays).
//   origin D: D1 1 hole (2.5); D2 none.
//   E1 (origin E, entered by a search for the key): 3 holes                -> left out, searched for this key.
//   F1 (origin F, entered by a search for another key): 1 hole             -> left out, searched for other keys.
//   G1 (origin vendor, a catalogue): 1 hole                                 -> left out, catalogue (listed as standard).
//   O1, O2 (origin owner, registry): O1 2 holes, O2 none; R1 (origin site) 2 holes, browsed but changed from O1
//                                                                           -> left out, owner's stratum only.
//   X1 (origin X, other stratum): 1 hole                                    -> outside the stratum asked for.
function sample(entries: Record<string, Partial<CollectedOrigin>> = {}): Collection {
  const designs: CollectedDesign[] = [];
  const sightings: Sighting[] = [];
  const add = (design: string, origin: string, routes: Route[], values: number[], opts: { stratum?: Stratum; ownerDerived?: boolean; items?: string[] } = {}) => {
    const stratum = opts.stratum ?? S;
    designs.push({ design, origin, stratum, routes, ...(opts.ownerDerived ? { ownerDerived: true } : {}) });
    for (const item of opts.items ?? [`${design}.step`]) {
      for (const value of values) sightings.push({ key: KEY, part: `${design}/p1`, design, origin, route: routes[0], stratum, value, item, ...(opts.ownerDerived ? { ownerDerived: true } : {}) });
    }
  };
  add("A1", "A", [browse], Array(200).fill(3.0));
  add("A2", "A", [browse], [2.0, 2.2], { items: ["A2.step", "A2-mirror.stl"] });
  add("A3", "A", [browse], []);
  add("B1", "B", [browse], [1.0]);
  add("C1", "C", [browse], []);
  add("C2", "C", [browse], []);
  add("H1", "C", [searchKey, browse], [4.0, 5.0]);
  add("D1", "D", [browse], [2.5]);
  add("D2", "D", [browse], []);
  add("E1", "E", [searchKey], [1, 1, 1]);
  add("F1", "F", [searchOther], [9]);
  add("G1", "vendor", [{ kind: "catalogue" }], [2]);
  add("O1", "owner", [{ kind: "owner-registry" }], [1.5, 1.5]);
  add("O2", "owner", [{ kind: "owner-registry" }], []);
  add("R1", "site", [browse], [1.5, 1.6], { ownerDerived: true });
  add("X1", "X", [browse], [7], { stratum: S2 });
  const entry: Record<string, Route> = { E: searchKey, F: searchOther, vendor: { kind: "catalogue" }, owner: { kind: "owner-registry" } };
  const origins = ["A", "B", "C", "D", "E", "F", "vendor", "owner", "site", "X"].map((origin) => ({ origin, entry: entry[origin] ?? browse, ...entries[origin] }));
  return { origins, designs, sightings };
}
const small = { thresholds: { minDesigns: 4, minOrigins: 2, minOriginsPerTail: 0.4 } };
const est = (pt: counts.PercentilePoint) => {
  if (pt.verdict !== "estimate") throw new Error(`expected an estimate at q ${pt.q}`);
  return pt;
};
const fig = (st: counts.ProportionStat) => {
  if (st.figure.verdict !== "estimate") throw new Error("expected an estimate");
  return st.figure;
};

describe("proportion: a design votes once, an origin votes once", () => {
  const idx = buildIndex(sample(), small);
  const st = proportion(idx, KEY, S);

  it("four counts after the exclusions, reposts folded", () => {
    // sightings: A1 200 + A2 2 (two files of 2 each, folded to one) + B1 1 + H1 2 + D1 1 = 206.
    // parts A1, A2, B1, H1, D1 = 5; designs 5; origins A, B, C, D = 4. Sample: 9 designs from 4 origins.
    expect(st.counts).toEqual({ sightings: 206, parts: 5, designs: 5, origins: 4 });
    expect(st.sample).toEqual({ designs: 9, origins: 4, originNames: 4 });
  });

  it("origin-averaged share, Kish size, corrected size and the Korn-Graubard interval", () => {
    // z: A 2/3, B 1, C 1/3 (H1 of C1 C2 H1), D 1/2. Estimate (2/3 + 1 + 1/3 + 1/2) / 4 = 5/8.
    // A plain share of designs would be 5/9 = 0.556; of sightings it is meaningless (A1 alone has 200).
    // Kish: sum of 1/n_o = 1/3 + 1 + 1/3 + 1/2 = 13/6; nKish = 16 / (13/6) = 96/13 = 7.385.
    // Between-origin: deviations from 5/8 are 1/24, 9/24, -7/24, -3/24; squares sum 140/576; s^2 = 140/1728;
    // v = s^2/4 = 35/1728. p (1 - p) / v = (15/64) / (35/1728) = 11.571 > nKish, so nEff = 96/13.
    // Korn-Graubard, t(0.975, 3) = 3.182446, z = 1.959964: nStar = (96/13)(z/t)^2 = 2.800928, x = 5/8 nStar = 1.750580;
    // [Beta^-1(0.025; x, nStar - x + 1), Beta^-1(0.975; x + 1, nStar - x)] = [0.068558, 0.988912] (independent oracle).
    const f = fig(st);
    expect(st.intervalMethod).toBe("korn-graubard");
    near(f.estimate, 5 / 8, 1e-12);
    near(st.essKish, 96 / 13, 1e-12);
    near(st.essUsed, 96 / 13, 1e-12);
    near(f.intervalAllOrigins[0], 0.068558, 2e-6);
    near(f.intervalAllOrigins[1], 0.988912, 2e-6);
  });

  it("the reported interval allows for any one origin being unrepresentative", () => {
    // Each origin left out (3 origins, df 2, t = 4.302653):
    //   without A: p 0.6111, nEff 54/11 = 4.909 -> [0.001825, 0.999950]   (lowest lower end)
    //   without B: p 1/2,    nEff 54/7  = 7.714 -> [0.005347, 0.994653]
    //   without C: p 0.7222, nEff 54/11 = 4.909 -> [0.005059, 0.999999]   (highest upper end)
    //   without D: p 0.6667, nEff 5.4           -> [0.005078, 0.999974]
    // Union with the all-origins interval: [0.001825, 0.999999]. Most influential: B (1 design) moves 5/8 to 1/2, the
    // largest move (A 0.014, C 0.097, D 0.042).
    const f = fig(st);
    near(f.interval[0], 0.001825, 2e-6);
    near(f.interval[1], 0.999999, 2e-6);
    expect(f.mostInfluential).toMatchObject({ origin: "B", designs: 1, estimateWithout: 0.5 });
    near(f.mostInfluential!.intervalWithout[0], 0.005347, 2e-6);
    near(f.mostInfluential!.intervalWithout[1], 0.994653, 2e-6);
    expect(st.wording).toContain("the interval allows for any one origin, as recorded, being unrepresentative, not for several");
    expect(st.wording).toContain("an author recorded under several origin names that are not linked counts as several and is not allowed for");
    expect(st.wording).toContain("The most influential origin (1 design) moves the average from 62.5% to 50.0%.");
    expect(st.wording).toContain("on average an origin has it in 62.5% of its designs, each origin weighted equally (95% interval 0.18% to 100.0%); 4 of 4 origins use it at all, in 5 of 9 designs.");
    expect(st.wording).toContain("Designs without a known author count under their source site, as one origin.");
  });

  it("the corrected size falls below Kish when an origin's designs are alike", () => {
    // Four origins of two designs each, two all-in and two all-out: z = 1, 1, 0, 0; p = 1/2.
    // nKish = 8. s^2 = 4 (1/4) / 3 = 1/3; v = 1/12; p(1-p)/v = 3 < 8: nEff = 3.
    const designs: CollectedDesign[] = [];
    const sightings: Sighting[] = [];
    for (const [o, has] of [["P", true], ["Q", true], ["R", false], ["T", false]] as const) {
      for (const i of [1, 2]) {
        designs.push({ design: `${o}${i}`, origin: o, stratum: S, routes: [browse] });
        if (has) sightings.push({ key: KEY, part: `${o}${i}/p`, design: `${o}${i}`, origin: o, route: browse, stratum: S });
      }
    }
    const s = proportion(buildIndex({ origins: ["P", "Q", "R", "T"].map((origin) => ({ origin, entry: browse })), designs, sightings }, small), KEY, S);
    near(s.essKish, 8, 1e-12);
    near(s.essUsed, 3, 1e-12);
    const want = kgOracle(0.5, 3, 3, 0.95);
    near(fig(s).intervalAllOrigins[0], want[0], 1e-8);
    near(fig(s).intervalAllOrigins[1], want[1], 1e-8);
  });

  it("each exclusion rule, counted as left out, with singular wording for one", () => {
    expect(st.excluded.searchedForThisKey).toEqual({ designs: 1, designsWithKey: 1, sightings: 3 });
    expect(st.excluded.searchedForOtherKeys).toEqual({ designs: 1, designsWithKey: 1, sightings: 1 });
    expect(st.excluded.catalogue).toEqual({ designs: 1, designsWithKey: 1, sightings: 1 });
    // O1 2 + R1 2 sightings; O2 has none.
    expect(st.excluded.owner).toEqual({ designs: 3, designsWithKey: 2, sightings: 4 });
    expect(st.listedInCatalogues).toBe(1);
    expect(st.wording).toContain("Left out: 1 design found by searching for this key; 1 found only by searches for other keys; 1 catalogue entry; 3 of your own parts");
    expect(st.wording).toContain("Listed in 1 catalogue entry: it exists as a standard size (not counted as use)");
    expect(st.wording).not.toMatch(/\b1 designs\b|\b1 catalogue entries\b|\b1 origins\b/);
  });

  it("the plan's minimum search rule keeps designs found by searching for other keys", () => {
    // F1 joins as origin F with z = 1: sample 10 designs from 5 origins.
    const s = proportion(buildIndex(sample(), { ...small, excludeSearchedForOtherKeys: false }), KEY, S);
    expect(s.excluded.searchedForOtherKeys.designs).toBe(0);
    expect(s.sample).toEqual({ designs: 10, origins: 5, originNames: 5 });
    expect(s.excluded.searchedForThisKey.designs).toBe(1);
    expect(s.settings.excludeSearchedForOtherKeys).toBe(false);
  });

  it("the owner's parts are counted in the owner's stratum only, as a count", () => {
    const o = ownerCount(idx, KEY);
    expect(o).toMatchObject({ designsWithKey: 2, designs: 3, sightings: 4 });
    expect(o.wording).toContain("in your parts: 2 of 3 designs");
    expect(o.wording).toContain("not an estimate");
  });

  it("strata: a full stratum is not pooled; a partial one is labelled pooled and shows the mix", () => {
    expect(st.pooledOver).toEqual([]);
    expect(st.wording).toContain("of what has been collected (stratum sourceClass hobby");
    const pooled = proportion(idx, KEY, {});
    expect(pooled.pooledOver).toEqual(["sourceClass", "process", "domain", "unitSystem", "decade"]);
    expect(pooled.sample).toEqual({ designs: 10, origins: 5, originNames: 5 });
    expect(pooled.wording).toContain("pooled over sourceClass, process, domain, unitSystem, decade");
    near(pooled.mix.sourceClass!.hobby.weightShare, 0.8, 1e-12);
    near(pooled.mix.sourceClass!.industry.weightShare, 0.2, 1e-12);
    expect(pooled.mix.sourceClass!.hobby).toMatchObject({ designs: 9, origins: 4 });
    expect(stratumCode({ sourceClass: "hobby" })).toBe("hobby|*|*|*|*");
  });

  it("too few independent sightings below the starting thresholds of 30 designs from 10 origins", () => {
    const s = proportion(buildIndex(sample()), KEY, S);
    expect(s.figure).toEqual({ verdict: TOO_FEW, need: { minDesigns: 30, minOrigins: 10, minOriginsPerTail: 2.5 }, have: { designs: 9, origins: 4 } });
    expect(s.wording).toContain("too few independent sightings (9 designs from 4 origins");
    expect(statRows(s)[0]).toMatchObject({ estimate: null, lo: null, hi: null, essUsed: null, verdict: TOO_FEW, designs: 5, sightings: 206 });
  });
});

describe("origins: entry route and linked groups", () => {
  it("an origin that entered through a search for the key is left out of that key's figure for all its designs", () => {
    // D entered by a search for KEY: D1 (with the key, 1 sighting) and D2 both leave; the sample is A, B, C (7 designs).
    // z 2/3, 1, 1/3: p = 2/3.
    const s = proportion(buildIndex(sample({ D: { entry: searchKey } }), small), KEY, S);
    expect(s.excluded.searchedForThisKey).toEqual({ designs: 3, designsWithKey: 2, sightings: 4 });
    expect(s.sample).toEqual({ designs: 7, origins: 3, originNames: 3 });
    near(fig(s).estimate, 2 / 3, 1e-12);
  });

  it("an origin that entered through a search for another key: out by default, kept under the plan's minimum rule", () => {
    const c = sample({ D: { entry: searchOther } });
    expect(proportion(buildIndex(c, small), KEY, S).excluded.searchedForOtherKeys.designs).toBe(3); // D1, D2, F1
    const kept = proportion(buildIndex(c, { ...small, excludeSearchedForOtherKeys: false }), KEY, S);
    expect(kept.sample.origins).toBe(5); // A B C D F
  });

  it("refuses a collection without an origin table, an origin without an entry route, or a design with an unknown origin", () => {
    const c = sample();
    expect(() => buildIndex({ designs: c.designs, sightings: c.sightings } as unknown as Collection)).toThrow(/no origin table/);
    expect(() => buildIndex({ ...c, origins: c.origins.map((o) => (o.origin === "B" ? { origin: "B" } as CollectedOrigin : o)) })).toThrow(/B has no entry route/);
    expect(() => buildIndex({ ...c, origins: c.origins.filter((o) => o.origin !== "B") })).toThrow(/origin B, which has no entry route/);
    expect(() => buildIndex({ ...c, origins: [...c.origins, { origin: "B", entry: browse }] })).toThrow(/listed twice/);
  });

  it("linked origins vote once: leave-out, m, the t degrees of freedom and the thresholds count groups", () => {
    // B and D linked as one author "BD": units A (2/3), BD (B1 D1 D2: 2/3), C (1/3); p = 5/9; m = 3.
    // nKish = 9 / (1/3 + 1/3 + 1/3) = 9; s^2 = ((1/9)^2 + (1/9)^2 + (2/9)^2) / 2 = 3/81; v = 1/81;
    // p(1-p)/v = (20/81)/(1/81) = 20 > 9: nEff 9; df 2.
    const c = sample({ B: { group: "BD" }, D: { group: "BD" } });
    const s = proportion(buildIndex(c, small), KEY, S);
    expect(s.sample).toEqual({ designs: 9, origins: 3, originNames: 4 });
    expect(s.counts.origins).toBe(3);
    near(fig(s).estimate, 5 / 9, 1e-12);
    near(s.essUsed, 9, 1e-12);
    const want = kgOracle(5 / 9, 9, 2, 0.95);
    near(fig(s).intervalAllOrigins[0], want[0], 1e-8);
    near(fig(s).intervalAllOrigins[1], want[1], 1e-8);
    expect(s.settings.linkedOrigins).toBe(true);
    expect(s.wording).toContain("Origins linked as one author count as one.");
    expect(s.wording).toContain("3 of 3 origins (4 origin names, linked as one author where known) use it at all");
    // The union is over leaving out each group: B and D leave together (units A 2/3, C 1/3 remain: p 1/2).
    const o = proportionOracle([{ name: "A", n: 3, k: 2 }, { name: "BD", n: 3, k: 2 }, { name: "C", n: 3, k: 1 }], 0.95);
    near(fig(s).interval[0], o.interval[0], 1e-8);
    near(fig(s).interval[1], o.interval[1], 1e-8);
    expect(o.cands.find((x) => x.name === "BD")!.est).toBeCloseTo(0.5, 12);
    expect(fig(s).mostInfluential).toMatchObject({ origin: "C", designs: 3 });
    // Four origin names but three groups: below a 4-origin threshold.
    const t4 = proportion(buildIndex(c, { thresholds: { minDesigns: 4, minOrigins: 4 } }), KEY, S);
    expect(t4.figure.verdict).toBe(TOO_FEW);
  });

  it("possiblyOneAuthor reports shared parts, shared files and pairs that hold a key in every one of many designs; never merges", () => {
    const designs: CollectedDesign[] = [];
    const sightings: Sighting[] = [];
    const add = (design: string, origin: string, key: string, part: string, item?: string) => {
      if (!designs.some((d) => d.design === design)) designs.push({ design, origin, stratum: S, routes: [browse] });
      sightings.push({ key, part, design, origin, route: browse, stratum: S, ...(item ? { item } : {}) });
    };
    add("p1", "P", KEY, "shape-1");
    add("q1", "Q", KEY, "shape-1"); // P and Q share a part
    add("r1", "R", KEY, "r1/p", "bracket.step");
    add("t1", "T", KEY, "t1/p", "bracket.step"); // R and T share a file
    for (const o of ["S1", "S2", "S3", "S4"]) add(`${o}d`, o, KEY, "std-washer"); // shared by 4 origins: a standard part
    for (let i = 0; i < 21; i++) {
      add(`u${i}`, "U", OTHER_KEY, `u${i}/p`);
      add(`v${i}`, "V", OTHER_KEY, `v${i}/p`);
      add(`w${i}`, "W", OTHER_KEY, `w${i}/p`);
    }
    designs.push({ design: "w-extra", origin: "W", stratum: S, routes: [browse] }); // W: 21 of 22 designs
    for (let i = 0; i < 20; i++) add(`y${i}`, "Y", OTHER_KEY, `y${i}/p`); // Y: 20 designs, not more than 20
    const origins = [...new Set(designs.map((d) => d.origin))].map((origin) => ({ origin, entry: browse }));
    const links = possiblyOneAuthor({ origins, designs, sightings });
    expect(links).toEqual([
      { a: "P", b: "Q", reason: "shared part", evidence: "shape-1", count: 1 },
      { a: "R", b: "T", reason: "shared file", evidence: "bracket.step", count: 1 },
      { a: "U", b: "V", reason: "both hold a key in every design", evidence: OTHER_KEY, count: 1 },
    ]);
    // Reporting does not link: the index still counts P and Q as two.
    expect(buildIndex({ origins, designs, sightings }).linkedOrigins).toBe(false);
  });
});

describe("influence, wording and order", () => {
  // Units of two designs each with shares z; the key is in the first round(2 z) designs.
  const units = (zs: Record<string, number>, size = 2): Collection => {
    const designs: CollectedDesign[] = [];
    const sightings: Sighting[] = [];
    for (const [o, z] of Object.entries(zs)) {
      for (let i = 0; i < size; i++) {
        designs.push({ design: `${o}/${i}`, origin: o, stratum: S, routes: [browse] });
        if (i < Math.round(z * size)) sightings.push({ key: KEY, part: `${o}/${i}/p`, design: `${o}/${i}`, origin: o, route: browse, stratum: S, value: 1 + i });
      }
    }
    return { origins: Object.keys(zs).map((origin) => ({ origin, entry: browse })), designs, sightings };
  };

  it("ties in the move of the estimate are broken by the interval ends, then size, then name", () => {
    // z: Zeta 1, Alpha 0, M1 1/2, M2 1/2; p 1/2. Leaving Zeta or Alpha out moves p by 1/6 either way, and the two
    // intervals are mirror images (every unit has 2 designs), so the interval ends tie too; the name decides: Alpha.
    const s = proportion(buildIndex(units({ Zeta: 1, Alpha: 0, M1: 0.5, M2: 0.5 }), small), KEY, S);
    expect(fig(s).mostInfluential).toMatchObject({ origin: "Alpha", designs: 2 });
    near(fig(s).mostInfluential!.estimateWithout, 2 / 3, 1e-12);
    // Same shares, but Zeta has 4 designs: leaving Zeta out leaves a smaller Kish size, so its interval moves further.
    const c = units({ Alpha: 0, M1: 0.5, M2: 0.5 });
    const z4 = units({ Zeta: 1 }, 4);
    const s2 = proportion(buildIndex({ origins: [...c.origins, ...z4.origins], designs: [...c.designs, ...z4.designs], sightings: [...c.sightings, ...z4.sightings] }, small), KEY, S);
    const f2 = fig(s2);
    const iv = f2.intervalAllOrigins;
    const without = (o: string) => fig(proportion(buildIndex({ origins: [...c.origins, ...z4.origins].filter((x) => x.origin !== o), designs: [...c.designs, ...z4.designs].filter((x) => x.origin !== o), sightings: [...c.sightings, ...z4.sightings].filter((x) => x.origin !== o) }, small), KEY, S)).intervalAllOrigins;
    const move = (w: [number, number]) => Math.max(Math.abs(w[0] - iv[0]), Math.abs(w[1] - iv[1]));
    const winner = move(without("Zeta")) > move(without("Alpha")) ? "Zeta" : "Alpha";
    expect(move(without("Zeta"))).not.toBeCloseTo(move(without("Alpha")), 6);
    expect(f2.mostInfluential!.origin).toBe(winner);
  });

  it("no influence line when no origin moves the estimate", () => {
    const s = proportion(buildIndex(units({ A: 0.5, B: 0.5, C: 0.5, D: 0.5 }), small), KEY, S);
    expect(fig(s).mostInfluential).toBeUndefined();
    expect(s.wording).not.toContain("most influential");
    expect(statRows(s)[0]).toMatchObject({ influentialOrigin: null, estimateWithout: null });
  });

  it("wording at zero share", () => {
    // No design has the key: estimate 0, nEff = m = 4, lower end 0; no origin moves it.
    const s = proportion(buildIndex(units({ A: 0, B: 0, C: 0, D: 0 }), small), KEY, S);
    const f = fig(s);
    expect(f.estimate).toBe(0);
    expect(f.interval[0]).toBe(0);
    near(f.intervalAllOrigins[1], kgOracle(0, 4, 3, 0.95)[1], 1e-8);
    expect(s.wording).toContain("on average an origin has it in 0.0% of its designs");
    expect(s.wording).toContain("0 of 4 origins use it at all, in 0 of 8 designs");
    expect(s.wording).not.toContain("most influential");
    // A share below 1% is written with two decimals.
    const r = proportion(buildIndex(units({ ...Object.fromEntries(Array.from({ length: 199 }, (_, i) => [`o${i}`, 0])), hit: 1 }, 1)), KEY, S);
    expect(r.wording).toContain("on average an origin has it in 0.50% of its designs");
  });

  it("a level other than 0.95", () => {
    const s95 = proportion(buildIndex(sample(), small), KEY, S);
    const s90 = proportion(buildIndex(sample(), { ...small, level: 0.9 }), KEY, S);
    const f = fig(s90);
    expect(f.level).toBe(0.9);
    expect(s90.settings.level).toBe(0.9);
    expect(s90.wording).toContain("(90% interval");
    const want = kgOracle(5 / 8, 96 / 13, 3, 0.9);
    near(f.intervalAllOrigins[0], want[0], 1e-8);
    near(f.intervalAllOrigins[1], want[1], 1e-8);
    expect(f.interval[1] - f.interval[0]).toBeLessThan(fig(s95).interval[1] - fig(s95).interval[0]);
    expect(statRows(s90)[0].level).toBe(0.9);
  });

  it("results do not depend on the order of the input rows", () => {
    const c = sample();
    const r = makeRng(5);
    const shuffle = <T>(xs: T[]) => {
      const a = [...xs];
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    };
    for (let k = 0; k < 5; k++) {
      const d = { origins: shuffle(c.origins), designs: shuffle(c.designs), sightings: shuffle(c.sightings) };
      expect(proportion(buildIndex(d, small), KEY, S)).toEqual(proportion(buildIndex(c, small), KEY, S));
      expect(percentile(buildIndex(d, small), KEY, S, [0.1, 0.5, 0.9])).toEqual(percentile(buildIndex(c, small), KEY, S, [0.1, 0.5, 0.9]));
    }
    // A repost tie (two files with the same count, different values) is broken by file id, not by input order.
    const tie: Collection = {
      origins: [{ origin: "A", entry: browse }],
      designs: [{ design: "d", origin: "A", stratum: S, routes: [browse] }],
      sightings: [
        { key: KEY, part: "d/p", design: "d", origin: "A", route: browse, stratum: S, value: 2, item: "z.stl" },
        { key: KEY, part: "d/p", design: "d", origin: "A", route: browse, stratum: S, value: 1, item: "a.step" },
      ],
    };
    const v = (x: Collection) => buildIndex(x).designs[0].byKey.get(KEY)!.values;
    expect(v(tie)).toEqual([1]);
    expect(v({ ...tie, sightings: [...tie.sightings].reverse() })).toEqual([1]);
  });
});

describe("percentiles across designs", () => {
  const idx = buildIndex(sample(), small);

  it("values summarised within the design first, then origin-weighted percentiles", () => {
    // Per design: A1 median 3.0 (of 200), A2 2.1, B1 1.0, H1 4.5, D1 2.5. Weights: A has two designs with the key,
    // 1/2 each; B, C (H1), D one each. Sorted: 1.0 (1), 2.1 (1/2), 2.5 (1), 3.0 (1/2), 4.5 (1); total 4.
    // q 0.1 target 0.4 -> 1.0; q 0.5 target 2: cumulative 1, 1.5, 2.5 -> 2.5; q 0.9 target 3.6 -> 4.5.
    // Woodruff at the median 2.5: shares <= 2.5 per origin A 1/2, B 1, C 0, D 1; mean 0.625; s^2 0.229167;
    // v 0.0572917; q(1-q)/v = 48/11 < Kish 16/3.5: nEff = 48/11. h = 3.182446 sqrt(0.25 / (48/11)) = 0.7617: q - h < 0
    // and q + h > 1, so the interval is the whole range [1.0, 4.5].
    const p = percentile(idx, KEY, S, [0.1, 0.5, 0.9]);
    expect(p.figure.verdict).toBe("estimate");
    if (p.figure.verdict !== "estimate") return;
    expect(p.figure.points.map((x) => est(x).estimate)).toEqual([1.0, 2.5, 4.5]);
    expect(est(p.figure.points[1]).interval).toEqual([1.0, 4.5]);
    near(est(p.figure.points[1]).essUsed, 48 / 11, 1e-9);
    // Medians without each origin (target 1.5 of 3): without A 2.5, B 2.5, C 2.1, D 2.1. C and D tie on the move (0.4);
    // without C the values are 1.0 2.1 2.5 3.0 and the interval (df 1) is the whole range [1.0, 3.0], an upper end 1.5
    // lower; without D it stays [1.0, 4.5]. The interval ends break the tie: C.
    expect(est(p.figure.points[1]).mostInfluential).toMatchObject({ origin: "C", designs: 1, estimateWithout: 2.1, intervalWithout: [1, 3] });
    expect(p.wording).toContain("the interval allows for any one origin, as recorded, being unrepresentative, not for several");
    expect(p.wording).toContain("The most influential origin (1 design) moves the 50th percentile from 2.500 to 2.100.");
    near(p.essUsed, 48 / 11, 1e-9);
    near(p.essKish, 16 / 3.5, 1e-12);
    expect(p.counts).toEqual({ sightings: 206, parts: 5, designs: 5, origins: 4 });
  });

  it("a tail percentile needs min(q, 1 - q) x origins >= 2.5 by default", () => {
    // Four origins: the median needs 2.5 / 0.5 = 5 origins and the 10th percentile 2.5 / 0.1 = 25.
    const p = percentile(buildIndex(sample(), { thresholds: { minDesigns: 4, minOrigins: 2 } }), KEY, S, [0.1, 0.5]);
    if (p.figure.verdict !== "estimate") throw new Error("expected an estimate");
    expect(p.figure.points).toEqual([{ q: 0.1, verdict: TOO_FEW, needOrigins: 25 }, { q: 0.5, verdict: TOO_FEW, needOrigins: 5 }]);
    expect(p.wording).toContain("10th percentile too few independent sightings (needs 25 origins)");
    expect(statRows(p).map((r) => r.estimate)).toEqual([null, null]);
  });

  it("the number per design is a statistic of its own", () => {
    // Sightings per design: A1 200, A2 2 (folded), B1 1, H1 2, D1 1; weights 1/2, 1/2, 1, 1, 1.
    // Sorted 1 (B), 1 (D), 2 (A2, 1/2), 2 (H1), 200 (A1, 1/2). q 0.5 target 2 -> 1; q 0.9 target 3.6 -> 200.
    const p = percentile(idx, KEY, S, [0.5, 0.9], { of: "perDesign" });
    if (p.figure.verdict !== "estimate") throw new Error("expected an estimate");
    expect(p.figure.points.map((x) => est(x).estimate)).toEqual([1, 200]);
    expect(statRows(p).map((r) => [r.statistic, r.q])).toEqual([["perDesign", 0.5], ["perDesign", 0.9]]);
  });

  it("all values equal: said in words, not as a zero-width interval", () => {
    const c = sample();
    const same = { ...c, sightings: c.sightings.map((s) => ({ ...s, value: 2 })) };
    const p = percentile(buildIndex(same, small), KEY, S, [0.5]);
    expect(p.wording).toContain("all collected values equal 2.000");
    expect(p.wording).not.toContain("2.000 (2.000 to 2.000)");
    expect(() => percentile(idx, KEY, S, [])).toThrow(/at least one q/);
  });

  it("the bootstrap over origins is deterministic for a seed and labelled not robust", () => {
    const a = percentile(idx, KEY, S, [0.5], { method: "bootstrap-origins", resamples: 200, seed: 7 });
    const b = percentile(idx, KEY, S, [0.5], { method: "bootstrap-origins", resamples: 200, seed: 7 });
    expect(a).toEqual(b);
    expect(a.wording).toContain("not widened for an unrepresentative origin and known to be too narrow at the 10th and 90th percentiles");
    expect(statRows(a)[0]).toMatchObject({ intervalMethod: "bootstrap-origins", robustTo: "none" });
    if (a.figure.verdict !== "estimate") throw new Error("expected an estimate");
    const [lo, hi] = est(a.figure.points[0]).interval;
    expect([1.0, 2.1, 2.5, 3.0, 4.5]).toContain(lo);
    expect([1.0, 2.1, 2.5, 3.0, 4.5]).toContain(hi);
    expect(lo).toBeLessThanOrEqual(2.5);
    expect(hi).toBeGreaterThanOrEqual(2.5);
  });
});

describe("rows describe themselves", () => {
  const idx = buildIndex(sample(), small);
  it("proportion row: settings, method, robustness, entry rule and the all-origins interval", () => {
    const st = proportion(idx, KEY, S);
    const [r] = statRows(st);
    const f = fig(st);
    expect(r).toMatchObject({
      statistic: "proportion", q: 0, level: 0.95, intervalMethod: "korn-graubard", robustTo: "one origin",
      minDesigns: 4, minOrigins: 2, minOriginsPerTail: 0.4, excludeSearchedForOtherKeys: true, linkedOrigins: false,
      entryHandling: counts.ENTRY_HANDLING, sampleDesigns: 9, sampleOrigins: 4, sampleOriginNames: 4,
      lo: f.interval[0], hi: f.interval[1], loAllOrigins: f.intervalAllOrigins[0], hiAllOrigins: f.intervalAllOrigins[1],
      influentialOrigin: "B", influentialDesigns: 1, estimateWithout: 0.5,
    });
    near(r.essUsed!, 96 / 13, 1e-12);
  });
  it("percentile rows: each carries its own effective size", () => {
    const p = percentile(idx, KEY, S, [0.1, 0.5, 0.9]);
    const rows = statRows(p);
    if (p.figure.verdict !== "estimate") throw new Error("expected an estimate");
    expect(rows.map((r) => r.essUsed)).toEqual(p.figure.points.map((x) => est(x).essUsed));
    expect(new Set(rows.map((r) => r.essUsed)).size).toBeGreaterThan(1);
    expect(rows.every((r) => r.intervalMethod === "woodruff" && r.robustTo === "one origin")).toBe(true);
  });
  it("a percentile with too few sightings writes one row per q", () => {
    const p = percentile(buildIndex(sample()), KEY, S, [0.1, 0.5, 0.9]);
    expect(p.figure.verdict).toBe(TOO_FEW);
    expect(statRows(p).map((r) => [r.q, r.verdict, r.estimate, r.essUsed])).toEqual([[0.1, TOO_FEW, null, null], [0.5, TOO_FEW, null, null], [0.9, TOO_FEW, null, null]]);
    expect(statRows(p)[0]).toMatchObject({ minDesigns: 30, minOrigins: 10, minOriginsPerTail: 2.5 });
  });
});

// ---- Seeded collections checked against independent implementations ----

/** A seeded collection of m units (some of two linked origin names), each with 1 to 7 designs. Returns the truth the
 * oracle needs: per unit, its name, designs and designs with the key, and per design with the key its value. */
function seeded(seed: number, m: number, style: number) {
  const r = makeRng(seed);
  const origins: CollectedOrigin[] = [];
  const designs: CollectedDesign[] = [];
  const sightings: Sighting[] = [];
  const units: { name: string; n: number; k: number; vals: number[] }[] = [];
  for (let u = 0; u < m; u++) {
    const linked = style !== 0 && u % 5 === 1;
    const name = `u${String(u).padStart(3, "0")}`;
    const names = linked ? [`${name}a`, `${name}b`] : [name];
    for (const o of names) origins.push({ origin: o, entry: browse, ...(linked ? { group: name } : {}) });
    // style 0: shares near all-or-nothing (rare key); 1: shares spread; 2: many designs, a few units hold the key
    const n = style === 2 ? 2 + Math.floor(r() * 10) : 1 + Math.floor(r() * 7);
    const po = style === 0 ? (r() < 0.12 ? 1 : 0) : style === 1 ? r() : r() < 0.3 ? r() : 0;
    const unit = { name, n, k: 0, vals: [] as number[] };
    for (let i = 0; i < n; i++) {
      const origin = names[i % names.length];
      const design = `${name}/d${i}`;
      designs.push({ design, origin, stratum: S, routes: [browse] });
      if (r() < po) {
        const value = 1 + 3 * r() + (u % 3);
        unit.k++;
        unit.vals.push(value);
        sightings.push({ key: KEY, part: `${design}/p`, design, origin, route: browse, stratum: S, value, item: `${design}.step` });
      }
    }
    units.push(unit);
  }
  return { collection: { origins, designs, sightings }, units };
}

/** The proportion figure from first principles, on the units as generated. */
function proportionOracle(units: { name: string; n: number; k: number }[], level: number) {
  const fit = (us: typeof units) => {
    const m = us.length;
    const z = us.map((u) => u.k / u.n);
    const p = z.reduce((a, b) => a + b, 0) / m;
    const s2 = z.reduce((a, b) => a + (b - p) ** 2, 0) / (m - 1);
    const v = s2 / m;
    const kish = (m * m) / us.reduce((a, u) => a + 1 / u.n, 0);
    const nEff = p <= 0 || p >= 1 || !(v > 1e-15) ? m : Math.min(kish, (p * (1 - p)) / v);
    return { p, nEff, iv: kgOracle(p, nEff, m - 1, level) };
  };
  const all = fit(units);
  const iv: [number, number] = [...all.iv];
  const cands = units.map((u, j) => {
    const r = fit(units.filter((_, i) => i !== j));
    iv[0] = Math.min(iv[0], r.iv[0]);
    iv[1] = Math.max(iv[1], r.iv[1]);
    const e = Math.max(Math.abs(r.iv[0] - all.iv[0]), Math.abs(r.iv[1] - all.iv[1]));
    return { name: u.name, n: u.n, d: Math.abs(r.p - all.p), e, est: r.p };
  });
  const tie = (x: number, y: number) => Math.abs(x - y) <= 1e-12;
  cands.sort((a, b) => (!tie(a.d, b.d) ? b.d - a.d : !tie(a.e, b.e) ? b.e - a.e : b.n - a.n || (a.name < b.name ? -1 : 1)));
  return { ...all, interval: iv, influential: cands[0].d > 1e-12 ? cands[0] : undefined, cands };
}

describe("proportion against an independent oracle (seeded)", () => {
  it("estimate, effective size, all-origins interval, union and most influential origin on 24 collections", () => {
    // Fails if: the union is dropped; t has m instead of m - 1 degrees of freedom; the normal quantile replaces t; the
    // plain design share replaces the origin average; nEff is the Kish size only; groups are not one unit; no
    // influential origin is given.
    let deffSeen = 0;
    for (let k = 0; k < 24; k++) {
      const m = 8 + ((k * 7) % 30);
      const level = k % 4 === 3 ? 0.9 : 0.95;
      const { collection, units } = seeded(1000 + k, m, k % 3);
      const st = proportion(buildIndex(collection, { thresholds: { minDesigns: 8, minOrigins: 8 }, level }), KEY, S);
      const o = proportionOracle(units, level);
      const f = fig(st);
      near(f.estimate, o.p, 1e-12);
      near(st.essUsed, o.nEff, 1e-9);
      if (st.essUsed < st.essKish - 1e-6) deffSeen++;
      near(f.intervalAllOrigins[0], o.iv[0], 1e-7);
      near(f.intervalAllOrigins[1], o.iv[1], 1e-7);
      near(f.interval[0], o.interval[0], 1e-7);
      near(f.interval[1], o.interval[1], 1e-7);
      if (o.influential) {
        // On an exact tie of move and interval effect the size and name decide, as in the oracle.
        expect(f.mostInfluential?.origin).toBe(o.influential.name);
        near(f.mostInfluential!.estimateWithout, o.influential.est, 1e-12);
      } else expect(f.mostInfluential).toBeUndefined();
    }
    expect(deffSeen).toBeGreaterThan(5);
  });
});

/** Woodruff intervals by brute force on the units left in, the plain way: sort, accumulate, count. sorted is every
 * item in value order; out is the unit left out (-1: none). */
function woodruffNaive(sorted: { v: number; u: number }[], out: number, qs: readonly number[], level: number) {
  const items = sorted.filter((x) => x.u !== out);
  const size = new Map<number, number>();
  for (const it of items) size.set(it.u, (size.get(it.u) ?? 0) + 1);
  const m = size.size;
  const cum = new Float64Array(items.length);
  let c = 0;
  items.forEach((it, i) => (cum[i] = c += 1 / size.get(it.u)!));
  const total = c;
  const first = (pred: (x: number) => boolean) => {
    for (let i = 0; i < items.length; i++) if (pred(cum[i])) return items[i].v;
    return items[items.length - 1].v;
  };
  const kish = (m * m) / [...size.values()].reduce((a, n) => a + 1 / n, 0);
  // The t quantile here is the library's; it is checked against the oracle above.
  const t = tQuantile((1 + level) / 2, m - 1);
  return qs.map((q) => {
    const est = first((x) => x >= q * total * (1 - 1e-12));
    const below = new Map<number, number>();
    for (const it of items) if (it.v <= est) below.set(it.u, (below.get(it.u) ?? 0) + 1);
    const z = [...size.keys()].map((u) => (below.get(u) ?? 0) / size.get(u)!);
    const mean = z.reduce((a, b) => a + b, 0) / m;
    const v = z.reduce((a, b) => a + (b - mean) ** 2, 0) / (m - 1) / m;
    const n = !(v > 0) ? m : Math.min(kish, (q * (1 - q)) / v);
    const h = t * Math.sqrt((q * (1 - q)) / n);
    const lo = q - h > 0 ? first((x) => x >= (q - h) * total * (1 - 1e-12)) : items[0].v;
    const hi = q + h < 1 ? first((x) => x > (q + h) * total * (1 + 1e-12)) : items[items.length - 1].v;
    return { est, iv: [lo, hi] as [number, number] };
  });
}

describe("percentile union is exact at every number of origins", () => {
  it("matches a brute-force union over every leave-one-origin-out interval on 50 collections of 201 to 600 origins and 20 of 10 to 60", () => {
    // Fails if the union is dropped, or if any shortcut leaves out only some origins.
    const qs = [0.1, 0.5, 0.9];
    let widened = 0;
    for (let k = 0; k < 70; k++) {
      const m = k < 50 ? 201 + ((k * 97) % 400) : 10 + ((k * 13) % 51);
      const r = makeRng(4242 + k);
      const origins: CollectedOrigin[] = [];
      const designs: CollectedDesign[] = [];
      const sightings: Sighting[] = [];
      const items: { v: number; u: number }[] = [];
      for (let u = 0; u < m; u++) {
        const o = `o${u}`;
        origins.push({ origin: o, entry: browse });
        const n = 1 + Math.floor(r() * (r() < 0.05 ? 25 : 4));
        const shift = r() < 0.03 ? 5 : 0; // a few origins far out on one side
        for (let i = 0; i < n; i++) {
          const v = shift + r() * 2 + (u % 7) * 0.1;
          designs.push({ design: `${o}/${i}`, origin: o, stratum: S, routes: [browse] });
          sightings.push({ key: KEY, part: `${o}/${i}/p`, design: `${o}/${i}`, origin: o, route: browse, stratum: S, value: v });
          items.push({ v, u });
        }
      }
      const p = percentile(buildIndex({ origins, designs, sightings }, { thresholds: { minDesigns: 10, minOrigins: 10 } }), KEY, S, qs);
      if (p.figure.verdict !== "estimate") throw new Error("expected an estimate");
      const sorted = [...items].sort((x, y) => x.v - y.v);
      const all = woodruffNaive(sorted, -1, qs, 0.95);
      const union = all.map((x) => [...x.iv] as [number, number]);
      for (let u = 0; u < m; u++) {
        woodruffNaive(sorted, u, qs, 0.95).forEach((w, qi) => {
          union[qi][0] = Math.min(union[qi][0], w.iv[0]);
          union[qi][1] = Math.max(union[qi][1], w.iv[1]);
        });
      }
      qs.forEach((q, qi) => {
        const pt = p.figure.verdict === "estimate" ? p.figure.points[qi] : undefined;
        if (!pt || pt.verdict !== "estimate") {
          expect(Math.min(q, 1 - q) * m).toBeLessThan(2.5);
          return;
        }
        expect(pt.estimate).toBe(all[qi].est);
        expect(pt.intervalAllOrigins).toEqual(all[qi].iv);
        expect(pt.interval).toEqual(union[qi]);
        if (union[qi][0] < all[qi].iv[0] || union[qi][1] > all[qi].iv[1]) widened++;
      });
    }
    expect(widened).toBeGreaterThan(20);
  });
});

describe("rates need one frame", () => {
  it("computes a rate only when both counts come from the same declared frame", () => {
    // 14 of 200 independent exposed parts, Clopper-Pearson: [Beta^-1(0.025; 14, 187), Beta^-1(0.975; 15, 186)]
    // = [0.038796, 0.114660] (independent oracle).
    const r = rate({ count: 14, frame: "shop-log-2026", what: "failure records" }, { count: 200, frame: "shop-log-2026", what: "parts exposed" });
    expect(r.verdict).toBe("rate");
    if (r.verdict !== "rate") return;
    near(r.rate, 0.07, 1e-12);
    near(r.interval[0], 0.038796, 2e-6);
    near(r.interval[1], 0.11466, 2e-6);
    near(r.interval[0], betaInv(0.025, 14, 187), 1e-9);
    near(r.interval[1], betaInv(0.975, 15, 186), 1e-9);
  });
  it("refuses otherwise and returns the bare count with that wording", () => {
    const r = rate({ count: 14, frame: "forum-posts", what: "failure records" }, { count: 200, frame: "collection", what: "parts exposed" });
    expect(r).toMatchObject({ verdict: "count only", count: 14 });
    expect(r.wording).toBe("Seen in 14 failure records. No rate: the failure records and the parts exposed are not declared to come from the same frame.");
    expect(rate({ count: 14, frame: "", what: "failure records" }, { count: 200, frame: "", what: "parts" }).verdict).toBe("count only");
    expect(rate({ count: 14, frame: "f", what: "failure records" }, { count: 10, frame: "f", what: "parts" }).verdict).toBe("count only");
  });
});

describe("inputs and the boundary with rules", () => {
  it("derives the design table from sightings and refuses a design with two origins", () => {
    const s = sample();
    const d = designsFromSightings(s.sightings);
    expect(d.find((x) => x.design === "H1")!.routes).toEqual([searchKey]);
    expect(d.find((x) => x.design === "R1")!.ownerDerived).toBe(true);
    const bad = [...s.sightings, { ...s.sightings[0], origin: "Z" }];
    expect(() => designsFromSightings(bad)).toThrow(/two origins/);
    expect(() => buildIndex({ origins: s.origins, designs: [], sightings: s.sightings })).toThrow(/not in the design table/);
  });

  it("frequency is common, never good: nothing exported maps a count to a status or grade", () => {
    const names = Object.keys(counts);
    for (const n of names) expect(n).not.toMatch(/grade|status|good|verif|pass|rule|severity|approve/i);
    const idx = buildIndex(sample(), small);
    for (const w of [proportion(idx, KEY, S).wording, percentile(idx, KEY, S, [0.5]).wording, ownerCount(idx, KEY).wording]) {
      expect(w).not.toMatch(/\bgood\b|\bbad\b|recommend|verified|grade|status|correct/i);
    }
  });
});
