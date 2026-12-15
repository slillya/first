// Reading a thread note ("1/4-20 UNC-2B", "M6x1-6H", "2X M5x0.8 THRU", ...). A note is evidence, not proof.
// The note is split into words first: digits are never joined across a space ("M3 6H" is M3 with tolerance class
// 6H, not M36). Anything that is not a plain internal thread is reported as such and never read as one: inserts,
// UNJ, ACME, trapezoidal, pipe and buttress threads are "unsupported"; an external thread, a radius, a screw
// clearance or counterbore note, two different threads in one note, and a written series that does not list the
// pitch each get their own kind.
import { THREADS, Thread } from "./threads";
import { parseFraction } from "./types";

export type UnsupportedKind = "insert" | "UNJ" | "ACME" | "trapezoidal" | "pipe" | "buttress";
export interface ScrewSize { nominal: string; label: string; system: "metric" | "inch" }
export type ThreadNoteResult =
  | { kind: "thread"; thread: Thread; notes: string[]; leftHand: boolean; /** the number of holes the note states ("(3) 1/4-20 TAP", "3X"), never part of the size */ quantity?: number; /** a countersink or counterbore after a stated thread: a lead-in chamfer or recess, a second feature, not read further */ secondFeature?: "counterbore" | "countersink"; /** a second operation with its own size ("& 3/8 REAM") was not read: the note alone never settles */ unreadSecondFeature?: boolean }
  /** a note that names more than one feature ("TAPPED M6 / CLR M5"): every part read on its own */
  | { kind: "multiple"; readings: ThreadNoteResult[]; detail: string }
  /** a counterbore or countersink dimension that belongs to another feature of the part (detail not supported) */
  | { kind: "other-feature"; what: "counterbore" | "countersink" | "hardware"; detail: string; /** the screw size beside a hardware word */ nominal?: string; /** the hardware word: "DOWEL", "WASHER", "NUT" ... */ word?: string }
  | { kind: "external"; thread: Thread | null; detail: string; leftHand: boolean }
  | { kind: "unsupported"; what: UnsupportedKind; detail: string; nominal?: string }
  | { kind: "series-mismatch"; written: string; thread: Thread; detail: string; leftHand: boolean }
  | { kind: "screw-clearance"; screw: ScrewSize | null; recess: boolean; detail: string }
  | { kind: "ambiguous"; threads: Thread[]; detail: string }
  | { kind: "unlisted"; detail: string }
  | { kind: "unreadable"; detail?: string };

const ISO_PITCHES = [0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.75, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6];
/** hardware words that name a part, not a thread; parts that bring their own thread (weld, clinch, rivet, cage, T nuts, PEM, NUTSERT) are not a tapped hole either */
const HARDWARE_WORD = /\b(DOWEL PIN|DOWEL|SPRING PIN|ROLL PIN|PIN|WASHER|WELD NUT|CLINCH NUT|RIV-?ET NUT|RIV-?NUT|NUTSERT|CAGE NUT|T-NUT|PEM(?: NUT)?|NUT|RIVET|BEARING|BUSHING|MAGNET)\b/;
const UNSUPPORTED: [RegExp, UnsupportedKind, string][] = [
  [/\b(STI|HELI-?\s?COIL|INSERT|KEENSERT|TIME-?SERT|RECOIL|COIL)\b/, "insert", "a threaded insert: the hole is larger than the plain tap drill"],
  [/\bUNJ[FCE]?\b/, "UNJ", "UNJ thread (controlled root radius)"],
  [/\bACME\b/, "ACME", "ACME or stub ACME thread"],
  [/\bTR\s?\d/, "trapezoidal", "trapezoidal (Tr) thread"],
  [/\b(NPT|NPTF|NPS|NPSM|NPSC|NPSL|BSPT|BSPP|BSP|BSPF)\b|\bPG\s?\d|\bR[CP]\s?\d|(^|[^A-Z0-9])[GR]\s?\d+\/\d+/, "pipe", "pipe thread"],
  [/\bBUTT(RESS)?\b/, "buttress", "buttress thread"],
];

function normalise(note: string, decimalComma: boolean): string {
  let t = note
    .replace(/[¼]/g, "1/4").replace(/[½]/g, "1/2").replace(/[¾]/g, "3/4")
    .replace(/[×]/g, "x")
    .replace(/[↧]/g, " DP ").replace(/[⌴]/g, " CBORE ").replace(/[⌵]/g, " CSINK ")
    .replace(/["″′']/g, ""); // inch marks and apostrophes (C'BORE) vanish without leaving a gap
  if (decimalComma) t = t.replace(/(\d),(\d)/g, "$1.$2");
  return t.replace(/[,;()]/g, " ").replace(/\bno\.?\s*(?=\d)/gi, "#");
}

interface Found { thread: Thread | null; note: string; explicitPitch?: boolean; unlisted?: string; mismatch?: ThreadNoteResult; screw?: ScrewSize }
const screwOf = (t: Thread): ScrewSize => ({ nominal: t.nominal, label: t.system === "unified" ? t.designation.slice(0, t.designation.lastIndexOf("-")) : t.nominal, system: t.system === "unified" ? "inch" : "metric" });

// A count is only ever a leading "2X" (optionally in brackets) or a trailing "(2X)", "2 PLACES", "2 PLCS", "TYP".
// A number followed by X inside a thread designation ("M8 X 1 X 12") is never a count.
function stripCounts(t: string): { text: string; count: boolean; quantity?: number } {
  let c = false, q: number | undefined;
  let u = t.replace(/^\s*[\[(]?\s*(\d+)\s*X\s*[\])]?\s+(?=[A-Za-z#.\u00d8\d])(?![\d.]+\s*(?:X|DP|DEEP)\b)/i, (_m, n) => { c = true; q = Number(n); return ""; });
  // "(3) 1/4-20 TAP": a bracketed quantity, never the whole part of a mixed number
  u = u.replace(/^\s*\(\s*(\d+)\s*\)\s*(?=[A-Za-z#.\u00d8\d])/, (_m, n) => { c = true; q = Number(n); return ""; });
  u = u.replace(/[\s,;]*(?:\(\s*(\d+)\s*X\s*\)|\(\s*TYP\.?\s*\)|\b(\d+)\s*(?:PLACES?|PLCS|PL|HOLES)\b\.?|\bTYP\.?)\s*$/i, (_m, a1, a2) => { c = true; if (q === undefined && (a1 || a2)) q = Number(a1 ?? a2); return ""; });
  return { text: u, count: c, ...(q !== undefined ? { quantity: q } : {}) };
}

function readOnce(note: string, decimalComma: boolean): ThreadNoteResult {
  const counted = stripCounts(note);
  const original = normalise(counted.text, decimalComma);
  let s = original.toUpperCase().replace(/\s+/g, " ").trim().replace(/\s*-\s*/g, "-");
  if (s === "") return { kind: "unreadable" };
  // series before size: "UNC 1/4", "UNC 1/4-20" read as "1/4 UNC", "1/4-20 UNC"
  s = s.replace(/(?<![A-Z])(UNC|UNF|UNEF)\s+(#?\d+-\d+\/\d+|#?\d+\/\d+|#?\d+|\d*\.\d+)(-\d+)?(?![\dA-Z/.])/g, "$2$3 $1");

  // a radius, not a thread: "R1/4 FILLET", "2X R1/8", "R3 RAD"
  if (/\b(FILLET|RAD|RADIUS)\b/.test(s) || /(^|[^A-Z0-9])\d+ ?X ?R ?\d/.test(s) || (counted.count && /^R ?\d/.test(s))) return { kind: "unreadable", detail: "a radius" };

  const recess = /\b(CBORE|CSK|CSINK|COUNTERBORE|COUNTERSINK)\b/.test(s);
  const hardware = /\b(SHCS|FHCS|BHCS|SHSS|BOLT|SCREW)\b/.test(s);
  const clearanceWords = hardware || /\b(CLEARANCE|CLR|CLEAR)\b/.test(s) || (/\bFOR\s+(M\d|#\d|\d+\/\d)/.test(s) && !/\bTAP(PED)?\b/.test(s));
  let clearance = recess || clearanceWords;
  const leftHand = /\bLH\b|(?<=\d[AB])LH\b|\bL\.H\b|LEFT[ -]?HAND/.test(s);

  s = s.replace(/\s+/g, " ").trim();
  s = s.replace(/\bM\s+(?=\d)/g, "M").replace(/(\d)\s+X\s+(?=[\d.])/g, "$1X"); // "M 6", "M4 X 10"
  s = s.replace(/(\d)\s+(\d+\/\d+)/g, "$1-$2"); // mixed numbers "1 1/8"
  const hasUpper = /[A-Z]/.test(original);
  const external =
    /\b(EXTERNAL|EXT|MALE)\b/.test(s) ||
    (hasUpper && /(^|[\s-])\d[cdefgh](?![A-Za-z0-9])/.test(original)) || // 6g, 6e in lower case
    /(^|[\s-])[123]A\b/.test(s);
  const series = /(?<![A-Z])(UNC|UNF|UNEF|UNS)(?![A-Z])/.exec(s)?.[1];

  const tokens = s.split(" ");
  const found: Found[] = [];
  // metric tokens
  tokens.forEach((tok, i) => {
    const m = /^M(\d+(?:\.\d+)?)(?:X(\d+(?:\.\d+)?))?((?:X[\d.]+)*)(?:-.*)?$/.exec(tok);
    if (!m) return;
    const D = Number(m[1]);
    const sizes = THREADS.filter((t) => t.system === "metric" && Math.abs(t.D - D) < 1e-9);
    const screw: ScrewSize = { nominal: `M${D}`, label: `M${D}`, system: "metric" };
    const coarse = sizes.find((t) => t.series === "metric coarse");
    if (m[2] !== undefined) {
      const P = Number(m[2]);
      const listed = sizes.find((t) => Math.abs(t.P - P) < 1e-9);
      const extra = m[3] ? /X([\d.]+)/.exec(m[3])![1] : null;
      if (listed) { found.push({ thread: listed, note: extra ? `"${extra}" after the pitch is a depth, not a count` : "", screw, explicitPitch: true }); return; }
      const depthWord = tokens.slice(i + 1, i + 3).some((w) => /^(DP|DEEP|DEPTH)$/.test(w));
      if (depthWord || P >= D) {
        if (!coarse) found.push({ thread: null, note: "", unlisted: `M${D} is not a listed metric size`, screw });
        else found.push({ thread: coarse, note: `"${m[2]}" after M${D} is a depth, not a pitch: coarse pitch assumed`, screw });
        return;
      }
      found.push({ thread: null, note: "", unlisted: `M${D}x${P}: ${P} mm is not a pitch listed for M${D}`, screw });
      return;
    }
    if (!coarse) found.push({ thread: null, note: "", unlisted: `M${D} is not a listed metric size`, screw });
    else found.push({ thread: coarse, note: "", screw });
  });
  // unified with threads per inch
  const SIZE = String.raw`(#?\d+-\d+\/\d+|#?\d+\/\d+|#?\d+|\d*\.\d+)`;
  const byDesignation = (name: string) => THREADS.find((t) => t.system === "unified" && t.designation === name);
  const byDecimal = (v: number, tpi: number) => THREADS.find((t) => t.system === "unified" && t.tpi === tpi && Math.abs(t.D / 25.4 - v) < 0.0006);
  const sizeNames = (size: string) => (!size.startsWith("#") && /^\d+$/.test(size) ? [`#${size}`, size] : [size]);
  let anyUnified = false;
  for (const u of s.matchAll(new RegExp(`(?:^|[^A-Z0-9./#-])${SIZE}-(\\d+)(?![\\d/.])`, "g"))) {
    anyUnified = true;
    const size = u[1], tpi = Number(u[2]);
    let hit: Thread | undefined;
    if (/^\d*\.\d+$/.test(size)) hit = byDecimal(Number(size), tpi);
    else for (const n of sizeNames(size)) { hit = byDesignation(`${n}-${tpi}`); if (hit) break; }
    if (!hit) { found.push({ thread: null, note: "", unlisted: `${size}-${tpi} is not a listed unified thread` }); continue; }
    if (series === "UNS") {
      found.push({ thread: hit, note: "", mismatch: { kind: "series-mismatch", written: "UNS", thread: hit, leftHand, detail: `the written series UNS (special series) is not in the tables; ${hit.designation} is listed as ${hit.series}` }, screw: screwOf(hit) });
    } else if (series && hit.series !== series) {
      const listed = THREADS.find((t) => t.series === series && t.nominal === hit!.nominal);
      found.push({ thread: hit, note: "", mismatch: { kind: "series-mismatch", written: series, thread: hit, leftHand, detail: `the written series ${series} does not list ${hit.designation}${listed ? ` (${series} lists ${listed.designation})` : ""}; ${hit.designation} is ${hit.series}` }, screw: screwOf(hit) });
    } else found.push({ thread: hit, note: "", screw: screwOf(hit), explicitPitch: true });
  }
  if (!anyUnified) {
    const v = new RegExp(`(?:^|[^A-Z0-9./#-])${SIZE}\\s*(UNC|UNF|UNEF)\\b`).exec(s);
    if (v) {
      let hit: Thread | undefined;
      for (const n of sizeNames(v[1])) { hit = THREADS.find((t) => t.series === v[2] && t.designation.startsWith(`${n}-`) && /^\d+$/.test(t.designation.slice(n.length + 1))); if (hit) break; }
      found.push(hit ? { thread: hit, note: "", screw: screwOf(hit) } : { thread: null, note: "", unlisted: `${v[1]} ${v[2]} is not a listed size` });
    }
  }

  // a designation that states its pitch, series, class or a TAP word is a thread callout even when a countersink or counterbore follows it:
  // the recess is a second feature (a lead-in chamfer), not a clearance for a screw. A bare "M8" with a recess stays a screw clearance.
  const statesThread = found.some((f) => f.thread && (f.explicitPitch || series)) || /(^|[\s-])([123][AB]|[4-9][HG]\d?)\b/.test(s) || /\b(TAP|TAPPED|THD|THREAD)\b/.test(s);
  let secondFeature: "counterbore" | "countersink" | undefined;
  if (clearance && recess && !clearanceWords && statesThread && found.some((f) => f.thread)) {
    clearance = false;
    secondFeature = /\b(CSK|CSINK|COUNTERSINK)\b/.test(s) ? "countersink" : "counterbore";
  }
  // a bare screw size in a clearance note ("CLR 1/4", "#10 CLEARANCE", "FOR #10 SCREW"): the nominal size, with no pitch
  if (clearance && !found.some((f) => f.screw)) {
    for (const tok of tokens) {
      if (!/^#\d+$|^\d+\/\d+$/.test(tok)) continue;
      const inches = tok.startsWith("#") ? Math.round((0.06 + 0.013 * Number(tok.slice(1))) * 1e6) / 1e6 : parseFraction(tok);
      const t = THREADS.find((x) => x.system === "unified" && Math.abs(x.D / 25.4 - inches) < 1e-4);
      if (t) { found.push({ thread: null, note: "", screw: { nominal: t.nominal, label: tok, system: "inch" } }); break; }
    }
  }
  const nominalOfFirst = found.find((f) => f.screw)?.screw?.nominal;
  for (const [re, what, detail] of UNSUPPORTED) if (re.test(s)) return { kind: "unsupported", what, detail, ...(nominalOfFirst ? { nominal: nominalOfFirst } : {}) };
  const distinct = [...new Map(found.filter((f) => f.thread).map((f) => [f.thread!.key, f.thread!])).values()];
  if (clearance) {
    const sc = found.find((f) => f.screw)?.screw ?? null;
    return { kind: "screw-clearance", screw: sc, recess, detail: `a clearance${recess ? " or counterbore/countersink" : ""} note for ${sc ? `a ${sc.label} screw` : "a screw of no stated size"}, not a tapped hole` };
  }
  // a part that is not a thread in this hole (a dowel, washer, nut, rivet, bearing, bushing, magnet): never a tapped hole; STUD stays a thread
  const hw = HARDWARE_WORD.exec(s);
  if (hw) {
    const word = hw[1].replace(/\s+/g, " ");
    return { kind: "other-feature", what: "hardware", word, ...(nominalOfFirst ? { nominal: nominalOfFirst } : {}), detail: `a ${word} (hardware that is not a thread in this hole)${nominalOfFirst ? `, size ${nominalOfFirst}` : ""}: no thread is read from it` };
  }
  if (distinct.length >= 2) return { kind: "ambiguous", threads: distinct, detail: `the note names two different threads: ${distinct.map((t) => t.designation).join(" and ")}` };
  const first = found[0];
  if (!first) return { kind: "unreadable" };
  if (first.unlisted) return { kind: "unlisted", detail: first.unlisted };
  if (first.mismatch) return first.mismatch;
  const thread = first.thread!;
  if (external) return { kind: "external", thread, leftHand, detail: "the note names an external thread: this is an internal-hole identifier, so no internal-thread key is reported" };
  const second = /\b(REAM(?:ED)?|SPOT-?FACE|BORE[D]?)\b/.test(s.replace(/\b(CBORE|COUNTERBORE)\b/g, ""));
  return { kind: "thread", thread, notes: first.note ? [first.note] : [], leftHand, ...(counted.quantity !== undefined ? { quantity: counted.quantity } : {}), ...(secondFeature ? { secondFeature } : {}), ...(second ? { unreadSecondFeature: true } : {}) };
}

/** Split a note that names more than one feature: " / ", ";" and a comma between features (never a comma between digits, which is a decimal mark). */
function splitFeatures(note: string): string[] {
  return note.split(/\s\/\s|;|(?<!\d),|,(?!\d)/).map((x) => x.trim()).filter((x) => x !== "");
}

function readDecimal(note: string): ThreadNoteResult {
  const r = readOnce(note, true);
  // a comma between digits is a decimal mark when the result is a listed size or pitch; otherwise it was a separator
  if ((r.kind === "unlisted" || r.kind === "unreadable") && /\d,\d/.test(note)) {
    const r2 = readOnce(note, false);
    if (r2.kind !== "unreadable" && r2.kind !== "unlisted") return r2;
  }
  return r;
}

const isHoleReading = (r: ThreadNoteResult) => r.kind !== "other-feature" && r.kind !== "unreadable";

/**
 * Read a thread note. Never throws. A note that names several features ("TAPPED M6 / CLR M5", "1/4-20, 3/8 CBORE")
 * is split and every part read on its own: kind "multiple" lists every reading. Parts that are only dimensions (a
 * diameter, "THRU ALL") add nothing; a counterbore part with no screw size merges into a clearance reading, and stands
 * alone as an "other-feature" next to a thread.
 */
export function readThreadNote(note: string): ThreadNoteResult {
  const whole = readDecimal(note);
  const parts = splitFeatures(note);
  if (parts.length < 2) return whole;
  const raw = parts.map((q) => ({ q, r: readDecimal(q) }));
  // a part that is only a left-hand word ("LEFT HAND", "LH") belongs to the thread read just before it, up to the next thread designation
  raw.forEach((x, i) => {
    if (x.r.kind !== "unreadable" || !/\b(LH|L\.H|LEFT[ -]?HAND)\b/i.test(x.q)) return;
    for (let j = i - 1; j >= 0; j--) {
      const y = raw[j].r;
      if (y.kind === "thread" || y.kind === "external") { raw[j] = { q: raw[j].q, r: { ...y, leftHand: true } }; break; }
      if (y.kind !== "unreadable") break;
    }
  });
  const pairs = raw.filter((x) => x.r.kind !== "unreadable");
  if (pairs.length === 0) return whole;
  const anchorClearance = pairs.some((x) => x.r.kind === "screw-clearance" && x.r.screw !== null && /\b(CLEARANCE|CLR|CLEAR|SHCS|FHCS|BHCS|BOLT|SCREW|FOR)\b/i.test(x.q));
  const hasThread = pairs.some((x) => x.r.kind === "thread" || x.r.kind === "external" || x.r.kind === "ambiguous");
  const recessWord = /CBORE|C'BORE|CSK|CSINK|COUNTERBORE|COUNTERSINK|\u2334|\u2335/i;
  let readings: ThreadNoteResult[] = pairs.flatMap(({ q, r }): ThreadNoteResult[] => {
    if (r.kind !== "screw-clearance" || !r.recess) return [r];
    const saysClearance = /\b(CLEARANCE|CLR|CLEAR|SHCS|FHCS|BHCS|BOLT|SCREW|FOR)\b/i.test(q);
    if (saysClearance) return [r];
    if (anchorClearance) return []; // "⌴ Ø11 ↧6.5" in a clearance note is its recess
    if (hasThread) return [{ kind: "other-feature", what: /CSK|CSINK|COUNTERSINK|\u2335/i.test(q) ? "countersink" : "counterbore", detail: "a counterbore or countersink of another feature: not read further" }];
    return [r];
  });
  if (anchorClearance) {
    const rec = parts.some((q) => recessWord.test(q));
    readings = readings.map((r) => (r.kind === "screw-clearance" && r.screw !== null && rec ? { ...r, recess: true } : r));
  }
  const keyOf = (r: ThreadNoteResult) => (r.kind === "thread" ? `t:${r.thread.key}` : r.kind === "screw-clearance" ? `c:${r.screw?.nominal}` : JSON.stringify(r));
  readings = readings.filter((r, i) => readings.findIndex((x) => keyOf(x) === keyOf(r)) === i);
  if (readings.length === 1) return readings[0];
  if (readings.length === 0) return whole;
  if (readings.every((r) => r.kind === "thread")) {
    const ts = readings.map((r) => (r as { thread: Thread }).thread);
    return { kind: "ambiguous", threads: ts, detail: `the note names two different threads: ${ts.map((t) => t.designation).join(" and ")}` };
  }
  return { kind: "multiple", readings, detail: `the note names ${readings.length} features: ${readings.map(describeReading).join("; ")}` };
}

export function describeReading(r: ThreadNoteResult): string {
  switch (r.kind) {
    case "thread": return `a thread ${r.thread.designation}`;
    case "screw-clearance": return `a clearance${r.recess ? " with a recess" : ""} for ${r.screw ? `a ${r.screw.label} screw` : "a screw of no stated size"}`;
    case "other-feature": return r.what === "hardware" ? `a ${r.word} (not a thread)` : `a ${r.what} (not supported)`;
    case "unsupported": return `an unsupported ${r.what} hole${r.nominal ? ` (${r.nominal})` : ""}`;
    case "external": return "an external thread";
    case "series-mismatch": return `${r.thread.designation} (written series ${r.written})`;
    case "ambiguous": return `${r.threads.map((t) => t.designation).join(" or ")}`;
    case "multiple": return r.readings.map(describeReading).join("; ");
    case "unlisted": return `unlisted (${r.detail})`;
    default: return "unreadable";
  }
}
void isHoleReading;

/** The plain internal thread a note names, or null (also null for every other kind of result). */
export function parseThreadNote(note: string): Thread | null {
  const r = readThreadNote(note);
  return r.kind === "thread" ? r.thread : null;
}
