// Maps a problem's solver spec onto src/eng. Every solver declares the unit of
// each numeric argument it expects and the unit of each result field, so the
// runner converts exactly; nothing is assumed to be canonical. Package 13 adds
// entries here as it adds functions.
import * as eng from "../src/eng";
import { convert } from "./units";
import type { Problem } from "./schema";

export type ArgValues = Record<string, unknown>;

export interface SolverDef {
  run: (args: ArgValues) => unknown;
  /** Unit the function expects for each numeric argument, by parameter name. */
  args: Record<string, string>;
  /**
   * Unit each result field is returned in. Keys are dotted result paths; a field
   * is matched by its full path, then by its first segment. "*" is the default
   * for a bare numeric result or any field not listed.
   */
  result: Record<string, string>;
}

/** Positional wrapper: call fn with args taken in the order of `names`. */
const positional = (fn: (...a: never[]) => unknown, names: string[]) => (args: ArgValues) => {
  for (const n of names) if (!(n in args)) throw new Error(`missing argument "${n}"`);
  return (fn as (...a: unknown[]) => unknown)(...names.map((n) => args[n]));
};

/** Single options-object wrapper. */
const objectArg = (fn: (o: never) => unknown) => (args: ArgValues) => (fn as (o: unknown) => unknown)(args);

const SNAP_RESULT = { strain: "1", C: "1", Q: "1", P: "N", W: "N", retention: "N", strainRatio: "1", minLength: "mm", maxThickness: "mm", Kt: "1", permissibleStrain: "1" };

export const SOLVERS: Record<string, SolverDef> = {
  // src/eng/snapfit.ts
  thicknessForStrain: { run: positional(eng.thicknessForStrain, ["eps", "y", "L", "section"]), args: { eps: "1", y: "mm", L: "mm" }, result: { "*": "mm" } },
  strainAtRoot: { run: positional(eng.strainAtRoot, ["t", "y", "L", "section"]), args: { t: "mm", y: "mm", L: "mm" }, result: { "*": "1" } },
  minLengthForStrain: { run: positional(eng.minLengthForStrain, ["eps", "t", "y", "section"]), args: { eps: "1", t: "mm", y: "mm" }, result: { "*": "mm" } },
  deflectionForce: { run: positional(eng.deflectionForce, ["b", "t", "E", "eps", "L"]), args: { b: "mm", t: "mm", E: "MPa", eps: "1", L: "mm" }, result: { "*": "N" } },
  axialForce: { run: positional(eng.axialForce, ["P", "mu", "angleDeg"]), args: { P: "N", mu: "1", angleDeg: "deg" }, result: { "*": "N" } },
  analyzeSnap: {
    run: objectArg(eng.analyzeSnap),
    args: { L: "mm", b: "mm", t: "mm", y: "mm", E: "MPa", mu: "1", leadAngleDeg: "deg", returnAngleDeg: "deg", rootRadius: "mm" },
    result: SNAP_RESULT,
  },
  // src/eng/fits.ts (deviations and clearances in um)
  fit: { run: positional(eng.fit, ["size", "holeCls", "shaftCls"]), args: { size: "mm" }, result: { "*": "um", size: "mm" } },
  shaftDeviations: { run: positional(eng.shaftDeviations, ["letter", "grade", "size"]), args: { grade: "1", size: "mm" }, result: { "*": "um" } },
  holeDeviations: { run: positional(eng.holeDeviations, ["letter", "grade", "size"]), args: { grade: "1", size: "mm" }, result: { "*": "um" } },
  IT: { run: positional(eng.IT, ["grade", "size"]), args: { grade: "1", size: "mm" }, result: { "*": "um" } },
  // src/eng/pressfit.ts
  pressFit: {
    run: objectArg(eng.pressFit),
    args: { d: "mm", dOuter: "mm", dInner: "mm", delta: "mm", Eo: "MPa", vo: "1", Ei: "MPa", vi: "1", L: "mm", mu: "1" },
    result: { "*": "MPa", pushForce: "N" },
  },
  // src/eng/wear.ts: k in mm^3/(N.m), p in MPa, sliding distance s in METRES, depth in mm
  archardDepth: { run: positional(eng.archardDepth, ["k", "p", "s"]), args: { k: "mm3/N.m", p: "MPa", s: "m" }, result: { "*": "mm" } },
  bearingPressure: { run: positional(eng.bearingPressure, ["load", "d", "L"]), args: { load: "N", d: "mm", L: "mm" }, result: { "*": "MPa" } },
  // d in mm, speed in rpm, result in m/s
  surfaceSpeed: { run: positional(eng.surfaceSpeed, ["d", "rpm"]), args: { d: "mm", rpm: "rpm" }, result: { "*": "m/s" } },

  // Composite: the Bayer cantilever snap-fit design sequence. Given the strain
  // limit, pick the root thickness, then the deflection force and push-on force.
  snapfitDesign: {
    run: (a) => {
      const t = eng.thicknessForStrain(a.eps as number, a.y as number, a.L as number, (a.section as eng.Section) ?? "constant");
      const P = eng.deflectionForce(a.b as number, t, a.E as number, a.eps as number, a.L as number);
      const W = eng.axialForce(P, a.mu as number, a.leadAngleDeg as number);
      return { t, P, W };
    },
    args: { L: "mm", b: "mm", y: "mm", eps: "1", E: "MPa", mu: "1", leadAngleDeg: "deg" },
    result: { t: "mm", P: "N", W: "N" },
  },
};

/** Resolve a problem's argument map to concrete values in the units the solver declares. */
export function resolveArgs(p: Problem): ArgValues {
  const solver = SOLVERS[p.solver!.fn];
  if (!solver) throw new Error(`no solver named "${p.solver!.fn}" in benchmark/solvers.ts`);
  const out: ArgValues = {};
  for (const [param, v] of Object.entries(p.solver!.args)) {
    if (typeof v === "string" && v in p.givens) {
      const g = p.givens[v];
      if (typeof g.value !== "number") out[param] = g.value;
      else {
        const want = solver.args[param];
        if (!want) throw new Error(`solver "${p.solver!.fn}" declares no unit for argument "${param}"`);
        out[param] = convert(g.value, g.unit, want);
      }
    } else if (typeof v === "object") out[param] = v.literal;
    else out[param] = v;
  }
  return out;
}

/** Unit a solver reports a result path in, or undefined when not declared. */
export function resultUnit(solver: SolverDef, path: string): string | undefined {
  if (path in solver.result) return solver.result[path];
  const first = path.split(".")[0];
  if (first in solver.result) return solver.result[first];
  return solver.result["*"];
}

export function getByPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}
