// Shared types and small helpers for the calculation catalog (see ../catalog.ts).

export interface CalcArg {
  /** Unit string of benchmark/units.ts the argument is taken in; "1" only for a true pure number. */
  unit: string;
  description: string;
  kind?: "number" | "string" | "boolean" | "number[]" | "object";
  optional?: boolean;
  /** Allowed values for a string argument. */
  values?: string[];
  /**
   * For an object or list-of-objects argument whose own unit is "-": the unit of each numeric field, by field name
   * (for example { pos: "mm", k: "N/mm" }). Used by the dimensional scaling check. When the argument has a unit, every
   * number inside it is in that unit.
   */
  fields?: Record<string, string>;
  /** Domain: the numeric argument must be at least / at most this value (in the argument's unit). */
  min?: number;
  max?: number;
  /** Strict limits: the argument must be greater than / less than this value. */
  exclusiveMin?: number;
  exclusiveMax?: number;
  /** Whole numbers only (a count, an IT grade). */
  integer?: boolean;
  /** For a list argument: the fewest entries. */
  minItems?: number;
  /**
   * Domain of the numeric fields of an object or list-of-objects argument, by field name (for example { k: { exclusiveMin: 0 } }).
   * A field of the list not named here is not limited.
   */
  fieldDomains?: Record<string, Domain>;
  /**
   * Why the domain is wider than the physics of a size-like quantity suggests (a coordinate, a force that may act either way,
   * zero for "none added"). Required of a length, area, volume, modulus, mass, density or stiffness argument that is not strictly positive.
   */
  looseBecause?: string;
}

/** The limits of a numeric argument (see CalcArg). */
export type Domain = Pick<CalcArg, "min" | "max" | "exclusiveMin" | "exclusiveMax" | "integer">;

export interface CalcResult {
  /** Unit string of benchmark/units.ts; "-" marks text, a flag or a count of nothing (no unit). */
  unit: string;
  description: string;
  /** The quantity cannot be negative (a size, a mass, a frequency, a life): a negative answer is a defect, checked by the P4 property check. */
  nonNegative?: boolean;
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

/**
 * A statement about an entry that holds without any answer key, checked over a range by benchmark/properties.ts (P3).
 * Every other argument stays at its value in the worked example; the argument named is multiplied by factors from
 * `over` (default 0.5 to 2). Only statements that follow from the formula beyond doubt are declared.
 */
export type CalcProperty =
  | { kind: "increasing" | "decreasing"; arg: string; result?: string; statement: string; over?: [number, number] }
  | { kind: "power"; arg: string; result?: string; exponent: number; statement: string; over?: [number, number] }
  | { kind: "symmetric"; args: [string, string]; result?: string; statement: string };

/**
 * How the dimensional scaling check (P2, benchmark/properties.ts) treats an entry. Absent: every argument is scaled by the
 * factor its dimension implies and every result must scale by the factor of its own declared dimension.
 *  - "gravity": the function holds standard gravity inside; the check keeps g unchanged (time scale = square root of the length scale).
 *  - "fixed-base": the function holds a constant whose dimension involves one base quantity (for example the Avogadro constant, per mole);
 *    the check keeps that base's scale at 1.
 *  - "variable-dimension": a quantity labelled "-" has a dimension that depends on another value (the Paris coefficient C depends on the
 *    exponent m); `factor` gives the factor it scales by, from the base scale factors and the plain arguments and results.
 *  - "exempt": the function is not scale-covariant for the stated reason: an empirical formula with fixed units, a table look-up or a
 *    constant not covered above. Never used to hide a failure.
 */
export type BaseScale = "L" | "F" | "T" | "Th" | "I" | "N";
export type CalcScaling =
  | { kind: "gravity"; reason: string }
  | { kind: "fixed-base"; base: BaseScale; reason: string }
  | { kind: "variable-dimension"; quantities: string[]; factor: (s: Record<BaseScale, number>, values: Record<string, unknown>) => number; reason: string }
  | { kind: "exempt"; why: "empirical" | "table" | "constant"; reason: string };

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
  /** Derived from the mutation evidence (benchmark/reference/mutation.json): "published" when at least one result is a direct image of a function field that published-key problems check in both directions; "plan-reference" when only problems with a plan-reference or original key do; "none": hand-derived tests only. */
  keyed: "published" | "plan-reference" | "none";
  /** For an entry a published key checks only in part: what is and is not keyed. The grade of each result is in the evidence; this is the explanation in words. */
  keyedNote?: string;
  /** Statements that need no answer key (monotonic, proportional, symmetric), checked by benchmark/properties.ts. */
  properties?: CalcProperty[];
  /** Declared exception to, or adjustment of, the dimensional scaling check; see CalcScaling. */
  scaling?: CalcScaling;
  /** Conditions between arguments that no single-argument domain can state (a bore smaller than the outer diameter): the reason, or nothing when the arguments are acceptable. */
  check?: (args: Record<string, unknown>) => string | undefined;
  /**
   * Inputs inside the declared domain for which the answer is genuinely not a finite number (an unbounded force, an overflow, a division by zero):
   * argument name -> why. P4 fails a "not-finite" error for any other argument, so a function that always returns NaN cannot pass.
   */
  nonFinite?: Record<string, string>;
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
