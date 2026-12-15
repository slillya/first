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
      const h = cut.maxChipThickness(fz, ae, D);
      expect(Math.abs(cut.feedPerToothForChipThickness(h, ae, D) - fz) / fz).toBeLessThan(1e-12);
      const fz2 = between(0.005, 0.3);
      expect(Math.abs(cut.maxChipThickness(cut.feedPerToothForChipThickness(fz2, ae, D), ae, D) - fz2) / fz2).toBeLessThan(1e-12);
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
    const fns = Object.keys(cut).filter((k) => typeof (cut as Record<string, unknown>)[k] === "function");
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
