// Which unit labels of the catalog are confirmed by a declaration made somewhere else. A catalog argument or result unit is
// "confirmed" when a benchmark solver of the same name as the catalog function (benchmark/solvers*.ts, written for the benchmark
// problems and not copied from the catalog) declares the same unit for the same argument, or for the same result (by name or by
// the solver's "*" default). Properties P1 to P4 cannot confirm a label: P2 sees only the dimension of a label, so an m/mm mix-up
// passes them all. An entry with no confirmed label is listed as "unit labels unconfirmed".
import type { CalcDef } from "../src/eng/catalog";
import { SOLVERS } from "./solvers";

export interface UnitLabelEntry {
  id: string;
  /** Numeric arguments with a unit / of those, declared by a solver. */
  args: number;
  argsConfirmed: number;
  results: number;
  resultsConfirmed: number;
  /** Where the declaration came from (the solver name), or null. */
  source: string | null;
}
export interface UnitLabelReport {
  entries: UnitLabelEntry[];
  /** Entries with at least one confirmed label, and where every numeric argument and result is confirmed. */
  confirmed: number;
  complete: number;
  unconfirmed: string[];
  /** Labels that disagree with the declaration. */
  mismatches: { id: string; message: string }[];
}

// A catalog labels a count "count" where a solver, which predates that unit, writes "1" (a plain number): the same quantity.
const plain = (u: string) => (u === "count" ? "1" : u);

export function unitLabelCoverage(calcs: CalcDef[], solvers = SOLVERS): UnitLabelReport {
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
        argsConfirmed++;
        if (plain(a.unit) !== plain(s.args[n])) mismatches.push({ id: c.id, message: `argument ${n} is labelled ${a.unit}; the solver declares ${s.args[n]}` });
      }
      for (const [n, r] of numericResults) {
        const declared = n in s.result ? s.result[n] : s.result["*"];
        if (!declared) continue;
        resultsConfirmed++;
        if (plain(r.unit) !== plain(declared)) mismatches.push({ id: c.id, message: `result ${n} is labelled ${r.unit}; the solver declares ${declared}` });
      }
    }
    entries.push({ id: c.id, args: numericArgs.length, argsConfirmed, results: numericResults.length, resultsConfirmed, source: s ? name : null });
  }
  const some = (e: UnitLabelEntry) => e.argsConfirmed + e.resultsConfirmed > 0;
  return {
    entries,
    confirmed: entries.filter(some).length,
    complete: entries.filter((e) => some(e) && e.argsConfirmed === e.args && e.resultsConfirmed === e.results).length,
    unconfirmed: entries.filter((e) => !some(e)).map((e) => e.id),
    mismatches,
  };
}
