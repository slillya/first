// The calculation catalog: coverage of src/eng, uniqueness, units, worked examples and the call rules of runCalc.
import { describe, expect, it } from "vitest";
import * as eng from "../src/eng";
import { CALCS, EXCLUDED, findCalc, runCalc, searchCalcs, suggestCalcIds, CalcError } from "../src/eng/catalog";
import { convert, knownUnits } from "../benchmark/units";
import { SOLVERS } from "../benchmark/solvers";
import { NOT_EXTERNALLY_VERIFIED as MECH_UNVERIFIED, PARTLY_VERIFIED } from "../benchmark/solvers-mechanics";
import { NOT_EXTERNALLY_VERIFIED as MACH_UNVERIFIED } from "../benchmark/solvers-machines";

const functionNames = Object.entries(eng).filter(([, v]) => typeof v === "function").map(([k]) => k);
const exportNames = Object.keys(eng);
const nameOf = (id: string) => id.slice(id.indexOf(".") + 1);
const moduleOf = (id: string) => id.slice(0, id.indexOf("."));

describe("catalog coverage", () => {
  it("every function exported from src/eng/index.ts is cataloged or excluded, and never both", () => {
    const cataloged = new Set(CALCS.map((c) => nameOf(c.id)));
    const missing = functionNames.filter((f) => !cataloged.has(f) && !(f in EXCLUDED));
    expect(missing).toEqual([]);
    for (const f of cataloged) expect(f in EXCLUDED, `${f} is both cataloged and excluded`).toBe(false);
  });

  it("every other export (constants, tables) is excluded with a reason, and no exclusion is stale", () => {
    for (const n of exportNames.filter((n) => !functionNames.includes(n))) expect(EXCLUDED[n], `${n} needs an exclusion reason`).toBeTruthy();
    for (const [n, why] of Object.entries(EXCLUDED)) {
      expect(exportNames, `EXCLUDED has "${n}" which src/eng does not export`).toContain(n);
      expect(why.length, n).toBeGreaterThan(5);
    }
  });

  it("every id is <module>.<function>, unique, and names a function of that module", async () => {
    const ids = CALCS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CALCS) {
      expect(c.id, c.id).toMatch(/^[a-z]+\.[A-Za-z0-9]+$/);
      const mod = (await import(`../src/eng/${moduleOf(c.id)}.ts`)) as Record<string, unknown>;
      expect(typeof mod[nameOf(c.id)], `${c.id}: no such function in src/eng/${moduleOf(c.id)}.ts`).toBe("function");
    }
  });

  it("has descriptive text, a short lower-case domain and a known keyed value on every entry", () => {
    for (const c of CALCS) {
      expect(c.title.length, c.id).toBeGreaterThan(5);
      expect(c.summary.length, c.id).toBeGreaterThan(10);
      expect(c.domain, c.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
      expect(["published", "plan-reference", "none"], c.id).toContain(c.keyed);
      expect(c.example.origin.length, c.id).toBeGreaterThan(10);
      expect(Object.keys(c.results).length, c.id).toBeGreaterThan(0);
    }
  });
});

describe("units", () => {
  it("every unit string of every argument and result is known to benchmark/units.ts", () => {
    const known = new Set(knownUnits());
    for (const c of CALCS) {
      for (const [n, a] of Object.entries(c.args)) expect(known.has(a.unit), `${c.id} argument ${n}: unknown unit "${a.unit}"`).toBe(true);
      for (const [n, r] of Object.entries(c.results)) expect(known.has(r.unit), `${c.id} result ${n}: unknown unit "${r.unit}"`).toBe(true);
    }
  });

  it("agrees with the unit a benchmark solver declares where the solver wraps the same function directly", () => {
    // [catalog id, solver name]; argument units compared by name, result units by name or by the solver's "*" default.
    const pairs: [string, string][] = [
      ["snapfit.thicknessForStrain", "thicknessForStrain"], ["snapfit.strainAtRoot", "strainAtRoot"], ["snapfit.minLengthForStrain", "minLengthForStrain"],
      ["snapfit.deflectionForce", "deflectionForce"], ["snapfit.axialForce", "axialForce"], ["snapfit.analyzeSnap", "analyzeSnap"],
      ["fits.fit", "fit"], ["fits.shaftDeviations", "shaftDeviations"], ["fits.holeDeviations", "holeDeviations"], ["fits.IT", "IT"],
      ["pressfit.pressFit", "pressFit"], ["wear.archardDepth", "archardDepth"], ["wear.bearingPressure", "bearingPressure"], ["wear.surfaceSpeed", "surfaceSpeed"],
      ["statics.inclineHorizontalForceRatio", "inclineHorizontalForceRatio"], ["stress.thinCylinderStresses", "thinCylinderStresses"],
      ["torsion.solidShaftLimitToYieldTorqueRatio", "solidShaftLimitToYieldTorqueRatio"], ["torsion.squareVersusCircleShaft", "squareVersusCircleShaft"],
      ["sections.squareBendingShapeFactors", "squareBendingShapeFactors"], ["beams.rectangularCantileverTipStiffness", "rectangularCantileverTipStiffness"],
      ["beams.microcantileverResonance", "microcantileverResonance"], ["beams.cantileverLoadFromTwoGauges", "cantileverLoadFromTwoGauges"],
      ["basic.partMassFromVolume", "partMassFromVolume"], ["thermalstress.maxGradientForYieldTipHeld", "maxGradientForYieldTipHeld"],
      ["thermalstress.thermoelasticStress", "thermoelasticStress"], ["fracture.stressIntensityFactor", "stressIntensityFactor"], ["fracture.fractureStress", "fractureStress"],
      ["plasticity.maxCompressionSpecimenDiameter", "maxCompressionSpecimenDiameter"], ["gears.spurGearCentreDistance", "spurGearCentreDistance"],
      ["gears.spurGearTangentialForce", "spurGearTangentialForce"], ["gears.spurGearSeparatingForce", "spurGearSeparatingForce"], ["gears.spurGearOutputTorque", "spurGearOutputTorque"],
      ["drives.powerFromTorqueAndSpeed", "powerFromTorqueAndSpeed"], ["drives.capstanTensionRatio", "capstanTensionRatio"], ["pneumatics.pneumaticPistonForce", "pneumaticPistonForce"],
      ["vibration.baseMotionIsolation", "baseMotionIsolation"], ["vibration.slipLimitedResonantDrive", "slipLimitedResonantDrive"], ["vibration.cartWithHingedRodModes", "cartWithHingedRodModes"],
    ];
    for (const [id, solverName] of pairs) {
      const c = findCalc(id)!;
      const s = SOLVERS[solverName];
      expect(c, id).toBeTruthy();
      expect(s, solverName).toBeTruthy();
      // The catalog labels a count "count" where a solver, which predates that unit, writes "1" (a plain number): the same quantity.
      const plain = (u: string) => (u === "count" ? "1" : u);
      for (const [name, unit] of Object.entries(s.args)) if (Object.hasOwn(c.args, name)) expect(plain(c.args[name].unit), `${id} argument ${name}`).toBe(plain(unit));
      const resultPairs = id === "fits.fit" ? [] : Object.entries(c.results).filter(([, r]) => r.unit !== "-");
      for (const [name, r] of resultPairs) {
        const declared = name in s.result ? s.result[name] : s.result["*"];
        if (declared) expect(plain(r.unit), `${id} result ${name}`).toBe(plain(declared));
      }
    }
  });
});

describe("keyed", () => {
  it("never marks a function published when the benchmark lists it as not externally verified", () => {
    const unverified = new Set([...MECH_UNVERIFIED, ...MACH_UNVERIFIED]);
    for (const c of CALCS) if (unverified.has(nameOf(c.id))) expect(c.keyed, c.id).toBe("none");
    expect(CALCS.some((c) => c.keyed === "published")).toBe(true);
    expect(CALCS.some((c) => c.keyed === "plan-reference")).toBe(true);
  });

  it("never marks a partly verified function published, and says what is keyed", () => {
    for (const c of CALCS)
      if (nameOf(c.id) in PARTLY_VERIFIED) {
        expect(c.keyed, c.id).toBe("none");
        expect(c.keyedNote, c.id).toBe(PARTLY_VERIFIED[nameOf(c.id)]);
      }
  });
});

describe("worked examples", () => {
  for (const c of CALCS)
    it(`${c.id} reproduces its example`, () => {
      const r = runCalc(c.id, c.example.args);
      for (const [name, want] of Object.entries(c.example.expect)) {
        expect(c.results[name], `${c.id}: expect names unknown result "${name}"`).toBeTruthy();
        const got = r.results[name].value;
        expect(typeof got, `${c.id} ${name}`).toBe("number");
        const err = want === 0 ? Math.abs(got as number) : Math.abs((got as number) - want) / Math.abs(want);
        expect(err, `${c.id} ${name}: got ${got}, want ${want}`).toBeLessThanOrEqual(c.example.tolerance);
      }
      for (const name of Object.keys(c.example.args)) expect(c.args[name], `${c.id}: example uses unknown argument "${name}"`).toBeTruthy();
      expect(Object.keys(c.example.expect).length).toBeGreaterThan(0);
    });
});

describe("runCalc", () => {
  it("reports the units with every result and does not convert silently", () => {
    const mm = runCalc("snapfit.thicknessForStrain", { eps: 0.02, y: 2.4, L: 19, section: "taper-thickness" });
    expect(mm.results.value.unit).toBe("mm");
    // the same lengths written in inches are read as millimetres: the arguments are taken in the stated unit, never converted
    const inch = runCalc("snapfit.thicknessForStrain", { eps: 0.02, y: 2.4 / 25.4, L: 19 / 25.4, section: "taper-thickness" });
    expect(inch.results.value.value as number).toBeCloseTo((mm.results.value.value as number) / 25.4, 9);
  });

  it("rejects an unknown argument name and lists the arguments", () => {
    expect(() => runCalc("snapfit.strainAtRoot", { t: 1, y: 1, L: 8, thickness: 2 })).toThrow(/unknown argument.*"thickness"[\s\S]*t \[mm\]/);
  });

  it("rejects a missing required argument and lists every argument with its unit", () => {
    try {
      runCalc("snapfit.strainAtRoot", { t: 1.5 });
      expect.unreachable();
    } catch (e) {
      const m = (e as Error).message;
      expect(e).toBeInstanceOf(CalcError);
      expect(m).toMatch(/missing required argument\(s\) "y", "L"/);
      for (const frag of ["t [mm]", "y [mm]", "L [mm]", "section [-]", "Q [1]"]) expect(m).toContain(frag);
    }
  });

  it("rejects wrong types, values outside an enumeration and non-finite arguments", () => {
    expect(() => runCalc("snapfit.strainAtRoot", { t: "1.5", y: 1, L: 8 })).toThrow(/finite number in mm/);
    expect(() => runCalc("snapfit.strainAtRoot", { t: 1, y: 1, L: Infinity })).toThrow(/finite number/);
    expect(() => runCalc("snapfit.strainAtRoot", { t: 1, y: 1, L: 8, section: "round" })).toThrow(/one of constant, taper-thickness, taper-width/);
    expect(() => runCalc("stress.rosetteStrains", { anglesDeg: [0, 45], readings: [1, 2, 3] })).toThrow(/exactly 3/);
  });

  it("makes a non-finite numeric result an error", () => {
    // a 90 degree ramp needs an infinite force
    expect(() => runCalc("snapfit.axialForce", { P: 10, mu: 0.5, angleDeg: 90 })).toThrow(/not finite/);
    // a result that is unbounded inside a larger result is null with a warning, not a number
    const r = runCalc("snapfit.analyzeSnap", { L: 8, b: 5, t: 1.5, y: 1.2, E: 2300, mu: 0.5, returnAngleDeg: 90 });
    expect(r.results.retention.value).toBeNull();
    expect(r.results.selfLocking.value).toBe(true);
    expect(r.warnings.join(" ")).toMatch(/retention/);
  });

  it("turns a failure inside a function into a message with the arguments", () => {
    expect(() => runCalc("fits.IT", { grade: 7, size: 600 })).toThrow(/fits\.IT failed:.*500 mm[\s\S]*size \[mm\]/);
  });

  it("answers an unknown id with the nearest ids", () => {
    try {
      runCalc("snapfit.strainAtRoots", { t: 1, y: 1, L: 8 });
      expect.unreachable();
    } catch (e) {
      expect((e as CalcError).code).toBe("unknown-id");
      expect((e as CalcError).suggestions[0]).toBe("snapfit.strainAtRoot");
    }
    expect(suggestCalcIds("strain at root")).toContain("snapfit.strainAtRoot");
  });

  it("accepts null for an optional argument as absent", () => {
    const a = runCalc("snapfit.strainAtRoot", { t: 1.5, y: 1.2, L: 8, section: null, Q: null });
    expect(a.results.value.value).toBeCloseTo(0.0421875, 9);
  });
});

describe("findCalc and searchCalcs", () => {
  it("finds by id and searches by words in the id, title and summary", () => {
    expect(findCalc("snapfit.strainAtRoot")?.domain).toBe("snap-fit");
    expect(findCalc("nope.nothing")).toBeUndefined();
    expect(searchCalcs("snap fit strain").map((c) => c.id)).toContain("snapfit.strainAtRoot");
    expect(searchCalcs("critical crack length")[0].id).toMatch(/^fracture\./);
    expect(searchCalcs("natural frequency", "vibration").every((c) => c.domain === "vibration")).toBe(true);
    expect(searchCalcs("", "gears").length).toBeGreaterThan(3);
    expect(searchCalcs("xyzzy")).toEqual([]);
    expect(searchCalcs("stress", undefined, 3)).toHaveLength(3);
  });
});

describe("range guards in src/eng", () => {
  it("returns a thrown error as a CalcError carrying the function's message", () => {
    const cases: [string, Record<string, number>][] = [
      ["endurance.sizeFactor", { d: 1000 }],
      ["vibration.logarithmicDecrementFromDampingRatio", { dampingRatio: 1.2 }],
      ["machineelements.wahlFactor", { springIndex: 0.5 }],
    ];
    for (const [id, args] of cases) {
      expect(findCalc(id), id).toBeTruthy();
      expect(() => runCalc(id, args), id).toThrow(/failed:/);
    }
  });
});

describe("electromechanical and related units", () => {
  const cases: [number, string, string, number][] = [
    [1, "um/(m.K)", "1/K", 1e-6],
    [55.847, "g/mol", "kg/mol", 0.055847],
    [1, "V.s/rad", "N.m/A", 1],
    [2, "L", "mm3", 2e6],
    [1e6, "N.m2", "N.mm2", 1e12],
  ];
  for (const [v, from, to, want] of cases)
    it(`converts ${v} ${from} to ${want} ${to}`, () => expect(convert(v, from, to)).toBeCloseTo(want, 9));
  it("knows V, ohm, T, MPa.m/s and 1/mol, each only convertible to its own dimension", () => {
    for (const u of ["V", "ohm", "T", "MPa.m/s", "1/mol", "N.mm2"]) {
      expect(knownUnits()).toContain(u);
      expect(convert(3, u, u)).toBe(3);
    }
    expect(() => convert(1, "V", "ohm")).toThrow(/different dimensions/);
  });
});

describe("fits.gradeForTolerance on a table value", () => {
  it("gives IT7 for 21 um at 25 mm, whichever unit the tolerance was converted through", async () => {
    const { gradeForTolerance } = await import("../src/eng/fits");
    const { convert } = await import("../benchmark/units");
    const ex = findCalc("fits.gradeForTolerance")!.example;
    expect(ex.args).toEqual({ size: 25, toleranceUm: 21 });
    expect(ex.expect.value).toBe(7);
    for (const unit of ["um", "mm", "cm", "m", "km"]) expect(gradeForTolerance(25, convert(convert(21, "um", unit), unit, "um")), unit).toBe(7);
    // the values a unit conversion really produces for 21 um, among them one just below 21
    for (const x of [21, 20.999999999999996, 21.000000000000004, 21 * (1 - 1e-10)]) expect(gradeForTolerance(25, x), String(x)).toBe(7);
    // the margin is a rounding allowance, not a change of grade: 21.01 um is already IT8
    expect(gradeForTolerance(25, 21.01)).toBe(8);
    expect(gradeForTolerance(25, 20.9)).toBe(7);
  });
});
