// The cutting model of a CNC router (src/eng/cutting.ts) and the unit labels it needed (benchmark/units.ts).
// Hand-derived values: plan section 8.2 test vectors, re-derived from the stated formulas. Grade V1.
import { describe, expect, it } from "vitest";
import * as cut from "../src/eng/cutting";
import { CALCS, findCalc, runCalc } from "../src/eng/catalog";
import { convert, unitDimension } from "../benchmark/units";

const near = (got: number, want: number, digits = 4) => expect(Math.abs(got - want) / Math.abs(want), `${got} vs ${want}`).toBeLessThan(0.5 * 10 ** (1 - digits));

/** Small seeded generator, so the sweeps are the same on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("the new unit labels (mm/min, m/min, mm3/min, cm3/min, mm3/s)", () => {
  it("round-trip: 1080 mm/min = 18 mm/s = 1.08 m/min", () => {
    expect(convert(1080, "mm/min", "mm/s")).toBeCloseTo(18, 12);
    expect(convert(1080, "mm/min", "m/min")).toBeCloseTo(1.08, 12);
    expect(convert(1.08, "m/min", "mm/min")).toBeCloseTo(1080, 9);
    expect(convert(18, "mm/s", "mm/min")).toBeCloseTo(1080, 9);
    expect(convert(1, "m/min", "m/s")).toBeCloseTo(1 / 60, 15);
    expect(unitDimension("m/min")).toBe("velocity");
  });
  it("round-trip: 12,960 mm3/min = 12.96 cm3/min = 216 mm3/s", () => {
    expect(convert(12960, "mm3/min", "cm3/min")).toBeCloseTo(12.96, 12);
    expect(convert(12960, "mm3/min", "mm3/s")).toBeCloseTo(216, 10);
    expect(convert(12.96, "cm3/min", "mm3/min")).toBeCloseTo(12960, 8);
    expect(convert(216, "mm3/s", "mm3/min")).toBeCloseTo(12960, 8);
    expect(unitDimension("mm3/min")).toBe("volumeFlow");
    expect(() => convert(1, "mm3/min", "mm/min")).toThrow(/different dimensions/);
  });
});

describe("plan section 8.2 test vectors", () => {
  it("rated torque 0.8754 N.m and 1.65 kW available at 18,000 rev/min (2.2 kW at 24,000 rev/min)", () => {
    near(cut.spindleTorque(2.2, 24000), 0.8754); // 2.75 / pi = 0.87535; the plan printed 0.8753 from the rounded constant 9549
    near(cut.spindlePowerAvailable(2.2, 18000, 24000), 1.65);
    near(cut.spindlePowerAvailable(2.2, 24000, 24000), 2.2);
  });
  it("aluminium slot: D 6, z 2, n 18000, fz 0.03, ae 6, ap 2, kc 1000", () => {
    const Vc = cut.cuttingSpeed(6, 18000);
    const vf = cut.feedRate(0.03, 2, 18000);
    const Q = cut.removalRate(6, 2, vf);
    const Pc = cut.cuttingPower(1000, Q);
    const Ft = cut.tangentialForce(Pc, Vc);
    near(Vc, 339.29);
    near(vf, 1080);
    near(Q, 12960);
    near(Pc, 0.216);
    near(Ft, 38.2, 3);
    near(cut.toolDeflection(Ft, 25, 600000, 6, 0.8), 0.01272, 4);
    near(cut.toolDeflection(Ft, 25, 600000, 6), 0.01272, 4); // the default core ratio is 0.8
  });
  it("MDF slot: D 8, z 2, n 18000, fz 0.1, ae 8, ap 10, kc 30", () => {
    const Vc = cut.cuttingSpeed(8, 18000);
    const vf = cut.feedRate(0.1, 2, 18000);
    const Q = cut.removalRate(8, 10, vf);
    const Pc = cut.cuttingPower(30, Q);
    near(vf, 3600);
    near(Q, 288000);
    near(Pc, 0.144);
    near(Vc, 452.39);
    near(cut.tangentialForce(Pc, Vc), 19.1, 3);
  });
});

describe("inverses undo their forward functions over a seeded sweep", () => {
  const r = rng(51);
  const between = (a: number, b: number) => a + (b - a) * r();
  it("speed for surface speed", () => {
    for (let i = 0; i < 200; i++) {
      const D = between(0.5, 40);
      const n = between(1000, 30000);
      const back = cut.speedForSurfaceSpeed(cut.cuttingSpeed(D, n), D);
      expect(Math.abs(back - n) / n).toBeLessThan(1e-12);
    }
  });
  it("feed per tooth for a chip thickness, both below and above half engagement", () => {
    for (let i = 0; i < 300; i++) {
      const D = between(1, 25);
      const ae = D * between(0.01, 1);
      const fz = between(0.005, 0.3);
      if (cut.chipThinningNeglectedTerm(fz, ae, D) > cut.CHIP_FORMULA_NEGLECTED_LIMIT) continue; // refused: the formula has broken down there
      const h = cut.maxChipThickness(fz, ae, D);
      expect(Math.abs(cut.feedPerToothForChipThickness(h, ae, D) - fz) / fz).toBeLessThan(1e-12);
      const fz2 = between(0.005, 0.3);
      let found: number;
      try {
        found = cut.feedPerToothForChipThickness(fz2, ae, D);
      } catch (e) {
        expect(String(e)).toMatch(/broken down/); // the only refusal possible here: the feed that gives this chip breaks the formula
        continue;
      }
      expect(Math.abs(cut.maxChipThickness(found, ae, D) - fz2) / fz2).toBeLessThan(1e-12);
    }
  });
});

describe("chip thickness", () => {
  it("is continuous at ae = D/2 and equals fz there", () => {
    for (const [fz, D] of [[0.03, 6], [0.1, 8], [0.05, 3.175]]) {
      const half = cut.maxChipThickness(fz, D / 2, D);
      expect(half).toBe(fz);
      expect(Math.abs(cut.maxChipThickness(fz, (D / 2) * (1 - 1e-9), D) - fz) / fz).toBeLessThan(1e-9);
      expect(Math.abs(cut.maxChipThickness(fz, (D / 2) * (1 + 1e-9), D) - fz) / fz).toBeLessThan(1e-9);
    }
  });
  it("is thinner than fz below half engagement and exactly fz above it", () => {
    expect(cut.maxChipThickness(0.1, 1, 8)).toBeCloseTo(0.025 * Math.sqrt(7), 12);
    expect(cut.maxChipThickness(0.1, 1, 8)).toBeLessThan(0.1);
    expect(cut.maxChipThickness(0.1, 6, 8)).toBe(0.1);
    expect(cut.feedPerToothForChipThickness(0.05, 1, 8)).toBeCloseTo(0.2 / Math.sqrt(7), 12);
  });
  it("the mean chip thickness of a slot is 2 fz / pi, and pi/3 gives 0.15/pi", () => {
    for (const fz of [0.01, 0.03, 0.1]) expect(cut.meanChipThickness(fz, 8, 8)).toBeCloseTo((2 * fz) / Math.PI, 14);
    expect(cut.meanChipThickness(0.1, 2, 8)).toBeCloseTo(0.15 / Math.PI, 12);
  });
  it("the mean never exceeds the largest chip thickness", () => {
    const r = rng(7);
    for (let i = 0; i < 200; i++) {
      const D = 1 + 20 * r();
      const ae = D * (0.01 + 0.99 * r());
      expect(cut.meanChipThickness(0.1, ae, D)).toBeLessThanOrEqual(cut.maxChipThickness(0.1, ae, D) * (1 + 1e-12));
    }
  });
});

describe("other formulas", () => {
  it("specific cutting force: (1/16)^(-1/4) = 2", () => {
    expect(cut.specificCuttingForce(2000, 0.25, 0.0625)).toBeCloseTo(4000, 9);
    expect(cut.specificCuttingForce(2000, 0, 0.3)).toBe(2000);
  });
  it("spindle power needed, vacuum hold-down (kPa x mm^2 = 1e-3 N)", () => {
    expect(cut.spindlePowerNeeded(0.216, 0.8)).toBeCloseTo(0.27, 12);
    expect(cut.vacuumSlidingHoldDown(0.35, 60, 90000, 1.6, 85)).toEqual({ capacity: 1181.25, ratio: 13.897058823529411 });
    expect(cut.vacuumLiftingHoldDown(60, 90000, 1.6, 45)).toEqual({ capacity: 3375, ratio: 75 });
  });
  it("deflection scales with L^3 and D^-4", () => {
    const d0 = cut.toolDeflection(10, 20, 600000, 6);
    expect(cut.toolDeflection(10, 40, 600000, 6) / d0).toBeCloseTo(8, 12);
    expect(cut.toolDeflection(10, 20, 600000, 12) / d0).toBeCloseTo(1 / 16, 12);
    expect(cut.toolDeflection(10, 20, 600000, 6, 1) / d0).toBeCloseTo(0.8 ** 4, 12);
  });
});

describe("millingCut equals the separate functions", () => {
  const a = { D: 6, z: 2, n: 18000, fz: 0.03, ae: 6, ap: 2, kc: 1000, efficiency: 0.8, ratedPowerKw: 2.2, ratedSpeedRpm: 24000 };
  it("with kc and the spindle", () => {
    const m = cut.millingCut(a);
    const vf = cut.feedRate(0.03, 2, 18000);
    const Q = cut.removalRate(6, 2, vf);
    const Pc = cut.cuttingPower(1000, Q);
    expect(m.surfaceSpeed).toBe(cut.cuttingSpeed(6, 18000));
    expect(m.feedRate).toBe(vf);
    expect(m.maxChipThickness).toBe(cut.maxChipThickness(0.03, 6, 6));
    expect(m.meanChipThickness).toBe(cut.meanChipThickness(0.03, 6, 6));
    expect(m.removalRate).toBe(Q);
    expect(m.specificCuttingForce).toBe(1000);
    expect(m.cuttingPower).toBe(Pc);
    expect(m.spindlePowerNeeded).toBe(cut.spindlePowerNeeded(Pc, 0.8));
    expect(m.tangentialForce).toBe(cut.tangentialForce(Pc, m.surfaceSpeed));
    expect(m.toolTorque).toBe(cut.spindleTorque(Pc, 18000));
    expect(m.powerAvailable).toBe(cut.spindlePowerAvailable(2.2, 18000, 24000));
    expect(m.availableToNeededRatio).toBe((m.powerAvailable as number) / m.spindlePowerNeeded);
  });
  it("with kc1 and mc the force law is taken at the mean chip thickness; without the spindle the margin is null", () => {
    const { kc: _kc, ratedPowerKw: _p, ratedSpeedRpm: _s, ...rest } = a;
    const m = cut.millingCut({ ...rest, kc1: 2000, mc: 0.25 });
    expect(m.specificCuttingForce).toBe(cut.specificCuttingForce(2000, 0.25, cut.meanChipThickness(0.03, 6, 6)));
    expect(m.powerAvailable).toBeNull();
    expect(m.availableToNeededRatio).toBeNull();
  });
  it("the torque at the tool is the tangential force times the radius (exact constant), on a cut that is not the plan vector", () => {
    const m = cut.millingCut({ D: 10, z: 3, n: 15000, fz: 0.04, ae: 4, ap: 3, kc: 700, efficiency: 0.7 });
    const want = (m.tangentialForce * 10) / 2000;
    expect(Math.abs(m.toolTorque - want) / want).toBeLessThan(1e-12);
  });
  it("the catalog entry returns the same numbers", () => {
    const r = runCalc("cutting.millingCut", a).results;
    const m = cut.millingCut(a);
    for (const [k, v] of Object.entries(m)) expect(r[k].value, k).toBe(v);
  });
});

describe("refusals name the argument and the rule", () => {
  const bad = [NaN, Infinity, 0, -1];
  it("sizes that are not finite, zero or negative", () => {
    for (const x of bad) {
      expect(() => cut.cuttingSpeed(x, 18000)).toThrow(/tool diameter D must be a finite number greater than 0/);
      expect(() => cut.cuttingSpeed(6, x)).toThrow(/spindle speed n must be a finite number greater than 0/);
      expect(() => cut.speedForSurfaceSpeed(x, 6)).toThrow(/surface speed Vc/);
      expect(() => cut.feedRate(x, 2, 18000)).toThrow(/feed per tooth fz/);
      expect(() => cut.removalRate(x, 2, 1000)).toThrow(/radial engagement ae/);
      expect(() => cut.removalRate(6, x, 1000)).toThrow(/axial engagement ap/);
      expect(() => cut.removalRate(6, 2, x)).toThrow(/feed rate vf/);
      expect(() => cut.cuttingPower(x, 1000)).toThrow(/specific cutting force kc/);
      expect(() => cut.cuttingPower(1000, x)).toThrow(/removal rate Q/);
      expect(() => cut.tangentialForce(x, 300)).toThrow(/cutting power Pc/);
      expect(() => cut.tangentialForce(0.2, x)).toThrow(/surface speed Vc/);
      expect(() => cut.spindleTorque(x, 100)).toThrow(/power P/);
      expect(() => cut.toolDeflection(x, 25, 6e5, 6)).toThrow(/force F/);
      expect(() => cut.toolDeflection(10, x, 6e5, 6)).toThrow(/overhang L/);
      expect(() => cut.toolDeflection(10, 25, x, 6)).toThrow(/elastic modulus E/);
      expect(() => cut.toolDeflection(10, 25, 6e5, x)).toThrow(/tool diameter D/);
      expect(() => cut.meanChipThickness(x, 3, 6)).toThrow(/feed per tooth fz/);
      expect(() => cut.maxChipThickness(0.1, x, 6)).toThrow(/radial engagement ae/);
      expect(() => cut.feedPerToothForChipThickness(x, 3, 6)).toThrow(/wanted chip thickness h/);
    }
  });
  it("flute count must be a whole number of at least 1", () => {
    for (const z of [0, -2, 1.5, NaN]) expect(() => cut.feedRate(0.03, z, 18000)).toThrow(/flute count z must be a whole number of at least 1/);
  });
  it("radial engagement above the diameter", () => {
    expect(() => cut.maxChipThickness(0.1, 6.01, 6)).toThrow(/ae must not exceed the tool diameter D/);
    expect(() => cut.meanChipThickness(0.1, 6.01, 6)).toThrow(/ae must not exceed the tool diameter D/);
    expect(() => cut.feedPerToothForChipThickness(0.1, 6.01, 6)).toThrow(/ae must not exceed the tool diameter D/);
  });
  it("efficiency must be above 0 and at most 1", () => {
    for (const e of [0, -0.5, 1.01, NaN]) expect(() => cut.spindlePowerNeeded(0.2, e)).toThrow(/efficiency must be a finite number above 0 and at most 1/);
    expect(cut.spindlePowerNeeded(0.2, 1)).toBe(0.2);
  });
  it("a speed above the rated speed is refused with the reason", () => {
    expect(() => cut.spindlePowerAvailable(2.2, 24001, 24000)).toThrow(/spindle speed n must not exceed the rated speed n_rated/);
    expect(() => cut.spindlePowerAvailable(0, 100, 24000)).toThrow(/rated power P_rated/);
  });
  it("core ratio, exponent, safety factor and friction", () => {
    for (const k of [0, -0.1, 1.2, NaN]) expect(() => cut.toolDeflection(10, 25, 6e5, 6, k)).toThrow(/core ratio must be a finite number above 0 and at most 1/);
    expect(() => cut.specificCuttingForce(2000, -0.1, 0.1)).toThrow(/chip-thickness exponent mc/);
    expect(() => cut.vacuumSlidingHoldDown(0.5, 60, 1e5, 0.9, 60)).toThrow(/safety factor must be a finite number of at least 1/);
    expect(() => cut.vacuumLiftingHoldDown(60, 1e5, 0.9, 30)).toThrow(/safety factor/);
    expect(() => cut.vacuumSlidingHoldDown(-0.1, 60, 1e5, 2, 60)).toThrow(/friction coefficient/);
    expect(() => cut.vacuumSlidingHoldDown(0.5, 0, 1e5, 2, 60)).toThrow(/effective vacuum/);
    expect(() => cut.vacuumSlidingHoldDown(0.5, 60, 0, 2, 60)).toThrow(/sealed area/);
    expect(() => cut.vacuumSlidingHoldDown(0.5, 60, 1e5, 2, 0)).toThrow(/lateral force/);
    expect(() => cut.vacuumLiftingHoldDown(60, 1e5, 2, 0)).toThrow(/axial pull/);
  });
  it("millingCut: exactly one way to give kc, spindle rating all or nothing", () => {
    const a = { D: 6, z: 2, n: 18000, fz: 0.03, ae: 6, ap: 2, efficiency: 0.8 };
    expect(() => cut.millingCut(a)).toThrow(/exactly one of kc, or kc1 together with mc \(got neither\)/);
    expect(() => cut.millingCut({ ...a, kc: 1000, kc1: 2000, mc: 0.2 })).toThrow(/exactly one of kc/);
    expect(() => cut.millingCut({ ...a, kc1: 2000 })).toThrow(/kc1 and mc must be given together/);
    expect(() => cut.millingCut({ ...a, kc: 1000, ratedPowerKw: 2.2 })).toThrow(/ratedPowerKw and ratedSpeedRpm must be given together/);
    expect(() => cut.millingCut({ ...a, kc: 1000, ratedPowerKw: 2.2, ratedSpeedRpm: 12000 })).toThrow(/must not exceed the rated speed/);
    expect(() => cut.millingCut({ ...a, kc: 1000, ae: 7 })).toThrow(/ae must not exceed/);
  });
});

describe("catalog entries", () => {
  it("one entry per exported function, every id starts with cutting., and each is grade V1 (hand-derived only)", () => {
    const ids = CALCS.filter((c) => c.id.startsWith("cutting.")).map((c) => c.id);
    // chipThinningNeglectedTerm is not an entry of its own: the two chip-thickness entries return it as `neglected`
    const fns = Object.keys(cut).filter((k) => typeof (cut as Record<string, unknown>)[k] === "function" && k !== "chipThinningNeglectedTerm");
    expect(ids.sort()).toEqual(fns.map((f) => `cutting.${f}`).sort());
    for (const id of ids) expect(findCalc(id)!.keyed).toBe("none");
  });
  it("the plan vectors run through the catalog with the labelled units", () => {
    const r = runCalc("cutting.cuttingSpeed", { D: 6, n: 18000 }).results.value;
    expect(r.unit).toBe("m/min");
    expect(r.value as number).toBeCloseTo(339.292, 3);
    expect(runCalc("cutting.removalRate", { ae: 6, ap: 2, vf: 1080 }).results.value.unit).toBe("mm3/min");
  });
});

describe("round 2: units in/min, ft/min and in3/min", () => {
  it("1 in/min = 25.4 mm/min, 1 ft/min = 0.3048 m/min, 1 in3/min = 16387.064 mm3/min, and back", () => {
    expect(convert(1, "in/min", "mm/min")).toBeCloseTo(25.4, 12);
    expect(convert(25.4, "mm/min", "in/min")).toBeCloseTo(1, 12);
    expect(convert(1, "ft/min", "m/min")).toBeCloseTo(0.3048, 12);
    expect(convert(0.3048, "m/min", "ft/min")).toBeCloseTo(1, 12);
    expect(convert(1, "in3/min", "mm3/min")).toBeCloseTo(16387.064, 8);
    expect(convert(16387.064, "mm3/min", "in3/min")).toBeCloseTo(1, 12);
    expect(unitDimension("in/min")).toBe("velocity");
    expect(unitDimension("ft/min")).toBe("velocity");
    expect(unitDimension("in3/min")).toBe("volumeFlow");
  });
});

describe("peak force on one tooth", () => {
  it("the aluminium slot of the plan, with a force ratio 0.35 and a 30 degree helix: 60 N, 21 N, 63.56886 N, 34.64102 N", () => {
    // hmax = fz = 0.03 (full slot), tangential = 1000 x 2 x 0.03 = 60; resultant = 60 sqrt(1.1225) = 63.568860; teeth = 2 x pi / (2 pi) = 1; axial = 60 tan 30 = 34.641016
    const r = cut.peakToothForce({ fz: 0.03, ae: 6, D: 6, ap: 2, z: 2, kc: 1000, forceRatio: 0.35, helixDeg: 30 });
    expect(r.tangential).toBeCloseTo(60, 12);
    expect(r.radial).toBeCloseTo(21, 12);
    expect(r.resultant).toBeCloseTo(63.56886030125127, 11);
    expect(r.teethInCut).toBeCloseTo(1, 14);
    expect(r.maxTeethInCut).toBe(1);
    expect(r.resultantBound).toBeCloseTo(r.resultant, 11);
    expect(r.axial as number).toBeCloseTo(34.64101615137754, 11);
  });
  it("a side cut with kc1 and mc taken at the largest chip, and the axial force is null without the helix angle", () => {
    // ae/D = 3/4 (at least 1/2): hmax = fz = 0.08; kc = 700 x 0.08^(-1/4); written independently with Math.sqrt twice
    const kc = 700 / Math.sqrt(Math.sqrt(0.08));
    const r = cut.peakToothForce({ fz: 0.08, ae: 6, D: 8, ap: 3, z: 4, kc1: 700, mc: 0.25, forceRatio: 0.45 });
    expect(Math.abs(r.tangential - kc * 3 * 0.08) / r.tangential).toBeLessThan(1e-12);
    expect(r.teethInCut).toBeCloseTo(4 / 3, 14); // phi = 2 asin(sqrt(3/4)) = 2 pi / 3
    expect(r.maxTeethInCut).toBe(2);
    expect(r.resultantBound).toBeCloseTo(2 * r.resultant, 10);
    expect(r.axial).toBeNull();
  });
  it("kc1 is taken at the largest chip, which is thinner than fz in a narrow cut", () => {
    // ae/D = 3/16 (D 8, ae 1.5): hmax = 0.0125 sqrt(39) x ... for fz 0.1 = 0.078062475; kc = 800 hmax^(-0.3)
    const h = 2 * 0.1 * Math.sqrt((3 / 16) * (13 / 16));
    const r = cut.peakToothForce({ fz: 0.1, ae: 1.5, D: 8, ap: 4, z: 2, kc1: 800, mc: 0.3, forceRatio: 0.5 });
    expect(Math.abs(r.tangential - 800 * h ** -0.3 * 4 * h) / r.tangential).toBeLessThan(1e-12);
    expect(r.maxTeethInCut).toBe(1); // 2 x phi / (2 pi) with phi = 2 asin(sqrt(3/16)) = 0.8957: 0.285
  });
  it("ties to millingCut over random cuts: mean tangential force = kc ap hMean teethInCut; a two-flute slot: peak x 2/pi = mean", () => {
    const r = rng(2051);
    for (let i = 0; i < 200; i++) {
      const D = 4 + 16 * r();
      const ae = D * (0.05 + 0.95 * r());
      const fz = 0.02 + 0.08 * r();
      const ap = 0.5 + 10 * r();
      const z = 1 + Math.floor(4 * r());
      const kc = 300 + 2700 * r();
      const m = cut.millingCut({ D, z, n: 12000, fz, ae, ap, kc, efficiency: 0.8 });
      const p = cut.peakToothForce({ fz, ae, D, ap, z, kc, forceRatio: 0.4 });
      const want = kc * ap * cut.meanChipThickness(fz, ae, D) * p.teethInCut;
      expect(Math.abs(m.tangentialForce - want) / want).toBeLessThan(1e-12);
      const slot = cut.peakToothForce({ fz, ae: D, D, ap, z: 2, kc, forceRatio: 0.4 });
      const ms = cut.millingCut({ D, z: 2, n: 12000, fz, ae: D, ap, kc, efficiency: 0.8 });
      expect(Math.abs((slot.tangential * 2) / Math.PI - ms.tangentialForce) / ms.tangentialForce).toBeLessThan(1e-12);
    }
  });
  it("whole teeth in the cut: 1.5 gives 2, exactly 2 gives 2, just above 2 gives 3", () => {
    expect(cut.peakToothForce({ fz: 0.05, ae: 8, D: 8, ap: 2, z: 4, kc: 800, forceRatio: 0.3 }).maxTeethInCut).toBe(2); // 4 x pi / (2 pi) = 2
    expect(cut.peakToothForce({ fz: 0.05, ae: 8, D: 8, ap: 2, z: 5, kc: 800, forceRatio: 0.3 }).maxTeethInCut).toBe(3); // 2.5
  });
  it("refusals: forceRatio is required, helix below 90, one way to give kc, whole flutes", () => {
    const a = { fz: 0.05, ae: 4, D: 8, ap: 2, z: 2, kc: 800, forceRatio: 0.3 };
    expect(() => cut.peakToothForce({ ...a, forceRatio: undefined as unknown as number })).toThrow(/forceRatio.*must be given/);
    expect(() => cut.peakToothForce({ ...a, forceRatio: -0.1 })).toThrow(/force ratio/);
    for (const h of [90, -1, NaN]) expect(() => cut.peakToothForce({ ...a, helixDeg: h })).toThrow(/helix angle/);
    expect(() => cut.peakToothForce({ ...a, kc1: 700, mc: 0.2 })).toThrow(/exactly one of kc/);
    expect(() => cut.peakToothForce({ ...a, z: 1.5 })).toThrow(/flute count z/);
    expect(() => cut.peakToothForce({ ...a, ae: 9 })).toThrow(/ae must not exceed/);
  });
  it("the catalog entry returns the same numbers, with the helix angle and without it", () => {
    const a = { fz: 0.08, ae: 6, D: 8, ap: 3, z: 4, kc1: 700, mc: 0.25, forceRatio: 0.45, helixDeg: 35 };
    const r = runCalc("cutting.peakToothForce", a).results;
    for (const [k, v] of Object.entries(cut.peakToothForce(a))) expect(r[k].value, k).toBe(v);
    const { helixDeg: _h, ...b } = a;
    expect(runCalc("cutting.peakToothForce", b).results.axial.value).toBeNull();
  });
});

describe("tool deflection as a stepped cantilever", () => {
  /** Independent: midpoint integration of M m / (E I) along the tool, x from the collet, shank (Ls) then fluted part (Lf), M = m = L - x. */
  function integrated(F: number, E: number, Lf: number, Ls: number, dFlute: number, dShank: number): number {
    const L = Ls + Lf;
    const N = 100000;
    let sum = 0;
    for (const [a, b, d] of [[0, Ls, dShank], [Ls, L, dFlute]] as const) {
      const I = (Math.PI * d ** 4) / 64;
      for (let i = 0; i < N; i++) {
        const x = a + ((i + 0.5) * (b - a)) / N;
        sum += (((F * (L - x) * (L - x)) / (E * I)) * (b - a)) / N;
      }
    }
    return sum;
  }
  it("uniform limit: core ratio 1, shank = D, any flute length: F L^3 / (3 E I)", () => {
    const want = (40 * 30 ** 3) / (3 * 600000 * ((Math.PI * 6 ** 4) / 64));
    for (const Lf of [30, 20, 7.5]) expect(Math.abs(cut.toolDeflection(40, 30, 600000, 6, 1, Lf, 6) - want) / want).toBeLessThan(1e-12);
    expect(Math.abs(cut.toolDeflection(40, 30, 600000, 6, 1) - want) / want).toBeLessThan(1e-12);
  });
  it("hand case: F 40 N, L 30, E 600000, D 6, core 0.8, flutes 20 mm, shank 6: 0.01346 mm against 0.02303 mm fluted all the way", () => {
    // Ls = 10; I_s = pi 6^4 / 64 = 63.6173; I_f = pi 4.8^4 / 64 = 26.0576
    // shank part 40 (1000/3 + 20 x 100 + 400 x 10) / (600000 x 63.6173) = 253333.3 / 38170351 = 0.0066369
    // fluted part 40 x 8000 / (3 x 600000 x 26.0576) = 320000 / 46903680 = 0.0068225; sum 0.0134594; all fluted: 40 x 27000 / 46903680 = 0.0230259
    const y = cut.toolDeflection(40, 30, 600000, 6, 0.8, 20, 6);
    expect(y).toBeCloseTo(0.0134594, 7);
    expect(cut.toolDeflection(40, 30, 600000, 6, 0.8)).toBeCloseTo(0.0230259, 7);
    expect(Math.abs(y - integrated(40, 600000, 20, 10, 4.8, 6)) / y).toBeLessThan(1e-8);
  });
  it("a thicker shank and a clamp allowance, against the numerical integration", () => {
    // flutes 12 mm at core 0.75 x 8 = 6 mm, shank 10 mm over 23 mm, clamp allowance 3 mm: Ls = 35 - 12 + 3 = 26
    const y = cut.toolDeflection(55, 35, 210000, 8, 0.75, 12, 10, 3);
    expect(Math.abs(y - integrated(55, 210000, 12, 26, 6, 10)) / y).toBeLessThan(1e-8);
    expect(y).toBeGreaterThan(cut.toolDeflection(55, 35, 210000, 8, 0.75, 12, 10, 0));
  });
  it("the defaults are the old formula: every earlier call gives the same number", () => {
    const I = (Math.PI * (0.8 * 6) ** 4) / 64;
    expect(cut.toolDeflection(38.1971863421, 25, 600000, 6)).toBe((38.1971863421 * 25 ** 3) / (3 * 600000 * I));
  });
  it("refusals: flute length beyond the overhang, shank, clamp allowance", () => {
    expect(() => cut.toolDeflection(10, 25, 6e5, 6, 0.8, 26)).toThrow(/flute length Lf must not exceed the overhang/);
    expect(() => cut.toolDeflection(10, 25, 6e5, 6, 0.8, 0)).toThrow(/flute length Lf/);
    expect(() => cut.toolDeflection(10, 25, 6e5, 6, 0.8, 20, 0)).toThrow(/shank diameter/);
    expect(() => cut.toolDeflection(10, 25, 6e5, 6, 0.8, 20, 6, -1)).toThrow(/clamp allowance/);
  });
  it("the catalog refuses a modulus typed in GPa or psi", () => {
    expect(() => runCalc("cutting.toolDeflection", { force: 40, overhang: 30, elasticModulus: 600, diameter: 6 })).toThrow(/elasticModulus/);
    expect(() => runCalc("cutting.toolDeflection", { force: 40, overhang: 30, elasticModulus: 87000000, diameter: 6 })).toThrow(/elasticModulus/);
    expect(runCalc("cutting.toolDeflection", { force: 40, overhang: 30, elasticModulus: 600000, diameter: 6, fluteLength: 20, shankDiameter: 6 }).results.value.value as number).toBeCloseTo(0.0134594, 7);
  });
});

describe("spindle minimum speed", () => {
  it("a speed below the minimum is refused; at it the constant-torque value holds", () => {
    expect(cut.spindlePowerAvailable(2.2, 6000, 24000, 6000)).toBeCloseTo(0.55, 12); // 2.2 x 6000 / 24000
    expect(() => cut.spindlePowerAvailable(2.2, 5999, 24000, 6000)).toThrow(/minimum speed.*constant-torque model does not hold/);
    expect(() => cut.spindlePowerAvailable(2.2, 7000, 24000, 24000)).toThrow(/n_min must be below/);
    expect(cut.spindlePowerAvailable(2.2, 100, 24000)).toBeCloseTo((2.2 * 100) / 24000, 14); // no minimum given: as before
  });
  it("millingCut passes it through, and it needs the rating", () => {
    const a = { D: 6, z: 2, n: 18000, fz: 0.03, ae: 6, ap: 2, kc: 1000, efficiency: 0.8, ratedPowerKw: 2.2, ratedSpeedRpm: 24000 };
    expect(() => cut.millingCut({ ...a, minSpeedRpm: 20000 })).toThrow(/minimum speed/);
    expect(cut.millingCut({ ...a, minSpeedRpm: 6000 }).powerAvailable).toBe(cut.spindlePowerAvailable(2.2, 18000, 24000));
    const { ratedPowerKw: _p, ratedSpeedRpm: _s, ...norating } = a;
    expect(() => cut.millingCut({ ...norating, minSpeedRpm: 6000 })).toThrow(/needs the spindle rating/);
  });
  it("kc together with mc only: the refusal says what was given", () => {
    const a = { D: 6, z: 2, n: 18000, fz: 0.03, ae: 6, ap: 2, efficiency: 0.8 };
    expect(() => cut.millingCut({ ...a, kc: 1000, mc: 0.2 })).toThrow(/exactly one of kc, or kc1 together with mc \(got kc and mc\)/);
    expect(() => cut.millingCut({ ...a, kc: 1000, kc1: 2000, mc: 0.2 })).toThrow(/got kc, kc1 and mc/);
  });
});

describe("hold-down limits", () => {
  it("vacuum above one atmosphere and friction above 2 are refused by the catalog", () => {
    expect(() => runCalc("cutting.vacuumSlidingHoldDown", { friction: 0.35, effectiveVacuumKpa: 101.4, sealedAreaMm2: 9e4, safetyFactor: 1.6, lateralForce: 85 })).toThrow(/effectiveVacuumKpa/);
    expect(() => runCalc("cutting.vacuumLiftingHoldDown", { effectiveVacuumKpa: 150, sealedAreaMm2: 9e4, safetyFactor: 1.6, axialPull: 45 })).toThrow(/effectiveVacuumKpa/);
    expect(() => runCalc("cutting.vacuumSlidingHoldDown", { friction: 2.1, effectiveVacuumKpa: 60, sealedAreaMm2: 9e4, safetyFactor: 1.6, lateralForce: 85 })).toThrow(/friction/);
    expect(runCalc("cutting.vacuumSlidingHoldDown", { friction: 2, effectiveVacuumKpa: 101.325, sealedAreaMm2: 9e4, safetyFactor: 1.6, lateralForce: 85 }).results.capacity.value as number).toBeCloseTo((2 * 101.325 * 9e4 * 1e-3) / 1.6, 9);
  });
});

describe("chip thickness: where the cut lies, the neglected term, no absurd answers", () => {
  it("fz 0.11, D 8, ae/D = 0.1: the neglected term is 0.0147 (1.0667 fz/D); the value is unchanged", () => {
    // sin(phi) = 2 sqrt(0.1 x 0.9) = 0.6, cos(phi) = 0.8, cos^2/sin = 0.64 / 0.6 = 1.06667; x 0.11 / 8 = 0.0146667
    expect(cut.chipThinningNeglectedTerm(0.11, 0.8, 8)).toBeCloseTo(0.0146667, 7);
    expect(cut.maxChipThickness(0.11, 0.8, 8)).toBe(2 * 0.11 * Math.sqrt(0.1 * 0.9));
    const r = runCalc("cutting.maxChipThickness", { fz: 0.11, ae: 0.8, D: 8 }).results;
    expect(r.neglected.value as number).toBeCloseTo(0.0146667, 7);
    expect(r.value.value).toBe(cut.maxChipThickness(0.11, 0.8, 8));
  });
  it("zero from half engagement up", () => {
    expect(cut.chipThinningNeglectedTerm(0.1, 4, 8)).toBe(0);
    expect(cut.chipThinningNeglectedTerm(0.1, 8, 8)).toBe(0);
  });
  it("a very narrow cut is refused with the feed per tooth and the diameter, in the inverse as well", () => {
    expect(() => cut.feedPerToothForChipThickness(0.05, 8e-6, 8)).toThrow(/broken down.*fz = .*D = 8/);
    expect(() => cut.maxChipThickness(1, 0.2, 2)).toThrow(/broken down/); // fz/D = 0.5, x = 0.1: 0.533
    expect(() => runCalc("cutting.feedPerToothForChipThickness", { h: 0.05, ae: 8e-6, D: 8 })).toThrow(/broken down/);
    expect(cut.CHIP_FORMULA_NEGLECTED_LIMIT).toBe(0.25);
  });
  it("the inverse entry returns the neglected term at the feed it found", () => {
    const r = runCalc("cutting.feedPerToothForChipThickness", { h: 0.05, ae: 1.5, D: 8 }).results;
    expect(r.neglected.value as number).toBeCloseTo((0.4 / Math.sqrt(39) / 8) * (25 / 64) / (Math.sqrt(39) / 8), 12);
  });
  it("a radial engagement a rounding error above the diameter is taken as the diameter, in every function that takes ae and D", () => {
    const ae = 0.1 * 3 * 20; // 6.000000000000001
    expect(ae).toBeGreaterThan(6);
    expect(cut.maxChipThickness(0.03, ae, 6)).toBe(0.03);
    expect(cut.meanChipThickness(0.03, ae, 6)).toBe(cut.meanChipThickness(0.03, 6, 6));
    expect(cut.feedPerToothForChipThickness(0.03, ae, 6)).toBe(0.03);
    expect(cut.chipThinningNeglectedTerm(0.03, ae, 6)).toBe(0);
    const a = { D: 6, z: 2, n: 18000, fz: 0.03, ap: 2, kc: 1000, efficiency: 0.8 };
    expect(cut.millingCut({ ...a, ae })).toEqual(cut.millingCut({ ...a, ae: 6 }));
    expect(cut.peakToothForce({ fz: 0.03, ae, D: 6, ap: 2, z: 2, kc: 1000, forceRatio: 0.3 })).toEqual(cut.peakToothForce({ fz: 0.03, ae: 6, D: 6, ap: 2, z: 2, kc: 1000, forceRatio: 0.3 }));
    expect(() => cut.maxChipThickness(0.03, 6 * (1 + 1e-6), 6)).toThrow(/ae must not exceed/);
  });
  it("the mean chip thickness is not monotonic in ae: largest, about 0.72 fz, near ae = 0.85 D", () => {
    let best = 0;
    let at = 0;
    for (let i = 1; i <= 2000; i++) {
      const x = i / 2000;
      const h = cut.meanChipThickness(1, x, 1);
      if (h > best) { best = h; at = x; }
    }
    expect(best).toBeGreaterThan(0.72);
    expect(best).toBeLessThan(0.73);
    expect(at).toBeGreaterThan(0.84);
    expect(at).toBeLessThan(0.86);
    expect(cut.meanChipThickness(1, 1, 1)).toBeLessThan(best); // a full slot, 2/pi = 0.6366
  });
});

describe("the summaries state what the numbers assume", () => {
  const cutting = CALCS.filter((c) => c.id.startsWith("cutting."));
  it("every summary of the cutting entries is under 700 characters, and the estimates say so", () => {
    for (const c of cutting) expect(c.summary.length, c.id).toBeLessThan(700);
    for (const id of ["cuttingPower", "tangentialForce", "peakToothForce", "toolDeflection", "millingCut"])
      expect(findCalc(`cutting.${id}`)!.summary, id).toMatch(/An estimate/);
  });
  it("the mean force is named a mean and points to the peak tooth force", () => {
    expect(findCalc("cutting.tangentialForce")!.title).toBe("Mean tangential cutting force");
    expect(findCalc("cutting.tangentialForce")!.summary).toMatch(/cutting\.peakToothForce/);
    expect(findCalc("cutting.millingCut")!.summary).toMatch(/cutting\.peakToothForce/);
  });
});

describe("round 3: axial force of all teeth, runout, spindle with a base speed, no refusal of a power estimate", () => {
  const slot = { fz: 0.03, ae: 6, D: 6, ap: 2, z: 2, kc: 1000, forceRatio: 0.35, helixDeg: 30 };
  it("axialBound = axial x maxTeethInCut, null without the helix angle; the chip of the prominent tooth is the nominal one without runout", () => {
    const r = cut.peakToothForce(slot);
    expect(r.axialBound as number).toBeCloseTo(34.64101615137754 * 1, 11); // one whole tooth in a two-flute slot
    expect(r.chipOfProminentTooth).toBe(0.03);
    // 5-flute full slot: 2.5 teeth, 3 whole: axialBound = 3 x axial
    const five = cut.peakToothForce({ ...slot, z: 5 });
    expect(five.maxTeethInCut).toBe(3);
    expect(five.axialBound as number).toBeCloseTo(3 * (five.axial as number), 10);
    const { helixDeg: _h, ...noHelix } = slot;
    expect(cut.peakToothForce(noHelix).axialBound).toBeNull();
  });
  const thin = (x: number) => (x >= 0.5 ? 1 : 2 * Math.sqrt(x * (1 - x))); // the thinning factor, written here independently
  it("runout 0.013 on the plan slot: chip 0.043, tangential 86 N, resultant 86 sqrt(1.1225), one whole tooth, axial 86 tan 30 deg", () => {
    // full slot: s = 1, fz s + e = 0.043; cap z fz s' = 2 x 0.03 x 1 = 0.06 (x' = 6.013 / 6.026 >= 1/2); 1000 x 2 x 0.043 = 86
    const r = cut.peakToothForce({ ...slot, runoutMm: 0.013 });
    expect(r.chipOfProminentTooth).toBeCloseTo(0.043, 14);
    expect(r.tangential).toBeCloseTo(86, 10);
    expect(r.resultant).toBeCloseTo(86 * Math.sqrt(1.1225), 10);
    expect(r.maxTeethInCut).toBe(1);
    expect(r.axial as number).toBeCloseTo(86 * Math.tan(Math.PI / 6), 10);
    expect(r.axialBound as number).toBeCloseTo(r.axial as number, 10);
  });
  it("runout 0.05 saturates at the whole feed per revolution on one tooth (0.06, tangential 120 N); runout 0 changes nothing", () => {
    const r = cut.peakToothForce({ ...slot, runoutMm: 0.05 });
    expect(r.chipOfProminentTooth).toBeCloseTo(0.06, 14);
    expect(r.tangential).toBeCloseTo(120, 10);
    expect(cut.peakToothForce({ ...slot, runoutMm: 0 })).toEqual(cut.peakToothForce(slot));
    expect(() => cut.peakToothForce({ ...slot, runoutMm: -0.01 })).toThrow(/runout/);
  });
  it("runout adds to the chip in full: fz 0.06, ae 2.4, D 8, z 3, runout 0.025 gives 0.0799909 (the cap is 0.165167)", () => {
    // x = 0.3, s = 2 sqrt(0.21) = 0.916515; fz s + e = 0.0549909 + 0.025 = 0.0799909; x' = 2.425 / 8.05 = 0.301242, s' = 0.917604, cap = 3 x 0.06 s' = 0.165167
    const a = { fz: 0.06, ae: 2.4, D: 8, ap: 2, z: 3, kc: 1000, forceRatio: 0.4, runoutMm: 0.025 };
    const r = cut.peakToothForce(a);
    expect(Math.abs(r.chipOfProminentTooth - (0.06 * thin(0.3) + 0.025)) / r.chipOfProminentTooth).toBeLessThan(1e-12);
    expect(r.chipOfProminentTooth).toBeCloseTo(0.0799909, 7);
    expect(3 * 0.06 * thin(2.425 / 8.05)).toBeCloseTo(0.165167, 6);
    expect(Math.abs(r.tangential - 1000 * 2 * r.chipOfProminentTooth) / r.tangential).toBeLessThan(1e-12);
  });
  it("a thin radial cut: fz 0.05, ae 0.4, D 8, z 2: runout 0.02 gives 0.0417945 (cap 0.0445016), runout 0.05 gives the cap 0.0458123", () => {
    // x = 0.05, s = 0.435890, fz s = 0.0217945; e 0.02: + e = 0.0417945; x' = 0.42 / 8.04, s' = 0.445015, cap = 2 x 0.05 s' = 0.0445016
    // e 0.05: fz s + e = 0.0717945; x' = 0.45 / 8.1 = 0.055556, s' = 0.458123, cap = 0.1 s' = 0.0458123 (the formula without the deeper arc gave 0.043589)
    const a = { fz: 0.05, ae: 0.4, D: 8, ap: 3, z: 2, kc: 900, forceRatio: 0.3 };
    const r = cut.peakToothForce({ ...a, runoutMm: 0.02 });
    expect(r.chipOfProminentTooth).toBeCloseTo(0.0417945, 7);
    expect(Math.abs(r.chipOfProminentTooth - (0.05 * thin(0.05) + 0.02)) / r.chipOfProminentTooth).toBeLessThan(1e-12);
    expect(2 * 0.05 * thin(0.42 / 8.04)).toBeCloseTo(0.0445016, 7);
    const capped = cut.peakToothForce({ ...a, runoutMm: 0.05 });
    expect(capped.chipOfProminentTooth).toBeCloseTo(0.0458123, 7);
    expect(Math.abs(capped.chipOfProminentTooth - 2 * 0.05 * thin(0.45 / 8.1)) / capped.chipOfProminentTooth).toBeLessThan(1e-12);
    expect(cut.peakToothForce(a).chipOfProminentTooth).toBe(cut.maxChipThickness(0.05, 0.4, 8)); // no runout: the nominal largest chip
  });
  it("one flute: no difference between teeth, so runout has no effect (fz 0.05, ae 0.4, D 8, e 0.02 gives fz s = 0.0217945)", () => {
    // s = 2 sqrt(0.05 x 0.95) = 0.435890, fz s = 0.0217945; the arc is the nominal one
    const a = { fz: 0.05, ae: 0.4, D: 8, ap: 3, z: 1, kc: 900, forceRatio: 0.3 };
    const r = cut.peakToothForce({ ...a, runoutMm: 0.02 });
    expect(r.chipOfProminentTooth).toBeCloseTo(0.0217945, 7);
    expect(Math.abs(r.chipOfProminentTooth - 0.05 * thin(0.05)) / r.chipOfProminentTooth).toBeLessThan(1e-12);
    expect(r).toEqual(cut.peakToothForce(a));
  });
  it("maxTeethInCut is taken from the arc of the most prominent tooth; teethInCut stays nominal", () => {
    // z 6, ae 1.92, D 8: nominal x = 0.24, phi = 2 asin(sqrt(0.24)) = 1.0245, 6 phi / (2 pi) = 0.978 -> 1 tooth;
    // runout 0.2: x' = 2.12 / 8.4 = 0.252381, phi' = 2 asin(sqrt(0.252381)) = 1.0501, 6 phi' / (2 pi) = 1.0027 -> 2 teeth
    const a = { fz: 0.04, ae: 1.92, D: 8, ap: 3, z: 6, kc: 900, forceRatio: 0.3 };
    const nominal = (6 * 2 * Math.asin(Math.sqrt(0.24))) / (2 * Math.PI);
    const prominent = (6 * 2 * Math.asin(Math.sqrt(2.12 / 8.4))) / (2 * Math.PI);
    expect(nominal).toBeLessThan(1);
    expect(prominent).toBeGreaterThan(1);
    expect(cut.peakToothForce(a).maxTeethInCut).toBe(1);
    const r = cut.peakToothForce({ ...a, runoutMm: 0.2 });
    expect(r.maxTeethInCut).toBe(2);
    expect(r.teethInCut).toBeCloseTo(nominal, 12);
    expect(r.resultantBound).toBeCloseTo(2 * r.resultant, 10);
  });
  it("with kc1 and mc, kc is taken at the chip of the prominent tooth", () => {
    const a = { fz: 0.05, ae: 0.4, D: 8, ap: 3, z: 2, kc1: 700, mc: 0.25, forceRatio: 0.3, runoutMm: 0.02 };
    const h = 0.05 * thin(0.05) + 0.02;
    const r = cut.peakToothForce(a);
    expect(Math.abs(r.tangential - 700 * h ** -0.25 * 3 * h) / r.tangential).toBeLessThan(1e-12);
  });
  it("refusals: the formula check is at the feed per tooth; runout alone does not refuse", () => {
    const a = { fz: 0.1, ae: 0.06, D: 4, ap: 2, z: 3, kc: 900, forceRatio: 0.3 };
    expect(() => cut.peakToothForce(a)).not.toThrow();
    expect(() => cut.peakToothForce({ ...a, fz: 0.47 })).toThrow(/broken down/);
    // runout 0.2: the cap governs; the cut is still accepted
    expect(() => cut.peakToothForce({ ...a, runoutMm: 0.2 })).not.toThrow();
  });
  it("the catalog entry returns the new results and takes runoutMm", () => {
    const r = runCalc("cutting.peakToothForce", { ...slot, runoutMm: 0.013 }).results;
    expect(r.tangential.value as number).toBeCloseTo(86, 10);
    expect(r.chipOfProminentTooth.value as number).toBeCloseTo(0.043, 14);
    expect(r.feedOfProminentTooth).toBeUndefined();
    expect(r.axialBound.value as number).toBeCloseTo(86 * Math.tan(Math.PI / 6), 10);
    expect(() => runCalc("cutting.peakToothForce", { ...slot, helixDeg: 61 })).toThrow(/helixDeg/);
  });
  it("the neglected term is 0 from half engagement up, in millingCut and in the chip entries", () => {
    const a = { D: 6, z: 2, n: 18000, fz: 0.03, ap: 2, kc: 1000, efficiency: 0.8 };
    expect(cut.millingCut({ ...a, ae: 3.4 }).chipFormulaNeglected).toBe(0);
    expect(cut.millingCut({ ...a, ae: 6 }).chipFormulaNeglected).toBe(0);
    expect(runCalc("cutting.maxChipThickness", { fz: 0.03, ae: 3.4, D: 6 }).results.neglected.value).toBe(0);
    expect(findCalc("cutting.millingCut")!.results.tangentialForce.description).toMatch(/time mean of all teeth together/);
  });

  it("spindle with a base speed: 2.2 kW rated at 24,000, base 12,000", () => {
    for (const n of [12000, 18000, 24000]) expect(cut.spindlePowerAvailable(2.2, n, 24000, undefined, 12000)).toBe(2.2);
    expect(cut.spindlePowerAvailable(2.2, 9000, 24000, undefined, 12000)).toBeCloseTo(1.65, 12); // 2.2 x 9000 / 12000
    expect(() => cut.spindlePowerAvailable(2.2, 24001, 24000, undefined, 12000)).toThrow(/must not exceed the rated speed/);
    expect(() => cut.spindlePowerAvailable(2.2, 20000, 24000, undefined, 24000)).toThrow(/base speed n_base must be below the rated speed/);
    expect(() => cut.spindlePowerAvailable(2.2, 20000, 24000, undefined, 30000)).toThrow(/base speed n_base/);
    // the minimum speed works on either side of the base speed
    expect(() => cut.spindlePowerAvailable(2.2, 5000, 24000, 6000, 12000)).toThrow(/minimum speed/);
    expect(() => cut.spindlePowerAvailable(2.2, 14000, 24000, 15000, 12000)).toThrow(/minimum speed/);
    expect(cut.spindlePowerAvailable(2.2, 15000, 24000, 15000, 12000)).toBe(2.2);
    expect(cut.spindlePowerAvailable(2.2, 6000, 24000, 6000, 12000)).toBeCloseTo(1.1, 12);
    expect(cut.spindlePowerAvailable(2.2, 18000, 24000)).toBeCloseTo(1.65, 12); // without it: as before
  });
  it("the catalog entry takes baseSpeedRpm; millingCut passes it on: plan slot at 18,000 with base 12,000", () => {
    expect(runCalc("cutting.spindlePowerAvailable", { ratedPowerKw: 2.2, n: 18000, ratedSpeedRpm: 24000, baseSpeedRpm: 12000 }).results.value.value).toBe(2.2);
    const a = { D: 6, z: 2, n: 18000, fz: 0.03, ae: 6, ap: 2, kc: 1000, efficiency: 0.8, ratedPowerKw: 2.2, ratedSpeedRpm: 24000, baseSpeedRpm: 12000 };
    const m = cut.millingCut(a);
    expect(m.powerAvailable).toBe(2.2);
    expect(m.availableToNeededRatio as number).toBeCloseTo(2.2 / 0.27, 12);
    expect(runCalc("cutting.millingCut", a).results.powerAvailable.value).toBe(2.2);
    const { ratedPowerKw: _p, ratedSpeedRpm: _s, ...norating } = a;
    expect(() => cut.millingCut(norating)).toThrow(/baseSpeedRpm needs the spindle rating/);
  });

  it("millingCut keeps its power estimate where the largest-chip formula has broken down; the single entries refuse", () => {
    // D 4, fz 0.47, ae 0.083: x = 0.02075, sin = 2 sqrt(x (1 - x)), cos = 1 - 2x, term = (fz / D) cos^2 / sin
    const x = 0.083 / 4;
    const term = ((0.47 / 4) * (1 - 2 * x) ** 2) / (2 * Math.sqrt(x * (1 - x)));
    expect(term).toBeGreaterThan(0.25);
    const a = { D: 4, z: 2, n: 15000, fz: 0.47, ae: 0.083, ap: 3, kc: 800, efficiency: 0.8 };
    const m = cut.millingCut(a);
    expect(m.maxChipThickness).toBeNull();
    expect(Math.abs(m.chipFormulaNeglected - term) / term).toBeLessThan(1e-12);
    expect(m.cuttingPower).toBeCloseTo((800 * 0.083 * 3 * (0.47 * 2 * 15000)) / 60e6, 12);
    expect(m.meanChipThickness).toBe(cut.meanChipThickness(0.47, 0.083, 4));
    expect(() => cut.maxChipThickness(0.47, 0.083, 4)).toThrow(/overstates the chip/);
    expect(() => cut.peakToothForce({ fz: 0.47, ae: 0.083, D: 4, ap: 3, z: 2, kc: 800, forceRatio: 0.3 })).toThrow(/broken down/);
    const r = runCalc("cutting.millingCut", a).results;
    expect(r.maxChipThickness.value).toBeNull();
    expect(r.chipFormulaNeglected.value as number).toBeCloseTo(term, 12);
    // an accepted cut has a largest chip and the neglected term beside it
    const ok = cut.millingCut({ ...a, fz: 0.05, ae: 1.5 });
    expect(ok.maxChipThickness).toBe(cut.maxChipThickness(0.05, 1.5, 4));
    expect(ok.chipFormulaNeglected).toBe(cut.chipThinningNeglectedTerm(0.05, 1.5, 4));
  });
});

describe("the chip formula against exact tooth paths (the model is written here, independent of src/eng/cutting.ts)", () => {
  /**
   * Largest chip of a side cut from the tooth paths. The tool centre moves along x by z fz per revolution, c(t) = (z fz t / (2 pi), 0); the tip
   * of the tooth at angle t is c(t) + R (sin t, cos t). The chip at angle phi (measured clockwise from +y) is the part, inside the stock, of the ray
   * from c through the tip that lies between the earlier tooth's path (found by bisection, 80 halvings) and the tip. The stock is y >= R - ae
   * (up milling) or y <= -(R - ae) (climb milling).
   */
  function exactMaxChip(fz: number, ae: number, D: number, z: number, side: "up" | "down"): number {
    const R = D / 2;
    const pitch = (2 * Math.PI) / z;
    const wall = R - ae;
    let best = 0;
    const N = 3000;
    for (let i = 1; i < N; i++) {
      const phi = (Math.PI * i) / N;
      const ux = Math.sin(phi);
      const uy = Math.cos(phi);
      const cx = (fz * phi) / pitch;
      const prev = (psi: number): [number, number] => [(fz * (psi - pitch)) / pitch + R * Math.sin(psi), R * Math.cos(psi)];
      const cross = (psi: number) => {
        const [qx, qy] = prev(psi);
        return (qx - cx) * uy - qy * ux;
      };
      let lo = phi - 0.6;
      let hi = phi + 0.6;
      for (let k = 0; k < 80; k++) {
        const mid = 0.5 * (lo + hi);
        if (cross(mid) < 0) lo = mid;
        else hi = mid;
      }
      const [qx, qy] = prev(0.5 * (lo + hi));
      const rPrev = (qx - cx) * ux + qy * uy;
      const s = side === "up" ? uy : -uy;
      let from = rPrev;
      let to = R;
      if (s > 0) from = Math.max(from, wall / s);
      else if (s < 0) to = Math.min(to, wall / s);
      else if (wall >= 0) continue;
      best = Math.max(best, to - from);
    }
    return best;
  }
  const D = 6;
  const grid: { z: number; fzD: number; x: number; t: number; up: number; down: number }[] = [];
  for (const z of [1, 2, 3])
    for (const fzD of [0.005, 0.0123, 0.03, 0.0517, 0.1])
      for (const x of [0.02, 0.05, 0.1, 0.17, 0.25, 0.4, 0.5, 0.75, 1]) {
        const fz = fzD * D;
        const ae = x * D;
        const t = cut.chipThinningNeglectedTerm(fz, ae, D);
        if (t > cut.CHIP_FORMULA_NEGLECTED_LIMIT) continue; // refused by the entries
        const f = cut.maxChipThickness(fz, ae, D);
        grid.push({ z, fzD, x, t, up: exactMaxChip(fz, ae, D, z, "up") / f - 1, down: exactMaxChip(fz, ae, D, z, "down") / f - 1 });
      }
  it("the grid has the accepted cuts of 1, 2 and 3 flutes", () => {
    expect(grid.length).toBeGreaterThan(100);
    expect(new Set(grid.map((g) => g.z))).toEqual(new Set([1, 2, 3]));
  });
  it("an independent derivation: z 3, fz/D 0.1, ae/D 0.1, up milling: error -0.180 against a term of 0.107", () => {
    const g = grid.find((c) => c.z === 3 && c.fzD === 0.1 && c.x === 0.1)!;
    expect(g.up).toBeGreaterThan(-0.1797 * 1.03);
    expect(g.up).toBeLessThan(-0.180 * 0.97);
    expect(Math.abs(g.t - 0.1067) / 0.1067).toBeLessThan(0.01);
  });
  it("up milling: the true chip is smaller, by at most 3 x the neglected term where it is 0.02 or more, and larger by at most 0.6%", () => {
    for (const g of grid) {
      if (g.t >= 0.02) expect(g.up, JSON.stringify(g)).toBeGreaterThan(-3 * g.t);
      expect(g.up, JSON.stringify(g)).toBeLessThan(0.006);
      if (g.t > 0.005) expect(g.up, JSON.stringify(g)).toBeLessThan(0); // the formula over-states the chip wherever the term is noticeable
    }
  });
  it("climb milling: smaller by at most 1 x the neglected term where it is 0.02 or more, larger by at most 2.2%", () => {
    for (const g of grid) {
      if (g.t >= 0.02) expect(g.down, JSON.stringify(g)).toBeGreaterThan(-1 * g.t);
      expect(g.down, JSON.stringify(g)).toBeLessThan(0.022);
    }
  });
  it("from half engagement up the formula is fz and the exact chip is within -0.1% and +2.2% of it", () => {
    for (const g of grid.filter((c) => c.x >= 0.5)) {
      expect(g.up).toBeGreaterThan(-0.001);
      expect(g.down).toBeGreaterThan(-0.001);
    }
  });
});

describe("round 3: mutants, limits", () => {
  it("through runCalc, toolDeflection with and without clampAllowance differ and are hand-checked", () => {
    // F 40, L 30, E 600000, D 6, core 0.8, flutes 20, shank 6; Ls = 30 - 20 + 3 = 13: shank part 40 (13^3/3 + 20 x 13^2 + 400 x 13) / (600000 x 63.6173)
    // = 40 x 9312.33 / 38170351 = 0.0097590; fluted part 0.0068225 (as without the clamp); sum 0.0165815
    const a = { force: 40, overhang: 30, elasticModulus: 600000, diameter: 6, coreRatio: 0.8, fluteLength: 20, shankDiameter: 6 };
    const without = runCalc("cutting.toolDeflection", a).results.value.value as number;
    const withClamp = runCalc("cutting.toolDeflection", { ...a, clampAllowance: 3 }).results.value.value as number;
    expect(without).toBeCloseTo(0.0134594, 7);
    expect(withClamp).toBeCloseTo(0.0165815, 6);
    expect(withClamp).toBe(cut.toolDeflection(40, 30, 600000, 6, 0.8, 20, 6, 3));
  });
  it("four flutes at ae = D/2 have 1 tooth in the cut (the mean is 1 up to rounding), not 2", () => {
    const r = cut.peakToothForce({ fz: 0.04, ae: 4, D: 8, ap: 3, z: 4, kc: 900, forceRatio: 0.3 });
    expect(r.teethInCut).toBeCloseTo(1, 12);
    expect(r.maxTeethInCut).toBe(1);
    expect(r.resultantBound).toBe(r.resultant);
  });
  it("the clamp allowance is refused above three times the diameter at the clamp (the shank, or D without one)", () => {
    expect(cut.toolDeflection(40, 30, 600000, 6, 0.8, 20, undefined, 18)).toBeGreaterThan(0);
    expect(() => cut.toolDeflection(40, 30, 600000, 6, 0.8, 20, undefined, 18.5)).toThrow(/clamp allowance must not exceed three times/);
    expect(cut.toolDeflection(40, 30, 600000, 6, 0.8, 20, 10, 29)).toBeGreaterThan(0); // shank 10: limit 30
    expect(() => cut.toolDeflection(40, 30, 600000, 6, 0.8, 20, 10, 31)).toThrow(/clamp allowance/);
    expect(() => runCalc("cutting.toolDeflection", { force: 40, overhang: 30, elasticModulus: 600000, diameter: 6, clampAllowance: 19 })).toThrow(/clamp allowance/);
  });
  it("the shank diameter has the limits of the tool diameter, and the lifting entry points to axialBound", () => {
    expect(() => runCalc("cutting.toolDeflection", { force: 40, overhang: 30, elasticModulus: 600000, diameter: 6, shankDiameter: 0 })).toThrow(/shankDiameter/);
    expect(() => runCalc("cutting.toolDeflection", { force: 40, overhang: 30, elasticModulus: 600000, diameter: 6, shankDiameter: -3 })).toThrow(/shankDiameter/);
    expect(findCalc("cutting.vacuumLiftingHoldDown")!.summary).toMatch(/axialBound/);
  });
});

describe("the peak chip of the most prominent tooth against exact tooth paths with unequal tooth radii (model written here)", () => {
  /**
   * Largest chip over all teeth, from the paths: tooth j has radius R + e[j] and the angle t + 2 pi j / z; the earlier passes of the z teeth before it
   * (k = 1..z pitches earlier, each at its own radius, found by bisection) bound the chip along the ray from the tool centre through its tip, and the stock wall
   * (y >= R - ae for up milling, y <= -(R - ae) for climb milling, R the nominal radius) cuts it off; ae is the depth of the nominal radius.
   */
  function exactMax(fz: number, ae: number, D: number, e: number[], side: "up" | "down"): number {
    const z = e.length;
    const R = D / 2;
    const pitch = (2 * Math.PI) / z;
    const wall = R - ae;
    const N = 700;
    let best = 0;
    for (let i = 1; i < N; i++) {
      const phi = (Math.PI * i) / N;
      const ux = Math.sin(phi);
      const uy = Math.cos(phi);
      const cx = (fz * phi) / pitch;
      const s = side === "up" ? uy : -uy;
      for (let j = 0; j < z; j++) {
        let rPrev = -Infinity;
        for (let k = 1; k <= z; k++) {
          const Rm = R + e[(((j - k) % z) + z) % z];
          const q = (psi: number): [number, number] => [(fz * (psi - k * pitch)) / pitch + Rm * Math.sin(psi), Rm * Math.cos(psi)];
          const cross = (psi: number) => {
            const [qx, qy] = q(psi);
            return (qx - cx) * uy - qy * ux;
          };
          let lo = phi - 1.2;
          let hi = phi + 1.2;
          for (let it = 0; it < 50; it++) {
            const mid = 0.5 * (lo + hi);
            if (cross(mid) < 0) lo = mid;
            else hi = mid;
          }
          const [qx, qy] = q(0.5 * (lo + hi));
          rPrev = Math.max(rPrev, (qx - cx) * ux + qy * uy);
        }
        let from = rPrev;
        let to = R + e[j];
        if (s > 0) from = Math.max(from, wall / s);
        else if (s < 0) to = Math.min(to, wall / s);
        else if (wall >= 0) continue;
        best = Math.max(best, to - from);
      }
    }
    return best;
  }
  it("(a) never above the formula by more than the equal-teeth allowance (0.6% up, 2.2% climb); (b) the worst order reaches it within 3 x the governing neglected term", () => {
    const D = 6;
    let cases = 0;
    let worstOver = -1;
    let worstUnderRatio = 0;
    for (const z of [2, 3, 4])
      for (const fzD of [0.0123, 0.0517])
        for (const x of [0.02, 0.05, 0.1, 0.25, 0.5, 1])
          for (const r of [0.1, 0.5, 1.3, 3]) {
            const fz = fzD * D;
            const ae = x * D;
            const e = r * fz;
            let h: number;
            try {
              h = cut.peakToothForce({ fz, ae, D, ap: 1.7, z, kc: 900, forceRatio: 0.3, runoutMm: e }).chipOfProminentTooth;
            } catch {
              continue; // refused: the formula has broken down
            }
            const nominal = cut.maxChipThickness(fz, ae, D);
            const capped = h < nominal + e;
            const term = capped ? cut.chipThinningNeglectedTerm(z * fz, ae + e, D + 2 * e) : cut.chipThinningNeglectedTerm(fz, ae, D);
            const worst = Array.from({ length: z }, (_, j) => (j === 0 ? e : 0));
            const mixed = Array.from({ length: z }, (_, j) => (j === 0 ? e : j === 1 ? 0 : 0.4 * e));
            for (const side of ["up", "down"] as const) {
              const ratioWorst = exactMax(fz, ae, D, worst, side) / h - 1;
              const ratioMixed = exactMax(fz, ae, D, mixed, side) / h - 1;
              const allowance = side === "up" ? 0.006 : 0.022;
              const tag = JSON.stringify({ z, fzD, x, r, side, capped, term });
              expect(Math.max(ratioWorst, ratioMixed), tag).toBeLessThan(allowance);
              worstOver = Math.max(worstOver, ratioWorst, ratioMixed);
              if (term >= 0.02) {
                expect(ratioWorst, tag).toBeGreaterThan(-3 * term);
                worstUnderRatio = Math.max(worstUnderRatio, -ratioWorst / term);
              } else if (term === 0) expect(ratioWorst, tag).toBeGreaterThan(-0.001);
              cases++;
            }
          }
    expect(cases).toBeGreaterThan(200);
    expect(worstOver).toBeLessThan(0.022);
    expect(worstUnderRatio).toBeLessThan(3);
  }, 120000);
});

describe("the cap of the most prominent tooth never breaks the chip formula where the nominal cut is accepted", () => {
  it("wherever the entry accepts a cut and the cap governs, the capped problem (feed z fz, depth ae + e, diameter D + 2e) has a neglected term within the limit", () => {
    // the nominal term at most 0.25 gives fz at most sqrt(ae D) / 2 for thin cuts; the capped term is then below (e + fz s) / (4 (ae + e)), which is below 0.25 where fz s < ae
    const D = 8;
    let governed = 0;
    let largest = 0;
    for (const z of [2, 3, 4, 5, 6])
      for (const x of [0.001, 0.003, 0.01, 0.02, 0.05, 0.1, 0.2, 0.3, 0.45, 0.5, 0.7, 1])
        for (const fzD of [0.0005, 0.002, 0.005, 0.0123, 0.03, 0.0517, 0.1, 0.2, 0.4])
          for (const rf of [0.01, 0.1, 0.3, 1, 3, 10, 30, 100]) {
            const ae = x * D;
            const fz = fzD * D;
            const e = rf * fz;
            if (cut.chipThinningNeglectedTerm(fz, ae, D) > cut.CHIP_FORMULA_NEGLECTED_LIMIT) continue; // refused at the nominal check
            const r = cut.peakToothForce({ fz, ae, D, ap: 1.7, z, kc: 900, forceRatio: 0.3, runoutMm: e }); // accepted: never refused because of the runout
            const capGoverns = z > 1 && r.chipOfProminentTooth < cut.maxChipThickness(fz, ae, D) + e;
            if (!capGoverns) continue;
            const t = cut.chipThinningNeglectedTerm(z * fz, ae + e, D + 2 * e);
            governed++;
            largest = Math.max(largest, t);
            expect(t, JSON.stringify({ z, x, fzD, rf })).toBeLessThanOrEqual(cut.CHIP_FORMULA_NEGLECTED_LIMIT);
          }
    expect(governed).toBeGreaterThan(300);
    expect(largest).toBeLessThanOrEqual(cut.CHIP_FORMULA_NEGLECTED_LIMIT);
  });
});
