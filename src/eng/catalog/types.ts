// Shared types and small helpers for the calculation catalog (see ../catalog.ts).

export interface CalcArg {
  /** Unit string of benchmark/units.ts the argument is taken in; "1" only for a true pure number. */
  unit: string;
  description: string;
  kind?: "number" | "string" | "boolean" | "number[]" | "object";
  optional?: boolean;
  /** Allowed values for a string argument. */
  values?: string[];
}

export interface CalcResult {
  /** Unit string of benchmark/units.ts; "-" marks text, a flag or a count of nothing (no unit). */
  unit: string;
  description: string;
}

export interface CalcExample {
  args: Record<string, unknown>;
  /** Result name -> expected number (a result that is a list is not compared). */
  expect: Record<string, number>;
  /** Relative tolerance on each expected value (absolute when the expected value is 0). */
  tolerance: number;
  /** Where the expected values come from: an existing hand-derived test value or a published key. */
  origin: string;
}

export interface CalcDef {
  /** "<module>.<function>", for example "snapfit.strainAtRoot". */
  id: string;
  title: string;
  /** The formula and its assumptions, one or two sentences. */
  summary: string;
  /** Short lower-case label, for example "fits", "snap-fit", "stress". */
  domain: string;
  args: Record<string, CalcArg>;
  /** A bare numeric result is named "value". */
  results: Record<string, CalcResult>;
  run(args: Record<string, unknown>): Record<string, unknown>;
  example: CalcExample;
  /** "published": a published-key benchmark problem that passes exercises it; "plan-reference": tested only against the plan's reference values; "none": hand-derived tests only. */
  keyed: "published" | "plan-reference" | "none";
  /** For a function a published key checks only in part (benchmark PARTLY_VERIFIED): what is and is not keyed. Such a function is "none" as a whole. */
  keyedNote?: string;
}

export type Args = Record<string, unknown>;

/** Argument builders: they keep the entries short and the unit strings in one place. */
export const num = (unit: string, description: string, extra: Partial<CalcArg> = {}): CalcArg => ({ unit, description, kind: "number", ...extra });
export const str = (description: string, values?: string[], extra: Partial<CalcArg> = {}): CalcArg => ({ unit: "-", description, kind: "string", ...(values ? { values } : {}), ...extra });
export const arr = (unit: string, description: string, extra: Partial<CalcArg> = {}): CalcArg => ({ unit, description, kind: "number[]", ...extra });
export const obj = (unit: string, description: string, extra: Partial<CalcArg> = {}): CalcArg => ({ unit, description, kind: "object", ...extra });
export const bool = (description: string, extra: Partial<CalcArg> = {}): CalcArg => ({ unit: "-", description, kind: "boolean", ...extra });
export const res = (unit: string, description: string): CalcResult => ({ unit, description });

/** A function of plain positional arguments returning a number, as a catalog run(): the result is named "value". */
export const scalar =
  (fn: (...a: never[]) => number, names: string[]) =>
  (a: Args): Record<string, unknown> => ({ value: (fn as (...x: unknown[]) => number)(...names.map((n) => a[n])) });

/** A function of positional arguments returning a record; its fields are the results. */
export const record =
  (fn: (...a: never[]) => unknown, names: string[]) =>
  (a: Args): Record<string, unknown> =>
    (fn as (...x: unknown[]) => Record<string, unknown>)(...names.map((n) => a[n]));

/** The arguments without the absent optional ones. */
export const compact = (a: Args): Args => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));

/** A function of one options object whose fields are the named arguments (absent optional ones are left out). */
export const options =
  (fn: (o: never) => unknown) =>
  (a: Args): Record<string, unknown> =>
    (fn as (o: unknown) => Record<string, unknown>)(compact(a));

/** Like options, for a function that returns a bare number: the result is named "value". */
export const optionsValue =
  (fn: (o: never) => number) =>
  (a: Args): Record<string, unknown> => ({ value: (fn as (o: unknown) => number)(compact(a)) });

/** Infinity (an unbounded or self-locking case) is reported as null, never as a number. */
export const finiteOrNull = (x: number | null | undefined): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** Check that a value is a non-empty list of objects with finite numeric fields; returns it typed. */
export function numericRecords<T extends Record<string, number>>(value: unknown, label: string, fields: (keyof T & string)[], min = 1): T[] {
  if (!Array.isArray(value) || value.length < min) throw new Error(`${label} must be a list of at least ${min} object(s) with numeric ${fields.join(", ")}`);
  value.forEach((v, i) => {
    for (const f of fields) {
      const x = v && typeof v === "object" ? (v as Record<string, unknown>)[f] : undefined;
      if (typeof x !== "number" || !Number.isFinite(x)) throw new Error(`${label}[${i}].${f} must be a finite number`);
    }
  });
  return value as T[];
}

/** Check that a value is a list of at least `min` [x, y] pairs of finite numbers. */
export function pointList(value: unknown, label: string, min = 3): [number, number][] {
  if (!Array.isArray(value) || value.length < min || !value.every((p) => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "number" && Number.isFinite(x))))
    throw new Error(`${label} must be a list of at least ${min} [x, y] pairs of finite numbers`);
  return value as [number, number][];
}

/** Check that a list of numbers has exactly n entries. */
export function exactly(value: unknown, label: string, n: number): number[] {
  if (!Array.isArray(value) || value.length !== n) throw new Error(`${label} must be a list of exactly ${n} numbers`);
  return value as number[];
}
