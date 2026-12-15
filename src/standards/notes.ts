// Reading a thread note ("1/4-20 UNC-2B", "M6x1-6H", "2X M5x0.8 THRU", ...). The note is split into words first:
// digits are never joined across a space ("M3 6H" is M3 with tolerance class 6H, not M36). Anything that is not a
// plain thread (inserts, UNJ, ACME, trapezoidal, pipe, buttress) is reported as not supported and is never read as a
// plain one. A note that names an external thread (lower-case tolerance letter, class A, the word "external") is not
// reported as an internal-thread key.
import { THREADS, Thread } from "./threads";

export type UnsupportedKind = "insert" | "UNJ" | "ACME" | "trapezoidal" | "pipe" | "buttress";
export type ThreadNoteResult =
  | { kind: "thread"; thread: Thread; notes: string[] }
  | { kind: "external"; thread: Thread | null; detail: string }
  | { kind: "unsupported"; what: UnsupportedKind; detail: string }
  | { kind: "series-mismatch"; written: string; thread: Thread; detail: string }
  | { kind: "unlisted"; detail: string }
  | { kind: "unreadable" };

const ISO_PITCHES = [0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.75, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6];
const UNSUPPORTED: [RegExp, UnsupportedKind, string][] = [
  [/\b(STI|HELI-?\s?COIL|INSERT|KEENSERT|TIME-?SERT|RECOIL)\b/, "insert", "a threaded insert: the hole is larger than the plain tap drill"],
  [/\bUNJ[FCE]?\b/, "UNJ", "UNJ thread (controlled root radius)"],
  [/\bACME\b/, "ACME", "ACME or stub ACME thread"],
  [/\bTR\s?\d/, "trapezoidal", "trapezoidal (Tr) thread"],
  [/\b(NPT|NPTF|NPS|NPSM|NPSC|NPSL|BSPT|BSPP|BSP|BSPF)\b|\bPG\s?\d|\bR[CP]\s?\d|(^|[^A-Z0-9])[GR]\s?\d+\/\d+/, "pipe", "pipe thread"],
  [/\bBUTT(RESS)?\b/, "buttress", "buttress thread"],
];

function normalise(note: string): string {
  return note
    .replace(/[¼]/g, "1/4").replace(/[½]/g, "1/2").replace(/[¾]/g, "3/4")
    .replace(/[×]/g, "x").replace(/["″′,;()]/g, " ")
    .replace(/\bno\.?\s*(?=\d)/gi, "#");
}

/** Read a thread note. Never throws. */
export function readThreadNote(note: string): ThreadNoteResult {
  const original = normalise(note);
  let s = original.toUpperCase().replace(/\s+/g, " ").trim();
  if (s === "") return { kind: "unreadable" };

  for (const [re, what, detail] of UNSUPPORTED) if (re.test(s)) return { kind: "unsupported", what, detail };

  // count prefixes and suffixes: "2X M5", "4X M3", "10-32 UNF 2X"
  s = s.replace(/(^| )\d+ ?X(?= |$)/g, " ").replace(/\s+/g, " ").trim();
  // "M 6" -> "M6"; "M4 X 10" -> "M4X10" (a spaced x between numbers is an x)
  s = s.replace(/\bM\s+(?=\d)/g, "M").replace(/(\d)\s+X\s+(?=[\d.])/g, "$1X");
  // mixed numbers "1 1/8" -> "1-1/8"
  s = s.replace(/(\d)\s+(\d+\/\d+)/g, "$1-$2");

  const hasUpper = /[A-Z]/.test(original);
  const external =
    /\b(EXTERNAL|EXT|MALE)\b/.test(s) ||
    (hasUpper && /(^|[\s-])\d[cdefgh](?![A-Za-z0-9])/.test(original)) || // 6g, 6e, 6h in lower case
    /(^|[\s-])[123]A\b/.test(s); // UN class 1A, 2A, 3A
  const ext = (thread: Thread | null): ThreadNoteResult => ({
    kind: "external", thread, detail: "the note names an external thread: this is an internal-hole identifier, so no internal-thread key is reported",
  });

  // metric
  const tokens = s.split(" ");
  for (const tok of tokens) {
    const m = /^M(\d+(?:\.\d+)?)(?:X(\d+(?:\.\d+)?))?(?:X[\d.]+)*(?:-.*)?$/.exec(tok);
    if (!m) continue;
    const D = Number(m[1]);
    const sizes = THREADS.filter((t) => t.system === "metric" && Math.abs(t.D - D) < 1e-9);
    let P: number | undefined = m[2] !== undefined ? Number(m[2]) : undefined;
    if (P !== undefined) {
      const listed = sizes.find((t) => Math.abs(t.P - P!) < 1e-9);
      if (listed) return external ? ext(listed) : { kind: "thread", thread: listed, notes: [] };
      // not a listed pitch: a number that is not an ISO pitch is a depth ("M4 X 10 DP"), not a pitch
      if (!ISO_PITCHES.some((p) => Math.abs(p - P!) < 1e-9)) P = undefined;
      else return { kind: "unlisted", detail: `M${D}x${P}: ${P} mm is not a pitch listed for M${D}` };
    }
    const coarse = sizes.find((t) => t.series === "metric coarse");
    if (!coarse) return { kind: "unlisted", detail: `M${D} is not a listed metric size` };
    const notes = m[2] !== undefined ? [`"${m[2]}" after M${D} is not a pitch: read as a depth, coarse pitch assumed`] : [];
    return external ? ext(coarse) : { kind: "thread", thread: coarse, notes };
  }

  // unified, with threads per inch
  const SIZE = String.raw`(#?\d+-\d+\/\d+|#?\d+\/\d+|#?\d+|\d*\.\d+)`;
  const u = new RegExp(`(?:^|[^A-Z0-9./#-])${SIZE}-(\\d+)(?![\\d/.])`).exec(s) ?? new RegExp(`^${SIZE}-(\\d+)(?![\\d/.])`).exec(s);
  const series = /\b(UNC|UNF|UNEF)\b/.exec(s)?.[1];
  const byDesignation = (name: string) => THREADS.find((t) => t.system === "unified" && t.designation === name);
  const byDecimal = (v: number, tpi: number) => THREADS.find((t) => t.system === "unified" && t.tpi === tpi && Math.abs(t.D / 25.4 - v) < 0.0006);
  const sizeNames = (size: string) => (!size.startsWith("#") && /^\d+$/.test(size) ? [`#${size}`, size] : [size]);
  if (u) {
    const size = u[1], tpi = Number(u[2]);
    let hit: Thread | undefined;
    if (/^\d*\.\d+$/.test(size)) hit = byDecimal(Number(size), tpi);
    else for (const n of sizeNames(size)) { hit = byDesignation(`${n}-${tpi}`); if (hit) break; }
    if (!hit) return { kind: "unlisted", detail: `${size}-${tpi} is not a listed unified thread` };
    if (series && hit.series !== series) {
      const listed = THREADS.find((t) => t.series === series && t.nominal === hit!.nominal);
      return {
        kind: "series-mismatch", written: series, thread: hit,
        detail: `the written series ${series} does not list ${hit.designation}${listed ? ` (${series} lists ${listed.designation})` : ""}; ${hit.designation} is ${hit.series}`,
      };
    }
    return external ? ext(hit) : { kind: "thread", thread: hit, notes: [] };
  }
  // size and series without a pitch: "1/4 UNC"
  const v = new RegExp(`(?:^|[^A-Z0-9./#-])${SIZE}\\s*(UNC|UNF|UNEF)\\b`).exec(s);
  if (v) {
    for (const n of sizeNames(v[1])) {
      const hit = THREADS.find((t) => t.series === v[2] && t.designation.startsWith(`${n}-`) && /^\d+$/.test(t.designation.slice(n.length + 1)));
      if (hit) return external ? ext(hit) : { kind: "thread", thread: hit, notes: [] };
    }
    return { kind: "unlisted", detail: `${v[1]} ${v[2]} is not a listed size` };
  }
  return { kind: "unreadable" };
}

/** The plain internal thread a note names, or null (also null for unsupported, external, mismatched and unreadable notes). */
export function parseThreadNote(note: string): Thread | null {
  const r = readThreadNote(note);
  return r.kind === "thread" ? r.thread : null;
}
