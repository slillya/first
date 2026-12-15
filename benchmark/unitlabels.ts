// Which unit labels of the catalog are confirmed by a declaration made somewhere else. A catalog argument or result unit is
// "confirmed" when a benchmark solver of the same name as the catalog function (benchmark/solvers*.ts, written for the benchmark
// problems and not copied from the catalog) declares the same unit for the same argument, or for the same result (by name or by
// the solver's "*" default). Properties P1 to P4 cannot confirm a label: P2 sees only the dimension of a label, so an m/mm mix-up
// passes them all. An entry with no confirmed label is listed as "unit labels unconfirmed".
import type { CalcDef } from "../src/eng/catalog";
import { SOLVERS } from "./solvers";
import type { LoadedFile } from "./runner";
import type { Report } from "./runner";

/** For each solver, the problems that pass and run it, by the key origin of the problem. */
export function solverRuns(loaded: LoadedFile[], report: Report): SolverRuns {
  const status = new Map(report.results.map((r) => [r.id, r.status]));
  const out: SolverRuns = {};
  for (const l of loaded) {
    const p = l.problem;
    if (!p?.solver || status.get(p.id) !== "pass") continue;
    const e = (out[p.solver.fn] ??= { published: 0, other: 0 });
    if (p.keyOrigin === "published") e.published++;
    else e.other++;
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
  basis: "published-run" | "other-run" | "not-run" | null;
}
/** Passing problems that run a solver, by the key origin of the problem. */
export type SolverRuns = Record<string, { published: number; other: number }>;
export interface UnitLabelReport {
  entries: UnitLabelEntry[];
  /** Entries with at least one label that a declaration agrees with (a label that disagrees is not counted), and where every numeric argument and result agrees. */
  confirmed: number;
  /** The confirmed entries by what stands behind the declaration. */
  byBasis: { "published-run": number; "other-run": number; "not-run": number };
  complete: number;
  unconfirmed: string[];
  /** Labels that disagree with the declaration. */
  mismatches: { id: string; message: string }[];
}

// A catalog labels a count "count" where a solver, which predates that unit, writes "1" (a plain number): the same quantity.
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
    if (s) {
      for (const [n, a] of numericArgs) {
        if (!Object.hasOwn(s.args, n)) continue;
        if (plain(a.unit) !== plain(s.args[n])) mismatches.push({ id: c.id, message: `argument ${n} is labelled ${a.unit}; the solver declares ${s.args[n]}` });
        else argsConfirmed++;
      }
      for (const [n, r] of numericResults) {
        const declared = n in s.result ? s.result[n] : s.result["*"];
        if (!declared) continue;
        if (plain(r.unit) !== plain(declared)) mismatches.push({ id: c.id, message: `result ${n} is labelled ${r.unit}; the solver declares ${declared}` });
        else resultsConfirmed++;
      }
    }
    entries.push({ id: c.id, args: numericArgs.length, argsConfirmed, results: numericResults.length, resultsConfirmed, source: s ? name : null, basis: !s ? null : (runs[name]?.published ?? 0) > 0 ? "published-run" : (runs[name]?.other ?? 0) > 0 ? "other-run" : "not-run" });
  }
  const some = (e: UnitLabelEntry) => e.argsConfirmed + e.resultsConfirmed > 0;
  return {
    entries,
    confirmed: entries.filter(some).length,
    byBasis: {
      "published-run": entries.filter((e) => some(e) && e.basis === "published-run").length,
      "other-run": entries.filter((e) => some(e) && e.basis === "other-run").length,
      "not-run": entries.filter((e) => some(e) && e.basis === "not-run").length,
    },
    complete: entries.filter((e) => some(e) && e.argsConfirmed === e.args && e.resultsConfirmed === e.results).length,
    unconfirmed: entries.filter((e) => !some(e)).map((e) => e.id),
    mismatches,
  };
}
