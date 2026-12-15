// Kernel-free checks of the motion analysis (src/assembly/analysis/kinematics.ts, linalg.ts): null spaces, the
// cone feasibility solver, classification of joint types, unilateral contacts and the fastened reading.
import { describe, expect, it } from "vitest";
import { coneFeasible, nullspace } from "../src/assembly/analysis/linalg";
import { analyzeSystem, axialRow, classify, coaxialRows, pairFreedom, planarRows, type Frame, type KinMate } from "../src/assembly/analysis/kinematics";
import { fitComparison } from "../src/assembly/analysis/fitwording";

const F: Frame = { c: [0, 0, 0], L: 50 };
const Z: [number, number, number] = [0, 0, 1];
const square = (z: number, h = 10): [number, number, number][] => [[-h, -h, z], [h, -h, z], [h, h, z], [-h, h, z]];

describe("linear algebra", () => {
  it("null space of a rank-deficient matrix", () => {
    const N = nullspace([[1, 2, 3], [2, 4, 6], [0, 1, 1]], 3);
    expect(N).toHaveLength(1);
    const v = N[0];
    expect(Math.abs(v[0] + 2 * v[1] + 3 * v[2])).toBeLessThan(1e-12);
    expect(Math.abs(v[1] + v[2])).toBeLessThan(1e-12);
  });
  it("cone feasibility: x >= 0, y >= 0, x + y >= 1 is feasible; x >= 0, -x >= 0, x >= 1 is not", () => {
    const z = coneFeasible([[1, 0], [0, 1]], [1, 1], 2)!;
    expect(z[0] + z[1]).toBeGreaterThanOrEqual(1 - 1e-9);
    expect(coneFeasible([[1], [-1]], [1], 1)).toBeNull();
  });
});

describe("joint classification", () => {
  const mate = (rows: { bilateral?: number[][]; unilateral?: number[][] }, kind: KinMate["kind"] = "coaxial"): KinMate => ({ a: 0, b: 1, kind, bilateral: rows.bilateral ?? [], unilateral: rows.unilateral ?? [], label: "m" });
  const axis = { point: [10, 5, 0] as [number, number, number], direction: Z };
  it("coaxial alone: cylindrical about the axis", () => {
    const f = pairFreedom(F, [mate({ bilateral: coaxialRows(F, axis, [0, 20]) })]);
    expect(f.kind).toBe("cylindrical");
    expect(f.axis!.point[0]).toBeCloseTo(10, 9);
    expect(f.axis!.point[1]).toBeCloseTo(5, 9);
  });
  it("coaxial plus axial stop both ways: revolute", () => {
    expect(pairFreedom(F, [mate({ bilateral: [...coaxialRows(F, axis, [0, 20]), axialRow(F, axis)] })]).kind).toBe("revolute");
  });
  it("coaxial plus one shoulder: revolute both ways, and it can leave one way only", () => {
    // b sits on a's face at z = 0 (a's outward normal +z): b can lift along +z, not sink
    const f = pairFreedom(F, [mate({ bilateral: coaxialRows(F, axis, [0, 20]) }), mate({ unilateral: planarRows(F, Z, square(0, 3).map(([x, y, z]) => [x + 10, y + 5, z])) }, "planar")]);
    expect(f.kind).toBe("revolute");
    expect(f.oneSided.map((o) => [o.kind, ...o.direction.map((x) => Math.round(x * 1e9) / 1e9)])).toEqual([["translation", 0, 0, 1]]);
  });
  it("one planar contact: planar, lifts off one way", () => {
    const f = pairFreedom(F, [mate({ unilateral: planarRows(F, Z, square(0)) }, "planar")]);
    expect(f.kind).toBe("planar");
    expect(f.oneSided).toHaveLength(1);
  });
  it("two opposed planar contacts (a slot): planar both ways, nothing one way", () => {
    const f = pairFreedom(F, [mate({ unilateral: planarRows(F, Z, square(0)) }, "planar"), mate({ unilateral: planarRows(F, [0, 0, -1], square(5)) }, "planar")]);
    expect(f.kind).toBe("planar");
    expect(f.oneSided).toEqual([]);
  });
  it("prismatic and spherical spaces are named", () => {
    expect(classify(F, [[0, 0, 0, 1, 0, 0]]).kind).toBe("prismatic");
    // rotations about the point (1, 2, 3): v = r x w at the origin
    const r = [1, 2, 3];
    const tw = (w: number[]) => [w[0] * F.L, w[1] * F.L, w[2] * F.L, r[1] * w[2] - r[2] * w[1], r[2] * w[0] - r[0] * w[2], r[0] * w[1] - r[1] * w[0]];
    const basis = [tw([1, 0, 0]), tw([0, 1, 0]), tw([0, 0, 1])];
    const n = basis.map((b) => Math.hypot(...b));
    const c = classify(F, basis.map((b, i) => b.map((x) => x / n[i])));
    expect(c.kind).toBe("spherical");
    expect(c.axis!.point.map((x) => Math.round(x * 1e6) / 1e6)).toEqual([1, 2, 3]);
  });
});

describe("fastened reading", () => {
  it("a collar size on size on a shaft, clamping a plate: one rigid group; frictionless, it could spin and slide", () => {
    // parts: 0 plate (hole), 1 shaft with head on the plate's top face, 2 collar under the plate, size on size on the shaft
    const ax = { point: [0, 0, 0] as [number, number, number], direction: Z };
    const ring = (z: number): [number, number, number][] => [[8, 0, z], [0, 8, z], [-8, 0, z], [0, -8, z]];
    const mates: KinMate[] = [
      { a: 0, b: 1, kind: "coaxial", bilateral: coaxialRows(F, ax, [0, 10]), unilateral: [], label: "shaft in plate (clearance)" },
      { a: 0, b: 1, kind: "planar", bilateral: [], unilateral: planarRows(F, Z, ring(10)), label: "head on plate" },
      { a: 0, b: 2, kind: "planar", bilateral: [], unilateral: planarRows(F, [0, 0, -1], ring(0)), label: "collar under plate" },
      { a: 1, b: 2, kind: "coaxial", bilateral: coaxialRows(F, ax, [-5, 0]), unilateral: [], fastened: true, label: "collar on shaft (size on size)" },
    ];
    const s = analyzeSystem(F, 3, mates);
    expect(s.rigidGroups.map((g) => g.parts)).toEqual([[0, 1, 2]]);
    expect([...s.clamped].sort()).toEqual([1, 2]);
    // without the fastened collar the shaft can be pulled out upward
    const free = analyzeSystem(F, 3, mates.map((m) => ({ ...m, fastened: false })));
    expect(free.rigidGroups).toHaveLength(3);
    const j = free.joints.find((x) => x.groupA === 0 && x.groupB === 1)!;
    expect(j.freedom.kind).toBe("revolute");
    expect(j.freedom.oneSided[0].direction[2]).toBeCloseTo(1, 9);
  });
});

describe("fit wording", () => {
  it("never assigns a class: modelled sizes, and preferred fits only as a labelled comparison", () => {
    const c = fitComparison(25.024, 25);
    expect(c.statement).toMatch(/^modelled diametral clearance 0\.024 mm \(hole 25\.024 mm, shaft 25 mm\)\. The geometry carries no tolerances; for comparison only/);
    // 25 H7/g6 is 7 to 41 um (the catalog's own example); 24 um lies inside it
    expect(c.matches.map((m) => m.fit)).toContain("H7/g6");
    for (const m of c.matches) expect(24).toBeGreaterThanOrEqual(m.minClearanceUm), expect(24).toBeLessThanOrEqual(m.maxClearanceUm);
    expect(fitComparison(25, 25).statement).toBe("modelled size on size (hole 25 mm, shaft 25 mm): the fit depends on tolerances the file does not carry");
    expect(fitComparison(25, 25.03).statement).toMatch(/diametral interference 0\.03 mm/);
    expect(fitComparison(25, 20).matches).toEqual([]);
  });
});
