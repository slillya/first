// ISO 286 limits and fits for nominal sizes up to 500 mm, hole-basis system.
// Tolerances and deviations in micrometres, sizes in mm.
import data from "./data/iso286.json";

interface ShaftRow {
  limit: "es" | "ei" | "symmetric";
  values?: [number, number][];
  grades?: number[];
  otherwise?: number;
}

interface Iso286 {
  ranges: number[];
  IT: Record<string, number[]>;
  shaft: Record<string, ShaftRow>;
  preferredFits: { hole: string; shaft: string; name: string; use: string }[];
  processGrades: Record<string, unknown>;
}

const D = data as unknown as Iso286;

export const PREFERRED_FITS = D.preferredFits;

function checkSize(size: number) {
  if (!(size > 0) || size > 500) throw new Error(`ISO 286 tables cover sizes above 0 up to 500 mm (got ${size})`);
}

/** Index of the range "over the previous bound, up to and including this bound". */
function rangeIndex(bounds: number[], size: number): number {
  const i = bounds.findIndex((b) => size <= b);
  if (i < 0) throw new Error(`size ${size} mm is outside the table`);
  return i;
}

/** Standard tolerance IT for a grade (4 to 16) at a nominal size, um. */
export function IT(grade: number, size: number): number {
  checkSize(size);
  const row = D.IT[String(grade)];
  if (!row) throw new Error(`IT${grade} is not tabulated (IT4 to IT16)`);
  return row[rangeIndex(D.ranges, size)];
}

function tableValue(values: [number, number][], size: number): number {
  return values[rangeIndex(values.map((v) => v[0]), size)][1];
}

export interface Deviations {
  /** Upper deviation, um */
  upper: number;
  /** Lower deviation, um */
  lower: number;
}

/** Shaft deviations (es, ei) for a letter c d e f g h js k m n p r s u and an IT grade. */
export function shaftDeviations(letter: string, grade: number, size: number): Deviations {
  const row = D.shaft[letter];
  if (!row) throw new Error(`shaft letter "${letter}" is not supported (${Object.keys(D.shaft).join(" ")})`);
  const it = IT(grade, size);
  if (row.limit === "symmetric") return { upper: it / 2, lower: -it / 2 };
  let fundamental: number;
  if (row.grades && !row.grades.includes(grade)) fundamental = row.otherwise ?? 0;
  else fundamental = tableValue(row.values!, size);
  return row.limit === "es" ? { upper: fundamental, lower: fundamental - it } : { upper: fundamental + it, lower: fundamental };
}

/** Hole deviations (ES, EI). Holes A to H take EI = -es of the same-letter shaft; JS is symmetric. */
export function holeDeviations(letter: string, grade: number, size: number): Deviations {
  const it = IT(grade, size);
  const l = letter.toUpperCase();
  if (l === "JS") return { upper: it / 2, lower: -it / 2 };
  if (!/^[A-H]$/.test(l)) throw new Error(`hole letter "${letter}" is not supported (A to H and JS, hole-basis)`);
  const shaft = D.shaft[l.toLowerCase()];
  if (!shaft || shaft.limit !== "es") throw new Error(`hole letter "${letter}" is not in the table`);
  const EI = 0 - tableValue(shaft.values!, size) || 0; // avoid -0 for H
  return { upper: EI + it, lower: EI };
}

/** Parse a tolerance class like "H7", "g6", "js6". */
export function parseClass(s: string): { letter: string; grade: number } {
  const m = s.trim().match(/^([A-Za-z]{1,2})(\d{1,2})$/);
  if (!m) throw new Error(`cannot read tolerance class "${s}"`);
  return { letter: m[1], grade: Number(m[2]) };
}

export type FitKind = "clearance" | "transition" | "interference";

export interface FitResult {
  size: number;
  hole: Deviations & { cls: string };
  shaft: Deviations & { cls: string };
  /** Smallest clearance, um; negative is interference */
  minClearance: number;
  /** Largest clearance, um; negative is interference */
  maxClearance: number;
  kind: FitKind;
  /** Largest interference, um (0 for a clearance fit) */
  maxInterference: number;
  /** Smallest interference, um (only meaningful for interference fits) */
  minInterference: number;
}

/** Fit between a hole class and a shaft class at a nominal size, e.g. fit(25, "H7", "g6"). */
export function fit(size: number, holeCls: string, shaftCls: string): FitResult {
  const h = parseClass(holeCls);
  const s = parseClass(shaftCls);
  const hole = holeDeviations(h.letter, h.grade, size);
  const shaft = shaftDeviations(s.letter.toLowerCase(), s.grade, size);
  const minClearance = hole.lower - shaft.upper;
  const maxClearance = hole.upper - shaft.lower;
  const kind: FitKind = minClearance >= 0 ? "clearance" : maxClearance <= 0 ? "interference" : "transition";
  return {
    size,
    hole: { ...hole, cls: holeCls },
    shaft: { ...shaft, cls: shaftCls },
    minClearance,
    maxClearance,
    kind,
    maxInterference: Math.max(0, -minClearance),
    minInterference: Math.max(0, -maxClearance),
  };
}

/** Parse "25 H7/g6" (size optional if given separately). */
export function fitFromString(spec: string, size?: number): FitResult {
  const m = spec.trim().match(/^(?:(\d+(?:\.\d+)?)\s*)?([A-Za-z]{1,2}\d{1,2})\s*\/\s*([A-Za-z]{1,2}\d{1,2})$/);
  if (!m) throw new Error(`cannot read fit "${spec}" (expected e.g. "25 H7/g6")`);
  const d = m[1] ? Number(m[1]) : size;
  if (d == null) throw new Error("fit needs a nominal size");
  return fit(d, m[2], m[3]);
}

/**
 * The preferred hole-basis fit whose clearance band (centre) is closest to a
 * wanted diametral clearance in um (negative for interference).
 */
export function nearestPreferredFit(size: number, wantedClearanceUm: number): FitResult & { name: string; use: string } {
  let best: (FitResult & { name: string; use: string }) | null = null;
  let bestD = Infinity;
  for (const p of PREFERRED_FITS) {
    const f = fit(size, p.hole, p.shaft);
    const mid = (f.minClearance + f.maxClearance) / 2;
    const d = Math.abs(mid - wantedClearanceUm);
    if (d < bestD) {
      bestD = d;
      best = { ...f, name: p.name, use: p.use };
    }
  }
  return best!;
}

/** IT grades normally achievable by a process: [best, routine]. */
export function processITGrades(process: string): [number, number] | null {
  const g = D.processGrades[process];
  return Array.isArray(g) ? (g as [number, number]) : null;
}

/**
 * Coarsest IT grade (4 to 16) whose tolerance at `size` is at most `toleranceUm`: the grade a process must hold to keep within a
 * tolerance band that wide. Throws, with the reason, when even IT4 is wider than the band. A band equal to a table value belongs to
 * that grade (the same 1e-9 relative margin as gradeForTolerance).
 */
export function gradeRequiredForTolerance(size: number, toleranceUm: number): number {
  for (let g = 16; g >= 4; g--) if (IT(g, size) <= toleranceUm * (1 + 1e-9)) return g;
  throw new Error(`a band of ${toleranceUm} um is narrower than IT4 (${IT(4, size)} um) at ${size} mm: no tabulated grade holds it`);
}

/**
 * Finest IT grade (number) whose tolerance at `size` is at least `toleranceUm`: the grade the band falls in when rounded up, which is
 * wider than the band unless the band equals a table value (use gradeRequiredForTolerance for the grade a process must hold). Null if even IT16 is tighter.
 * A wanted tolerance equal to a table value (21 um for IT7 at 25 mm) belongs to that grade even when a unit conversion
 * has moved it by rounding (20.999999999999996): the comparison allows a relative margin of 1e-9.
 */
export function gradeForTolerance(size: number, toleranceUm: number): number | null {
  for (let g = 4; g <= 16; g++) if (IT(g, size) >= toleranceUm * (1 - 1e-9)) return g;
  return null;
}
