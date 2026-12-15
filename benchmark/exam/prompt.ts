// The prompt, the answer schema and the strict parser for what the model sends back.
import { z } from "zod";
import type { Shown } from "./exam";

/** The line after which the answer is given, as one JSON object. The grader reads the first object after the LAST such line. */
export const MARKER = "FINAL ANSWER";
const MARKER_LINE = /^[ \t>*#_`]*FINAL ANSWER[ \t:*_`]*$/gm;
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
  /** True when the answer was taken from after the marker line. */
  marker: boolean;
  /** Without a marker: the other candidates found earlier in the text (this one is the last). */
  alternatives: ParsedReply[];
}

export function systemPrompt(tools: boolean): string {
  return [
    "You are sitting an engineering exam. Answer each question with a number and its unit.",
    tools
      ? "You may use the provided calculation tools (calc_search, calc_describe, calc_run, unit_convert, material_list, material_get, process_search, process_get) to find and run calculations and convert units. Check each result against the problem before you answer."
      : "No tools are available. Work the problem by hand.",
    `When you are done, write the line ${MARKER} on a line by itself, then the answer as one JSON object on the lines after it, and nothing after that object: ` +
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

/** The balanced {...} block that starts at `start`, by plain brace counting (no quote state: prose may hold stray quote marks). */
function balancedFrom(t: string, start: number): string | null {
  let depth = 0;
  for (let i = start; i < t.length; i++) {
    if (t[i] === "{") depth++;
    else if (t[i] === "}" && --depth === 0) return t.slice(start, i + 1);
  }
  return null;
}

/** The first JSON object in `t`, read with a string-aware scan (the object itself is well-formed JSON), else by plain counting. */
function firstObject(t: string): unknown {
  const start = t.indexOf("{");
  if (start < 0) return undefined;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try {
        return JSON.parse(t.slice(start, i + 1));
      } catch {
        return undefined;
      }
    }
  }
  const plain = balancedFrom(t, start);
  try {
    return plain ? JSON.parse(plain) : undefined;
  } catch {
    return undefined;
  }
}

function toReply(o: unknown): ParsedReply | null {
  const r = ReplySchema.safeParse(o);
  if (!r.success) return null;
  const lenient = new Set<string>();
  const answers = r.data.answers.map((a): ModelAnswer => {
    let value: number | null = null;
    let len: ModelAnswer["lenient"];
    if (typeof a.value === "number" && Number.isFinite(a.value)) value = a.value;
    else if (typeof a.value === "string" && STRICT_NUMBER.test(a.value.trim()) && Number.isFinite(Number(a.value.trim()))) {
      value = Number(a.value.trim());
      len = "numeric-string";
      lenient.add("numeric-string");
    }
    return { quantity: a.quantity, value, unit: (a.unit ?? "").trim(), ...(len ? { lenient: len } : {}) };
  });
  return { note: (r.data.note ?? "").slice(0, 2000), answers, lenient: [...lenient], marker: false, alternatives: [] };
}

/**
 * Strict parse of the model's reply: text or an already-decoded object. Never evaluates anything.
 * With the marker line: the first JSON object after the LAST marker is the answer, and whatever follows it is ignored
 * (if that object is not an answer, there is none). Without a marker: every balanced {...} block that has the reply
 * shape is a candidate; the last is returned with the earlier ones as `alternatives`, and the grader decides whether they agree.
 * A long reply is searched in its last MAX_ANSWER_CHARS characters.
 */
export function parseReply(raw: unknown): ParsedReply | null {
  if (typeof raw !== "string") return toReply(raw);
  const tail = raw.length > MAX_ANSWER_CHARS ? raw.slice(-MAX_ANSWER_CHARS) : raw;
  let lastMarkerEnd = -1;
  for (const m of tail.matchAll(MARKER_LINE)) lastMarkerEnd = (m.index ?? 0) + m[0].length;
  if (lastMarkerEnd >= 0) {
    const r = toReply(firstObject(tail.slice(lastMarkerEnd)));
    return r ? { ...r, marker: true } : null;
  }
  const found: ParsedReply[] = [];
  for (let i = tail.indexOf("{"); i >= 0; i = tail.indexOf("{", i + 1)) {
    const block = balancedFrom(tail, i);
    if (!block) continue;
    let o: unknown;
    try {
      o = JSON.parse(block);
    } catch {
      continue;
    }
    const r = toReply(o);
    if (r) found.push(r);
  }
  if (!found.length) return null;
  const last = found[found.length - 1];
  return { ...last, alternatives: found.slice(0, -1) };
}
