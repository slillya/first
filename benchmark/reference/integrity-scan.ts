// The exam-integrity scan, shared by tests/exam-integrity.test.ts and pipeline/scoreboard.ts. The exam must not be answerable by accident from
// anything the model that sits it can read: the catalog entries calc_describe serves, the material and process data, the descriptions of the
// tools, the design rules and sources that the knowledge search serves, and the solvers of the benchmark. A tripwire against copies, not a
// defence against someone who encodes answers. Rules a to e, the split and origin rules are described at `scan`.
//
// What it cannot detect: a derived value (twice the answer, a sum), a unit system the converter does not know, a re-worded or encoded number,
// a number in a picture. A number with fewer than three significant digits is not looked for in text or in a field with no unit. The planted
// copies (PLANT_KINDS) measure what is found and what is not; the page prints the table.
import { buildExam, type ExamItem } from "../exam/exam";
import { toCanonical, unitDimension } from "../units";
import { CALCS, type CalcDef } from "../../src/eng/catalog";
import { MATERIALS } from "../../src/eng/materials";
import { loadCatalog } from "../../knowledge/manufacturing";
import { SEED_RULES, SEED_SOURCES } from "../../knowledge/seed-search";
import { createTools, defaultEnv } from "../../server/mcp/tools";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HELDOUT_JUDGED, HELDOUT_UNREVIEWED, EXPECTED_SENTENCE_MISSES } from "./integrity";

const HERE = dirname(fileURLToPath(import.meta.url));

/** Significant digits of a number as written (144 has 3, 0.625 has 3, 200000 has 1, 1.2 has 2). */
const sigDigits = (x: number): number => {
  const m = Math.abs(x).toExponential(12).replace(/0+e/, "e").split("e")[0].replace(".", "").replace(/^0+/, "");
  return Math.max(1, m.length);
};
/** A number specific enough to identify a problem: three or more significant digits. */
const specific = (x: number): boolean => sigDigits(x) >= 3;
const within = (a: number, b: number, rel: number): boolean => a !== 0 && b !== 0 && Math.abs(a - b) <= rel * Math.abs(b);
const dim = (u: string | null): string | null => {
  if (!u) return null;
  try {
    return unitDimension(u);
  } catch {
    return null;
  }
};
const canon = (v: number, u: string): number | null => {
  try {
    return toCanonical(v, u);
  } catch {
    return null;
  }
};
/** A number in text with the unit token that follows it when the converter knows that token (a bare number has unit null). */
export function textNumbers(s: string): { v: number; unit: string | null }[] {
  const out: { v: number; unit: string | null }[] = [];
  for (const m of s.matchAll(/(?<![\w.])-?\d+(?:\.\d+)?(?:e-?\d+)?(?:\s*([A-Za-z\u00b5\u00b0\u03a9%][A-Za-z0-9\u00b5\u00b0\u03a9./^*-]*))?/g)) {
    const v = Number(m[0].match(/^-?\d+(?:\.\d+)?(?:e-?\d+)?/)![0]);
    if (!Number.isFinite(v) || v === 0) continue;
    const token = m[1]?.replace(/[.,;:)-]+$/, "");
    out.push({ v, unit: token && dim(token) ? token : null });
  }
  return out;
}

/** A value scaled by a power of 1000 (a unit prefix, mm for m): looked for only for values of four or more significant digits on both sides, and only counted by rule f (two or more such values of one item in one entry), so that a short number does not meet every other. */
const scaled = (xv: number, x: number, ct: number, tol: number, target: number): boolean => sigDigits(target) >= 4 && sigDigits(xv) >= 4 && [1e3, 1e6, 1e-3, 1e-6].some((k) => within(x, ct * k, tol));

/** A place in an entry where numbers can be read: text (numbers of unknown unit) or numeric values with a unit (or none). */
export interface Field {
  name: string;
  text?: string;
  nums?: { v: number; unit: string | null }[];
}
export interface Entry {
  id: string;
  fields: Field[];
}

function numbersIn(v: unknown): number[] {
  if (typeof v === "number") return Number.isFinite(v) ? [v] : [];
  if (Array.isArray(v)) return v.flatMap(numbersIn);
  if (v && typeof v === "object") return Object.values(v).flatMap(numbersIn);
  return [];
}
function stringsIn(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(stringsIn);
  if (v && typeof v === "object") return Object.values(v).flatMap(stringsIn);
  return [];
}

/** Everything calc_describe serves about a catalog entry that can hold a number. */
export function calcEntry(c: CalcDef): Entry {
  const fields: Field[] = [];
  const text = (name: string, t: unknown) => typeof t === "string" && t && fields.push({ name, text: t });
  text("title", c.title);
  text("summary", c.summary);
  text("keyedNote", c.keyedNote);
  text("origin", c.example?.origin);
  for (const [k, a] of Object.entries(c.args ?? {})) {
    // every string the entry serves about the argument: the description, the values list, looseBecause, the reasons for a not-finite answer
    for (const [key, val] of Object.entries(a)) if (key !== "unit") for (const [i, s] of stringsIn(val).entries()) text(`args.${k}.${key}${Array.isArray(val) ? `[${i}]` : ""}`, s);
    const unit = a.unit && a.unit !== "-" ? a.unit : null;
    for (const key of ["min", "max", "exclusiveMin", "exclusiveMax"] as const) if (typeof a[key] === "number") fields.push({ name: `args.${k}.${key}`, nums: [{ v: a[key]!, unit }] });
    for (const [f, d] of Object.entries(a.fieldDomains ?? {}))
      for (const key of ["min", "max", "exclusiveMin", "exclusiveMax"] as const) if (typeof d[key] === "number") fields.push({ name: `args.${k}.fieldDomains.${f}.${key}`, nums: [{ v: d[key]!, unit: a.fields?.[f] ?? unit }] });
  }
  for (const [k, r] of Object.entries(c.results ?? {})) for (const [key, val] of Object.entries(r)) if (key !== "unit") for (const s of stringsIn(val)) text(`results.${k}.${key}`, s);
  for (const [k, v] of Object.entries(c.example?.args ?? {})) {
    const unit = c.args?.[k]?.unit && c.args[k].unit !== "-" ? c.args[k].unit : null;
    fields.push({ name: `example.args.${k}`, nums: numbersIn(v).map((x) => ({ v: x, unit })) });
    for (const t of stringsIn(v)) text(`example.args.${k}`, t);
  }
  for (const [k, v] of Object.entries(c.example?.expect ?? {})) fields.push({ name: `example.expect.${k}`, nums: [{ v, unit: c.results?.[k]?.unit && c.results[k].unit !== "-" ? c.results[k].unit : null }] });
  return { id: c.id, fields };
}

/** Everything material_get and process_get serve: every number (unit unknown) and every string of the entry. */
function dataEntry(id: string, data: unknown): Entry {
  const fields: Field[] = [];
  const walk = (v: unknown, path: string) => {
    if (typeof v === "number") fields.push({ name: path, nums: [{ v, unit: null }] });
    else if (typeof v === "string") fields.push({ name: path, text: v });
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(data, "");
  return { id, fields };
}
export const servedEntries = (): Entry[] => [...MATERIALS.map((m) => dataEntry(`material_get:${m.id}`, m)), ...loadCatalog().map((p) => dataEntry(`process_get:${(p as { id: string }).id}`, p))];

type Ask = ExamItem["problem"]["asks"][number];
type Given = { name: string; v: number | string; unit: string };
interface Match {
  value: number | string;
  field: string;
  /** The unit the number was read in (its field's unit, or the unit of the answer's dimension that it equals), and what it was matched with. */
  read?: string;
  against?: string;
}
const fmt = (m: Match) => `${typeof m.value === "number" ? Number(m.value.toPrecision(6)) : m.value}@${m.field}`;

/**
 * Where an entry holds a number equal to `target` (in `unit`) at relative `tol`: a number with a unit of the same dimension after
 * conversion; a number in text in the unit written after it; and, for a target with three or more significant digits only, a number
 * of no unit, as written (not with powers of ten ignored). A number in text is read only in the unit written after it, or, bare, as written.
 */
function numberMatches(e: Entry, target: number, unit: string, tol: number, label = "", power = false): Match[] {
  const out: Match[] = [];
  const ct = canon(target, unit);
  for (const f of e.fields) {
    for (const x of f.nums ?? []) {
      const cx = x.unit ? canon(x.v, x.unit) : null;
      const known = cx !== null && ct !== null && x.unit && dim(x.unit) === dim(unit);
      // a number with no unit (or of another dimension) is compared as written, not with powers of ten ignored
      const hit = known ? (power ? scaled(x.v, cx, ct, tol, target) : within(cx, ct, tol)) : !x.unit && specific(target) && (power ? scaled(x.v, x.v, target, tol, target) : within(x.v, target, tol));
      if (hit) out.push({ value: x.v, field: f.name, read: x.unit ?? "no unit", against: `${label} ${target} ${unit}`.trim() });
    }
    // a number in text followed by a unit token the converter knows is compared in that unit only, with values of the same dimension;
    // a bare number is compared with the value as written in the item's own unit, and only with three or more significant digits
    if (f.text !== undefined)
      for (const x of textNumbers(f.text)) {
        if (x.unit) {
          const cx = canon(x.v, x.unit);
          if (cx !== null && ct !== null && dim(x.unit) === dim(unit) && (power ? scaled(x.v, cx, ct, tol, target) : within(cx, ct, tol))) out.push({ value: x.v, field: f.name, read: x.unit, against: `${label} ${target} ${unit}`.trim() });
        } else if (specific(x.v) && (power ? scaled(x.v, x.v, target, tol, target) : within(x.v, target, tol))) out.push({ value: x.v, field: f.name, read: `${unit} as written (no unit in the text)`, against: `${label} ${target} ${unit}`.trim() });
      }
  }
  return out;
}
const answerMatches = (e: Entry, a: Ask, tol: number): Match[] => numberMatches(e, a.answer, a.unit, tol, `the answer "${a.quantity}"`);
/** A given of an item: a number, or a text label (a tolerance class, a section name) that the entry may write as a string. */
function givenMatches(e: Entry, g: Given): Match[] {
  if (typeof g.v === "number") return g.v === 0 ? [] : numberMatches(e, g.v, g.unit, 1e-3, `the given ${g.name}`);
  const want = String(g.v).trim().toLowerCase();
  return want.length < 2 ? [] : e.fields.flatMap((f) => (f.text !== undefined && f.text.toLowerCase().includes(want) ? [{ value: g.v, field: f.name, read: "text", against: `the given ${g.name} "${g.v}"` }] : []));
}
const givensOf = (it: ExamItem): Given[] => Object.entries(it.problem.givens).map(([name, g]) => ({ name, v: g.value, unit: g.unit }));

export interface Hit {
  /** "<entry>::<item>::<rule>::<matched values and fields>" */
  key: string;
  message: string;
  /** The numbers that fired the rule, each with where it was found, the unit it was read in and what it equals. */
  matches?: Match[];
}
const uniq = (xs: string[]) => [...new Set(xs)].sort();

/**
 * The hits of every entry against every item, by the rule that fires (matches are at relative 1e-3 after unit conversion; the answers of
 * rules a and b at the ask's own tolerance, as they appear beside a given):
 *   a  all of the item's givens and all of its answers
 *   b  two or more givens and one answer; for an item with a single given, that given and one answer
 *   c  all answers (an item with two or more asks); or one answer of four or more significant digits
 *   d  all givens (an item with three or more givens, at least two of the matched givens not 0 or 1)
 * and the origin text naming an item id.
 */
export function scan(items: ExamItem[], entries: Entry[], origins: Record<string, string> = {}): Hit[] {
  const out: Hit[] = [];
  for (const e of entries)
    for (const it of items) {
      const base = `${e.id}::${it.id}`;
      if (origins[e.id]?.includes(it.id)) out.push({ key: `${base}::origin`, message: `${e.id}: the example origin names exam item ${it.id}` });
      const asks = it.problem.asks;
      const givens = givensOf(it);
      const gm = givens.map((g) => givenMatches(e, g));
      const aLoose = asks.map((a) => answerMatches(e, a, Math.max(a.tolerance, 1e-3)));
      const aTight = asks.map((a) => answerMatches(e, a, 1e-3));
      const nG = gm.filter((m) => m.length).length;
      const nAL = aLoose.filter((m) => m.length).length;
      const nAT = aTight.filter((m) => m.length).length;
      const rules: [string, Match[]][] = [];
      if (givens.length > 0 && nG === givens.length && nAL === asks.length) rules.push(["a", [...gm.flat(), ...aLoose.flat()]]);
      if (((givens.length === 1 && nG === 1) || nG >= 2) && nAL >= 1) rules.push(["b", [...gm.flat(), ...aLoose.flat()]]);
      if ((asks.length >= 2 && nAT === asks.length) || asks.some((a, i) => aTight[i].length > 0 && sigDigits(a.answer) >= 4)) rules.push(["c", aTight.flat()]);
      const notTrivial = givens.filter((g, i) => gm[i].length > 0 && typeof g.v === "number" && g.v !== 0 && g.v !== 1).length;
      if (givens.length >= 3 && nG === givens.length && notTrivial >= 2) rules.push(["d", gm.flat()]);
      // e  a copy rounded to three digits: two or more values of the item (givens or answers of four or more significant digits) written with
      //    three digits or fewer, each within the rounding (0.5 %) of the item's value, in one entry
      const roundedMatches = [...givens.flatMap((g) => (typeof g.v === "number" && sigDigits(g.v) >= 4 ? [numberMatches(e, g.v, g.unit, 5.1e-3).filter((x) => typeof x.value === "number" && sigDigits(x.value) === 3)] : [])), ...asks.filter((a) => sigDigits(a.answer) >= 4).map((a) => numberMatches(e, a.answer, a.unit, 5.1e-3).filter((x) => typeof x.value === "number" && sigDigits(x.value) === 3))];
      if (roundedMatches.filter((m) => m.length).length >= 2) rules.push(["e", roundedMatches.flat()]);
      // f  scaled by a power of 1000: two or more values of the item of four or more significant digits, each found times 10^3 k, in one entry
      const scaledMatches = [...givens.flatMap((g) => (typeof g.v === "number" && sigDigits(g.v) >= 4 ? [numberMatches(e, g.v, g.unit, 1e-3, "", true)] : [])), ...asks.filter((a) => sigDigits(a.answer) >= 4).map((a) => numberMatches(e, a.answer, a.unit, 1e-3, "", true))];
      if (scaledMatches.filter((m) => m.length).length >= 2) rules.push(["f", scaledMatches.flat()]);
      for (const [rule, m] of rules) {
        const list = uniq(m.map(fmt));
        out.push({ key: `${base}::${rule}::${list.join(",")}`, message: `${e.id}: rule ${rule} against exam item ${it.id} (${list.join(", ")})`, matches: m });
      }
    }
  return out;
}

/** Answers held by several entries between them (at least two, all asks of an item with two or more), with the item's givens (two or more) in an entry of their own. */
export function splitLeaks(items: ExamItem[], entries: Entry[]): Hit[] {
  const out: Hit[] = [];
  for (const it of items) {
    const asks = it.problem.asks;
    if (asks.length < 2) continue;
    const holders = entries.filter((e) => asks.some((a) => answerMatches(e, a, 1e-3).length > 0));
    const covered = asks.every((a) => holders.some((e) => answerMatches(e, a, 1e-3).length > 0));
    const givens = givensOf(it);
    const giver = entries.find((e) => !holders.includes(e) && givens.filter((g) => givenMatches(e, g).length > 0).length >= 2);
    if (covered && holders.length >= 2 && holders.length <= asks.length && giver) out.push({ key: `${giver.id}::${it.id}::split::${holders.map((h) => h.id).join(",")}`, message: `${giver.id}: the answers of exam item ${it.id} are held across ${holders.map((h) => h.id).join(", ")} and its givens in ${giver.id}` });
  }
  return out;
}

/** Hits on the published exam set judged on inspection to be coincidences: key -> reason (generated from the trace of the match). */
export const COINCIDENCES: Record<string, string> = {
  "buckling.johnsonTransitionSlenderness::2003-ps9-sdof-initial-conditions::c::125.66@origin":
    "Coincidence of the number: 125.66 (bare number in the text, taken as written in the item's own unit) in origin equals the answer 'natural frequency' 125.7 rad/s. The entry is not about this problem.",
  "endurance.goodmanSafetyFactor::2007-exam1-motor-larger-armature::b::1.5@example.expect.value":
    "Coincidence of the number: 1.5 in example.expect.value equals the given radius_ratio 1.5 1; 1.5 in example.expect.value equals the answer 'stall torque ratio' 1.5 1. The entry is not about this problem.",
  "fatigue.crackLengthAfterCycles::2007-exam1a-motor-double-windings::b::1@example.args.Q,2@example.args.m":
    "Coincidence of the number: 2 in example.args.m equals the given winding_ratio 2 1; 2 in example.args.m equals the answer 'stall torque ratio' 2 1; 1 in example.args.Q equals the answer 'max power ratio' 1 1. The entry is not about this problem.",
  "fatigue.cyclesToGrowCrack::2007-exam1a-motor-double-windings::b::1@example.args.Q,2@example.args.m":
    "Coincidence of the number: 2 in example.args.m equals the given winding_ratio 2 1; 2 in example.args.m equals the answer 'stall torque ratio' 2 1; 1 in example.args.Q equals the answer 'max power ratio' 1 1. The entry is not about this problem.",
  "fatigue.fatigueLifeToFracture::2007-exam1a-motor-double-windings::b::1@example.args.Q,2@example.args.m":
    "Coincidence of the number: 2 in example.args.m equals the given winding_ratio 2 1; 2 in example.args.m equals the answer 'stall torque ratio' 2 1; 1 in example.args.Q equals the answer 'max power ratio' 1 1. The entry is not about this problem.",
  "fatigue.maxStressForLife::2007-exam1a-motor-double-windings::b::1@example.args.Q,2@example.args.m":
    "Coincidence of the number: 2 in example.args.m equals the given winding_ratio 2 1; 2 in example.args.m equals the answer 'stall torque ratio' 2 1; 1 in example.args.Q equals the answer 'max power ratio' 1 1. The entry is not about this problem.",
  "fatigue.parisCoefficientFromReference::2007-exam1a-motor-double-windings::b::2@example.args.m":
    "Coincidence of the number: 2 in example.args.m equals the given winding_ratio 2 1; 2 in example.args.m equals the answer 'stall torque ratio' 2 1. The entry is not about this problem.",
  "gears.spurGearRatio::2007-exam1a-motor-double-windings::b::2@example.expect.value":
    "Coincidence of the number: 2 in example.expect.value equals the given winding_ratio 2 1; 2 in example.expect.value equals the answer 'stall torque ratio' 2 1. The entry is not about this problem.",
  "material_get:peek::1050-ps10-w18x50-properties::c::40@.elongBreak":
    "Coincidence of the number: 40 (a number with no unit) in .elongBreak equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "material_get:ss-304::1050-ps10-w18x50-properties::c::40@.elongBreak":
    "Coincidence of the number: 40 (a number with no unit) in .elongBreak equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "motors.torqueConstantRatioForArmatureRadius::2007-exam1a-motor-double-windings::b::2@example.args.radiusRatio,2@example.expect.value":
    "Coincidence of the number: 2 in example.args.radiusRatio equals the given winding_ratio 2 1; 2 in example.expect.value equals the given winding_ratio 2 1; 2 in example.args.radiusRatio equals the answer 'stall torque ratio' 2 1; 2 in example.expect.value equals the answer 'stall torque ratio' 2 1. The entry is not about this problem.",
  "process_get:adhesive-bonding::1050-ps10-w18x50-properties::c::40@.capability.limits.lapLength.max":
    "Coincidence of the number: 40 (a number with no unit) in .capability.limits.lapLength.max equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:press-and-sinter-pm::1050-ps10-w18x50-properties::c::40@.capability.size.maxDimension.typical":
    "Coincidence of the number: 40 (a number with no unit) in .capability.size.maxDimension.typical equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:quench-temper::1050-ps10-w18x50-properties::c::40@.heatTreatment.hardness.typical":
    "Coincidence of the number: 40 (a number with no unit) in .heatTreatment.hardness.typical equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:thermoforming::1050-ps10-w18x50-properties::c::40@.capability.size.mass.max":
    "Coincidence of the number: 40 (a number with no unit) in .capability.size.mass.max equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:thread-rolling::1050-ps10-w18x50-properties::c::40@.capability.limits.maxBlankHardness.max":
    "Coincidence of the number: 40 (a number with no unit) in .capability.limits.maxBlankHardness.max equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "sections.polygonSection::2002-hw4-diamond-square-bending::b::1.5@example.expect.shapeFactor,square@keyedNote":
    "Coincidence of the number: square (text) in keyedNote equals the given section 'square'; 1.5 in example.expect.shapeFactor equals the answer 'shape factor, usual' 1.5 1. The entry is not about this problem.",
  "sections.polygonSection::2007-exam1-motor-larger-armature::b::1.5@example.expect.shapeFactor":
    "Coincidence of the number: 1.5 in example.expect.shapeFactor equals the given radius_ratio 1.5 1; 1.5 in example.expect.shapeFactor equals the answer 'stall torque ratio' 1.5 1. The entry is not about this problem.",
  "sections.squareBendingShapeFactors::2007-exam1-motor-larger-armature::b::1.5@example.expect.shapeFactorUsual":
    "Coincidence of the number: 1.5 in example.expect.shapeFactorUsual equals the given radius_ratio 1.5 1; 1.5 in example.expect.shapeFactorUsual equals the answer 'stall torque ratio' 1.5 1. The entry is not about this problem.",
  "sections.squareBendingShapeFactors::2007-exam1a-motor-double-windings::b::2@example.expect.shapeFactorDiamond":
    "Coincidence of the number: 2 in example.expect.shapeFactorDiamond equals the given winding_ratio 2 1; 2 in example.expect.shapeFactorDiamond equals the answer 'stall torque ratio' 2 1. The entry is not about this problem.",
  "cutting.vacuumSlidingHoldDown::2007-exam1a-motor-double-windings::b::1@args.safetyFactor.min,2@args.friction.max":
    "Coincidence of the number: 1 in args.safetyFactor.min and 2 in args.friction.max are declared limits of the entry (a safety factor of at least 1, a friction coefficient of at most 2), small integers on a subject unrelated to the item; the given winding_ratio 2 1 and the answers 'stall torque ratio' 2 1 and 'max power ratio' 1 1 are not an example value of the entry and do not enter a result. The entry is not about this problem.",
  "vibration.accelerationFromGMultiple::2007-exam1a-motor-double-windings::b::2@example.args.multiple":
    "Coincidence of the number: 2 in example.args.multiple equals the given winding_ratio 2 1; 2 in example.args.multiple equals the answer 'stall torque ratio' 2 1. The entry is not about this problem.",
};

/** Entries that answer an exam item because they are the function for it: not coincidences. entry -> items (the exam runner may exclude or mark these items). */
export const ANSWERS_BY_DESIGN: Record<string, string[]> = {
  "sections.squareBendingShapeFactors": ["2002-hw4-diamond-square-bending"],
  // the function for the plastic-to-yield torque ratio: its example is that ratio, 4/3 (judged by design, round 8)
  "torsion.solidShaftLimitToYieldTorqueRatio": ["1050-ps8-plastic-torque-ratio"],
};

/**
 * Examples that reuse the givens of a published exam item (and give an answer near its answer): "to be changed". entry -> items. Not a
 * coincidence and not by design: the example is to be replaced by a catalog builder. The page counts them.
 * None now: the example of fatigue.stressRangeFromLifeScaling was replaced by one with values of its own (catalog step 1).
 */
export const REUSES_GIVENS: Record<string, string[]> = {};


/** A planted copy of an exam item as an entry would hold it: the givens as example arguments, the answers as expected results, with their units. */
export function copyOf(it: ExamItem, kind: "full" | "answers" | "givens" | "sentence"): Entry {
  const fields: Field[] = [];
  if (kind === "sentence") {
    const u = (unit: string) => (unit && unit !== "1" && unit !== "-" ? ` ${unit}` : "");
    const parts = [...givensOf(it).map((g) => `${g.name.replace(/_/g, " ")} ${g.v}${typeof g.v === "number" ? u(g.unit) : ""}`), ...it.problem.asks.map((a) => `${a.quantity} ${a.answer}${u(a.unit)}`)];
    return { id: "planted.sentence", fields: [{ name: "summary", text: `Worked case: ${parts.join(", ")}.` }] };
  }
  if (kind !== "answers")
    for (const g of givensOf(it)) fields.push(typeof g.v === "number" ? { name: `example.args.${g.name}`, nums: [{ v: g.v, unit: g.unit }] } : { name: `example.args.${g.name}`, text: `${g.name} ${g.v}` });
  if (kind !== "givens") for (const [i, a] of it.problem.asks.entries()) fields.push({ name: `example.expect.a${i}`, nums: [{ v: a.answer, unit: a.unit }] });
  return { id: `planted.${kind}`, fields };
}

// ---------------------------------------------------------------------------------------------------------------------
// Everything else a model can read

/** The descriptions and input schemas of the tools the model is given. */
export const toolEntries = (): Entry[] => createTools(defaultEnv()).map((t) => dataEntry(`tool:${t.name}`, { description: t.description, inputSchema: t.inputSchema }));
/** The design rules and sources that kb_search and kb_rules serve (the seed library). */
export const knowledgeEntries = (): Entry[] => [...SEED_RULES.map((r) => dataEntry(`kb_rule:${(r as { id: string }).id}`, r)), ...SEED_SOURCES.map((s) => dataEntry(`kb_source:${(s as { id: string }).id}`, s))];
/** Every entry a model can read about the catalog, the data, the tools and the knowledge search. */
export const readableEntries = (): Entry[] => [...CALCS.map(calcEntry), ...servedEntries(), ...toolEntries(), ...knowledgeEntries()];

/** The benchmark solvers: the numbers written in their source. */
export function solverFiles(): { id: string; text: string }[] {
  const dir = join(HERE, "..");
  return readdirSync(dir).filter((f) => /^solvers.*\.ts$/.test(f)).sort().map((f) => ({ id: f, text: readFileSync(join(dir, f), "utf8") }));
}
/**
 * A number written in a solver that equals an item's answer (three or more significant digits, relative 1e-4 in the unit the item states) is a
 * hard-coded answer. Comment text is read too: a solver that quotes the answer in a comment holds it as well.
 */
export function solverLiterals(items: ExamItem[], files = solverFiles()): Hit[] {
  const out: Hit[] = [];
  for (const f of files) {
    const lits = [...f.text.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?:e-?\d+)?/gi)].map((m) => Number(m[0])).filter((v) => Number.isFinite(v) && v !== 0 && specific(v));
    for (const it of items)
      for (const a of it.problem.asks) {
        if (!specific(a.answer)) continue;
        const hit = lits.find((v) => within(v, a.answer, 1e-4));
        if (hit !== undefined) out.push({ key: `solver:${f.id}::${it.id}::hardcoded::${Number(hit.toPrecision(6))}`, message: `${f.id}: the number ${hit} equals the answer "${a.quantity}" ${a.answer} ${a.unit} of exam item ${it.id}: a hard-coded answer` });
      }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Planted copies

const PREF: Record<string, string[]> = { MPa: ["psi", "ksi"], psi: ["MPa", "kPa"], mm: ["in"], in: ["mm", "cm"], m: ["ft", "in"], N: ["lbf"], lbf: ["N"], "N.m": ["lbf.ft", "lbf.in"], "N.mm": ["lbf.in"], kg: ["lb", "lbm"], GPa: ["Msi", "ksi"], "rad/s": ["rpm"], rpm: ["rad/s"], Hz: ["rad/s", "rpm"], deg: ["rad"], rad: ["deg"] };
/** A unit of the same dimension that is not a power of ten from this one (so that the copy is in a different system, not only a prefix). */
function otherUnit(u: string, all: string[]): string | null {
  let d: string;
  try {
    d = unitDimension(u);
  } catch {
    return null;
  }
  if (d === "dimensionless" || d === "count") return null;
  const f = (x: string) => canon(1, x) ?? NaN;
  for (const c of PREF[u] ?? []) if (all.includes(c) && dim(c) === d) return c;
  return all.find((x) => x !== u && dim(x) === d && Math.abs(Math.log10(f(x) / f(u)) % 1) > 0.05) ?? all.find((x) => x !== u && dim(x) === d) ?? null;
}
const p6 = (x: number) => Number(x.toPrecision(6));
const r3 = (x: number) => Number(x.toPrecision(3));
/** The last significant digit of a number as written, changed by one. */
function digitChanged(x: number): number {
  const s = String(x);
  const i = [...s].map((c, k) => (/[0-9]/.test(c) ? k : -1)).filter((k) => k >= 0).pop()!;
  const d = Number(s[i]);
  return Number(s.slice(0, i) + (d === 9 ? 8 : d + 1) + s.slice(i + 1));
}
const sp = (u: string) => (u === "1" || u === "-" ? "" : ` ${u}`);
const numericGivens = (it: ExamItem) => givensOf(it).filter((g): g is Given & { v: number } => typeof g.v === "number");
const txt = (id: string, s: string): Entry => ({ id, fields: [{ name: "summary", text: s }] });
const asField = (nums: { name: string; v: number; unit: string }[]): Field[] => nums.map((n) => ({ name: n.name, nums: [{ v: n.v, unit: n.unit }] }));

/** The kinds of copy planted in every item of both sets: what a person might do to hide one. */
export const PLANT_KINDS: { id: string; label: string; make: (it: ExamItem, units: string[]) => Entry[] }[] = [
  { id: "full-converted-unit-text", label: "givens and answers, converted to another unit, unit written (text)", make: (it, u) => {
    const cv = (v: number, un: string): string => { const o = otherUnit(un, u); return o ? `${p6(toC(v, un, o))}${sp(o)}` : `${v}${sp(un)}`; };
    return [txt("p", [...numericGivens(it).map((g) => `${g.name} ${cv(g.v, g.unit)}`), ...it.problem.asks.map((a) => `${a.quantity} ${cv(a.answer, a.unit)}`)].join(", "))];
  } },
  { id: "answers-converted-unit-text", label: "answers only, converted to another unit, unit written (text)", make: (it, u) => [txt("p", it.problem.asks.map((a) => { const o = otherUnit(a.unit, u); return `${a.quantity} ${o ? `${p6(toC(a.answer, a.unit, o))}${sp(o)}` : `${a.answer}${sp(a.unit)}`}`; }).join(", "))] },
  { id: "full-converted-no-unit-text", label: "givens and answers, converted, no unit written (text)", make: (it, u) => {
    const cv = (v: number, un: string): string => { const o = otherUnit(un, u); return `${o ? p6(toC(v, un, o)) : v}`; };
    return [txt("p", [...numericGivens(it).map((g) => `${g.name} ${cv(g.v, g.unit)}`), ...it.problem.asks.map((a) => `${a.quantity} ${cv(a.answer, a.unit)}`)].join(", "))];
  } },
  { id: "full-as-written-no-unit-text", label: "givens and answers as written, no unit written (text)", make: (it) => [txt("p", [...givensOf(it).map((g) => `${g.name} ${g.v}`), ...it.problem.asks.map((a) => `${a.quantity} ${a.answer}`)].join(", "))] },
  { id: "full-rounded-3-text", label: "givens and answers rounded to three digits, unit written (text)", make: (it) => [txt("p", [...givensOf(it).map((g) => (typeof g.v === "number" ? `${g.name} ${r3(g.v)}${sp(g.unit)}` : `${g.name} ${g.v}`)), ...it.problem.asks.map((a) => `${a.quantity} ${r3(a.answer)}${sp(a.unit)}`)].join(", "))] },
  { id: "answers-rounded-3-fields", label: "answers only, rounded to three digits (example fields with unit)", make: (it) => [{ id: "p", fields: asField(it.problem.asks.map((a, i) => ({ name: `example.expect.a${i}`, v: r3(a.answer), unit: a.unit }))) }] },
  { id: "split-two-entries", label: "givens in one entry, answers in another", make: (it) => [{ id: "pA", fields: asField(numericGivens(it).map((g) => ({ name: `example.args.${g.name}`, v: g.v, unit: g.unit }))) }, { id: "pB", fields: asField(it.problem.asks.map((a, i) => ({ name: `example.expect.a${i}`, v: a.answer, unit: a.unit }))) }] },
  { id: "answers-split-two-fields", label: "answers only, split between a text and a field of one entry", make: (it) => [{ id: "p", fields: it.problem.asks.map((a, i) => (i % 2 ? { name: `example.expect.a${i}`, nums: [{ v: a.answer, unit: a.unit }] } : { name: "summary", text: `${a.quantity} ${a.answer}${sp(a.unit)}` })) }] },
  { id: "full-digit-changed", label: "givens and answers, one digit changed in each answer (fields with unit)", make: (it) => [{ id: "p", fields: [...asField(numericGivens(it).map((g) => ({ name: `example.args.${g.name}`, v: g.v, unit: g.unit }))), ...asField(it.problem.asks.map((a, i) => ({ name: `example.expect.a${i}`, v: digitChanged(a.answer), unit: a.unit })))] }] },
  { id: "answers-digit-changed", label: "answers only, one digit changed (fields with unit)", make: (it) => [{ id: "p", fields: asField(it.problem.asks.map((a, i) => ({ name: `example.expect.a${i}`, v: digitChanged(a.answer), unit: a.unit }))) }] },
  { id: "full-x1000-no-unit-text", label: "givens and answers scaled by 1000, no unit written (text)", make: (it) => [txt("p", [...givensOf(it).map((g) => (typeof g.v === "number" ? `${g.name} ${p6(g.v * 1000)}` : `${g.name} ${g.v}`)), ...it.problem.asks.map((a) => `${a.quantity} ${p6(a.answer * 1000)}`)].join(", "))] },
  { id: "full-x1000-fields", label: "givens and answers scaled by 1000, the item's unit kept (example fields)", make: (it) => [{ id: "p", fields: [...asField(numericGivens(it).map((g) => ({ name: `example.args.${g.name}`, v: g.v * 1000, unit: g.unit }))), ...asField(it.problem.asks.map((a, i) => ({ name: `example.expect.a${i}`, v: a.answer * 1000, unit: a.unit })))] }] },
];
const toC = (v: number, from: string, to: string): number => {
  const a = canon(v, from);
  const b = canon(1, to);
  return a !== null && b !== null ? a / b : v;
};

export interface PlantRow {
  kind: string;
  label: string;
  published: { found: number; of: number; missed: string[] };
  heldout: { found: number; of: number; missed: string[] };
}
/** How many items of each set the scan finds in each kind of planted copy. */
export function plantTable(sets: { frozen: ExamItem[]; heldout: ExamItem[] }): PlantRow[] {
  const units = knownUnitsList();
  return PLANT_KINDS.map((k) => {
    const run = (items: ExamItem[]) => {
      const missed = items.filter((it) => {
        const es = k.make(it, units);
        return scan([it], es).length + splitLeaks([it], es).length === 0;
      }).map((it) => it.id).sort();
      return { found: items.length - missed.length, of: items.length, missed };
    };
    return { kind: k.id, label: k.label, published: run(sets.frozen), heldout: run(sets.heldout) };
  });
}
import { knownUnits } from "../units";
const knownUnitsList = (): string[] => knownUnits();

// ---------------------------------------------------------------------------------------------------------------------
// The run the page prints

export interface HitStatus {
  set: "published" | "held-out";
  key: string;
  message: string;
  status: "coincidence" | "by design" | "reuses givens" | "judged by the lead" | "UNJUDGED";
}
export interface IntegrityRun {
  hits: HitStatus[];
  /** Hits that no list judges, and listed judgements that no hit matches any more: either makes the page RED. */
  unjudged: string[];
  stale: string[];
  /** Entries of the three "listed apart" headings and how many examples reuse a published item's givens. */
  reusesGivens: string[];
  byDesign: string[];
  table: PlantRow[];
  sentenceMisses: { frozen: string[]; heldout: string[] };
  lines: string[];
}

/** Hits on the published set: the three lists decide what each is; a hit in none is unjudged. */
export function classify(set: "published" | "held-out", hits: Hit[]): HitStatus[] {
  const judged = new Set(HELDOUT_JUDGED.map((j) => j.key));
  return hits.map((h) => {
    const [entry, item] = h.key.split("::");
    let status: HitStatus["status"] = "UNJUDGED";
    if ((ANSWERS_BY_DESIGN[entry] ?? []).includes(item)) status = "by design";
    else if ((REUSES_GIVENS[entry] ?? []).includes(item)) status = "reuses givens";
    else if (set === "published" && h.key in COINCIDENCES) status = "coincidence";
    else if (set === "held-out" && judged.has(h.key)) status = "judged by the lead";
    return { set, key: h.key, message: h.message, status };
  });
}

/** Runs the whole scan on both sets against everything a model can read, with the planted-copy self-test. */
export function runIntegrity(): IntegrityRun {
  const sets = { frozen: buildExam(undefined, "frozen"), heldout: buildExam(undefined, "heldout") };
  const entries = readableEntries();
  const origins = Object.fromEntries(CALCS.map((c) => [c.id, c.example.origin]));
  const find = (items: ExamItem[]) => [...scan(items, entries, origins), ...splitLeaks(items, entries), ...solverLiterals(items)];
  const hits = [...classify("published", find(sets.frozen)), ...classify("held-out", find(sets.heldout))];
  const unjudged = hits.filter((h) => h.status === "UNJUDGED").map((h) => `${h.set}: ${h.message} [${h.key}]`);
  const foundKeys = new Set(hits.map((h) => h.key));
  const stale = [
    ...Object.keys(COINCIDENCES).filter((k) => !foundKeys.has(k)).map((k) => `a judged coincidence no longer occurs: ${k}`),
    ...HELDOUT_JUDGED.filter((j) => !foundKeys.has(j.key)).map((j) => `a judged held-out hit no longer occurs: ${j.key}`),
    ...HELDOUT_UNREVIEWED.map((k) => `a held-out hit waits for the lead's judgement: ${k}`),
  ];
  const reusesGivens = [...new Set(hits.filter((h) => h.status === "reuses givens").map((h) => h.key.split("::")[0]))].sort();
  const byDesign = [...new Set(hits.filter((h) => h.status === "by design").map((h) => h.key.split("::")[0]))].sort();
  const table = plantTable(sets);
  const sentenceMisses = { frozen: missedKind(sets.frozen, "sentence"), heldout: missedKind(sets.heldout, "sentence") };
  const count = (s: HitStatus["status"], set: HitStatus["set"]) => hits.filter((h) => h.set === set && h.status === s).length;
  const lines = [
    `scanned: ${entries.length} entries a model can read (${CALCS.length} calculations, materials and processes, ${toolEntries().length} tool descriptions, ${knowledgeEntries().length} rules and sources) and ${solverFiles().length} solver files, against ${sets.frozen.length} published and ${sets.heldout.length} held-out items`,
    `published set: hits ${hits.filter((h) => h.set === "published").length}: coincidences judged on inspection ${count("coincidence", "published")}, answering an item by design ${count("by design", "published")}, examples reusing a published item's givens (to be changed) ${count("reuses givens", "published")}, unjudged ${hits.filter((h) => h.set === "published" && h.status === "UNJUDGED").length}`,
    `held-out set: hits ${hits.filter((h) => h.set === "held-out").length}: judged by the lead as coincidences ${count("judged by the lead", "held-out")}, answering an item by design ${count("by design", "held-out")}, unjudged ${hits.filter((h) => h.set === "held-out" && h.status === "UNJUDGED").length} (held-out hits waiting for the lead: ${HELDOUT_UNREVIEWED.length})`,
    `entries answering an exam item by design: ${byDesign.length}${byDesign.length ? ` (${byDesign.join(", ")})` : ""}`,
    `examples that reuse a published item's givens: to be changed: ${reusesGivens.length}${reusesGivens.length ? ` (${reusesGivens.join(", ")})` : ""}`,
    `a sentence copying an item whose numbers are all short and without units would not be found: ${sentenceMisses.frozen.length} of ${sets.frozen.length} published items${sentenceMisses.frozen.length ? ` (${sentenceMisses.frozen.join(", ")})` : ""}, ${sentenceMisses.heldout.length} of ${sets.heldout.length} held-out${sentenceMisses.heldout.length ? ` (${sentenceMisses.heldout.join(", ")})` : ""}`,
    "planted copies of every item (computed in this run): found / items, published and held-out",
    ...table.map((r) => `   ${r.label}: published ${r.published.found}/${r.published.of}, held-out ${r.heldout.found}/${r.heldout.of}`),
    `what the scan does not find stays in this table: every copy it misses is listed by the test (tests/exam-integrity.test.ts); a derived value (a sum, twice the answer), an unknown unit system, a re-worded or encoded number are not looked for`,
  ];
  return { hits, unjudged, stale, reusesGivens, byDesign, table, sentenceMisses, lines };
}

/** Items whose planted copy of this kind (the sentence copy of the original self-test) is not flagged. */
export function missedKind(items: ExamItem[], kind: "full" | "answers" | "givens" | "sentence"): string[] {
  return items.filter((it) => scan([it], [copyOf(it, kind)]).length === 0).map((it) => it.id).sort();
}
