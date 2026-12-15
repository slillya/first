// Grading against the published key. The model's unit is converted to the asked unit first.
// Only the runner's compare decides; nothing the model says about its own correctness counts.
import { compare } from "../runner";
import { convert, knownUnits, unitDimension } from "../units";
import type { Ask, Problem } from "../schema";
import type { NoAnswerReason } from "./clients/types";
import type { ModelAnswer, ParsedReply } from "./prompt";

export type AskLabel = "pass" | "wrong value" | "unit" | "no answer";
/** Why an ask has no answer, besides what a client reports. */
export type MissReason = NoAnswerReason | "more than one answer" | "conflicting values";

export interface AskGrade {
  quantity: string;
  label: AskLabel;
  /** The model's value converted to the asked unit; null when none. */
  actual: number | null;
  /** Relative error against the key. */
  error: number | null;
  /** The unit as the model gave it, and the unit it was read as (they differ for a spelling or a temperature difference). */
  unitGiven?: string;
  unitRead?: string;
  reason?: MissReason;
}

/** Relative slack on the allowed difference, so an answer exactly at the tolerance edge is not lost to rounding. */
export const EDGE_SLACK = 1e-9;

/** A temperature difference has no absolute reading: K, degC and degF (and their short spellings) are read as differences on the same scale. */
const AS_DIFFERENCE: Record<string, string> = { K: "delta_K", degC: "delta_degC", C: "delta_degC", degF: "delta_degF", F: "delta_degF" };

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

const KNOWN = new Set(knownUnits());
const NO_UNIT = new Set(["", "-", "1", "dimensionless", "unitless"]);
const SUPERSCRIPT: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9" };
const WORDS: Record<string, string> = { inches: "in", inch: "in", percent: "%", degrees: "deg", degree: "deg", celsius: "degC", fahrenheit: "degF" };

/**
 * Normalise the spelling of a unit before the lookup: product separators, the degree and micro signs, superscript
 * and caret powers, "percent", a product written without a separator, and fracture-toughness spellings.
 * This only fixes how a unit is written; a unit of another dimension is still a different unit.
 */
export function normaliseUnit(raw: string): string {
  let u = raw.trim().replace(/\s+/g, " ");
  if (KNOWN.has(u)) return u;
  u = u.replace(/[µμ]/g, "u");
  u = u.replace(/°\s*C\b/g, "degC").replace(/°\s*F\b/g, "degF").replace(/°/g, "deg");
  u = u.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (m) => [...m].map((c) => SUPERSCRIPT[c]).join(""));
  u = u.replace(/\^\s*\(?\s*(?:1\/2|0?\.5)\s*\)?/g, "^0.5");
  u = u.replace(/\^\s*(-?\d+(?:\.\d+)?)/g, (_m, n) => (n === "0.5" ? "^0.5" : n));
  if (WORDS[u.toLowerCase()]) u = WORDS[u.toLowerCase()];
  u = u.replace(/[·⋅×*]/g, ".").replace(/(\w) (?=\w)/g, "$1.");
  u = u.replace(/^(\w+)\.?√\(?(\w+)\)?$/, "$1.sqrt($2)").replace(/^(\w+)\.(\w+)\^0\.5$/, "$1.sqrt($2)");
  if (KNOWN.has(u)) return u;
  // a product written without a separator: Nm, kNm, Nmm
  for (let i = 1; i < u.length; i++) {
    const cand = `${u.slice(0, i)}.${u.slice(i)}`;
    if (KNOWN.has(cand)) return cand;
  }
  return u;
}

interface Read {
  unitRead: string;
  actual: number;
}

/** Read one answer in the asked unit, or say why not. */
function read(a: Ask, m: ModelAnswer): Read | "unit" {
  // A dimensionless ask accepts an empty unit.
  let unit = normaliseUnit(m.unit);
  // Only where the expected unit says so: no unit at all, or pounds-force.
  if (a.unit === "1" && NO_UNIT.has(m.unit.trim().toLowerCase())) unit = "1";
  if (a.unit === "lbf" && (unit === "lb" || unit === "lbs")) unit = "lbf";
  try {
    if (unitDimension(a.unit) === "temperatureDifference" && unitDimension(unit) === "temperature" && AS_DIFFERENCE[unit]) unit = AS_DIFFERENCE[unit];
    if (unitDimension(unit) !== unitDimension(a.unit)) return "unit";
    return { unitRead: unit, actual: convert(m.value as number, unit, a.unit) };
  } catch {
    return "unit";
  }
}

const matchesFor = (p: Problem, r: ParsedReply, a: Ask) => {
  const named = r.answers.filter((x) => norm(x.quantity) === norm(a.quantity));
  return named.length ? named : p.asks.length === 1 && r.answers.length === 1 ? [r.answers[0]] : [];
};

const within = (x: number, y: number, tol: number) => Math.abs(x - y) <= tol * Math.max(Math.abs(x), Math.abs(y)) * (1 + EDGE_SLACK);

/** One ask graded against one candidate reply. `byName` forbids the one-ask fallback to a differently named answer. */
function gradeAsk(p: Problem, r: ParsedReply, a: Ask, byName = false): AskGrade {
  const miss = (label: AskLabel, extra: Partial<AskGrade> = {}): AskGrade => ({ quantity: a.quantity, label, actual: null, error: null, ...extra });
  const ms = byName ? r.answers.filter((x) => norm(x.quantity) === norm(a.quantity)) : matchesFor(p, r, a);
  if (!ms.length || ms.some((m) => m.value === null)) return miss("no answer");
  // The same quantity given twice with different values has no answer.
  if (ms.length > 1) {
    const reads = ms.map((m) => read(a, m));
    const first = reads[0];
    const same = reads.every((x) => (x === "unit" || first === "unit" ? x === first : within(x.actual, first.actual, a.tolerance)));
    if (!same) return miss("no answer", { reason: "conflicting values" });
  }
  const m = ms[0];
  const rd = read(a, m);
  if (rd === "unit") return miss("unit", { unitGiven: m.unit, unitRead: normaliseUnit(m.unit) });
  const c = compare(a.answer, rd.actual, a.tolerance * (1 + EDGE_SLACK));
  return { quantity: a.quantity, label: c.pass ? "pass" : "wrong value", actual: rd.actual, error: Number.isFinite(c.error) ? c.error : null, unitGiven: m.unit, unitRead: rd.unitRead };
}

export function gradeReply(p: Problem, reply: ParsedReply | null): AskGrade[] {
  if (!reply) return p.asks.map((a) => ({ quantity: a.quantity, label: "no answer" as const, actual: null, error: null }));
  if (reply.marker && reply.afterMarker.length) {
    // The first object after the marker that names an ask; if none does, the first one.
    const names = (r: ParsedReply) => p.asks.some((a) => r.answers.some((x) => norm(x.quantity) === norm(a.quantity)));
    const chosen = [reply, ...reply.afterMarker].find(names) ?? reply;
    return p.asks.map((a) => gradeAsk(p, chosen, a));
  }
  if (!reply.alternatives.length) return p.asks.map((a) => gradeAsk(p, reply, a));
  // No marker and several candidates: each ask is decided on its own from the candidates that name it.
  const cands = [...reply.alternatives, reply];
  return p.asks.map((a) => {
    const named = cands.filter((r) => r.answers.some((x) => norm(x.quantity) === norm(a.quantity))).map((r) => gradeAsk(p, r, a, true));
    if (named.length === 0) return { quantity: a.quantity, label: "no answer" as const, actual: null, error: null };
    if (named.length === 1) return named[0];
    const xs = named.map((g) => g.actual);
    const none = xs.every((x) => x === null);
    const agree = none || (xs.every((x) => x !== null) && xs.every((x, i) => xs.every((y, j) => i === j || within(x as number, y as number, a.tolerance))));
    if (agree) return named[named.length - 1];
    return { quantity: a.quantity, label: "no answer" as const, actual: null, error: null, reason: "more than one answer" as const };
  });
}
