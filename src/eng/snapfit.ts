// Cantilever snap-fit with a rectangular section, after Bayer, "Snap-Fit
// Joints for Plastics: A Design Guide". Units: mm, N, MPa, degrees.

export type Section = "constant" | "taper-thickness" | "taper-width";

/**
 * Geometry factor C in eps = t*y / (C*Q*L^2):
 * constant section 2/3, thickness tapered to half at the tip 4(4 ln 2 - 2.5) = 1.090355,
 * width tapered to a quarter at the tip (8/27)(1.5 + ln 4) = 0.855198 (the unit-load integral of the tapered beam).
 * The Bayer guide rounds these to 1.09 and 0.86.
 */
export const SECTION_C: Record<Section, number> = { constant: 2 / 3, "taper-thickness": 4 * (4 * Math.LN2 - 2.5), "taper-width": (8 / 27) * (1.5 + Math.log(4)) };

/** Root-compliance magnification, elastic-foundation estimate after O'Donnell (1960). Approximate. */
export function rootCompliance(t: number, L: number): number {
  return 1 + 1.33 * (t / L);
}

/**
 * Root stress concentration, Peterson stepped flat bar in bending with D/d = 3.
 * Advisory only and approximate for a tab on a wall. Clamped to >= 1. Returns Infinity when the radius or the thickness is zero or less.
 */
export function rootKt(r: number, t: number): number {
  if (!(r > 0) || !(t > 0)) return Infinity;
  return Math.max(1, 0.9072 * Math.pow(r / t, -1 / 3));
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Root strain for tip deflection y. */
export function strainAtRoot(t: number, y: number, L: number, section: Section = "constant", Q = 1): number {
  return (t * y) / (SECTION_C[section] * Q * L * L);
}

/** Thickness that gives strain eps at deflection y (root thickness for tapered sections). */
export function thicknessForStrain(eps: number, y: number, L: number, section: Section = "constant", Q = 1): number {
  return (eps * SECTION_C[section] * Q * L * L) / y;
}

/** Shortest arm that keeps strain at or below eps (rigid root, Q = 1, which is conservative). */
export function minLengthForStrain(eps: number, t: number, y: number, section: Section = "constant"): number {
  return Math.sqrt((t * y) / (SECTION_C[section] * eps));
}

/** Deflection force at the tip: P = (b*t^2/6) * E*eps / L. */
export function deflectionForce(b: number, t: number, E: number, eps: number, L: number): number {
  return ((b * t * t) / 6) * ((E * eps) / L);
}

/**
 * Axial force to push a hook over a ramp of angle `angleDeg` with friction mu:
 * W = P * (mu + tan a) / (1 - mu*tan a). Infinite when mu*tan a >= 1 (self-locking)
 * or the angle is 90 degrees.
 */
export function axialForce(P: number, mu: number, angleDeg: number): number {
  if (angleDeg >= 90) return Infinity;
  const ta = Math.tan(rad(angleDeg));
  if (mu * ta >= 1) return Infinity;
  return (P * (mu + ta)) / (1 - mu * ta);
}

export function isSelfLocking(mu: number, returnAngleDeg: number): boolean {
  return returnAngleDeg >= 90 || mu * Math.tan(rad(returnAngleDeg)) >= 1;
}

export type Verdict = "ok" | "marginal" | "over-strained";

export function strainVerdict(ratio: number): Verdict {
  if (ratio > 1) return "over-strained";
  if (ratio >= 0.8) return "marginal";
  return "ok";
}

/** Return angles below this are treated as releasable (repeated use). */
export const RELEASABLE_BELOW_DEG = 80;

export interface SnapInput {
  /** Arm length from root to the hook contact line, mm */
  L: number;
  /** Width at the root, mm */
  b: number;
  /** Thickness at the root, mm */
  t: number;
  /** Tip deflection during assembly (hook height), mm */
  y: number;
  /** Modulus (secant modulus at the design strain where known), MPa */
  E: number;
  mu: number;
  section?: Section;
  leadAngleDeg?: number | null;
  returnAngleDeg?: number | null;
  /** Permissible strain for single and repeated use */
  permissible?: { single: number; repeated: number };
  /** Apply the approximate root-compliance factor Q = 1 + 1.33 t/L (default false: rigid root, conservative for strain) */
  rootCompliance?: boolean;
  /** Fillet radius at the root, mm; null or 0 for sharp */
  rootRadius?: number | null;
}

export interface SnapResult {
  section: Section;
  C: number;
  Q: number;
  strain: number;
  /** Deflection force at the tip, N */
  P: number;
  /** Mating (push-on) force, N; null when no lead angle */
  W: number | null;
  /** Retention (pull-off) force, N; Infinity when self-locking; null when no return angle */
  retention: number | null;
  selfLocking: boolean;
  /** "single" for a permanent hook, "repeated" when releasable or unknown */
  use: "single" | "repeated";
  permissibleStrain: number | null;
  strainRatio: number | null;
  verdict: Verdict | null;
  /** Shortest length that meets the permissible strain at this thickness and deflection (Q = 1) */
  minLength: number | null;
  /** Thickest root that meets the permissible strain at this length and deflection (Q = 1) */
  maxThickness: number | null;
  /** Root stress concentration (advisory) */
  Kt: number | null;
  /** L/t below 5: beam theory under-predicts deflection, results approximate */
  shortBeam: boolean;
}

export function analyzeSnap(inp: SnapInput): SnapResult {
  const section = inp.section ?? "constant";
  const C = SECTION_C[section];
  const Q = inp.rootCompliance ? rootCompliance(inp.t, inp.L) : 1;
  const strain = strainAtRoot(inp.t, inp.y, inp.L, section, Q);
  const P = deflectionForce(inp.b, inp.t, inp.E, strain, inp.L);
  const lead = inp.leadAngleDeg ?? null;
  const ret = inp.returnAngleDeg ?? null;
  const W = lead == null ? null : axialForce(P, inp.mu, lead);
  const retention = ret == null ? null : axialForce(P, inp.mu, ret);
  const selfLocking = ret != null && isSelfLocking(inp.mu, ret);
  const releasable = ret == null || ret < RELEASABLE_BELOW_DEG;
  const use = releasable ? "repeated" : "single";
  const permissible = inp.permissible ? inp.permissible[use] : null;
  const ratio = permissible ? strain / permissible : null;
  return {
    section,
    C,
    Q,
    strain,
    P,
    W,
    retention,
    selfLocking,
    use,
    permissibleStrain: permissible,
    strainRatio: ratio,
    verdict: ratio == null ? null : strainVerdict(ratio),
    minLength: permissible ? minLengthForStrain(permissible, inp.t, inp.y, section) : null,
    maxThickness: permissible ? thicknessForStrain(permissible, inp.y, inp.L, section) : null,
    Kt: inp.rootRadius != null && inp.rootRadius > 0 ? rootKt(inp.rootRadius, inp.t) : null,
    shortBeam: inp.L / inp.t < 5,
  };
}
