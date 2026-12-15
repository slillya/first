// Torsion of shafts: circular sections (elastic and fully plastic) and
// non-circular sections. Units: mm, N.mm, MPa, rad for twist (the doc comment
// of each function gives the exceptions).

/** Shear modulus of an isotropic solid, G = E / (2 (1 + nu)). */
export function shearModulusFromYoungs(E: number, nu: number): number {
  return E / (2 * (1 + nu));
}

/** Polar second moment of area of a solid circular section, J = pi d^4 / 32 (mm^4 for d in mm). */
export function solidShaftPolarMoment(d: number): number {
  return (Math.PI * d ** 4) / 32;
}

/** Polar second moment of area of a hollow circular section, J = pi (do^4 - di^4) / 32. */
export function hollowShaftPolarMoment(dOuter: number, dInner: number): number {
  return (Math.PI * (dOuter ** 4 - dInner ** 4)) / 32;
}

/** Elastic shear stress at radius r in a circular shaft: tau = T r / J (T in N.mm, r in mm, J in mm^4: MPa). */
export function shaftShearStress(T: number, r: number, J: number): number {
  return (T * r) / J;
}

/** Relative rotation of the ends of a uniform circular shaft: phi = T L / (G J), radians. */
export function shaftTwistAngle(T: number, L: number, G: number, J: number): number {
  return (T * L) / (G * J);
}

/** Torque at which the surface of a solid circular shaft first reaches the shear yield stress: T_y = pi R^3 tau_y / 2. */
export function solidShaftYieldTorque(R: number, tauY: number): number {
  return (Math.PI * R ** 3 * tauY) / 2;
}

/**
 * Fully plastic (limit) torque of a solid circular shaft of elastic, perfectly plastic material:
 * the whole section at tau_y, T_p = 2 pi R^3 tau_y / 3. T_p/T_y = 4/3.
 */
export function solidShaftFullyPlasticTorque(R: number, tauY: number): number {
  return (2 * Math.PI * R ** 3 * tauY) / 3;
}

/**
 * Saint-Venant torsion of a solid rectangle with long side a and short side b (series solution,
 * Timoshenko). Returns the torsion constant J (T = G J theta, units length^4) and the maximum
 * shear stress per unit torque tauPerTorque (stress per unit torque, 1/length^3), which acts at the
 * middle of the long side:
 *   J = (a b^3 / 3) [1 - (192 b / (pi^5 a)) sum_odd tanh(n pi a / (2b)) / n^5]
 *   tau_max = (T/J) b [1 - (8/pi^2) sum_odd 1 / (n^2 cosh(n pi a / (2b)))]
 * For a square this gives J = 0.1406 s^4 and tau_max = T / (0.208 s^3).
 */
export function rectangleTorsion(a: number, b: number): { J: number; tauPerTorque: number } {
  if (!(a > 0 && b > 0)) throw new Error(`rectangleTorsion: both sides must be > 0; got a = ${a}, b = ${b}`);
  const [L, S] = a >= b ? [a, b] : [b, a];
  let s1 = 0;
  let s2 = 0;
  for (let n = 1; n < 200; n += 2) {
    s1 += Math.tanh((n * Math.PI * L) / (2 * S)) / n ** 5;
    s2 += 1 / (n * n * Math.cosh((n * Math.PI * L) / (2 * S)));
  }
  const J = ((L * S ** 3) / 3) * (1 - ((192 * S) / (Math.PI ** 5 * L)) * s1);
  return { J, tauPerTorque: (S * (1 - (8 / Math.PI ** 2) * s2)) / J };
}

/** Torsional stiffness of a non-circular shaft written as G k1 s^4 (k1 a tabulated section constant). Torque per unit twist per length. */
export function noncircularTorsionalStiffness(G: number, k1: number, side: number): number {
  return G * k1 * side ** 4;
}

/** Maximum shear stress of a non-circular shaft written as T / (k2 s^3). */
export function noncircularMaxShear(T: number, k2: number, side: number): number {
  return T / (k2 * side ** 3);
}

/**
 * A solid circular shaft of radius R replaced by a square shaft of the same material, either with
 * side `side`, or with diagonal `diagonal` (side = diagonal / sqrt 2). Square properties come from the
 * tabulated constants k1 and k2 (K = G k1 s^4, tau_max = T / (k2 s^3)); the circle has K = G pi R^4 / 2
 * and tau_max = 2 T / (pi R^3). Returns the ratios square/circle of stiffness and, for the same torque,
 * of maximum shear stress. Lengths in any one unit.
 */
export function squareVersusCircleShaft(i: { R: number; k1: number; k2: number; side?: number; diagonal?: number }): {
  stiffnessRatio: number;
  stressRatio: number;
} {
  const side = i.side ?? (i.diagonal != null ? i.diagonal / Math.SQRT2 : NaN);
  if (!(side > 0)) throw new Error("squareVersusCircleShaft: give side or diagonal");
  const Jc = solidShaftPolarMoment(2 * i.R);
  return {
    stiffnessRatio: noncircularTorsionalStiffness(1, i.k1, side) / Jc,
    stressRatio: noncircularMaxShear(1, i.k2, side) / shaftShearStress(1, i.R, Jc),
  };
}

/** Maximum shear stress at the surface of a solid circular shaft: tau = 16 T / (pi d^3). */
export function solidShaftMaxShearStress(T: number, d: number): number {
  return shaftShearStress(T, d / 2, solidShaftPolarMoment(d));
}

/** Ratio of the fully plastic torque to the first-yield torque of a solid circular shaft (4/3, independent of R and tau_y). */
export function solidShaftLimitToYieldTorqueRatio(R: number, tauY: number): number {
  return solidShaftFullyPlasticTorque(R, tauY) / solidShaftYieldTorque(R, tauY);
}
