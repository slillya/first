// Maps a problem's solver spec onto src/eng. Exported eng functions are listed
// with their parameter names so a problem's `args` can name them. Package 13
// adds entries here as it adds functions.
import * as eng from "../src/eng";
import { toCanonical } from "./units";
import type { Problem } from "./schema";

export type ArgValues = Record<string, unknown>;
export type Solver = (args: ArgValues) => unknown;

/** Positional wrapper: call fn with args taken in the order of `names`. */
const positional = (fn: (...a: never[]) => unknown, names: string[]): Solver => (args) => {
  for (const n of names) if (!(n in args)) throw new Error(`missing argument "${n}"`);
  return (fn as (...a: unknown[]) => unknown)(...names.map((n) => args[n]));
};

/** Single options-object wrapper. */
const objectArg = (fn: (o: never) => unknown): Solver => (args) => (fn as (o: unknown) => unknown)(args);

/**
 * Registered solvers by name. Solvers always receive canonical units (mm, N, MPa, N.mm, deg, W, rad/s);
 * results are in whatever units the eng function reports, which the problem's `pick` declares.
 */
export const SOLVERS: Record<string, Solver> = {
  // src/eng/snapfit.ts
  thicknessForStrain: positional(eng.thicknessForStrain, ["eps", "y", "L", "section"]),
  strainAtRoot: positional(eng.strainAtRoot, ["t", "y", "L", "section"]),
  minLengthForStrain: positional(eng.minLengthForStrain, ["eps", "t", "y", "section"]),
  deflectionForce: positional(eng.deflectionForce, ["b", "t", "E", "eps", "L"]),
  axialForce: positional(eng.axialForce, ["P", "mu", "angleDeg"]),
  analyzeSnap: objectArg(eng.analyzeSnap),
  // src/eng/fits.ts
  fit: positional(eng.fit, ["size", "holeCls", "shaftCls"]),
  shaftDeviations: positional(eng.shaftDeviations, ["letter", "grade", "size"]),
  holeDeviations: positional(eng.holeDeviations, ["letter", "grade", "size"]),
  IT: positional(eng.IT, ["grade", "size"]),
  // src/eng/pressfit.ts
  pressFit: objectArg(eng.pressFit),
  // src/eng/wear.ts
  archardDepth: positional(eng.archardDepth, ["k", "p", "s"]),
  bearingPressure: positional(eng.bearingPressure, ["load", "d", "L"]),
  surfaceSpeed: positional(eng.surfaceSpeed, ["d", "rpm"]),

  // Composite: the Bayer cantilever snap-fit design sequence. Given the strain
  // limit, pick the root thickness, then the deflection force and push-on force.
  snapfitDesign: (a) => {
    const t = eng.thicknessForStrain(a.eps as number, a.y as number, a.L as number, (a.section as eng.Section) ?? "constant");
    const P = eng.deflectionForce(a.b as number, t, a.E as number, a.eps as number, a.L as number);
    const W = eng.axialForce(P, a.mu as number, a.leadAngleDeg as number);
    return { t, P, W };
  },
};

/** Resolve a problem's argument map to concrete values in canonical units. */
export function resolveArgs(p: Problem): ArgValues {
  const out: ArgValues = {};
  const solver = p.solver!;
  for (const [param, v] of Object.entries(solver.args)) {
    if (typeof v === "string" && v in p.givens) {
      const g = p.givens[v];
      out[param] = typeof g.value === "number" ? toCanonical(g.value, g.unit) : g.value;
    } else if (typeof v === "object") out[param] = v.literal;
    else out[param] = v;
  }
  return out;
}

export function getByPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}
