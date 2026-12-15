// The closed-form cases that existing src/eng functions cover, as functions: for each case id, how the functions
// are called from the case's inputs (and, where the case defines it, from its expected outputs, for example a
// principal stress taken from the table). Moved here unchanged from tests/closed-form.test.ts so that the scoreboard
// (pipeline/scoreboard.ts) can run the same comparison; the test imports COVERED from this file and checks every
// output against the case tolerance.
//
// Coverage (case id: function(s) of src/eng, and what is checked): see the header of tests/closed-form.test.ts.
// Outputs not listed for a case have no src/eng function and are covered by the table's own cross-check only.
import { rectangleSection } from "../../src/eng/sections";
import {
  bendingStress, cantileverTipDeflection, cantileverUniformTipDeflection, simplySupportedCentreLoadDeflection,
  simplySupportedUniformDeflection, simplySupportedUniformMaxMoment, fixedFixedCentreLoadDeflection,
} from "../../src/eng/beams";
import {
  solidShaftPolarMoment, solidShaftMaxShearStress, shaftTwistAngle, hollowShaftPolarMoment, shaftShearStress, rectangleTorsion,
} from "../../src/eng/torsion";
import { thinCylinderStresses, principalStressesPlane, vonMisesStressPlane, trescaStressPlane, vonMisesStressPrincipal, trescaStressPrincipal } from "../../src/eng/stress";
import { pressFit } from "../../src/eng/pressfit";
import {
  eulerCriticalLoad, radiusOfGyration, slendernessRatio, eulerCriticalStress, johnsonTransitionSlenderness, johnsonCriticalStress, columnCriticalLoad,
} from "../../src/eng/buckling";
import { thermalGradientCantileverTipHeld, biaxiallyConstrainedThermalStress, constrainedBarThermalStress } from "../../src/eng/thermalstress";
import { sdofNaturalFrequency, radPerSecToHertz, staticDeflection } from "../../src/eng/vibration";
import type { ClosedFormCase } from "./schema";

export type Inp = Record<string, number>;
export type Run = (i: Inp, expected: Inp) => Record<string, number>;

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

export const COVERED: Record<string, Run> = {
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

/** Run one covered case through its functions and compare every output with the table at the case's tolerance. */
export function checkCovered(c: ClosedFormCase): { outputs: number; worstRelativeError: number; disagreements: string[] } {
  const run = COVERED[c.id];
  const inp = Object.fromEntries(c.inputs.map((q) => [q.name, q.value]));
  const exp = Object.fromEntries(c.outputs.map((q) => [q.name, q.value]));
  const got = run(inp, exp);
  let worst = 0;
  const disagreements: string[] = [];
  for (const name of Object.keys(got)) {
    if (!(name in exp)) {
      disagreements.push(`${c.id}: no expected output ${name}`);
      continue;
    }
    const rel = Math.abs(got[name] - exp[name]) / Math.abs(exp[name]);
    worst = Math.max(worst, Number.isFinite(rel) ? rel : Infinity);
    if (!(rel <= c.tolerance.relative)) disagreements.push(`${c.id}.${name}: function ${got[name]} vs table ${exp[name]} (relative difference ${rel}, tolerance ${c.tolerance.relative})`);
  }
  return { outputs: Object.keys(got).length, worstRelativeError: worst, disagreements };
}
