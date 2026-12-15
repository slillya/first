// The prompt, the answer schema and the strict parser for what the model sends back.
import { z } from "zod";
import type { Shown } from "./exam";

export const MAX_ANSWER_CHARS = 20_000;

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
}
export interface ParsedReply {
  answers: ModelAnswer[];
  note: string;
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
  const lines = [`Problem ${s.id}`, "", s.statement, "", "Given:"];
  for (const g of s.givens) lines.push(`- ${g.name} = ${g.value}${g.unit === "1" ? "" : " " + g.unit}`);
  lines.push("", "Find:");
  for (const a of s.asks) lines.push(`- ${a.quantity}, in ${a.unit === "1" ? "(dimensionless)" : a.unit}`);
  return lines.join("\n");
}

function candidates(text: string): string[] {
  const t = text.trim();
  const out = [t];
  const fence = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = fence.exec(t))) out.push(m[1].trim());
  // last top-level {...} block, found by brace matching outside strings
  let depth = 0, start = -1, inStr = false, esc = false, last: string | null = null;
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
    } else if (c === "}" && depth > 0 && --depth === 0 && start >= 0) last = t.slice(start, i + 1);
  }
  if (last) out.push(last);
  return out;
}

/** Strict parse of the model's reply: text or an already-decoded object. Returns null when nothing usable is there. Never evaluates anything. */
export function parseReply(raw: unknown): ParsedReply | null {
  let objs: unknown[];
  if (typeof raw === "string") {
    if (raw.length > MAX_ANSWER_CHARS) return null;
    objs = [];
    for (const c of candidates(raw)) {
      try {
        objs.push(JSON.parse(c));
      } catch {
        /* try the next candidate */
      }
    }
  } else objs = [raw];
  for (const o of objs) {
    const r = ReplySchema.safeParse(o);
    if (!r.success) continue;
    return {
      note: (r.data.note ?? "").slice(0, 2000),
      answers: r.data.answers.map((a) => ({
        quantity: a.quantity,
        value: typeof a.value === "number" && Number.isFinite(a.value) ? a.value : null,
        unit: (a.unit ?? "").trim(),
      })),
    };
  }
  return null;
}
