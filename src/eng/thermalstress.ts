// Thermal stress: constrained members, through-thickness gradients,
// bonded laminates and the thermoelastic stress tensor. Units: mm, N, MPa,
// degC (temperature changes in K), expansion coefficients in 1/K.

/** Stress in a bar rigidly held at both ends after a temperature rise dT (tension positive): sigma = -E alpha dT. */
export function constrainedBarThermalStress(E: number, alpha: number, dT: number): number {
  return -E * alpha * dT;
}

/** Stress in a plate held against in-plane expansion in both directions, free through the thickness: sigma = -E alpha dT / (1 - nu). */
export function biaxiallyConstrainedThermalStress(E: number, nu: number, alpha: number, dT: number): number {
  return -(E * alpha * dT) / (1 - nu);
}

export interface TipHeldGradientResult {
  /** Curvature the free beam would take, alpha * (2 dTFace) / h, 1/mm */
  freeCurvature: number;
  /** Tip deflection the free cantilever would show, kappa L^2 / 2, mm */
  freeTipDeflection: number;
  /** Force at the tip needed to bring the tip back to zero, 3 E I delta / L^3, N */
  tipForce: number;
  /** Bending stress at the root face, M c / I with M = tipForce * L (equals 1.5 E alpha dTFace), MPa */
  rootStress: number;
}

/**
 * Rectangular cantilever (width b, thickness h, length L) with a linear temperature gradient through
 * the thickness, +dTFace on one face and -dTFace on the other relative to the mid-plane, and the tip
 * held so that it cannot deflect. The free thermal curvature is kappa = alpha (2 dTFace) / h, which
 * would carry the tip by kappa L^2/2; a tip force 3 E I delta / L^3 undoes it, giving a root moment
 * 1.5 E I kappa and a root face stress 1.5 E alpha dTFace (independent of L, b and h).
 */
export function thermalGradientCantileverTipHeld(i: { E: number; alpha: number; dTFace: number; L: number; b: number; h: number }): TipHeldGradientResult {
  const I = (i.b * i.h ** 3) / 12;
  const kappa = (i.alpha * 2 * i.dTFace) / i.h;
  const delta = (kappa * i.L * i.L) / 2;
  const P = (3 * i.E * I * delta) / i.L ** 3;
  return { freeCurvature: kappa, freeTipDeflection: delta, tipForce: P, rootStress: (P * i.L * (i.h / 2)) / I };
}

/**
 * Largest dTFace (half the face-to-face difference) for which the tip-held cantilever's root face stress
 * stays at or below `yield`; the stress is linear in dT. Returns dTFace and the face-to-face difference 2 dTFace.
 */
export function maxGradientForYieldTipHeld(i: { E: number; alpha: number; yield: number; L: number; b: number; h: number }): { dTFace: number; dTFaceToFace: number } {
  const perK = thermalGradientCantileverTipHeld({ E: i.E, alpha: i.alpha, dTFace: 1, L: i.L, b: i.b, h: i.h }).rootStress;
  const dT = i.yield / perK;
  return { dTFace: dT, dTFaceToFace: 2 * dT };
}

export interface LaminateLayer {
  /** Thickness */
  t: number;
  E: number;
  nu: number;
  /** Expansion coefficient, 1/K */
  alpha: number;
}

export interface LaminateThermalResult {
  /** Common in-plane strain (both directions) */
  strain: number;
  /** Equibiaxial in-plane stress in each layer, in input order, MPa */
  stresses: number[];
  /** Change of total thickness, sum of t_i * eps_z,i */
  thicknessChange: number;
}

/**
 * Free thermal expansion of a bonded laminate (large plate, symmetric so no bending), uniform temperature
 * change dT, no external load. Each layer is in equibiaxial plane stress with the same in-plane strain:
 *   sigma_i = E_i / (1 - nu_i) (eps - alpha_i dT),   sum t_i sigma_i = 0
 *   eps = dT sum(t_i E'_i alpha_i) / sum(t_i E'_i),  E'_i = E_i / (1 - nu_i)
 * Through-thickness strain eps_z,i = alpha_i dT - 2 nu_i sigma_i / E_i.
 */
export function laminateUniformHeating(layers: LaminateLayer[], dT: number): LaminateThermalResult {
  const ep = layers.map((l) => l.E / (1 - l.nu));
  const num = layers.reduce((a, l, k) => a + l.t * ep[k] * l.alpha, 0);
  const den = layers.reduce((a, l, k) => a + l.t * ep[k], 0);
  const strain = (num / den) * dT;
  const stresses = layers.map((l, k) => ep[k] * (strain - l.alpha * dT));
  const thicknessChange = layers.reduce((a, l, k) => a + l.t * (l.alpha * dT - (2 * l.nu * stresses[k]) / l.E), 0);
  return { strain, stresses, thicknessChange };
}

export interface StressTensor {
  s11: number;
  s22: number;
  s33: number;
  s12: number;
  s13: number;
  s23: number;
}

/**
 * Isotropic thermoelastic stress from total tensor strain components and a temperature change dT:
 *   sigma_ij = 2 G (eps_ij - alpha dT delta_ij) + lambda (eps_kk - 3 alpha dT) delta_ij
 * with G = E / (2(1+nu)) and lambda = E nu / ((1+nu)(1-2 nu)). Shear strains are tensor components
 * (half the engineering shear strain). Stress in the unit of E.
 */
export function thermoelasticStress(i: {
  E: number; nu: number; alpha: number; dT: number;
  e11: number; e22: number; e33: number; e12: number; e13: number; e23: number;
}): StressTensor {
  const G = i.E / (2 * (1 + i.nu));
  const lambda = (i.E * i.nu) / ((1 + i.nu) * (1 - 2 * i.nu));
  const th = i.alpha * i.dT;
  const tr = i.e11 + i.e22 + i.e33 - 3 * th;
  return {
    s11: 2 * G * (i.e11 - th) + lambda * tr,
    s22: 2 * G * (i.e22 - th) + lambda * tr,
    s33: 2 * G * (i.e33 - th) + lambda * tr,
    s12: 2 * G * i.e12,
    s13: 2 * G * i.e13,
    s23: 2 * G * i.e23,
  };
}
