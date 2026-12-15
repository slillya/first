// Seen-before counts (plan 9.8): small cases whose numbers are derived by hand in the comments.
import { describe, expect, it } from "vitest";
import * as counts from "../src/counts";
import {
  TOO_FEW, buildIndex, designsFromSightings, kishEss, median, normalQuantile, ownerCount, percentile, proportion, rate,
  statRows, stratumCode, tQuantile, weightedQuantile, wilson,
  type CollectedDesign, type Route, type Sighting, type Stratum,
} from "../src/counts";

const near = (a: number, b: number, abs: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(abs);
const KEY = "thread-internal/UNC/0.250-20";
const OTHER_KEY = "thread-internal/metric/M6x1";
const S: Stratum = { sourceClass: "hobby", process: "cnc-router", domain: "furniture", unitSystem: "inch", decade: "2010s" };
const S2: Stratum = { ...S, sourceClass: "industry", unitSystem: "metric" };
const browse: Route = { kind: "browse" };
const searchKey: Route = { kind: "search", searchedKey: KEY };

describe("numerical pieces", () => {
  it("normal and t quantiles from closed forms", () => {
    // df 1 (Cauchy): t = tan(pi (p - 1/2)) = tan(0.475 pi) = 12.7062. df 2: t = (2p - 1) / sqrt(2 p (1 - p))
    // = 0.95 / sqrt(0.04875) = 4.30265. df 3: F(t) = 1/2 + (t / (sqrt3 (1 + t^2/3)) + atan(t / sqrt3)) / pi = 0.975 at 3.182446.
    near(tQuantile(0.975, 1), Math.tan(0.475 * Math.PI), 1e-6);
    near(tQuantile(0.975, 2), 0.95 / Math.sqrt(0.04875), 1e-7);
    near(tQuantile(0.975, 3), 3.182446305, 1e-6);
    near(normalQuantile(0.975), 1.959963985, 1e-7);
    near(tQuantile(0.975, 1e7), 1.959963985, 1e-7);
  });

  it("Wilson score interval", () => {
    // p 0.5, n 10, c 1.96: c^2/n = 0.38416; centre (0.5 + 0.19208) / 1.38416 = 0.5;
    // half 1.96 sqrt(0.025 + 0.38416/40) / 1.38416 = 1.96 x 0.186021 / 1.38416 = 0.263410.
    const [lo, hi] = wilson(0.5, 10, 1.96);
    near(lo, 0.236590, 2e-6);
    near(hi, 0.763410, 2e-6);
    // p 0, n 20, c 2: c^2/n = 0.2; centre 0.1 / 1.2; half 2 sqrt(0.2/80) / 1.2 = 0.1 / 1.2: [0, 1/6], never empty at 0.
    const [a, b] = wilson(0, 20, 2);
    near(a, 0, 1e-12);
    near(b, 1 / 6, 1e-12);
  });

  it("Kish effective sample size of origin weights", () => {
    // one origin with 1 design, one with 2, one with 3: weights 1, 1/2, 1/2, 1/3, 1/3, 1/3; sum 3, sum of squares
    // 1 + 1/2 + 1/3 = 11/6; ESS = 9 / (11/6) = 54/11 = 4.909.
    near(kishEss([1, 0.5, 0.5, 1 / 3, 1 / 3, 1 / 3]), 54 / 11, 1e-12);
  });

  it("weighted percentile is the inverse of the weighted distribution function", () => {
    // values 1 2 3 4, weights 0.5 0.5 1 2 (total 4). q 0.5: target 2, cumulative 0.5 1 2 -> 3.
    // q 0.9: target 3.6 -> 4. q 0.1: target 0.4 -> 1. Equal weights, q 0.5: target 2 of 4 -> 2.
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
//   E1 (origin E): 3 holes, found only by searching for the key           -> left out, searched for this key.
//   F1 (origin F): 1 hole, found only by searching for another key       -> left out, searched for other keys.
//   G1 (origin vendor): 1 hole, a catalogue entry                         -> left out, catalogue (listed as standard).
//   O1, O2 (origin owner, registry): O1 2 holes, O2 none; R1 (origin site) 2 holes, browsed but changed from O1
//                                                                         -> left out, owner's stratum only.
//   X1 (origin X, other stratum): 1 hole                                  -> outside the stratum asked for.
function sample(): { designs: CollectedDesign[]; sightings: Sighting[] } {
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
  add("F1", "F", [{ kind: "search", searchedKey: OTHER_KEY }], [9]);
  add("G1", "vendor", [{ kind: "catalogue" }], [2]);
  add("O1", "owner", [{ kind: "owner-registry" }], [1.5, 1.5]);
  add("O2", "owner", [{ kind: "owner-registry" }], []);
  add("R1", "site", [browse], [1.5, 1.6], { ownerDerived: true });
  add("X1", "X", [browse], [7], { stratum: S2 });
  return { designs, sightings };
}
const small = { thresholds: { minDesigns: 4, minOrigins: 2, minOriginsPerTail: 0.4 } };
const est = (pt: counts.PercentilePoint) => {
  if (pt.verdict !== "estimate") throw new Error(`expected an estimate at q ${pt.q}`);
  return pt;
};

describe("proportion: a design votes once, an origin votes once", () => {
  const idx = buildIndex(sample(), small);
  const st = proportion(idx, KEY, S);

  it("four counts after the exclusions, reposts folded", () => {
    // sightings: A1 200 + A2 2 (two files of 2 each, folded to the larger, 2) + B1 1 + H1 2 + D1 1 = 206.
    // parts A1, A2, B1, H1, D1 = 5; designs 5; origins A, B, C, D = 4. Sample: 9 designs from 4 origins.
    expect(st.counts).toEqual({ sightings: 206, parts: 5, designs: 5, origins: 4 });
    expect(st.sample).toEqual({ designs: 9, origins: 4 });
  });

  it("origin-weighted share, Kish size, corrected size and the interval", () => {
    // z: A 2/3, B 1, C 1/3 (H1 of C1 C2 H1), D 1/2. Estimate (2/3 + 1 + 1/3 + 1/2) / 4 = 5/8.
    // A plain share of designs would be 5/9 = 0.556; of sightings it is meaningless (A1 alone has 200).
    // Kish: weights 1/3 x3, 1, 1/3 x3, 1/2 x2; sum 4; squares 1/3 + 1 + 1/3 + 1/2 = 13/6; nKish = 16 / (13/6) = 96/13 = 7.385.
    // Between-origin: deviations from 5/8 are 1/24, 9/24, -7/24, -3/24; squares sum 140/576; s^2 = 140/1728;
    // v = s^2/4 = 35/1728. p (1 - p) / v = (15/64) / (35/1728) = 11.571 > nKish, so nEff = nKish = 96/13 (deff floored at 1).
    // t(0.975, 3) = 3.182446. Wilson(5/8, 96/13, 3.182446) = [0.177515, 0.927904].
    expect(st.figure.verdict).toBe("estimate");
    if (st.figure.verdict !== "estimate") return;
    near(st.figure.estimate, 5 / 8, 1e-12);
    near(st.essKish, 96 / 13, 1e-12);
    near(st.essUsed, 96 / 13, 1e-12);
    near(st.figure.intervalAllOrigins[0], 0.177515, 2e-6);
    near(st.figure.intervalAllOrigins[1], 0.927904, 2e-6);
  });

  it("the reported interval allows for any one origin being unrepresentative", () => {
    // Union with each origin left out (3 origins, t(0.975, 2) = 0.95 / sqrt(0.04875) = 4.302653; R = sum 1/n_o = 13/6).
    // Without B: z 2/3, 1/3, 1/2; p 1/2; s^2 = ((1/6)^2 + (1/6)^2 + 0) / 2 = 1/36; v = 1/108; p(1-p)/v = 27;
    //   nKish = 9 / (13/6 - 1) = 54/7 = 7.714 -> nEff 54/7; Wilson(1/2, 54/7, 4.302653) = [0.079921, 0.920079]  (lowest).
    // Without C: z 2/3, 1, 1/2; p 13/18 = 0.7222; v = 0.021605; p(1-p)/v = 9.286; nKish = 9 / (13/6 - 1/3) = 54/11 = 4.909
    //   -> nEff 54/11; Wilson = [0.111352, 0.981801]  (highest). Without A: [0.081071, 0.965506]; without D: [0.103254, 0.972020].
    // Union with the all-origins [0.177515, 0.927904]: [0.079921, 0.981801]. Most influential: B (1 design), 5/8 -> 1/2.
    if (st.figure.verdict !== "estimate") throw new Error("expected an estimate");
    near(st.figure.interval[0], 0.079921, 2e-6);
    near(st.figure.interval[1], 0.981801, 2e-6);
    expect(st.figure.mostInfluential).toEqual({ origin: "B", designs: 1, estimateWithout: 0.5 });
    expect(st.wording).toContain("wide enough for any one collected origin being unrepresentative, not for several");
    expect(st.wording).toContain("The most influential origin (1 designs) moves this figure from 0.625 to 0.500.");
  });

  it("the corrected size falls below Kish when an origin's designs are alike", () => {
    // Four origins of two designs each, two all-in and two all-out: z = 1, 1, 0, 0; p = 1/2.
    // nKish = 8 (weights all 1/2: 16 / (8/4)). s^2 = 4 (1/4) / 3 = 1/3; v = 1/12; p(1-p)/v = 3 < 8: nEff = 3.
    const designs: CollectedDesign[] = [];
    const sightings: Sighting[] = [];
    for (const [o, has] of [["P", true], ["Q", true], ["R", false], ["T", false]] as const) {
      for (const i of [1, 2]) {
        designs.push({ design: `${o}${i}`, origin: o, stratum: S, routes: [browse] });
        if (has) sightings.push({ key: KEY, part: `${o}${i}/p`, design: `${o}${i}`, origin: o, route: browse, stratum: S });
      }
    }
    const s = proportion(buildIndex({ designs, sightings }, small), KEY, S);
    near(s.essKish, 8, 1e-12);
    near(s.essUsed, 3, 1e-12);
  });

  it("each exclusion rule, counted as left out", () => {
    expect(st.excluded.searchedForThisKey).toEqual({ designs: 1, designsWithKey: 1, sightings: 3 });
    expect(st.excluded.searchedForOtherKeys).toEqual({ designs: 1, designsWithKey: 1, sightings: 1 });
    expect(st.excluded.catalogue).toEqual({ designs: 1, designsWithKey: 1, sightings: 1 });
    // O1 2 + R1 2 sightings; O2 has none.
    expect(st.excluded.owner).toEqual({ designs: 3, designsWithKey: 2, sightings: 4 });
    expect(st.listedInCatalogues).toBe(1);
    expect(st.wording).toContain("Left out: 1 designs found by searching for this key");
    expect(st.wording).toContain("exists as a standard size (not counted as use)");
  });

  it("the plan's minimum search rule keeps designs found by searching for other keys", () => {
    // F1 joins as origin F with z = 1: sample 10 designs from 5 origins.
    const s = proportion(buildIndex(sample(), { ...small, excludeSearchedForOtherKeys: false }), KEY, S);
    expect(s.excluded.searchedForOtherKeys.designs).toBe(0);
    expect(s.sample).toEqual({ designs: 10, origins: 5 });
    expect(s.excluded.searchedForThisKey.designs).toBe(1);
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
    // X1 (other stratum) joins: 10 designs from 5 origins.
    expect(pooled.pooledOver).toEqual(["sourceClass", "process", "domain", "unitSystem", "decade"]);
    expect(pooled.sample).toEqual({ designs: 10, origins: 5 });
    expect(pooled.wording).toContain("pooled over sourceClass, process, domain, unitSystem, decade");
    // Mix by origin weight: four hobby origins of 1/5 each, one industry origin of 1/5.
    near(pooled.mix.sourceClass!.hobby.weightShare, 0.8, 1e-12);
    near(pooled.mix.sourceClass!.industry.weightShare, 0.2, 1e-12);
    expect(pooled.mix.sourceClass!.hobby).toMatchObject({ designs: 9, origins: 4 });
    expect(stratumCode({ sourceClass: "hobby" })).toBe("hobby|*|*|*|*");
  });

  it("too few independent sightings below the starting thresholds of 30 designs from 10 origins", () => {
    const s = proportion(buildIndex(sample()), KEY, S);
    expect(s.figure).toEqual({ verdict: TOO_FEW, need: { minDesigns: 30, minOrigins: 10, minOriginsPerTail: 2.5 }, have: { designs: 9, origins: 4 } });
    expect(s.wording).toContain("too few independent sightings (9 designs from 4 origins");
    expect(s.wording).toContain("of what has been collected");
    expect(statRows(s)[0]).toMatchObject({ estimate: null, lo: null, hi: null, verdict: TOO_FEW, designs: 5, sightings: 206 });
  });
});

describe("percentiles across designs", () => {
  const idx = buildIndex(sample(), small);

  it("values summarised within the design first, then origin-weighted percentiles", () => {
    // Per design: A1 median 3.0 (of 200), A2 2.1, B1 1.0, H1 4.5, D1 2.5. Weights: A has two designs with the key,
    // 1/2 each; B, C (H1), D one each. Sorted: 1.0 (1), 2.1 (1/2), 2.5 (1), 3.0 (1/2), 4.5 (1); total 4.
    // q 0.1 target 0.4 -> 1.0; q 0.5 target 2: cumulative 1, 1.5, 2.5 -> 2.5; q 0.9 target 3.6 -> 4.5.
    // Woodruff at the median 2.5: shares <= 2.5 per origin A 1/2, B 1, C 0, D 1; mean (1/2 + 1 + 0 + 1)/4 = 0.625;
    // deviations -1/8, 3/8, -5/8, 3/8; squares sum 0.6875; s^2 0.229167; v 0.0572917; q(1-q)/v = 4.3636 = 48/11;
    // Kish of weights 1/2 1/2 1 1 1: 16 / 3.5 = 4.571; nEff = 48/11. Score region half width
    // h = 3.182446 sqrt(0.25 / (48/11)) = 3.182446 x 0.239357 = 0.7617: q - h < 0 and q + h > 1, so the interval runs
    // from the smallest value to the largest, [1.0, 4.5]: five designs from four origins say little about a median.
    const p = percentile(idx, KEY, S, [0.1, 0.5, 0.9]);
    expect(p.figure.verdict).toBe("estimate");
    if (p.figure.verdict !== "estimate") return;
    expect(p.figure.points.map((x) => est(x).estimate)).toEqual([1.0, 2.5, 4.5]);
    expect(est(p.figure.points[1]).interval).toEqual([1.0, 4.5]);
    // Leaving one origin out cannot widen [1.0, 4.5], the whole range. Medians without each origin (weights renormalised,
    // target 1.5 of 3): without A 2.5, without B 2.5, without C 2.1, without D 2.1; the first largest move is C's (H1 only).
    expect(est(p.figure.points[1]).mostInfluential).toEqual({ origin: "C", designs: 1, estimateWithout: 2.1 });
    expect(p.wording).toContain("each wide enough for any one collected origin being unrepresentative, not for several");
    near(p.essUsed, 48 / 11, 1e-9);
    near(p.essKish, 16 / 3.5, 1e-12);
    expect(p.counts).toEqual({ sightings: 206, parts: 5, designs: 5, origins: 4 });
    expect(p.wording).toContain("of what has been collected");
  });

  it("a tail percentile needs min(q, 1 - q) x origins >= 2.5 by default", () => {
    // Four origins: the median needs 2.5 / 0.5 = 5 origins and the 10th percentile 2.5 / 0.1 = 25; both are refused
    // here, while the figure as a whole passes the lowered 4-design, 2-origin thresholds.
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

  it("above 200 origins only the origins that move the interval ends most are left out, and the union still contains the all-origins interval", () => {
    // 250 origins of one design each, values 1..250. Leaving any one out moves the distribution function by at most
    // 1/249 anywhere, so the robust interval is at most one or two values wider than the all-origins one.
    const designs: CollectedDesign[] = [];
    const sightings: Sighting[] = [];
    for (let i = 1; i <= 250; i++) {
      designs.push({ design: `d${i}`, origin: `o${i}`, stratum: S, routes: [browse] });
      sightings.push({ key: KEY, part: `d${i}/p`, design: `d${i}`, origin: `o${i}`, route: browse, stratum: S, value: i });
    }
    const p = percentile(buildIndex({ designs, sightings }), KEY, S, [0.5]);
    if (p.figure.verdict !== "estimate") throw new Error("expected an estimate");
    const pt = est(p.figure.points[0]);
    expect(pt.estimate).toBe(125);
    expect(pt.interval[0]).toBeLessThanOrEqual(pt.intervalAllOrigins[0]);
    expect(pt.interval[1]).toBeGreaterThanOrEqual(pt.intervalAllOrigins[1]);
    expect(pt.intervalAllOrigins[0] - pt.interval[0]).toBeLessThanOrEqual(2);
    expect(pt.interval[1] - pt.intervalAllOrigins[1]).toBeLessThanOrEqual(2);
    expect(pt.mostInfluential!.designs).toBe(1);
  });

  it("the bootstrap over origins is deterministic for a seed", () => {
    const a = percentile(idx, KEY, S, [0.5], { method: "bootstrap-origins", resamples: 200, seed: 7 });
    const b = percentile(idx, KEY, S, [0.5], { method: "bootstrap-origins", resamples: 200, seed: 7 });
    expect(a).toEqual(b);
    expect(a.wording).toContain("not widened for an unrepresentative origin and known to be too narrow at the 10th and 90th percentiles");
    if (a.figure.verdict !== "estimate") throw new Error("expected an estimate");
    const [lo, hi] = est(a.figure.points[0]).interval;
    // Every resampled median is one of the five design values.
    expect([1.0, 2.1, 2.5, 3.0, 4.5]).toContain(lo);
    expect([1.0, 2.1, 2.5, 3.0, 4.5]).toContain(hi);
    expect(lo).toBeLessThanOrEqual(2.5);
    expect(hi).toBeGreaterThanOrEqual(2.5);
  });
});

describe("rates need one frame", () => {
  it("computes a rate only when both counts come from the same declared frame", () => {
    // 14 of 200, z = 1.959964: Wilson(0.07, 200, z) = [0.042152, 0.114055].
    const r = rate({ count: 14, frame: "shop-log-2026", what: "failure records" }, { count: 200, frame: "shop-log-2026", what: "parts exposed" });
    expect(r.verdict).toBe("rate");
    if (r.verdict !== "rate") return;
    near(r.rate, 0.07, 1e-12);
    near(r.interval[0], 0.042152, 2e-6);
    near(r.interval[1], 0.114055, 2e-6);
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
    expect(() => buildIndex({ designs: [], sightings: s.sightings })).toThrow(/not in the design table/);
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
