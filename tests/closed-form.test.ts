// Checks of the closed-form reference table (benchmark/reference/closed-form.json, master plan 7.3 rung 2):
// the table is valid against its schema, ids are unique, every unit is known, the independent cross-checks
// recorded next to each case agree, derive.py reproduces every stored value from the stated formulas, and
// every case that an existing src/eng function covers is reproduced by that function within the case tolerance.
//
// If a function disagrees with the table, neither is edited to force agreement: the cross-check and the
// derivation decide which is right, and a function believed wrong is reported.
//
// Coverage (case id: function(s) of src/eng, and what is checked). Outputs not listed for a case have no
// src/eng function and are covered by the table's own cross-check only.
//
//   beam-cantilever-end-load               cantileverTipDeflection; bendingStress (moment P L taken from the case formula)
//   beam-cantilever-uniform-load           cantileverUniformTipDeflection; bendingStress (moment w L^2 / 2 from the case)
//   beam-cantilever-end-moment             bendingStress (stress only)
//   beam-simply-supported-centre-load      simplySupportedCentreLoadDeflection; bendingStress (moment P L / 4 from the case)
//   beam-simply-supported-uniform-load     simplySupportedUniformDeflection; simplySupportedUniformMaxMoment with bendingStress
//   beam-fixed-fixed-centre-load           fixedFixedCentreLoadDeflection; bendingStress (moment P L / 8 from the case)
//   beam-deep-cantilever-shear-deformation cantileverTipDeflection (bending part only); shearModulusFromYoungs is not an output
//   torsion-solid-round-shaft              solidShaftPolarMoment, solidShaftMaxShearStress, shaftTwistAngle
//   torsion-hollow-round-shaft             hollowShaftPolarMoment, shaftShearStress (outer and inner surface), shaftTwistAngle
//   torsion-rectangular-bar                rectangleTorsion (J, shear per unit torque, the two coefficients), shaftTwistAngle
//   thin-cylinder-internal-pressure        thinCylinderStresses
//   shrink-fit-two-cylinders               pressFit (interface pressure and hub bore hoop stress)
//   column-euler-pinned-pinned             eulerCriticalLoad, radiusOfGyration, slendernessRatio, eulerCriticalStress, johnsonTransitionSlenderness
//   column-euler-fixed-free                (same functions; K = 2)
//   column-euler-fixed-fixed               (same functions; K = 0.5)
//   column-johnson-short                   slendernessRatio, johnsonTransitionSlenderness, johnsonCriticalStress, columnCriticalLoad, eulerCriticalStress
//   thermal-free-plate-through-thickness-gradient   thermalGradientCantileverTipHeld (free curvature, dTFace = delta_T / 2)
//   thermal-plate-held-flat-through-thickness-gradient  biaxiallyConstrainedThermalStress with dT = delta_T / 2 (face value)
//   thermal-bar-held-both-ends-uniform-rise constrainedBarThermalStress
//   hygro-panel-moisture-gradient          thermalGradientCantileverTipHeld and biaxiallyConstrainedThermalStress with the swelling coefficient in place of alpha
//   vibration-mass-on-spring               sdofNaturalFrequency, radPerSecToHertz, staticDeflection
//   vibration-torsional-oscillator-shaft-and-disc  solidShaftPolarMoment, sdofNaturalFrequency, radPerSecToHertz
//   stress-plane-state-a, stress-plane-state-b      principalStressesPlane, vonMisesStressPlane, trescaStressPlane
//
// Not covered by any existing function (a comparison that reads its answer from the table, or types the moment coefficient, is not counted):
// fixed-fixed and propped-cantilever uniform load, the fixed-pinned column, the three-dimensional stress state, axial bars, thin tube and box torsion, hole in a plate, thick cylinder,
// thin sphere, rotating discs, plates, ring and quarter-circle members, contact, all heat cases, bimetal strip,
// beam, plate and string frequencies.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { closedFormSchema, type ClosedFormCase } from "../benchmark/reference/schema";
import { knownUnits, unitDimension } from "../benchmark/units";
import { COVERED } from "../benchmark/reference/covered";

const here = dirname(fileURLToPath(import.meta.url));
const refDir = join(here, "..", "benchmark", "reference");
const raw = JSON.parse(readFileSync(join(refDir, "closed-form.json"), "utf8"));

describe("closed-form table: structure", () => {
  const parsed = closedFormSchema.safeParse(raw);

  it("validates against the schema", () => {
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
    expect(parsed.success).toBe(true);
  });

  const table = parsed.success ? parsed.data : { cases: [] as ClosedFormCase[] };
  const cases = table.cases;

  it("has about sixty cases covering every discipline", () => {
    expect(cases.length).toBeGreaterThanOrEqual(60);
    const disciplines = new Set(cases.map((c) => c.discipline));
    for (const d of ["statics", "torsion", "plates", "pressure", "contact", "buckling", "heat", "thermal-stress", "vibration"]) expect(disciplines.has(d as ClosedFormCase["discipline"])).toBe(true);
  });

  it("has unique ids", () => {
    const ids = cases.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("uses only units known to benchmark/units.ts", () => {
    const known = new Set(knownUnits());
    const bad: string[] = [];
    for (const c of cases) for (const q of [...c.inputs, ...c.outputs]) if (!known.has(q.unit)) bad.push(`${c.id}.${q.name}: ${q.unit}`);
    expect(bad).toEqual([]);
    // every unit resolves to a dimension
    for (const c of cases) for (const q of [...c.inputs, ...c.outputs]) expect(() => unitDimension(q.unit)).not.toThrow();
  });

  it("states a tighter tolerance for the formula than for a numerical solver", () => {
    for (const c of cases) {
      expect(c.tolerance.relative, c.id).toBeLessThanOrEqual(c.solverTolerance.relative);
      expect(c.solverTolerance.relative, c.id).toBeLessThanOrEqual(0.05);
    }
  });

  it("has a completed cross-check that agrees within its stated bound for every case", () => {
    const failures: string[] = [];
    for (const c of cases) {
      if (c.crossCheck.status !== "done") continue;
      for (const cmp of c.crossCheck.comparison) {
        if (!(cmp.relDiff <= c.crossCheck.agreeWithin)) failures.push(`${c.id}: ${cmp.quantity} relDiff ${cmp.relDiff} > ${c.crossCheck.agreeWithin}`);
        const scale = Math.max(Math.abs(cmp.formulaValue), 1e-300);
        // the stored relative difference must be what the stored values give (or smaller when a residual norm was used)
        if (cmp.formulaValue !== 0) expect(Math.abs(cmp.crossValue - cmp.formulaValue) / scale, `${c.id}: ${cmp.quantity}`).toBeCloseTo(cmp.relDiff, 6);
      }
    }
    expect(failures).toEqual([]);
    expect(cases.filter((c) => c.crossCheck.status === "done").length).toBe(cases.length);
  });

  it("says what each second route is, and classifies only what was judged", () => {
    const by = (id: string) => cases.find((c) => c.id === id)!.secondRoute;
    for (const id of ["shrink-fit-two-cylinders", "vibration-cantilever-beam-modes", "vibration-simply-supported-beam-modes", "vibration-fixed-fixed-beam-modes", "transient-lumped-sphere", "conduction-plane-wall"]) expect(by(id), id).toBe("independent");
    for (const id of ["axial-stepped-bar", "torsion-thin-walled-rectangular-box"]) expect(by(id), id).toBe("same-algebra");
    for (const id of ["conduction-hollow-cylinder", "conduction-hollow-sphere"]) expect(by(id), id).toBe("same-integrand-numerical");
    expect(by("column-johnson-short")).toBe("checks-no-output");
    // a case not judged stays unclassified: none is guessed
    expect(by("beam-cantilever-end-load")).toBe("unclassified");
    expect(cases.filter((c) => c.secondRoute === "unclassified").length).toBeGreaterThan(0);
  });

  it("has outputs that are finite and nonzero", () => {
    for (const c of cases) for (const o of c.outputs) {
      expect(Number.isFinite(o.value), `${c.id}.${o.name}`).toBe(true);
      expect(o.value, `${c.id}.${o.name}`).not.toBe(0);
    }
  });

  it("is reproduced by derive.py from the stated formulas and inputs", () => {
    const r = spawnSync("python3", ["-I", join(refDir, "derive.py")], { encoding: "utf8" });
    expect(r.error, "python3 must be available to run derive.py").toBeUndefined();
    if (r.status !== 0) throw new Error(`derive.py reported:\n${r.stdout}\n${r.stderr}`);
    expect(r.stdout).toContain(`ok: ${cases.length} cases reproduced`);
  });

  it("derive.py does not use the project's functions", () => {
    const src = readFileSync(join(refDir, "derive.py"), "utf8");
    expect(src).not.toMatch(/__import__|importlib|subprocess|\bexec\(|\beval\(/);
    const imports = [...src.matchAll(/^\s*(?:import|from)\s+([A-Za-z_][\w.]*)/gm)].map((m) => m[1]);
    expect(imports.sort()).toEqual(["json", "math", "os", "sys"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Existing functions against the table: the cases and how each is run are in benchmark/reference/covered.ts (shared with the scoreboard)

describe("closed-form table: existing src/eng functions reproduce the expected values", () => {
  const parsed = closedFormSchema.safeParse(raw);
  const cases: ClosedFormCase[] = parsed.success ? parsed.data.cases : [];
  const byId = new Map(cases.map((c) => [c.id, c]));

  it("only names cases that exist in the table", () => {
    expect(Object.keys(COVERED).filter((id) => !byId.has(id))).toEqual([]);
  });

  for (const [id, run] of Object.entries(COVERED)) {
    it(`${id}`, () => {
      const c = byId.get(id)!;
      const inp = Object.fromEntries(c.inputs.map((q) => [q.name, q.value]));
      const exp = Object.fromEntries(c.outputs.map((q) => [q.name, q.value]));
      const got = run(inp, exp);
      const names = Object.keys(got);
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) {
        expect(exp[name], `${id}: no expected output ${name}`).toBeDefined();
        const rel = Math.abs(got[name] - exp[name]) / Math.abs(exp[name]);
        expect(rel, `${id}.${name}: function ${got[name]} vs table ${exp[name]}`).toBeLessThanOrEqual(c.tolerance.relative);
      }
    });
  }
});
