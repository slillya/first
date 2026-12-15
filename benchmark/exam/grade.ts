// Grading against the published key. The model's unit is converted to the asked unit first.
// Only the runner's compare decides; nothing the model says about its own correctness counts.
import { compare } from "../runner";
import { convert, unitDimension } from "../units";
import type { Problem } from "../schema";
import type { ParsedReply } from "./prompt";

export type AskLabel = "pass" | "wrong value" | "unit" | "no answer";

export interface AskGrade {
  quantity: string;
  label: AskLabel;
  /** The model's value converted to the asked unit; null when none. */
  actual: number | null;
  /** Relative error against the key. */
  error: number | null;
  /** The unit as the model gave it, and the unit it was read as (they differ for a temperature difference). */
  unitGiven?: string;
  unitRead?: string;
}

/** Relative slack on the allowed difference, so an answer exactly at the tolerance edge is not lost to rounding. */
export const EDGE_SLACK = 1e-9;

/** A temperature difference has no absolute reading: K, degC and degF (and their short spellings) are read as differences on the same scale. */
const AS_DIFFERENCE: Record<string, string> = { K: "delta_K", degC: "delta_degC", C: "delta_degC", degF: "delta_degF", F: "delta_degF" };

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export function gradeReply(p: Problem, reply: ParsedReply | null): AskGrade[] {
  return p.asks.map((a) => {
    const miss = (label: AskLabel, extra: Partial<AskGrade> = {}): AskGrade => ({ quantity: a.quantity, label, actual: null, error: null, ...extra });
    if (!reply) return miss("no answer");
    const match =
      reply.answers.find((r) => norm(r.quantity) === norm(a.quantity)) ?? (p.asks.length === 1 && reply.answers.length === 1 ? reply.answers[0] : undefined);
    if (!match || match.value === null) return miss("no answer");
    const given = match.unit;
    // A dimensionless ask accepts an empty unit.
    let unit = given === "" && a.unit === "1" ? "1" : given;
    try {
      if (unitDimension(a.unit) === "temperatureDifference" && unitDimension(unit) === "temperature" && AS_DIFFERENCE[unit]) unit = AS_DIFFERENCE[unit];
    } catch {
      /* an unknown unit is reported below */
    }
    const units = { unitGiven: given, unitRead: unit };
    let actual: number;
    try {
      if (unitDimension(unit) !== unitDimension(a.unit)) return miss("unit", units);
      actual = convert(match.value, unit, a.unit);
    } catch {
      return miss("unit", units);
    }
    const c = compare(a.answer, actual, a.tolerance * (1 + EDGE_SLACK));
    return { quantity: a.quantity, label: c.pass ? "pass" : "wrong value", actual, error: Number.isFinite(c.error) ? c.error : null, ...units };
  });
}
