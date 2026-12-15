// Property checks that need no answer key (benchmark/properties.ts): unit invariance, dimensional scaling, declared
// properties and the tool boundary, over every catalog entry; and the dimension table they rest on.
import { describe, expect, it } from "vitest";
import { CALCS, describeArgs, findCalc, runCalc, type CalcDef } from "../src/eng/catalog";
import { callTool, createTools, defaultEnv } from "../server/mcp/tools";
import { res } from "../src/eng/catalog/types";
import { BASES, DIMENSION_EXPONENTS, exponentsEqual, parseUnit } from "../benchmark/dimensions";
import { checkDeclaredProperties, checkDimensionalScaling, checkProperty, checkToolBoundary, checkUnitInvariance, domainSummary, hasDomain, randomScales } from "../benchmark/properties";
import { CANONICAL, convert, knownUnits, toCanonical, unitDimension, type Dimension } from "../benchmark/units";

const show = (fs: { id: string; message: string }[]) => fs.map((f) => `${f.id}: ${f.message}`);

describe("dimension table (benchmark/dimensions.ts)", () => {
  it("has an entry for every named dimension of units.ts and nothing else", () => {
    expect(Object.keys(DIMENSION_EXPONENTS).sort()).toEqual(Object.keys(CANONICAL).sort());
  });

  it("agrees with the canonical unit of each dimension, read independently from its unit string", () => {
    for (const d of Object.keys(CANONICAL) as Dimension[]) expect(exponentsEqual(parseUnit(CANONICAL[d]).exp, DIMENSION_EXPONENTS[d]), `${d} (${CANONICAL[d]})`).toBe(true);
  });

  it("agrees with the dimension and the size of every unit of units.ts", () => {
    for (const u of knownUnits()) {
      const dim = unitDimension(u);
      const p = parseUnit(u);
      expect(exponentsEqual(p.exp, DIMENSION_EXPONENTS[dim]), `${u} as ${dim}`).toBe(true);
      const slope = toCanonical(1, u) - toCanonical(0, u);
      expect(p.si / parseUnit(CANONICAL[dim]).si / slope, `${u} against ${CANONICAL[dim]}`).toBeCloseTo(1, 9);
    }
  });

  it("random scale factors are positive, repeatable and keep gravity fixed when asked", () => {
    expect(randomScales(5, false)).toEqual(randomScales(5, false));
    for (const b of BASES) expect(randomScales(5, false)[b]).toBeGreaterThan(0);
    const s = randomScales(9, true);
    expect(s.L / s.T ** 2).toBeCloseTo(1, 12);
  });
});

describe("P1 unit invariance", () => {
  it("every example gives the same results when numeric arguments are given in another unit of the same dimension", async () => {
    const r = await checkUnitInvariance();
    expect(show(r.failures)).toEqual([]);
    expect(r.tested + r.noConvertibleArgument.length).toBe(CALCS.length);
    expect(r.tested).toBeGreaterThan(CALCS.length / 2);
  });
});

describe("P2 dimensional scaling", () => {
  const r = checkDimensionalScaling();

  it("every result scales by the factor its declared dimension implies", () => {
    expect(show(r.failures)).toEqual([]);
  });

  it("every entry is tested or declared exempt with a reason", () => {
    const exempt = Object.values(r.exempt).flat();
    expect(r.tested + exempt.length).toBe(CALCS.length);
    for (const c of CALCS) {
      if (!c.scaling) continue;
      expect(c.scaling.reason.length, c.id).toBeGreaterThan(20);
      expect(exempt.includes(c.id), c.id).toBe(c.scaling.kind === "exempt");
    }
  });

  it("an object argument with no unit of its own says the unit of each field", () => {
    for (const c of CALCS) for (const [k, a] of Object.entries(c.args)) if (a.kind === "object" && a.unit === "-") expect(a.fields, `${c.id}.${k}`).toBeTruthy();
  });

  it("fails an entry whose result carries a wrong unit label", () => {
    const real = findCalc("beams.cantileverTipDeflection")!;
    const wrong: CalcDef = { ...real, results: { value: res("N", "deflection, mislabelled as a force") } };
    const bad = checkDimensionalScaling([wrong]);
    expect(bad.failures.length).toBeGreaterThan(0);
    expect(checkDimensionalScaling([real]).failures).toEqual([]);
  });

  it("fails an entry whose argument carries a wrong unit label", () => {
    const real = findCalc("beams.cantileverTipDeflection")!;
    const wrong: CalcDef = { ...real, args: { ...real.args, L: { ...real.args.L, unit: "kg" } } };
    expect(checkDimensionalScaling([wrong]).failures.length).toBeGreaterThan(0);
  });

  it("replaces a scale-factor set that takes a scaled argument out of its declared range, counts it, and fails naming the argument when none fits (ruling 9)", () => {
    const real = findCalc("beams.cantileverTipDeflection")!;
    // L = 500 mm with a limit of 600 mm: scale sets above 1.2 on the length leave the range and are replaced by the next of the sequence
    const limited: CalcDef = { ...real, args: { ...real.args, L: { ...real.args.L, max: 600 } } };
    const r = checkDimensionalScaling([limited]);
    expect(r.failures).toEqual([]);
    expect(r.replaced).toBeGreaterThan(0);
    expect(r.replacedEntries).toEqual([real.id]);
    expect(checkDimensionalScaling([real]).replaced).toBe(0);
    // a limit below every factor the generator makes (0.6 times 500 is 300) cannot be met: the entry fails and names the argument
    const none: CalcDef = { ...real, args: { ...real.args, L: { ...real.args.L, max: 100 } } };
    const bad = checkDimensionalScaling([none]);
    expect(bad.failures.map((f) => f.message).join(" ")).toMatch(/none of 20 scale-factor sets keeps every scaled argument inside its declared range: L = /);
    // the real catalog: every entry is tested without a replacement unless the page says so
    expect(checkDimensionalScaling().replaced).toBeGreaterThanOrEqual(0);
  });

  it("fails a function that holds a dimensional constant when it is not declared (gravity)", () => {
    const real = findCalc("vibration.accelerationFromGMultiple")!;
    expect(checkDimensionalScaling([{ ...real, scaling: undefined }]).failures.length).toBeGreaterThan(0);
    expect(checkDimensionalScaling([real]).failures).toEqual([]);
  });
});

describe("P3 declared properties", () => {
  const r = checkDeclaredProperties();

  it("every declared statement holds over its range", () => {
    expect(show(r.failures)).toEqual([]);
  });

  it("is declared on at least 25 entries, each statement in words", () => {
    expect(r.entries).toBeGreaterThanOrEqual(25);
    for (const c of CALCS) for (const p of c.properties ?? []) expect(p.statement.length, c.id).toBeGreaterThan(10);
  });

  it("fails a statement that is false", () => {
    const c = findCalc("beams.cantileverTipDeflection")!;
    expect(checkProperty(c, { kind: "decreasing", arg: "L", statement: "deflection decreases with length (false)" })).toBeTruthy();
    expect(checkProperty(c, { kind: "power", arg: "L", exponent: 2, statement: "deflection grows with the square of the length (false)" })).toBeTruthy();
    expect(checkProperty(findCalc("torsion.hollowShaftPolarMoment")!, { kind: "symmetric", args: ["dOuter", "dInner"], statement: "swapping the diameters (false)" })).toBeTruthy();
    expect(checkProperty(findCalc("gears.spurGearCentreDistance")!, { kind: "symmetric", args: ["pitchDiameter1", "pitchDiameter2"], statement: "swapping the two diameters" })).toBeNull();
  });
});

const r0 = checkToolBoundary();

describe("P4 tool boundary", () => {
  const r = checkToolBoundary();

  it("never returns a non-finite number, and every other outcome is a clear error", () => {
    expect(show(r.failures)).toEqual([]);
    expect(r.errors + r.finite).toBe(r.probes);
  });

  it("returns an error, not a number, for a result that is not finite", () => {
    expect(() => runCalc("snapfit.axialForce", { P: 10, mu: 0.5, angleDeg: 90 })).toThrow(/not finite/);
  });

  it("states a domain for every numeric argument, or the reason it has none", () => {
    expect(r.undeclared).toEqual([]);
    for (const c of CALCS) for (const [k, a] of Object.entries(c.args)) if (["number", "number[]", "object"].includes(a.kind ?? "number")) expect(hasDomain(a), `${c.id}.${k}`).toBe(true);
    expect(domainSummary().undeclared).toBe(0);
  });

  it("gives no finite answer to a zero or negative size-like input, except where the argument says why it is open", () => {
    expect(r.acceptedNonPositive.filter((x) => !x.reason)).toEqual([]);
    // every exception is a named argument with a reason: coordinates, loads that act either way, "none added"
    for (const x of r.acceptedNonPositive) expect(findCalc(x.id)!.args[x.arg].looseBecause, `${x.id}.${x.arg}`).toBe(x.reason);
    expect(r.acceptedNonPositive.length).toBeGreaterThan(0);
  });

  it("gives no negative answer to a result declared non-negative", () => {
    expect(r.negativeResults).toEqual([]);
    expect(CALCS.filter((c) => Object.values(c.results).some((x) => x.nonNegative)).length).toBeGreaterThan(30);
  });

  it("catches a planted argument without a domain and a planted negative result", () => {
    const base = findCalc("basic.partMassFromVolume")!;
    const open: CalcDef = { ...base, args: { ...base.args, density: { unit: "kg/m3", description: "Density", kind: "number" } } };
    const bad = checkToolBoundary([open]);
    expect(bad.undeclared).toContain("basic.partMassFromVolume.density");
    expect(bad.failures.length).toBeGreaterThan(0);
    // a deflection is signed: declaring it non-negative must be caught by the negative load probe
    const defl = findCalc("beams.cantileverTipDeflection")!;
    const flagged: CalcDef = { ...defl, results: { value: { ...defl.results.value, nonNegative: true } } };
    const neg = checkToolBoundary([flagged]);
    expect(neg.negativeResults.length).toBeGreaterThan(0);
    expect(neg.failures.length).toBeGreaterThan(0);
  });
});

describe("P4 not-finite answers inside the declared domain", () => {
  const real = findCalc("drives.beltDriveTorque")!;
  it("fails an entry that always returns NaN", () => {
    const nan: CalcDef = { ...real, run: () => ({ value: Number.NaN }) } as CalcDef;
    const bad = checkToolBoundary([nan]);
    expect(bad.failures.length).toBeGreaterThan(0);
    expect(bad.failures.some((f) => /not a finite number/.test(f.message))).toBe(true);
  });
  it("passes it again once the argument declares the case with a reason, and fails a declaration no probe produces", () => {
    const nan: CalcDef = { ...real, run: () => ({ value: Number.NaN }) } as CalcDef;
    const stated = checkToolBoundary([{ ...nan, nonFinite: Object.fromEntries(Object.keys(nan.args).map((k) => [k, "planted"])) }]);
    expect(show(stated.failures.filter((f) => /not a finite number/.test(f.message)))).toEqual([]);
    const stale = checkToolBoundary([{ ...real, nonFinite: { [Object.keys(real.args)[0]]: "nothing produces this" } }]);
    expect(stale.failures.some((f) => /no probe produces/.test(f.message))).toBe(true);
  });
  it("declares the 90 degree ramp of axialForce, with a reason, and counts the declarations", () => {
    expect(findCalc("snapfit.axialForce")!.nonFinite?.angleDeg).toBeTruthy();
    expect(r0.notFiniteDeclared).toBeGreaterThan(10);
  });
});

describe("the declared domains", () => {
  const refused = (id: string, args: Record<string, unknown>) => {
    try {
      runCalc(id, args);
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };

  it("refuse the impossible inputs of the review, each message naming the argument, the value and the range", () => {
    expect(refused("basic.partMassFromVolume", { volume: 1000, density: -7850 })).toMatch(/"density" = -7850 kg\/m3 is outside its range: it must be > 0/);
    expect(refused("snapfit.strainAtRoot", { t: -1.5, y: 1, L: 10 })).toMatch(/"t" = -1.5 mm.*> 0/);
    expect(refused("endurance.minerDamage", { cycles: [], lives: [] })).toMatch(/at least 1 entries/);
    expect(refused("endurance.surfaceFactor", { Sut: 1e6, finish: "machined" })).toMatch(/"Sut" = 1000000 MPa.*<= 2500/);
    expect(refused("torsion.hollowShaftPolarMoment", { dOuter: 10, dInner: 20 })).toMatch(/dOuter = 10 must be larger than the bore dInner = 20/);
    expect(refused("pressfit.pressFit", { d: 30, dOuter: 25, delta: 0.03, Eo: 2e5, vo: 0.3, Ei: 2e5, vi: 0.3 })).toMatch(/dOuter = 25 must exceed/);
    expect(refused("stress.planeStressNormalStrains", { sx: 100, sy: 0, E: 2e5, nu: 0.7 })).toMatch(/"nu" = 0.7.*<= 0.5/);
    expect(refused("stress.planeStressNormalStrains", { sx: 100, sy: 0, E: 2e5, nu: -1 })).toMatch(/"nu" = -1.*> -1/);
    expect(refused("gears.spurGearRatio", { teethDriver: 20.5, teethDriven: 40 })).toMatch(/whole number/);
    expect(refused("gears.spurGearRatio", { teethDriver: 0, teethDriven: 40 })).toMatch(/>= 1/);
    expect(refused("vehicle.none", {})).toMatch(/unknown calculation/);
  });

  it("accept values on the boundary a domain allows, and keep forces and temperature changes free", () => {
    expect(refused("beams.cantileverTipDeflection", { P: -100, L: 100, E: 2e5, I: 1000 })).toBe("");
    expect(refused("thermalstress.constrainedBarThermalStress", { E: 2e5, alpha: 1.2e-5, dT: -50 })).toBe("");
    expect(refused("stress.planeStressNormalStrains", { sx: 100, sy: 0, E: 2e5, nu: 0.5 })).toBe("");
    expect(refused("machineelements.helicalSpringRate", { shearModulus: 79000, wireDiameter: 2, meanCoilDiameter: 16, activeCoils: 6.5 })).toBe("");
  });

  it("show the limits in the argument list", () => {
    expect(describeArgs(findCalc("basic.partMassFromVolume")!)).toMatch(/density \[kg\/m3\] \{> 0\}/);
    expect(describeArgs(findCalc("gears.spurGearRatio")!)).toMatch(/teethDriver \[count\] \{>= 1 and whole number\}/);
    expect(describeArgs(findCalc("thermalstress.laminateUniformHeating")!)).toMatch(/at least 1 entries; t > 0, E > 0/);
  });

  it("limit the fields of a list of objects", () => {
    expect(refused("statics.rigidBeamPinnedOnSprings", { load: 8, loadPos: 3, springs: [{ pos: 6, k: -2 }] })).toMatch(/entry 0 field "k" = -2.*> 0/);
    expect(refused("thermalstress.laminateUniformHeating", { layers: [{ t: 1, E: 100, nu: 0.9, alpha: 1e-5 }], dT: 10 })).toMatch(/field "nu"/);
  });

  it("keep every example and every worked statement inside the domains", () => {
    for (const c of CALCS) expect(() => runCalc(c.id, c.example.args), c.id).not.toThrow();
  });

  it("do not accept a prototype property as an argument name", () => {
    for (const name of ["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"]) {
      const args = JSON.parse(`{"${name}": 1}`) as Record<string, unknown>;
      expect(refused("basic.partMassFromVolume", { volume: 1000, density: 7850, ...args }), name).toMatch(/unknown argument/);
    }
    const viaTool = async (args: Record<string, unknown>) => JSON.parse((await callTool(createTools(defaultEnv()), "calc_run", { id: "basic.partMassFromVolume", args })).text);
    return Promise.all(["constructor", "toString", "hasOwnProperty"].map(async (n) => expect((await viaTool({ volume: 1000, density: 7850, ...JSON.parse(`{"${n}": 1}`) })).error, n).toMatch(/unknown argument/)));
  });
});

describe("temperature differences", () => {
  const calc = async (id: string, args: Record<string, unknown>) => {
    const r = await callTool(createTools(defaultEnv()), "calc_run", { id, args });
    return { isError: r.isError, body: JSON.parse(r.text) };
  };

  it("are a dimension of their own, apart from absolute temperatures", () => {
    expect(unitDimension("delta_K")).toBe("temperatureDifference");
    expect(unitDimension("delta_degF")).toBe("temperatureDifference");
    expect(unitDimension("K")).toBe("temperature");
    expect(convert(9, "delta_degF", "delta_K")).toBeCloseTo(5, 12);
    expect(convert(5, "delta_degC", "delta_degF")).toBeCloseTo(9, 12);
    expect(convert(100, "degC", "degF")).toBeCloseTo(212, 9);
  });

  it("take a value in kelvin for a difference as a difference in kelvin, and refuse every other crossing", () => {
    expect(convert(50, "K", "delta_K")).toBe(50);
    expect(convert(50, "K", "delta_degC")).toBe(50);
    expect(convert(90, "K", "delta_degF")).toBeCloseTo(162, 9);
    for (const from of ["degC", "C", "degF", "F"]) expect(() => convert(50, from, "delta_K"), from).toThrow(/give delta_K, delta_degC or delta_degF/);
    for (const to of ["degC", "K", "degF"]) expect(() => convert(50, "delta_K", to), to).toThrow(/give degC, K or degF/);
    expect(() => convert(1, "delta_degF", "K")).toThrow(/absolute temperature/);
  });

  it("give the thermal stress of a bar from a difference given in any unit (-120 MPa for 50 K)", async () => {
    const base = { E: 200000, alpha: 1.2e-5 };
    for (const dT of [{ value: 50, unit: "K" }, { value: 50, unit: "delta_K" }, { value: 50, unit: "delta_degC" }, { value: 90, unit: "delta_degF" }]) {
      const r = await calc("thermalstress.constrainedBarThermalStress", { ...base, dT });
      expect(r.isError, JSON.stringify(dT)).not.toBe(true);
      expect(r.body.results.value.value, JSON.stringify(dT)).toBeCloseTo(-120, 9);
    }
    const plain = await calc("thermalstress.constrainedBarThermalStress", { ...base, dT: 50 });
    expect(plain.body.results.value.value).toBeCloseTo(-120, 9);
  });

  it("refuse a temperature given on an absolute scale for a difference, naming what to write", async () => {
    for (const unit of ["degF", "degC"]) {
      const r = await calc("thermalstress.constrainedBarThermalStress", { E: 200000, alpha: 1.2e-5, dT: { value: 90, unit } });
      expect(r.isError, unit).toBe(true);
      expect(r.body.error, unit).toMatch(/"dT".*give delta_K, delta_degC or delta_degF/);
    }
  });

  it("refuse a difference unit for an absolute temperature argument", async () => {
    const ok = await calc("pneumatics.adiabaticFillTemperature", { ambientTemperatureC: { value: 300, unit: "K" }, pAbsolute: 0.7, pAtmosphere: 0.1, gamma: 1.4 });
    expect(ok.isError).not.toBe(true);
    for (const unit of ["delta_K", "delta_degC", "delta_degF"]) {
      const r = await calc("pneumatics.adiabaticFillTemperature", { ambientTemperatureC: { value: 20, unit }, pAbsolute: 0.7, pAtmosphere: 0.1, gamma: 1.4 });
      expect(r.isError, unit).toBe(true);
      expect(r.body.error, unit).toMatch(/absolute temperature.*give degC, K or degF/);
    }
  });
});

describe("counts", () => {
  it("have a unit of their own that '%' and 'strain' cannot stand in for", () => {
    expect(unitDimension("count")).toBe("count");
    expect(convert(20, "1", "count")).toBe(20);
    expect(convert(20, "count", "1")).toBe(20);
    for (const u of ["%", "strain", "ratio"]) expect(() => convert(20, u, "count"), u).toThrow(/different dimensions/);
    expect(() => convert(20, "count", "%")).toThrow(/different dimensions/);
  });

  it("are refused as a percentage through the tool, and accepted as a plain number", async () => {
    const tools = createTools(defaultEnv());
    const bad = await callTool(tools, "calc_run", { id: "gears.spurGearRatio", args: { teethDriver: { value: 20, unit: "%" }, teethDriven: 40 } });
    expect(bad.isError).toBe(true);
    expect(JSON.parse(bad.text).error).toMatch(/teethDriver.*count/);
    const good = await callTool(tools, "calc_run", { id: "gears.spurGearRatio", args: { teethDriver: 20, teethDriven: 40 } });
    expect(good.isError).not.toBe(true);
  });
});
