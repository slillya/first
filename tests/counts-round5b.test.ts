// Seen-before counts, round 5b: stale forks (part B specification, section 10, amended). What decides who made a fork's
// file is whether the fork's own commits touched it, not today's trees. Expected values are worked out by hand below.
import { describe, expect, it } from "vitest";
import {
  buildIndex, forkFileOrigin, forkNetworkRoles, proportion,
  type CollectedOrigin, type Collection, type ForkHolder, type NetworkFile, type Route, type Stratum,
} from "../src/counts";

const S: Stratum = { sourceClass: "hobby", process: "p", domain: "d", unitSystem: "inch", decade: "2010s" };
const K = "k";
const browse: Route = { kind: "browse" };
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-12);

// The maker's project: paths p0 p1 p2, each its own design with the key. It has since revised p0 (b0old -> b0new).
const parent = { owner: "maker", blobs: new Set(["b0new", "b1", "b2"]), paths: new Map([["p0", "b0new"], ["p1", "b1"], ["p2", "b2"]]) };
const FORKED = [["p0", "b0old"], ["p1", "b1"], ["p2", "b2"]] as const;

/** maker (3 designs, key in all) and nine other origins with 3 designs and no key: p = 1/10 with no forks. */
function base(): Collection {
  const origins: CollectedOrigin[] = [{ origin: "maker", entry: browse, kind: "author" }];
  const designs: Collection["designs"] = [];
  const sightings: Collection["sightings"] = [];
  for (const [path, blob] of parent.paths) {
    designs.push({ design: `maker/${path}`, origin: "maker", stratum: S, routes: [browse] });
    sightings.push({ key: K, part: `maker/${path}/p`, design: `maker/${path}`, origin: "maker", route: browse, stratum: S, item: blob });
  }
  for (let o = 0; o < 9; o++) {
    origins.push({ origin: `other${o}`, entry: browse, kind: "author" });
    for (let i = 0; i < 3; i++) designs.push({ design: `other${o}/${i}`, origin: `other${o}`, stratum: S, routes: [browse] });
  }
  return { origins, designs, sightings };
}

/**
 * Twenty forks of the maker's project as it was before the revision (every file, the old p0 included, carries the key).
 * `known` says whether their comparisons are known (0 commits ahead) or not; `fold` whether forkNetworkRoles is used.
 * The collection is built from the roles the way the builder does it.
 */
function withForks(known: boolean, fold: boolean) {
  const c = base();
  const files: NetworkFile[] = [];
  for (let k = 0; k < 20; k++) {
    const fork: ForkHolder = { owner: `fork${String(k).padStart(2, "0")}`, parent, ...(known ? { aheadBy: 0, changedPaths: new Set<string>() } : { aheadBy: null, changedPaths: null }) };
    for (const [path, blob] of FORKED) {
      files.push({ fork: fork.owner, forkCreated: `2020-01-${String(k + 1).padStart(2, "0")}`, comparisonKnown: known, path, blob, shapeClass: `shape-${path}-${blob}`, attribution: forkFileOrigin({ blob, path }, fork) });
    }
  }
  const { roles, makerCurrent } = forkNetworkRoles(files);
  const seen = new Set(c.origins.map((o) => o.origin));
  roles.forEach((r, i) => {
    const f = files[i];
    if (r.role === "maker-holding") {
      const design = `maker/${f.path}`;
      c.sightings.push({ key: K, part: `${design}/p`, design, origin: "maker", route: browse, stratum: S, item: `${f.fork}/${f.blob}` });
    } else if (r.role === "own-design" || (r.role === "folded" && !fold)) {
      if (!seen.has(f.fork)) { seen.add(f.fork); c.origins.push({ origin: f.fork, entry: browse, kind: "author" }); }
      const design = `${f.fork}/${f.path}`;
      c.designs.push({ design, origin: f.fork, stratum: S, routes: [browse] });
      c.sightings.push({ key: K, part: `${design}/p`, design, origin: f.fork, route: browse, stratum: S, item: f.blob });
    } else if (r.role === "folded") {
      const design = `${r.into}/${f.path}`;
      c.sightings.push({ key: K, part: `${design}/p`, design, origin: r.into, route: browse, stratum: S, item: `${f.fork}/${f.blob}` });
    }
    // stale-revision: counts nothing
  });
  return { c, roles, makerCurrent };
}

const est = (c: Collection) => {
  const st = proportion(buildIndex(c), K, S);
  if (st.figure.verdict !== "estimate") throw new Error("expected an estimate");
  return st;
};

describe("stale forks: twenty forks 0 commits ahead of a parent that revised a part", () => {
  it("today's trees alone hand the old revision to every fork owner (the probe)", () => {
    const fork: ForkHolder = { owner: "fork00", parent };
    expect(forkFileOrigin({ blob: "b0old" }, fork)).toEqual({ origin: "fork00", why: "fork-owner" });
  });

  it("with the comparison, the figure is the figure without forks, to the last digit", () => {
    const none = est(base());
    near((none.figure as { estimate: number }).estimate, 1 / 10);
    const { c, roles, makerCurrent } = withForks(true, true);
    expect(roles.filter((r) => r.role === "stale-revision")).toHaveLength(20);
    expect(roles.filter((r) => r.role === "maker-holding")).toHaveLength(40);
    expect(roles.some((r) => r.role === "own-design" || r.role === "folded")).toBe(false);
    expect(makerCurrent).toEqual([{ origin: "maker", blob: "b0new" }]);
    const st = est(c);
    expect(st.figure).toEqual(none.figure);
    expect(st.counts.origins).toBe(none.counts.origins);
  });

  it("comparison unknown: without the fold the flood is back; with it, one more origin at most", () => {
    // Unknown comparisons: b1, b2 are still in the parent's tree (case 2, maker); b0old falls to case 4 in every fork.
    // No fold: twenty origins with 1 design holding the key: (1 + 20) / 30 = 0.7.
    // Fold by shape class within the network: fork00 (made first) holds it, the other 19 are items of its design:
    // (1 + 1) / 11 = 0.181818.
    const flood = est(withForks(false, false).c);
    near((flood.figure as { estimate: number }).estimate, 21 / 30);
    expect(flood.openAuthorLinks).toBe(0);
    const { c, roles } = withForks(false, true);
    expect(roles.filter((r) => r.role === "own-design")).toEqual([{ role: "own-design", origin: "fork00" }]);
    expect(roles.filter((r) => r.role === "folded")).toHaveLength(19);
    near((est(c).figure as { estimate: number }).estimate, 2 / 11);
  });
});

describe("a fork 2 commits ahead that changed one file of five", () => {
  // Root "root" made a; the parent "maker" made b c d e (d revised since the fork), and the fork changed e only.
  const root = { owner: "root", blobs: new Set(["A"]) };
  const par = { owner: "maker", blobs: new Set(["A", "B", "C", "D2", "E"]), paths: new Map([["a", "A"], ["b", "B"], ["c", "C"], ["d", "D2"], ["e", "E"]]) };
  const fork: ForkHolder = { owner: "forker", parent: par, source: root, aheadBy: 2, changedPaths: new Set(["e"]) };

  it("untouched files go to their maker, the stale one counts nothing, the changed one is the fork owner's", () => {
    expect(forkFileOrigin({ path: "a", blob: "A" }, fork)).toEqual({ origin: "root", why: "not-changed-by-fork" });
    expect(forkFileOrigin({ path: "b", blob: "B" }, fork)).toEqual({ origin: "maker", why: "not-changed-by-fork" });
    expect(forkFileOrigin({ path: "c", blob: "C" }, fork)).toEqual({ origin: "maker", why: "not-changed-by-fork" });
    expect(forkFileOrigin({ path: "d", blob: "D1" }, fork)).toEqual({ origin: "maker", why: "not-changed-by-fork", stale: { current: "D2" } });
    expect(forkFileOrigin({ path: "e", blob: "Enew" }, fork)).toEqual({ origin: "forker", why: "fork-owner" });
    // A changed path still goes through cases 1 to 3.
    expect(forkFileOrigin({ path: "e", blob: "Enew", samePartAsParent: true }, fork)).toEqual({ origin: "maker", why: "same-part-as-parent" });
    expect(forkFileOrigin({ path: "e", blob: "E" }, fork)).toEqual({ origin: "maker", why: "parent-file" });
  });

  it("a stale file whose path the parent deleted stands for nothing; one the root still holds goes to the root", () => {
    const gone = { ...par, paths: new Map([["a", "A"]]) };
    expect(forkFileOrigin({ path: "d", blob: "D1" }, { ...fork, parent: gone })).toEqual({ origin: "maker", why: "not-changed-by-fork", stale: { current: null } });
    const back = { ...par, paths: new Map([["d", "A"]]) };
    expect(forkFileOrigin({ path: "d", blob: "D1" }, { ...fork, parent: back })).toEqual({ origin: "root", why: "not-changed-by-fork", stale: { current: "A" } });
  });

  it("refuses what it cannot decide", () => {
    expect(() => forkFileOrigin({ blob: "B" }, fork)).toThrow(/path/);
    expect(() => forkFileOrigin({ path: "d", blob: "D1" }, { ...fork, parent: { owner: "maker", blobs: par.blobs } })).toThrow(/stale/);
  });
});

describe("comparison unknown or cut off", () => {
  const par = { owner: "maker", blobs: new Set(["B"]) };
  it("falls back to cases 1 to 4; 0 commits ahead needs no file list", () => {
    for (const f of [{ owner: "x", parent: par }, { owner: "x", parent: par, aheadBy: null, changedPaths: null }, { owner: "x", parent: par, aheadBy: 400, changedPaths: null }]) {
      expect(forkFileOrigin({ path: "q", blob: "Q" }, f)).toEqual({ origin: "x", why: "fork-owner" });
      expect(forkFileOrigin({ path: "b", blob: "B" }, f)).toEqual({ origin: "maker", why: "parent-file" });
    }
    expect(forkFileOrigin({ blob: "B" }, { owner: "x", parent: par, aheadBy: 0, changedPaths: null })).toEqual({ origin: "maker", why: "not-changed-by-fork" });
  });

  it("the fold: earliest fork, then owner name, per shape class; known comparisons are never folded", () => {
    const own = (fork: string, created: string, cls: string, known: boolean): NetworkFile => ({
      fork, forkCreated: created, comparisonKnown: known, path: "x", blob: `${fork}-${cls}`, shapeClass: cls, attribution: { origin: fork, why: "fork-owner" },
    });
    const { roles } = forkNetworkRoles([
      own("b", "2021-01-01", "s1", false), own("a", "2021-01-01", "s1", false), own("c", "2020-06-01", "s2", false),
      own("d", "2021-06-01", "s2", false), own("e", "2019-01-01", "s1", true), own("f", "2019-01-01", "s1", true),
    ]);
    expect(roles).toEqual([
      { role: "folded", origin: "b", into: "a" }, { role: "own-design", origin: "a" }, { role: "own-design", origin: "c" },
      { role: "folded", origin: "d", into: "c" }, { role: "own-design", origin: "e" }, { role: "own-design", origin: "f" },
    ]);
  });
});
