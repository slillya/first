// Catalog step 1: the friction limit declared, the two vacuum entries tested by the scaling check, one example of values of its own.
import { describe, expect, it } from "vitest";
import { findCalc, runCalc } from "../src/eng/catalog";

describe("the friction limit is a declared limit", () => {
  const a = { effectiveVacuumKpa: 60, sealedAreaMm2: 90000, safetyFactor: 1.6, lateralForce: 85 };
  it("2 is accepted and 2.0001 is refused with a sentence that names the argument and the limit", () => {
    expect(runCalc("cutting.vacuumSlidingHoldDown", { ...a, friction: 2 }).results.capacity.value as number).toBeCloseTo((2 * 60 * 90000 * 1e-3) / 1.6, 9);
    expect(() => runCalc("cutting.vacuumSlidingHoldDown", { ...a, friction: 2.0001 })).toThrow(/friction.*2\.0001.*(<= 2|at most 2)/);
    expect(findCalc("cutting.vacuumSlidingHoldDown")!.args.friction.max).toBe(2);
    expect(findCalc("cutting.vacuumSlidingHoldDown")!.check).toBeUndefined();
  });
});

describe("the vacuum entries are tested by the scaling check, not exempt", () => {
  it("no exemption, and the pressure maximum of one atmosphere is declared", () => {
    for (const id of ["cutting.vacuumSlidingHoldDown", "cutting.vacuumLiftingHoldDown"]) {
      expect(findCalc(id)!.scaling, id).toBeUndefined();
      expect(findCalc(id)!.args.effectiveVacuumKpa.max, id).toBe(101.325);
    }
  });
});

describe("stress range for a different life", () => {
  it("143 MPa at 2.4e6 cycles, for 7.3e4 cycles with m = 3.2: 143 exp(ln(2.4e6 / 7.3e4) / 3.2) = 425.955 MPa", () => {
    // ln(2.4e6) = 14.69098, ln(7.3e4) = 11.19821, difference 3.49277, over 3.2 = 1.091489, exp = 2.97869, times 143 = 425.955
    const want = 143 * Math.exp(Math.log(2.4e6 / 7.3e4) / 3.2);
    expect(want).toBeCloseTo(425.955, 3);
    const c = findCalc("fatigue.stressRangeFromLifeScaling")!;
    expect(c.example.args).toEqual({ range1: 143, N1: 2.4e6, N2: 7.3e4, m: 3.2 });
    expect(Math.abs((c.example.expect.value as number) - want) / want).toBeLessThan(1e-12);
    expect(Math.abs((runCalc(c.id, c.example.args).results.value.value as number) - want) / want).toBeLessThan(1e-12);
  });
});
