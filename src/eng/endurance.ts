// Fatigue strength under fully reversed and mean stress: Marin modification
// factors, Goodman, Gerber and Soderberg safety factors, and Miner damage.
// Units: MPa for strengths and stresses, mm for diameters. Marin constants
// follow the usual SI table (Shigley, Mechanical Engineering Design).

/** Unmodified rotating-beam endurance limit: 0.5 Sut for Sut <= 1400 MPa, else 700 MPa. */
export function unmodifiedEnduranceLimit(Sut: number): number {
  return Sut <= 1400 ? 0.5 * Sut : 700;
}

export type SurfaceFinish = "ground" | "machined" | "hot-rolled" | "as-forged";

const SURFACE: Record<SurfaceFinish, [number, number]> = {
  ground: [1.58, -0.085],
  machined: [4.51, -0.265],
  "hot-rolled": [57.7, -0.718],
  "as-forged": [272, -0.995],
};

/** Surface factor ka = a Sut^b with Sut in MPa (a, b by finish). */
export function surfaceFactor(Sut: number, finish: SurfaceFinish): number {
  const [a, b] = SURFACE[finish];
  return a * Sut ** b;
}

/** Size factor kb for a round bar in bending or torsion: 1.24 d^-0.107 (2.79-51 mm), 1.51 d^-0.157 (51-254 mm); throws outside 2.79 to 254 mm. d in mm. */
export function sizeFactor(d: number): number {
  if (!(d >= 2.79 && d <= 254)) throw new Error(`sizeFactor: d = ${d} mm is outside the valid range 2.79 to 254 mm`);
  if (d <= 51) return 1.24 * d ** -0.107;
  return 1.51 * d ** -0.157;
}

/** Load factor kc: 1 bending, 0.85 axial, 0.59 torsion. */
export function loadFactor(kind: "bending" | "axial" | "torsion"): number {
  return kind === "bending" ? 1 : kind === "axial" ? 0.85 : 0.59;
}

const RELIABILITY: [number, number][] = [[50, 1], [90, 0.897], [95, 0.868], [99, 0.814], [99.9, 0.753], [99.99, 0.702], [99.999, 0.659]];

/** Reliability factor ke from the tabulated reliability in percent (50, 90, 95, 99, 99.9, 99.99, 99.999). */
export function reliabilityFactor(percent: number): number {
  const row = RELIABILITY.find((r) => r[0] === percent);
  if (!row) throw new Error(`reliabilityFactor: no tabulated value for ${percent} percent`);
  return row[1];
}

/** Endurance limit of the part, Se = ka kb kc kd ke kf Se'. */
export function marinEnduranceLimit(SePrime: number, k: { ka?: number; kb?: number; kc?: number; kd?: number; ke?: number; kf?: number }): number {
  return SePrime * (k.ka ?? 1) * (k.kb ?? 1) * (k.kc ?? 1) * (k.kd ?? 1) * (k.ke ?? 1) * (k.kf ?? 1);
}

/**
 * Modified Goodman safety factor: 1/n = sa/Se + sm/Sut. For a compressive mean stress (sm < 0) the result
 * is Se/sa: a compressive mean does not reduce the fatigue strength in these criteria. First-cycle yield in
 * compression must be checked separately.
 */
export function goodmanSafetyFactor(sa: number, sm: number, Se: number, Sut: number): number {
  return 1 / (sa / Se + Math.max(sm, 0) / Sut);
}

/** Soderberg safety factor: 1/n = sa/Se + sm/Sy; Se/sa for sm < 0 (check first-cycle compressive yield separately). */
export function soderbergSafetyFactor(sa: number, sm: number, Se: number, Sy: number): number {
  return 1 / (sa / Se + Math.max(sm, 0) / Sy);
}

/**
 * Gerber safety factor from n sa/Se + (n sm/Sut)^2 = 1:
 * n = (1/2)(Sut/sm)^2 (sa/Se) [ -1 + sqrt(1 + (2 sm Se / (Sut sa))^2) ]; n = Se/sa when sm <= 0
 * (a compressive mean stress does not reduce the fatigue strength here; check first-cycle compressive yield separately).
 */
export function gerberSafetyFactor(sa: number, sm: number, Se: number, Sut: number): number {
  if (sm <= 0) return Se / sa;
  // -1 + sqrt(1 + x^2) written as x^2 / (1 + sqrt(1 + x^2)) so that a tiny mean stress does not lose precision
  const x2 = ((2 * sm * Se) / (Sut * sa)) ** 2;
  return (0.5 * (Sut / sm) ** 2 * (sa / Se) * x2) / (1 + Math.sqrt(1 + x2));
}

/** Miner's rule damage D = sum n_i / N_i; failure is predicted at D = 1. */
export function minerDamage(cycles: number[], lives: number[]): number {
  if (cycles.length !== lives.length) throw new Error("minerDamage: cycles and lives need the same length");
  return cycles.reduce((a, n, i) => a + n / lives[i], 0);
}
