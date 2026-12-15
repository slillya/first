// Property checks that need no answer key (benchmark/properties.ts): unit invariance, dimensional scaling, declared
// properties and the tool boundary, over every catalog entry; and the dimension table they rest on.
import { describe, expect, it } from "vitest";
import { CALCS, findCalc, runCalc, type CalcDef } from "../src/eng/catalog";
import { res } from "../src/eng/catalog/types";
import { BASES, DIMENSION_EXPONENTS, exponentsEqual, parseUnit } from "../benchmark/dimensions";
import { checkDeclaredProperties, checkDimensionalScaling, checkProperty, checkToolBoundary, checkUnitInvariance, randomScales } from "../benchmark/properties";
import { CANONICAL, knownUnits, toCanonical, unitDimension, type Dimension } from "../benchmark/units";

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

describe("P4 tool boundary", () => {
  const r = checkToolBoundary();

  it("never returns a non-finite number, and every other outcome is a clear error", () => {
    expect(show(r.failures)).toEqual([]);
    expect(r.errors + r.finite).toBe(r.probes);
  });

  it("returns an error, not a number, for a result that is not finite", () => {
    expect(() => runCalc("snapfit.axialForce", { P: 10, mu: 0.5, angleDeg: 90 })).toThrow(/not finite/);
  });
});
