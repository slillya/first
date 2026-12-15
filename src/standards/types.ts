// Shared shapes for the standard-size tables. All lengths are stored in millimetres;
// inch sizes keep their inch names as names. Every table carries its basis and grade.
// V1 = generated from a stated formula and checked against hand values in tests.
// V0 = typed from recall with no source attached. `sources` is empty until a later
// step attaches two published sources and raises the grade.
export type Basis = "formula" | "defined values";
export type Grade = "V0" | "V1";

export interface Table<T> {
  name: string;
  basis: Basis;
  grade: Grade;
  sources: string[];
  rows: T[];
  /** free-text notes on provenance, for example which published chart a column follows */
  notes?: string[];
}

export function table<T>(name: string, basis: Basis, grade: Grade, rows: T[], notes?: string[]): Table<T> {
  return notes ? { name, basis, grade, sources: [], rows, notes } : { name, basis, grade, sources: [], rows };
}

export const IN = 25.4;

/** Parse "1/4", "1-1/8", "3/64", "0.25" or "7" into a number (inches when the caller says so). */
export function parseFraction(s: string): number {
  const t = s.trim();
  const mixed = /^(\d+)-(\d+)\/(\d+)$/.exec(t);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = /^(\d+)\/(\d+)$/.exec(t);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  const n = Number(t);
  if (!Number.isFinite(n)) throw new Error(`cannot parse size "${s}"`);
  return n;
}

/** Three-place inch spelling used in feature keys: 0.25 -> "0.250". */
export function inchSpelling(inches: number): string {
  return inches.toFixed(3);
}

/** Where a row's value comes from. Nothing here is "confirmed": that needs two published sources. */
export type RowStatus = "recall" | "secondhand" | "disputed";
export interface RowProvenance { status: RowStatus; basis: string; confirmed: false }
