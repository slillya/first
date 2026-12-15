// Chance matches (plan 9.8, package 99 part B section 3.3). A hole of no standard size can land inside a standard
// size's count window by chance; a design then shows the key without its designer having used that size. The figure
// is reported as it is, and only the lower end of its interval is widened for this.
//
// For a size of nominal d with count tolerance tau (window w = 2 tau), within one density cell (source class, unit
// system, file format), from the off-size holes of the cell (holes within no window; N of them):
//   bands       L = [d - tau - 0.5, d - tau),  R = (d + tau, d + tau + 0.5]   (mm)
//   H           off-size holes with diameter in L or R
//   W           2 x 0.5 - (width of the count windows inside L) - (inside R): the part of the bands where an off-size
//               hole can lie at all
//   lambda      (H + 3) / (N W)  per mm per off-size hole; the + 3 makes it close to a one-sided 95% upper bound when H
//               is small (0 holes seen: 3 is the usual upper bound), so the allowance errs on the wide side
//   f_j         1 - exp(-lambda w n_j) for a design with n_j off-size holes: the chance that at least one of them falls
//               inside the window
//   f           the figure's own average of f_j: each origin (or linked group) weight 1/m, split over its designs
//   lower end   max(0, (lo - f) / (1 - f)); estimate and upper end unchanged.
// The derivation of the last line: a design shows the key with probability theta_j + (1 - theta_j) f_j, so the
// collected average is about theta + (1 - theta) f, and theta = (observed - f) / (1 - f); applied to the lower end only.
// Not estimable (lower end 0): N = 0, or W < 0.25 mm (the bands are almost all standard sizes).
import { windowWidths, type ObservationKind } from "../standards/identify";

export const CHANCE_BAND_MM = 0.5;
export const CHANCE_MIN_FREE_MM = 0.25;
export const CHANCE_ADD = 3;

export type OffSizeDensity =
  | { estimable: true; lambda: number; H: number; N: number; W: number; bands: [[number, number], [number, number]] }
  | { estimable: false; reason: string; H: number; N: number; W: number; bands: [[number, number], [number, number]] };

export interface DensityInput {
  /** Nominal diameter of the size key, mm. */
  nominal: number;
  /** The key's count window (CountKey.window = 2 tau), mm. */
  window: number;
  /** Diameters (mm) of every off-size hole of the density cell: N is their number. */
  offSize: readonly number[];
  /** How the cell's diameters were read, for the window widths inside the bands (windowWidths). */
  kind: ObservationKind;
  sigma: number;
  systematic: number | null;
}

/** Density of off-size holes beside a size's window (see the header). */
export function offSizeDensity(x: DensityInput): OffSizeDensity {
  if (!(x.nominal > 0) || !(x.window > 0)) throw new Error("offSizeDensity needs a positive nominal and window");
  const tau = x.window / 2;
  const L: [number, number] = [x.nominal - tau - CHANCE_BAND_MM, x.nominal - tau];
  const R: [number, number] = [x.nominal + tau, x.nominal + tau + CHANCE_BAND_MM];
  const N = x.offSize.length;
  let H = 0;
  for (const v of x.offSize) if ((v >= L[0] && v < L[1]) || (v > R[0] && v <= R[1])) H++;
  const cover = (b: [number, number]) => windowWidths(x.kind, x.sigma, x.systematic, b[0], b[1]).any;
  const W = 2 * CHANCE_BAND_MM - cover(L) - cover(R);
  const bands: [[number, number], [number, number]] = [L, R];
  if (N === 0) return { estimable: false, reason: "no hole of no standard size in this stratum", H, N, W, bands };
  if (W < CHANCE_MIN_FREE_MM) return { estimable: false, reason: `the diameters within ${CHANCE_BAND_MM} mm of this size are almost all standard sizes`, H, N, W, bands };
  return { estimable: true, lambda: (H + CHANCE_ADD) / (N * W), H, N, W, bands };
}

/** Chance that a design with n off-size holes shows the key by chance: 1 - exp(-lambda window n). */
export function designChance(lambda: number, window: number, n: number): number {
  if (!(lambda >= 0) || !(window > 0) || !(n >= 0)) throw new Error("designChance needs lambda >= 0, window > 0, n >= 0");
  return -Math.expm1(-lambda * window * n);
}

/** The widened lower end: max(0, (lo - f) / (1 - f)). */
export function widenedLower(lo: number, f: number): number {
  if (!(f >= 0 && f < 1)) throw new Error(`chance share f must be in [0, 1), got ${f}`);
  return Math.max(0, (lo - f) / (1 - f));
}
