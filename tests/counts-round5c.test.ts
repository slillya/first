// Seen-before counts, round 5c: path lineage for forks (part B specification, section 10, amended in round 5c). A file a fork
// derived from a maker's file is the maker's; a missing tree hands the network to one stand-in; new paths fold by shape class.
import { describe, expect, it } from "vitest";
import { forkNetworkLineage, type LineageFile, type LineageFork, type LineageTree } from "../src/counts";

const tree = (owner: string, entries: [string, string][] | null): LineageTree => ({ owner, paths: entries ? new Map(entries) : null });
const root = tree("root", [["r.step", "R"], ["s.step", "S2"]]);
const parent = tree("mid", [["r.step", "Rmid"], ["m.step", "M"]]);
const fork = (o: Partial<LineageFork> = {}): LineageFork => ({ repo: "f/p", owner: "f", created: "2021-01-01", parent, source: root, aheadBy: null, changedPaths: null, ...o });
const file = (path: string, blob: string, shapeClass = `c-${blob}`, fk: LineageFork = fork()): LineageFile => ({ fork: fk, path, blob, shapeClass });
const one = (f: LineageFile, shapes?: Map<string, string>) => forkNetworkLineage([f], shapes).roles[0];

describe("lineage of one file", () => {
  it("a, b: the root's bytes are a copy of the root's; the root's path is a variant of the root's file", () => {
    expect(one(file("anything.step", "R"))).toEqual({ role: "maker-copy", origin: "root" });
    expect(one(file("s.step", "S1"))).toEqual({ role: "maker-variant", origin: "root", current: "S2" });
    // the parent's change of the root's file is a variant of the root's, not the parent's design
    expect(one(file("r.step", "Rmid"))).toEqual({ role: "maker-variant", origin: "root", current: "R" });
  });

  it("c, d: the parent's bytes are a copy of the parent's; the parent's path is a variant of the parent's file", () => {
    expect(one(file("m.step", "M"))).toEqual({ role: "maker-copy", origin: "mid" });
    expect(one(file("m.step", "M2"))).toEqual({ role: "maker-variant", origin: "mid", current: "M" });
  });

  it("the root's tree not recorded: the root's owner stands in for the parent's files", () => {
    const fk = fork({ source: tree("root", null) });
    expect(one(file("m.step", "M", "c", fk))).toEqual({ role: "stand-in", origin: "root", missing: "source-tree" });
    expect(one(file("m.step", "M2", "c", fk))).toEqual({ role: "maker-variant", origin: "root", current: "M" });
  });

  it("e: the parent's tree not recorded: everything is the root's owner's as a stand-in, unless the root's tree decides it", () => {
    const fk = fork({ parent: tree("mid", null) });
    expect(one(file("x.step", "X", "c", fk))).toEqual({ role: "stand-in", origin: "root", missing: "parent-tree" });
    expect(one(file("x.step", "R", "c", fk))).toEqual({ role: "maker-copy", origin: "root" });
    const lone = fork({ parent: tree("mid", null), source: undefined });
    expect(one(file("x.step", "X", "c", lone))).toEqual({ role: "stand-in", origin: "mid", missing: "parent-tree" });
  });

  it("f: a path the fork did not touch that no tree holds is a stale revision of a deleted path: counts nothing", () => {
    expect(one(file("gone.step", "G", "c", fork({ aheadBy: 0 })))).toEqual({ role: "maker-variant", origin: "mid", current: null });
    expect(one(file("gone.step", "G", "c", fork({ aheadBy: 3, changedPaths: new Set(["other.step"]) })))).toEqual({ role: "maker-variant", origin: "mid", current: null });
    expect(one(file("gone.step", "G", "c", fork({ aheadBy: 3, changedPaths: new Set(["gone.step"]) })))).toEqual({ role: "own-design", origin: "f" });
  });

  it("g: a new path is the fork owner's own unless a maker holds its shape class", () => {
    expect(one(file("new.step", "N", "cN"))).toEqual({ role: "own-design", origin: "f" });
    expect(one(file("new.step", "N", "cM"), new Map([["cM", "mid"]]))).toEqual({ role: "folded", origin: "f", into: "mid", why: "maker-shape" });
    expect(() => one(file("", "N"))).toThrow();
  });
});

describe("one network", () => {
  it("a new path re-saving a copied part folds into the maker the copy names; a class several forks hold goes to the earliest fork", () => {
    const a = fork({ repo: "a/p", owner: "a", created: "2021-03-01" });
    const b = fork({ repo: "b/p", owner: "b", created: "2021-02-01" });
    const c = fork({ repo: "c/p", owner: "c", created: "2021-02-01" });
    const { roles } = forkNetworkLineage([
      file("m.step", "M", "cM", a), // copy: the class cM is the parent's
      file("renamed.step", "X1", "cM", b), // new path, the parent's shape: folds into mid
      file("bracket.step", "B1", "cB", a), file("bracket.step", "B2", "cB", c), file("bracket.step", "B3", "cB", b),
    ]);
    expect(roles).toEqual([
      { role: "maker-copy", origin: "mid" },
      { role: "folded", origin: "b", into: "mid", why: "maker-shape" },
      { role: "folded", origin: "a", into: "b", why: "other-fork-shape" },
      { role: "folded", origin: "c", into: "b", why: "other-fork-shape" },
      { role: "own-design", origin: "b" },
    ]);
  });

  it("twenty forks with every kind of damage add no origin beyond the makers", () => {
    const files: LineageFile[] = [];
    for (let i = 0; i < 20; i++) {
      const fk = fork({ repo: `f${i}/p`, owner: `f${i}`, created: `2021-01-${String(i + 1).padStart(2, "0")}`, aheadBy: 2, changedPaths: new Set(["m.step", `n${i}.step`]) });
      files.push(file("m.step", `M-${i}`, `cV${i}`, fk), file("r.step", "R", "cR", fk), file(`n${i}.step`, `N${i}`, "cM", fk));
    }
    const { roles, makerCurrent } = forkNetworkLineage(files, new Map([["cM", "mid"]]));
    const origins = new Set(roles.flatMap((r) => (r.role === "maker-variant" ? [] : [r.role === "folded" ? r.into : r.origin])));
    expect([...origins].sort()).toEqual(["mid", "root"]);
    expect(makerCurrent).toEqual([{ origin: "mid", blob: "M" }]);
  });
});

// Round 5d: bytes only the parent holds, and families.
describe("round 5d: bytes only the parent holds", () => {
  const rootT = { ...tree("root", [["a.step", "A"]]), repo: "root/p" };
  const midT = (k: number) => ({ ...tree(`mid${k}`, [["a.step", "A"], ["old.step", "O"]]), repo: `mid${k}/p` });
  const leaf = (k: number, j: number, o: Partial<LineageFork> = {}): LineageFork => ({ repo: `leaf${k}${j}/p`, owner: `leaf${k}${j}`, created: `2021-02-0${j + 1}`, parent: midT(k), source: rootT, aheadBy: 0, changedPaths: null, ...o });

  it("c2: the same bytes under two different parents predate them: nothing; under one parent: that parent's (c3)", () => {
    const two = forkNetworkLineage([file("old.step", "O", "cO", leaf(0, 0)), file("old.step", "O", "cO", leaf(1, 0))]).roles;
    expect(two).toEqual([0, 1].map(() => ({ role: "maker-variant", origin: "root", current: null, why: "predates-parents" })));
    const sameParent = forkNetworkLineage([file("old.step", "O", "cO", leaf(0, 0)), file("old.step", "O", "cO", leaf(0, 1))]).roles;
    expect(sameParent).toEqual([{ role: "maker-copy", origin: "mid0" }, { role: "maker-copy", origin: "mid0" }]);
    // the same shape class under other bytes counts as the same evidence
    const byClass = forkNetworkLineage([file("old.step", "O", "cO", leaf(0, 0)), file("x.step", "O2", "cO", leaf(1, 0, { parent: { ...midT(1), paths: new Map([["x.step", "O2"]]) } }))]).roles;
    expect(byClass.every((r) => r.role === "maker-variant")).toBe(true);
  });

  it("c1: a collected parent with a known comparison decides: untouched by it, nothing; touched by it, its design", () => {
    const mid: LineageFork = { repo: "mid0/p", owner: "mid0", created: "2021-01-01", parent: rootT, aheadBy: 0, changedPaths: null };
    const r = forkNetworkLineage([file("old.step", "O", "cO", mid), file("old.step", "O", "cO", leaf(0, 0))]).roles;
    expect(r).toEqual([{ role: "maker-variant", origin: "root", current: null }, { role: "maker-variant", origin: "root", current: null }]);
    const made: LineageFork = { ...mid, aheadBy: 1, changedPaths: new Set(["old.step"]) };
    const r2 = forkNetworkLineage([file("old.step", "O", "cO", made), file("old.step", "O", "cO", leaf(0, 0))]).roles;
    expect(r2).toEqual([{ role: "own-design", origin: "mid0" }, { role: "maker-copy", origin: "mid0" }]);
  });
});

describe("round 5d: families link candidates", () => {
  it("a candidate sharing only a maker's family is a variant of the maker's part: nothing", () => {
    const r = forkNetworkLineage([{ ...file("long.step", "L", "cL"), family: "F1" }], new Map(), new Map([["F1", "mid"]])).roles;
    expect(r).toEqual([{ role: "maker-variant", origin: "mid", current: null, why: "maker-family" }]);
    // a maker family reached through a copy in the network counts as well
    const viaCopy = forkNetworkLineage([{ ...file("m.step", "M", "cM"), family: "F2" }, { ...file("long.step", "L", "cL"), family: "F2" }]).roles;
    expect(viaCopy[1]).toEqual({ role: "maker-variant", origin: "mid", current: null, why: "maker-family" });
  });

  it("among forks: the first holds the design; the same class folds into it, a family relative counts nothing", () => {
    const a = fork({ repo: "a/p", owner: "a", created: "2021-01-01" });
    const b = fork({ repo: "b/p", owner: "b", created: "2021-02-01" });
    const c = fork({ repo: "c/p", owner: "c", created: "2021-03-01" });
    const r = forkNetworkLineage([{ ...file("p.step", "P1", "cP", a), family: "F" }, { ...file("p.step", "P2", "cP", b), family: "F" }, { ...file("q.step", "Q", "cQ", c), family: "F" }]).roles;
    expect(r).toEqual([
      { role: "own-design", origin: "a" },
      { role: "folded", origin: "b", into: "a", why: "other-fork-shape" },
      { role: "maker-variant", origin: "a", current: null, why: "fork-family" },
    ]);
  });
});
