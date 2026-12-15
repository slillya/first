// Plan package 36 acceptance, fixtures A to D: bolted flange, shaft in bearings, hinge, gear pair, each built with
// the kernel from stated dimensions; mates, clearances, areas, interference and joint freedoms against closed form.
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { analyzeAssembly, type AssemblyReport } from "../src/assembly/analysis";
import { boltedFlange, gearPair, hinge, shaftInBearings, GEAR } from "./fixtures/assemblies";
import { check } from "./fixtures/assembly-checks";
import { flangeExpectation, gearExpectation, hingeExpectation, shaftExpectation } from "./fixtures/assembly-expect";

const T = 600_000;
const name = (r: AssemblyReport, i: number) => r.parts[i].name;
const pair = (r: AssemblyReport, a: string, b: string) => r.pairs.find((p) => [name(r, p.a), name(r, p.b)].sort().join("|") === [a, b].sort().join("|"))!;

function report(label: string, r: AssemblyReport, ms: number, e: ReturnType<typeof check>) {
  console.log(`[assembly] ${label}: ${ms.toFixed(0)} ms, mates ${e.mates}, worst clearance error ${e.clearance.toExponential(2)} mm, worst volume error ${(e.volume * 100).toExponential(2)} %, worst area error ${(e.area * 100).toExponential(2)} %, groups ${r.kinematics.rigidGroups.length}, joints ${r.kinematics.joints.map((j) => j.freedom.kind).join(", ") || "none"}`);
}

describe("assembly analysis: A bolted flange", () => {
  beforeAll(initKernel);
  for (const n of [4, 6, 8])
    it(`n = ${n}: ${1 + 5 * n} mates, bolts in 1 mm clearance, one rigid group`, () => {
      const t0 = performance.now();
      const r = analyzeAssembly(boltedFlange(n).parts);
      const ms = performance.now() - t0;
      const e = check(r, flangeExpectation(n));
      // repeats: two flanges, n bolts, n nuts, each one part
      expect(r.instances.map((g) => g.parts.length).sort()).toEqual([2, n, n].sort());
      for (const g of r.instances) expect(g.basis).toBe("confirmed-identical");
      // the fit wording: 1 mm diametral clearance at 10 mm matches no preferred fit, and says why it compares
      const f = pair(r, "flange A", "bolt 1").fits.find((x) => x.role === "guide")!;
      expect(f.fit.statement).toMatch(/carries no tolerances; for comparison only/);
      // nut on bolt: size on size
      expect(pair(r, "bolt 1", "nut 1").fits[0].fit.statement).toMatch(/size on size.*depends on tolerances the file does not carry/);
      // without the fastened reading a bolt could withdraw: pair freedom of bolt against flange A
      const pf = pair(r, "flange A", "bolt 1").freedom;
      expect(pf.kind).toBe("revolute");
      expect(pf.oneSided.map((o) => o.kind)).toEqual(["translation"]);
      // the group is held by the assumed thread and preload, and says so
      expect(r.kinematics.rigidGroups[0].basis.join("\n")).toMatch(/taken as fastened[\s\S]*clamped|clamped[\s\S]*taken as fastened/);
      report(`A flange n=${n}`, r, ms, e);
    }, T);
});

describe("assembly analysis: B shaft in two bearings", () => {
  beforeAll(initKernel);
  it("10 mates, two rigid groups, revolute about the shaft axis", () => {
    const t0 = performance.now();
    const r = analyzeAssembly(shaftInBearings().parts);
    const ms = performance.now() - t0;
    const e = check(r, shaftExpectation());
    // the bearing mates carry their assumption
    for (const m of r.mates.filter((x) => x.type === "bearing")) expect(m.assumption).toMatch(/rolling elements are not modelled/);
    // pass-throughs are reported as coaxial but make no mate
    expect(pair(r, "housing", "shaft").fits.every((f) => f.role === "pass-through")).toBe(true);
    expect(pair(r, "housing", "shaft").mates).toEqual([]);
    report("B shaft in bearings", r, ms, e);
  }, T);
});

describe("assembly analysis: C hinge", () => {
  beforeAll(initKernel);
  for (const c of [0.02, 0.1, 0.5, -0.03])
    it(`pin with diametral clearance ${c}`, () => {
      const t0 = performance.now();
      const r = analyzeAssembly(hinge(c).parts);
      const ms = performance.now() - t0;
      const e = check(r, hingeExpectation(c));
      const fit = pair(r, "leaf A", "pin").fits[0];
      if (c === 0.02) expect(fit.fit.matches.map((m) => m.fit)).toEqual(expect.arrayContaining(["H7/g6"]));
      if (c > 0) {
        // what the pin itself can do: turn in the leaves, and leave upward (held by its head on one side only)
        const pf = pair(r, "leaf A", "pin").freedom;
        expect(pf.kind).toBe("revolute");
        expect(pf.text).toMatch(/one way only: can move along \(0, 0, 1\)/);
      } else {
        expect(fit.kind).toBe("interference");
        expect(fit.fit.statement).toMatch(/interference 0\.03 mm/);
      }
      report(`C hinge ${c}`, r, ms, e);
    }, T);
});

describe("assembly analysis: D gear pair", () => {
  beforeAll(initKernel);
  for (const short of [0, 1])
    it(short ? `centre distance ${short} mm short: interference between the teeth` : "nominal centre distance: 0.5 mm tip clearance", () => {
      const t0 = performance.now();
      const r = analyzeAssembly(gearPair(short).parts);
      const ms = performance.now() - t0;
      const e = check(r, gearExpectation(short));
      const p = pair(r, "gear 1", "gear 2");
      expect(p.mates).toEqual([]);
      if (short) {
        // the overlap sits on the line of centres, at the tip of gear 1's tooth
        const c = p.interference!.centroid;
        expect(Math.abs(c[1])).toBeLessThan(1e-6);
        expect(c[0]).toBeGreaterThan(GEAR.rt + GEAR.rr + GEAR.tipClearance - short - GEAR.rr - 1e-9);
        expect(c[0]).toBeLessThan(GEAR.rt);
      } else {
        expect(p.distance!.pointA[1]).toBeCloseTo(0, 6);
      }
      report(`D gears short ${short}`, r, ms, e);
    }, T);
});
