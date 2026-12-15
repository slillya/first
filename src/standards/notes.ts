// Reading a thread note ("1/4-20 UNC-2B", "M6x1-6H", "2X M5x0.8 THRU", ...). A note is evidence, not proof.
// The note is split into words first: digits are never joined across a space ("M3 6H" is M3 with tolerance class
// 6H, not M36). Anything that is not a plain internal thread is reported as such and never read as one: inserts,
// UNJ, ACME, trapezoidal, pipe and buttress threads are "unsupported"; an external thread, a radius, a screw
// clearance or counterbore note, two different threads in one note, and a written series that does not list the
// pitch each get their own kind.
import { THREADS, Thread } from "./threads";

export type UnsupportedKind = "insert" | "UNJ" | "ACME" | "trapezoidal" | "pipe" | "buttress";
export interface ScrewSize { nominal: string; label: string; system: "metric" | "inch" }
export type ThreadNoteResult =
  | { kind: "thread"; thread: Thread; notes: string[]; leftHand: boolean }
  | { kind: "external"; thread: Thread | null; detail: string; leftHand: boolean }
  | { kind: "unsupported"; what: UnsupportedKind; detail: string }
  | { kind: "series-mismatch"; written: string; thread: Thread; detail: string; leftHand: boolean }
  | { kind: "screw-clearance"; screw: ScrewSize | null; recess: boolean; detail: string }
  | { kind: "ambiguous"; threads: Thread[]; detail: string }
  | { kind: "unlisted"; detail: string }
  | { kind: "unreadable"; detail?: string };

const ISO_PITCHES = [0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.75, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6];
const UNSUPPORTED: [RegExp, UnsupportedKind, string][] = [
  [/\b(STI|HELI-?\s?COIL|INSERT|KEENSERT|TIME-?SERT|RECOIL)\b/, "insert", "a threaded insert: the hole is larger than the plain tap drill"],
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

interface Found { thread: Thread | null; note: string; unlisted?: string; mismatch?: ThreadNoteResult; screw?: ScrewSize }
const screwOf = (t: Thread): ScrewSize => ({ nominal: t.nominal, label: t.system === "unified" ? t.designation.slice(0, t.designation.lastIndexOf("-")) : t.nominal, system: t.system === "unified" ? "inch" : "metric" });

function readOnce(note: string, decimalComma: boolean): ThreadNoteResult {
  const original = normalise(note, decimalComma);
  let s = original.toUpperCase().replace(/\s+/g, " ").trim().replace(/\s*-\s*/g, "-");
  if (s === "") return { kind: "unreadable" };

  // a radius, not a thread: "R1/4 FILLET", "2X R1/8", "R3 RAD"
  if (/\b(FILLET|RAD|RADIUS)\b/.test(s) || /(^|[^A-Z0-9])\d+ ?X ?R ?\d/.test(s)) return { kind: "unreadable", detail: "a radius" };
  for (const [re, what, detail] of UNSUPPORTED) if (re.test(s)) return { kind: "unsupported", what, detail };

  const recess = /\b(CBORE|CSK|CSINK|COUNTERBORE|COUNTERSINK)\b/.test(s);
  const clearance = recess || /\b(CLEARANCE|CLR|CLEAR)\b/.test(s) || /\bFOR\b.*\b(SCREW|BOLT|SHCS|FHCS|BHCS|CAP)\b/.test(s);
  const leftHand = /\bLH\b|LEFT[ -]?HAND/.test(s);

  s = s.replace(/(^| )\d+ ?X(?= |$)/g, " ").replace(/\s+/g, " ").trim(); // "2X M5", "10-32 UNF 2X"
  s = s.replace(/\bM\s+(?=\d)/g, "M").replace(/(\d)\s+X\s+(?=[\d.])/g, "$1X"); // "M 6", "M4 X 10"
  s = s.replace(/(\d)\s+(\d+\/\d+)/g, "$1-$2"); // mixed numbers "1 1/8"
  const hasUpper = /[A-Z]/.test(original);
  const external =
    /\b(EXTERNAL|EXT|MALE)\b/.test(s) ||
    (hasUpper && /(^|[\s-])\d[cdefgh](?![A-Za-z0-9])/.test(original)) || // 6g, 6e in lower case
    /(^|[\s-])[123]A\b/.test(s);
  const series = /\b(UNC|UNF|UNEF|UNS)\b/.exec(s)?.[1];

  const tokens = s.split(" ");
  const found: Found[] = [];
  // metric tokens
  tokens.forEach((tok, i) => {
    const m = /^M(\d+(?:\.\d+)?)(?:X(\d+(?:\.\d+)?))?(?:X[\d.]+)*(?:-.*)?$/.exec(tok);
    if (!m) return;
    const D = Number(m[1]);
    const sizes = THREADS.filter((t) => t.system === "metric" && Math.abs(t.D - D) < 1e-9);
    const screw: ScrewSize = { nominal: `M${D}`, label: `M${D}`, system: "metric" };
    const coarse = sizes.find((t) => t.series === "metric coarse");
    if (m[2] !== undefined) {
      const P = Number(m[2]);
      const listed = sizes.find((t) => Math.abs(t.P - P) < 1e-9);
      if (listed) { found.push({ thread: listed, note: "", screw }); return; }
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
    } else found.push({ thread: hit, note: "", screw: screwOf(hit) });
  }
  if (!anyUnified) {
    const v = new RegExp(`(?:^|[^A-Z0-9./#-])${SIZE}\\s*(UNC|UNF|UNEF)\\b`).exec(s);
    if (v) {
      let hit: Thread | undefined;
      for (const n of sizeNames(v[1])) { hit = THREADS.find((t) => t.series === v[2] && t.designation.startsWith(`${n}-`) && /^\d+$/.test(t.designation.slice(n.length + 1))); if (hit) break; }
      found.push(hit ? { thread: hit, note: "", screw: screwOf(hit) } : { thread: null, note: "", unlisted: `${v[1]} ${v[2]} is not a listed size` });
    }
  }

  const distinct = [...new Map(found.filter((f) => f.thread).map((f) => [f.thread!.key, f.thread!])).values()];
  if (clearance) {
    const sc = found.find((f) => f.screw)?.screw ?? null;
    return { kind: "screw-clearance", screw: sc, recess, detail: `a clearance${recess ? " or counterbore/countersink" : ""} note for ${sc ? `a ${sc.label} screw` : "a screw of no stated size"}, not a tapped hole` };
  }
  if (distinct.length >= 2) return { kind: "ambiguous", threads: distinct, detail: `the note names two different threads: ${distinct.map((t) => t.designation).join(" and ")}` };
  const first = found[0];
  if (!first) return { kind: "unreadable" };
  if (first.unlisted) return { kind: "unlisted", detail: first.unlisted };
  if (first.mismatch) return first.mismatch;
  const thread = first.thread!;
  if (external) return { kind: "external", thread, leftHand, detail: "the note names an external thread: this is an internal-hole identifier, so no internal-thread key is reported" };
  return { kind: "thread", thread, notes: first.note ? [first.note] : [], leftHand };
}

/** Read a thread note. Never throws. */
export function readThreadNote(note: string): ThreadNoteResult {
  const r = readOnce(note, true);
  // a comma between digits is a decimal mark when the result is a listed size or pitch; otherwise it was a separator
  if ((r.kind === "unlisted" || r.kind === "unreadable") && /\d,\d/.test(note)) {
    const r2 = readOnce(note, false);
    if (r2.kind !== "unreadable" && r2.kind !== "unlisted") return r2;
  }
  return r;
}

/** The plain internal thread a note names, or null (also null for every other kind of result). */
export function parseThreadNote(note: string): Thread | null {
  const r = readThreadNote(note);
  return r.kind === "thread" ? r.thread : null;
}
