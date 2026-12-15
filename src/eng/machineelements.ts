// Further machine-element relations with no keyed benchmark problem yet: rolling-bearing life, power screws,
// shaft critical speed, key stresses and helical springs. Units: mm, N, MPa, N.mm, degrees, rev, rpm unless stated.
// Tested against hand values only (see tests/eng-machines.test.ts).

const meRad = (deg: number) => (deg * Math.PI) / 180;

/**
 * Basic rating life L10 in millions of revolutions: L10 = (C / P)^p, p = 3 for ball bearings and 10/3 for roller bearings.
 * C basic dynamic load rating and P equivalent dynamic load, same unit. 90 percent reliability, no life-modification factors.
 */
export function bearingL10Life(dynamicRating: number, equivalentLoad: number, kind: "ball" | "roller" = "ball"): number {
  return Math.pow(dynamicRating / equivalentLoad, kind === "ball" ? 3 : 10 / 3);
}

/** Rating life in hours from L10 (million revolutions) and speed in rpm: Lh = L10 * 1e6 / (60 n). */
export function bearingL10Hours(l10MillionRev: number, rpm: number): number {
  return (l10MillionRev * 1e6) / (60 * rpm);
}

/**
 * Belt friction (capstan) with the slack tension known: T_tight = T_slack * exp(mu * wrap), wrap in degrees.
 * Same force unit in and out. Centrifugal tension neglected.
 */
export function beltTightTension(slackTension: number, mu: number, wrapDeg: number): number {
  return slackTension * Math.exp(mu * meRad(wrapDeg));
}

/**
 * Torque to raise a load W with a square-thread power screw (collar friction excluded):
 * T = W * (dm / 2) * (l + pi mu dm) / (pi dm - mu l), where l is the lead and dm the mean diameter.
 * N, mm in; N.mm out. Self-locking when mu >= l / (pi dm). Throws when the denominator is not positive.
 */
export function powerScrewRaiseTorque(load: number, meanDiameter: number, lead: number, mu: number): number {
  const den = Math.PI * meanDiameter - mu * lead;
  if (!(den > 0)) throw new Error("screw geometry and friction give no finite raising torque");
  return (load * meanDiameter * (lead + Math.PI * mu * meanDiameter)) / (2 * den);
}

/** Torque to lower the load: T = W (dm / 2) * (pi mu dm - l) / (pi dm + mu l). Negative when the screw overhauls (not self-locking). N.mm. */
export function powerScrewLowerTorque(load: number, meanDiameter: number, lead: number, mu: number): number {
  return (load * meanDiameter * (Math.PI * mu * meanDiameter - lead)) / (2 * (Math.PI * meanDiameter + mu * lead));
}

/** Efficiency of raising with a square-thread screw: e = W l / (2 pi T) = T0 / T, T0 the torque with mu = 0 (W l / 2 pi). Dimensionless. */
export function powerScrewEfficiency(load: number, meanDiameter: number, lead: number, mu: number): number {
  return (load * lead) / (2 * Math.PI * powerScrewRaiseTorque(load, meanDiameter, lead, mu));
}

/**
 * First critical (whirling) speed of a shaft carrying masses, Rayleigh-Ritz estimate from static deflections:
 * wc = sqrt(g * sum(m_i y_i) / sum(m_i y_i^2)). Masses in kg, deflections in mm, g in mm/s2 (9806.65); result rad/s.
 */
export function shaftCriticalSpeedRayleigh(masses: number[], deflections: number[], gravity = 9806.65): number {
  if (masses.length !== deflections.length || masses.length === 0) throw new Error("need one deflection per mass");
  let num = 0;
  let den = 0;
  masses.forEach((m, i) => {
    num += m * deflections[i];
    den += m * deflections[i] * deflections[i];
  });
  return Math.sqrt((gravity * num) / den);
}

/** Critical speed of one mass on a massless shaft of lateral stiffness k: wc = sqrt(k / m), rad/s for k in N/m and m in kg. */
export function shaftCriticalSpeedSingleMass(stiffness: number, mass: number): number {
  return Math.sqrt(stiffness / mass);
}

/**
 * Tangential force on a key at the shaft surface: F = 2 T / d. Key shear stress tau = F / (b L) and bearing (crushing) stress
 * sigma = F / (h/2 L) with width b, height h, length L (half the key height bears on each member). N.mm, mm in; MPa out.
 */
export function keyShearStress(torque: number, shaftDiameter: number, keyWidth: number, keyLength: number): number {
  return (2 * torque) / shaftDiameter / (keyWidth * keyLength);
}

/** Key bearing stress, see keyShearStress: sigma = 2 F / (h L) with F = 2 T / d. MPa. */
export function keyBearingStress(torque: number, shaftDiameter: number, keyHeight: number, keyLength: number): number {
  return (4 * torque) / shaftDiameter / (keyHeight * keyLength);
}

/** Wahl curvature factor of a round-wire helical spring: Kw = (4C - 1) / (4C - 4) + 0.615 / C, C = D / d the spring index. */
export function wahlFactor(springIndex: number): number {
  if (!(springIndex > 1)) throw new Error("springIndex must be greater than 1");
  return (4 * springIndex - 1) / (4 * springIndex - 4) + 0.615 / springIndex;
}

/** Rate of a round-wire helical compression spring: k = G d^4 / (8 D^3 Na), G in MPa, wire d and mean coil D in mm, Na active coils; N/mm. */
export function helicalSpringRate(shearModulus: number, wireDiameter: number, meanCoilDiameter: number, activeCoils: number): number {
  return (shearModulus * Math.pow(wireDiameter, 4)) / (8 * Math.pow(meanCoilDiameter, 3) * activeCoils);
}

/** Maximum shear stress in a helical spring wire under axial load F including the Wahl factor: tau = Kw * 8 F D / (pi d^3). N, mm in; MPa out. */
export function helicalSpringWahlStress(force: number, wireDiameter: number, meanCoilDiameter: number): number {
  return (wahlFactor(meanCoilDiameter / wireDiameter) * 8 * force * meanCoilDiameter) / (Math.PI * Math.pow(wireDiameter, 3));
}
