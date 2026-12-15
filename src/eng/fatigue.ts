// Fatigue crack growth (Paris law). Units: crack length in mm, stress range in
// MPa, stress intensity range in MPa*sqrt(m), growth rate in mm/cycle unless the
// doc comment says otherwise. The Paris coefficient C then has units
// mm/cycle per (MPa*sqrt(m))^m. For a fit, give growth rates and C in any one
// length unit per cycle.

export interface ParisLaw {
  /** Coefficient: da/dN = C (dK)^m */
  C: number;
  /** Exponent */
  m: number;
}

/** Paris-law coefficient for the form da/dN = da0 (dK / dK0)^m: C = da0 / dK0^m. */
export function parisCoefficientFromReference(da0: number, dK0: number, m: number): number {
  return da0 / dK0 ** m;
}

/** Paris constants through two (dK, da/dN) points: m = ln(r2/r1) / ln(dK2/dK1), C = r1 / dK1^m. */
export function parisConstantsFromTwoPoints(dK1: number, rate1: number, dK2: number, rate2: number): ParisLaw {
  const m = Math.log(rate2 / rate1) / Math.log(dK2 / dK1);
  return { m, C: rate1 / dK1 ** m };
}

/**
 * Least-squares Paris law through several (dK, da/dN) points, fitted as the straight line
 * ln(rate) = ln C + m ln(dK) (equal weight on each point in log-log space).
 */
export function fitParisLaw(dK: number[], rate: number[]): ParisLaw {
  const n = dK.length;
  if (n < 2 || rate.length !== n) throw new Error("fitParisLaw: need at least two matching points");
  const x = dK.map(Math.log);
  const y = rate.map(Math.log);
  const mx = x.reduce((a, v) => a + v, 0) / n;
  const my = y.reduce((a, v) => a + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
  }
  const m = sxy / sxx;
  return { m, C: Math.exp(my - m * mx) };
}

interface GrowthInput {
  /** Stress range, MPa */
  deltaSigma: number;
  /** Geometry factor */
  Q: number;
  C: number;
  m: number;
}

/** Rate constant k in da/dN = k a^(m/2) with a in mm: k = C (Q dSigma)^m (pi/1000)^(m/2). */
function rateConstant(g: GrowthInput): number {
  return g.C * (g.Q * g.deltaSigma) ** g.m * (Math.PI / 1000) ** (g.m / 2);
}

/**
 * Cycles to grow a crack from a0 to af (mm) at constant stress range: the closed-form integral of
 * da / (C (Q dSigma sqrt(pi a))^m), N = (a0^(1-m/2) - af^(1-m/2)) / ((m/2 - 1) k), or ln(af/a0)/k for m = 2.
 */
export function cyclesToGrowCrack(a0: number, af: number, g: GrowthInput): number {
  if (!(a0 > 0 && af > a0)) throw new Error(`cyclesToGrowCrack: need 0 < a0 < af (mm); got a0 = ${a0}, af = ${af}`);
  const k = rateConstant(g);
  const q = g.m / 2;
  if (Math.abs(q - 1) < 1e-12) return Math.log(af / a0) / k;
  return (af ** (1 - q) - a0 ** (1 - q)) / ((1 - q) * k);
}

/** Crack length (mm) after N cycles from a0: inverse of cyclesToGrowCrack. */
export function crackLengthAfterCycles(a0: number, N: number, g: GrowthInput): number {
  const k = rateConstant(g);
  const q = g.m / 2;
  if (Math.abs(q - 1) < 1e-12) return a0 * Math.exp(k * N);
  const v = a0 ** (1 - q) + (1 - q) * k * N;
  return v > 0 ? v ** (1 / (1 - q)) : Infinity;
}

/**
 * Cycles to fracture under a stress cycling from zero to sigmaMax (range = sigmaMax): grow from a0 to the
 * critical length a_c = (1/pi)(Kc / (Q sigmaMax))^2 (mm). Returns 0 when a0 is already critical.
 */
export function fatigueLifeToFracture(i: { a0: number; sigmaMax: number; Q: number; C: number; m: number; Kc: number }): number {
  const ac = (1000 * (i.Kc / (i.Q * i.sigmaMax)) ** 2) / Math.PI;
  if (ac <= i.a0) return 0;
  return cyclesToGrowCrack(i.a0, ac, { deltaSigma: i.sigmaMax, Q: i.Q, C: i.C, m: i.m });
}

/**
 * Largest peak stress (zero-to-peak cycling) whose predicted life to fracture is at least `life` cycles, found by
 * bisection (life falls as stress rises). MPa. NaN if even a vanishing stress cannot reach the life.
 */
export function maxStressForLife(i: { a0: number; Q: number; C: number; m: number; Kc: number; life: number }): number {
  const life = (s: number) => fatigueLifeToFracture({ a0: i.a0, sigmaMax: s, Q: i.Q, C: i.C, m: i.m, Kc: i.Kc });
  let lo = 1e-6;
  let hi = (i.Kc / i.Q) / Math.sqrt((Math.PI * i.a0) / 1000); // the stress at which a0 is critical, life 0 there
  if (life(lo) < i.life) return NaN;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    if (life(mid) >= i.life) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Stress range that gives a different life when life scales as range^(-m): range2 = range1 (N1 / N2)^(1/m). */
export function stressRangeFromLifeScaling(range1: number, N1: number, N2: number, m: number): number {
  return range1 * (N1 / N2) ** (1 / m);
}
