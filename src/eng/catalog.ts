// Catalog of the engineering calculations in src/eng: for every calculation its name, the unit of each argument
// and of each result, and a function that runs it from named arguments. A wrong unit label here would make every
// later answer wrong without an error, so units are copied from each function's own doc comment, confirmed by
// its unit tests and, where benchmark/solvers*.ts wraps the function, by the unit it declares there. A function
// whose unit cannot be established is left out and listed in EXCLUDED with the reason.
// The entries live in ./catalog/*.ts, one file per group of modules.
import { DESIGN_CALCS } from "./catalog/design";
import { MACHINES_CALCS } from "./catalog/machines";
import { MECHANICS_CALCS } from "./catalog/mechanics";
import type { CalcArg, CalcDef } from "./catalog/types";

export type { CalcArg, CalcDef, CalcExample, CalcResult } from "./catalog/types";

export const CALCS: CalcDef[] = [...DESIGN_CALCS, ...MECHANICS_CALCS, ...MACHINES_CALCS];

const UNITS = "units not established: ";

/** Exported name -> why it is not in the catalog (loader, type guard, constant, helper, or a unit that cannot be established). */
export const EXCLUDED: Record<string, string> = {
  // constants and reviewed data tables
  AVOGADRO: "constant",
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
  defaultScrewSeries: "helper: returns a series label for a process",
  pvMaterials: "helper: lists the materials that have a PV limit",
  // type guards, labels and geometry helpers
  isSelfLocking: "helper: returns a flag (use snapfit.analyzeSnap, which reports selfLocking)",
  strainVerdict: "helper: returns a verdict label (use snapfit.analyzeSnap, which reports verdict)",
  parseClass: "helper: splits a tolerance class such as H7 into letter and grade",
  squareVertices: "helper: returns the vertices of a square, input of sections.polygonSection",
  // units that cannot be established from the unit table of benchmark/units.ts
  checkPV: UNITS + "the pressure-velocity product is in MPa.m/s, which the unit table does not have",
  pvLimit: UNITS + "the limit is in MPa.m/s, which the unit table does not have",
  thermalClearanceChange: UNITS + "the expansion coefficients are in um/(m.K), which the unit table does not have (it has 1/K)",
  latticeDensityCubic: UNITS + "the molar mass is in kg/mol, which the unit table does not have (the benchmark solver carries it as kg)",
  parisCoefficientFromReference: UNITS + "the Paris coefficient C is in mm/cycle per (MPa.sqrt(m))^m, which depends on the exponent and is not in the unit table",
  parisConstantsFromTwoPoints: UNITS + "returns the Paris coefficient C (mm/cycle per (MPa.sqrt(m))^m) and takes growth rates in mm/cycle",
  fitParisLaw: UNITS + "returns the Paris coefficient C and takes growth rates per cycle",
  cyclesToGrowCrack: UNITS + "takes the Paris coefficient C",
  crackLengthAfterCycles: UNITS + "takes the Paris coefficient C",
  fatigueLifeToFracture: UNITS + "takes the Paris coefficient C",
  maxStressForLife: UNITS + "takes the Paris coefficient C",
  noncircularTorsionalStiffness: UNITS + "G k1 s^4 is a torque times length per unit twist (N.mm2/rad), not in the unit table",
  dcMotorStallTorque: UNITS + "takes volts, ohms and N.m/A, which the unit table does not have",
  dcMotorNoLoadSpeed: UNITS + "takes volts and V.s/rad, which the unit table does not have",
  dcMotorTorqueConstantFromGeometry: UNITS + "takes a flux density in tesla and returns N.m/A, which the unit table does not have",
  twoDofUndampedModes: UNITS + "the coupled mass and stiffness entries mix kg, kg.m and kg.m2 (and N/m with N.m/rad) depending on the coordinates, so no single unit per argument applies",
  bearingL10Life: UNITS + "the life is in millions of revolutions, which the unit table does not have",
  bearingL10Hours: UNITS + "takes the life in millions of revolutions, which the unit table does not have",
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

/** Every argument with its unit, one per line: shown with a bad call so the caller can correct it. */
export function describeArgs(def: CalcDef): string {
  return Object.entries(def.args)
    .map(([name, a]) => `  ${name} [${a.unit}]${a.optional ? " (optional)" : ""}${a.values ? ` one of ${a.values.join(", ")}` : ""}: ${a.description}`)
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

function checkArg(def: CalcDef, name: string, spec: CalcArg, v: unknown): void {
  const fail = (what: string) => {
    throw new CalcError(`${def.id}: argument "${name}" ${what}.\nArguments:\n${describeArgs(def)}`, "bad-args");
  };
  switch (spec.kind ?? "number") {
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v)) fail(`must be a finite number in ${spec.unit}`);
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
      break;
    case "object":
      if (v === null || typeof v !== "object") fail("must be an object or list as described");
      break;
  }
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
  if (args === null || typeof args !== "object" || Array.isArray(args)) throw new CalcError(`${def.id}: args must be an object of named arguments.\nArguments:\n${describeArgs(def)}`, "bad-args");
  const unknown = Object.keys(args).filter((k) => !(k in def.args));
  if (unknown.length) throw new CalcError(`${def.id}: unknown argument(s) ${unknown.map((u) => `"${u}"`).join(", ")}.\nArguments:\n${describeArgs(def)}`, "bad-args");
  const given: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const [name, spec] of Object.entries(def.args)) {
    const v = args[name];
    if (v === undefined || v === null) {
      if (!spec.optional) missing.push(name);
      continue;
    }
    checkArg(def, name, spec, v);
    given[name] = v;
  }
  if (missing.length) throw new CalcError(`${def.id}: missing required argument(s) ${missing.map((m) => `"${m}"`).join(", ")}.\nArguments:\n${describeArgs(def)}`, "bad-args");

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
    const numbers = typeof v === "number" ? [v] : Array.isArray(v) && v.every((x) => typeof x === "number") ? (v as number[]) : [];
    if (numbers.some((x) => !Number.isFinite(x)))
      throw new CalcError(`${def.id}: result "${name}" is not finite (${String(v)}) for these inputs: ${JSON.stringify(given)}. Check that the inputs are in the stated units and inside the range of the formula (see the summary: ${def.summary})`, "not-finite");
    results[name] = { value: v, unit: spec.unit };
  }
  return { results, warnings };
}
