// The exam must not be answerable from the catalog: calc_describe returns each entry's worked example (arguments,
// expected values and origin text) and its descriptive text to the model that sits the exam, so nothing the catalog says
// may be an exam problem. Every comparison is made on canonical values after unit conversion, at the ask's own tolerance:
//   - an expected value that equals an answer of an exam item (same dimension, converted to canonical units, within the ask's
//     tolerance) AND an argument that equals a non-round given of that item (converted, 1e-3) make a copy of the item. The
//     older rule, a match of mantissas (powers of ten ignored, 0.15%), is kept for values with no known unit.
//   - an answer of an exam item written as a number in the entry's text (title, summary, keyedNote, origin, argument and result
//     descriptions), in any unit of the answer's dimension, together with a non-round given of the same item in that text.
//   - an entry that holds every answer of an item, and the answers of an item that several entries hold between them while
//     another gives its givens (answers or givens split across entries).
//   - no origin text may contain the id of an exam item.
// A "round" number (times 4 is a whole number: 1, 1.5, 2, 2.5 ...) carries no information and is ignored as a given.
import { describe, expect, it } from "vitest";
import { buildExam, type ExamItem } from "../benchmark/exam/exam";
import { convert, knownUnits, toCanonical, unitDimension } from "../benchmark/units";
import { CALCS, type CalcDef } from "../src/eng/catalog";

const mantissa = (x: number): number => Math.abs(x) / 10 ** Math.floor(Math.log10(Math.abs(x)));
const isRound = (x: number): boolean => Math.abs(mantissa(x) * 4 - Math.round(mantissa(x) * 4)) < 1e-9;
const closeMantissa = (a: number, b: number, rel: number): boolean => a !== 0 && b !== 0 && Math.abs(mantissa(a) - mantissa(b)) / mantissa(b) <= rel;

/** Every number inside a value, however deeply nested in lists and objects. */
function numbers(v: unknown): number[] {
  if (typeof v === "number") return Number.isFinite(v) ? [v] : [];
  if (Array.isArray(v)) return v.flatMap(numbers);
  if (v && typeof v === "object") return Object.values(v).flatMap(numbers);
  return [];
}
const dim = (u: string): string | null => {
  try {
    return unitDimension(u);
  } catch {
    return null;
  }
};
/** Value in canonical units, or null when the unit is unknown. */
const canon = (v: number, u: string): number | null => {
  try {
    return toCanonical(v, u);
  } catch {
    return null;
  }
};
const within = (a: number, b: number, rel: number): boolean => a !== 0 && b !== 0 && Math.abs(a - b) <= rel * Math.abs(b);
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

/** All the words the catalog gives a model about an entry besides its example values. */
export const entryText = (c: CalcDef): string =>
  [c.title, c.summary, c.keyedNote ?? "", c.example.origin, ...Object.values(c.args ?? {}).map((a) => a.description), ...Object.values(c.results ?? {}).map((r) => r.description)].filter((x) => typeof x === "string").join(" | ");

type Ask = ExamItem["problem"]["asks"][number];
/** An example expected value ("result" of the entry, in its unit) matches an ask's answer. */
function matchesAnswer(c: CalcDef, result: string, e: number, a: Ask): boolean {
  const unit = c.results?.[result]?.unit;
  const ce = unit ? canon(e, unit) : null;
  const ca = canon(a.answer, a.unit);
  if (ce !== null && ca !== null && unit && dim(unit) === dim(a.unit)) return within(ce, ca, Math.max(a.tolerance, 1e-6));
  return closeMantissa(e, a.answer, 0.0015);
}
/** The non-round numeric givens of an item. */
const nonRoundGivens = (it: ExamItem): { v: number; unit: string }[] =>
  Object.values(it.problem.givens).flatMap((g) => (typeof g.value === "number" && g.value !== 0 && !isRound(g.value) ? [{ v: g.value, unit: g.unit }] : []));
/** The example arguments of an entry as (value, unit) pairs. */
function argValues(c: CalcDef): { v: number; unit: string | null }[] {
  return Object.entries(c.example.args).flatMap(([k, val]) => numbers(val).map((v) => ({ v, unit: c.args?.[k]?.unit && c.args[k].unit !== "-" ? c.args[k].unit : null })));
}
function matchesGiven(x: { v: number; unit: string | null }, g: { v: number; unit: string }): boolean {
  const cx = x.unit ? canon(x.v, x.unit) : null;
  const cg = canon(g.v, g.unit);
  if (cx !== null && cg !== null && x.unit && dim(x.unit) === dim(g.unit)) return within(cx, cg, 1e-3);
  return closeMantissa(x.v, g.v, 1e-6);
}
const answersHeld = (c: CalcDef, it: ExamItem): Ask[] => it.problem.asks.filter((a) => Object.entries(c.example.expect).some(([r, e]) => matchesAnswer(c, r, e, a)));

/**
 * Entries whose results do not depend on their numerical arguments (constants) or are pure geometry, and every other hit judged on
 * inspection. A key is "<entry id>" (whole-item rule) or "<entry id>::<exam item id>" (any other rule); the value is the reason.
 */
export const WHOLE_ITEM_ALLOWLIST: Record<string, string> = {
  "sections.squareBendingShapeFactors": "pure geometry: the shape factors of a square do not depend on the size, so any example gives the item's answers",
  "torsion.solidShaftLimitToYieldTorqueRatio": "constant: the limit-to-yield torque ratio is 4/3 for any radius and yield stress",
  "snapfit.analyzeSnap": "coincidence, not a copy: a permissible strain of 0.011 against the item's single answer of 0.11 N/m, different quantity and unrelated givens",
  "fits.fit": "coincidence, not a copy: a minimum clearance of 7 um against the item's single answer of 700 N; the table values of 25 H7/g6 are fixed by ISO 286",
  "fits.gradeForTolerance": "coincidence, not a copy: the IT grade 7 (the grade of a 21 um tolerance at 25 mm) against the item's single answer of 700 N",
  "fits.nearestPreferredFit": "coincidence, not a copy: the same fit table values (7 um) against the item's single answer of 700 N",
};

/** Items every answer of which is held by the expected values of one example (canonical units, the ask's tolerance), whatever the givens. */
export function wholeItemMatches(items: ExamItem[], calcs: CalcDef[]): string[] {
  const out: string[] = [];
  for (const c of calcs) for (const it of items) if (answersHeld(c, it).length === it.problem.asks.length) out.push(`${c.id}: the example's expected values contain every answer of exam item ${it.id}`);
  return out;
}

/** Copies of an item in one entry: example, text and origin. Each message starts with "<entry id>::<item id>:". */
export function examLeaks(items: ExamItem[], calcs: CalcDef[]): string[] {
  const out: string[] = [];
  for (const c of calcs) {
    const args = argValues(c);
    const text = entryText(c);
    for (const it of items) {
      const key = `${c.id}::${it.id}`;
      const tn = textNumbers(text.split(it.id).join(" "));
      if (c.example.origin.includes(it.id)) out.push(`${key}: the example origin names exam item ${it.id}`);
      const givens = nonRoundGivens(it);
      const held = answersHeld(c, it);
      const givenHit = args.find((x) => givens.some((g) => matchesGiven(x, g)));
      if (held.length > 0 && givenHit) out.push(`${key}: the example (argument ${givenHit.v}, expected values ${held.map((a) => a.quantity).join(", ")}) matches exam item ${it.id}`);
      // the item's answers and givens written as numbers in the entry's text, in any unit of their dimension
      const textAnswers = it.problem.asks.filter((a) => !isRound(a.answer) && Math.abs(a.answer) > 1e-12 && inEveryUnit(a.answer, a.unit).some((v) => tn.some((x) => within(x, v, a.tolerance))));
      const textGivens = givens.filter((g) => inEveryUnit(g.v, g.unit).some((v) => tn.some((x) => within(x, v, 1e-3))));
      if (textAnswers.length > 0 && textGivens.length > 0) out.push(`${key}: the text of the entry writes the answer ${textAnswers.map((a) => a.quantity).join(", ")} and a given of exam item ${it.id}`);
    }
  }
  return out;
}

/** Answers or givens split over several entries: every ask of an item held by the entries between them (at least two entries), with the item's givens in an example. */
export function splitLeaks(items: ExamItem[], calcs: CalcDef[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    if (it.problem.asks.length < 2) continue;
    const holders = calcs.filter((c) => answersHeld(c, it).length > 0);
    const covered = it.problem.asks.every((a) => holders.some((c) => answersHeld(c, it).includes(a)));
    const givens = nonRoundGivens(it);
    const giver = calcs.find((c) => argValues(c).some((x) => givens.some((g) => matchesGiven(x, g))) );
    if (covered && holders.length >= 2 && giver) out.push(`${giver.id}::${it.id}: the answers of exam item ${it.id} are held across ${holders.map((c) => c.id).join(", ")} and its givens in ${giver.id}`);
  }
  return out;
}

/** Hits judged on inspection to be coincidences; key "<entry id>::<exam item id>". */
export const COINCIDENCES: Record<string, string> = {
  "snapfit.strainAtRoot::1050-ps10-w18x50-properties": "coincidence, not a copy: a snap-fit strain entry (1.5 x 8 mm tab, 4.2 %) against the section properties of a W18x50 beam; its numbers meet the item's weight per length and a given only in other units of those dimensions",
  "snapfit.analyzeSnap::2002-hw5-4340-bending-fracture": "coincidence, not a copy: a snap-fit entry (1.5 x 8 mm tab) against a fracture problem on a 4340 steel beam; the example's strain, length and friction share no quantity with the item",
  "fits.processITGrades::2003-final-isolation-bearings": "coincidence, not a copy: the IT grades of a printing process (13 and 15) against an isolation-bearing problem; grade numbers are not the item's transmissibility",
  "sections.rectangleSection::2007-hw2-servo-vehicle-ramp": "coincidence, not a copy: a 20 x 30 mm rectangle section against a servo vehicle on a ramp; the text numbers meet the item's speeds and angle only in other units",
  "beams.microcantileverResonance::2007-hw2-servo-vehicle-ramp": "coincidence, not a copy: a micro-cantilever resonance entry against a servo vehicle on a ramp; unrelated quantities, the match is through a unit of the same dimension",
  "thermalstress.thermalGradientCantileverTipHeld::1050-ps10-wire-on-drum": "coincidence, not a copy: a through-thickness gradient on a cantilever against a wire bent on a drum; the text numbers (2.5 mm, 10 N, 150 MPa) meet the item's stresses only in other stress units",
  "thermalstress.laminateUniformHeating::1050-ps10-wire-on-drum": "coincidence, not a copy: a two-layer laminate under heating against a wire bent on a drum; unrelated quantities, the match is through a unit of the same dimension",
  "thermalstress.thermoelasticStress::2003-final-isolation-bearings": "coincidence, not a copy: a fully held thermoelastic block (-500 MPa) against the transmissibility of isolation bearings; a unit-prefix match with no common quantity",
  "thermalstress.thermoelasticStress::2007-hw2-servo-vehicle-ramp": "coincidence, not a copy: a fully held thermoelastic block against a servo vehicle on a ramp; a unit-prefix match with no common quantity",
  "thermalstress.thermoelasticStress::2007-hw3-gear-separation-force": "coincidence, not a copy: the entry text's numbers meet the item's single answer of 57 N only in another unit of force; no quantity or given in common",
  "gears.spurGearOutputTorque::1050-ps10-w18x50-properties": "coincidence, not a copy: a 10 N.m through 20 to 40 teeth gear pair against the section properties of a W18x50 beam; unrelated quantities",
  "pneumatics.adiabaticFillTemperature::2003-ps10-light-station-resonance": "coincidence, not a copy: a gas temperature after a fast fill (162.47 C) against a resonance problem whose force amplitude is 161.67 N; different quantities and unrelated givens",
  "vibration.twoDofUndampedModes::2007-hw2-servo-vehicle-ramp": "coincidence, not a copy: a two-degree-of-freedom mode entry (1 and 1.732 rad/s) against a servo vehicle on a ramp; unrelated quantities",
  "endurance.marinEnduranceLimit::2002-hw5-7075-edge-crack-stress": "coincidence, not a copy: an endurance limit of 194 MPa against a fracture stress of 192 MPa inside the 2 % tolerance; different quantities and none of the item's givens appear in the example",
  "vibration.sdofForcedResponse::1050-ps8-plastic-torque-ratio": "coincidence, not a copy: a dynamic magnification of 1.32 against the item's limit-to-yield torque ratio of 1.333; different quantities, and the item has no numeric given",
};

const PX24 = "2007-exam2-gear-pair-px24";
/** A catalog entry as the planted copies need it: arguments and results with units, text and an example. */
function plant(id: string, args: Record<string, [number, string]>, expect: Record<string, [number, string]>, text: { summary?: string; origin?: string; title?: string } = {}): CalcDef {
  return {
    id,
    title: text.title ?? "planted",
    summary: text.summary ?? "",
    args: Object.fromEntries(Object.entries(args).map(([k, [, unit]]) => [k, { unit, description: "" }])),
    results: Object.fromEntries(Object.entries(expect).map(([k, [, unit]]) => [k, { unit, description: "" }])),
    example: { args: Object.fromEntries(Object.entries(args).map(([k, [v]]) => [k, v])), expect: Object.fromEntries(Object.entries(expect).map(([k, [v]]) => [k, v])), tolerance: 1e-3, origin: text.origin ?? "hand" },
  } as unknown as CalcDef;
}

describe("exam integrity", () => {
  const items = buildExam();
  const all = (calcs: CalcDef[], list: ExamItem[] = items) => [...examLeaks(list, calcs), ...wholeItemMatches(list, calcs).map((m) => `${m.split(":")[0]}::whole: ${m}`), ...splitLeaks(list, calcs)];

  it("builds the exam from the public problems", () => expect(items.length).toBeGreaterThan(0));

  it("no catalog entry, in its example, its text or its origin, gives an exam item away, except the listed coincidences", () => {
    const found = examLeaks(items, CALCS);
    const keys = new Set(found.map((f) => f.split(": ")[0]));
    expect(found.filter((f) => !(f.split(": ")[0] in COINCIDENCES))).toEqual([]);
    expect(Object.keys(COINCIDENCES).filter((k) => !keys.has(k) && !wholeItemMatches(items, CALCS).some((m) => `${m.split(":")[0]}::${m.split("exam item ")[1]}` === k))).toEqual([]);
    for (const why of Object.values(COINCIDENCES)) expect(why.length).toBeGreaterThan(15);
  });

  it("no catalog example contains the whole answer set of an exam item, except the listed constants and coincidences", () => {
    const found = wholeItemMatches(items, CALCS);
    const ids = new Set(found.map((f) => f.split(":")[0]));
    const ok = (f: string) => f.split(":")[0] in WHOLE_ITEM_ALLOWLIST || `${f.split(":")[0]}::${f.split("exam item ")[1]}` in COINCIDENCES;
    expect(found.filter((f) => !ok(f))).toEqual([]);
    expect(Object.keys(WHOLE_ITEM_ALLOWLIST).filter((id) => !ids.has(id))).toEqual([]);
    for (const why of Object.values(WHOLE_ITEM_ALLOWLIST)) expect(why.length).toBeGreaterThan(15);
  });

  it("answers or givens split over several entries are not found in the catalog, except the listed coincidences", () => {
    expect(splitLeaks(items, CALCS).filter((f) => !(f.split(": ")[0] in COINCIDENCES))).toEqual([]);
  });

  it("the whole-item check finds a planted full answer set", () => {
    const it = items[0];
    const planted = { id: "planted.all", example: { args: {}, expect: Object.fromEntries(it.problem.asks.map((a, i) => [`r${i}`, a.answer])), origin: "hand" } };
    expect(wholeItemMatches([it], [planted as unknown as CalcDef])).toHaveLength(1);
  });

  it("the check finds a planted copy (powers of ten ignored)", () => {
    const it = items.find((i) => Object.values(i.problem.givens).some((g) => typeof g.value === "number" && !isRound(g.value)))!;
    const given = Object.values(it.problem.givens).find((g) => typeof g.value === "number" && !isRound(g.value as number))!.value as number;
    const planted = { id: "planted.copy", args: { x: [{ y: given * 1e-3 }] }, expect: { value: it.problem.asks[0].answer * 1e3 }, tolerance: 1e-3, origin: "hand" };
    expect(examLeaks([it], [{ id: "planted.copy", example: planted } as unknown as CalcDef])).toHaveLength(1);
    expect(examLeaks([it], [{ id: "planted.id", example: { args: {}, expect: {}, origin: `see ${it.id}` } } as unknown as CalcDef])).toHaveLength(1);
  });

  describe("the four ways round the old check, on a planted copy of the gear-pair item", () => {
    const px24 = items.filter((i) => i.id === PX24);
    it("the item is in the exam", () => expect(px24).toHaveLength(1));
    it("a clean entry is not found", () => {
      expect(all([plant("p.clean", { d: [10, "mm"] }, { x: [3.3, "mm"] })], px24)).toEqual([]);
    });
    it("the example converted to the catalog's units (in to mm, lbf to N)", () => {
      const c = plant("p.si", { d1: [0.333 * 25.4, "mm"], d2: [0.916 * 25.4, "mm"], T: [2 * 1355.8179, "N.mm"] }, { C: [0.625 * 25.4, "mm"], Wt: [144 * 4.448222, "N"], Wr: [52.5 * 4.448222, "N"] });
      expect(all([c], px24).length).toBeGreaterThan(0);
    });
    it("expected values rounded 0.3% away (the exam tolerance is 2%)", () => {
      const c = plant("p.round", { d1: [0.333, "in"], d2: [0.916, "in"], T: [2, "lbf.ft"] }, { C: [0.627, "in"], Wt: [144.5, "lbf"], Wr: [52.7, "lbf"] });
      expect(all([c], px24).length).toBeGreaterThan(0);
    });
    it("the answers written in the summary, the title or the origin", () => {
      const said = "For a 0.333 in pinion on a 0.916 in gear at 2 lbf.ft: C 0.625 in, Wt 144 lbf, Wr 52.5 lbf.";
      for (const text of [{ summary: said }, { title: said }, { origin: said }]) expect(all([plant("p.text", { x: [1, "mm"] }, { y: [1, "mm"] }, text)], px24).length, JSON.stringify(Object.keys(text))).toBeGreaterThan(0);
    });
    it("the givens in one entry and the answers in another", () => {
      const a = plant("p.splitA", { d1: [0.333, "in"], d2: [0.916, "in"], T: [2, "lbf.ft"] }, { other: [3.3, "mm"] });
      const b = plant("p.splitB", { a: [5, "mm"] }, { Wt: [144, "lbf"], Wr: [52.5, "lbf"], C: [0.625, "in"] });
      const c1 = plant("p.splitC1", { a: [5, "mm"] }, { Wt: [144, "lbf"], C: [0.625, "in"] });
      const c2 = plant("p.splitC2", { a: [5, "mm"] }, { Wr: [52.5, "lbf"] });
      // b alone is a whole answer set; the answers spread over two entries are found with the givens in a third
      expect(all([a, b], px24).length).toBeGreaterThan(0);
      expect(splitLeaks(px24, [a, c1, c2])).toHaveLength(1);
      // the answers alone, with no given anywhere, are not a leak by the split rule
      expect(splitLeaks(px24, [c1, c2])).toEqual([]);
    });
  });
});
