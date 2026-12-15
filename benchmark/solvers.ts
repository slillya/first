// Maps a problem's solver spec onto src/eng. Every solver declares the unit of
// each numeric argument it expects and the unit of each result field, so the
// runner converts exactly; nothing is assumed to be canonical. Package 13 adds
// entries here as it adds functions.
import * as eng from "../src/eng";
import { convert } from "./units";
import type { Problem } from "./schema";
import { objectArg, positional, usesBoundary, type ArgValues, type Call, type SolverDef } from "./solver-types";
import { callCalc } from "../server/mcp/boundary";
import { MACHINES_SOLVERS } from "./solvers-machines";
import { MECHANICS_SOLVERS } from "./solvers-mechanics";

export type { ArgValues, SolverDef } from "./solver-types";

/** The call function the new kind of solver receives: the tool boundary itself. */
export const boundaryCall: Call = (id, args) => callCalc(id, args).run.results;


const SNAP_RESULT = { strain: "1", C: "1", Q: "1", P: "N", W: "N", retention: "N", strainRatio: "1", minLength: "mm", maxThickness: "mm", Kt: "1", permissibleStrain: "1" };

const CORE_SOLVERS: Record<string, SolverDef> = {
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
  // a fit given by its two class names is read through fitFromString ("H7/g6" with the size given separately), which calls fit
  fit: { run: (a) => eng.fitFromString(`${a.holeCls}/${a.shaftCls}`, a.size as number), args: { size: "mm" }, result: { "*": "um", size: "mm" } },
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
      // the thickness from the catalog's thickness function; the forces from the catalog's snap-fit analysis (which computes the strain
      // with strainAtRoot, the deflection force with deflectionForce and the push-on force with axialForce): no formula is typed here
      const section = (a.section as eng.Section) ?? "constant";
      const t = eng.thicknessForStrain(a.eps as number, a.y as number, a.L as number, section);
      const r = eng.analyzeSnap({ L: a.L as number, b: a.b as number, t, y: a.y as number, E: a.E as number, mu: a.mu as number, section, leadAngleDeg: a.leadAngleDeg as number });
      return { t, P: r.P, W: r.W };
    },
    args: { L: "mm", b: "mm", y: "mm", eps: "1", E: "MPa", mu: "1", leadAngleDeg: "deg" },
    result: { t: "mm", P: "N", W: "N" },
  },
};

/** Every solver by name. A name defined in two modules is a mistake, so it throws at load. */
function mergeSolvers(...sets: Record<string, SolverDef>[]): Record<string, SolverDef> {
  const out: Record<string, SolverDef> = {};
  for (const set of sets)
    for (const [name, def] of Object.entries(set)) {
      if (name in out) throw new Error(`solver "${name}" is defined twice`);
      out[name] = def;
    }
  return out;
}

export const SOLVERS: Record<string, SolverDef> = mergeSolvers(CORE_SOLVERS, MECHANICS_SOLVERS, MACHINES_SOLVERS);

/** Resolve a problem's argument map to concrete values in the units the solver declares. */
export function resolveArgs(p: Problem): ArgValues {
  const solver = SOLVERS[p.solver!.fn];
  if (!solver) throw new Error(`no solver named "${p.solver!.fn}" in benchmark/solvers.ts`);
  const out: ArgValues = {};
  for (const [param, v] of Object.entries(p.solver!.args)) {
    if (typeof v === "string" && v in p.givens) {
      const g = p.givens[v];
      if (typeof g.value !== "number") out[param] = g.value;
      else if (usesBoundary(solver)) out[param] = { value: g.value, unit: g.unit };
      else {
        const want = solver.args![param];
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
  const table = solver.result ?? {};
  if (path in table) return table[path];
  const first = path.split(".")[0];
  if (first in table) return table[first];
  return table["*"];
}

export function getByPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}
