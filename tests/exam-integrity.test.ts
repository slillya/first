// A tripwire against copies, not a defence against someone who encodes answers. The exam must not be answerable by accident
// from the catalog: calc_describe returns each entry's arguments, limits, example, text and origin, and material_get and
// process_get return their data, to the model that sits the exam. This test fails when something the catalog serves looks like an
// exam item. Someone who wants to hide an answer (a derived value such as twice the answer, a re-expressed or encoded number) can;
// derived answers are out of scope. Matching is on canonical values after unit conversion, at the ask's own tolerance:
//   - Numbers are taken from every field a model can read: title, summary, keyedNote, origin, argument and result descriptions,
//     `values` lists, the example arguments and expected results, the domain limits (min, max, exclusiveMin, exclusiveMax, field
//     domains) and, for material_get and process_get, every number and string of the entry.
//   - A number with a known unit meets an answer or a given when the two have the same dimension and agree after conversion to
//     canonical units (the ask's tolerance for an answer, 1e-3 for a given). A number of another dimension, or with no unit
//     (a number in the text, a number in served data), falls back to a comparison of mantissas (powers of ten ignored; 0.15% for an
//     answer, 1e-6 for a given), and a number in text is also tried in every unit of the answer's dimension.
//   - "answers": an item with two or more asks, every ask of which an entry holds in any of those fields, is flagged with or without a
//     given (an item with one ask needs a given too). One of the asks must have three or more significant digits.
//   - "answer+given": an entry that holds an answer of an item and a given of the same item with three or more significant digits.
//   - "split": every ask of an item held by two or more entries between them, with a given in another entry.
//   - no origin text may contain the id of an exam item.
// A number with fewer than three significant digits (1, 1.2, 19, 200000) carries too little information to identify a problem: it is
// ignored as a given and as the specific answer of an answer+given hit, and an answer like it is matched only exactly.
// Every hit on the real catalog is a coincidence judged on inspection and is listed in COINCIDENCES with the entry, the item, the
// matched value and the field it was found in, and the reason; a new hit on a listed pair is not covered.
import { describe, expect, it } from "vitest";
import { buildExam, type ExamItem } from "../benchmark/exam/exam";
import { convert, knownUnits, toCanonical, unitDimension } from "../benchmark/units";
import { CALCS, type CalcDef } from "../src/eng/catalog";
import { MATERIALS } from "../src/eng/materials";
import { loadCatalog } from "../knowledge/manufacturing";

const mantissa = (x: number): number => Math.abs(x) / 10 ** Math.floor(Math.log10(Math.abs(x)));
/** Significant digits of a number as written (144 has 3, 0.625 has 3, 200000 has 1, 1.2 has 2). */
const sigDigits = (x: number): number => {
  const m = Math.abs(x).toExponential(12).replace(/0+e/, "e").split("e")[0].replace(".", "").replace(/^0+/, "");
  return Math.max(1, m.length);
};
/** A number specific enough to identify a problem: three or more significant digits. */
const specific = (x: number): boolean => sigDigits(x) >= 3;
const closeMantissa = (a: number, b: number, rel: number): boolean => a !== 0 && b !== 0 && Math.abs(mantissa(a) - mantissa(b)) / mantissa(b) <= rel;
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
/** The same number written in every unit of the dimension of `unit`. */
function inEveryUnit(v: number, unit: string): number[] {
  const d = dim(unit);
  if (!d) return [v];
  return knownUnits().filter((x) => dim(x) === d && !x.startsWith("delta")).flatMap((x) => {
    try {
      const c = convert(v, unit, x);
      return Number.isFinite(c) ? [c] : [];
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
interface Match {
  value: number;
  field: string;
}
const fmt = (m: Match) => `${Number(m.value.toPrecision(6))}@${m.field}`;

/**
 * Where an entry holds a number that equals the ask's answer (see the header). An answer with fewer than three significant digits (1.5, 2, 19) is met by almost any
 * number in some unit, so it is matched only exactly (1e-3) after conversion, never by mantissa; a non-round answer is matched at the
 * ask's tolerance after conversion, and by mantissa (0.15%) where the unit is unknown or of another dimension.
 */
function answerMatches(e: Entry, a: Ask): Match[] {
  const out: Match[] = [];
  const round = !specific(a.answer);
  const ca = canon(a.answer, a.unit);
  const tol = round ? 1e-3 : Math.max(a.tolerance, 1e-6);
  const alts = a.answer !== 0 ? inEveryUnit(a.answer, a.unit) : [];
  for (const f of e.fields) {
    for (const x of f.nums ?? []) {
      const cx = x.unit ? canon(x.v, x.unit) : null;
      const known = cx !== null && ca !== null && x.unit && dim(x.unit) === dim(a.unit);
      const hit = known ? within(cx, ca, tol) : !round && closeMantissa(x.v, a.answer, 0.0015);
      if (hit) out.push({ value: x.v, field: f.name });
    }
    if (f.text !== undefined) for (const x of textNumbers(f.text)) if (alts.some((v) => within(x, v, tol))) out.push({ value: x, field: f.name });
  }
  return out;
}
const nonRoundGivens = (it: ExamItem): { v: number; unit: string }[] =>
  Object.values(it.problem.givens).flatMap((g) => (typeof g.value === "number" && g.value !== 0 && specific(g.value) ? [{ v: g.value, unit: g.unit }] : []));
function givenMatches(e: Entry, g: { v: number; unit: string }): Match[] {
  const out: Match[] = [];
  const cg = canon(g.v, g.unit);
  const alts = inEveryUnit(g.v, g.unit);
  for (const f of e.fields) {
    for (const x of f.nums ?? []) {
      const cx = x.unit ? canon(x.v, x.unit) : null;
      const hit = cx !== null && cg !== null && x.unit && dim(x.unit) === dim(g.unit) ? within(cx, cg, 1e-3) : closeMantissa(x.v, g.v, 1e-6);
      if (hit) out.push({ value: x.v, field: f.name });
    }
    if (f.text !== undefined) for (const x of textNumbers(f.text)) if (alts.some((v) => within(x, v, 1e-3))) out.push({ value: x, field: f.name });
  }
  return out;
}

export interface Hit {
  /** "<entry>::<item>::<kind>::<matched values and fields>" */
  key: string;
  message: string;
}
const uniq = (xs: string[]) => [...new Set(xs)].sort();

/** The hits of every entry against every item: whole answer sets, answers with a given, origins naming an item. */
export function scan(items: ExamItem[], entries: Entry[], origins: Record<string, string> = {}): Hit[] {
  const out: Hit[] = [];
  for (const e of entries)
    for (const it of items) {
      const base = `${e.id}::${it.id}`;
      if (origins[e.id]?.includes(it.id)) out.push({ key: `${base}::origin`, message: `${e.id}: the example origin names exam item ${it.id}` });
      const asks = it.problem.asks;
      const found = asks.map((a) => answerMatches(e, a));
      const heldAsks = asks.filter((_, i) => found[i].length > 0);
      if (asks.length >= 2 && heldAsks.length === asks.length && asks.some((a) => specific(a.answer))) {
        const m = uniq(found.flatMap((x) => x.map(fmt)));
        out.push({ key: `${base}::answers::${m.join(",")}`, message: `${e.id}: holds every answer of exam item ${it.id} (${m.join(", ")})` });
      }
      const heldNonRound = asks.filter((a, i) => specific(a.answer) && found[i].length > 0);
      if (heldNonRound.length > 0) {
        const answers = uniq(asks.flatMap((a, i) => (specific(a.answer) ? found[i].map(fmt) : [])));
        const givens = uniq(nonRoundGivens(it).flatMap((g) => givenMatches(e, g).map(fmt)));
        if (givens.length) out.push({ key: `${base}::answer+given::${answers.join(",")}+${givens.join(",")}`, message: `${e.id}: holds an answer (${answers.join(", ")}) and a given (${givens.join(", ")}) of exam item ${it.id}` });
      }
    }
  return out;
}

/** Answers held by several entries between them (at least two), the givens in an entry of their own. */
export function splitLeaks(items: ExamItem[], entries: Entry[]): Hit[] {
  const out: Hit[] = [];
  for (const it of items) {
    const asks = it.problem.asks.filter((a) => specific(a.answer));
    if (asks.length < 2) continue;
    const holders = entries.filter((e) => asks.some((a) => answerMatches(e, a).length > 0));
    const covered = asks.every((a) => holders.some((e) => answerMatches(e, a).length > 0));
    const givens = nonRoundGivens(it);
    // every holder must hold at least one of the specific answers and no single holder may hold them all (that is the "answers" hit)
    const giver = entries.find((e) => givens.some((g) => givenMatches(e, g).length > 0) && !holders.includes(e));
    if (covered && holders.length >= 2 && holders.length <= asks.length && giver) out.push({ key: `${giver.id}::${it.id}::split::${holders.map((h) => h.id).join(",")}`, message: `${giver.id}: the answers of exam item ${it.id} are held across ${holders.map((h) => h.id).join(", ")} and its givens in ${giver.id}` });
  }
  return out;
}

export const COINCIDENCES: Record<string, string> = {
  "snapfit.strainAtRoot::1050-ps10-w18x50-properties::answer+given::4.2@origin+1.5@origin": "coincidence, not a copy: the origin's 4.2 (percent strain) read as 4.2 lbf/in = 50.4 lbf/ft against the weight per length 49.45 lbf/ft, and its 1.5 (mm) read as 1.5 ft = 18.0 in against the depth 18.006 in; unrelated quantities",
  "snapfit.thicknessForStrain::2002-hw4-cold-rolled-bar::answers::0.86@args.section.description,2.4@origin": "coincidence, not a copy: the section constant 0.86 read as 0.86 MN against the load capacity 0.875 MN, and the origin's 2.4 (mm) read as 2.4 cm = 24 mm against the rolled thickness 23.57 mm; unrelated quantities",
  "snapfit.thicknessForStrain::2007-hw2-servo-vehicle-ramp::answers::0.6@origin,1@args.Q.description,1@origin,30@origin": "coincidence, not a copy: the origin's 30 (degree lead angle) read as 30 rpm against 29.479 rpm, 0.6 (friction) read as 0.6 ft/s = 0.183 m/s against 0.185 m/s, and 1 read as 1 rad = 57.3 deg against 56.443 deg; no quantity in common with the servo vehicle",
  "snapfit.deflectionForce::2007-hw2-servo-vehicle-ramp::answers::0.6@origin,1@origin,30@origin": "coincidence, not a copy: the origin's 30 (degrees) read as 30 rpm against 29.479 rpm, 0.6 (friction) read as 0.6 ft/s against 0.185 m/s, and 1 read as 1 rad against 56.443 deg; no quantity in common with the servo vehicle",
  "snapfit.axialForce::2007-hw2-servo-vehicle-ramp::answers::0.6@origin,1@origin,1@summary,30@origin": "coincidence, not a copy: the origin's 30 (degrees) read as 30 rpm against 29.479 rpm, 0.6 (friction) read as 0.6 ft/s against 0.185 m/s, and the summary's 1 read as 1 rad against 56.443 deg; no quantity in common with the servo vehicle",
  "fits.IT::1050-ps10-w18x50-properties::answer+given::4@args.grade.min+18@origin": "coincidence, not a copy: powers of ten ignored: the grade limit 4 against Iyy 39.99 in4, and the 18 of the size band '18 to 30 mm' in the origin read as 18 in against the depth 18.006 in; an IT grade is not a section property",
  "sections.squareBendingShapeFactors::2002-hw4-diamond-square-bending::answers::0.707107@example.expect.firstYieldMomentRatio,1.5@example.expect.shapeFactorUsual,1.5@origin,2@example.expect.shapeFactorDiamond,2@origin": "pure geometry: the shape factors of a square (1.5, 2, 0.7071) do not depend on its size, so any example gives the item's answers",
  "torsion.shearModulusFromYoungs::2007-exam2a-pneumatic-end-of-stroke-pressure::answers::0.25@origin,200@origin": "coincidence, not a copy: the origin's 0.25 (Poisson's ratio, read as 0.25 MPa = 36.26 psi) and 200 (GPa, read as 200 kPa = 29.0 psi) against pressures of 36.464 and 29.277 psi; different quantities",
  "buckling.johnsonCriticalStress::2007-exam2a-pneumatic-end-of-stroke-pressure::answers::200000@origin,250@origin": "coincidence, not a copy: the origin's 250 (read as 250 kPa = 36.26 psi) and 200000 (read as 200 kPa = 29.0 psi) against pressures of 36.464 and 29.277 psi; the origin's stresses are in MPa, a different quantity",
  "gears.spurGearOutputTorque::1050-ps10-w18x50-properties::answer+given::40@example.args.teethDriven,40@origin,95@origin+19@origin": "coincidence, not a copy: the origin's 95 (percent efficiency) read as 95 cm2 = 14.7 in2 against the area 14.537 in2, its 40 teeth against Iyy 39.99 in4 (mantissa), and its 19 N.m read as 19 cm = 7.48 in against the flange width 7.486 in; unrelated quantities",
  "pneumatics.adiabaticFillTemperature::2003-ps10-light-station-resonance::answer+given::162.469@origin+273.15@origin": "coincidence, not a copy: a gas temperature of 162.469 C against a force amplitude of 161.67 N (0.5 %) and the 273.15 K offset against a mass of 273000 kg (mantissa); different quantities",
  "process_get:cnc-milling::1050-ps10-w18x50-properties::answer+given::4@.capability.aspect.holeDepthToDiameter.typical,4@.capability.aspect.pocketDepthToToolDiameter.typical+1.5@.capability.minWall.note,1.5@.designRules[2].statement": "coincidence, not a copy: numbers in the process data (a ratio, a wall or roughness in mm, a standard number) meet Iyy 39.99 in4 or the weight per length by mantissa or by a unit, and 1.5 mm read as 1.5 ft = 18 in meets the depth 18.006 in; not section properties",
  "process_get:compression-moulding::1050-ps10-w18x50-properties::answer+given::0.4@.capability.roughnessRa.min,0.4@.capability.tolerance.plusMinusMin.max+1.5@.capability.size.maxDimension.note": "coincidence, not a copy: numbers in the process data (a ratio, a wall or roughness in mm, a standard number) meet Iyy 39.99 in4 or the weight per length by mantissa or by a unit, and 1.5 mm read as 1.5 ft = 18 in meets the depth 18.006 in; not section properties",
  "process_get:deep-drawing::2002-hw6-fatigue-life-stress::answer+given::32@.materials.ids[2]+1.15@.capability.limits.redrawRatio.min": "coincidence, not a copy: a material id number 32 read as 32 ksi.sqrt(in) = 35.2 MPa.sqrt(m) against K = 35.8, and a redraw ratio of 1.15 against K_Ic 115 by mantissa; unrelated",
  "process_get:high-pressure-die-casting::1050-ps10-w18x50-properties::answer+given::4@.capability.minHole.max,4@.capability.recommendedWall.max+1.5@.capability.minWall.note,1.5@.designRules[0].statement": "coincidence, not a copy: numbers in the process data (a ratio, a wall or roughness in mm, a standard number) meet Iyy 39.99 in4 or the weight per length by mantissa or by a unit, and 1.5 mm read as 1.5 ft = 18 in meets the depth 18.006 in; not section properties",
  "process_get:hot-dip-galvanising::2007-exam2a-pneumatic-end-of-stroke-pressure::answer+given::200@.designRules[0].statement+1461@.coating.thickness.note,1461@.sources[0].title": "coincidence, not a copy: a design-rule number 200 read as 200 kPa = 29.0 psi against 29.277 psi, and the standard number ISO 1461 against the 1.46 L volume by mantissa; process data about something else",
  "process_get:lpbf-metal::2007-exam2a-pneumatic-end-of-stroke-pressure::answers::0.2@.capability.tolerance.note,250@.capability.size.maxDimension.note": "coincidence, not a copy: numbers in the process data (a dimension in mm, a tolerance, a temperature, a hardness) read in another unit of pressure meet 36.464 psi (250 kPa = 36.3 psi) and 29.277 psi (200 kPa = 29.0 psi); process data about something else",
  "process_get:metal-injection-moulding::1050-ps10-w18x50-properties::answer+given::0.4@.capability.roughnessRa.min+1.5@.designRules[0].statement": "coincidence, not a copy: numbers in the process data (a ratio, a wall or roughness in mm, a standard number) meet Iyy 39.99 in4 or the weight per length by mantissa or by a unit, and 1.5 mm read as 1.5 ft = 18 in meets the depth 18.006 in; not section properties",
  "process_get:plasma-cutting::1050-ps10-w18x50-properties::answer+given::4@.capability.limits.heatAffectedZone.max,4@.capability.limits.kerf.max+1.5@.designRules[0].statement,9013@.capability.tolerance.note,9013@.sources[0].title": "coincidence, not a copy: numbers in the process data (a ratio, a wall or roughness in mm, a standard number) meet Iyy 39.99 in4 or the weight per length by mantissa or by a unit, and 1.5 mm read as 1.5 ft = 18 in meets the depth 18.006 in; not section properties",
  "process_get:plastic-profile-extrusion::1050-ps10-w18x50-properties::answer+given::0.4@.capability.minWall.min,4@.capability.recommendedWall.max+1.5@.capability.minWall.note": "coincidence, not a copy: numbers in the process data (a ratio, a wall or roughness in mm, a standard number) meet Iyy 39.99 in4 or the weight per length by mantissa or by a unit, and 1.5 mm read as 1.5 ft = 18 in meets the depth 18.006 in; not section properties",
  "process_get:polyjet::2007-exam2a-pneumatic-end-of-stroke-pressure::answers::0.2@.designRules[4].statement,250@.capability.size.maxDimension.note": "coincidence, not a copy: numbers in the process data (a dimension in mm, a tolerance, a temperature, a hardness) read in another unit of pressure meet 36.464 psi (250 kPa = 36.3 psi) and 29.277 psi (200 kPa = 29.0 psi); process data about something else",
  "process_get:precipitation-hardening::1050-ps10-w18x50-properties::answer+given::-0.04@.heatTreatment.sizeChange.max,0.05@.designRules[0].statement,40@.heatTreatment.hardness.note,718@.description,718@.heatTreatment.temperature.note,718@.notes,720@.heatTreatment.temperature.note+190@.materials.note": "coincidence, not a copy: an alloy number 718, a temperature 720 and a size change of 0.05 meet the weight per length 49.45 lbf/ft and Iyy 39.99 in4 in other units or by mantissa, and 190 the flange width; heat-treatment data, not section properties",
  "process_get:prepreg-autoclave::2003-final-propeller-torsion::answer+given::120@.description+180@.description": "coincidence, not a copy: a cure temperature of 120 and 180 in the description read as 120 rpm = 12.57 rad/s and 180 rpm = 18.85 rad/s against the item's frequencies, and 1 against a damping ratio of 0.011; process data about something else",
  "process_get:press-and-sinter-pm::1050-ps10-w18x50-properties::answer+given::0.4@.capability.roughnessRa.min,40@.capability.size.maxDimension.typical+1.5@.designRules[4].statement": "coincidence, not a copy: numbers in the process data (a ratio, a wall or roughness in mm, a standard number) meet Iyy 39.99 in4 or the weight per length by mantissa or by a unit, and 1.5 mm read as 1.5 ft = 18 in meets the depth 18.006 in; not section properties",
  "process_get:quench-temper::2007-exam2a-pneumatic-end-of-stroke-pressure::answers::200@.heatTreatment.hardness.note,200@.heatTreatment.temperature.note,255@.sources[2].id,255@.sources[2].title": "coincidence, not a copy: numbers in the process data (a dimension in mm, a tolerance, a temperature, a hardness) read in another unit of pressure meet 36.464 psi (250 kPa = 36.3 psi) and 29.277 psi (200 kPa = 29.0 psi); process data about something else",
  "process_get:vacuum-urethane-casting::1050-ps10-w18x50-properties::answer+given::0.4@.capability.roughnessRa.min+1.5@.designRules[0].statement": "coincidence, not a copy: numbers in the process data (a ratio, a wall or roughness in mm, a standard number) meet Iyy 39.99 in4 or the weight per length by mantissa or by a unit, and 1.5 mm read as 1.5 ft = 18 in meets the depth 18.006 in; not section properties",
  "process_get:waterjet-cutting::1050-ps10-w18x50-properties::answer+given::50@.capability.size.thickness.note+1.5@.capability.size.maxDimension.note,9013@.notes": "coincidence, not a copy: a thickness of 50 mm read as 50 lbf/ft against the weight per length 49.45 lbf/ft, ISO 9013 against the web thickness 0.355 in (9.017 mm) by mantissa, and 1.5 mm read as 1.5 ft; not section properties",
  "process_get:wire-edm::2007-exam2a-pneumatic-end-of-stroke-pressure::answers::0.25@.capability.limits.kerf.note,0.2@.capability.aspect.minInsideRadiusToWire.note,0.2@.capability.roughnessRa.note,0.2@.designRules[1].statement": "coincidence, not a copy: numbers in the process data (a dimension in mm, a tolerance, a temperature, a hardness) read in another unit of pressure meet 36.464 psi (250 kPa = 36.3 psi) and 29.277 psi (200 kPa = 29.0 psi); process data about something else",
};

const PX24 = "2007-exam2-gear-pair-px24";
/** A catalog entry as the planted copies need it: arguments and results with units, text and an example. */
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

describe("exam integrity", () => {
  const items = buildExam();
  const real = [...CALCS.map(calcEntry), ...servedEntries()];
  const find = (cs: CalcDef[], list: ExamItem[]) => [...scan(list, cs.map(calcEntry), origins(cs)), ...splitLeaks(list, cs.map(calcEntry))];

  it("builds the exam from the public problems", () => expect(items.length).toBeGreaterThan(0));

  it("nothing a model can read about a catalog entry, a material or a process gives an exam item away, except the listed coincidences", () => {
    const found = [...scan(items, real, origins(CALCS)), ...splitLeaks(items, real)];
    expect(found.filter((h) => !(h.key in COINCIDENCES)).map((h) => h.message)).toEqual([]);
    // an allowlist entry that no longer matches anything is removed
    expect(Object.keys(COINCIDENCES).filter((k) => !found.some((h) => h.key === k))).toEqual([]);
    for (const why of Object.values(COINCIDENCES)) expect(why.length).toBeGreaterThan(15);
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
});

function dataEntryForTest(id: string, data: unknown): Entry {
  return { id, fields: (function flat(v: unknown, path: string): Field[] {
    if (typeof v === "string") return [{ name: path, text: v }];
    if (typeof v === "number") return [{ name: path, nums: [{ v, unit: null }] }];
    if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => flat(x, `${path}.${k}`));
    return [];
  })(data, "") };
}
