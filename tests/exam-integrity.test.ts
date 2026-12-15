// The exam must not be answerable from the catalog: calc_describe returns each entry's worked example (arguments,
// expected values and origin text) to the model that sits the exam, so no example may be an exam problem.
//   - an example whose expected value matches one of an exam item's answers (mantissa, 0.15%) AND whose argument matches
//     one of that item's non-round givens (mantissa, 1e-6) is a copy of the item. Powers of ten are ignored so a change
//     of unit cannot hide it. A "round" mantissa (times 4 is a whole number: 1, 1.5, 2, 2.5, ...) carries no information.
//   - no example origin text may contain the id of an exam item.
import { describe, expect, it } from "vitest";
import { buildExam, type ExamItem } from "../benchmark/exam/exam";
import { CALCS, type CalcDef } from "../src/eng/catalog";

const mantissa = (x: number): number => Math.abs(x) / 10 ** Math.floor(Math.log10(Math.abs(x)));
const isRound = (x: number): boolean => Math.abs(mantissa(x) * 4 - Math.round(mantissa(x) * 4)) < 1e-9;
const close = (a: number, b: number, rel: number): boolean => a !== 0 && b !== 0 && Math.abs(mantissa(a) - mantissa(b)) / mantissa(b) <= rel;

/** Every number inside a value, however deeply nested in lists and objects. */
function numbers(v: unknown): number[] {
  if (typeof v === "number") return Number.isFinite(v) ? [v] : [];
  if (Array.isArray(v)) return v.flatMap(numbers);
  if (v && typeof v === "object") return Object.values(v).flatMap(numbers);
  return [];
}

export function examLeaks(items: ExamItem[], calcs: CalcDef[]): string[] {
  const out: string[] = [];
  for (const c of calcs) {
    const args = numbers(c.example.args);
    const expects = Object.values(c.example.expect);
    for (const it of items) {
      if (c.example.origin.includes(it.id)) out.push(`${c.id}: the example origin names exam item ${it.id}`);
      const answers = it.problem.asks.map((a) => a.answer);
      const givens = Object.values(it.problem.givens).map((g) => g.value).filter((v): v is number => typeof v === "number" && v !== 0 && !isRound(v));
      const answerHit = expects.find((e) => answers.some((a) => close(e, a, 0.0015)));
      const givenHit = args.find((x) => givens.some((g) => close(x, g, 1e-6)));
      if (answerHit !== undefined && givenHit !== undefined) out.push(`${c.id}: the example (argument ${givenHit}, expected ${answerHit}) matches exam item ${it.id}`);
    }
  }
  return out;
}

describe("exam integrity", () => {
  const items = buildExam();

  it("builds the exam from the public problems", () => expect(items.length).toBeGreaterThan(0));

  it("no catalog example is an exam item, and no example origin names one", () => {
    expect(examLeaks(items, CALCS)).toEqual([]);
  });

  it("the check finds a planted copy (powers of ten ignored)", () => {
    const it = items.find((i) => Object.values(i.problem.givens).some((g) => typeof g.value === "number" && !isRound(g.value)))!;
    const given = Object.values(it.problem.givens).find((g) => typeof g.value === "number" && !isRound(g.value as number))!.value as number;
    const planted = { id: "planted.copy", args: { x: [{ y: given * 1e-3 }] }, expect: { value: it.problem.asks[0].answer * 1e3 }, tolerance: 1e-3, origin: "hand" };
    expect(examLeaks([it], [{ id: "planted.copy", example: planted } as unknown as CalcDef])).toHaveLength(1);
    expect(examLeaks([it], [{ id: "planted.id", example: { args: {}, expect: {}, origin: `see ${it.id}` } } as unknown as CalcDef])).toHaveLength(1);
  });
});
