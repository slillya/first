// Which unit labels of the catalog are confirmed by a declaration made somewhere else. A catalog argument or result unit is
// "confirmed" when a benchmark solver of the same name as the catalog function (benchmark/solvers*.ts, written for the benchmark
// problems and not copied from the catalog) declares the same unit for the same argument, or for the same result (by name or by
// the solver's "*" default). Properties P1 to P4 cannot confirm a label: P2 sees only the dimension of a label, so an m/mm mix-up
// passes them all. An entry with no confirmed label is listed as "unit labels unconfirmed".
// The basis is counted by label, not by entry: a label is confirmed on the published-run basis only when a passing published-key
// problem's run passes a value through that very label (an argument fed from a given of the problem, or a result the problem picks
// to answer an ask). A label that no such problem touches (a solver argument the problems set as a literal, a result they never pick)
// is confirmed on the weaker basis even when the solver is run by a published-key problem.
// A solver of the new kind (benchmark/solver-types.ts: no args and result tables, it calls the catalog entry through the tool boundary)
// declares nothing. Its labels are confirmed by the run record the runner makes at the door (benchmark/runner.ts, DoorRecord) and by
// nothing else: an argument label when, in the run of a passing problem, a value that carries a unit reaches that argument of that
// entry; a result label when the leaf the problem picks to answer an ask is that entry's own reply for that result. A label no run
// touches is unconfirmed (a converted solver has no "not-run" basis). Bare numbers that reach a label with a dimension are counted apart.
import { unitDimension } from "./units";
import type { CalcDef } from "../src/eng/catalog";
import { SOLVERS } from "./solvers";
import type { LoadedFile } from "./runner";
import type { Report } from "./runner";
import { usesBoundary } from "./solver-types";

/** What the passing problems sent through the door, by catalog entry id: the argument and result names confirmed, by the key origin of the problem. */
export type DoorRuns = Record<string, { publishedArgs: string[]; publishedResults: string[]; otherArgs: string[]; otherResults: string[] }>;
/** A bare number that reached an argument whose label has a dimension (not an angle, a count or dimensionless), in the run of a passing problem. */
export interface BareNumber { id: string; arg: string; problem: string }

/** The run records of the passing problems that run a solver of the new kind, read from the report (made by the runner at the door). */
export function doorRuns(report: Report, calcs: CalcDef[], loaded: LoadedFile[]): { runs: DoorRuns; bare: BareNumber[] } {
  const origin = new Map(loaded.filter((l) => l.problem).map((l) => [l.problem!.id, l.problem!.keyOrigin]));
  const byId = new Map(calcs.map((c) => [c.id, c]));
  const runs: DoorRuns = {};
  const bare: BareNumber[] = [];
  for (const r of report.results) {
    if (r.status !== "pass" || !r.door) continue;
    const pub = origin.get(r.id) === "published";
    for (const call of r.door.calls) {
      const e = (runs[call.id] ??= { publishedArgs: [], publishedResults: [], otherArgs: [], otherResults: [] });
      for (const a of call.args) {
        if (a.unit !== null) (pub ? e.publishedArgs : e.otherArgs).push(a.name);
        else {
          const spec = byId.get(call.id)?.args[a.name];
          if (spec && spec.unit !== "-" && !blind(spec.unit)) bare.push({ id: call.id, arg: a.name, problem: r.id });
        }
      }
    }
    for (const k of r.door.picks) if (k.id && k.result) {
      const e = (runs[k.id] ??= { publishedArgs: [], publishedResults: [], otherArgs: [], otherResults: [] });
      (pub ? e.publishedResults : e.otherResults).push(k.result);
    }
  }
  return { runs, bare };
}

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
  /** How many solvers are of the new kind (their labels are confirmed only by the run record at the door), of how many. */
  newKind: { solvers: number; of: number };
  /** Bare numbers at labels with a dimension, in the runs of passing problems. */
  bare: BareNumber[];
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

export function unitLabelCoverage(calcs: CalcDef[], solvers = SOLVERS, runs: SolverRuns = {}, door: { runs: DoorRuns; bare: BareNumber[] } = { runs: {}, bare: [] }): UnitLabelReport {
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
    // confirmation by the door: a value with a unit that reached the argument, a reply the problem picked
    const d = Object.hasOwn(door.runs, c.id) ? door.runs[c.id] : undefined;
    if (d) {
      const upgrade = (kind: "argument" | "result", n: string, unit: string, pub: string[], other: string[]) => {
        const b: Basis | null = pub.includes(n) ? "published-run" : other.includes(n) ? "other-run" : null;
        if (!b) return;
        const l = labels.find((x) => x.kind === kind && x.name === n);
        if (!l) {
          labels.push({ kind, name: n, unit, basis: b });
          if (kind === "argument") argsConfirmed++;
          else resultsConfirmed++;
        } else if (l.basis !== "published-run") l.basis = b === "published-run" || l.basis === null || l.basis === "not-run" ? b : l.basis;
      };
      for (const [n, a] of numericArgs) upgrade("argument", n, a.unit, d.publishedArgs, d.otherArgs);
      for (const [n, r] of numericResults) upgrade("result", n, r.unit, d.publishedResults, d.otherResults);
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
    newKind: { solvers: Object.values(solvers).filter(usesBoundary).length, of: Object.keys(solvers).length },
    bare: door.bare,
    unconfirmed: entries.filter((e) => !some(e)).map((e) => e.id),
    mismatches,
  };
}
