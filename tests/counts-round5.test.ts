// Seen-before counts, round 5: the chance-match allowance (part B specification, section 3.3) and the attribution of a
// fork's files (section 10). Expected values are worked out by hand in the comments.
import { describe, expect, it } from "vitest";
import {
  CHANCE_ADD, buildIndex, designChance, forkFileOrigin, offSizeDensity, proportion, statRows, widenedLower,
  type CollectedDesign, type CollectedOrigin, type Collection, type Route, type Sighting, type Stratum,
} from "../src/counts";

const near = (a: number, b: number, abs: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(abs);
const S: Stratum = { sourceClass: "open-hardware (hand-picked)", process: "unknown", domain: "unknown", unitSystem: "inch", decade: "unknown" };
const KEY = "hole-size/5.1054";
const browse: Route = { kind: "browse" };
const small = { thresholds: { minDesigns: 4, minOrigins: 2, minOriginsPerTail: 0.4 } };

// The hand case of the specification (6.5): A1 A2 A3 | B1 | C1 C2 C3 | D1 D2, the key in A1 A2, B1, C3, D1.
// z = 2/3, 1, 1/3, 1/2; estimate 5/8; all-origins [0.068558, 0.988912]; reported [0.001825, 0.999999].
function hand(extra: { origins?: CollectedOrigin[]; designs?: [string, string, boolean][] } = {}): Collection {
  const rows: [string, string, boolean][] = [
    ["A1", "A", true], ["A2", "A", true], ["A3", "A", false], ["B1", "B", true],
    ["C1", "C", false], ["C2", "C", false], ["C3", "C", true], ["D1", "D", true], ["D2", "D", false], ...(extra.designs ?? []),
  ];
  const designs: CollectedDesign[] = [];
  const sightings: Sighting[] = [];
  for (const [design, origin, has] of rows) {
    designs.push({ design, origin, stratum: S, routes: [browse] });
    if (has) sightings.push({ key: KEY, part: `${design}/p`, design, origin, route: browse, stratum: S, value: 2, item: `${design}.step` });
  }
  const names = [...new Set(rows.map((r) => r[1]))];
  const origins = extra.origins ?? names.map((origin) => ({ origin, entry: browse, kind: "author" as const }));
  return { origins, designs, sightings };
}
// The cell's off-size holes: each of the nine designs has 10. A1 holds the four in the bands (4.6543, 4.7321, 5.4321,
// 5.5432) and six at 7.7777; the other eight designs five at 7.7777 and five at 12.3456. N = 90.
const OFF = [4.6543, 4.7321, 5.4321, 5.5432, ...Array(6 + 8 * 5).fill(7.7777), ...Array(8 * 5).fill(12.3456)];

describe("off-size density beside a window", () => {
  it("the worked example: H 4, N 90, W 0.908832 mm, lambda 0.0855799 per mm", () => {
    // tau 0.0015: L = [4.6039, 5.1039), R = (5.1069, 5.6069]. Standard-size windows inside them: 0.046168 and 0.045000 mm
    // (windowWidths, exact solid), so W = 1 - 0.046168 - 0.045 = 0.908832. lambda = (4 + 3) / (90 x 0.908832) = 0.0855799.
    const d = offSizeDensity({ nominal: 5.1054, window: 0.003, offSize: OFF, kind: "exact-solid", sigma: 1e-6, systematic: null });
    expect(OFF.length).toBe(90);
    if (!d.estimable) throw new Error("expected an estimate");
    expect(d.H).toBe(4);
    expect(d.N).toBe(90);
    near(d.W, 0.908832, 1e-6);
    near(d.lambda, 0.0855799, 1e-7);
    near(d.lambda, (4 + CHANCE_ADD) / (90 * d.W), 1e-15);
    near(d.bands[0][0], 4.6039, 1e-12);
    near(d.bands[1][1], 5.6069, 1e-12);
    // per design: lambda x 0.003 x 10 = 0.0025674; f_j = 1 - exp(-0.0025674) = 0.0025641
    near(designChance(d.lambda, 0.003, 10), 0.0025641, 1e-7);
  });

  it("the larger cell: N 4000, H 60, n 12 -> lambda 0.0173299, f 0.00062368, lower end 0.120 -> 0.11945", () => {
    const off = [...Array(30).fill(4.7321), ...Array(30).fill(5.4321), ...Array(3940).fill(12.3456)];
    const d = offSizeDensity({ nominal: 5.1054, window: 0.003, offSize: off, kind: "exact-solid", sigma: 1e-6, systematic: null });
    if (!d.estimable) throw new Error("expected an estimate");
    expect([d.H, d.N]).toEqual([60, 4000]);
    near(d.lambda, 0.0173299, 1e-7); // (60 + 3) / (4000 x 0.908832)
    const f = designChance(d.lambda, 0.003, 12);
    near(f, 0.00062368, 1e-8);
    near(widenedLower(0.12, f), 0.11945, 1e-5); // (0.12 - 0.00062368) / (1 - 0.00062368) = 0.1194508
    expect(widenedLower(0.001825, 0.0025641)).toBe(0);
  });

  it("not estimable: no off-size hole in the cell, or bands that are almost all standard sizes", () => {
    const none = offSizeDensity({ nominal: 5.1054, window: 0.003, offSize: [], kind: "exact-solid", sigma: 1e-6, systematic: null });
    expect(none).toMatchObject({ estimable: false, N: 0 });
    // A mesh read with sigma 0.01 and a bound of 0.03 mm: tau = 0.06, and near 5.1 mm the windows cover both bands (W 0).
    const mesh = offSizeDensity({ nominal: 5.1054, window: 0.12, offSize: OFF, kind: "mesh", sigma: 0.01, systematic: 0.03 });
    expect(mesh.estimable).toBe(false);
    expect(mesh.W).toBeLessThan(0.25);
    if (mesh.estimable) return;
    expect(mesh.reason).toContain("almost all standard sizes");
  });
});

describe("the chance option of proportion", () => {
  const idx = buildIndex(hand(), small);
  const plain = proportion(idx, KEY, S);
  const fig = (st: typeof plain) => {
    if (st.figure.verdict !== "estimate") throw new Error("expected an estimate");
    return st.figure;
  };

  it("the hand case: f 0.0025641, reported lower end 0.001825 floored to 0; nothing else changes", () => {
    const fj = designChance(0.0855799287192551, 0.003, 10);
    const per = new Map(hand().designs.map((d) => [d.design, fj]));
    const st = proportion(idx, KEY, S, { chance: { perDesign: per } });
    const f = fig(st);
    expect(st.chance?.estimable).toBe(true);
    if (!st.chance?.estimable) return;
    near(st.chance.f, 0.0025641, 1e-7);
    near(st.chance.lowerBefore, 0.001825, 2e-6);
    expect(st.chance.lower).toBe(0);
    near(f.estimate, 0.625, 1e-12);
    near(f.intervalAllOrigins[0], 0.068558, 2e-6);
    near(f.interval[1], 0.999999, 2e-6);
    // Everything but the added chance field is the figure without the option, byte for byte.
    const { chance: _c, ...rest } = st;
    expect(rest).toEqual(plain);
    expect("chance" in plain).toBe(false);
    const [row] = statRows(st);
    expect(row.chanceF).toBeCloseTo(0.0025641, 7);
    expect(row.loWidened).toBe(0);
    expect(row.lo).toBe(f.interval[0]);
    expect(row.hi).toBe(f.interval[1]);
    expect(row.estimate).toBe(f.estimate);
    expect("chanceF" in statRows(plain)[0]).toBe(false);
  });

  it("f is the figure's own origin average, not the design average, and only the reported lower end moves", () => {
    // f_j: A1 0.3, A2 0, A3 0 (A: 0.1); B1 0.2 (B: 0.2); C1 C2 C3 0.06 (C: 0.06); D1 0.1, D2 0 (D: 0.05).
    // f = (0.1 + 0.2 + 0.06 + 0.05) / 4 = 0.1025 (the design average would be 0.78 / 9 = 0.0867).
    const per = new Map<string, number>([["A1", 0.3], ["A2", 0], ["A3", 0], ["B1", 0.2], ["C1", 0.06], ["C2", 0.06], ["C3", 0.06], ["D1", 0.1], ["D2", 0]]);
    // A linked pair votes once: the same f must come out when every design is in the sample in its own unit.
    const st = proportion(idx, KEY, S, { chance: { perDesign: per } });
    if (!st.chance?.estimable) throw new Error("expected an allowance");
    near(st.chance.f, 0.1025, 1e-15);
    expect(st.chance.lower).toBe(0); // lower end 0.001825 < f
    // An excluded design (E1, entered by a search) needs no value and does not enter f.
    const withE = hand({
      origins: [...hand().origins, { origin: "E", entry: { kind: "search", searchedKey: "query:widget" }, kind: "author" }],
      designs: [["E1", "E", true]],
    });
    const stE = proportion(buildIndex(withE, small), KEY, S, { chance: { perDesign: per } });
    if (!stE.chance?.estimable) throw new Error("expected an allowance");
    near(stE.chance.f, 0.1025, 1e-15);
    expect(stE.excluded.searchedForOtherKeys.designs).toBe(1);
  });

  it("linked origins are one unit for f too", () => {
    // B and D linked: units A (A1 A2 A3), BD (B1 D1 D2), C. f_j as above: A 0.1, BD (0.2 + 0.1 + 0) / 3 = 0.1, C 0.06;
    // f = 0.26 / 3 = 0.0866667.
    const c = hand();
    const linked = { ...c, origins: c.origins.map((o) => (o.origin === "B" || o.origin === "D" ? { ...o, group: "BD" } : o)) };
    const per = new Map<string, number>([["A1", 0.3], ["A2", 0], ["A3", 0], ["B1", 0.2], ["C1", 0.06], ["C2", 0.06], ["C3", 0.06], ["D1", 0.1], ["D2", 0]]);
    const st = proportion(buildIndex(linked, small), KEY, S, { chance: { perDesign: per } });
    if (!st.chance?.estimable) throw new Error("expected an allowance");
    near(st.chance.f, 0.26 / 3, 1e-15);
  });

  it("not estimable: lower end 0, estimate and upper end untouched", () => {
    const st = proportion(idx, KEY, S, { chance: { notEstimable: "no hole of no standard size in this stratum" } });
    expect(st.chance).toEqual({ estimable: false, reason: "no hole of no standard size in this stratum", lowerBefore: fig(plain).interval[0], lower: 0 });
    expect(st.figure).toEqual(plain.figure);
    expect(st.wording).toBe(plain.wording);
    expect(statRows(st)[0]).toMatchObject({ chanceF: null, loWidened: 0, lo: fig(plain).interval[0] });
  });

  it("refuses a sample design without a chance value, or a value outside [0, 1)", () => {
    expect(() => proportion(idx, KEY, S, { chance: { perDesign: new Map([["A1", 0.1]]) } })).toThrow(/chance for design A2/);
    const bad = new Map(hand().designs.map((d) => [d.design, d.design === "B1" ? 1 : 0]));
    expect(() => proportion(idx, KEY, S, { chance: { perDesign: bad } })).toThrow(/B1/);
  });

  it("too few independent sightings: no allowance, nothing to widen", () => {
    const st = proportion(buildIndex(hand()), KEY, S, { chance: { notEstimable: "x" } });
    expect(st.figure.verdict).toBe("too few independent sightings");
    expect(st.chance).toBeUndefined();
  });
});

describe("forks: a file counts under the one who made it", () => {
  const fork = { owner: "forker", parent: { owner: "maker", blobs: new Set(["b1", "b2"]) }, source: { owner: "root", blobs: new Set(["b0", "b1"]) } };

  it("root file, parent file, same part as the parent's, and the fork owner's own", () => {
    expect(forkFileOrigin({ blob: "b1" }, fork)).toEqual({ origin: "root", why: "root-file" });
    expect(forkFileOrigin({ blob: "b2" }, fork)).toEqual({ origin: "maker", why: "parent-file" });
    expect(forkFileOrigin({ blob: "b9", samePartAsParent: true }, fork)).toEqual({ origin: "maker", why: "same-part-as-parent" });
    expect(forkFileOrigin({ blob: "b9" }, fork)).toEqual({ origin: "forker", why: "fork-owner" });
    expect(forkFileOrigin({ blob: "b2" }, { owner: "forker", parent: fork.parent })).toEqual({ origin: "maker", why: "parent-file" });
    expect(() => forkFileOrigin({ blob: "" }, fork)).toThrow();
  });

  it("twenty forks of one project: the rule keeps one vote; attributing unchanged files to each fork owner floods", () => {
    // The project P (origin "maker") has 3 designs, all with the key; nine other origins have 3 designs and none.
    // Twenty forks copy P unchanged; fork 0 adds one new design without the key.
    // Rule: forks' files are holdings of maker's designs (an item and a route each); fork 0 is an origin with 1 design.
    //   units: maker 1, nine at 0, fork0 0 -> estimate 1/11 = 0.0909.
    // Fork owners as holders: twenty more origins at 1 (fork 0 at 3/4) -> (1 + 19 + 0.75) / 30 = 0.6917.
    const origins: CollectedOrigin[] = [{ origin: "maker", entry: browse, kind: "author" }];
    const designs: CollectedDesign[] = [];
    const sightings: Sighting[] = [];
    const put = (design: string, origin: string, has: boolean, item: string) => {
      if (!designs.some((d) => d.design === design)) designs.push({ design, origin, stratum: S, routes: [browse] });
      if (has) sightings.push({ key: KEY, part: `${design}/p`, design, origin, route: browse, stratum: S, item });
    };
    for (let i = 0; i < 3; i++) put(`maker/${i}`, "maker", true, `blob${i}`);
    for (let o = 0; o < 9; o++) {
      origins.push({ origin: `other${o}`, entry: browse, kind: "author" });
      for (let i = 0; i < 3; i++) put(`other${o}/${i}`, `other${o}`, false, `other${o}-${i}`);
    }
    const parent = { owner: "maker", blobs: new Set(["blob0", "blob1", "blob2"]) };
    const ruled: Collection = { origins: [...origins], designs: [...designs], sightings: [...sightings] };
    const naive: Collection = { origins: [...origins], designs: [...designs], sightings: [...sightings] };
    for (let k = 0; k < 20; k++) {
      const owner = `fork${k}`;
      naive.origins.push({ origin: owner, entry: browse, kind: "author" });
      for (let i = 0; i < 3; i++) {
        const who = forkFileOrigin({ blob: `blob${i}` }, { owner, parent });
        expect(who.origin).toBe("maker");
        ruled.sightings.push({ key: KEY, part: `maker/${i}/p`, design: `maker/${i}`, origin: "maker", route: browse, stratum: S, item: `${owner}/blob${i}` });
        naive.designs.push({ design: `${owner}/${i}`, origin: owner, stratum: S, routes: [browse] });
        naive.sightings.push({ key: KEY, part: `${owner}/${i}/p`, design: `${owner}/${i}`, origin: owner, route: browse, stratum: S, item: `blob${i}` });
      }
      if (k === 0) {
        expect(forkFileOrigin({ blob: "new" }, { owner, parent }).origin).toBe(owner);
        ruled.origins.push({ origin: owner, entry: browse, kind: "author" });
        ruled.designs.push({ design: `${owner}/new`, origin: owner, stratum: S, routes: [browse] });
        naive.designs.push({ design: `${owner}/new`, origin: owner, stratum: S, routes: [browse] });
      }
    }
    const r = proportion(buildIndex(ruled), KEY, S);
    const n = proportion(buildIndex(naive), KEY, S);
    if (r.figure.verdict !== "estimate" || n.figure.verdict !== "estimate") throw new Error("expected estimates");
    near(r.figure.estimate, 1 / 11, 1e-12);
    near(n.figure.estimate, (1 + 19 + 0.75) / 30, 1e-12);
    // The reposts are folded: maker's designs count once however many forks hold them.
    expect(r.counts).toMatchObject({ designs: 3, origins: 1 });
    // And the same-author check would not have caught the naive version: each file is held by 21 origins (> 3).
    expect(n.openAuthorLinks).toBe(0);
  });
});
