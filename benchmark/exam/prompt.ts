// The prompt, the answer schema and the strict parser for what the model sends back.
import { z } from "zod";
import type { Shown } from "./exam";

/** The line after which the answer is given, as one JSON object. The grader reads the first object after the LAST such line. */
export const MARKER = "FINAL ANSWER";
const MARKER_LINE = /^[ \t>*#_`]*FINAL ANSWER[ \t:*_`\r]*$/gim;
/** Only the last this-many characters of a reply are searched for the answer. */
export const MAX_ANSWER_CHARS = 20_000;
/** A value given as a string is accepted only if the whole string matches this. */
export const STRICT_NUMBER = /^[+-]?(\d+|\d{1,3}(,\d{3})+)(\.\d+)?([eE][+-]?\d+)?$/;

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
  /** With a marker: the other answer-shaped objects after it, in order (this one is the first). */
  afterMarker: ParsedReply[];
}

export function systemPrompt(tools: boolean): string {
  return [
    "You are sitting an engineering exam. Answer each question with a number and its unit.",
    tools
      ? "You may use the provided calculation tools (calc_search, calc_describe, calc_run, unit_convert, material_list, material_get, process_search, process_get) to find and run calculations and convert units. Check each result against the problem before you answer."
      : "No tools are available. Work the problem by hand.",
    `End your reply with the line ${MARKER} on a line by itself, followed by the answer as one JSON object on the lines after it, and nothing after that object: ` +
      '{"answers":[{"quantity":"<ask name, copied exactly>","value":<number>,"unit":"<unit>"}],"note":"<one or two sentences on the method>"}.',
    "Give one entry per ask. `value` must be a JSON number, not text and with no unit inside it; the unit goes in the `unit` field. Use the unit the ask requests.",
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

/** The {...} block that starts at `start`, read as JSON text (quotes inside it are its own); null if it does not close. */
function jsonBlockFrom(t: string, start: number): string | null {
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
    else if (c === "}" && --depth === 0) return t.slice(start, i + 1);
  }
  return null;
}

/** JSON.parse, and if that fails, once more with trailing commas before } or ] removed (outside strings). Comments stay unread. */
function parseJson(text: string): { value: unknown; repaired: boolean } | null {
  try {
    return { value: JSON.parse(text), repaired: false };
  } catch {
    /* try the repair */
  }
  let out = "", inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    if (c === ",") {
      const next = /^\s*([}\]])/.exec(text.slice(i + 1));
      if (next) continue;
    }
    out += c;
  }
  if (out === text) return null;
  try {
    return { value: JSON.parse(out), repaired: true };
  } catch {
    return null;
  }
}

/** Every answer-shaped JSON object in `t`, in order. Text in braces that is not JSON (LaTeX, sets) is skipped. */
function shapedObjects(t: string): ParsedReply[] {
  const out: ParsedReply[] = [];
  for (let i = t.indexOf("{"); i >= 0; i = t.indexOf("{", i + 1)) {
    for (const block of [jsonBlockFrom(t, i), balancedFrom(t, i)]) {
      if (!block) continue;
      const j = parseJson(block);
      const r = j ? toReply(j.value, j.repaired) : null;
      if (r) {
        out.push(r);
        i += block.length - 1; // do not read the objects inside an answer again
        break;
      }
    }
  }
  return out;
}

function toReply(o: unknown, repaired = false): ParsedReply | null {
  const r = ReplySchema.safeParse(o);
  if (!r.success) return null;
  const lenient = new Set<string>(repaired ? ["trailing-comma"] : []);
  const answers = r.data.answers.map((a): ModelAnswer => {
    let value: number | null = null;
    let len: ModelAnswer["lenient"];
    if (typeof a.value === "number" && Number.isFinite(a.value)) value = a.value;
    else if (typeof a.value === "string" && STRICT_NUMBER.test(a.value.trim()) && Number.isFinite(Number(a.value.trim().replace(/,/g, "")))) {
      value = Number(a.value.trim().replace(/,/g, ""));
      len = "numeric-string";
      lenient.add("numeric-string");
    }
    return { quantity: a.quantity, value, unit: (a.unit ?? "").trim(), ...(len ? { lenient: len } : {}) };
  });
  return { note: (r.data.note ?? "").slice(0, 2000), answers, lenient: [...lenient], marker: false, alternatives: [], afterMarker: [] };
}

/**
 * Strict parse of the model's reply: text or an already-decoded object. Never evaluates anything.
 * With the marker line (any letter case, on a line of its own): the answer is the first answer-shaped JSON object after the LAST
 * marker that names an ask (the grader picks among `afterMarker`); prose, LaTeX or a fence may stand in between. Without one there is no answer. Without a marker: every balanced {...} block that has the reply
 * shape is a candidate; the last is returned with the earlier ones as `alternatives`, and the grader decides whether they agree.
 * A long reply is searched in its last MAX_ANSWER_CHARS characters.
 */
export function parseReply(raw: unknown): ParsedReply | null {
  if (typeof raw !== "string") return toReply(raw);
  const tail = raw.length > MAX_ANSWER_CHARS ? raw.slice(-MAX_ANSWER_CHARS) : raw;
  let lastMarkerEnd = -1;
  for (const m of tail.matchAll(MARKER_LINE)) lastMarkerEnd = (m.index ?? 0) + m[0].length;
  if (lastMarkerEnd >= 0) {
    const [first, ...rest] = shapedObjects(tail.slice(lastMarkerEnd));
    return first ? { ...first, marker: true, afterMarker: rest } : null;
  }
  const found = shapedObjects(tail);
  if (!found.length) return null;
  const last = found[found.length - 1];
  return { ...last, alternatives: found.slice(0, -1) };
}
