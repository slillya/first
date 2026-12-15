// The calculation boundary: the one place where a model's tool call (calc_run) and the benchmark solvers meet the
// catalog. A numeric argument may be given as a number in the unit the entry declares, or as {value, unit}; the
// unit is converted to the entry's label with benchmark/units.ts, a unit of another dimension is refused, and the
// converted inputs are echoed. Lists and objects are converted per element and per field. Nothing else is done here.
// Kept free of the benchmark runner and the evidence so that the solvers can import it without a cycle.
import { convert, knownUnits } from "../../benchmark/units";
import type { CalcArg } from "../../src/eng/catalog/types";
import { CalcError, describeArgs, findCalc, runCalc, type CalcDef, type CalcRun } from "../../src/eng/catalog";

/** A refusal at the boundary that the caller can read and act on. */
export class ToolError extends Error {}

/** A number together with the unit it is stated in. */
export interface Given {
  value: number;
  unit: string;
}

export interface Converted {
  args: Record<string, unknown>;
  /** The original form of every argument that was converted (a scalar {value, unit}, or the list or object as given). */
  given: Record<string, unknown>;
}

const isGiven = (v: unknown): v is Given =>
  v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 2 && "value" in (v as object) && "unit" in (v as object);

/** True when something inside v is a {value, unit} pair (so the argument was converted). */
function containsGiven(v: unknown): boolean {
  if (isGiven(v)) return true;
  if (Array.isArray(v)) return v.some(containsGiven);
  if (v !== null && typeof v === "object") return Object.values(v as object).some(containsGiven);
  return false;
}

function convertOne(def: CalcDef, where: string, v: Given, to: string, units: string[]): number {
  if (typeof v.value !== "number" || !Number.isFinite(v.value) || typeof v.unit !== "string")
    throw new ToolError(`${def.id}: argument "${where}" must be a number in ${to}, or an object {"value": number, "unit": string}`);
  if (to === "-") throw new ToolError(`${def.id}: argument "${where}" takes a plain number with no unit conversion; do not give {value, unit}`);
  if (!units.includes(v.unit)) throw new ToolError(`${def.id}: argument "${where}": unknown unit "${v.unit}". Known units: ${units.join(", ")}`);
  try {
    return convert(v.value, v.unit, to);
  } catch (e) {
    throw new ToolError(`${def.id}: argument "${where}" is declared in ${to} but was given in ${v.unit}: ${(e as Error).message}`);
  }
}

/** Convert the leaves of v (numbers or {value, unit}) to unit `to`, walking arrays and plain objects. Anything else is left for the argument check. */
function convertLeaves(def: CalcDef, where: string, v: unknown, to: string, units: string[]): unknown {
  if (isGiven(v)) return convertOne(def, where, v, to, units);
  if (Array.isArray(v)) return v.map((x, i) => convertLeaves(def, `${where}[${i}]`, x, to, units));
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, convertLeaves(def, `${where}.${k}`, x, to, units)]));
  return v;
}

/** Object or list of objects whose fields have their own units (spec.fields): convert each named field. */
function convertFields(def: CalcDef, where: string, v: unknown, fields: Record<string, string>, units: string[]): unknown {
  if (Array.isArray(v)) return v.map((x, i) => convertFields(def, `${where}[${i}]`, x, fields, units));
  if (v !== null && typeof v === "object" && !isGiven(v))
    return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, Object.hasOwn(fields, k) ? convertLeaves(def, `${where}.${k}`, x, fields[k], units) : x]));
  return v;
}

function convertArg(def: CalcDef, name: string, spec: CalcArg, v: unknown, units: string[]): unknown {
  const kind = spec.kind ?? "number";
  if (kind === "number") return isGiven(v) ? convertOne(def, name, v, spec.unit, units) : v;
  if (kind === "number[]") {
    // either a list whose elements are numbers or {value, unit}, or {value: [numbers], unit} for the whole list
    if (v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 2 && "unit" in (v as object) && Array.isArray((v as { value?: unknown }).value)) {
      const g = v as { value: unknown[]; unit: string };
      return g.value.map((x, i) => (typeof x === "number" ? convertOne(def, `${name}[${i}]`, { value: x, unit: g.unit }, spec.unit, units) : x));
    }
    return Array.isArray(v) ? v.map((x, i) => convertLeaves(def, `${name}[${i}]`, x, spec.unit, units)) : v;
  }
  if (kind === "object") {
    if (spec.fields) return convertFields(def, name, v, spec.fields, units);
    if (spec.unit !== "-") return convertLeaves(def, name, v, spec.unit, units);
    return v; // an object with no unit and no field units: nothing to convert (such an entry is listed to the lead)
  }
  return v;
}

/** Convert the arguments of a call to the units the entry declares. The same code serves calc_run and the benchmark solvers. */
export function convertInputs(def: CalcDef | undefined, args: Record<string, unknown>): Converted {
  if (!def) return { args, given: {} };
  const out: Record<string, unknown> = {};
  const given: Record<string, unknown> = {};
  const units = knownUnits();
  for (const [k, v] of Object.entries(args)) {
    if (!Object.hasOwn(def.args, k)) throw new ToolError(`${def.id}: unknown argument "${k}".\nArguments:\n${describeArgs(def)}`);
    out[k] = convertArg(def, k, def.args[k], v, units);
    if (containsGiven(v) || (v !== null && typeof v === "object" && !Array.isArray(v) && "unit" in (v as object) && "value" in (v as object))) given[k] = v;
  }
  return { args: out, given };
}

export interface Called extends Converted {
  def: CalcDef;
  run: CalcRun;
}

/** Run a catalog entry by id exactly as the tool call does: unknown id, conversion, argument checks, run. Errors are ToolError or CalcError. */
export function callCalc(id: string, rawArgs: Record<string, unknown>): Called {
  const def = findCalc(id);
  const { args, given } = convertInputs(def, rawArgs);
  const run = runCalc(id, args);
  return { def: def!, args, given, run };
}

export { CalcError };
