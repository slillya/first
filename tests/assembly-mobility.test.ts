// Package 36, round 2, ruling RA7: mobility, redundancy and the mobility after a small perturbation of the joints,
// per connected set, on planar linkages built with the kernel (tests/fixtures/assembly-cases.ts).
//
// Every joint of the linkages is a boss d 7.9 in a bore d 8 (c = 0.1 mm, within H11/c11 at 8 mm, 260 um: it guides)
// with the upper part resting on the lower one: a coaxial mate (4 rows) and a planar contact (adds the axial row), so
// each joint contributes rank 5. With p moving links (6 p unknowns) and mobility M, the rank of all rows is 6 p - M,
// and redundant = 5 j - (6 p - M) by the definition "sum of the joints' ranks minus the rank of all rows".
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { analyzeAssembly, type AssemblyPart, type ConnectedSet } from "../src/assembly/analysis";
import { box, clevis, dowels, doubleParallelogram, fiveBar, fourBar, parallelogram, triangle } from "./fixtures/assembly-cases";

const T = 300_000;
const FLAG = "moves only with these exact dimensions, or only infinitesimally (a dead-centre position or a parallel linkage): not told apart here";

function set(parts: AssemblyPart[]): ConnectedSet {
  const r = analyzeAssembly(parts, { identify: false });
  expect(r.kinematics.sets).toHaveLength(1);
  const s = r.kinematics.sets[0];
  // the perturbation is stated: 0.1 percent of the model's half diagonal, three seeded trials
  expect(s.nearby.trials).toBe(3);
  expect(s.nearby.why).toMatch(/seeded random direction/);
  return s;
}

describe("RA7: mobility, redundancy, mobility nearby", () => {
  beforeAll(initKernel);
  it("four-bar: mobility 1, still 1 nearby; 4 joints: redundant 20 - (18 - 1) = 3", () => {
    const s = set(fourBar());
    expect([s.mobility, s.mobilityNearby, s.redundant]).toEqual([1, 1, 3]);
    expect(s.text).not.toContain(FLAG);
  }, T);
  it("parallelogram: mobility 1, still 1 nearby (a four-bar with other lengths still moves); redundant 3", () => {
    const s = set(parallelogram());
    expect([s.mobility, s.mobilityNearby, s.redundant]).toEqual([1, 1, 3]);
  }, T);
  it("double parallelogram: mobility 1 only at these exact lengths, 0 nearby, flagged; 6 joints: 30 - (24 - 1) = 7", () => {
    const s = set(doubleParallelogram());
    expect([s.mobility, s.mobilityNearby, s.redundant]).toEqual([1, 0, 7]);
    expect(s.text).toContain(FLAG);
  }, T);
  it("triangle: mobility 0; 3 joints: 15 - 12 = 3", () => {
    const s = set(triangle([20, 22]));
    expect([s.mobility, s.mobilityNearby, s.redundant]).toEqual([0, 0, 3]);
  }, T);
  it("flat triangle (pins in a line): mobility 1 at this dead centre, 0 nearby, flagged; 15 - (12 - 1) = 4", () => {
    const s = set(triangle([20, 0]));
    expect([s.mobility, s.mobilityNearby, s.redundant]).toEqual([1, 0, 4]);
    expect(s.text).toContain(FLAG);
  }, T);
  it("five-bar: mobility 2; 5 joints: 25 - (24 - 2) = 3", () => {
    const s = set(fiveBar());
    expect([s.mobility, s.mobilityNearby, s.redundant]).toEqual([2, 2, 3]);
  }, T);
  it("two captured dowels and a face: mobility 0 besides the dowels' idle turns, over-constrained, said in words", () => {
    // plate A fixed; plate B rests on A (planar, rank 3); each dowel size on size in a blind hole of each plate
    // (joint reading: coaxial 4 rows plus the hole's floor or ceiling, rank 5): 3 + 4 x 5 = 23. Unknowns 3 x 6 = 18;
    // both-way motions: the two dowels' spins only (idle), so the rank is 18 - 2 = 16: redundant 23 - 16 = 7.
    const s = set(dowels(3));
    expect([s.mobility, s.redundant]).toEqual([0, 7]);
    expect(s.idle).toHaveLength(2);
    // ruling A13: worded as information, with the remedy for two round pins
    expect(s.text).toMatch(/redundant constraints 7 \(information, not a fault\): the joints constrain 7 motions more than once/);
    expect(s.text).toMatch(/2 round pins \(dowel 1, dowel 2\) locate plate A on plate B: .*a diamond \(relieved\) pin or a slotted hole for the second removes that/);
    expect(s.text).not.toMatch(/fault:|error|wrong/);
  }, T);
  it("a part that touches nothing is listed as unconnected, not as a one-part group", () => {
    const r = analyzeAssembly([...clevis(), { shape: box([100, 0, 0], [110, 10, 10]), name: "lone" }], { identify: false });
    expect(r.kinematics.unconnected).toEqual([3]);
    expect(r.kinematics.rigidGroups.flatMap((g) => g.parts)).not.toContain(3);
  }, T);
});
