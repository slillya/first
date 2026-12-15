// Deterministic benchmark runner: load problems, run those with a solver,
// compare with the key, build a per-section report. No network, no API key.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import spec from "./spec.json";
import { ProblemSchema, type Problem } from "./schema";
import { SOLVERS, boundaryCall, getByPath, resolveArgs, resultUnit } from "./solvers";
import { usesBoundary } from "./solver-types";
import { convert, unitDimension } from "./units";

export type Status = "pass" | "fail" | "notCovered" | "keySuspect";

export interface AskResult {
  quantity: string;
  unit: string;
  expected: number;
  actual: number | null;
  /** Relative error |actual - expected| / |expected| (absolute error when expected is 0) */
  error: number | null;
  tolerance: number;
  pass: boolean;
}

/** One call a solver of the new kind made through the door: the entry and, for each numeric argument, the unit it arrived with (null: a bare number). */
export interface DoorCall {
  id: string;
  args: { name: string; unit: string | null }[];
}
/** What the runner saw at the door in the run of one problem (solvers of the new kind only): the calls, and for each ask the entry reply the picked leaf is (null: not a reply, the solver's own arithmetic). */
export interface DoorRecord {
  calls: DoorCall[];
  picks: { quantity: string; id: string | null; result: string | null }[];
}

/** The unit a value carries into an argument: the unit of a {value, unit} (or of the first one inside a list or object), null for a bare number, undefined when no number is in it. */
function unitCarried(v: unknown): string | null | undefined {
  if (typeof v === "number") return null;
  if (v === null || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(v) && Object.keys(o).length === 2 && typeof o.value === "number" && typeof o.unit === "string") return o.unit;
  if (!Array.isArray(v) && Object.keys(o).length === 2 && Array.isArray(o.value) && typeof o.unit === "string") return o.unit;
  let bare = false;
  for (const x of Array.isArray(v) ? v : Object.values(o)) {
    const u = unitCarried(x);
    if (typeof u === "string") return u;
    if (u === null) bare = true;
  }
  return bare ? null : undefined;
}

export interface ProblemResult {
  id: string;
  topic: string;
  section: string;
  source: string;
  status: Status;
  keyOrigin: Problem["keyOrigin"];
  asks: AskResult[];
  /** Solver exception, or why an ask could not be evaluated */
  message?: string;
  /** Solvers of the new kind: what the run sent through the door (made by the runner, not declared by the solver). */
  door?: DoorRecord;
}

export interface SectionRow {
  id: string;
  name: string;
  questions: [number, number];
  problems: number;
  passed: number;
  failed: number;
  notCovered: number;
  keySuspect: number;
  /** Passing problems whose key is published (externally keyed) */
  publishedPassed: number;
}

export interface Report {
  sections: SectionRow[];
  totals: Omit<SectionRow, "id" | "name" | "questions">;
  /** Pass rate over problems that were run and are not key-suspect; null when none ran */
  passRate: number | null;
  failures: ProblemResult[];
  keySuspect: ProblemResult[];
  invalid: { file: string; message: string }[];
  results: ProblemResult[];
}

export interface LoadedFile {
  file: string;
  problem?: Problem;
  error?: string;
}

const IGNORED = new Set(["template.json"]);

function walk(dir: string, out: string[]) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".json") && !IGNORED.has(name)) out.push(p);
  }
}

/** Parse and validate one problem's JSON text. */
export function parseProblem(text: string, opts: { defaultKeyOrigin?: "published" } = {}): { problem?: Problem; error?: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { error: `invalid JSON: ${(e as Error).message}` };
  }
  // only the held-out exam loader names a default: its files are all published keys by construction and are not edited here
  if (opts.defaultKeyOrigin && raw && typeof raw === "object" && !("keyOrigin" in raw)) raw = { ...(raw as object), keyOrigin: opts.defaultKeyOrigin };
  const r = ProblemSchema.safeParse(raw);
  if (!r.success) return { error: r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ") };
  const p = r.data;
  // Units must agree in dimension between a given's use and an ask's pick unit.
  for (const a of p.asks) {
    const pick = p.solver?.pick[a.quantity];
    if (pick && typeof pick === "object" && unitDimension(pick.unit) !== unitDimension(a.unit))
      return { error: `ask "${a.quantity}": pick unit ${pick.unit} and ask unit ${a.unit} differ in dimension` };
  }
  return { problem: p };
}

/** Load every *.json under the given directories (template.json is skipped). Duplicate ids are errors. */
export function loadProblems(dirs: string[], root: string, opts: { defaultKeyOrigin?: "published" } = {}): LoadedFile[] {
  const files: string[] = [];
  for (const d of dirs) walk(d, files);
  const out: LoadedFile[] = [];
  const seen = new Map<string, string>();
  for (const f of files) {
    const rel = relative(root, f);
    const { problem, error } = parseProblem(readFileSync(f, "utf8"), opts);
    if (error || !problem) {
      out.push({ file: rel, error });
      continue;
    }
    const dup = seen.get(problem.id);
    if (dup) {
      out.push({ file: rel, error: `duplicate id "${problem.id}" (also in ${dup})` });
      continue;
    }
    seen.set(problem.id, rel);
    out.push({ file: rel, problem });
  }
  return out;
}

export function compare(expected: number, actual: number, tolerance: number): { error: number; pass: boolean } {
  if (!Number.isFinite(actual)) return { error: Infinity, pass: false };
  const diff = Math.abs(actual - expected);
  if (expected === 0) return { error: diff, pass: diff < 1e-9 };
  const error = diff / Math.abs(expected);
  return { error, pass: error <= tolerance };
}

export function runProblem(p: Problem): ProblemResult {
  const base = { keyOrigin: p.keyOrigin, id: p.id, topic: p.topic, section: p.topic.split(".")[0], source: p.source.id };
  const empty = p.asks.map((a) => ({ quantity: a.quantity, unit: a.unit, expected: a.answer, actual: null, error: null, tolerance: a.tolerance, pass: false }));
  if (!p.solver) return { ...base, status: p.keySuspect ? "keySuspect" : "notCovered", asks: empty };
  const solver = SOLVERS[p.solver.fn];
  if (!solver) return { ...base, status: p.keySuspect ? "keySuspect" : "fail", asks: empty, message: `no solver named "${p.solver.fn}" in benchmark/solvers.ts` };
  let result: unknown;
  const door: DoorRecord | undefined = usesBoundary(solver) ? { calls: [], picks: [] } : undefined;
  const replies: { id: string; results: Record<string, unknown> }[] = [];
  const recordingCall: typeof boundaryCall = (id, args) => {
    const results = boundaryCall(id, args);
    door!.calls.push({ id, args: Object.entries(args).flatMap(([name, v]) => { const u = unitCarried(v); return u === undefined ? [] : [{ name, unit: u }]; }) });
    replies.push({ id, results });
    return results;
  };
  try {
    result = solver.run(resolveArgs(p), door ? recordingCall : boundaryCall);
  } catch (e) {
    return { ...base, status: p.keySuspect ? "keySuspect" : "fail", asks: empty, message: `solver threw: ${(e as Error).message}` };
  }
  const asks: AskResult[] = [];
  const problems: string[] = [];
  for (const a of p.asks) {
    const pick = p.solver.pick[a.quantity];
    const path = typeof pick === "string" ? pick : pick.path;
    // New kind of solver: the leaf the path names is {value, unit}, the unit being the entry's own; old kind: the solver's table.
    const leaf = path === "" || path === "." ? result : getByPath(result, path);
    // A solver of the new kind must hand back {value, unit} at the path: the unit comes from the catalog entry, never from the pick.
    if (usesBoundary(solver) && !(leaf !== null && typeof leaf === "object" && typeof (leaf as { value?: unknown }).value === "number" && typeof (leaf as { unit?: unknown }).unit === "string")) {
      problems.push(`"${a.quantity}": solver "${p.solver.fn}" is of the new kind and must return {value, unit} at "${path}"`);
      asks.push({ quantity: a.quantity, unit: a.unit, expected: a.answer, actual: null, error: null, tolerance: a.tolerance, pass: false });
      continue;
    }
    if (door) {
      let hit: { id: string; name: string } | null = null;
      for (const r of replies) for (const [name, v] of Object.entries(r.results)) if (v === leaf) hit = { id: r.id, name };
      door.picks.push({ quantity: a.quantity, id: hit?.id ?? null, result: hit?.name ?? null });
    }
    const pairUnit = usesBoundary(solver) && leaf !== null && typeof leaf === "object" && typeof (leaf as { unit?: unknown }).unit === "string" ? (leaf as { unit: string }).unit : undefined;
    const declared = pairUnit ?? resultUnit(solver, path);
    const fail = (why: string) => {
      problems.push(`"${a.quantity}": ${why}`);
      asks.push({ quantity: a.quantity, unit: a.unit, expected: a.answer, actual: null, error: null, tolerance: a.tolerance, pass: false });
    };
    // The unit the function reports in must be declared: by the solver registry, or by the pick when the solver does not say. Never assumed.
    const pickUnit = typeof pick === "object" ? pick.unit : undefined;
    if (declared && pickUnit && declared !== pickUnit) {
      fail(`pick unit ${pickUnit} conflicts with the unit ${declared} that solver "${p.solver.fn}" declares for "${path}"`);
      continue;
    }
    const reportedUnit = declared ?? pickUnit;
    if (!reportedUnit) {
      fail(`result unit for "${path}" is not declared by solver "${p.solver.fn}" or by the pick`);
      continue;
    }
    const raw = pairUnit !== undefined ? (leaf as { value: unknown }).value : leaf;
    if (typeof raw !== "number") {
      fail(`result field "${path}" is ${raw === undefined ? "missing" : "not a number"}`);
      continue;
    }
    if (unitDimension(reportedUnit) !== unitDimension(a.unit)) {
      fail(`result unit ${reportedUnit} and ask unit ${a.unit} differ in dimension`);
      continue;
    }
    const actual = convert(raw, reportedUnit, a.unit);
    const c = compare(a.answer, actual, a.tolerance);
    asks.push({ quantity: a.quantity, unit: a.unit, expected: a.answer, actual, error: c.error, tolerance: a.tolerance, pass: c.pass });
  }
  const pass = problems.length === 0 && asks.every((x) => x.pass);
  const status: Status = p.keySuspect ? "keySuspect" : pass ? "pass" : "fail";
  return { ...base, status, asks, message: problems.length ? problems.join("; ") : undefined, ...(door ? { door } : {}) };
}

export function buildReport(loaded: LoadedFile[]): Report {
  const results = loaded.filter((l) => l.problem).map((l) => runProblem(l.problem!));
  const invalid = loaded.filter((l) => l.error).map((l) => ({ file: l.file, message: l.error! }));
  const sections: SectionRow[] = spec.sections.map((s) => ({
    id: s.id,
    name: s.name,
    questions: s.questions as [number, number],
    problems: 0, passed: 0, failed: 0, notCovered: 0, keySuspect: 0, publishedPassed: 0,
  }));
  for (const r of results) {
    const row = sections.find((s) => s.id === r.section)!;
    row.problems++;
    if (r.status === "pass") {
      row.passed++;
      if (r.keyOrigin === "published") row.publishedPassed++;
    }
    else if (r.status === "fail") row.failed++;
    else if (r.status === "notCovered") row.notCovered++;
    else row.keySuspect++;
  }
  const sum = (k: "problems" | "passed" | "failed" | "notCovered" | "keySuspect" | "publishedPassed") => sections.reduce((a, s) => a + s[k], 0);
  const totals = { problems: sum("problems"), passed: sum("passed"), failed: sum("failed"), notCovered: sum("notCovered"), keySuspect: sum("keySuspect"), publishedPassed: sum("publishedPassed") };
  const ran = totals.passed + totals.failed;
  return {
    sections,
    totals,
    passRate: ran ? totals.passed / ran : null,
    failures: results.filter((r) => r.status === "fail"),
    keySuspect: results.filter((r) => r.status === "keySuspect"),
    invalid,
    results,
  };
}

/** Exit code the CLI should use: non-zero for any failed non-suspect problem or any invalid file. */
export function exitCode(r: Report): number {
  return r.failures.length > 0 || r.invalid.length > 0 ? 1 : 0;
}

const pad = (s: string | number, n: number, right = false) => (right ? String(s).padStart(n) : String(s).padEnd(n));

export function formatReport(r: Report): string {
  const lines: string[] = [];
  lines.push(`${spec.title} (${spec.totalQuestions} questions, effective ${spec.effective})`);
  lines.push("");
  lines.push(`${pad("Section", 40)}${pad("Qs", 8)}${pad("Probs", 7, true)}${pad("Pass", 6, true)}${pad("Fail", 6, true)}${pad("NotCov", 8, true)}${pad("Suspect", 9, true)}${pad("Ext", 5, true)}`);
  for (const s of r.sections)
    lines.push(`${pad(`${s.id}. ${s.name}`, 40)}${pad(`${s.questions[0]}-${s.questions[1]}`, 8)}${pad(s.problems, 7, true)}${pad(s.passed, 6, true)}${pad(s.failed, 6, true)}${pad(s.notCovered, 8, true)}${pad(s.keySuspect, 9, true)}${pad(s.publishedPassed, 5, true)}`);
  const t = r.totals;
  lines.push(`${pad("Total", 48)}${pad(t.problems, 7, true)}${pad(t.passed, 6, true)}${pad(t.failed, 6, true)}${pad(t.notCovered, 8, true)}${pad(t.keySuspect, 9, true)}${pad(t.publishedPassed, 5, true)}`);
  lines.push("Ext = passing problems with a published key (externally keyed); plan-reference and original keys are not counted.");
  lines.push("");
  lines.push(r.passRate == null ? "Pass rate: n/a (no problem has a solver yet)" : `Pass rate: ${(r.passRate * 100).toFixed(1)}% of ${t.passed + t.failed} problems run (key-suspect excluded)`);
  for (const f of r.failures) {
    lines.push("");
    lines.push(`FAIL ${f.id} (${f.topic}, ${f.source})${f.message ? ": " + f.message : ""}`);
    for (const a of f.asks.filter((x) => !x.pass))
      lines.push(`  ${a.quantity}: key ${a.expected} ${a.unit}, got ${a.actual == null ? "n/a" : a.actual.toPrecision(6)}${a.error != null ? ` (error ${(a.error * 100).toFixed(2)}%, tolerance ${(a.tolerance * 100).toFixed(1)}%)` : ""}`);
  }
  for (const k of r.keySuspect) lines.push(`SUSPECT ${k.id} (${k.topic}, ${k.source}): excluded from the pass rate`);
  for (const i of r.invalid) lines.push(`INVALID ${i.file}: ${i.message}`);
  return lines.join("\n");
}
