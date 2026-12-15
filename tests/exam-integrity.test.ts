// The exam-integrity scan lives in benchmark/reference/integrity-scan.ts and runs on the scoreboard page as well; this file tests it.
// A tripwire against copies, not a defence against someone who encodes answers. The exam must not be answerable by accident from anything a
// model can read: calc_describe's entries (including looseBecause and the reasons for a not-finite answer), material_get and process_get,
// the descriptions of the tools, the design rules and sources of the knowledge search, and the benchmark solvers (a number in a solver that
// equals an item's answer is a hard-coded answer). Hits are judged in the lists of the module and of benchmark/reference/integrity.ts; a hit in
// none, or a judgement that no hit matches, fails here and makes the page RED.
import { describe, expect, it } from "vitest";
import { buildExam, type ExamItem } from "../benchmark/exam/exam";
import { CALCS, type CalcDef } from "../src/eng/catalog";
import { EXPECTED_SENTENCE_MISSES, HELDOUT_JUDGED, HELDOUT_UNREVIEWED } from "../benchmark/reference/integrity";
import {
  ANSWERS_BY_DESIGN, COINCIDENCES, REUSES_GIVENS, PLANT_KINDS, calcEntry, classify, copyOf, knowledgeEntries, plantTable, readableEntries, runIntegrity, scan, servedEntries, solverLiterals, splitLeaks, toolEntries, type Entry, type Field, type Hit,
} from "../benchmark/reference/integrity-scan";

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
  const real = readableEntries();
  const find = (cs: CalcDef[], list: ExamItem[]) => [...scan(list, cs.map(calcEntry), origins(cs)), ...splitLeaks(list, cs.map(calcEntry))];
  const memo = new Map<ExamItem[], Hit[]>();
  const foundIn = (list: ExamItem[]) => (memo.has(list) ? memo.get(list)! : (memo.set(list, [...scan(list, real, origins(CALCS)), ...splitLeaks(list, real)]), memo.get(list)!));

  it("builds both exam sets from the public and the held-out problems", () => {
    expect(sets.frozen.length).toBeGreaterThan(0);
    expect(sets.heldout.length).toBeGreaterThan(0);
  });

  it("nothing a model can read about a catalog entry, a material or a process gives a published exam item away, except the listed coincidences and the entries that answer an item by design", () => {
    const found = foundIn(sets.frozen);
    const byDesign = (h: Hit) => (ANSWERS_BY_DESIGN[h.key.split("::")[0]] ?? []).includes(h.key.split("::")[1]) || (REUSES_GIVENS[h.key.split("::")[0]] ?? []).includes(h.key.split("::")[1]);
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

  it("an example that reuses a published item's givens is listed under its own heading, found, and is neither a coincidence nor by design", () => {
    const found = foundIn(sets.frozen);
    for (const [entry, ids] of Object.entries(REUSES_GIVENS))
      for (const id of ids) {
        expect(found.some((h) => h.key.startsWith(`${entry}::${id}::`)), `${entry} ${id}`).toBe(true);
        expect(ANSWERS_BY_DESIGN[entry] ?? []).not.toContain(id);
        expect(Object.keys(COINCIDENCES).filter((k) => k.startsWith(`${entry}::`))).toEqual([]);
      }
    expect(Object.keys(REUSES_GIVENS)).toEqual(["fatigue.stressRangeFromLifeScaling"]);
    expect(ANSWERS_BY_DESIGN["torsion.solidShaftLimitToYieldTorqueRatio"]).toEqual(["1050-ps8-plastic-torque-ratio"]);
  });

  it("the run the page prints: no unjudged hit, no stale judgement, and the lines are computed from it", () => {
    const run = runIntegrity();
    expect(run.unjudged).toEqual([]);
    expect(run.stale).toEqual([]);
    expect(run.reusesGivens).toEqual(["fatigue.stressRangeFromLifeScaling"]);
    expect(run.lines.join("\n")).toContain("examples that reuse a published item's givens: to be changed: 1 (fatigue.stressRangeFromLifeScaling)");
    expect(run.lines.join("\n")).toContain(`a sentence copying an item whose numbers are all short and without units would not be found: ${run.sentenceMisses.frozen.length} of ${sets.frozen.length} published items`);
    expect(run.sentenceMisses).toEqual(EXPECTED_SENTENCE_MISSES);
    for (const r of run.table) expect(run.lines.join("\n")).toContain(`${r.label}: published ${r.published.found}/${r.published.of}, held-out ${r.heldout.found}/${r.heldout.of}`);
  });

  it("an unjudged hit and a forged or stale judgement are what make the page RED: planted in the lists they show", () => {
    // a published or held-out hit that no list judges is UNJUDGED
    const item = sets.heldout.find((i) => i.id === "322-ps6-inglis-crack-tip")!;
    const ask = item.problem.asks.find((a) => a.answer === 20001) ?? item.problem.asks[0];
    const planted: Entry = { id: "planted.collision", fields: [{ name: "example.expect.x", nums: [{ v: ask.answer, unit: ask.unit }] }] };
    const st = classify("held-out", scan([item], [planted]));
    expect(st.length).toBeGreaterThan(0);
    expect(st.every((h) => h.status === "UNJUDGED")).toBe(true);
    // a judgement whose hit does not occur is stale (the page lists it as RED)
    const forged = { key: "x::y::c::1@z", judgedBy: "lead" as const, on: "2026-12-15", reason: "forged" };
    HELDOUT_JUDGED.push(forged);
    try {
      expect(runIntegrity().stale.join(" ")).toContain("x::y::c::1@z");
    } finally {
      HELDOUT_JUDGED.pop();
    }
  }, 120_000);

  it("the tool descriptions, the looseBecause texts, the design rules and a solver are read as well", () => {
    const px = items.filter((i) => i.id === PX24);
    expect(toolEntries().length).toBeGreaterThan(10);
    expect(knowledgeEntries().length).toBeGreaterThan(10);
    // a tool description that gives an answer away
    const tool = dataEntryForTest("tool:planted", { description: "Try 144 lbf at 0.625 in and 52.5 lbf for the gear pair" });
    expect(scan(px, [tool]).length).toBeGreaterThan(0);
    // a looseBecause text, the reason of a not-finite answer and a seed rule
    const base = CALCS.find((c) => c.id === "snapfit.strainAtRoot")!;
    const loose = { ...base, args: { ...base.args, t: { ...base.args.t, looseBecause: "the gear pair has C 0.625 in, Wt 144 lbf and Wr 52.5 lbf" } } } as CalcDef;
    expect(scan(px, [calcEntry(loose)]).length).toBeGreaterThan(0);
    expect(scan(px, [dataEntryForTest("kb_rule:planted", { id: "r", text: "C 0.625 in, Wt 144 lbf, Wr 52.5 lbf" })]).length).toBeGreaterThan(0);
    // a number in a solver that equals an answer is a hard-coded answer
    const hit = solverLiterals(px, [{ id: "solvers-planted.ts", text: "export const gear = () => ({ Wt: 144.0, other: 3 });" }]);
    expect(hit.map((h) => h.key)).toEqual(["solver:solvers-planted.ts::2007-exam2-gear-pair-px24::hardcoded::144"]);
    expect(hit[0].message).toContain("hard-coded answer");
    expect(solverLiterals(px, [{ id: "clean.ts", text: "const a = 9.81; const b = 25.4;" }])).toEqual([]);
    // the real solvers hold none
    expect(solverLiterals(sets.frozen)).toEqual([]);
  });

  it("a value scaled by a power of 1000 with four or more digits is found when two values of one item meet; a copy rounded to three digits likewise", () => {
    const item = sets.frozen.find((i) => i.problem.asks.filter((a) => a.answer.toPrecision(6).replace(/\.?0+$/, "").replace(".", "").replace(/^0+/, "").length >= 4).length + Object.values(i.problem.givens).filter((g) => typeof g.value === "number" && g.value.toPrecision(6).replace(/\.?0+$/, "").replace(".", "").replace(/^0+/, "").length >= 4).length >= 2)!;
    expect(item).toBeDefined();
    const kinds = Object.fromEntries(PLANT_KINDS.map((k) => [k.id, k]));
    const rounded = scan([item], kinds["full-rounded-3-text"].make(item, []));
    expect(rounded.length).toBeGreaterThan(0);
    const scaledText = scan([item], kinds["full-x1000-no-unit-text"].make(item, []));
    expect(scaledText.length).toBeGreaterThan(0);
  });

  it("the table of planted copies: every kind is computed for both sets, the full copies as written are all found, and the page's numbers are these", () => {
    const table = plantTable(sets);
    expect(table.map((r) => r.kind)).toEqual(PLANT_KINDS.map((k) => k.id));
    expect(table.length).toBe(12);
    const by = (k: string) => table.find((r) => r.kind === k)!;
    expect(by("split-two-entries").published.found + by("split-two-entries").published.missed.length).toBe(sets.frozen.length);
    expect(by("full-digit-changed").heldout.missed).toEqual([]);
    expect(by("full-converted-unit-text").heldout.missed).toEqual([]);
    // what is not found is in the table, not hidden: the unit-less converted copy is the weakest
    expect(by("full-converted-no-unit-text").published.found).toBeLessThan(by("full-as-written-no-unit-text").published.found);
    // the numbers measured in this round, so that a change of the scan shows here
    expect(Object.fromEntries(table.map((r) => [r.kind, [r.published.found, r.heldout.found]]))).toEqual({
      "full-converted-unit-text": [51, 45],
      "answers-converted-unit-text": [36, 38],
      "full-converted-no-unit-text": [9, 8],
      "full-as-written-no-unit-text": [39, 33],
      "full-rounded-3-text": [47, 44],
      "answers-rounded-3-fields": [36, 29],
      "split-two-entries": [54, 45],
      "answers-split-two-fields": [42, 40],
      "full-digit-changed": [54, 45],
      "answers-digit-changed": [32, 28],
      "full-x1000-no-unit-text": [14, 14],
      "full-x1000-fields": [14, 14],
    });
  }, 120_000);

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
      for (const kind of ["answers", "givens"] as const)
        it(`${set}: copies with ${kind} only: the missed items are exactly the expected list`, () => {
          const m = missed(list, kind);
          console.log(`exam-integrity self-test, ${set}, ${kind} only: ${list.length - m.length} of ${list.length} flagged (${((100 * (list.length - m.length)) / list.length).toFixed(1)}%); missed: ${m.join(", ") || "none"}`);
          expect(m).toEqual([...EXPECTED_MISSES[set][kind]].sort());
        });
    }
  });
});
