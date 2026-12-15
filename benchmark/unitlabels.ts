// Which unit labels of the catalog are confirmed by a declaration made somewhere else. A catalog argument or result unit is
// "confirmed" when a benchmark solver of the same name as the catalog function (benchmark/solvers*.ts, written for the benchmark
// problems and not copied from the catalog) declares the same unit for the same argument, or for the same result (by name or by
// the solver's "*" default). Properties P1 to P4 cannot confirm a label: P2 sees only the dimension of a label, so an m/mm mix-up
// passes them all. An entry with no confirmed label is listed as "unit labels unconfirmed".
// The basis is counted by label, not by entry: a label is confirmed on the published-run basis only when a passing published-key
// problem's run passes a value through that very label (an argument fed from a given of the problem, or a result the problem picks
// to answer an ask). A label that no such problem touches (a solver argument the problems set as a literal, a result they never pick)
// is confirmed on the weaker basis even when the solver is run by a published-key problem.
import { unitDimension } from "./units";
import type { CalcDef } from "../src/eng/catalog";
import { SOLVERS } from "./solvers";
import type { LoadedFile } from "./runner";
import type { Report } from "./runner";

/** For each solver, the problems that pass and run it, by the key origin of the problem. */
export function solverRuns(loaded: LoadedFile[], report: Report): SolverRuns {
  const rootOf = (path: string) => path.split(".")[0];
  const status = new Map(report.results.map((r) => [r.id, r.status]));
  const out: SolverRuns = {};
  for (const l of loaded) {
    const p = l.problem;
    if (!p?.solver || status.get(p.id) !== "pass") continue;
    const e = (out[p.solver.fn] ??= { published: 0, other: 0, publishedArgs: [], publishedResults: [], otherArgs: [], otherResults: [] });
    const pub = p.keyOrigin === "published";
    if (pub) e.published++;
    else e.other++;
    // arguments fed from a numeric given (the given's unit is converted to the solver's unit) and results picked to answer an ask
    const args = Object.entries(p.solver.args).filter(([, v]) => typeof v === "string" && typeof p.givens[v]?.value === "number").map(([k]) => k);
    const results = Object.values(p.solver.pick).flatMap((v) => { const path = typeof v === "string" ? v : v.path; return [path, rootOf(path)]; });
    (pub ? e.publishedArgs : e.otherArgs)!.push(...args);
    (pub ? e.publishedResults : e.otherResults)!.push(...results);
  }
  return out;
}

export interface UnitLabelEntry {
  id: string;
  /** Numeric arguments with a unit / of those, declared by a solver. */
  args: number;
  argsConfirmed: number;
  results: number;
  resultsConfirmed: number;
  /** Where the declaration came from (the solver name), or null. */
  source: string | null;
  /** What stands behind the solver's declaration: a passing published-key problem runs the solver, only passing plan-reference or original-key problems run it, or no passing problem runs it. */
  basis: Basis | null;
  /** Every numeric label of the entry with its own basis. */
  labels: LabelStatus[];
}
/** Passing problems that run a solver, by the key origin of the problem. */
export type SolverRuns = Record<string, { published: number; other: number; publishedArgs?: string[]; publishedResults?: string[]; otherArgs?: string[]; otherResults?: string[] }>;
export type Basis = "published-run" | "other-run" | "not-run";
export interface LabelStatus {
  kind: "argument" | "result";
  name: string;
  /** The unit the catalog writes. */
  unit: string;
  /** The solver declares this very label and agrees; null when nothing declares it. */
  basis: Basis | null;
}
export interface UnitLabelReport {
  entries: UnitLabelEntry[];
  /** Entries with at least one label that a declaration agrees with (a label that disagrees is not counted), and where every numeric argument and result agrees. */
  confirmed: number;
  /** The confirmed entries by the best basis among their confirmed labels. */
  byBasis: { "published-run": number; "other-run": number; "not-run": number };
  /** Labels (numeric arguments and results with a unit): all, confirmed by a declaration, and the confirmed ones by the basis of the label itself. */
  labelCounts: { total: number; confirmed: number; byBasis: { "published-run": number; "other-run": number; "not-run": number }; /** Of the published-run labels: those in an angle, a count or a dimensionless unit, where a wrong prefix cannot show. */ publishedBlind: number };
  /** Entries by how many of their labels are confirmed (on any basis), and on the published-run basis. */
  entryCounts: { any: { all: number; some: number; none: number }; published: { all: number; some: number; none: number } };
  complete: number;
  unconfirmed: string[];
  /** Labels that disagree with the declaration. */
  mismatches: { id: string; message: string }[];
}

// A catalog labels a count "count" where a solver, which predates that unit, writes "1" (a plain number): the same quantity.
const blind = (u: string): boolean => {
  try {
    return ["angle", "dimensionless", "count"].includes(unitDimension(u));
  } catch {
    return false;
  }
};
const plain = (u: string) => (u === "count" ? "1" : u);

export function unitLabelCoverage(calcs: CalcDef[], solvers = SOLVERS, runs: SolverRuns = {}): UnitLabelReport {
  const entries: UnitLabelEntry[] = [];
  const mismatches: UnitLabelReport["mismatches"] = [];
  for (const c of calcs) {
    const name = c.id.slice(c.id.indexOf(".") + 1);
    const s = Object.hasOwn(solvers, name) ? solvers[name] : undefined;
    const numericArgs = Object.entries(c.args).filter(([, a]) => (a.kind === undefined || a.kind === "number" || a.kind === "number[]") && a.unit !== "-");
    // fits.fit returns the dimensionless fit class and the clearance in a unit the solver names for a different field.
    const numericResults = Object.entries(c.results).filter(([, r]) => r.unit !== "-" && c.id !== "fits.fit");
    let argsConfirmed = 0;
    let resultsConfirmed = 0;
    const labels: LabelStatus[] = [];
    const run = runs[name];
    const basisOf = (used: string[] | undefined, usedOther: string[] | undefined, n: string): Basis => ((used ?? []).includes(n) ? "published-run" : (usedOther ?? []).includes(n) ? "other-run" : "not-run");
    if (s) {
      for (const [n, a] of numericArgs) {
        if (!s.args || !Object.hasOwn(s.args, n)) continue;
        if (plain(a.unit) !== plain(s.args[n])) mismatches.push({ id: c.id, message: `argument ${n} is labelled ${a.unit}; the solver declares ${s.args[n]}` });
        else {
          argsConfirmed++;
          labels.push({ kind: "argument", name: n, unit: a.unit, basis: basisOf(run?.publishedArgs, run?.otherArgs, n) });
        }
      }
      for (const [n, r] of numericResults) {
        const declared = s.result ? (n in s.result ? s.result[n] : s.result["*"]) : undefined;
        if (!declared) continue;
        if (plain(r.unit) !== plain(declared)) mismatches.push({ id: c.id, message: `result ${n} is labelled ${r.unit}; the solver declares ${declared}` });
        else {
          resultsConfirmed++;
          labels.push({ kind: "result", name: n, unit: r.unit, basis: basisOf(run?.publishedResults, run?.otherResults, n) });
        }
      }
    }
    for (const [n, a] of numericArgs) if (!labels.some((l) => l.kind === "argument" && l.name === n)) labels.push({ kind: "argument", name: n, unit: a.unit, basis: null });
    for (const [n, r] of numericResults) if (!labels.some((l) => l.kind === "result" && l.name === n)) labels.push({ kind: "result", name: n, unit: r.unit, basis: null });
    const best = (ls: LabelStatus[]): Basis | null => (ls.some((l) => l.basis === "published-run") ? "published-run" : ls.some((l) => l.basis === "other-run") ? "other-run" : ls.some((l) => l.basis === "not-run") ? "not-run" : null);
    entries.push({ id: c.id, labels, args: numericArgs.length, argsConfirmed, results: numericResults.length, resultsConfirmed, source: s ? name : null, basis: best(labels) });
  }
  const some = (e: UnitLabelEntry) => e.argsConfirmed + e.resultsConfirmed > 0;
  const all = entries.flatMap((e) => e.labels);
  const countBasis = (b: Basis) => all.filter((l) => l.basis === b).length;
  const share = (ok: (l: LabelStatus) => boolean) => {
    const withLabels = entries.filter((e) => e.labels.length > 0);
    const full = withLabels.filter((e) => e.labels.every(ok)).length;
    const none = withLabels.filter((e) => !e.labels.some(ok)).length;
    return { all: full, some: withLabels.length - full - none, none: none + (entries.length - withLabels.length) };
  };
  return {
    entries,
    confirmed: entries.filter(some).length,
    byBasis: {
      "published-run": entries.filter((e) => e.basis === "published-run").length,
      "other-run": entries.filter((e) => e.basis === "other-run").length,
      "not-run": entries.filter((e) => e.basis === "not-run").length,
    },
    labelCounts: { total: all.length, confirmed: all.filter((l) => l.basis !== null).length, byBasis: { "published-run": countBasis("published-run"), "other-run": countBasis("other-run"), "not-run": countBasis("not-run") }, publishedBlind: all.filter((l) => l.basis === "published-run" && blind(l.unit)).length },
    entryCounts: { any: share((l) => l.basis !== null), published: share((l) => l.basis === "published-run") },
    complete: entries.filter((e) => some(e) && e.argsConfirmed === e.args && e.resultsConfirmed === e.results).length,
    unconfirmed: entries.filter((e) => !some(e)).map((e) => e.id),
    mismatches,
  };
}
