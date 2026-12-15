// A tripwire against copies, not a defence against someone who encodes answers. The exam must not be answerable by accident from
// the catalog: calc_describe returns each entry's arguments, limits, example, text and origin, and material_get and process_get return
// their data, to the model that sits the exam. This test fails when something the catalog serves looks like an exam item.
//
// What it can detect: the givens and answers of an exam item, or enough of them, written in anything a model can read. Numbers are
// taken from the title, summary, keyedNote, origin, argument and result descriptions, `values` lists, the example arguments and
// expected results, the domain limits (min, max, exclusiveMin, exclusiveMax, field domains) and, for material_get and process_get,
// every number and string of the entry. After unit conversion to canonical units (relative 1e-3; an answer at its own tolerance if
// that is looser, in rules a and b) an entry is flagged against an item when
//   a  all of the item's givens and all of its answers match;
//   b  at least two givens and at least one answer match (an item with a single given: that given and one answer);
//   c  all the answers match and the item has two or more asks, or one answer of four or more significant digits matches;
//   d  all the givens match, the item has three or more givens and at least two of the matched givens are not 0 or 1;
//   split  the answers are spread over several entries (no more than the number of asks) and a further entry holds two givens;
//   origin  an example origin names the id of an exam item.
// Both exam sets are scanned: the published set and the held-out set (the held-out files are read, never edited).
//
// A number in text is read in the unit written after it when the converter knows that token ("3.28 mm", "58.5 N", "30 deg"), and then
// only against item values of the same dimension; a bare number in text is compared only with the item's value as written in the item's
// own unit, and only with three or more significant digits; it is never read in another unit. Fields that declare a unit (example
// arguments and expected results, limits) are compared after conversion. The self-test also plants each item as a summary sentence with
// units in the item's own units.
//
// What it cannot detect: a derived value (twice the answer, a sum, a different unit system the converter does not know), an encoded or
// re-worded number, a number in a picture. A number with fewer than three significant digits is not looked for in text or in a field
// with no unit (it would meet every small number), only in fields with a known unit of the same dimension. A string given (a section
// name, a tolerance class) is found only as a case-insensitive substring of a text field. The self-test at the end plants three copies
// of every item (all givens and answers; answers only; givens only) and reports how many it catches: full copies must all be caught;
// the others are listed with their misses, and a new miss fails.
//
// Hits on the real catalog are of three kinds. COINCIDENCES (published set): judged on inspection, each with a reason generated from
// the trace that states the matched number, the field it was found in, the unit it was read in and what it equals. ANSWERS_BY_DESIGN:
// an entry that answers an exam item because it is the function for it (not a coincidence); the exam runner may exclude or mark the
// item. HELDOUT_JUDGED: held-out hits the lead judged not to be copies, each with the reason and date (benchmark/reference/integrity.ts);
// HELDOUT_UNREVIEWED (empty) is where a new held-out hit waits for the lead's judgement. A hit in neither list fails, and so does a
// judged entry that no longer occurs. The agent that maintains this scan edits no calculation, solver or catalog entry.
import { describe, expect, it } from "vitest";
import { buildExam, type ExamItem } from "../benchmark/exam/exam";
import { toCanonical, unitDimension } from "../benchmark/units";
import { CALCS, type CalcDef } from "../src/eng/catalog";
import { MATERIALS } from "../src/eng/materials";
import { loadCatalog } from "../knowledge/manufacturing";
import { EXPECTED_SENTENCE_MISSES, HELDOUT_JUDGED, HELDOUT_UNREVIEWED, integrityLines } from "../benchmark/reference/integrity";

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
    text(`args.${k}.description`, a.description);
    for (const [i, v] of (a.values ?? []).entries()) text(`args.${k}.values[${i}]`, v);
    const unit = a.unit && a.unit !== "-" ? a.unit : null;
    for (const key of ["min", "max", "exclusiveMin", "exclusiveMax"] as const) if (typeof a[key] === "number") fields.push({ name: `args.${k}.${key}`, nums: [{ v: a[key]!, unit }] });
    for (const [f, d] of Object.entries(a.fieldDomains ?? {}))
      for (const key of ["min", "max", "exclusiveMin", "exclusiveMax"] as const) if (typeof d[key] === "number") fields.push({ name: `args.${k}.fieldDomains.${f}.${key}`, nums: [{ v: d[key]!, unit: a.fields?.[f] ?? unit }] });
  }
  for (const [k, r] of Object.entries(c.results ?? {})) text(`results.${k}.description`, r.description);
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
function numberMatches(e: Entry, target: number, unit: string, tol: number, label = ""): Match[] {
  const out: Match[] = [];
  const ct = canon(target, unit);
  for (const f of e.fields) {
    for (const x of f.nums ?? []) {
      const cx = x.unit ? canon(x.v, x.unit) : null;
      const known = cx !== null && ct !== null && x.unit && dim(x.unit) === dim(unit);
      // a number with no unit (or of another dimension) is compared as written, not with powers of ten ignored
      const hit = known ? within(cx, ct, tol) : !x.unit && specific(target) && within(x.v, target, tol);
      if (hit) out.push({ value: x.v, field: f.name, read: x.unit ?? "no unit", against: `${label} ${target} ${unit}`.trim() });
    }
    // a number in text followed by a unit token the converter knows is compared in that unit only, with values of the same dimension;
    // a bare number is compared with the value as written in the item's own unit, and only with three or more significant digits
    if (f.text !== undefined)
      for (const x of textNumbers(f.text)) {
        if (x.unit) {
          const cx = canon(x.v, x.unit);
          if (cx !== null && ct !== null && dim(x.unit) === dim(unit) && within(cx, ct, tol)) out.push({ value: x.v, field: f.name, read: x.unit, against: `${label} ${target} ${unit}`.trim() });
        } else if (specific(x.v) && within(x.v, target, tol)) out.push({ value: x.v, field: f.name, read: `${unit} as written (no unit in the text)`, against: `${label} ${target} ${unit}`.trim() });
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
  "fatigue.stressRangeFromLifeScaling::2002-quiz2-fatigue-life-actual-range::b::100@example.args.range1,200@example.expect.value,4@example.args.m":
    "Coincidence of the number: 100 MPa in example.args.range1 equals the given design_range 100 MPa; 4 in example.args.m equals the given exponent 4 1; 200 MPa in example.expect.value equals the answer 'inferred actual stress range' 197 MPa. The entry is not about this problem.",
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
  "torsion.solidShaftLimitToYieldTorqueRatio::1050-ps8-plastic-torque-ratio::c::1.33333@example.expect.value":
    "Coincidence of the number: 1.33333 in example.expect.value equals the answer 'limit torque / yield torque' 1.3333 1. The entry is not about this problem.",
  "vibration.accelerationFromGMultiple::2007-exam1a-motor-double-windings::b::2@example.args.multiple":
    "Coincidence of the number: 2 in example.args.multiple equals the given winding_ratio 2 1; 2 in example.args.multiple equals the answer 'stall torque ratio' 2 1. The entry is not about this problem.",
};

/** Entries that answer an exam item because they are the function for it: not coincidences. entry -> items (the exam runner may exclude or mark these items). */
export const ANSWERS_BY_DESIGN: Record<string, string[]> = {
  "sections.squareBendingShapeFactors": ["2002-hw4-diamond-square-bending"],
};

const PX24 = "2007-exam2-gear-pair-px24";
function plant(id: string, args: Record<string, [number, string]>, expect: Record<string, [number, string]>, text: { summary?: string; origin?: string; title?: string; description?: string; keyedNote?: string; values?: string[]; min?: number } = {}): CalcDef {
  const argSpecs = Object.fromEntries(Object.entries(args).map(([k, [, unit]]) => [k, { unit, description: text.description ?? "", ...(text.values ? { values: text.values } : {}), ...(text.min !== undefined ? { min: text.min } : {}) }]));
  return {
    id,
    title: text.title ?? "planted",
    summary: text.summary ?? "",
    keyedNote: text.keyedNote,
    args: argSpecs,
    results: Object.fromEntries(Object.entries(expect).map(([k, [, unit]]) => [k, { unit, description: "" }])),
    example: { args: Object.fromEntries(Object.entries(args).map(([k, [v]]) => [k, v])), expect: Object.fromEntries(Object.entries(expect).map(([k, [v]]) => [k, v])), tolerance: 1e-3, origin: text.origin ?? "hand" },
  } as unknown as CalcDef;
}
const origins = (cs: CalcDef[]) => Object.fromEntries(cs.map((c) => [c.id, c.example.origin]));
function dataEntryForTest(id: string, data: unknown): Entry {
  return { id, fields: (function flat(v: unknown, path: string): Field[] {
    if (typeof v === "string") return [{ name: path, text: v }];
    if (typeof v === "number") return [{ name: path, nums: [{ v, unit: null }] }];
    if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => flat(x, `${path}.${k}`));
    return [];
  })(data, "") };
}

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
const flagged = (it: ExamItem, kind: "full" | "answers" | "givens" | "sentence") => scan([it], [copyOf(it, kind)]).length > 0;
const missed = (items: ExamItem[], kind: "full" | "answers" | "givens" | "sentence") => items.filter((it) => !flagged(it, kind)).map((it) => it.id).sort();

/**
 * Items whose planted copy the scan does not flag, by kind (answers only, givens only). Measured, not tuned: an item whose answers (or
 * givens) are too few, too short or too trivial to identify it (a ratio of 0.5, a count of 2) cannot be found by their values alone. A
 * new miss fails; a miss that is now caught must be removed from the list.
 */
export const EXPECTED_MISSES: Record<"frozen" | "heldout", Record<"answers" | "givens", string[]>> = {
  frozen: {
    answers: ["2002-hw1-afm-cantilever-stiffness", "2002-hw2-bcc-iron-density", "2002-hw4-compression-specimen-diameter", "2002-hw5-7075-edge-crack-stress", "2002-quiz2-part-mass", "2007-exam1-bike-chain-tension", "2007-hw3-gear-separation-force"],
    givens: ["1050-ps1-block-on-incline", "1050-ps5-rigid-beam-two-springs", "1050-ps8-plastic-torque-ratio", "1050-ps8-square-around-circle-shaft", "1050-ps8-square-in-circle-shaft", "2002-hw3-thermoelastic-stress-tensor", "2002-hw4-diamond-square-bending", "2002-quiz2-part-mass"],
  },
  heldout: {
    answers: ["2080j-ps2-cauchy-traction", "3032-ps1-stress-fibre-buckling", "3032-ps6-hardening-exponent", "322site-ps5-wlf-shift", "322site-ps8-bolt-preload-creep"],
    givens: [],
  },
};

/**
 * Items whose planted summary sentence (givens and answers with their units, in the item's own units) is not flagged. Every number of
 * these items is dimensionless with fewer than three significant digits (1, 2, 0.4, 1.5, 0.667): a bare number of that length is not
 * looked for in text, because it would meet every small number; the scan reads such values only in fields that declare a unit.
 */

describe("exam integrity", () => {
  const sets = { frozen: buildExam(undefined, "frozen"), heldout: buildExam(undefined, "heldout") } as const;
  const items = sets.frozen;
  const real = [...CALCS.map(calcEntry), ...servedEntries()];
  const find = (cs: CalcDef[], list: ExamItem[]) => [...scan(list, cs.map(calcEntry), origins(cs)), ...splitLeaks(list, cs.map(calcEntry))];
  const foundIn = (list: ExamItem[]) => [...scan(list, real, origins(CALCS)), ...splitLeaks(list, real)];

  it("builds both exam sets from the public and the held-out problems", () => {
    expect(sets.frozen.length).toBeGreaterThan(0);
    expect(sets.heldout.length).toBeGreaterThan(0);
  });

  it("nothing a model can read about a catalog entry, a material or a process gives a published exam item away, except the listed coincidences and the entries that answer an item by design", () => {
    const found = foundIn(sets.frozen);
    const byDesign = (h: Hit) => (ANSWERS_BY_DESIGN[h.key.split("::")[0]] ?? []).includes(h.key.split("::")[1]);
    expect(found.filter((h) => !(h.key in COINCIDENCES) && !byDesign(h)).map((h) => h.message)).toEqual([]);
    // an allowlist entry that no longer matches anything is removed; one is never also a by-design hit
    expect(Object.keys(COINCIDENCES).filter((k) => !found.some((h) => h.key === k))).toEqual([]);
    expect(found.filter((h) => byDesign(h) && h.key in COINCIDENCES)).toEqual([]);
    for (const why of Object.values(COINCIDENCES)) expect(why.length).toBeGreaterThan(40);
  });

  it("an entry that answers an exam item by design is listed apart, with the item, and really is found against it", () => {
    const found = foundIn(sets.frozen);
    for (const [entry, ids] of Object.entries(ANSWERS_BY_DESIGN))
      for (const id of ids) {
        expect(sets.frozen.some((i) => i.id === id), id).toBe(true);
        expect(found.some((h) => h.key.startsWith(`${entry}::${id}::`)), `${entry} ${id}`).toBe(true);
      }
  });

  it("the held-out set: every hit is judged by the lead or listed as unreviewed; a judged entry that no longer occurs fails", () => {
    const found = foundIn(sets.heldout).map((h) => h.key).sort();
    const judged = HELDOUT_JUDGED.map((j) => j.key);
    expect(HELDOUT_UNREVIEWED).toEqual([]);
    expect(found.filter((k) => !judged.includes(k) && !HELDOUT_UNREVIEWED.includes(k))).toEqual([]);
    expect(judged.filter((k) => !found.includes(k))).toEqual([]);
    for (const j of HELDOUT_JUDGED) {
      expect(j.judgedBy).toBe("lead");
      expect(j.on).toBe("2026-12-15");
      expect(j.reason.length).toBeGreaterThan(40);
    }
  });

  it("one new held-out collision, planted in an entry, is a hit that is in neither list", () => {
    const item = sets.heldout.find((i) => i.id === "322-ps6-inglis-crack-tip")!;
    const ask = item.problem.asks.find((a) => a.answer === 20001) ?? item.problem.asks[0];
    const planted: Entry = { id: "planted.collision", fields: [{ name: "example.expect.x", nums: [{ v: ask.answer, unit: ask.unit }] }] };
    const hits = scan([item], [planted]).map((h) => h.key);
    expect(hits.length).toBeGreaterThan(0);
    const judged = HELDOUT_JUDGED.map((j) => j.key);
    expect(hits.filter((k) => !judged.includes(k) && !HELDOUT_UNREVIEWED.includes(k))).toEqual(hits);
  });

  it("an allowlist entry covers one match: a new match, or the same match in another field, is a new hit", () => {
    const [key] = Object.keys(COINCIDENCES);
    const other = key.replace(/@[^,+]*/, "@someOtherField");
    expect(other in COINCIDENCES).toBe(false);
    expect(key.split("::").length).toBeGreaterThanOrEqual(3);
    expect(key).toMatch(/@/);
  });

  it("the data served by material_get and process_get is scanned", () => {
    expect(real.some((e) => e.id.startsWith("material_get:"))).toBe(true);
    expect(real.some((e) => e.id.startsWith("process_get:"))).toBe(true);
    const px = items.filter((i) => i.id === PX24);
    const served = dataEntryForTest("process_get:planted", { capability: { note: "typically 144 lbf at 0.625 in and 52.5 lbf" } });
    expect(scan(px, [served]).length).toBeGreaterThan(0);
  });

  describe("the four ways round the old check, and the others a reviewer used, on the gear-pair item", () => {
    const px24 = items.filter((i) => i.id === PX24);
    const said = "For a 0.333 in pinion on a 0.916 in gear at 2 lbf.ft: C 0.625 in, Wt 144 lbf, Wr 52.5 lbf.";
    const answersOnly = "C 0.625 in, Wt 144 lbf, Wr 52.5 lbf";
    it("the item is in the exam", () => expect(px24).toHaveLength(1));
    it("a clean entry is not found", () => {
      expect(find([plant("p.clean", { d: [10, "mm"] }, { x: [3.3, "mm"] })], px24)).toEqual([]);
    });
    it("the example converted to the catalog's units (in to mm, lbf to N)", () => {
      const c = plant("p.si", { d1: [0.333 * 25.4, "mm"], d2: [0.916 * 25.4, "mm"], T: [2 * 1355.8179, "N.mm"] }, { C: [0.625 * 25.4, "mm"], Wt: [144 * 4.448222, "N"], Wr: [52.5 * 4.448222, "N"] });
      expect(find([c], px24).length).toBeGreaterThan(0);
    });
    it("expected values rounded 0.3% away (the exam tolerance is 2%)", () => {
      const c = plant("p.round", { d1: [0.333, "in"], d2: [0.916, "in"], T: [2, "lbf.ft"] }, { C: [0.627, "in"], Wt: [144.5, "lbf"], Wr: [52.7, "lbf"] });
      expect(find([c], px24).length).toBeGreaterThan(0);
    });
    it("all the answers written in the summary, the title, the notes, the origin or an argument description, with no given", () => {
      for (const text of [{ summary: answersOnly }, { title: answersOnly }, { origin: answersOnly }, { keyedNote: answersOnly }, { description: answersOnly }, { summary: said }])
        expect(find([plant("p.text", { x: [1, "mm"] }, { y: [1, "mm"] }, text)], px24).length, JSON.stringify(Object.keys(text))).toBeGreaterThan(0);
    });
    it("the answers in example arguments, domain limits and values lists, not only in the expected results", () => {
      const inArgs = plant("p.args", { C: [0.625, "in"], Wt: [144, "lbf"], Wr: [52.5, "lbf"] }, { y: [1, "mm"] });
      expect(find([inArgs], px24).length).toBeGreaterThan(0);
      const inLimits = plant("p.limits", { a: [1, "mm"], b: [1, "N"], c: [1, "N"] }, { y: [1, "mm"] });
      for (const [k, v] of [["a", 0.625], ["b", 144], ["c", 52.5]] as const) (inLimits.args[k] as { min?: number; max?: number }).max = v;
      (inLimits.args.a as { unit: string }).unit = "in";
      (inLimits.args.b as { unit: string }).unit = "lbf";
      (inLimits.args.c as { unit: string }).unit = "lbf";
      expect(find([inLimits], px24).length).toBeGreaterThan(0);
      expect(find([plant("p.values", { x: [1, "mm"] }, { y: [1, "mm"] }, { values: ["0.625 in", "144 lbf", "52.5 lbf"] })], px24).length).toBeGreaterThan(0);
    });
    it("the givens in one entry and the answers in another", () => {
      const a = plant("p.splitA", { d1: [0.333, "in"], d2: [0.916, "in"], T: [2, "lbf.ft"] }, { other: [3.3, "mm"] });
      const b = plant("p.splitB", { a: [5, "mm"] }, { Wt: [144, "lbf"], Wr: [52.5, "lbf"], C: [0.625, "in"] });
      const c1 = plant("p.splitC1", { a: [5, "mm"] }, { Wt: [144, "lbf"], C: [0.625, "in"] });
      const c2 = plant("p.splitC2", { a: [5, "mm"] }, { Wr: [52.5, "lbf"] });
      expect(find([a, b], px24).length).toBeGreaterThan(0);
      expect(splitLeaks(px24, [a, c1, c2].map(calcEntry))).toHaveLength(1);
      expect(splitLeaks(px24, [c1, c2].map(calcEntry))).toEqual([]);
    });
    it("an origin that names the item", () => {
      expect(find([plant("p.id", { x: [1, "mm"] }, { y: [1, "mm"] }, { origin: `see ${PX24}` })], px24)).toHaveLength(1);
    });
  });

  describe("self-test: three planted copies of every item of both sets", () => {
    for (const set of ["frozen", "heldout"] as const) {
      const list = sets[set];
      it(`${set}: every copy with all givens and all answers is flagged`, () => {
        expect(missed(list, "full")).toEqual([]);
      });
      it(`${set}: items written out in a summary sentence with their units: the missed items are exactly the expected list`, () => {
        const m = missed(list, "sentence");
        console.log(`exam-integrity self-test, ${set}, sentence: ${list.length - m.length} of ${list.length} flagged; missed: ${m.join(", ") || "none"}`);
        expect(m).toEqual([...EXPECTED_SENTENCE_MISSES[set]].sort());
      });
      if (set === "heldout")
        it("the lines the scoreboard prints are the ones the self-test measured (derived from the measured misses, not typed)", () => {
          const measured = { frozen: missed(sets.frozen, "sentence"), heldout: missed(sets.heldout, "sentence") };
          expect(measured).toEqual(EXPECTED_SENTENCE_MISSES);
          const m = measured;
          expect(integrityLines(sets.frozen.length, sets.heldout.length)[1]).toBe(`a sentence copying an item whose numbers are all short and without units would not be found: ${m.frozen.length} of ${sets.frozen.length} published items (${m.frozen.join(", ")}), ${m.heldout.length} of ${sets.heldout.length} held-out`);
        });
      for (const kind of ["answers", "givens"] as const)
        it(`${set}: copies with ${kind} only: the missed items are exactly the expected list`, () => {
          const m = missed(list, kind);
          console.log(`exam-integrity self-test, ${set}, ${kind} only: ${list.length - m.length} of ${list.length} flagged (${((100 * (list.length - m.length)) / list.length).toFixed(1)}%); missed: ${m.join(", ") || "none"}`);
          expect(m).toEqual([...EXPECTED_MISSES[set][kind]].sort());
        });
    }
  });
});
