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
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export function gradeReply(p: Problem, reply: ParsedReply | null): AskGrade[] {
  return p.asks.map((a) => {
    const miss = (label: AskLabel, actual: number | null = null, error: number | null = null): AskGrade => ({ quantity: a.quantity, label, actual, error });
    if (!reply) return miss("no answer");
    const match =
      reply.answers.find((r) => norm(r.quantity) === norm(a.quantity)) ?? (p.asks.length === 1 && reply.answers.length === 1 ? reply.answers[0] : undefined);
    if (!match || match.value === null) return miss("no answer");
    // A dimensionless ask accepts an empty unit.
    const unit = match.unit === "" && a.unit === "1" ? "1" : match.unit;
    let actual: number;
    try {
      if (unitDimension(unit) !== unitDimension(a.unit)) return miss("unit");
      actual = convert(match.value, unit, a.unit);
    } catch {
      return miss("unit");
    }
    const c = compare(a.answer, actual, a.tolerance);
    return { quantity: a.quantity, label: c.pass ? "pass" : "wrong value", actual, error: Number.isFinite(c.error) ? c.error : null };
  });
}
