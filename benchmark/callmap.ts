// The call map: which problems exercise which exported function of src/eng, worked out from the code.
//
// Nothing is typed in. The TypeScript compiler (its programmatic API) reads src/eng/*.ts and the benchmark solver
// modules; every identifier is resolved to its declaration, and an edge is recorded from the top-level function,
// constant or solver entry that contains the identifier to the one that declares it. A solver is then followed
// through every function it reaches, so a function called only by another function is still found.
// A problem names a solver (benchmark/solvers*.ts), a solver wraps src/eng functions: from that, for every exported
// function of src/eng the problems that exercise it, each with its status and key origin.
//
// Nothing is cached on disk; one run takes well under two seconds.
import { readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { API, SymbolFlags } from "typescript/unstable/sync";
import { SyntaxKind } from "typescript/unstable/ast";
import * as eng from "../src/eng";
import { SOLVERS } from "./solvers";
import type { LoadedFile, Report } from "./runner";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOLVER_FILES = ["benchmark/solvers.ts", "benchmark/solvers-mechanics.ts", "benchmark/solvers-machines.ts", "benchmark/solver-types.ts"];
const COVERED_FILE = "benchmark/reference/covered.ts";

/** A node of the compiler's syntax tree, as much of it as is used here. */
interface TsNode {
  kind: number;
  pos: number;
  end: number;
  parent?: TsNode;
  name?: { text?: string };
  text?: string;
  modifiers?: { kind: number }[];
  initializer?: TsNode;
  properties?: TsNode[];
  forEachChild(visit: (n: TsNode) => unknown): unknown;
}

export interface ProblemRef {
  id: string;
  /** "suspect" is a problem whose key is marked suspect; "notCovered" has no solver. */
  status: "pass" | "fail" | "suspect" | "notCovered";
  keyOrigin: string;
  section: string;
  solver: string;
}

export interface CallMap {
  /** Every exported function of src/eng, with the module file it is declared in (for example "snapfit"). */
  engFunctions: Record<string, string>;
  /** Solver name -> exported src/eng functions it uses, directly or through other functions. */
  solverFunctions: Record<string, string[]>;
  /** Closed-form case id -> exported src/eng functions its run uses (benchmark/reference/covered.ts). */
  caseFunctions: Record<string, string[]>;
  /** Every exported src/eng function -> the problems that exercise it (empty when none does). */
  problemsByFunction: Record<string, ProblemRef[]>;
}

const statusOf = (s: string): ProblemRef["status"] => (s === "pass" ? "pass" : s === "fail" ? "fail" : s === "keySuspect" ? "suspect" : "notCovered");

/** Names of the functions src/eng exports (the same view the catalog test uses). */
export const engFunctionNames = (): string[] => Object.entries(eng).filter(([, v]) => typeof v === "function").map(([k]) => k).sort();

/**
 * Static analysis: for every solver of the benchmark registry, the exported src/eng functions it uses.
 * Also returns the module of each exported function.
 */
export function analyzeSolvers(): { engFunctions: Record<string, string>; solverFunctions: Record<string, string[]>; caseFunctions: Record<string, string[]> } {
  const engDir = join(ROOT, "src", "eng");
  const engFiles = readdirSync(engDir).filter((f) => f.endsWith(".ts") && f !== "index.ts" && f !== "catalog.ts").map((f) => join("src", "eng", f));
  const files = [...engFiles, ...SOLVER_FILES, COVERED_FILE];
  const wanted = new Set(engFunctionNames());

  const api = new API({ cwd: ROOT } as never);
  try {
    const snap = api.updateSnapshot({ openProject: join(ROOT, "tsconfig.json") } as never);
    const project = snap.getProjects()[0];
    const checker = project.checker;

    // units: a top-level function, constant, or solver entry, keyed "<file>::<name>"
    interface Unit { key: string; file: string; name: string; pos: number; end: number; exported: boolean; entry?: "solver" | "case" }
    const unitsByFile = new Map<string, Unit[]>();
    const unitByKey = new Map<string, Unit>();
    const isExport = (n: TsNode) => (n.modifiers ?? []).some((m) => m.kind === SyntaxKind.ExportKeyword);
    const add = (u: Unit) => {
      (unitsByFile.get(u.file) ?? unitsByFile.set(u.file, []).get(u.file)!).push(u);
      unitByKey.set(u.key, u);
    };
    const sourceFiles = new Map<string, TsNode>();
    for (const rel of files) {
      const sf = project.program.getSourceFile(join(ROOT, rel)) as unknown as TsNode | undefined;
      if (!sf) throw new Error(`callmap: ${rel} is not in the TypeScript project`);
      sourceFiles.set(rel, sf);
      sf.forEachChild((st) => {
        const s = st as TsNode;
        if (s.kind === SyntaxKind.FunctionDeclaration && s.name?.text) add({ key: `${rel}::${s.name.text}`, file: rel, name: s.name.text, pos: s.pos, end: s.end, exported: isExport(s) });
        else if (s.kind === SyntaxKind.VariableStatement) {
          const exported = isExport(s);
          s.forEachChild((list) => {
            (list as TsNode).forEachChild((d) => {
              const decl = d as TsNode;
              const name = decl.name?.text;
              if (!name) return;
              const init = decl.initializer;
              const entry = SOLVER_FILES.includes(rel) && /SOLVERS$/.test(name) ? "solver" : rel === COVERED_FILE && name === "COVERED" ? "case" : undefined;
              if (entry && init?.kind === SyntaxKind.ObjectLiteralExpression) {
                for (const p of init.properties ?? []) {
                  const pn = p.name?.text;
                  if (pn) add({ key: `${rel}::${entry}:${pn}`, file: rel, name: pn, pos: p.pos, end: p.end, exported: false, entry });
                }
              } else add({ key: `${rel}::${name}`, file: rel, name, pos: decl.pos, end: decl.end, exported });
            });
          });
        }
      });
    }
    // innermost unit of a file that contains a position (solver entries sit inside their registry constant)
    const unitAt = (file: string, pos: number): Unit | undefined => {
      let best: Unit | undefined;
      for (const u of unitsByFile.get(file) ?? []) if (u.pos <= pos && pos < u.end && (!best || u.end - u.pos < best.end - best.pos)) best = u;
      return best;
    };

    const relPath = (abs: string) => relative(ROOT, abs);
    const edges = new Map<string, Set<string>>();
    for (const rel of files) {
      const sf = sourceFiles.get(rel)!;
      const ids: TsNode[] = [];
      const walk = (n: TsNode) => {
        if (n.kind === SyntaxKind.Identifier) ids.push(n);
        n.forEachChild(walk);
      };
      walk(sf);
      const symbols = checker.getSymbolAtLocation(ids as never) as unknown as ({ flags: number; declarations: { path: string; resolve(p: unknown): unknown }[] } | undefined)[];
      ids.forEach((id, i) => {
        let sym = symbols[i];
        if (!sym) return;
        const from = unitAt(rel, id.pos);
        if (!from) return;
        if (sym.flags & SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym as never) as unknown as typeof sym;
        for (const d of sym.declarations ?? []) {
          const node = d.resolve(project) as TsNode | undefined;
          // a namespace import (import * as m) resolves to the whole module: it names no function
          if (!node || node.kind === SyntaxKind.SourceFile) continue;
          const targetFile = relPath(d.path);
          const to = unitAt(targetFile, node.pos);
          if (!to || to.key === from.key) continue;
          (edges.get(from.key) ?? edges.set(from.key, new Set()).get(from.key)!).add(to.key);
        }
      });
    }

    // exported engine functions: a runtime export that is an exported function-like unit of a src/eng module
    const engFunctions: Record<string, string> = {};
    const engUnit = new Map<string, Unit>();
    for (const rel of engFiles) {
      for (const u of unitsByFile.get(rel) ?? []) {
        if (u.exported && wanted.has(u.name)) {
          if (engUnit.has(u.name)) throw new Error(`callmap: "${u.name}" is exported by two modules of src/eng`);
          engUnit.set(u.name, u);
          engFunctions[u.name] = relative(join("src", "eng"), rel).replace(/\.ts$/, "");
        }
      }
    }
    const missing = [...wanted].filter((n) => !(n in engFunctions));
    if (missing.length) throw new Error(`callmap: exported functions not found in src/eng modules: ${missing.join(", ")}`);
    const keyToName = new Map([...engUnit].map(([n, u]) => [u.key, n]));

    const solverFunctions: Record<string, string[]> = {};
    const caseFunctions: Record<string, string[]> = {};
    for (const u of unitByKey.values()) {
      if (!u.entry) continue;
      const seen = new Set<string>([u.key]);
      const stack = [u.key];
      while (stack.length) {
        const k = stack.pop()!;
        for (const t of edges.get(k) ?? []) if (!seen.has(t)) (seen.add(t), stack.push(t));
      }
      const used = [...seen].map((k) => keyToName.get(k)).filter((n): n is string => !!n).sort();
      const into = u.entry === "solver" ? solverFunctions : caseFunctions;
      if (u.name in into) throw new Error(`callmap: ${u.entry} "${u.name}" is defined twice`);
      into[u.name] = used;
    }
    for (const name of Object.keys(SOLVERS)) if (!(name in solverFunctions)) throw new Error(`callmap: solver "${name}" of the registry was not found in the solver modules`);
    return { engFunctions, solverFunctions, caseFunctions };
  } finally {
    api.close();
  }
}

/** Join the solver analysis with the benchmark: for every exported function of src/eng, the problems that exercise it. */
export function buildCallMap(loaded: LoadedFile[], report: Report, analysis = analyzeSolvers()): CallMap {
  const problems = loaded.filter((l) => l.problem).map((l) => l.problem!);
  const problemsByFunction: Record<string, ProblemRef[]> = Object.fromEntries(Object.keys(analysis.engFunctions).map((n) => [n, []]));
  problems.forEach((p, i) => {
    const r = report.results[i];
    if (!p.solver || r.id !== p.id) {
      if (p.solver && r.id !== p.id) throw new Error(`callmap: report and problems are out of order at ${p.id}`);
      return;
    }
    const direct = p.solver.fn in analysis.engFunctions ? [p.solver.fn] : [];
    const used = new Set([...(analysis.solverFunctions[p.solver.fn] ?? []), ...direct]);
    const ref: ProblemRef = { id: p.id, status: statusOf(r.status), keyOrigin: p.keyOrigin, section: r.section, solver: p.solver.fn };
    for (const f of used) problemsByFunction[f].push(ref);
  });
  return { engFunctions: analysis.engFunctions, solverFunctions: analysis.solverFunctions, caseFunctions: analysis.caseFunctions, problemsByFunction };
}
