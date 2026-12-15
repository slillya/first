// Beam bending, transverse shear, standard deflection cases and cantilever
// sensors (Euler-Bernoulli, small deflection, linear elastic). Units: mm, N,
// MPa, N.mm unless a doc comment says otherwise.

/** Flexural stress sigma = M c / I (M in N.mm, c in mm, I in mm^4: MPa). */
export function bendingStress(M: number, I: number, c: number): number {
  return (M * c) / I;
}

/** Peak flexural stress of a section symmetric about the neutral axis: sigma = M (depth/2) / I. */
export function bendingStressSymmetric(M: number, I: number, depth: number): number {
  return bendingStress(M, I, depth / 2);
}

/**
 * Ratio of the peak bending stress in section 1 to that in section 2 under the same moment:
 * (c1/I1) / (c2/I2). Dimensionless; any consistent length unit.
 */
export function bendingStressRatioSameMoment(I1: number, c1: number, I2: number, c2: number): number {
  return c1 / I1 / (c2 / I2);
}

/** Peak flexural stress of a wire or strip wound on a radius: sigma = E c / rho, rho being the radius of curvature of the neutral axis. */
export function bendingStressFromCurvature(E: number, c: number, radiusOfCurvature: number): number {
  return (E * c) / radiusOfCurvature;
}

/**
 * Peak stress in a round wire of radius c wound on a drum of radius R (drum surface): the wire axis lies at
 * R + c, so sigma = E c / (R + c).
 */
export function wireOnDrumStress(E: number, wireRadius: number, drumRadius: number): number {
  return bendingStressFromCurvature(E, wireRadius, drumRadius + wireRadius);
}

/** Transverse shear stress tau = V Q / (I t): V in N, Q in mm^3, I in mm^4, t (width at the cut) in mm. */
export function transverseShearStress(V: number, Q: number, I: number, t: number): number {
  return (V * Q) / (I * t);
}

/** Simply supported beam, uniform load w (force per length): maximum moment w L^2 / 8 at midspan. */
export function simplySupportedUniformMaxMoment(w: number, L: number): number {
  return (w * L * L) / 8;
}

/** Simply supported beam, uniform load w: maximum shear, w L / 2, at the supports. */
export function simplySupportedUniformMaxShear(w: number, L: number): number {
  return (w * L) / 2;
}

/** Cantilever, tip load P: tip deflection P L^3 / (3 E I). */
export function cantileverTipDeflection(P: number, L: number, E: number, I: number): number {
  return (P * L ** 3) / (3 * E * I);
}

/** Cantilever, uniform load w (force per length): tip deflection w L^4 / (8 E I). */
export function cantileverUniformTipDeflection(w: number, L: number, E: number, I: number): number {
  return (w * L ** 4) / (8 * E * I);
}

/** Simply supported beam, central point load P: midspan deflection P L^3 / (48 E I). */
export function simplySupportedCentreLoadDeflection(P: number, L: number, E: number, I: number): number {
  return (P * L ** 3) / (48 * E * I);
}

/** Simply supported beam, uniform load w: midspan deflection 5 w L^4 / (384 E I). */
export function simplySupportedUniformDeflection(w: number, L: number, E: number, I: number): number {
  return (5 * w * L ** 4) / (384 * E * I);
}

/** Fixed-fixed beam, central point load P: midspan deflection P L^3 / (192 E I). */
export function fixedFixedCentreLoadDeflection(P: number, L: number, E: number, I: number): number {
  return (P * L ** 3) / (192 * E * I);
}

/** Tip stiffness of a cantilever, k = 3 E I / L^3 (force per length). */
export function cantileverTipStiffness(E: number, I: number, L: number): number {
  return (3 * E * I) / L ** 3;
}

/** Tip stiffness of a rectangular cantilever of width w and thickness t: k = E w t^3 / (4 L^3). */
export function rectangularCantileverTipStiffness(E: number, w: number, t: number, L: number): number {
  return cantileverTipStiffness(E, (w * t ** 3) / 12, L);
}

/**
 * Cantilever with a transverse tip load P, rectangular section of width b and thickness h: surface
 * strain at distance x from the root, eps = 6 P (L - x) / (E b h^2).
 */
export function cantileverSurfaceStrain(P: number, x: number, L: number, E: number, b: number, h: number): number {
  return (6 * P * (L - x)) / (E * b * h * h);
}

/**
 * Tip load and gauge positions of a rectangular cantilever from two surface strain readings
 * `eps1` (nearer the root) and `eps2` taken `spacing` apart along the length. The strain is linear in
 * x, so P = (eps1 - eps2) E b h^2 / (6 spacing) and the distance of gauge i from the tip is
 * eps_i E b h^2 / (6 P); positions are measured from the root. Needs eps1 > eps2.
 */
export function cantileverLoadFromTwoGauges(i: { E: number; b: number; h: number; L: number; spacing: number; eps1: number; eps2: number }): {
  P: number;
  x1: number;
  x2: number;
} {
  const k = i.E * i.b * i.h * i.h;
  const P = ((i.eps1 - i.eps2) * k) / (6 * i.spacing);
  return { P, x1: i.L - (i.eps1 * k) / (6 * P), x2: i.L - (i.eps2 * k) / (6 * P) };
}

export interface MicrocantileverResult {
  /** Tip stiffness, N/mm */
  stiffness: number;
  /** Actual beam mass, kg */
  mass: number;
  /** First natural frequency, rad/s */
  omega: number;
  /** Shift in omega from the added mass (negative), rad/s, first-order estimate */
  deltaOmega: number;
}

/**
 * Resonant cantilever sensor. k = 3 E I / L^3 (I = b h^3/12), effective vibrating mass = factor * m
 * (0.2427 for a uniform beam), omega = sqrt(k / m_eff). Added mass spread uniformly along the beam
 * is weighted by the same factor, so for a small addition the first-order shift is
 * d(omega) = -(omega / 2) (added mass / beam mass). Lengths mm, E MPa, density kg/m^3, added mass kg.
 */
export function microcantileverResonance(i: {
  E: number; density: number; L: number; b: number; h: number; effectiveMassFactor: number; addedMass: number;
}): MicrocantileverResult {
  const stiffness = rectangularCantileverTipStiffness(i.E, i.b, i.h, i.L);
  const mass = i.density * i.L * i.b * i.h * 1e-9;
  const omega = Math.sqrt((stiffness * 1000) / (i.effectiveMassFactor * mass));
  return { stiffness, mass, omega, deltaOmega: (-omega / 2) * (i.addedMass / mass) };
}
