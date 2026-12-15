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
