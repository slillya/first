// Grades (master plan section 2) derived from the code, the benchmark and the tests. Nothing is typed in.
//
//   V2  a passing benchmark problem with a published key that is not suspect exercises the function (benchmark/callmap.ts),
//       and the function is not on PARTLY_VERIFIED. Evidence: the problem ids.
//   V1  a catalog example that reproduces, or a closed-form case that agrees. A function on PARTLY_VERIFIED is V1 with its note.
//   V0  neither.
// Rules and checks are graded mechanically: a seed rule's grade follows its status; a review rule (src/review/rules.ts) is V1 when a
// test file names its id, else V0; a manufacturing capability value is V0 until it is verified against a named source.
// No rule is above V0 until its threshold is confirmed against two sources (plan section 8.1): the figures below say so.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CALCS, EXCLUDED, runCalc, type CalcDef } from "../src/eng/catalog";
import { SEED_RULES } from "../knowledge/seed-search";
import { loadCatalog } from "../knowledge/manufacturing";
import { buildCallMap, type CallMap, type ProblemRef } from "./callmap";
import { COVERED, checkCovered } from "./reference/covered";
import { closedFormSchema, type ClosedFormCase } from "./reference/schema";
import { buildReport, loadProblems, type LoadedFile, type Report } from "./runner";
import { SOLVERS } from "./solvers";
import { NOT_EXTERNALLY_VERIFIED as MACHINES_UNVERIFIED } from "./solvers-machines";
import { NOT_EXTERNALLY_VERIFIED as MECHANICS_UNVERIFIED, PARTLY_VERIFIED } from "./solvers-mechanics";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PARTLY_VERIFIED_NAMES: string[] = Object.keys(PARTLY_VERIFIED);
export const GRADES = ["V0", "V1", "V2", "V3", "V4", "V5"] as const;
export type Grade = (typeof GRADES)[number];

export const nameOf = (id: string): string => id.slice(id.indexOf(".") + 1);
/**
 * Functions of the design modules (snapfit, fits, pressfit, wear, processes, materials) that no published-key problem exercises:
 * they are checked by the plan's reference values (plan-reference keys), original problems and hand-derived tests only.
 * The two lists in benchmark/solvers-mechanics.ts and solvers-machines.ts cover the other modules.
 */
export const NOT_EXTERNALLY_VERIFIED_DESIGN: string[] = [
  "analyzeSnap", "archardDepth", "axialForce", "bearingPressure", "checkPV", "deflectionForce", "fit", "fitFromString", "gradeForTolerance",
  "holeDeviations", "iso2768", "IT", "minLengthForStrain", "nearestPreferredFit", "permissibleStrain", "pressFit", "processITGrades",
  "processTolerance", "pvLimit", "rootCompliance", "rootKt", "shaftDeviations", "strainAtRoot", "surfaceSpeed", "thermalClearanceChange", "thicknessForStrain",
];
export const NOT_EXTERNALLY_VERIFIED: string[] = [...MECHANICS_UNVERIFIED, ...MACHINES_UNVERIFIED, ...NOT_EXTERNALLY_VERIFIED_DESIGN];

export interface Graded {
  id: string;
  grade: Grade;
  /** What the grade rests on, in words and ids. */
  evidence: string[];
}

export interface CalcGrade extends Graded {
  fn: string;
  /** The value the catalog's `keyed` field must have, derived from the benchmark. */
  derivedKeyed: "published" | "plan-reference" | "none";
}

export type FunctionClass = "derived-V2" | "NOT_EXTERNALLY_VERIFIED" | "PARTLY_VERIFIED" | "EXCLUDED";

export interface FunctionGrade {
  fn: string;
  module: string;
  /** Every list the function is in; the rule is exactly one. */
  classes: FunctionClass[];
  problems: ProblemRef[];
}

export interface ClosedFormSummary {
  cases: number;
  schemaValid: boolean;
  crossChecksDone: number;
  crossChecksAgreeing: number;
  covered: number;
  agreeing: number;
  disagreements: string[];
  /** Case id -> functions of src/eng that cover it. */
  functions: Record<string, string[]>;
}

export interface GradeReport {
  loaded: LoadedFile[];
  report: Report;
  callmap: CallMap;
  closedForm: ClosedFormSummary;
  functions: FunctionGrade[];
  calculations: CalcGrade[];
  solvers: Graded[];
  seedRules: Graded[];
  reviewRules: Graded[];
  checks: { total: number; byGrade: Record<string, number>; verified: number };
  /** Every inconsistency found: empty when the grades agree with the catalog and the lists. */
  inconsistencies: string[];
}

const countBy = (items: { grade: Grade }[]): Record<Grade, number> => {
  const out = Object.fromEntries(GRADES.map((g) => [g, 0])) as Record<Grade, number>;
  for (const i of items) out[i.grade]++;
  return out;
};
export const countByGrade = countBy;

export function closedFormSummary(callmap: CallMap): ClosedFormSummary {
  const raw = JSON.parse(readFileSync(join(ROOT, "benchmark", "reference", "closed-form.json"), "utf8"));
  const parsed = closedFormSchema.safeParse(raw);
  const cases: ClosedFormCase[] = parsed.success ? parsed.data.cases : [];
  const disagreements: string[] = [];
  let crossDone = 0;
  let crossAgree = 0;
  for (const c of cases) {
    if (c.crossCheck.status !== "done") continue;
    crossDone++;
    const bound = c.crossCheck.agreeWithin;
    if (c.crossCheck.comparison.every((m) => m.relDiff <= bound)) crossAgree++;
    else disagreements.push(`${c.id}: the stored cross-check differs by more than ${bound}`);
  }
  let covered = 0;
  let agreeing = 0;
  for (const c of cases) {
    if (!(c.id in COVERED)) continue;
    covered++;
    const r = checkCovered(c);
    if (r.disagreements.length === 0 && r.outputs > 0) agreeing++;
    else disagreements.push(...r.disagreements);
  }
  for (const id of Object.keys(COVERED)) if (!cases.some((c) => c.id === id)) disagreements.push(`${id}: covered by a function but not in the table`);
  return { cases: cases.length, schemaValid: parsed.success, crossChecksDone: crossDone, crossChecksAgreeing: crossAgree, covered, agreeing, disagreements, functions: callmap.caseFunctions };
}

/** The call rule: grade of an exported function of src/eng. */
const isPublishedPass = (p: ProblemRef) => p.status === "pass" && p.keyOrigin === "published";

function exampleReproduces(c: CalcDef): string | null {
  try {
    const r = runCalc(c.id, c.example.args);
    for (const [name, want] of Object.entries(c.example.expect)) {
      const got = r.results[name]?.value;
      if (typeof got !== "number") return `result ${name} is not a number`;
      const err = want === 0 ? Math.abs(got) : Math.abs(got - want) / Math.abs(want);
      if (!(err <= c.example.tolerance)) return `${name}: got ${got}, expected ${want}`;
    }
    return null;
  } catch (e) {
    return (e as Error).message.split("\n")[0];
  }
}

/** Quoted occurrences of a rule id in the named test files. */
function testsNaming(id: string, files: string[]): string[] {
  return files.filter((f) => {
    const text = readFileSync(join(ROOT, f), "utf8");
    return text.includes(`"${id}"`) || text.includes(`'${id}'`) || text.includes(`\`${id}\``);
  });
}
export const RULE_TEST_FILES = ["tests/rules.test.ts", "tests/recognize.test.ts", "tests/manufacturing.test.ts"];

/** Ids of the rules that src/review/rules.ts attaches to its findings (the first argument of finding()). */
export function reviewRuleIds(): string[] {
  const src = readFileSync(join(ROOT, "src", "review", "rules.ts"), "utf8");
  return [...new Set([...src.matchAll(/\bfinding\(\s*"([^"]+)"/g)].map((m) => m[1]))].sort();
}

function quantitiesIn(node: unknown): { verified: boolean }[] {
  if (!node || typeof node !== "object") return [];
  const o = node as Record<string, unknown>;
  if (typeof o.unit === "string" && "verified" in o) return [o as { verified: boolean }];
  return Object.values(o).flatMap(quantitiesIn);
}

export function computeGrades(loaded?: LoadedFile[], report?: Report, callmap?: CallMap): GradeReport {
  loaded ??= loadProblems([join(ROOT, "benchmark", "problems"), join(ROOT, "benchmark", "private")], ROOT);
  report ??= buildReport(loaded);
  callmap ??= buildCallMap(loaded, report);
  const inconsistencies: string[] = [];
  const closedForm = closedFormSummary(callmap);

  // ---- functions of src/eng: exactly one of derived V2, NOT_EXTERNALLY_VERIFIED, PARTLY_VERIFIED, EXCLUDED
  const unverified = new Set(NOT_EXTERNALLY_VERIFIED);
  if (unverified.size !== NOT_EXTERNALLY_VERIFIED.length) inconsistencies.push("NOT_EXTERNALLY_VERIFIED lists a function twice");
  const functions: FunctionGrade[] = Object.entries(callmap.engFunctions).sort(([a], [b]) => a.localeCompare(b)).map(([fn, module]) => {
    const problems = callmap.problemsByFunction[fn];
    const classes: FunctionClass[] = [];
    // a function in EXCLUDED is not a calculation: the exclusion takes precedence over any problem that happens to call it
    if (problems.some(isPublishedPass) && !(fn in PARTLY_VERIFIED) && !(fn in EXCLUDED)) classes.push("derived-V2");
    if (unverified.has(fn)) classes.push("NOT_EXTERNALLY_VERIFIED");
    if (fn in PARTLY_VERIFIED) classes.push("PARTLY_VERIFIED");
    if (fn in EXCLUDED) classes.push("EXCLUDED");
    if (classes.length !== 1) inconsistencies.push(`function ${fn}: ${classes.length === 0 ? "in none of derived V2, NOT_EXTERNALLY_VERIFIED, PARTLY_VERIFIED, EXCLUDED" : `in more than one: ${classes.join(", ")}`}`);
    return { fn, module, classes, problems };
  });
  for (const n of [...NOT_EXTERNALLY_VERIFIED, ...Object.keys(PARTLY_VERIFIED)]) if (!(n in callmap.engFunctions)) inconsistencies.push(`${n} is on a verification list but is not an exported function of src/eng`);
  for (const n of Object.keys(PARTLY_VERIFIED)) if (unverified.has(n)) inconsistencies.push(`${n} is on both NOT_EXTERNALLY_VERIFIED and PARTLY_VERIFIED`);
  const fnGrade = new Map(functions.map((f) => [f.fn, f]));

  // ---- closed-form agreement by function
  const closedFormFns = new Map<string, string[]>();
  for (const c of Object.keys(COVERED)) for (const f of callmap.caseFunctions[c] ?? []) closedFormFns.set(f, [...(closedFormFns.get(f) ?? []), c]);
  const disagreeing = new Set(closedForm.disagreements.map((d) => d.split(/[.:]/)[0]));

  // ---- calculations
  const calculations: CalcGrade[] = CALCS.map((c) => {
    const fn = nameOf(c.id);
    const f = fnGrade.get(fn);
    if (!f) {
      inconsistencies.push(`${c.id}: ${fn} is not an exported function of src/eng`);
      return { id: c.id, fn, grade: "V0" as Grade, evidence: ["not an exported function"], derivedKeyed: "none" as const };
    }
    const published = f.problems.filter(isPublishedPass);
    const planRef = f.problems.filter((p) => p.status === "pass" && p.keyOrigin === "plan-reference");
    const derivedKeyed = f.classes.includes("derived-V2") ? "published" : planRef.length ? "plan-reference" : "none";
    if (f.classes.includes("derived-V2")) return { id: c.id, fn, grade: "V2" as Grade, evidence: published.map((p) => p.id), derivedKeyed };
    const evidence: string[] = [];
    const bad = exampleReproduces(c);
    if (bad) inconsistencies.push(`${c.id}: the catalog example does not reproduce (${bad})`);
    else evidence.push("catalog example reproduces");
    const cases = (closedFormFns.get(fn) ?? []).filter((id) => !disagreeing.has(id));
    if (cases.length) evidence.push(`closed-form case${cases.length > 1 ? "s" : ""} agree: ${cases.join(", ")}`);
    if (fn in PARTLY_VERIFIED) evidence.push(`partly keyed: ${PARTLY_VERIFIED[fn]}`);
    return { id: c.id, fn, grade: (evidence.some((e) => !e.startsWith("partly")) ? "V1" : "V0") as Grade, evidence, derivedKeyed };
  });
  for (const c of CALCS) {
    const d = calculations.find((x) => x.id === c.id)!;
    if ((c.keyed === "published") !== (d.grade === "V2")) inconsistencies.push(`${c.id}: keyed is "${c.keyed}" but the derived grade is ${d.grade}`);
  }

  // ---- solvers: V2 when a passing published-key problem uses it, V1 when a passing plan-reference or original one does
  const results = new Map(report.results.map((r) => [r.id, r]));
  const bySolver = new Map<string, ProblemRef[]>();
  for (const l of loaded) {
    const p = l.problem;
    if (!p?.solver) continue;
    const r = results.get(p.id)!;
    const status = r.status === "pass" ? "pass" : r.status === "fail" ? "fail" : r.status === "keySuspect" ? "suspect" : "notCovered";
    bySolver.set(p.solver.fn, [...(bySolver.get(p.solver.fn) ?? []), { id: p.id, status, keyOrigin: p.keyOrigin, section: r.section, solver: p.solver.fn }]);
  }
  const solvers: Graded[] = Object.keys(SOLVERS).sort().map((name) => {
    const ps = bySolver.get(name) ?? [];
    const pub = ps.filter(isPublishedPass);
    const other = ps.filter((p) => p.status === "pass");
    if (pub.length) return { id: name, grade: "V2" as Grade, evidence: pub.map((p) => p.id) };
    if (other.length) return { id: name, grade: "V1" as Grade, evidence: other.map((p) => `${p.id} (${p.keyOrigin} key)`) };
    return { id: name, grade: "V0" as Grade, evidence: ps.length ? ps.map((p) => `${p.id}: ${p.status}`) : ["no problem uses it"] };
  });

  // ---- seed rules: the grade follows the status
  const seedRules: Graded[] = SEED_RULES.map((r) => {
    const status = r.status ?? "seed";
    return { id: r.id, grade: (status === "verified" ? "V2" : "V0") as Grade, evidence: [`status ${status}`] };
  });
  // ---- review rules: V1 when a test file names the id
  const seedIds = new Set(SEED_RULES.map((r) => r.id));
  const reviewRules: Graded[] = reviewRuleIds().map((id) => {
    if (!seedIds.has(id)) inconsistencies.push(`review rule ${id} is not a seed rule`);
    const files = testsNaming(id, RULE_TEST_FILES);
    return { id, grade: (files.length ? "V1" : "V0") as Grade, evidence: files.length ? files.map((f) => `named in ${f}`) : ["no test names it"] };
  });
  // ---- checks: the manufacturing capability values
  const quantities = loadCatalog().flatMap(quantitiesIn);
  const verified = quantities.filter((q) => q.verified).length;
  const checks = { total: quantities.length, byGrade: { V0: quantities.length - verified, V1: verified }, verified };

  return { loaded, report, callmap, closedForm, functions, calculations, solvers, seedRules, reviewRules, checks, inconsistencies };
}
