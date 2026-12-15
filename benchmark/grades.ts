// Grades (master plan section 2) derived from the code, the benchmark, the tests and the stored mutation evidence. Nothing is typed in.
//
//   V2  granted by mutation evidence only (benchmark/mutation.ts, stored in benchmark/reference/mutation.json): the catalog result is a
//       direct image of a function field (or of a whole function returning a plain number) that, changed by 7% in either direction,
//       makes at least one published-key benchmark problem fail. Neither the call map nor a list can grant it; stale evidence grants nothing.
//   V1  a catalog example that reproduces, or a closed-form case that agrees.
//   V0  neither.
// An entry has a grade per result; the entry's grade is the lowest of them.
// Rules and checks are graded mechanically: a seed rule's grade follows its status; a review rule (src/review/rules.ts) is V1 when a
// test file names its id, else V0; a manufacturing capability value is V0 until it is verified against a named source.
// No rule is above V0 until its threshold is confirmed against two sources (plan section 8.1): the figures below say so.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CALCS, EXCLUDED } from "../src/eng/catalog";
import { SEED_RULES } from "../knowledge/seed-search";
import { loadCatalog } from "../knowledge/manufacturing";
import { COVERED, checkCovered } from "./reference/covered";
import { closedFormSchema, type ClosedFormCase } from "./reference/schema";
import { buildReport, loadProblems, type LoadedFile, type Report } from "./runner";
import { SOLVERS } from "./solvers";
import { secondExamples } from "./reference/second";
import { candidates, killedBothWays, readEvidence, type Evidence } from "./mutation";
import { confirmedBothWays, evidenceProblem, exampleReproduces as exampleReproducesMessage, gradeEntries, type EntryGrade } from "./reference/evidence";
import { checkManifest, readManifest, type AuditState, type ManifestReport } from "./reference/published-keys";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const GRADES = ["V0", "V1", "V2", "V3", "V4", "V5"] as const;
export type Grade = (typeof GRADES)[number];

export const nameOf = (id: string): string => id.slice(id.indexOf(".") + 1);
export interface Graded {
  id: string;
  grade: Grade;
  /** What the grade rests on, in words and ids. */
  evidence: string[];
}

export interface CalcGrade extends Graded {
  fn: string;
  /** The grade of each numeric result, with the function field it is an image of when V2. */
  results: EntryGrade["results"];
  /** Results with no number to mutate. */
  ungraded: string[];
  /** The value the catalog's `keyed` field must have, derived from the evidence. */
  derivedKeyed: "published" | "plan-reference" | "none";
  /** Whether a second, independently derived example agrees; no grade follows from it. */
  secondExample: EntryGrade["secondExample"];
}

export interface ProblemRef {
  id: string;
  status: "pass" | "fail" | "suspect" | "notCovered";
  keyOrigin: string;
  section: string;
  solver: string;
}

/** What the mutation evidence says about one exported function of src/eng. */
export interface FunctionGrade {
  fn: string;
  module: string;
  /** In EXCLUDED: not a calculation. */
  excluded: boolean;
  shape: "number" | "record" | "other" | "none";
  calledInBenchmark: boolean;
  /** A plain-number (or list) function: the whole-function mutant is killed both ways. A record function: at least one field is. */
  keyChecked: boolean;
  /** A published key checks it in both directions but no key that does is confirmed against its source (not yet audited, or differs). */
  keyCheckedUnaudited: boolean;
  /** Record functions: each numeric field with whether it is key-checked (by a confirmed key) and whether only by a key not confirmed. */
  fields: { name: string; keyChecked: boolean; keyCheckedUnaudited: boolean }[];
}

export interface ClosedFormSummary {
  cases: number;
  schemaValid: boolean;
  /** Cases whose second route was done, and of them those whose comparisons all agree with the bound when the difference is recomputed from the stored values. */
  crossChecksDone: number;
  crossChecksAgreeing: number;
  /** Outputs in the table, and those a second-route comparison names. */
  outputs: number;
  outputsWithSecondRoute: number;
  /** Cases that covered.ts runs through project functions, and of them those that agree on every output compared. */
  covered: number;
  agreeing: number;
  /** Outputs of the covered cases, and those a project function computes and the table agrees with. */
  coveredOutputs: number;
  comparedOutputs: number;
  /** "case.output" of a covered case that no project function computes. */
  notCompared: string[];
  /** Cases whose second route is independent (a different method, not the same algebra or integrand), and of them those that agree within the case's limit. */
  independentCases: number;
  independentAgreeing: number;
  /** Cases by what their second route is. */
  secondRoute: Record<string, number>;
  /** A stored relDiff that is not what its stored values give, or a relDiff above the case's bound. */
  relDiffProblems: string[];
  /** derive.py re-derives every stored value: "ok", "mismatch" (with the lines), or "unavailable" (python3 not found). */
  derive: { status: "ok" | "mismatch" | "unavailable"; message: string; /** stored values compared with the recomputed ones */ compared: number; /** the interpreter's own path and version, as it reports them */ interpreter: string; version: string };
  disagreements: string[];
}

export interface GradeReport {
  loaded: LoadedFile[];
  report: Report;
  /** The stored mutation evidence, or undefined when missing or stale (then no result is above V1). */
  evidence: Evidence | undefined;
  /** Why the evidence cannot be used, when it cannot. */
  evidenceProblem: string | undefined;
  closedForm: ClosedFormSummary;
  /** The manifest of published keys against the committed problems: counts by audit state and the reasons for RED. */
  manifest: ManifestReport;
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

const deriveMemo = new Map<string, ClosedFormSummary["derive"]>();
const closeTo = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b), 1e-300);
/**
 * Runs benchmark/reference/derive.py --json, which only prints the values it recomputes from the stated formulas (with the interpreter's
 * path and version); this function compares every stored output and cross-check value with the recomputed one itself and counts them.
 * A program that prints "ok" gives no JSON and is a mismatch.
 */
export function runDerive(table: string, python: string = "python3"): ClosedFormSummary["derive"] {
  const key = `${python}|${table}`;
  const hit = deriveMemo.get(key);
  if (hit && hit.status !== "unavailable") return hit;
  const r = spawnSync(python, ["-I", join(ROOT, "benchmark", "reference", "derive.py"), "--table", table, "--json"], { encoding: "utf8", maxBuffer: 1 << 26 });
  const none = { compared: 0, interpreter: "", version: "" };
  const bad = (message: string): ClosedFormSummary["derive"] => ({ status: "mismatch", message, ...none });
  let res: ClosedFormSummary["derive"];
  if (r.error) res = { status: "unavailable", message: "not re-derived in this run (python3 not found)", ...none };
  else {
    let out: { interpreter?: unknown; version?: unknown; cases?: Record<string, { outputs: Record<string, number>; cross: { quantity: string; crossValue: number; formulaValue: number }[] }> } | undefined;
    try {
      out = JSON.parse(r.stdout ?? "");
    } catch {
      out = undefined;
    }
    if (r.status !== 0 || !out || typeof out.interpreter !== "string" || typeof out.version !== "string" || !out.cases) {
      res = bad(`the interpreter ${python} did not print the recomputed values as JSON (exit ${r.status}): ${`${r.stdout ?? ""}${r.stderr ?? ""}`.trim().slice(0, 200)}`);
    } else {
      const doc = JSON.parse(readFileSync(table, "utf8")) as { cases: { id: string; outputs: { name: string; value: number | null }[]; crossCheck: { status: string; comparison?: { quantity: string; crossValue: number; formulaValue: number }[] } }[] };
      const problems: string[] = [];
      let compared = 0;
      for (const c of doc.cases) {
        const got = out.cases[c.id];
        if (!got) {
          problems.push(`${c.id}: no derivation in derive.py`);
          continue;
        }
        for (const o of c.outputs) {
          const v = got.outputs[o.name];
          compared++;
          if (typeof v !== "number" || o.value === null || !closeTo(o.value, v, 1e-9)) problems.push(`${c.id}.${o.name}: stored ${o.value} vs recomputed ${v}`);
        }
        if (c.crossCheck.status === "done") {
          const stored = c.crossCheck.comparison ?? [];
          if (stored.length !== got.cross.length) problems.push(`${c.id}: cross-check comparison count differs`);
          else
            stored.forEach((m, k) => {
              compared += 2;
              const n = got.cross[k];
              if (m.quantity !== n.quantity || !closeTo(m.crossValue, n.crossValue, 1e-7) || !closeTo(m.formulaValue, n.formulaValue, 1e-9)) problems.push(`${c.id}: cross-check '${n.quantity}' differs from the stored values`);
            });
        }
      }
      for (const id of Object.keys(out.cases)) if (!doc.cases.some((c) => c.id === id)) problems.push(`${id}: derivation without a case in the table`);
      res = problems.length ? { ...bad(problems.slice(0, 6).join(" | ")), compared, interpreter: out.interpreter, version: out.version } : { status: "ok", message: `${compared} stored values compared`, compared, interpreter: out.interpreter, version: out.version };
    }
  }
  if (table === DEFAULT_TABLE) deriveMemo.set(key, res);
  return res;
}
const DEFAULT_TABLE = join(ROOT, "benchmark", "reference", "closed-form.json");

const baseName = (q: string) => q.replace(/\s*\(.*$/, "").trim();

export function closedFormSummary(tablePath: string = DEFAULT_TABLE, python: string = "python3"): ClosedFormSummary {
  const raw = JSON.parse(readFileSync(tablePath, "utf8"));
  const parsed = closedFormSchema.safeParse(raw);
  const cases: ClosedFormCase[] = parsed.success ? parsed.data.cases : [];
  const disagreements: string[] = [];
  const relDiffProblems: string[] = [];
  let crossDone = 0;
  let crossAgree = 0;
  let indepCases = 0;
  let indepAgree = 0;
  let outputs = 0;
  let withRoute = 0;
  const secondRoute: Record<string, number> = {};
  for (const c of cases) {
    outputs += c.outputs.length;
    secondRoute[c.secondRoute] = (secondRoute[c.secondRoute] ?? 0) + 1;
    if (c.crossCheck.status !== "done") continue;
    crossDone++;
    const bound = c.crossCheck.agreeWithin;
    let agrees = true;
    for (const m of c.crossCheck.comparison) {
      // the difference is recomputed from the two stored values: the stored relDiff is not trusted
      const recomputed = m.formulaValue !== 0 ? Math.abs(m.crossValue - m.formulaValue) / Math.abs(m.formulaValue) : m.relDiff;
      if (m.formulaValue !== 0 && !(Math.abs(recomputed - m.relDiff) <= 5e-7)) {
        relDiffProblems.push(`${c.id}: ${m.quantity}: stored relDiff ${m.relDiff} but its stored values give ${recomputed}`);
        agrees = false;
      }
      if (!(recomputed <= bound) || !(m.relDiff <= bound)) {
        relDiffProblems.push(`${c.id}: ${m.quantity}: relative difference ${Math.max(recomputed, m.relDiff)} is above the case's limit ${bound}`);
        agrees = false;
      }
    }
    if (c.secondRoute === "independent") {
      indepCases++;
      if (agrees) indepAgree++;
    }
    if (agrees) crossAgree++;
    else disagreements.push(`${c.id}: the stored cross-check does not agree within ${bound}`);
    const names = new Set(c.crossCheck.comparison.map((m) => baseName(m.quantity)));
    withRoute += c.outputs.filter((o) => names.has(o.name)).length;
  }
  let covered = 0;
  let agreeing = 0;
  let coveredOutputs = 0;
  let comparedOutputs = 0;
  const notCompared: string[] = [];
  for (const c of cases) {
    if (!(c.id in COVERED)) continue;
    covered++;
    coveredOutputs += c.outputs.length;
    const r = checkCovered(c);
    notCompared.push(...r.notCompared.map((n) => `${c.id}.${n}`));
    if (r.disagreements.length === 0 && r.outputs > 0) {
      agreeing++;
      comparedOutputs += r.compared.length;
    } else {
      comparedOutputs += r.compared.length - r.disagreements.length;
      disagreements.push(...r.disagreements);
    }
  }
  for (const id of Object.keys(COVERED)) if (!cases.some((c) => c.id === id)) disagreements.push(`${id}: covered by a function but not in the table`);
  const d = runDerive(tablePath, python);
  if (d.status === "mismatch") disagreements.push(`derive.py: ${d.message.split("\n").filter((l) => l.trim()).slice(0, 6).join(" | ")}`);
  return { cases: cases.length, schemaValid: parsed.success, crossChecksDone: crossDone, crossChecksAgreeing: crossAgree, outputs, outputsWithSecondRoute: withRoute, independentCases: indepCases, independentAgreeing: indepAgree, covered, agreeing, coveredOutputs, comparedOutputs, notCompared, secondRoute, relDiffProblems, derive: d, disagreements };
}

const isPublishedPass = (p: ProblemRef) => p.status === "pass" && p.keyOrigin === "published";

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

/** `evidence`: what verifiedEvidence() returned (undefined or null: none, and no grade above V1). */
export function computeGrades(loaded?: LoadedFile[], report?: Report, evidence?: Evidence | null, closedFormOverride?: ClosedFormSummary, statesOverride?: ReadonlyMap<string, AuditState>): GradeReport {
  loaded ??= loadProblems([join(ROOT, "benchmark", "problems"), join(ROOT, "benchmark", "private")], ROOT);
  report ??= buildReport(loaded);
  // evidence comes from verifiedEvidence() (re-derived in this process) or is absent: the stored file is never read here
  const stored = evidence ?? undefined;
  const problem = evidenceProblem(stored);
  const usable = problem ? undefined : stored;
  const inconsistencies: string[] = [];
  const closedForm = closedFormOverride ?? closedFormSummary();
  // the audit state of every published key: a grade of V2 needs a confirmed one
  const manifest = checkManifest(loaded.filter((l) => l.file.split(sep).join("/").startsWith("benchmark/problems/")), readManifest(ROOT));

  // ---- functions of src/eng, from the evidence (candidates are read from the source, not from the call map)
  const names = new Set(candidates().map((c) => c.fn));
  for (const n of Object.keys(EXCLUDED)) if (!names.has(n) && !/^[A-Z0-9_]+$/.test(n)) inconsistencies.push(`${n} is in EXCLUDED but is not an exported function of src/eng`);
  const functions: FunctionGrade[] = usable
    ? Object.entries(usable.functions).sort(([a], [b]) => a.localeCompare(b)).map(([fn, e]) => {
        const fields = Object.entries(e.fields).map(([name, u]) => ({ name, keyChecked: confirmedBothWays(u, statesOverride ?? manifest.usable), keyCheckedUnaudited: killedBothWays(u) && !confirmedBothWays(u, statesOverride ?? manifest.usable) }));
        const keyChecked = e.shape === "record" ? fields.some((f) => f.keyChecked) : e.shape === "none" ? false : confirmedBothWays(e.whole, statesOverride ?? manifest.usable);
        const keyCheckedUnaudited = !keyChecked && (e.shape === "record" ? fields.some((f) => f.keyCheckedUnaudited) : e.shape === "none" ? false : killedBothWays(e.whole));
        return { fn, module: e.module, excluded: fn in EXCLUDED, shape: e.shape, calledInBenchmark: e.calledInBenchmark, keyChecked, keyCheckedUnaudited, fields: e.shape === "record" ? fields : [] };
      })
    : [];
  for (const f of functions) if (f.excluded && CALCS.some((c) => nameOf(c.id) === f.fn)) inconsistencies.push(`${f.fn} is in EXCLUDED but has a catalog entry`);
  const exportedNames = new Set(candidates().map((c) => c.fn));

  // ---- calculations: a grade per result from the evidence; the entry is the lowest
  const entries = gradeEntries(usable, CALCS, statesOverride ?? manifest.usable);
  const calculations: CalcGrade[] = CALCS.map((c, i) => {
    const fn = nameOf(c.id);
    const e = entries[i];
    if (!exportedNames.has(fn)) inconsistencies.push(`${c.id}: ${fn} is not an exported function of src/eng`);
    const bad = exampleReproducesMessage(c);
    if (bad) inconsistencies.push(`${c.id}: the catalog example does not reproduce (${bad})`);
    const evidenceLines = Object.entries(e.results).map(([r, g]) => `${r}: ${g.grade}${g.via ? ` (image of ${g.via}, checked by a published key)` : ""}${g.helper ? ` (helper ${g.helper} is key-checked; the result field is not)` : ""}`);
    return { id: c.id, fn, grade: e.grade as Grade, evidence: bad ? [`result grades: ${evidenceLines.join("; ")}`] : ["catalog example reproduces", ...evidenceLines], results: e.results, ungraded: e.ungraded, derivedKeyed: e.derivedKeyed, secondExample: e.secondExample };
  });
  for (const d of secondExamples().differing) inconsistencies.push(`second-author example ${d.key}: ${d.detail.join("; ")}`);
  if (usable) {
    for (const c of CALCS) {
      const d = calculations.find((x) => x.id === c.id)!;
      if (c.keyed !== d.derivedKeyed) inconsistencies.push(`${c.id}: keyed is "${c.keyed}" but the evidence gives "${d.derivedKeyed}"`);
    }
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

  return { loaded, report, evidence: usable, evidenceProblem: problem, closedForm, manifest, functions, calculations, solvers, seedRules, reviewRules, checks, inconsistencies };
}
