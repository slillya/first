// Solver types and call wrappers, kept apart from the registry so that the
// per-topic solver modules can import them without an import cycle.

export type ArgValues = Record<string, unknown>;

/** A number with the unit it is stated in (the form the tool boundary takes). */
export type { Given } from "../server/mcp/boundary";

/** What a call through the boundary returns: every result of the entry with its unit. */
export type CallResults = Record<string, { value: unknown; unit: string }>;

/** Run a catalog entry by id through the same boundary a model's calc_run call uses (units converted to the entry's labels). */
export type Call = (id: string, args: Record<string, unknown>) => CallResults;

/**
 * Two kinds of solver coexist while the solvers move onto the boundary.
 *  - Old: declares `args` and `result`; `run(args)` receives numbers already converted to the declared units and
 *    calls functions of src/eng directly; the runner converts the result from the declared unit.
 *  - New: declares neither; `run(args, call)` receives each numeric given as {value, unit} in the problem's own unit
 *    and calls catalog entries only through `call`; it returns an object whose leaves are `{value, unit}` pairs (a
 *    reply of the entry, or `pair(...)` for the solver's own arithmetic); a pick path names such a leaf.
 */
export interface SolverDef {
  run: (args: ArgValues, call: Call) => unknown;
  /** Old kind only: unit the function expects for each numeric argument, by parameter name. */
  args?: Record<string, string>;
  /**
   * Unit each result field is returned in. Keys are dotted result paths; a field
   * is matched by its full path, then by its first segment. "*" is the default
   * for a bare numeric result or any field not listed.
   */
  result?: Record<string, string>;
}

/** New kind: a result of the solver's own arithmetic, stated with its unit. */
export const pair = (value: number, unit: string): { value: number; unit: string } => ({ value, unit });

/** True for a solver of the new kind. */
export const usesBoundary = (s: SolverDef): boolean => s.args === undefined;

/**
 * Solver name to the ids of the catalog entries it calls, in call order. Only solvers of the new kind are listed.
 * A solver of the new kind calls nothing else (tests/solver-boundary.test.ts records the calls).
 */
export const ENTRY: Record<string, string[]> = {
  stressIntensityFactor: ["fracture.stressIntensityFactor"],
  fractureStress: ["fracture.fractureStress"],
  thinCylinderStresses: ["stress.thinCylinderStresses"],
  partMassFromVolume: ["basic.partMassFromVolume"],
  microcantileverResonance: ["beams.microcantileverResonance"],
  rectangularCantileverTipStiffness: ["beams.rectangularCantileverTipStiffness"],
  solidShaftLimitToYieldTorqueRatio: ["torsion.solidShaftLimitToYieldTorqueRatio"],
  inclineHorizontalForceRatio: ["statics.inclineHorizontalForceRatio"],
  pneumaticPistonForce: ["pneumatics.pneumaticPistonForce"],
  baseMotionIsolation: ["vibration.baseMotionIsolation"],
};

/** Positional wrapper: call fn with args taken in the order of `names`. */
export const positional = (fn: (...a: never[]) => unknown, names: string[]) => (args: ArgValues) => {
  for (const n of names) if (!(n in args)) throw new Error(`missing argument "${n}"`);
  return (fn as (...a: unknown[]) => unknown)(...names.map((n) => args[n]));
};

/** Single options-object wrapper. */
export const objectArg = (fn: (o: never) => unknown) => (args: ArgValues) => (fn as (o: unknown) => unknown)(args);
