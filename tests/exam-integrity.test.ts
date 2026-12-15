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
// item. HELDOUT_UNREVIEWED: hits on the held-out set, not judged and not allowlisted: they await the lead's decision, and any change
// to the list fails.
import { describe, expect, it } from "vitest";
import { buildExam, type ExamItem } from "../benchmark/exam/exam";
import { convert, knownUnits, toCanonical, unitDimension } from "../benchmark/units";
import { CALCS, type CalcDef } from "../src/eng/catalog";
import { MATERIALS } from "../src/eng/materials";
import { loadCatalog } from "../knowledge/manufacturing";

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
/** The same number written in every unit of the dimension of `unit`, with the unit. */
function inEveryUnit(v: number, unit: string): { v: number; unit: string }[] {
  const d = dim(unit);
  if (!d) return [{ v, unit }];
  return knownUnits().filter((x) => dim(x) === d && !x.startsWith("delta")).flatMap((x) => {
    try {
      const c = convert(v, unit, x);
      return Number.isFinite(c) ? [{ v: c, unit: x }] : [];
    } catch {
      return [];
    }
  });
}
const textNumbers = (s: string): number[] => [...s.matchAll(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi)].map((m) => Number(m[0])).filter((x) => Number.isFinite(x) && x !== 0);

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
 * conversion; a number in text in any unit of the dimension; and, for a target with three or more significant digits only, a number
 * of no unit, as written (not with powers of ten ignored).
 */
function numberMatches(e: Entry, target: number, unit: string, tol: number, label = ""): Match[] {
  const out: Match[] = [];
  const ct = canon(target, unit);
  const alts = target !== 0 ? inEveryUnit(target, unit) : [];
  for (const f of e.fields) {
    for (const x of f.nums ?? []) {
      const cx = x.unit ? canon(x.v, x.unit) : null;
      const known = cx !== null && ct !== null && x.unit && dim(x.unit) === dim(unit);
      // a number with no unit (or of another dimension) is compared as written, not with powers of ten ignored
      const hit = known ? within(cx, ct, tol) : !x.unit && specific(target) && within(x.v, target, tol);
      if (hit) out.push({ value: x.v, field: f.name, read: x.unit ?? "no unit", against: `${label} ${target} ${unit}`.trim() });
    }
    // a number in text has no unit: a target of three or more significant digits is tried in every unit of its dimension, a shorter one is not looked for in text (it would meet every small number)
    if (f.text !== undefined) for (const x of textNumbers(f.text)) {
      const alt = specific(target) ? alts.find((v) => within(x, v.v, tol)) : undefined;
      if (alt) out.push({ value: x, field: f.name, read: alt.unit, against: `${label} ${target} ${unit}`.trim() });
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
  "beams.microcantileverResonance::2003-ps10-mortar-rail-car::c::12@summary":
    "Coincidence of the number: 12 rpm in summary equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "buckling.johnsonTransitionSlenderness::2003-ps9-sdof-initial-conditions::c::125.66@origin":
    "Coincidence of the number: 125.66 rad/s in origin equals the answer 'natural frequency' 125.7 rad/s. The entry is not about this problem.",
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
  "gears.spurGearMatingPitchDiameter::1050-ps10-w18x50-properties::c::40@origin":
    "Coincidence of the number: 40 in4 in origin equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "gears.spurGearOutputTorque::1050-ps10-w18x50-properties::c::40@origin":
    "Coincidence of the number: 40 in4 in origin equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "gears.spurGearRatio::1050-ps10-w18x50-properties::c::40@origin":
    "Coincidence of the number: 40 in4 in origin equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "gears.spurGearRatio::2007-exam1a-motor-double-windings::b::2@example.expect.value":
    "Coincidence of the number: 2 in example.expect.value equals the given winding_ratio 2 1; 2 in example.expect.value equals the answer 'stall torque ratio' 2 1. The entry is not about this problem.",
  "machineelements.keyShearStress::1050-ps10-w18x50-properties::c::40@origin":
    "Coincidence of the number: 40 in4 in origin equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "material_get:pa12::2003-ps10-mortar-rail-car::c::12@.aliases[0],12@.aliases[1],12@.id,12@.name":
    "Coincidence of the number: 12 rpm in .id equals the answer 'natural frequency' 1.257 rad/s; 12 rpm in .name equals the answer 'natural frequency' 1.257 rad/s; 12 rpm in .aliases[0] equals the answer 'natural frequency' 1.257 rad/s; 12 rpm in .aliases[1] equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "material_get:peek::1050-ps10-w18x50-properties::c::40@.elongBreak":
    "Coincidence of the number: 40 (a number with no unit) in .elongBreak equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "material_get:ss-304::1050-ps10-w18x50-properties::c::40@.elongBreak":
    "Coincidence of the number: 40 (a number with no unit) in .elongBreak equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "motors.dcMotorNoLoadSpeed::2003-ps10-mortar-rail-car::c::12@origin":
    "Coincidence of the number: 12 rpm in origin equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "motors.dcMotorStallTorque::2003-ps10-mortar-rail-car::c::12@origin":
    "Coincidence of the number: 12 rpm in origin equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "motors.torqueConstantRatioForArmatureRadius::2007-exam1a-motor-double-windings::b::2@example.args.radiusRatio,2@example.expect.value":
    "Coincidence of the number: 2 in example.args.radiusRatio equals the given winding_ratio 2 1; 2 in example.expect.value equals the given winding_ratio 2 1; 2 in example.args.radiusRatio equals the answer 'stall torque ratio' 2 1; 2 in example.expect.value equals the answer 'stall torque ratio' 2 1. The entry is not about this problem.",
  "process_get:adhesive-bonding::1050-ps10-w18x50-properties::c::40@.capability.limits.lapLength.max":
    "Coincidence of the number: 40 (a number with no unit) in .capability.limits.lapLength.max equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:electroless-nickel::2003-ps10-mortar-rail-car::c::12@.coating.thickness.note":
    "Coincidence of the number: 12 rpm in .coating.thickness.note equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:fdm::1050-ps10-w18x50-properties::c::40@.designRules[0].statement":
    "Coincidence of the number: 40 in4 in .designRules[0].statement equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:fdm::2003-ps10-mortar-rail-car::c::12@.materials.ids[5]":
    "Coincidence of the number: 12 rpm in .materials.ids[5] equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:hot-dip-galvanising::2003-ps10-mortar-rail-car::c::12@.designRules[1].statement,12@.designRules[2].statement":
    "Coincidence of the number: 12 rpm in .designRules[1].statement equals the answer 'natural frequency' 1.257 rad/s; 12 rpm in .designRules[2].statement equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:injection-moulding::1050-ps10-w18x50-properties::c::40@.designRules[1].statement":
    "Coincidence of the number: 40 in4 in .designRules[1].statement equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:laser-cutting::2003-ps10-mortar-rail-car::c::12@.capability.size.thickness.note":
    "Coincidence of the number: 12 rpm in .capability.size.thickness.note equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:liquid-paint::2003-final-propeller-torsion::c::120@.coating.thickness.note,120@.designRules[0].statement,120@.designRules[2].statement":
    "Coincidence of the number: 120 rpm in .designRules[0].statement equals the answer 'natural frequency' 12.566370614359172 rad/s; 120 rpm in .designRules[2].statement equals the answer 'natural frequency' 12.566370614359172 rad/s; 120 rpm in .coating.thickness.note equals the answer 'natural frequency' 12.566370614359172 rad/s. The entry is not about this problem.",
  "process_get:mjf::2003-ps10-mortar-rail-car::c::12@.materials.ids[0],12@.materials.ids[4],12@.name":
    "Coincidence of the number: 12 rpm in .name equals the answer 'natural frequency' 1.257 rad/s; 12 rpm in .materials.ids[0] equals the answer 'natural frequency' 1.257 rad/s; 12 rpm in .materials.ids[4] equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:photochemical-etching::2003-ps9-sdof-initial-conditions::c::1200@.capability.size.maxDimension.note":
    "Coincidence of the number: 1200 rpm in .capability.size.maxDimension.note equals the answer 'natural frequency' 125.7 rad/s. The entry is not about this problem.",
  "process_get:plasma-cutting::1050-ps10-w18x50-properties::b::1.5@.designRules[0].statement,50@.capability.size.thickness.max,9013@.capability.tolerance.note,9013@.sources[0].title":
    "Coincidence of the number: 9013 um in .capability.tolerance.note equals the given web_thickness 0.355 in; 9013 um in .sources[0].title equals the given web_thickness 0.355 in; 1.5 ft in .designRules[0].statement equals the given depth 18.006 in; 50 (a number with no unit) in .capability.size.thickness.max equals the answer 'weight per length' 49.45 lbf/ft. The entry is not about this problem.",
  "process_get:precipitation-hardening::1050-ps10-w18x50-properties::c::40@.heatTreatment.hardness.note":
    "Coincidence of the number: 40 in4 in .heatTreatment.hardness.note equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:precipitation-hardening::2003-final-propeller-torsion::c::120@.materials.note":
    "Coincidence of the number: 120 rpm in .materials.note equals the answer 'natural frequency' 12.566370614359172 rad/s. The entry is not about this problem.",
  "process_get:prepreg-autoclave::2003-final-propeller-torsion::c::120@.description":
    "Coincidence of the number: 120 rpm in .description equals the answer 'natural frequency' 12.566370614359172 rad/s. The entry is not about this problem.",
  "process_get:press-and-sinter-pm::1050-ps10-w18x50-properties::c::40@.capability.size.maxDimension.typical":
    "Coincidence of the number: 40 (a number with no unit) in .capability.size.maxDimension.typical equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:quench-temper::1050-ps10-w18x50-properties::c::40@.heatTreatment.hardness.note,40@.heatTreatment.hardness.typical":
    "Coincidence of the number: 40 (a number with no unit) in .heatTreatment.hardness.typical equals the answer 'Iyy' 39.99 in4; 40 in4 in .heatTreatment.hardness.note equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:reaming::2003-ps10-mortar-rail-car::c::12@.capability.limits.stockAllowanceDiametral.note":
    "Coincidence of the number: 12 rpm in .capability.limits.stockAllowanceDiametral.note equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:resistance-spot-welding::2003-ps10-mortar-rail-car::c::12@.designRules[0].statement":
    "Coincidence of the number: 12 rpm in .designRules[0].statement equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:sls::2003-ps10-mortar-rail-car::c::12@.materials.ids[0],12@.materials.ids[2],12@.name":
    "Coincidence of the number: 12 rpm in .name equals the answer 'natural frequency' 1.257 rad/s; 12 rpm in .materials.ids[0] equals the answer 'natural frequency' 1.257 rad/s; 12 rpm in .materials.ids[2] equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:thermoforming::1050-ps10-w18x50-properties::c::40@.capability.size.mass.max":
    "Coincidence of the number: 40 (a number with no unit) in .capability.size.mass.max equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:thread-rolling::1050-ps10-w18x50-properties::c::40@.capability.limits.maxBlankHardness.max,40@.designRules[2].statement,40@.materials.note":
    "Coincidence of the number: 40 in4 in .materials.note equals the answer 'Iyy' 39.99 in4; 40 (a number with no unit) in .capability.limits.maxBlankHardness.max equals the answer 'Iyy' 39.99 in4; 40 in4 in .designRules[2].statement equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "process_get:thread-rolling::2003-ps10-mortar-rail-car::c::12@.materials.note":
    "Coincidence of the number: 12 rpm in .materials.note equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:threaded-inserts::2003-ps10-mortar-rail-car::c::12@.materials.ids[2]":
    "Coincidence of the number: 12 rpm in .materials.ids[2] equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:waterjet-cutting::1050-ps10-w18x50-properties::b::1.5@.capability.size.maxDimension.note,50@.capability.size.thickness.note,50@.economics.volume.typical,9013@.notes":
    "Coincidence of the number: 9013 um in .notes equals the given web_thickness 0.355 in; 1.5 ft in .capability.size.maxDimension.note equals the given depth 18.006 in; 50 lbf/ft in .capability.size.thickness.note equals the answer 'weight per length' 49.45 lbf/ft; 50 (a number with no unit) in .economics.volume.typical equals the answer 'weight per length' 49.45 lbf/ft. The entry is not about this problem.",
  "process_get:waterjet-cutting::2003-ps10-mortar-rail-car::c::12@.capability.size.maxDimension.note":
    "Coincidence of the number: 12 rpm in .capability.size.maxDimension.note equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:wet-layup::2003-ps10-mortar-rail-car::c::12@.capability.roughnessRa.note":
    "Coincidence of the number: 12 rpm in .capability.roughnessRa.note equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "process_get:zinc-plating::2003-final-propeller-torsion::c::120@.designRules[4].statement":
    "Coincidence of the number: 120 rpm in .designRules[4].statement equals the answer 'natural frequency' 12.566370614359172 rad/s. The entry is not about this problem.",
  "process_get:zinc-plating::2003-ps10-mortar-rail-car::c::12@.coating.thickness.note":
    "Coincidence of the number: 12 rpm in .coating.thickness.note equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "sections.polygonSection::2002-hw4-diamond-square-bending::b::1.5@example.expect.shapeFactor,square@keyedNote":
    "Coincidence of the number: square (text) in keyedNote equals the given section 'square'; 1.5 in example.expect.shapeFactor equals the answer 'shape factor, usual' 1.5 1. The entry is not about this problem.",
  "sections.polygonSection::2007-exam1-motor-larger-armature::b::1.5@example.expect.shapeFactor":
    "Coincidence of the number: 1.5 in example.expect.shapeFactor equals the given radius_ratio 1.5 1; 1.5 in example.expect.shapeFactor equals the answer 'stall torque ratio' 1.5 1. The entry is not about this problem.",
  "sections.rectangleSection::2003-ps10-mortar-rail-car::c::12@summary":
    "Coincidence of the number: 12 rpm in summary equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "sections.squareBendingShapeFactors::2007-exam1-motor-larger-armature::b::1.5@example.expect.shapeFactorUsual":
    "Coincidence of the number: 1.5 in example.expect.shapeFactorUsual equals the given radius_ratio 1.5 1; 1.5 in example.expect.shapeFactorUsual equals the answer 'stall torque ratio' 1.5 1. The entry is not about this problem.",
  "sections.squareBendingShapeFactors::2007-exam1a-motor-double-windings::b::2@example.expect.shapeFactorDiamond":
    "Coincidence of the number: 2 in example.expect.shapeFactorDiamond equals the given winding_ratio 2 1; 2 in example.expect.shapeFactorDiamond equals the answer 'stall torque ratio' 2 1. The entry is not about this problem.",
  "statics.rigidBeamPinnedOnSprings::2003-ps10-mortar-rail-car::c::12@origin":
    "Coincidence of the number: 12 rpm in origin equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "statics.rigidBeamPinnedOnSpringsAtFractions::1050-ps5-rigid-beam-two-springs::split::torsion.noncircularMaxShear,torsion.squareVersusCircleShaft,vibration.maxAccelerationBeforeSlip,vibration.slipLimitedResonantDrive":
    "Dimensionless coincidence: the answers 0.2 (midspan spring force / P, max bending moment / P*L) are the example k2 of torsion.noncircularMaxShear and torsion.squareVersusCircleShaft, and 0.4 (pin reaction / P, end spring force / P, rotation*k*L / P) is the friction coefficient of vibration.maxAccelerationBeforeSlip and vibration.slipLimitedResonantDrive; the givens P, L, k (each 1) are the maximum 1 of loadFraction and of the spring fraction domain of statics.rigidBeamPinnedOnSpringsAtFractions. None of these entries is about this problem.",
  "stress.principalStressesPlane::1050-ps10-w18x50-properties::c::40@origin":
    "Coincidence of the number: 40 in4 in origin equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "thermalstress.laminateUniformHeating::2003-final-propeller-torsion::c::120@origin":
    "Coincidence of the number: 120 rpm in origin equals the answer 'natural frequency' 12.566370614359172 rad/s. The entry is not about this problem.",
  "thermalstress.thermoelasticStress::2003-ps10-mortar-rail-car::c::12@args.e12.description,12@results.s12.description":
    "Coincidence of the number: 12 rpm in args.e12.description equals the answer 'natural frequency' 1.257 rad/s; 12 rpm in results.s12.description equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
  "torsion.solidShaftLimitToYieldTorqueRatio::1050-ps8-plastic-torque-ratio::c::1.33333@example.expect.value":
    "Coincidence of the number: 1.33333 in example.expect.value equals the answer 'limit torque / yield torque' 1.3333 1. The entry is not about this problem.",
  "vibration.accelerationFromGMultiple::2007-exam1a-motor-double-windings::b::2@example.args.multiple":
    "Coincidence of the number: 2 in example.args.multiple equals the given winding_ratio 2 1; 2 in example.args.multiple equals the answer 'stall torque ratio' 2 1. The entry is not about this problem.",
  "vibration.sdofDampingRatio::1050-ps10-w18x50-properties::c::40@origin":
    "Coincidence of the number: 40 in4 in origin equals the answer 'Iyy' 39.99 in4. The entry is not about this problem.",
  "vibration.twoDofUndampedModes::2003-ps10-mortar-rail-car::c::12@args.k12.description,12@args.m12.description":
    "Coincidence of the number: 12 rpm in args.m12.description equals the answer 'natural frequency' 1.257 rad/s; 12 rpm in args.k12.description equals the answer 'natural frequency' 1.257 rad/s. The entry is not about this problem.",
};

/** Entries that answer an exam item because they are the function for it: not coincidences. entry -> items (the exam runner may exclude or mark these items). */
export const ANSWERS_BY_DESIGN: Record<string, string[]> = {
  "sections.squareBendingShapeFactors": ["2002-hw4-diamond-square-bending"],
};

/** Hits on the held-out set. Not judged and not allowlisted: they await the lead's decision. Any change to this list fails the test. */
export const HELDOUT_UNREVIEWED: string[] = [
  "beams.microcantileverResonance::3032-ps1-truss-statics::b::2.5@origin,3@summary",
  "beams.microcantileverResonance::3032-ps1-truss-statics::c::2.5@origin",
  "beams.transverseShearStress::3032-ps1-truss-statics::c::2.5@origin",
  "drives.beltDriveTorque::2004-ps5-shaft-flywheel::b::10000@origin,50@example.args.pulleyRadius",
  "fits.IT::22314-ps1-tension-test::c::25@origin",
  "fits.fit::22314-ps1-tension-test::c::25@origin,25@summary",
  "fits.fitFromString::22314-ps1-tension-test::c::25@args.spec.description,25@example.args.spec,25@origin,25@summary",
  "fits.holeDeviations::22314-ps1-tension-test::c::25@origin",
  "fits.nearestPreferredFit::22314-ps1-tension-test::c::25@origin",
  "fits.shaftDeviations::22314-ps1-tension-test::c::25@origin",
  "gears.spurGearPitchDiameterFromModule::22314-ps1-tension-test::b::25@origin,2@origin",
  "gears.spurGearPitchDiameterFromModule::22314-ps1-tension-test::c::25@origin",
  "gears.spurGearSeparatingForce::3032-ps2-floor-joist-beam::c::145.588@origin",
  "gears.spurGearTangentialForce::2004-ps5-shaft-flywheel::b::10000@origin,50@example.args.pitchDiameter",
  "gears.spurGearTangentialForce::22314-ps1-tension-test::b::2@summary,400@origin",
  "machineelements.helicalSpringRate::2611-ps6-regenerative-brayton::c::79000@origin",
  "machineelements.helicalSpringRate::3032-ps1-truss-statics::b::3.85742@origin,3@summary",
  "material_get:al-7075-t6::3032-ps1-truss-statics::b::11@.elongBreak,6@.id,6@.name",
  "material_get:pa66-gf30::22314-ps1-tension-test::b::180@.uts,180@.yield,2@.notes",
  "material_get:pa66-gf30::322-ps5-griffith-silica::c::66@.aliases[0],66@.aliases[1],66@.id,66@.name",
  "pneumatics.adiabaticFillTemperature::2611-ps6-closed-brayton::b::0.4@origin,1.4@example.args.gamma,1@args.gamma.exclusiveMin",
  "process_get:aluminium-extrusion::322-ps6-inglis-crack-tip::c::20000@.economics.volume.typical",
  "process_get:anodise-type-ii::3032-ps1-truss-statics::b::15@.coating.thickness.note,6@.materials.ids[0],6@.materials.ids[1]",
  "process_get:anodise-type-iii::22314-ps1-tension-test::b::25@.coating.thickness.note,25@.designRules[0].statement,2@.materials.note,400@.materials.note",
  "process_get:anodise-type-iii::22314-ps1-tension-test::c::25@.coating.thickness.note,25@.designRules[0].statement",
  "process_get:binder-jet-metal::22314-ps1-tension-test::b::2@.designRules[1].statement,400@.capability.size.maxDimension.max",
  "process_get:black-oxide::3032-ps1-truss-statics::b::2.5@.coating.thickness.note,2485@.sources[1].title,3@.description",
  "process_get:black-oxide::3032-ps1-truss-statics::c::2.5@.coating.thickness.note",
  "process_get:blind-riveting::3032-ps1-truss-statics::b::14588@.sources[0].title,3@.capability.limits.rivetDiameter.note,3@.designRules[0].statement,6@.materials.ids[0]",
  "process_get:brazing::22314-ps1-tension-test::c::0.025@.designRules[0].statement",
  "process_get:brazing::3032-ps1-truss-statics::b::15@.capability.limits.lapLength.max,17672@.sources[0].title,3@.capability.limits.lapLength.note,3@.designRules[1].statement,3@.sources[2].id,3@.sources[2].title",
  "process_get:closed-die-forging::3032-ps1-truss-statics::b::15@.capability.itGrade.max,3@.capability.draft.recommended.note,3@.capability.limits.minCornerRadius.note,3@.designRules[0].statement,3@.designRules[2].statement,6@.economics.leadTime,6@.materials.ids[2]",
  "process_get:cnc-milling::3032-ps1-truss-statics::b::11@.capability.itGrade.max,11@.capability.tolerance.note,3@.description,3@.designRules[3].statement,6@.materials.ids[0],6@.materials.ids[1],6@.materials.ids[8]",
  "process_get:cnc-turning::3032-ps1-truss-statics::b::11@.capability.itGrade.max,11@.capability.tolerance.note,6@.materials.ids[0],6@.materials.ids[1]",
  "process_get:cold-heading::3032-ps1-truss-statics::b::11@.capability.itGrade.max,2.5@.designRules[0].statement,6@.materials.ids[2]",
  "process_get:cold-heading::3032-ps1-truss-statics::c::2.5@.designRules[0].statement",
  "process_get:cold-heading::322-ps6-inglis-crack-tip::c::20000@.economics.volume.min",
  "process_get:compression-moulding::3032-ps1-truss-statics::b::3302@.capability.tolerance.note,3302@.sources[1].title,3@.capability.minWall.note,6@.economics.leadTime",
  "process_get:cylindrical-grinding::22314-ps1-tension-test::c::25@.capability.tolerance.fine.note",
  "process_get:deep-drawing::22314-ps1-tension-test::b::25@.designRules[4].statement,2@.capability.aspect.depthToDiameterFirstDraw.note,2@.capability.limits.limitingDrawRatio.note,2@.designRules[0].statement,2@.notes",
  "process_get:deep-drawing::22314-ps1-tension-test::c::25@.designRules[4].statement",
  "process_get:deep-drawing::322-ps6-inglis-crack-tip::c::20000@.economics.volume.typical",
  "process_get:electroless-nickel::22314-ps1-tension-test::c::25@.coating.thickness.note,25@.designRules[0].statement,25@.designRules[5].statement",
  "process_get:extrusion-blow-moulding::3032-ps1-truss-statics::b::15@.capability.itGrade.max,3@.designRules[0].statement",
  "process_get:fdm::3032-ps1-truss-statics::b::15@.capability.itGrade.max,3@.name,6@.materials.ids[6]",
  "process_get:filament-winding::22314-ps1-tension-test::b::0.4@.capability.roughnessRa.note,2@.capability.limits.windingAngleClosedEndVessel.note,2@.designRules[2].statement,2@.economics.leadTime",
  "process_get:gmaw-welding::3032-ps1-truss-statics::b::15@.designRules[0].statement,6@.materials.ids[2]",
  "process_get:gtaw-welding::3032-ps1-truss-statics::b::15@.designRules[2].statement,17.1@.sources[0].title,17@.sources[0].id,6@.materials.ids[1]",
  "process_get:hard-chrome::22314-ps1-tension-test::c::25@.designRules[0].statement",
  "process_get:high-pressure-die-casting::22314-ps1-tension-test::c::25@.capability.tolerance.note",
  "process_get:high-pressure-die-casting::3032-ps1-truss-statics::b::15@.sources[1].title,3@.designRules[0].statement,6@.designRules[4].statement,6@.economics.leadTime",
  "process_get:injection-moulding::22314-ps1-tension-test::b::25@.designRules[0].statement,2@.designRules[1].statement,2@.designRules[2].statement",
  "process_get:injection-moulding::22314-ps1-tension-test::c::25@.designRules[0].statement",
  "process_get:injection-moulding::3032-ps1-truss-statics::b::11@.capability.itGrade.min,3@.designRules[1].statement,6@.economics.leadTime,6@.materials.ids[3]",
  "process_get:injection-moulding::322-ps5-griffith-silica::c::66@.materials.ids[4]",
  "process_get:investment-casting::3032-ps1-truss-statics::b::11@.capability.itGrade.min,15@.sources[1].title,17@.materials.ids[0],3@.economics.costDrivers[0],6@.economics.leadTime",
  "process_get:lapping::22314-ps1-tension-test::c::25@.capability.tolerance.plusMinusMin.note",
  "process_get:laser-cutting::22314-ps1-tension-test::b::25@.capability.size.thickness.note,2@.capability.tolerance.note,2@.description,2@.designRules[1].statement,2@.materials.note",
  "process_get:laser-cutting::22314-ps1-tension-test::c::25@.capability.size.thickness.note",
  "process_get:laser-cutting::322-ps6-inglis-crack-tip::c::20000@.economics.volume.max",
  "process_get:liquid-paint::2080j-ps5-cable-wind::c::12944@.coating.thickness.note,12944@.sources[0].title",
  "process_get:liquid-silicone-moulding::22314-ps1-tension-test::b::2@.capability.tolerance.note,400@.capability.size.maxDimension.max",
  "process_get:liquid-silicone-moulding::3032-ps1-truss-statics::b::11@.capability.itGrade.min,3302@.capability.tolerance.note,3302@.sources[0].title,3@.capability.tolerance.note,6@.economics.leadTime",
  "process_get:lpbf-metal::3032-ps1-truss-statics::b::15@.capability.roughnessRa.max,17@.materials.ids[1],17@.materials.note,6@.materials.note",
  "process_get:metal-injection-moulding::3032-ps1-truss-statics::b::15@.capability.limits.sinteringShrinkage.min,17@.capability.limits.sinteringShrinkage.typical,17@.materials.ids[1],17@.materials.note,6@.economics.leadTime",
  "process_get:nitriding::22314-ps1-tension-test::b::25@.defects[3].mitigation,25@.designRules[3].statement,2750@.sources[3].title,2@.designRules[2].statement",
  "process_get:nitriding::22314-ps1-tension-test::c::25@.defects[3].mitigation,25@.designRules[3].statement",
  "process_get:permanent-mould-casting::3032-ps1-truss-statics::b::15@.sources[0].title,3@.designRules[1].statement,6@.capability.tolerance.note,6@.designRules[4].statement,6@.economics.leadTime",
  "process_get:photochemical-etching::22314-ps1-tension-test::c::0.025@.designRules[4].statement",
  "process_get:plasma-cutting::22314-ps1-tension-test::c::25@.notes",
  "process_get:precipitation-hardening::3032-ps1-truss-statics::b::15@.description,17@.description,17@.designRules[0].statement,17@.heatTreatment.hardness.note,17@.heatTreatment.sizeChange.note,17@.heatTreatment.temperature.note,17@.materials.note,17@.notes,17@.sources[2].title,6@.description,6@.materials.note",
  "process_get:prepreg-autoclave::22314-ps1-tension-test::b::180@.capability.limits.cureTemperature.typical,180@.description,2@.designRules[1].statement",
  "process_get:press-brake-bending::3032-ps1-truss-statics::b::2.5@.defects[1].mitigation,6@.materials.ids[3],6@.materials.note",
  "process_get:press-brake-bending::3032-ps1-truss-statics::c::2.5@.defects[1].mitigation",
  "process_get:progressive-die-stamping::3032-ps1-truss-statics::b::2.5@.designRules[3].statement,6@.economics.leadTime",
  "process_get:progressive-die-stamping::3032-ps1-truss-statics::c::2.5@.designRules[3].statement",
  "process_get:reaming::22314-ps1-tension-test::c::25@.capability.tolerance.fine.note,25@.capability.tolerance.plusMinusMin.note",
  "process_get:resistance-spot-welding::3032-ps1-truss-statics::b::15@.designRules[1].statement,3@.capability.size.thickness.note,3@.designRules[3].statement",
  "process_get:rotational-moulding::322-ps6-inglis-crack-tip::c::20000@.economics.volume.max",
  "process_get:sand-casting::3032-ps1-truss-statics::b::11@.capability.tolerance.note,15@.sources[0].title,3@.capability.minWall.note,6@.capability.minWall.note",
  "process_get:stress-relief::22314-ps1-tension-test::c::25@.heatTreatment.temperature.note",
  "process_get:surface-grinding::22314-ps1-tension-test::c::25@.capability.tolerance.fine.note",
  "process_get:thermoforming::22314-ps1-tension-test::c::25@.capability.recommendedWall.note",
  "process_get:thread-rolling::3032-ps1-truss-statics::b::15@.capability.limits.minElongation.max,6@.capability.tolerance.note",
  "process_get:turret-punching::3032-ps1-truss-statics::b::2.5@.designRules[2].statement,2500@.capability.size.maxDimension.note,3@.capability.size.thickness.note",
  "process_get:turret-punching::3032-ps1-truss-statics::c::2.5@.designRules[2].statement,2500@.capability.size.maxDimension.note",
  "process_get:vacuum-urethane-casting::22314-ps1-tension-test::c::25@.designRules[4].statement,25@.economics.costDrivers[1]",
  "process_get:vacuum-urethane-casting::3032-ps1-truss-statics::b::15@.economics.volume.typical,3@.designRules[0].statement",
  "process_get:waterjet-cutting::22314-ps1-tension-test::c::25@.capability.tolerance.note,25@.capability.tolerance.plusMinusMin.note",
  "process_get:wire-edm::22314-ps1-tension-test::b::0.4@.capability.roughnessRa.note,2@.economics.costDrivers[0],2@.economics.volume.note,400@.capability.size.thickness.note",
  "process_get:wire-edm::3032-ps1-truss-statics::c::2.5@.capability.roughnessRa.note,2.5@.notes",
  "process_get:zinc-plating::22314-ps1-tension-test::b::25@.coating.thickness.note,25@.designRules[0].statement,2@.coating.uniformity",
  "process_get:zinc-plating::22314-ps1-tension-test::c::25@.coating.thickness.note,25@.designRules[0].statement",
  "processes.iso2768::22314-ps1-tension-test::b::2000@args.dim.description,2000@summary,25@origin",
  "processes.iso2768::22314-ps1-tension-test::c::25@origin",
  "sections.squareBendingShapeFactors::2004f07-ps5-motor-velocity-servo::b::0.707107@example.expect.firstYieldMomentRatio,1.5@origin,2@example.expect.shapeFactorDiamond",
  "sections.squareBendingShapeFactors::2004f07-ps5-motor-velocity-servo::c::0.707107@example.expect.firstYieldMomentRatio",
  "snapfit.analyzeSnap::3032-ps1-truss-statics::b::0.011@origin,3@args.section.description,3@origin",
  "snapfit.axialForce::22314-ps1-tension-test::b::2@origin,58.5@origin",
  "snapfit.deflectionForce::22314-ps1-tension-test::b::2@origin,2@summary,58.5@origin",
  "snapfit.deflectionForce::3032-ps1-truss-statics::b::3.28@origin,6@summary",
  "snapfit.minLengthForStrain::3032-ps1-truss-statics::b::0.011@origin,3@args.section.description,3@origin",
  "snapfit.thicknessForStrain::22314-ps1-tension-test::b::2@args.section.description,2@origin,2@summary,58.5@origin",
  "snapfit.thicknessForStrain::3032-ps1-truss-statics::b::3.28@origin,3@args.section.description",
  "statics.rigidBeamPinnedOnSpringsAtFractions::22314-ps1-tension-test::b::25@origin,2@origin",
  "statics.rigidBeamPinnedOnSpringsAtFractions::22314-ps1-tension-test::c::25@origin",
  "stress.rosetteStrains::22314-ps1-tension-test::b::180@summary,2@summary",
  "thermalstress.thermalGradientCantileverTipHeld::3032-ps1-truss-statics::b::2.5@origin,3@summary",
  "thermalstress.thermalGradientCantileverTipHeld::3032-ps1-truss-statics::c::2.5@origin",
  "thermalstress.thermoelasticStress::3032-ps1-truss-statics::b::11@args.e11.description,11@results.s11.description,3@summary",
  "torsion.rectangleTorsion::3032-ps2-colloid-film-strength::c::0.1406@origin",
  "vibration.maxAccelerationBeforeSlip::22314-ps1-tension-test::b::0.4@origin,2@origin",
  "vibration.sdofDampingRatio::22314-ps1-tension-test::b::2@origin,2@summary,400@origin",
  "vibration.sdofNaturalFrequency::22314-ps1-tension-test::b::2@summary,400@origin",
  "vibration.slipLimitedResonantDrive::22314-ps1-tension-test::b::0.4@origin,2@origin,2@summary",
  "vibration.stiffnessForNaturalFrequency::22314-ps1-tension-test::b::2@origin,2@summary,400@origin",
  "vibration.twoDofUndampedModes::3032-ps1-truss-statics::b::11@args.k11.description,11@args.m11.description,3@origin",
  "vibration.undampedIsolatorFrequency::3032-ps1-truss-statics::c::3.31663@origin",
];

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
function copyOf(it: ExamItem, kind: "full" | "answers" | "givens"): Entry {
  const fields: Field[] = [];
  if (kind !== "answers")
    for (const g of givensOf(it)) fields.push(typeof g.v === "number" ? { name: `example.args.${g.name}`, nums: [{ v: g.v, unit: g.unit }] } : { name: `example.args.${g.name}`, text: `${g.name} ${g.v}` });
  if (kind !== "givens") for (const [i, a] of it.problem.asks.entries()) fields.push({ name: `example.expect.a${i}`, nums: [{ v: a.answer, unit: a.unit }] });
  return { id: `planted.${kind}`, fields };
}
const flagged = (it: ExamItem, kind: "full" | "answers" | "givens") => scan([it], [copyOf(it, kind)]).length > 0;
const missed = (items: ExamItem[], kind: "full" | "answers" | "givens") => items.filter((it) => !flagged(it, kind)).map((it) => it.id).sort();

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

  it("the held-out set: the hits are exactly the unreviewed list (a changed hit list fails; none is allowlisted)", () => {
    const found = foundIn(sets.heldout).map((h) => h.key).sort();
    expect(found).toEqual([...HELDOUT_UNREVIEWED].sort());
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
      for (const kind of ["answers", "givens"] as const)
        it(`${set}: copies with ${kind} only: the missed items are exactly the expected list`, () => {
          const m = missed(list, kind);
          console.log(`exam-integrity self-test, ${set}, ${kind} only: ${list.length - m.length} of ${list.length} flagged (${((100 * (list.length - m.length)) / list.length).toFixed(1)}%); missed: ${m.join(", ") || "none"}`);
          expect(m).toEqual([...EXPECTED_MISSES[set][kind]].sort());
        });
    }
  });
});
