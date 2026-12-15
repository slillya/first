// Catalog of the engineering calculations in src/eng: for every calculation its name, the unit of each argument
// and of each result, and a function that runs it from named arguments. A wrong unit label here would make every
// later answer wrong without an error, so units are copied from each function's own doc comment, confirmed by
// its unit tests and, where benchmark/solvers*.ts wraps the function, by the unit it declares there. A function
// whose unit cannot be established is left out and listed in EXCLUDED with the reason.
// The entries live in ./catalog/*.ts, one file per group of modules.
import { DESIGN_CALCS } from "./catalog/design";
import { MACHINES_CALCS } from "./catalog/machines";
import { MANUFACTURING_CALCS } from "./catalog/manufacturing";
import { MECHANICS_CALCS } from "./catalog/mechanics";
import { applyDomains } from "./catalog/domains";
import type { CalcArg, CalcDef, Domain } from "./catalog/types";

export type { CalcArg, CalcDef, CalcExample, CalcProperty, CalcResult, CalcScaling, Domain } from "./catalog/types";

export const CALCS: CalcDef[] = [...DESIGN_CALCS, ...MECHANICS_CALCS, ...MACHINES_CALCS, ...MANUFACTURING_CALCS];
applyDomains(CALCS);

/** Exported name -> why it is not in the catalog (loader, type guard, constant, helper, or a helper). */
export const EXCLUDED: Record<string, string> = {
  // constants and reviewed data tables
  AVOGADRO: "constant",
  CHIP_FORMULA_NEGLECTED_LIMIT: "constant: the largest neglected term of the chip formula that cutting.maxChipThickness and cutting.feedPerToothForChipThickness accept (0.25)",
  CHIP_FORMULA_FEED_PER_REV_LIMIT: "constant: the largest feed per revolution over the tool diameter, z fz / D (0.2), at which the chip formula is used (cutting.peakToothForce, cutting.millingCut)",
  CHIP_FORMULA_FEED_PER_TOOTH_LIMIT: "constant: the same limit for the entries that do not know the flutes, fz / D (0.1: two flutes)",
  CHIP_FORMULA_TESTED_FLUTES: "constant: the number of flutes (8) over which the stated accuracy of the chip formula was taken",
  CHIP_FORMULA_ACCURACY: "constant: how far the exact largest chip can lie from the chip formula's, printed in the summaries of the chip entries",
  chipFormulaAccuracyText: "helper: the sentence of the summaries that prints CHIP_FORMULA_ACCURACY",
  PREFERRED_FITS: "constant: table of preferred fits (use fits.nearestPreferredFit)",
  MATERIALS: "data table (use the material_list and material_get tools)",
  REPEATED_FACTOR: "constant",
  PROCESSES: "data table (use the process_search and process_get tools)",
  SCREWS: "data table",
  RELEASABLE_BELOW_DEG: "constant",
  SECTION_C: "constant: table of snap-fit geometry factors",
  STANDARD_GRAVITY_MPS2: "constant",
  // loaders and lookups
  getMaterial: "loader: looks a material up in the reviewed table",
  requireMaterial: "loader: looks a material up in the reviewed table",
  friction: "lookup: friction coefficient of a material pair from the reviewed table",
  getProcess: "loader: looks a process up in the reviewed table",
  requireProcess: "loader: looks a process up in the reviewed table",
  screwBySize: "lookup: screw table row by size",
  matchClearanceHole: "lookup: identifies a likely screw from a hole diameter, returns table rows",
  chipThinningNeglectedTerm: "helper: the `neglected` result of cutting.maxChipThickness and cutting.feedPerToothForChipThickness (first neglected term of the chip formula, relative to the chip thickness)",
  defaultScrewSeries: "helper: returns a series label for a process",
  gradeRequiredForTolerance: "helper: the `required` result of fits.gradeForTolerance (the coarsest IT grade whose tolerance is at most the band)",
  pvMaterials: "helper: lists the materials that have a PV limit",
  // type guards, labels and geometry helpers
  isSelfLocking: "helper: returns a flag (use snapfit.analyzeSnap, which reports selfLocking)",
  strainVerdict: "helper: returns a verdict label (use snapfit.analyzeSnap, which reports verdict)",
  parseClass: "helper: splits a tolerance class such as H7 into letter and grade",
  squareVertices: "helper: returns the vertices of a square, input of sections.polygonSection",
};

const byId = new Map<string, CalcDef>();
for (const c of CALCS) {
  if (byId.has(c.id)) throw new Error(`calculation catalog: duplicate id "${c.id}"`);
  byId.set(c.id, c);
}

export function findCalc(id: string): CalcDef | undefined {
  return byId.get(id);
}

/** A problem with a catalog call that the caller can act on. */
export class CalcError extends Error {
  constructor(message: string, readonly code: "unknown-id" | "bad-args" | "not-finite" | "failed", readonly suggestions: string[] = []) {
    super(message);
    this.name = "CalcError";
  }
}

/** The limits of a domain in words, for example "> 0", "-1 < x <= 0.5" or "whole number >= 1"; empty when there are none. */
export function describeDomain(d: Domain): string {
  const parts: string[] = [];
  if (d.exclusiveMin !== undefined) parts.push(`> ${d.exclusiveMin}`);
  if (d.min !== undefined) parts.push(`>= ${d.min}`);
  if (d.exclusiveMax !== undefined) parts.push(`< ${d.exclusiveMax}`);
  if (d.max !== undefined) parts.push(`<= ${d.max}`);
  if (d.integer) parts.push("whole number");
  return parts.join(" and ");
}

/** Why a number is outside the domain, or undefined when it is inside. */
function outside(x: number, d: Domain): boolean {
  return (
    (d.exclusiveMin !== undefined && !(x > d.exclusiveMin)) ||
    (d.min !== undefined && !(x >= d.min)) ||
    (d.exclusiveMax !== undefined && !(x < d.exclusiveMax)) ||
    (d.max !== undefined && !(x <= d.max)) ||
    (d.integer === true && !Number.isInteger(x))
  );
}

/** Every argument with its unit and its limits, one per line: shown with a bad call so the caller can correct it. */
export function describeArgs(def: CalcDef): string {
  return Object.entries(def.args)
    .map(([name, a]) => {
      const dom = describeDomain(a);
      const fields = a.fieldDomains ? Object.entries(a.fieldDomains).map(([f, d]) => `${f} ${describeDomain(d)}`).join(", ") : "";
      const limits = [dom, a.minItems !== undefined ? `at least ${a.minItems} entries` : "", fields].filter(Boolean).join("; ");
      return `  ${name} [${a.unit}]${limits ? ` {${limits}}` : ""}${a.optional ? " (optional)" : ""}${a.values ? ` one of ${a.values.join(", ")}` : ""}: ${a.description}`;
    })
    .join("\n");
}

const words = (s: string): string[] =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Simple token match over id, title, summary and domain; best matches first. An empty query lists the domain (or everything). */
export function searchCalcs(query: string, domain?: string, limit = 10): CalcDef[] {
  const cap = Math.max(1, Math.min(200, Math.floor(limit)));
  const d = domain?.trim().toLowerCase();
  const pool = d ? CALCS.filter((c) => c.domain === d) : CALCS;
  const q = words(query);
  if (q.length === 0) return pool.slice(0, cap);
  const scored = pool.map((c) => {
    const idW = new Set(words(c.id));
    const titleW = new Set(words(c.title));
    const rest = new Set([...words(c.summary), ...words(c.domain), ...Object.keys(c.args).flatMap(words)]);
    let score = 0;
    for (const t of q) {
      const stem = t.length > 3 ? t.replace(/(ing|ed|es|s)$/, "") : t;
      const hit = (set: Set<string>) => set.has(t) || [...set].some((w) => w.startsWith(stem) && stem.length >= 3);
      if (hit(idW)) score += 3;
      if (hit(titleW)) score += 2;
      if (hit(rest)) score += 1;
    }
    return { c, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.c.id.localeCompare(b.c.id)).slice(0, cap).map((s) => s.c);
}

const editDistance = (a: string, b: string): number => {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
};

/** The catalog ids closest to a name that does not exist. */
export function suggestCalcIds(id: string, n = 5): string[] {
  const lower = id.toLowerCase();
  const tail = lower.split(".").pop() ?? lower;
  const q = new Set(words(id));
  return CALCS.map((c) => {
    const cl = c.id.toLowerCase();
    const shared = words(c.id).filter((w) => q.has(w)).length;
    const dist = Math.min(editDistance(lower, cl), editDistance(tail, cl.split(".").pop()!));
    return { id: c.id, score: dist - 4 * shared - (cl.includes(tail) ? 6 : 0) };
  })
    .sort((a, b) => a.score - b.score || a.id.localeCompare(b.id))
    .slice(0, n)
    .map((x) => x.id);
}

/** A value with its unit after it; a dimensionless argument (unit "1" or "count") prints the value alone. */
const withUnit = (v: unknown, unit: string): string => (unit === "1" || unit === "count" ? `${v}` : `${v} ${unit}`);

function checkArg(def: CalcDef, name: string, spec: CalcArg, v: unknown): void {
  const fail = (what: string) => {
    throw new CalcError(`${def.id}: argument "${name}" ${what}.\nArguments:\n${describeArgs(def)}`, "bad-args");
  };
  switch (spec.kind ?? "number") {
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v)) fail(`must be a finite number in ${spec.unit}`);
      else if (outside(v, spec)) fail(`= ${withUnit(v, spec.unit)} is outside its range: it must be ${describeDomain(spec)}`);
      break;
    case "string":
      if (typeof v !== "string") fail("must be a string");
      else if (spec.values && !spec.values.includes(v)) fail(`must be one of ${spec.values.join(", ")} (got "${v}")`);
      break;
    case "boolean":
      if (typeof v !== "boolean") fail("must be true or false");
      break;
    case "number[]":
      if (!Array.isArray(v) || !v.every((x) => typeof x === "number" && Number.isFinite(x))) fail(`must be a list of finite numbers in ${spec.unit}`);
      else {
        if (spec.minItems !== undefined && v.length < spec.minItems) fail(`has ${v.length} entries; it needs at least ${spec.minItems}`);
        const i = v.findIndex((x) => outside(x as number, spec));
        if (i >= 0) fail(`entry ${i} = ${withUnit(v[i], spec.unit)} is outside its range: every entry must be ${describeDomain(spec)}`);
      }
      break;
    case "object":
      if (v === null || typeof v !== "object") fail("must be an object or list as described");
      else {
        if (Array.isArray(v) && spec.minItems !== undefined && v.length < spec.minItems) fail(`has ${v.length} entries; it needs at least ${spec.minItems}`);
        if (spec.fieldDomains) {
          const items = Array.isArray(v) ? v : [v];
          items.forEach((it, i) => {
            for (const [f, d] of Object.entries(spec.fieldDomains!)) {
              const x = it && typeof it === "object" ? (it as Record<string, unknown>)[f] : undefined;
              if (typeof x === "number" && outside(x, d)) fail(`${Array.isArray(v) ? `entry ${i} ` : ""}field "${f}" = ${x} is outside its range: it must be ${describeDomain(d)}`);
            }
          });
        }
      }
      break;
  }
}

/** Every number inside a result, however deeply nested in lists and objects. */
function numbersIn(v: unknown): number[] {
  if (typeof v === "number") return [v];
  if (Array.isArray(v)) return v.flatMap(numbersIn);
  if (v !== null && typeof v === "object") return Object.values(v).flatMap(numbersIn);
  return [];
}

export interface CalcRun {
  results: Record<string, { value: unknown; unit: string }>;
  warnings: string[];
}

/**
 * Run a calculation from named arguments, each taken in the unit the catalog states: nothing is converted.
 * Unknown argument names, missing required arguments (the error lists every argument with its unit), wrong
 * types and non-finite numeric results are errors (CalcError).
 */
export function runCalc(id: string, args: Record<string, unknown>): CalcRun {
  const def = findCalc(id);
  if (!def) {
    const near = suggestCalcIds(id);
    throw new CalcError(`unknown calculation "${id}". Nearest ids: ${near.join(", ")}. Use calc_search to find a calculation by name or topic.`, "unknown-id", near);
  }
  return runCalcDef(def, args);
}

/** The same as runCalc for an entry given directly (the property checks plant faulty entries with it). */
export function runCalcDef(def: CalcDef, args: Record<string, unknown>): CalcRun {
  if (args === null || typeof args !== "object" || Array.isArray(args)) throw new CalcError(`${def.id}: args must be an object of named arguments.\nArguments:\n${describeArgs(def)}`, "bad-args");
  // Own properties only: "constructor", "toString" and the like are not argument names.
  const unknown = Object.keys(args).filter((k) => !Object.hasOwn(def.args, k));
  if (unknown.length) throw new CalcError(`${def.id}: unknown argument(s) ${unknown.map((u) => `"${u}"`).join(", ")}.\nArguments:\n${describeArgs(def)}`, "bad-args");
  const given: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const [name, spec] of Object.entries(def.args)) {
    const v = Object.hasOwn(args, name) ? args[name] : undefined;
    if (v === undefined || v === null) {
      if (!spec.optional) missing.push(name);
      continue;
    }
    checkArg(def, name, spec, v);
    given[name] = v;
  }
  if (missing.length) throw new CalcError(`${def.id}: missing required argument(s) ${missing.map((m) => `"${m}"`).join(", ")}.\nArguments:\n${describeArgs(def)}`, "bad-args");

  const conflict = def.check?.(given);
  if (conflict) throw new CalcError(`${def.id}: ${conflict}.\nArguments:\n${describeArgs(def)}`, "bad-args");

  let out: Record<string, unknown>;
  try {
    out = def.run(given);
  } catch (e) {
    throw new CalcError(`${def.id} failed: ${(e as Error).message}\nArguments:\n${describeArgs(def)}`, "failed");
  }
  const results: CalcRun["results"] = {};
  const warnings: string[] = [];
  for (const [name, spec] of Object.entries(def.results)) {
    if (!(name in out)) throw new Error(`catalog entry ${def.id} declares result "${name}" that run() did not return`);
    const v = out[name];
    if (v === undefined || v === null) {
      results[name] = { value: null, unit: spec.unit };
      warnings.push(`result "${name}" is null: not defined for these inputs (an omitted optional input, or an unbounded value such as a self-locking force)`);
      continue;
    }
    if (numbersIn(v).some((x) => !Number.isFinite(x)))
      throw new CalcError(`${def.id}: result "${name}" is not finite (${String(v)}) for these inputs: ${JSON.stringify(given)}. Check that the inputs are in the stated units and inside the range of the formula (see the summary: ${def.summary})`, "not-finite");
    results[name] = { value: v, unit: spec.unit };
  }
  return { results, warnings };
}
