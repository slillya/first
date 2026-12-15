// The prompt, the answer schema and the strict parser for what the model sends back.
import { z } from "zod";
import type { Shown } from "./exam";

/** Only the last this-many characters of a reply are searched for the answer. */
export const MAX_ANSWER_CHARS = 20_000;
/** A value given as a string is accepted only if the whole string matches this. */
export const STRICT_NUMBER = /^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/;

export const ANSWER_JSON_SCHEMA = {
  type: "object",
  properties: {
    answers: {
      type: "array",
      description: "One entry per ask, in the order asked.",
      items: {
        type: "object",
        properties: {
          quantity: { type: "string", description: "The ask's name, copied exactly." },
          value: { type: "number", description: "The numerical answer, in the unit given in `unit`." },
          unit: { type: "string", description: "The unit of `value`, written as in the ask (for example MPa, mm, N.mm, deg)." },
        },
        required: ["quantity", "value", "unit"],
        additionalProperties: false,
      },
    },
    note: { type: "string", description: "One or two sentences on the method." },
  },
  required: ["answers", "note"],
  additionalProperties: false,
} as const;

const AnswerSchema = z.object({
  quantity: z.string().max(300),
  value: z.unknown(),
  unit: z.string().max(40).optional(),
});
const ReplySchema = z.object({ answers: z.array(AnswerSchema).max(40), note: z.string().max(2000).optional() });

export interface ModelAnswer {
  quantity: string;
  /** null when the model gave no finite number. */
  value: number | null;
  unit: string;
  /** Set when the value was a string that had to be read as a number. */
  lenient?: "numeric-string";
}
export interface ParsedReply {
  answers: ModelAnswer[];
  note: string;
  /** Kinds of leniency that were needed to read the answers. */
  lenient: string[];
}

export function systemPrompt(tools: boolean): string {
  return [
    "You are sitting an engineering exam. Answer each question with a number and its unit.",
    tools
      ? "You may use the provided calculation tools (calc_search, calc_describe, calc_run, unit_convert, material_list, material_get, process_search, process_get) to find and run calculations and convert units. Check each result against the problem before you answer."
      : "No tools are available. Work the problem by hand.",
    "When you are done, reply with a single JSON object and nothing else: " +
      '{"answers":[{"quantity":"<ask name, copied exactly>","value":<number>,"unit":"<unit>"}],"note":"<one or two sentences on the method>"}.',
    "Give one entry per ask. `value` must be a plain number (no text, no units inside it). Use the unit the ask requests.",
  ].join("\n");
}

export function userPrompt(s: Shown): string {
  const lines = [s.statement, "", "Given:"];
  for (const g of s.givens) lines.push(`- ${g.name} = ${g.value}${g.unit === "1" ? "" : " " + g.unit}`);
  lines.push("", "Find:");
  for (const a of s.asks) lines.push(`- ${a.quantity}, in ${a.unit === "1" ? "(dimensionless)" : a.unit}`);
  return lines.join("\n");
}

/** Every fenced block and every top-level {...} block, with where it ends, plus the whole text. */
function candidates(text: string): { text: string; end: number }[] {
  const t = text.trim();
  const out: { text: string; end: number }[] = [{ text: t, end: t.length }];
  const fence = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = fence.exec(t))) out.push({ text: m[1].trim(), end: m.index + m[0].length });
  // top-level {...} blocks, found by brace matching outside strings
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") {
      if (depth++ === 0) start = i;
    } else if (c === "}" && depth > 0 && --depth === 0 && start >= 0) out.push({ text: t.slice(start, i + 1), end: i + 1 });
  }
  return out;
}

function toReply(o: unknown): ParsedReply | null {
  const r = ReplySchema.safeParse(o);
  if (!r.success) return null;
  const lenient = new Set<string>();
  const answers = r.data.answers.map((a): ModelAnswer => {
    let value: number | null = null;
    let len: ModelAnswer["lenient"];
    if (typeof a.value === "number" && Number.isFinite(a.value)) value = a.value;
    else if (typeof a.value === "string" && STRICT_NUMBER.test(a.value) && Number.isFinite(Number(a.value))) {
      value = Number(a.value);
      len = "numeric-string";
      lenient.add("numeric-string");
    }
    return { quantity: a.quantity, value, unit: (a.unit ?? "").trim(), ...(len ? { lenient: len } : {}) };
  });
  return { note: (r.data.note ?? "").slice(0, 2000), answers, lenient: [...lenient] };
}

/**
 * Strict parse of the model's reply: text or an already-decoded object. The LAST candidate in the text that has
 * the reply shape counts (the final answer, not a draft); a long reply is searched in its last MAX_ANSWER_CHARS.
 * Returns null when nothing usable is there. Never evaluates anything.
 */
export function parseReply(raw: unknown): ParsedReply | null {
  if (typeof raw !== "string") return toReply(raw);
  const tail = raw.length > MAX_ANSWER_CHARS ? raw.slice(-MAX_ANSWER_CHARS) : raw;
  const cands = candidates(tail).sort((a, b) => b.end - a.end);
  for (const c of cands) {
    let o: unknown;
    try {
      o = JSON.parse(c.text);
    } catch {
      continue;
    }
    const r = toReply(o);
    if (r) return r;
  }
  return null;
}
