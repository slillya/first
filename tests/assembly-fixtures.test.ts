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
    it(`n = ${n}: ${1 + 3 * n} mates, bolts pass through 1 mm clearance, separate groups unless fastened`, () => {
      const t0 = performance.now();
      const r = analyzeAssembly(boltedFlange(n).parts);
      const ms = performance.now() - t0;
      const e = check(r, flangeExpectation(n));
      // repeats: two flanges, n bolts, n nuts, each one part
      expect(r.instances.map((g) => g.parts.length).sort()).toEqual([2, n, n].sort());
      for (const g of r.instances) expect(g.basis).toBe("confirmed-identical");
      // the fit wording: 1 mm diametral clearance matches no preferred fit, and says why it compares
      const f = pair(r, "flange A", "bolt 1").fits[0];
      expect(f.role).toBe("pass-through");
      // hole 11 and shaft 10 lie in different ISO bands (over 10 up to 18, over 6 up to 10): compared in both (ruling RA10)
      expect(f.fit.statement).toMatch(/carries no tolerances\. The two sizes lie in different ISO 286 size bands[\s\S]*at nominal 11 mm \(over 10 up to 18 mm\) no ISO 286 preferred[\s\S]*at nominal 10 mm \(over 6 up to 10 mm\) no ISO 286 preferred/);
      // 11 mm is the medium clearance hole of M10 (package 98)
      expect(f.notes.join(" ")).toMatch(/11 mm is a listed clearance-hole size: M10 medium-fit clearance hole/);
      expect(f.notes.join(" ")).toMatch(/not located within \+\/- 0\.5 mm/);
      // nut on bolt: size on size, undecided
      expect(pair(r, "bolt 1", "nut 1").fits[0].fit.statement).toMatch(/size on size.*depends on tolerances the file does not carry/);
      expect(r.kinematics.undecided).toHaveLength(n);
      // a bolt in a pass-through hole, held by its head: it slides on flange A and lifts off one way (ruling RA3)
      const pf = pair(r, "flange A", "bolt 1").freedom;
      expect(pf.kind).toBe("planar");
      expect(pf.oneSided.map((o) => o.kind)).toEqual(["translation"]);
      // the joint reading assumes nothing about preload; the fastened reading is given in short and says one body
      expect(r.kinematics.reading).toBe("joint");
      expect([...r.kinematics.assumptions, ...r.kinematics.rigidGroups.flatMap((g) => g.basis)].join("\n")).not.toMatch(/preload|clamped/);
      expect(r.kinematics.otherReading!.reading).toBe("fastened");
      expect(r.kinematics.otherReading!.mobility).toEqual([0]);
      report(`A flange n=${n}`, r, ms, e);
    }, T);
});

describe("assembly analysis: B shaft in two bearings", () => {
  beforeAll(initKernel);
  it("10 mates; joint reading: six groups, every turn idle; fastened: two groups", () => {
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
      if (c > 0.22) {
        // play beyond H11/c11 at 6 mm (220 um): the pin passes through and only rests on leaf A by its head (ruling RA3)
        const pf = pair(r, "leaf A", "pin").freedom;
        expect(fit.role).toBe("pass-through");
        expect(pf.kind).toBe("planar");
        expect(pf.text).toMatch(/one way only: can move along \(0, 0, 1\)/);
      } else if (c > 0) {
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
        const c = p.interference!.centroid!;
        expect(Math.abs(c[1])).toBeLessThan(1e-6);
        expect(c[0]).toBeGreaterThan(GEAR.rt + GEAR.rr + GEAR.tipClearance - short - GEAR.rr - 1e-9);
        expect(c[0]).toBeLessThan(GEAR.rt);
      } else {
        expect(p.distance!.pointA[1]).toBeCloseTo(0, 6);
      }
      report(`D gears short ${short}`, r, ms, e);
    }, T);
});
