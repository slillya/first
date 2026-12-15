// Solver types and call wrappers, kept apart from the registry so that the
// per-topic solver modules can import them without an import cycle.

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
export const positional = (fn: (...a: never[]) => unknown, names: string[]) => (args: ArgValues) => {
  for (const n of names) if (!(n in args)) throw new Error(`missing argument "${n}"`);
  return (fn as (...a: unknown[]) => unknown)(...names.map((n) => args[n]));
};

/** Single options-object wrapper. */
export const objectArg = (fn: (o: never) => unknown) => (args: ArgValues) => (fn as (o: unknown) => unknown)(args);
