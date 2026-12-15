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
//   beam-fixed-fixed-uniform-load          bendingStress (stress only, moment w L^2 / 12 from the case)
//   beam-propped-cantilever-uniform-load   bendingStress (stress only, moment w L^2 / 8 from the case)
//   beam-deep-cantilever-shear-deformation cantileverTipDeflection (bending part only); shearModulusFromYoungs is not an output
//   torsion-solid-round-shaft              solidShaftPolarMoment, solidShaftMaxShearStress, shaftTwistAngle
//   torsion-hollow-round-shaft             hollowShaftPolarMoment, shaftShearStress (outer and inner surface), shaftTwistAngle
//   torsion-rectangular-bar                rectangleTorsion (J, shear per unit torque, the two coefficients), shaftTwistAngle
//   thin-cylinder-internal-pressure        thinCylinderStresses
//   shrink-fit-two-cylinders               pressFit (interface pressure and hub bore hoop stress)
//   column-euler-pinned-pinned             eulerCriticalLoad, radiusOfGyration, slendernessRatio, eulerCriticalStress, johnsonTransitionSlenderness
//   column-euler-fixed-free                (same functions; K = 2)
//   column-euler-fixed-pinned              (same functions; K taken from the table output, pi / 4.4934...)
//   column-euler-fixed-fixed               (same functions; K = 0.5)
//   column-johnson-short                   slendernessRatio, johnsonTransitionSlenderness, johnsonCriticalStress, columnCriticalLoad, eulerCriticalStress
//   thermal-free-plate-through-thickness-gradient   thermalGradientCantileverTipHeld (free curvature, dTFace = delta_T / 2)
//   thermal-plate-held-flat-through-thickness-gradient  biaxiallyConstrainedThermalStress with dT = delta_T / 2 (face value)
//   thermal-bar-held-both-ends-uniform-rise constrainedBarThermalStress
//   hygro-panel-moisture-gradient          thermalGradientCantileverTipHeld and biaxiallyConstrainedThermalStress with the swelling coefficient in place of alpha
//   vibration-mass-on-spring               sdofNaturalFrequency, radPerSecToHertz, staticDeflection
//   vibration-torsional-oscillator-shaft-and-disc  solidShaftPolarMoment, sdofNaturalFrequency, radPerSecToHertz
//   stress-plane-state-a, stress-plane-state-b      principalStressesPlane, vonMisesStressPlane, trescaStressPlane
//   stress-state-three-dimensional         vonMisesStressPrincipal and trescaStressPrincipal (given the table's principal stresses)
//
// Not covered by any existing function: axial bars, thin tube and box torsion, hole in a plate, thick cylinder,
// thin sphere, rotating discs, plates, ring and quarter-circle members, contact, all heat cases, bimetal strip,
// beam, plate and string frequencies.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { closedFormSchema, type ClosedFormCase } from "../benchmark/reference/schema";
import { knownUnits, unitDimension } from "../benchmark/units";
import { rectangleSection } from "../src/eng/sections";
import {
  bendingStress, cantileverTipDeflection, cantileverUniformTipDeflection, simplySupportedCentreLoadDeflection,
  simplySupportedUniformDeflection, simplySupportedUniformMaxMoment, fixedFixedCentreLoadDeflection,
} from "../src/eng/beams";
import {
  solidShaftPolarMoment, solidShaftMaxShearStress, shaftTwistAngle, hollowShaftPolarMoment, shaftShearStress, rectangleTorsion,
} from "../src/eng/torsion";
import { thinCylinderStresses, principalStressesPlane, vonMisesStressPlane, trescaStressPlane, vonMisesStressPrincipal, trescaStressPrincipal } from "../src/eng/stress";
import { pressFit } from "../src/eng/pressfit";
import {
  eulerCriticalLoad, radiusOfGyration, slendernessRatio, eulerCriticalStress, johnsonTransitionSlenderness, johnsonCriticalStress, columnCriticalLoad,
} from "../src/eng/buckling";
import { thermalGradientCantileverTipHeld, biaxiallyConstrainedThermalStress, constrainedBarThermalStress } from "../src/eng/thermalstress";
import { sdofNaturalFrequency, radPerSecToHertz, staticDeflection } from "../src/eng/vibration";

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
// Existing functions against the table

type Inp = Record<string, number>;
type Run = (i: Inp, expected: Inp) => Record<string, number>;

const rect = (i: Inp) => rectangleSection(i.b, i.h);
const colI = (i: Inp) => (Math.PI * i.d ** 4) / 64;
const colA = (i: Inp) => (Math.PI * i.d ** 2) / 4;

function columnRun(K: (e: Inp) => number): Run {
  return (i, e) => {
    const k = K(e);
    const I = colI(i);
    const lam = slendernessRatio(i.L, radiusOfGyration(I, colA(i)), k);
    return {
      critical_load: eulerCriticalLoad(i.E, I, i.L, k),
      effective_length_factor: k,
      slenderness_ratio: lam,
      critical_stress: eulerCriticalStress(i.E, lam),
      johnson_transition_slenderness: johnsonTransitionSlenderness(i.E, i.Sy),
    };
  };
}

const COVERED: Record<string, Run> = {
  "beam-cantilever-end-load": (i) => ({ tip_deflection: cantileverTipDeflection(i.P, i.L, i.E, rect(i).I), max_bending_stress: bendingStress(i.P * i.L, rect(i).I, rect(i).c) }),
  "beam-cantilever-uniform-load": (i) => ({ tip_deflection: cantileverUniformTipDeflection(i.w, i.L, i.E, rect(i).I), max_bending_stress: bendingStress((i.w * i.L ** 2) / 2, rect(i).I, rect(i).c) }),
  "beam-cantilever-end-moment": (i) => ({ max_bending_stress: bendingStress(i.M0, rect(i).I, rect(i).c) }),
  "beam-simply-supported-centre-load": (i) => ({ midspan_deflection: simplySupportedCentreLoadDeflection(i.P, i.L, i.E, rect(i).I), max_bending_stress: bendingStress((i.P * i.L) / 4, rect(i).I, rect(i).c) }),
  "beam-simply-supported-uniform-load": (i) => ({ midspan_deflection: simplySupportedUniformDeflection(i.w, i.L, i.E, rect(i).I), max_bending_stress: bendingStress(simplySupportedUniformMaxMoment(i.w, i.L), rect(i).I, rect(i).c) }),
  "beam-fixed-fixed-centre-load": (i) => ({ midspan_deflection: fixedFixedCentreLoadDeflection(i.P, i.L, i.E, rect(i).I), max_bending_stress: bendingStress((i.P * i.L) / 8, rect(i).I, rect(i).c) }),
  "beam-fixed-fixed-uniform-load": (i) => ({ max_bending_stress: bendingStress((i.w * i.L ** 2) / 12, rect(i).I, rect(i).c) }),
  "beam-propped-cantilever-uniform-load": (i) => ({ max_bending_stress: bendingStress((i.w * i.L ** 2) / 8, rect(i).I, rect(i).c) }),
  "beam-deep-cantilever-shear-deformation": (i) => ({ bending_part: cantileverTipDeflection(i.P, i.L, i.E, rect(i).I) }),
  "torsion-solid-round-shaft": (i) => {
    const J = solidShaftPolarMoment(i.d);
    return { polar_moment: J, max_shear_stress: solidShaftMaxShearStress(i.T, i.d), twist_angle: shaftTwistAngle(i.T, i.L, i.G, J) };
  },
  "torsion-hollow-round-shaft": (i) => {
    const J = hollowShaftPolarMoment(i.d_outer, i.d_inner);
    return {
      polar_moment: J,
      max_shear_stress: shaftShearStress(i.T, i.d_outer / 2, J),
      inner_surface_shear_stress: shaftShearStress(i.T, i.d_inner / 2, J),
      twist_angle: shaftTwistAngle(i.T, i.L, i.G, J),
    };
  },
  "torsion-rectangular-bar": (i) => {
    const { J, tauPerTorque } = rectangleTorsion(i.a, i.b);
    const tau = i.T * tauPerTorque;
    return {
      torsion_constant: J,
      J_coefficient_beta: J / (i.a * i.b ** 3),
      max_shear_stress: tau,
      stress_coefficient_alpha: i.T / (tau * i.a * i.b ** 2),
      twist_angle: shaftTwistAngle(i.T, i.L, i.G, J),
    };
  },
  "thin-cylinder-internal-pressure": (i) => {
    const s = thinCylinderStresses({ p: i.p, t: i.t, radius: i.R_mean });
    return { hoop_stress: s.hoop, axial_stress_closed_ends: s.axial };
  },
  "shrink-fit-two-cylinders": (i) => {
    const r = pressFit({ d: i.d_interface, dOuter: i.d_outer, dInner: i.d_inner_bore, delta: i.diametral_interference, Eo: i.E_outer, vo: i.nu_outer, Ei: i.E_inner, vi: i.nu_inner });
    return { interface_pressure: r.p, hub_bore_hoop_stress: r.hubHoop };
  },
  "column-euler-pinned-pinned": columnRun(() => 1),
  "column-euler-fixed-free": columnRun(() => 2),
  "column-euler-fixed-pinned": columnRun((e) => e.effective_length_factor),
  "column-euler-fixed-fixed": columnRun(() => 0.5),
  "column-johnson-short": (i) => {
    const I = colI(i);
    const lam = slendernessRatio(i.L, radiusOfGyration(I, colA(i)), i.K);
    const col = columnCriticalLoad({ E: i.E, Sy: i.Sy, A: colA(i), I, L: i.L, K: i.K });
    return {
      slenderness_ratio: lam,
      transition_slenderness: johnsonTransitionSlenderness(i.E, i.Sy),
      johnson_critical_stress: johnsonCriticalStress(i.Sy, i.E, lam),
      johnson_critical_load: col.load,
      euler_stress_same_column: eulerCriticalStress(i.E, lam),
    };
  },
  "thermal-free-plate-through-thickness-gradient": (i) => {
    const k = thermalGradientCantileverTipHeld({ E: 1, alpha: i.alpha, dTFace: i.delta_T / 2, L: i.L, b: 1, h: i.h }).freeCurvature;
    return { curvature: k, radius_of_curvature: 1 / k };
  },
  "thermal-plate-held-flat-through-thickness-gradient": (i) => {
    const hot = biaxiallyConstrainedThermalStress(i.E, i.nu, i.alpha, i.delta_T / 2);
    return { hot_face_stress: hot, cold_face_stress: -hot };
  },
  "thermal-bar-held-both-ends-uniform-rise": (i) => {
    const s = constrainedBarThermalStress(i.E, i.alpha, i.delta_T);
    return { stress: s, axial_force: s * i.A };
  },
  "hygro-panel-moisture-gradient": (i) => ({
    curvature: thermalGradientCantileverTipHeld({ E: i.E, alpha: i.beta, dTFace: i.delta_c / 2, L: i.L, b: 1, h: i.h }).freeCurvature,
    held_flat_surface_stress: Math.abs(biaxiallyConstrainedThermalStress(i.E, i.nu, i.beta, i.delta_c / 2)),
  }),
  "vibration-mass-on-spring": (i) => {
    const w = sdofNaturalFrequency(i.k, i.m);
    return { natural_frequency_rad: w, natural_frequency_hz: radPerSecToHertz(w), static_deflection: staticDeflection(i.m * i.g, i.k) };
  },
  "vibration-torsional-oscillator-shaft-and-disc": (i) => {
    // torsion.ts works in mm, MPa and N.mm: convert the SI inputs, then N.mm/rad to N.m/rad
    const J = solidShaftPolarMoment(i.d_shaft * 1000);
    const kt = (i.G * 1e-6 * J) / (i.L_shaft * 1000) / 1000;
    const w = sdofNaturalFrequency(kt, 0.5 * i.m_disc * i.r_disc ** 2);
    return { torsional_stiffness: kt, natural_frequency_rad: w, natural_frequency_hz: radPerSecToHertz(w) };
  },
  "stress-plane-state-a": planeRun(),
  "stress-plane-state-b": planeRun(),
  "stress-state-three-dimensional": (i, e) => ({
    von_mises: vonMisesStressPrincipal(e.sigma_1, e.sigma_2, e.sigma_3),
    tau_max: trescaStressPrincipal(e.sigma_1, e.sigma_2, e.sigma_3) / 2,
  }),
};

function planeRun(): Run {
  return (i) => {
    const p = principalStressesPlane(i.sigma_x, i.sigma_y, i.tau_xy);
    const tresca = trescaStressPlane(i.sigma_x, i.sigma_y, i.tau_xy);
    return {
      sigma_1: p.s1,
      sigma_2: p.s2,
      tau_max_in_plane: p.tauMaxInPlane,
      principal_angle: p.angle1,
      von_mises: vonMisesStressPlane(i.sigma_x, i.sigma_y, i.tau_xy),
      tresca,
      tau_max_absolute: tresca / 2,
    };
  };
}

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
