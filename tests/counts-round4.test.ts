// Seen-before counts, round 4: entry routes as a set, group ids that cannot be mistaken for origin names, reposts
// folded upstream, reviewed same-author links, and the wording fixes. Expected values are derived by hand in comments.
import { describe, expect, it } from "vitest";
import {
  ENTRY_HANDLING, TOO_FEW, buildIndex, designsFromSightings, percentile, possibleRepostSites, possiblyOneAuthor, proportion, rate, statRows,
  type CollectedOrigin, type Collection, type Route, type Stratum,
} from "../src/counts";

const S: Stratum = { sourceClass: "hobby", process: "p", domain: "d", unitSystem: "inch", decade: "2010s" };
const K = "k";
const browse: Route = { kind: "browse" };
const searchK: Route = { kind: "search", searchedKey: K };
const searchL: Route = { kind: "search", searchedKey: "l" };
const small = { thresholds: { minDesigns: 4, minOrigins: 3, minOriginsPerTail: 0.4 } };
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-12);
const est = (st: ReturnType<typeof proportion>) => {
  if (st.figure.verdict !== "estimate") throw new Error("expected an estimate");
  return st.figure;
};

/** n browsed origins o0..o(n-1), three designs each; origin o has the key in (o % 3) designs. */
function base(n: number, edit: { entries?: Record<string, Partial<CollectedOrigin>>; part?: (design: string) => string; value?: (o: number) => number | undefined } = {}): Collection {
  const origins: CollectedOrigin[] = [];
  const designs: Collection["designs"] = [];
  const sightings: Collection["sightings"] = [];
  for (let o = 0; o < n; o++) {
    origins.push({ origin: `o${o}`, entry: browse, ...(edit.entries?.[`o${o}`] ?? {}) });
    for (let d = 0; d < 3; d++) {
      const design = `o${o}/${d}`;
      designs.push({ design, origin: `o${o}`, stratum: S, routes: [browse] });
      if (d < o % 3) {
        const value = edit.value?.(o);
        sightings.push({ key: K, part: edit.part ? edit.part(design) : `${design}/p`, design, origin: `o${o}`, route: browse, stratum: S, ...(value !== undefined ? { value } : {}) });
      }
    }
  }
  return { origins, designs, sightings };
}

describe("C1: an origin has a set of entry routes", () => {
  // Six browsed origins o0..o5, 3 designs each, key in 0,1,2,0,1,2 designs: z = 0, 1/3, 2/3, 0, 1/3, 2/3; p = 2/6 = 1/3.
  const plain = base(6);
  it("browsed origins that also carry a search entry for the key give the identical figures", () => {
    // o2 and o5 (z 2/3 each) also carry a search entry for K. They have a route that is not a search, so the origin-level
    // rule does nothing and each design is judged by its own routes (browse): nothing changes, to the last digit.
    const both = base(6, { entries: { o2: { entry: undefined, entries: [browse, searchK] }, o5: { entry: undefined, entries: [searchK, browse] } } });
    const a = proportion(buildIndex(plain, small), K, S);
    const b = proportion(buildIndex(both, small), K, S);
    near(est(a).estimate, 1 / 3);
    expect(b).toEqual(a);
    expect(b.excluded.searchedForThisKey.designs).toBe(0);
  });

  it("the same origins recorded with the search alone give the lower figure (the hazard)", () => {
    // HAZARD: recording o2 and o5 as entered by the search alone drops all their designs, and with them the holders of
    // the key: units o0 0, o1 1/3, o3 0, o4 1/3 give p = (2/3)/4 = 1/6, not 1/3. Their 6 designs (4 with the key,
    // 4 sightings) are crawled from a search-only origin: 6 crawled, 0 found.
    const only = base(6, { entries: { o2: { entry: undefined, entries: [searchK] }, o5: { entry: searchK } } });
    const s = proportion(buildIndex(only, small), K, S);
    near(est(s).estimate, 1 / 6);
    expect(s.sample).toEqual({ designs: 12, origins: 4, originNames: 4 });
    expect(s.excluded.searchedForThisKey).toEqual({ designs: 6, designsWithKey: 4, sightings: 4 });
    expect(s.searchSplit.thisKey).toEqual({ found: 0, crawled: 6 });
    expect(s.wording).toContain("Left out: 6 designs crawled from an origin reached only by a search for this key.");
  });

  it("an origin whose entries are all searches is left out of each of those keys and of other keys' figures", () => {
    // o2 enters by searches for K and for L: 3 designs. Key K: this key. Key L: this key (it searched for L). Key M: other keys.
    const c = base(6, { entries: { o2: { entry: undefined, entries: [searchK, searchL, searchK] } } });
    const idx = buildIndex(c, small);
    expect(proportion(idx, K, S).excluded.searchedForThisKey.designs).toBe(3);
    expect(proportion(idx, "l", S).excluded.searchedForThisKey.designs).toBe(3);
    const m = proportion(idx, "m", S);
    expect(m.excluded.searchedForOtherKeys.designs).toBe(3);
    expect(m.excluded.searchedForThisKey.designs).toBe(0);
    expect(proportion(buildIndex(c, { ...small, excludeSearchedForOtherKeys: false }), "m", S).excluded.searchedForOtherKeys.designs).toBe(0);
  });

  it("entry stays valid as a one-route set; both, neither, an empty set are refused; equal routes merge", () => {
    const c = base(6);
    const one = base(6, { entries: { o1: { entry: undefined, entries: [browse] } } });
    expect(proportion(buildIndex(one, small), K, S)).toEqual(proportion(buildIndex(c, small), K, S));
    const merged = base(6, { entries: { o1: { entry: undefined, entries: [browse, browse, { kind: "browse" }] } } });
    expect(proportion(buildIndex(merged, small), K, S)).toEqual(proportion(buildIndex(c, small), K, S));
    expect(() => buildIndex({ ...c, origins: [{ origin: "o0", entry: browse, entries: [browse] }, ...c.origins.slice(1)] })).toThrow(/o0 gives both entry and entries/);
    expect(() => buildIndex({ ...c, origins: [{ origin: "o0" }, ...c.origins.slice(1)] })).toThrow(/o0 has no entry route/);
    expect(() => buildIndex({ ...c, origins: [{ origin: "o0", entries: [] }, ...c.origins.slice(1)] })).toThrow(/o0 has no entry route/);
  });

  it("every row says the entry rule in one line", () => {
    const r = statRows(proportion(buildIndex(base(6), small), K, S))[0];
    expect(r.entryHandling).toBe(ENTRY_HANDLING);
    expect(ENTRY_HANDLING).toContain("only when every one of its entry routes is a search");
    expect(ENTRY_HANDLING).not.toContain("\n");
    expect(r.openAuthorLinks).toBe(0);
  });
});

describe("C2: a group id cannot be mistaken for an origin name", () => {
  it("two origins grouped as o0 are not merged with the unrelated origin o0", () => {
    // 12 origins o0..o11 plus x1 and x2, both grouped as "o0": 14 names; 12 + 1 = 13 voting units.
    const c = base(12);
    for (const x of ["x1", "x2"]) {
      c.origins.push({ origin: x, entry: browse, group: "o0" });
      for (let d = 0; d < 3; d++) c.designs.push({ design: `${x}/${d}`, origin: x, stratum: S, routes: [browse] });
    }
    const s = proportion(buildIndex(c), K, S);
    expect(s.sample).toEqual({ designs: 42, origins: 13, originNames: 14 });
  });

  it("the estimate is that of the tagged units, and a group id equal to a member's name is the same as any other id", () => {
    // o0 (2 designs, key in 1: 1/2), o1 (0), o2 (1), x1 (2 designs, key in both) and x2 (same), grouped: G = 4 of 4 = 1.
    // Units o0, o1, o2, G: p = (1/2 + 0 + 1 + 1) / 4 = 5/8. (Merged with o0: 5 of 6 = 5/6 and p = 11/18, the old figure.)
    const mk = (group: string): Collection => {
      const origins: CollectedOrigin[] = [{ origin: "o0", entry: browse }, { origin: "o1", entry: browse }, { origin: "o2", entry: browse }, { origin: "x1", entry: browse, group }, { origin: "x2", entry: browse, group }];
      const designs: Collection["designs"] = [];
      const sightings: Collection["sightings"] = [];
      const add = (o: string, i: number, hasKey: boolean) => {
        const design = `${o}/${i}`;
        designs.push({ design, origin: o, stratum: S, routes: [browse] });
        if (hasKey) sightings.push({ key: K, part: `${design}/p`, design, origin: o, route: browse, stratum: S });
      };
      add("o0", 0, true); add("o0", 1, false);
      add("o1", 0, false); add("o1", 1, false);
      add("o2", 0, true); add("o2", 1, true);
      for (const x of ["x1", "x2"]) { add(x, 0, true); add(x, 1, true); }
      return { origins, designs, sightings };
    };
    const a = proportion(buildIndex(mk("o0"), small), K, S);
    const b = proportion(buildIndex(mk("zzz"), small), K, S);
    const own = proportion(buildIndex(mk("x1"), small), K, S); // the id is one of its own members' names
    near(est(a).estimate, 5 / 8);
    expect(a.sample).toEqual({ designs: 10, origins: 4, originNames: 5 });
    for (const t of [b, own]) {
      expect(t.sample).toEqual(a.sample);
      expect(est(t).estimate).toBe(est(a).estimate);
      expect(est(t).interval).toEqual(est(a).interval);
      expect(t.essUsed).toBe(a.essUsed);
      expect(t.counts).toEqual(a.counts);
    }
  });
});

describe("C3: reposts are folded upstream; groups are one author under several names", () => {
  it("a design under two origins is refused with the way out", () => {
    const c = base(6);
    c.sightings.push({ ...c.sightings.find((s) => s.origin === "o1")!, origin: "o2" });
    expect(() => buildIndex(c, small)).toThrow(/fold the repost into the original design upstream/);
    expect(() => designsFromSightings(c.sightings)).toThrow(/two origins.*fold the repost into the original/);
  });

  it("an aggregator that reposts two authors is reported as a possible repost site; two names of one author are not", () => {
    // The aggregator holds 3 designs copied from o1 and 3 from o2 (same part and file ids): it shares with o1 and with
    // o2, which share nothing with each other: reported. P and Q (one author, two names) share one part: each has one
    // neighbour: not reported. C shares a file with A and one with B while A and B share a part: its neighbours are linked: not reported.
    const c = base(6, { part: (d) => d });
    const agg: CollectedOrigin = { origin: "aggregator", entry: browse };
    c.origins.push(agg);
    let n = 0;
    for (const from of ["o1", "o2"]) {
      for (let d = 0; d < 3; d++) {
        const design = `aggregator/${n++}`;
        c.designs.push({ design, origin: "aggregator", stratum: S, routes: [browse] });
        c.sightings.push({ key: K, part: `${from}/${d}`, design, origin: "aggregator", route: browse, stratum: S, item: `${from}/${d}.step` });
      }
    }
    // o1 has a sighting of part o1/0 in o1/0 only when o1 % 3 > 0: o1 has the key in 1 design (o1/0), o2 in 2 (o2/0, o2/1).
    // The aggregator's parts o1/0, o2/0, o2/1 are therefore shared; o1/1, o1/2, o2/2 are not (they exist only there).
    const links = possiblyOneAuthor(c);
    expect(links.map((l) => `${l.a}|${l.b}|${l.reason}`)).toEqual(["aggregator|o1|shared part", "aggregator|o2|shared part"]);
    const sites = possibleRepostSites(links);
    expect(sites).toEqual([{ origin: "aggregator", copiesFrom: ["o1", "o2"], note: "possible repost site: fold its copies into the originals upstream; do not group" }]);

    const pq = [
      { a: "P", b: "Q", reason: "shared part" as const, evidence: "x", count: 1 },
    ];
    expect(possibleRepostSites(pq)).toEqual([]);
    const abc = [
      { a: "A", b: "B", reason: "shared part" as const, evidence: "x", count: 1 },
      { a: "A", b: "C", reason: "shared file" as const, evidence: "y", count: 1 },
      { a: "B", b: "C", reason: "shared file" as const, evidence: "z", count: 1 },
    ];
    expect(possibleRepostSites(abc)).toEqual([]);
    // The third reason says nothing about copies.
    expect(possibleRepostSites([{ a: "A", b: "B", reason: "both hold a key in every design", evidence: "k", count: 1 }, { a: "A", b: "C", reason: "both hold a key in every design", evidence: "k", count: 1 }])).toEqual([]);
  });
});

describe("C4: figures say when possible same-author pairs have not been reviewed", () => {
  // Twelve origins; o1/0 and o2/0 both hold the key on one shared part: one candidate pair (o1, o2, shared part).
  const mk = () => base(12, { part: (d) => (d === "o1/0" || d === "o2/0" ? "shared" : `${d}/p`), value: (o) => 1 + o });
  const words = "1 possible same-author pair has not been reviewed; if they are one author the interval is too narrow.";

  it("an unreviewed candidate pair, both origins voting, is counted and said at the end of the wording", () => {
    const c = mk();
    expect(possiblyOneAuthor(c).map((l) => `${l.a}|${l.b}`)).toEqual(["o1|o2"]);
    const s = proportion(buildIndex(c), K, S);
    expect(s.openAuthorLinks).toBe(1);
    expect(s.wording.endsWith(words)).toBe(true);
    expect(statRows(s)[0].openAuthorLinks).toBe(1);
    const p = percentile(buildIndex(c), K, S, [0.5]);
    expect(p.openAuthorLinks).toBe(1);
    expect(p.wording.endsWith(words)).toBe(true);
    // Too few: still said.
    const few = proportion(buildIndex(c, { thresholds: { minDesigns: 100, minOrigins: 50 } }), K, S);
    expect(few.figure.verdict).toBe(TOO_FEW);
    expect(few.openAuthorLinks).toBe(1);
    expect(few.wording.endsWith(words)).toBe(true);
    expect(statRows(percentile(buildIndex(c, { thresholds: { minDesigns: 100, minOrigins: 50 } }), K, S, [0.5, 0.9])).every((r) => r.openAuthorLinks === 1)).toBe(true);
  });

  it("a reviewed pair (either order, either decision) is not open; the estimate does not move", () => {
    const c = mk();
    const before = proportion(buildIndex(c), K, S);
    const diff = proportion(buildIndex(c, { reviewedLinks: [{ a: "o2", b: "o1", decision: "different" }] }), K, S);
    expect(diff.openAuthorLinks).toBe(0);
    expect(diff.wording).not.toContain("not been reviewed");
    expect(est(diff).estimate).toBe(est(before).estimate);
    expect(est(diff).interval).toEqual(est(before).interval);
    // Decided the same author and grouped: one unit fewer, and no pair left open.
    const grouped = base(12, { entries: { o1: { group: "G" }, o2: { group: "G" } }, part: (d) => (d === "o1/0" || d === "o2/0" ? "shared" : `${d}/p`) });
    const g = proportion(buildIndex(grouped, { reviewedLinks: [{ a: "o1", b: "o2", decision: "same-author" }] }), K, S);
    expect(g.openAuthorLinks).toBe(0);
    expect(g.sample.origins).toBe(11);
    // Grouped but with no decision recorded: the pair is already one unit, so nothing is left to review.
    expect(proportion(buildIndex(grouped), K, S).openAuthorLinks).toBe(0);
  });

  it("a pair decided same-author whose origins are not in one group is refused, naming both", () => {
    expect(() => buildIndex(mk(), { reviewedLinks: [{ a: "o1", b: "o2", decision: "same-author" }] })).toThrow(/o1 and o2 are decided to be one author but are not in one group/);
    const half = base(12, { entries: { o1: { group: "G" } } });
    expect(() => buildIndex(half, { reviewedLinks: [{ a: "o2", b: "o1", decision: "same-author" }] })).toThrow(/o2 and o1/);
  });

  it("only pairs whose two origins vote in the statistic are counted", () => {
    // o2 entered by a search for K alone: its designs are left out of K's figure, so the pair (o1, o2) does not vote there.
    const c = base(12, { entries: { o2: { entry: searchK } }, part: (d) => (d === "o1/0" || d === "o2/0" ? "shared" : `${d}/p`) });
    expect(proportion(buildIndex(c), K, S).openAuthorLinks).toBe(0);
    expect(proportion(buildIndex(c), "other-key", S).openAuthorLinks).toBe(0); // o2 is left out of other keys' figures too
    expect(proportion(buildIndex(c, { excludeSearchedForOtherKeys: false }), "other-key", S).openAuthorLinks).toBe(1);
  });
});

describe("C5: wording and inputs", () => {
  it("a key seen but with no measured value says so", () => {
    // base(12): key in 0,1,2 designs for o%3 = 0,1,2: 4 x (0 + 1 + 2) = 12 designs from the 8 origins with o%3 > 0; no values.
    const p = percentile(buildIndex(base(12)), K, S, [0.5]);
    expect(p.figure.verdict).toBe(TOO_FEW);
    expect(p.wording).toContain("seen in 12 designs from 8 origins, but none carries a measured value");
    expect(p.wording).not.toContain("too few independent sightings (0 designs");
  });

  it("rate refuses a negative or fractional count; a numerator above its denominator in one frame stays a bare count", () => {
    const f = (count: number, what: string) => ({ count, frame: "log", what });
    expect(() => rate(f(-1, "failure records"), f(200, "parts exposed"))).toThrow(/whole number, zero or more; got -1/);
    expect(() => rate(f(2.5, "failure records"), f(200, "parts exposed"))).toThrow(/got 2.5/);
    expect(() => rate(f(2, "failure records"), f(Number.NaN, "parts exposed"))).toThrow(/parts exposed/);
    expect(() => rate({ count: -1, frame: "a", what: "failure records" }, { count: 200, frame: "b", what: "parts" })).toThrow();
    expect(rate(f(14, "failure records"), f(10, "parts")).verdict).toBe("count only");
    expect(rate(f(0, "failure records"), f(200, "parts")).verdict).toBe("rate");
  });

  it("the sentence about sites is printed only when a voting origin is a site or states no kind", () => {
    const sentence = "Designs without a known author count under their source site, as one origin.";
    const allAuthors = base(12, { entries: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`o${i}`, { kind: "author" as const }])) });
    expect(proportion(buildIndex(allAuthors), K, S).wording).not.toContain(sentence);
    expect(percentile(buildIndex(allAuthors), K, S, [0.5]).wording).not.toContain(sentence);
    const oneSite = base(12, { entries: { ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`o${i}`, { kind: "author" as const }])), o4: { kind: "site" as const } } });
    expect(proportion(buildIndex(oneSite), K, S).wording).toContain(sentence);
    const oneUnstated = base(12, { entries: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`o${i}`, { kind: "author" as const }])) });
    expect(proportion(buildIndex(oneUnstated), K, S).wording).toContain(sentence);
    // A site that does not vote (left out as searched for the key) does not bring the sentence back.
    const siteOut = base(12, { entries: { ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`o${i}`, { kind: "author" as const }])), o4: { kind: "site" as const, entry: searchK } } });
    expect(proportion(buildIndex(siteOut), K, S).wording).not.toContain(sentence);
  });

  it("the effective size is said in designs, with the degrees of freedom the interval uses", () => {
    // base(12): z = 0, 1/3, 2/3 four times: p = 1/3; deviations -1/3, 0, 1/3; sum of squares 4 (2/9) = 8/9; s^2 = (8/9)/11 = 8/99;
    // v = s^2 / 12 = 2/297; p (1 - p) / v = (2/9)(297/2) = 33; Kish = 12 x 3 = 36; nEff = min(36, 33) = 33; df = 11.
    const s = proportion(buildIndex(base(12)), K, S);
    near(s.essUsed, 33);
    expect(s.wording).toContain("Effective size 33.0 designs (11 degrees of freedom from 12 origins);");
    expect(s.wording).not.toContain("Effective sample size");
  });

  it("left out by a search: designs found by it and designs crawled from a search-only origin are counted apart", () => {
    // o1 enters by a search for K and its 3 designs carry the route browse: 3 crawled. o2's 3 designs carry the route
    // search for K itself (the sighting of o2/0 and o2/1 carry it too): 3 found. o3 enters by a search for L: crawled, other keys.
    const c = base(12, { entries: { o1: { entry: searchK }, o3: { entry: searchL } } });
    c.designs = c.designs.map((d) => (d.origin === "o2" ? { ...d, routes: [searchK] } : d));
    c.sightings = c.sightings.map((x) => (x.origin === "o2" ? { ...x, route: searchK } : x));
    const s = proportion(buildIndex(c), K, S);
    expect(s.searchSplit).toEqual({ thisKey: { found: 3, crawled: 3 }, otherKeys: { found: 0, crawled: 3 } });
    expect(s.excluded.searchedForThisKey.designs).toBe(6);
    expect(s.wording).toContain("Left out: 3 designs found by searching for this key; 3 designs crawled from an origin reached only by a search for this key; 3 crawled from an origin reached only by searches for other keys.");
  });

  it("an interval of zero width among different values says the values are tied", () => {
    // 12 origins as base (key in 12 designs, values 1 + o/10 up to 2.1, weight 1/3 each: total 4) and 18 origins with 2 designs, both with
    // the key at 9 (weight 1/2 each: total 18). Below 9 lies 4/22 = 0.18 of the weight, so the 90th percentile is 9 and its
    // interval, whose lower end sits at q - h with h < 0.72 for any effective size above 1.7, lies above 0.18: 9 to 9.
    const c = base(12, { value: (o) => 1 + o / 10 });
    for (let i = 12; i < 30; i++) {
      c.origins.push({ origin: `p${i}`, entry: browse });
      for (let d = 0; d < 2; d++) {
        const design = `p${i}/${d}`;
        c.designs.push({ design, origin: `p${i}`, stratum: S, routes: [browse] });
        c.sightings.push({ key: K, part: `${design}/p`, design, origin: `p${i}`, route: browse, stratum: S, value: 9 });
      }
    }
    const p = percentile(buildIndex(c), K, S, [0.1, 0.5, 0.9]);
    expect(p.wording).toContain("90th percentile 9.000 (9.000 to 9.000) (tied values in the collection; not a certainty)");
    expect(p.wording.split("(tied values").length - 1).toBe(1); // only the 90th: the 10th and the 50th intervals reach into the lower values
  });
});
