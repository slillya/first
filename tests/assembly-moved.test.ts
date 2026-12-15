// Plan package 36 acceptance, fixture F: the assemblies of A to E moved as a whole by rigid motions, and written to
// one STEP file by the kernel and read back. The same closed-form expectations hold (mapped by the motion), and
// the results agree with those of the built assembly.
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { analyzeAssembly, partsFromStep, type AssemblyReport } from "../src/assembly/analysis";
import { boltedFlange, gearPair, hinge, motionOf, movedFixture, planted, shaftInBearings, stepOf, type Fixture, type Motion } from "./fixtures/assemblies";
import { check, sameResults, type Expect } from "./fixtures/assembly-checks";
import { flangeExpectation, gearExpectation, hingeExpectation, shaftExpectation } from "./fixtures/assembly-expect";

const T = 900_000;
const MOTIONS: Motion[] = [
  { axis: [0.3, -0.5, 0.8], angle: 37.3, translation: [120.5, -73.25, 41.125] },
  { axis: [-0.9, 0.2, 0.15], angle: 211.7, translation: [-250, 180.75, -99.5] },
];

const SPHERE_VOLUME = (Math.PI * 2 * 2 * (3 * 6 - 2)) / 3; // cap of a sphere R 6, 2 deep
const CASES: { label: string; make: () => Fixture; exp: Expect }[] = [
  { label: "A flange n=6", make: () => boltedFlange(6), exp: flangeExpectation(6) },
  { label: "B shaft in bearings", make: shaftInBearings, exp: shaftExpectation() },
  { label: "C hinge 0.1", make: () => hinge(0.1), exp: hingeExpectation(0.1) },
  { label: "C hinge -0.03", make: () => hinge(-0.03), exp: hingeExpectation(-0.03) },
  { label: "D gears nominal", make: () => gearPair(0), exp: gearExpectation(0) },
  { label: "D gears 1 mm short", make: () => gearPair(1), exp: gearExpectation(1) },
  { label: "E sphere 2 mm in", make: () => planted("sphere", 2).fixture, exp: { mates: [], interference: [{ a: "block", b: "sphere", volume: SPHERE_VOLUME }] } },
];

async function fromStep(f: Fixture): Promise<Fixture> {
  const parts = await partsFromStep(stepOf(f));
  expect(parts).toHaveLength(f.parts.length);
  // the reader gives no names: the solids come back in file order, which the volumes confirm in sameResults
  return { name: `${f.name} (STEP)`, parts: parts.map((p, i) => ({ shape: p.shape, name: f.parts[i].name })) };
}

const fmt = (e: ReturnType<typeof check>) => `mates ${e.mates}, clearance error ${e.clearance.toExponential(2)} mm, volume error ${(100 * e.volume).toExponential(2)} %, area error ${(100 * e.area).toExponential(2)} %`;

describe("assembly analysis: F moved and STEP copies", () => {
  beforeAll(initKernel);
  for (const c of CASES)
    it(c.label, async () => {
      const built = c.make();
      const base: AssemblyReport = analyzeAssembly(built.parts);
      check(base, c.exp);
      const step = analyzeAssembly((await fromStep(built)).parts);
      const es = check(step, c.exp);
      sameResults(base, step);
      console.log(`[assembly] F ${c.label} STEP copy: ${fmt(es)}`);
      for (const [k, m] of MOTIONS.entries()) {
        const moved = movedFixture(built, m);
        const t0 = performance.now();
        const r = analyzeAssembly(moved.parts);
        const ms = performance.now() - t0;
        const e = check(r, c.exp, motionOf(m));
        sameResults(base, r);
        const rs = analyzeAssembly((await fromStep(moved)).parts);
        const e2 = check(rs, c.exp, motionOf(m));
        sameResults(base, rs);
        console.log(`[assembly] F ${c.label} motion ${k + 1}: ${fmt(e)}, ${ms.toFixed(0)} ms; its STEP copy: ${fmt(e2)}`);
      }
    }, T);
});
