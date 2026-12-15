// Schema for benchmark/reference/closed-form.json: classical closed-form solutions that referee the
// project's calculators now and its simulation solvers later (master plan 7.3, rung 2, and 7.5).
// The expected values in the JSON are produced by benchmark/reference/derive.py from the stated formulas.
import { z } from "zod";

/**
 * What the second route of a case's cross-check is: "independent" (a different method: a determinant, a finite-difference or
 * Runge-Kutta solution), "same-algebra" (the same equations rearranged), "same-integrand-numerical" (the same integrand integrated
 * numerically), "checks-no-output" (checks a consistency condition, not an output), "unclassified" (not yet judged).
 */
export const SECOND_ROUTES = ["independent", "same-algebra", "same-integrand-numerical", "checks-no-output", "unclassified"] as const;

export const DISCIPLINES = ["statics", "torsion", "plates", "pressure", "contact", "buckling", "heat", "thermal-stress", "vibration"] as const;

/** A named value with a unit from benchmark/units.ts. `unitNote` gives the true unit when units.ts has none for it. */
const quantity = z.object({
  name: z.string().min(1),
  value: z.number().finite(),
  unit: z.string().min(1),
  description: z.string().optional(),
  unitNote: z.string().optional(),
}).strict();

const tolerance = z.object({
  /** Relative tolerance (fraction of the expected value). */
  relative: z.number().positive().max(1),
  /** Why this tolerance, and a note when the formula itself is approximate. */
  note: z.string().min(1),
}).strict();

const comparison = z.object({
  quantity: z.string().min(1),
  formulaValue: z.number().finite(),
  crossValue: z.number().finite(),
  /** |cross - formula| / |formula|, or over the stated norm for residual-type checks whose formula value is zero. */
  relDiff: z.number().nonnegative().finite(),
}).strict();

const crossCheck = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("done"),
    /** What the second, independent route was. */
    method: z.string().min(10),
    /** Every comparison must agree to this relative difference. */
    agreeWithin: z.number().positive().max(0.05),
    comparison: z.array(comparison).min(1),
    note: z.string().optional(),
  }).strict(),
  z.object({ status: z.literal("none"), reason: z.string().min(10) }).strict(),
]);

export const caseSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  title: z.string().min(5),
  discipline: z.enum(DISCIPLINES),
  /** Stated precisely enough to build a finite-element model from this text alone. */
  configuration: z.string().min(80),
  /** The closed form in plain text with every symbol defined. */
  formula: z.string().min(30),
  /** Assumptions and the range where the formula holds. */
  validity: z.string().min(30),
  unitSystem: z.enum(["canonical", "SI"]),
  unitSystemNote: z.string().optional(),
  inputs: z.array(quantity).min(1),
  outputs: z.array(quantity).min(1),
  /** For a calculator that implements the same formula. */
  tolerance,
  /** For a numerical (finite-element or finite-difference) solution. */
  solverTolerance: tolerance,
  source: z.object({ name: z.string().min(3), reference: z.string().optional() }).strict(),
  /** "cited": a public textbook is named (title and authors only, no page). "reference to attach": the classical name only. */
  sourceStatus: z.enum(["cited", "reference to attach"]),
  crossCheck,
  secondRoute: z.enum(SECOND_ROUTES),
  forSolver: z.boolean(),
  forSolverNote: z.string().optional(),
}).strict().superRefine((c, ctx) => {
  const names = (q: { name: string }[]) => q.map((x) => x.name);
  for (const [label, list] of [["inputs", names(c.inputs)], ["outputs", names(c.outputs)]] as const) {
    if (new Set(list).size !== list.length) ctx.addIssue({ code: "custom", message: `${label} names are not unique in ${c.id}` });
  }
  if (c.sourceStatus === "cited" && !c.source.reference) ctx.addIssue({ code: "custom", message: `${c.id}: sourceStatus is cited but no reference is given` });
  if (c.sourceStatus === "reference to attach" && c.source.reference) ctx.addIssue({ code: "custom", message: `${c.id}: a reference is given but sourceStatus says it is still to attach` });
});

export const closedFormSchema = z.object({
  schemaVersion: z.literal(1),
  title: z.string(),
  description: z.string(),
  unitsNote: z.string(),
  cases: z.array(caseSchema).min(1),
}).strict();

export type ClosedFormCase = z.infer<typeof caseSchema>;
export type ClosedFormTable = z.infer<typeof closedFormSchema>;
