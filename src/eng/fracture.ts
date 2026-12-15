// Linear elastic fracture mechanics for a through or edge crack in a large plate.
// Units for this module: crack length a in mm, stress in MPa, stress intensity
// K and toughness Kc in MPa*sqrt(m) (the usual handbook unit), plastic zone and
// specimen sizes in mm. Geometry factor Q (often written Y) is dimensionless:
// K = Q sigma sqrt(pi a), 1.12 for a single edge crack in a wide plate.

/** Stress intensity factor K = Q sigma sqrt(pi a), K in MPa*sqrt(m) for sigma in MPa and a in mm. */
export function stressIntensityFactor(sigma: number, aMm: number, Q: number): number {
  if (!(aMm >= 0)) throw new Error(`stressIntensityFactor: crack length a must be >= 0 mm; got ${aMm}`);
  return Q * sigma * Math.sqrt((Math.PI * aMm) / 1000);
}

/** Remote stress at which a crack of length a becomes critical: sigma_f = Kc / (Q sqrt(pi a)). MPa. */
export function fractureStress(Kc: number, aMm: number, Q: number): number {
  return Kc / (Q * Math.sqrt((Math.PI * aMm) / 1000));
}

/** Critical crack length at a given stress: a_c = (1/pi) (Kc / (Q sigma))^2. Returns mm. */
export function criticalCrackLength(Kc: number, sigma: number, Q: number): number {
  if (!(sigma > 0)) throw new Error(`criticalCrackLength: stress sigma must be > 0 MPa; got ${sigma}`);
  return (1000 * (Kc / (Q * sigma)) ** 2) / Math.PI;
}

/**
 * Irwin plastic-zone size estimate r = (1/(2 pi)) (K / sigma_y)^2 (plane-stress form used as a size
 * estimate in course notes; plane strain is a third of this). Returns mm.
 */
export function plasticZoneSize(K: number, sigmaY: number): number {
  return (1000 * (K / sigmaY) ** 2) / (2 * Math.PI);
}

/**
 * Smallest specimen dimension (crack length, ligament, thickness) under the rule that each must be at
 * least `factor` times the plastic zone size r = (1/2pi)(K/sigma_y)^2. Returns mm.
 */
export function minSpecimenDimension(K: number, sigmaY: number, factor: number): number {
  return factor * plasticZoneSize(K, sigmaY);
}

/** Critical crack length when the stress is a stated fraction of the yield strength: a_c = (1/pi)(Kc / (Q f sigma_y))^2, mm. */
export function criticalCrackLengthAtFractionOfYield(Kc: number, sigmaY: number, fraction: number, Q: number): number {
  return criticalCrackLength(Kc, fraction * sigmaY, Q);
}
