// npm run scoreboard [-- --json]
// One page that says how far each part of the system has been checked. Every figure is derived from the code, the
// benchmark and the tests (benchmark/grades.ts, benchmark/properties.ts); nothing on it is typed in. It needs no network,
// no database and no data drive. Exit code 1 when any built board is red, 3 when no board is red but a check could not run (INCOMPLETE) (a benchmark failure, a closed-form disagreement,
// a property failure, a grade inconsistency); the boards of master plan section 12.1 that are not built say so.
import { verifiedEvidence } from "../benchmark/mutation";
import { doorRuns, solverRuns, unitLabelCoverage } from "../benchmark/unitlabels";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { CALCS } from "../src/eng/catalog";
import { runIntegrity } from "../benchmark/reference/integrity-scan";
import { secondExamples } from "../benchmark/reference/second";
import { GRADES, ROOT, closedFormSummary, computeGrades, countByGrade, type CalcGrade, type Grade, type GradeReport } from "../benchmark/grades";
import { checkDeclaredProperties, checkDimensionalScaling, domainSummary, checkToolBoundary, checkUnitInvariance, type Failure } from "../benchmark/properties";

/** Boards of the plan (section 12.1) that this page builds, by number. The other rows of that table are listed as not built. */
export const BUILT_BOARDS: Record<number, string> = { 1: "benchmark", 2: "closed-form", 11: "properties" };

export interface Board {
  number: number;
  name: string;
  referee: string;
  gate: string;
}

/** The scoreboard table of section 12.1, read from the plan. */
export function planBoards(): Board[] {
  const text = readFileSync(join(ROOT, "docs", "dezeigner-master-plan.md"), "utf8");
  const start = text.indexOf("### 12.1 Scoreboards");
  const end = text.indexOf("### 12.2", start);
  if (start < 0 || end < 0) throw new Error("scoreboard: section 12.1 not found in docs/dezeigner-master-plan.md");
  const boards: Board[] = [];
  for (const line of text.slice(start, end).split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    if (cells.length >= 5 && /^\d+$/.test(cells[1])) boards.push({ number: Number(cells[1]), name: cells[2], referee: cells[3], gate: cells[4] });
  }
  if (boards.length === 0) throw new Error("scoreboard: no board rows found in section 12.1 of the plan");
  return boards;
}

export interface Scoreboard {
  benchmark: {
    sections: { id: string; name: string; problems: number; passed: number; failed: number; keySuspect: number; notCovered: number; publishedPassed: number }[];
    totals: { problems: number; passed: number; failed: number; keySuspect: number; notCovered: number; publishedPassed: number };
    failures: string[];
    invalid: string[];
    suspect: string[];
  };
  closedForm: Omit<GradeReport["closedForm"], never>;
  grades: {
    calculations: { total: number; byGrade: Record<Grade, number> };
    solvers: { total: number; byGrade: Record<Grade, number> };
    seedRules: { total: number; byGrade: Record<Grade, number> };
    reviewRules: { total: number; byGrade: Record<Grade, number> };
    checks: { total: number; byGrade: Record<string, number> };
    functions: { total: number; excluded: number; wholeChecked: number; wholeTotal: number; recordsChecked: number; recordsTotal: number; fieldsChecked: number; fieldsTotal: number };
    publishedKeys: { total: number; confirmed: number; byEvaluation: number; suspect: string[]; differs: number; notAudited: number; problems: string[]; unauditedEntries: number };
    secondExamples: { cases: number; calculations: number; compared: number; agree: number; ruled: number; refused: number; differing: string[]; leftOut: string[]; aloneCount: number; alone: string[] };
    entries: { allV2: number; someV2: number; v2: number; v2Single: number; v2Units: number; v2UnitsSingle: number; noneV2: number; partial: { id: string; unchecked: string[] }[]; lost: string[] };
    evidenceProblem: string | null;
    inconsistencies: string[];
  };
  properties: {
    P1: { name: string; tested: number; skipped: number; failing: number; failures: Failure[] };
    P2: { name: string; tested: number; replaced: number; replacedEntries: string[]; adjusted: Record<string, number>; exempt: Record<string, number>; failing: number; failures: Failure[] };
    P3: { name: string; entries: number; statements: number; failing: number; failures: Failure[] };
    P4: { name: string; tested: number; probes: number; errors: number; finite: number; failing: number; failures: Failure[]; acceptedNonPositive: number; negativeResults: number; undeclared: number; notFiniteDeclared: number; domains: Record<string, number>; named: string[] };
    unitLabels: { entries: number; confirmed: number; byBasis: Record<string, number>; labelCounts: { total: number; confirmed: number; byBasis: Record<string, number>; publishedBlind: number }; entryCounts: { any: { all: number; some: number; none: number }; published: { all: number; some: number; none: number } }; complete: number; newKind: { solvers: number; of: number }; bare: { id: string; arg: string; problem: string }[]; unconfirmed: string[]; mismatches: Failure[] };
  };
  /** What the exam-integrity scan found and could not find (judgements and the planted-sentence blind spot). */
  integrity: string[];
  /** RED reasons from the scan: a hit no list judges, a judgement no hit matches. */
  integrityProblems: string[];
  notBuilt: Board[];
  red: string[];
  /** Checks that could not run in this environment: the verdict is INCOMPLETE, not GREEN. */
  incomplete: string[];
}

/** Problem files under benchmark/private other than the template (a private book's problems are never part of the committed evidence). */
export function privateFiles(root: string = ROOT): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir).sort()) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".json") && f !== "template.json") out.push(p.slice(root.length + 1));
    }
  };
  const d = join(root, "benchmark", "private");
  if (existsSync(d)) walk(d);
  return out;
}

export async function collect(opts: { table?: string; python?: string } = {}): Promise<Scoreboard> {
  const verified = await verifiedEvidence();
  const g: GradeReport = computeGrades(undefined, undefined, verified.evidence ?? null, opts.table || opts.python ? closedFormSummary(opts.table, opts.python) : undefined);
  const r = g.report;
  const p1 = await checkUnitInvariance();
  const p2 = checkDimensionalScaling();
  const p3 = checkDeclaredProperties();
  const p4 = checkToolBoundary();
  const labels = unitLabelCoverage(CALCS, undefined, solverRuns(g.loaded, g.report), doorRuns(g.report, CALCS, g.loaded));
  const count = (xs: { grade: Grade }[]) => ({ total: xs.length, byGrade: countByGrade(xs) });
  const cf = g.closedForm;
  const integrity = runIntegrity();
  const fns = g.functions.filter((f) => !f.excluded && f.shape !== "none");
  const whole = fns.filter((f) => f.shape !== "record");
  const recs = fns.filter((f) => f.shape === "record");
  const allFields = recs.flatMap((f) => f.fields);
  const v2Count = (c: (typeof g.calculations)[number]) => Object.values(c.results).filter((x) => x.grade === "V2").length;
  const graded = (c: (typeof g.calculations)[number]) => Object.keys(c.results).length;
  const sb: Scoreboard = {
    benchmark: {
      sections: r.sections.map((s) => ({ id: s.id, name: s.name, problems: s.problems, passed: s.passed, failed: s.failed, keySuspect: s.keySuspect, notCovered: s.notCovered, publishedPassed: s.publishedPassed })),
      totals: r.totals,
      failures: r.failures.map((f) => f.id),
      invalid: r.invalid.map((i) => `${i.file}: ${i.message}`),
      suspect: r.keySuspect.map((k) => k.id),
    },
    closedForm: cf,
    grades: {
      calculations: count(g.calculations),
      solvers: count(g.solvers),
      seedRules: count(g.seedRules),
      reviewRules: count(g.reviewRules),
      checks: { total: g.checks.total, byGrade: g.checks.byGrade },
      functions: {
        total: g.functions.length,
        excluded: g.functions.filter((f) => f.excluded).length,
        wholeChecked: whole.filter((f) => f.keyChecked).length,
        wholeTotal: whole.length,
        recordsChecked: recs.filter((f) => f.keyChecked).length,
        recordsTotal: recs.length,
        fieldsChecked: allFields.filter((f) => f.keyChecked).length,
        fieldsTotal: allFields.length,
      },
      publishedKeys: { total: g.manifest.total, confirmed: g.manifest.confirmed, byEvaluation: g.manifest.byEvaluation, suspect: g.manifest.suspect, differs: g.manifest.differs, notAudited: g.manifest.notAudited, problems: g.manifest.problems, unauditedEntries: g.calculations.filter((c) => c.grade !== "V2" && Object.values(c.results).every((r) => r.grade === "V2" || r.unaudited) && Object.values(c.results).some((r) => r.unaudited)).length },
      secondExamples: (() => {
        const r = secondExamples();
        const alone = g.calculations.filter((c) => c.grade !== "V2" && !Object.values(c.results).some((r) => r.unaudited) && c.secondExample === "none").map((c) => c.id);
        return { cases: r.cases.length, calculations: r.calculations, compared: r.compared, agree: r.agree, ruled: r.ruled, refused: r.refused, differing: r.differing.map((d) => d.key), leftOut: r.leftOut, aloneCount: alone.length, alone };
      })(),
      entries: {
        ...v2Basis(g.calculations),
        allV2: g.calculations.filter((c) => graded(c) > 0 && v2Count(c) === graded(c)).length,
        someV2: g.calculations.filter((c) => v2Count(c) > 0 && v2Count(c) < graded(c)).length,
        noneV2: g.calculations.filter((c) => v2Count(c) === 0).length,
        partial: g.calculations.filter((c) => v2Count(c) > 0 && v2Count(c) < graded(c)).map((c) => ({ id: c.id, unchecked: Object.entries(c.results).filter(([, r]) => r.grade !== "V2").map(([n]) => n) })),
        lost: [],
      },
      evidenceProblem: verified.problem ?? g.evidenceProblem ?? null,
      inconsistencies: g.inconsistencies,
    },
    properties: {
      P1: { name: "unit invariance", tested: p1.tested, skipped: p1.noConvertibleArgument.length, failing: p1.failures.length, failures: p1.failures },
      P2: { name: "dimensional scaling", tested: p2.tested, replaced: p2.replaced, replacedEntries: p2.replacedEntries, adjusted: Object.fromEntries(Object.entries(p2.adjusted).map(([k, v]) => [k, v.length])), exempt: Object.fromEntries(Object.entries(p2.exempt).map(([k, v]) => [k, v.length])), failing: p2.failures.length, failures: p2.failures },
      P3: { name: "declared properties", entries: p3.entries, statements: p3.statements, failing: p3.failures.length, failures: p3.failures },
      P4: { name: "tool boundary", tested: p4.tested, probes: p4.probes, errors: p4.errors, finite: p4.finite, failing: p4.failures.length, failures: p4.failures, acceptedNonPositive: p4.acceptedNonPositive.length, negativeResults: p4.negativeResults.length, undeclared: p4.undeclared.length, notFiniteDeclared: p4.notFiniteDeclared, domains: domainSummary(), named: [...new Set(p4.acceptedNonPositive.map((x) => `${x.id}.${x.arg}: ${x.reason}`))] },
      unitLabels: { entries: labels.entries.length, confirmed: labels.confirmed, byBasis: labels.byBasis, labelCounts: labels.labelCounts, entryCounts: labels.entryCounts, complete: labels.complete, newKind: labels.newKind, bare: labels.bare, unconfirmed: labels.unconfirmed, mismatches: labels.mismatches.map((m) => ({ id: m.id, message: `unit label: ${m.message}` })) },
    },
    integrity: integrity.lines,
    integrityProblems: [...integrity.unjudged.map((u) => `exam integrity: unjudged hit: ${u}`), ...integrity.stale.map((x) => `exam integrity: ${x}`)],
    notBuilt: planBoards().filter((b) => !(b.number in BUILT_BOARDS)),
    red: [],
    incomplete: [],
  };
  const red = sb.red;
  for (const x of sb.integrityProblems) red.push(x);
  if (sb.properties.unitLabels.mismatches.length) red.push(`unit labels: ${sb.properties.unitLabels.mismatches.length} label(s) disagree with a solver's declared unit`);
  const t = sb.benchmark.totals;
  if (t.failed > 0) red.push(`benchmark: ${t.failed} problem(s) fail: ${sb.benchmark.failures.join(", ")}`);
  if (sb.benchmark.invalid.length) red.push(`benchmark: ${sb.benchmark.invalid.length} invalid problem file(s)`);
  if (!cf.schemaValid) red.push("closed-form: the table does not validate against its schema");
  if (cf.crossChecksAgreeing !== cf.crossChecksDone || cf.crossChecksDone !== cf.cases) red.push(`closed-form: ${cf.cases - cf.crossChecksAgreeing} case(s) without an agreeing cross-check`);
  for (const x of cf.relDiffProblems) red.push(`closed-form: ${x}`);
  if (cf.agreeing !== cf.covered) red.push(`closed-form: ${cf.covered - cf.agreeing} covered case(s) disagree with their function`);
  if (cf.derive.status === "mismatch") red.push(`closed-form: derive.py does not reproduce the stored values: ${cf.derive.message.split("\n").filter((l) => l.trim()).slice(0, 4).join(" | ")}`);
  if (cf.derive.status === "unavailable") sb.incomplete.push(cf.derive.message);
  for (const k of ["P1", "P2", "P3", "P4"] as const) if (sb.properties[k].failing) red.push(`properties ${k}: ${sb.properties[k].failing} failure(s)`);
  if (sb.grades.evidenceProblem) red.push(sb.grades.evidenceProblem);
  for (const m of g.manifest.problems) red.push(`published keys: ${m}`);
  const priv = privateFiles();
  if (priv.length) red.push(`benchmark/private holds ${priv.length} problem file(s) (${priv.slice(0, 3).join(", ")}${priv.length > 3 ? ", ..." : ""}): the mutation evidence and the exam are made without them, so this page is not the page of the committed tree; move them away`);
  if (g.inconsistencies.length) red.push(`grades: ${g.inconsistencies.length} inconsistenc${g.inconsistencies.length === 1 ? "y" : "ies"}`);
  return sb;
}

const pad = (s: string | number, n: number, right = false) => (right ? String(s).padStart(n) : String(s).padEnd(n));
/** What the V2 entries rest on, computed from the grades: entries whose key-checking problems are a single problem, and the same for the function units behind them. */
function v2Basis(calcs: CalcGrade[]) {
  const v2 = calcs.filter((c) => c.grade === "V2");
  const problems = (c: (typeof v2)[number]) => new Set(Object.values(c.results).flatMap((r) => r.problems ?? []));
  const units = new Map<string, number>();
  for (const c of v2) for (const r of Object.values(c.results)) if (r.via) units.set(r.via, r.problems?.length ?? 0);
  return { v2: v2.length, v2Single: v2.filter((c) => problems(c).size === 1).length, v2Units: units.size, v2UnitsSingle: [...units.values()].filter((n) => n === 1).length };
}
const grades = (by: Record<string, number>) => GRADES.filter((x) => x in by && (by[x] > 0 || x <= "V2")).map((x) => `${x} ${by[x] ?? 0}`).join("   ");

/** The built boards, how many pass (no RED line about the board) and how many of the plan are not built. */
export function boardCounts(sb: Scoreboard): { built: number; pass: number; notBuilt: number; failing: string[] } {
  const prefix: Record<number, RegExp> = { 1: /^benchmark:/, 2: /^closed-form:/, 11: /^(properties|unit labels)/ };
  const failing = Object.entries(BUILT_BOARDS).filter(([n]) => sb.red.some((r) => prefix[Number(n)]?.test(r))).map(([n, name]) => `${n} ${name}`);
  const built = Object.keys(BUILT_BOARDS).length;
  return { built, pass: built - failing.length, notBuilt: sb.notBuilt.length, failing };
}

export function render(sb: Scoreboard): string {
  const L: string[] = [];
  const t = sb.benchmark.totals;
  L.push("SCOREBOARD: how far each part has been checked");
  L.push("");
  const own = t.passed - t.publishedPassed;
  const allOwn = sb.benchmark.sections.filter((x) => x.passed > 0 && x.publishedPassed === 0).map((x) => `all ${x.passed} of section ${x.id}`);
  L.push(`1. Benchmark by exam section (answer keys: ${t.publishedPassed} of the ${t.passed} passing problems have published keys from course solutions; ${own} have plan-reference or original keys${allOwn.length ? `, including ${allOwn.join(" and ")}` : ""})`);
  L.push(`${pad("Section", 42)}${pad("Probs", 7, true)}${pad("Pass", 6, true)}${pad("Fail", 6, true)}${pad("Suspect", 9, true)}${pad("Pub-pass", 10, true)}`);
  for (const s of sb.benchmark.sections) L.push(`${pad(`${s.id}. ${s.name}`, 42)}${pad(s.problems, 7, true)}${pad(s.passed, 6, true)}${pad(s.failed, 6, true)}${pad(s.keySuspect, 9, true)}${pad(s.publishedPassed, 10, true)}`);
  L.push(`${pad("Total", 42)}${pad(t.problems, 7, true)}${pad(t.passed, 6, true)}${pad(t.failed, 6, true)}${pad(t.keySuspect, 9, true)}${pad(t.publishedPassed, 10, true)}`);
  L.push("Pub-pass: passing problems with a published key. Suspect keys are listed, not counted: " + (sb.benchmark.suspect.join(", ") || "none"));
  L.push("");
  const c = sb.closedForm;
  L.push("2. Closed-form table");
  L.push(`cases ${c.cases}   schema ${c.schemaValid ? "valid" : "INVALID"}`);
  L.push(`second route (relative difference recomputed from the stored values): ${c.outputsWithSecondRoute} of ${c.outputs} outputs in ${c.cases} cases`);
  L.push(`cases with an independent second route (a different method, not the same algebra or integrand): ${c.independentCases} of ${c.cases}; of these ${c.independentAgreeing} agree within their limit; the other ${c.cases - c.independentCases} cases are recomputed by the same route (derive.py), and ${c.crossChecksAgreeing} of the ${c.crossChecksDone} cases that carry any comparison agree`);
  L.push(`second route is: ${Object.entries(c.secondRoute).map(([k, n]) => `${k} ${n}`).join(", ")}`);
  L.push(`a project function agrees on ${c.comparedOutputs} of ${c.coveredOutputs} outputs in ${c.covered} cases (${c.agreeing} cases agree on every output compared)`);
  if (c.notCompared.length) L.push(`   not compared (no project function computes them): ${c.notCompared.join(", ")}`);
  L.push(c.derive.status === "ok" ? `re-derived from the stated formulas by derive.py, which printed its values and the scoreboard compared them: ${c.derive.compared} stored values in ${c.cases} cases, all reproduced; interpreter ${c.derive.interpreter} (Python ${c.derive.version})` : c.derive.status === "unavailable" ? c.derive.message : "re-derived by derive.py: MISMATCH (see RED)");
  L.push("");
  const g = sb.grades;
  L.push("3. Grades (V0 entered, V1 self-consistent, V2 a published key confirmed against its source checks the function, shown by mutation evidence)");
  L.push(`published keys ${g.publishedKeys.total}; confirmed against the source ${g.publishedKeys.confirmed}${g.publishedKeys.byEvaluation ? ` (${g.publishedKeys.byEvaluation} by evaluating the source's formula)` : ""}${g.publishedKeys.suspect.length ? `; of these ${g.publishedKeys.suspect.length} marked suspect because the source itself is wrong, not used (${g.publishedKeys.suspect.join(", ")})` : ""}; differ ${g.publishedKeys.differs}; not audited ${g.publishedKeys.notAudited} (benchmark/reference/published-keys.json; a calculation is V2 only when a confirmed key checks it)`);
  L.push(`calculations (${g.calculations.total})   ${grades(g.calculations.byGrade)}`);
  {
    const sv = g.solvers.byGrade;
    L.push(`solvers (${g.solvers.total})   run by a passing published problem ${sv.V2}; only by a passing plan-reference or original problem ${sv.V1}; not run by a passing problem ${sv.V0}   (the benchmark's own run, not a mutation result)`);
  }
  L.push(`seed rules (${g.seedRules.total})   ${grades(g.seedRules.byGrade)}`);
  L.push(`review rules (${g.reviewRules.total})   ${grades(g.reviewRules.byGrade)}`);
  L.push(`checks: manufacturing capability values (${g.checks.total})   ${grades(g.checks.byGrade)}`);
  L.push("No rule is above V0 until its threshold is confirmed against two sources; V1 on a review rule only means a test exercises its code against a fixture.");
  const f = g.functions;
  const e = g.entries;
  if (g.evidenceProblem) L.push(`No grade above V1 is printed: ${g.evidenceProblem}`);
  else {
    L.push("mutation evidence: re-derived in this run by a full re-run of the mutants and byte-equal to benchmark/reference/mutation.json");
    L.push(`calculation entries (a grade per result, the entry takes the lowest): every result V2 ${e.allV2}, some results V2 ${e.someV2}, none V2 ${e.noneV2}`);
    L.push(`exported functions of src/eng ${f.total} (${f.excluded} excluded as not calculations): functions returning a plain number or list, key-checked as a whole ${f.wholeChecked} of ${f.wholeTotal}; functions returning a record, with a key-checked field ${f.recordsChecked} of ${f.recordsTotal} (fields ${f.fieldsChecked} of ${f.fieldsTotal})`);
    L.push(`V2 rests on: ${e.v2} entries are V2 (${e.v2Single} of them rest on a single published problem); the ${e.v2Units} functions or fields behind them are checked by published problems, ${e.v2UnitsSingle} of them by exactly one problem at one operating point.`);
    L.push(`calculations that would be V2 if every published key that checks them were confirmed against its source (V1 until then): ${g.publishedKeys.unauditedEntries}`);
    L.push("V2 certifies: a published key, confirmed against its source, checks the function at one operating point: an error of 7% in its result there would be noticed, in both directions.");
    L.push("V2 does not certify: other operating points, other branches, signs, arguments that the problem passes as a constant, and the catalog's unit labels are not checked by it.");
    for (const x of e.partial) L.push(`   some results V2, not checked by a published key: ${x.id}: ${x.unchecked.join(", ")}`);
  }
  const sx = g.secondExamples;
  L.push(`second-author examples (written from each entry's interface alone, never from its code or its first example; they raise no grade): ${sx.cases} cases for ${sx.calculations} calculations; results compared ${sx.compared}, agree ${sx.agree}, agree after a ruling ${sx.ruled}; cases refused by the function as ruled ${sx.refused}; cases that differ: ${sx.differing.length}${sx.differing.length ? ` (${sx.differing.join("; ")})` : ""}`);
  L.push(`left out by the authors (tables and empirical fits they would not vouch for): ${sx.leftOut.length}: ${sx.leftOut.join(", ")}`);
  L.push(`calculations that still rest on their author's example alone (no published key checks them, not even an unaudited one, and no second example): ${sx.aloneCount}: ${sx.alone.join(", ")}`);
  L.push(g.inconsistencies.length ? `grade inconsistencies: ${g.inconsistencies.length}` : "grade inconsistencies: none (the catalog's keyed field agrees with the mutation evidence)");
  L.push("");
  const p = sb.properties;
  L.push("4. Property checks (no answer key)");
  L.push(`P1 ${p.P1.name}: tested ${p.P1.tested}   no convertible argument ${p.P1.skipped}   failing ${p.P1.failing}   (checks the unit conversion at the tool boundary, not the formula; a wrong label of the right dimension passes)`);
  const ex = Object.entries(p.P2.exempt);
  const adj = Object.entries(p.P2.adjusted);
  L.push(`P2 ${p.P2.name}: tested ${p.P2.tested}${adj.length ? ` (scale adjusted: ${adj.map(([k, n]) => `${k} ${n}`).join(", ")})` : ""}   exempt ${ex.reduce((a, [, n]) => a + n, 0)}${ex.length ? ` (${ex.map(([k, n]) => `${k} ${n}`).join(", ")})` : ""}   failing ${p.P2.failing}   scale sets replaced because a scaled argument left its declared range: ${p.P2.replaced}${p.P2.replacedEntries.length ? ` (${p.P2.replacedEntries.join(", ")})` : ""}   (catches a label of the wrong dimension, not m for mm)`);
  L.push(`P3 ${p.P3.name}: entries ${p.P3.entries}   statements ${p.P3.statements}   failing ${p.P3.failing}   (catches a wrong direction or exponent, not a wrong coefficient)`);
  L.push(`P4 ${p.P4.name}: entries ${p.P4.tested}   probes ${p.P4.probes}   refusals ${p.P4.errors}   finite answers ${p.P4.finite}   failures ${p.P4.failing}   arguments open on purpose ${p.P4.named.length} (named below), not-finite answers declared with a reason ${p.P4.notFiniteDeclared}`);
  const d = p.P4.domains;
  L.push(`   domains: ${d.arguments} numeric arguments: strictly positive ${d.positive}, non-negative ${d.nonNegative}, bounded range ${d.bounded}, whole-number ${d.integer}, list or field limits ${d.listLimits}, open with a stated reason ${d.openWithReason}; cross-argument checks on ${d.crossArgumentChecks} entries`);
  const u = p.unitLabels;
  L.push(`None of P1 to P4 can catch a wrong coefficient or a prefix error within one dimension (m for mm).`);
  const lc = u.labelCounts;
  const ec = u.entryCounts;
  L.push(`unit labels (numeric arguments and results with a unit): ${lc.total}; confirmed by the declaration of an old-kind solver, or by a value with a unit sent through the door of a new-kind solver: ${lc.confirmed}; of those, a passing published-key problem's run passes a value through that very label: ${lc.byBasis["published-run"]} (the only count that is evidence of the label; of these ${lc.publishedBlind} are angles, counts or dimensionless, where a wrong prefix cannot show); only passing plan-reference or original-key problems do: ${lc.byBasis["other-run"]} (weak); no passing problem does: ${lc.byBasis["not-run"]} (an old-kind solver's declaration, a second typing by the same hand, not evidence)`);
  L.push(`solvers of the new kind (they call the catalog entry through the tool boundary and declare no units; their labels are confirmed only by what the runner saw at the door: an argument that received a value with a unit, a result whose reply is the leaf the problem picks): ${u.newKind.solvers} of ${u.newKind.of}`);
  L.push(`bare numbers that reached a label with a dimension in the runs of passing problems (they confirm nothing): ${u.bare.length}${u.bare.length ? ` (${u.bare.map((b) => `${b.id}.${b.arg} in ${b.problem}`).join("; ")})` : ""}`);
  L.push(`entries (${u.entries}) by their labels confirmed on any basis: all labels ${ec.any.all}, some ${ec.any.some}, none ${ec.any.none}; on the published-run basis: all labels ${ec.published.all}, some ${ec.published.some}, none ${ec.published.none}`);
  L.push(`entries by the best basis of their confirmed labels: published-run ${u.byBasis["published-run"]}, other-run ${u.byBasis["other-run"]}, not-run ${u.byBasis["not-run"]}; labels that disagree with their solver: ${u.mismatches.length}`);
  L.push(`unit labels unconfirmed (${u.unconfirmed.length} entries; a label of the right dimension and the wrong prefix would pass every check here): ${u.unconfirmed.join(", ")}`);
  for (const x of p.P4.named) L.push(`   open on purpose: ${x}`);
  L.push("");
  L.push("Exam integrity (the scan of benchmark/reference/integrity-scan.ts, run in this page; tests/exam-integrity.test.ts runs the same code)");
  for (const x of sb.integrity) L.push(x);
  L.push("");
  L.push("5. Other boards of the plan (section 12.1)");
  for (const b of sb.notBuilt) L.push(`${pad(b.number, 3, true)}  ${b.name}: not built`);
  L.push("");
  L.push("Not checked: calculations at V1 have no independent published key; entries exempt from P2 are not scale-tested; P4 probes points (0, a negative value, 1e30, the ends of the domain), so a non-number that appears only between probe points is not caught; a wrong unit label is caught only where a solver that a passing problem runs declares the unit; the catalog has " + `${CALCS.length} entries.`);
  if (sb.red.length) {
    L.push("");
    const bc = boardCounts(sb);
    L.push(`RED: boards built ${bc.built}, passing ${bc.pass}${bc.failing.length ? ` (failing: ${bc.failing.join(", ")})` : ""}, not built ${bc.notBuilt}; other checks failing: ${sb.red.length}`);
    for (const x of sb.red) L.push(`  ${x}`);
    for (const k of ["P1", "P2", "P3", "P4"] as const) for (const f of sb.properties[k].failures.slice(0, 12)) L.push(`  ${f.id}: ${f.message}`);
    for (const x of sb.grades.inconsistencies.slice(0, 12)) L.push(`  ${x}`);
  } else if (sb.incomplete.length) {
    L.push("");
    const bc = boardCounts(sb);
    L.push(`INCOMPLETE: boards built ${bc.built}, passing ${bc.pass}, not built ${bc.notBuilt}; no built board fails, but a check could not run`);
    for (const x of sb.incomplete) L.push(`  ${x}`);
  } else {
    L.push("");
    const bc = boardCounts(sb);
    L.push(`GREEN: boards built ${bc.built}, passing ${bc.pass}, not built ${bc.notBuilt}; every built board passes and every check ran`);
  }
  return L.join("\n");
}

async function main() {
  const sb = await collect({ python: process.env.SCOREBOARD_PYTHON });
  console.log(process.argv.includes("--json") ? JSON.stringify(sb, null, 2) : render(sb));
  process.exitCode = sb.red.length ? 1 : sb.incomplete.length ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
