// Second-author examples: independent worked examples for calculations that no published key checks. Authors saw only each entry's
// interface (id, title, summary, arguments, results), never its code or its first example, and derived the cases from first principles
// (benchmark/reference/second-examples/{A,B,C,D}/derive.py writes examples.json; the files are copied byte for byte and never edited).
// Each case is run through the catalog in this process and each expected result compared at the case's own relative tolerance.
// A case that differs, or is refused, is listed in RULINGS with the lead's ruling; anything else that differs is a difference.
// No grade is raised by a second example: it is reported beside the grade (secondExample).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCalc } from "../../src/eng/catalog";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "second-examples");
export const SECOND_FILES = ["A/derive.py", "A/examples.json", "A/left-out.json", "B/derive.py", "B/examples.json", "B/left-out.json", "C/derive.py", "C/examples.json", "C/left-out.json", "D/derive.py", "D/examples.json", "D/left-out.json"].map((f) => join("benchmark", "reference", "second-examples", f));

export interface SecondCase {
  group: "A" | "B" | "C" | "D";
  id: string;
  case: string;
  args: Record<string, unknown>;
  expect: Record<string, number | null>;
  tolerance: number;
  summaryCheck: string;
}
export interface Ruling {
  /** The lead's ruling, in words. */
  ruling: string;
  /** The author's result name -> the result name the catalog now has. */
  map?: Record<string, string>;
  /** The case is expected to be refused by the function. */
  refused?: true;
  /**
   * The author took a section constant from the rounded value the description stated (rounded) where the catalog uses the exact one (exact,
   * written out here again, not read from the catalog). The plain run must give, for each result named in `power`, the author's value times
   * (rounded / exact) ^ power, at the case's tolerance: the result is proportional to the constant (power 1), to its inverse (-1) or to its
   * square root (0.5). A result not named there must agree with the author's value as it stands.
   */
  rounding?: { rounded: number; exact: number; power: Record<string, number> };
}

const LEAD = "Lead's ruling (round 6, part C)";
const IT_TWO = "fits.gradeForTolerance now returns two results, no `value`: `required` (the coarsest IT grade whose tolerance is at most the band: what a process must hold) and `containing` (the finest grade whose tolerance is at least the band: the class the band falls in). The author's `value` is mapped to the one the case asks";
const C4 = `${LEAD} C4: the catalog now uses the exact section constants 4(4 ln 2 - 2.5) = 1.090355 and (8/27)(1.5 + ln 4) = 0.855198; the author took the rounded 1.09 and 0.86 that the argument description stated (the Bayer guide's values). The plain run must give the author's value times (rounded/exact)^p of the result, so the difference is the rounding only`;
// Exact constants, worked here independently of the catalog: thickness taper 4(4 ln 2 - 2.5) = 4 * 0.27258872 = 1.0903549; width taper (8/27)(1.5 + ln 4) = 0.2962963 * 2.8862944 = 0.8551983.
const EXACT_T = 4 * (4 * Math.LN2 - 2.5);
const EXACT_W = (8 / 27) * (1.5 + Math.log(4));
// Thickness taper, rounded 1.09: r = 1.09 / 1.0903549 = 0.99967452. Strain is proportional to the constant (author's value x r: 0.0073228068 x r = 0.0073204234),
// the thickness that gives a strain to its inverse (9.1488787 / r = 9.1518574), the force, deflection-linked results and the strain ratio to the constant.
const TT = { rounded: 1.09, exact: EXACT_T };
// Width taper, rounded 0.86: r = 0.86 / 0.8551983 = 1.00561469. Strain (author's 0.0085859458 x r = 0.0086341532) is proportional to the constant;
// the least length (9.3505570 x sqrt(r) = 9.3767705) to its square root.
const TW = { rounded: 0.86, exact: EXACT_W };
export const RULINGS: Record<string, Ruling> = {
  "snapfit.strainAtRoot::taper-thickness option": { ruling: C4, rounding: { ...TT, power: { value: 1 } } },
  "snapfit.strainAtRoot::taper-width option with Q": { ruling: C4, rounding: { ...TW, power: { value: 1 } } },
  "snapfit.thicknessForStrain::taper-thickness with Q": { ruling: C4, rounding: { ...TT, power: { value: -1 } } },
  "snapfit.minLengthForStrain::taper-width option": { ruling: C4, rounding: { ...TW, power: { value: 0.5 } } },
  // C: the constant itself, 1.09 against 1.0903549: the plain run gives author's x (1/r) = 1.09 x 1.00032559 = 1.0903549; strain, P, W and the strain ratio x r;
  // the least length x sqrt(r) (11.1905924 x 0.99983724 = 11.1887711); the greatest thickness x (1/r) (11.9588571 x 1.00032559 = 11.9627508).
  "snapfit.analyzeSnap::taper-thickness, permanent self-locking hook (return 85 deg)": { ruling: C4, rounding: { ...TT, power: { C: -1, strain: 1, P: 1, W: 1, strainRatio: 1, minLength: 0.5, maxThickness: -1 } } },
  "fits.gradeForTolerance::engineering reading (IT <= available)": { ruling: `${LEAD} C1: ${IT_TWO}; this case is the engineering reading (IT <= available): value -> required (IT7, 25 um <= 30 um at 40 mm).`, map: { value: "required" } },
  "fits.gradeForTolerance::summary reading (IT >= wanted)": { ruling: `${LEAD} C1: ${IT_TWO}; this case is the summary reading (IT >= wanted): value -> containing (IT8, 39 um, the class 30 um falls in at 40 mm).`, map: { value: "containing" } },
  "fits.gradeForTolerance::tolerance equals IT7 exactly": { ruling: `${LEAD} C1: ${IT_TWO}; a band equal to a table value (25 um at 40 mm) gives 7 in both readings: value -> containing (required is 7 as well).`, map: { value: "containing" } },
  "endurance.sizeFactor::below 2.79 mm": { ruling: `${LEAD} C2: the function is right and the summary was wrong: the correlation has no data below 2.79 mm (nor above 254 mm), so d = 2.2 mm is refused; the author's 1 is not expected.`, refused: true },
};

type Raw = Omit<SecondCase, "group">;
export function loadSecondCases(): SecondCase[] {
  return (["A", "B", "C", "D"] as const).flatMap((g) => (JSON.parse(readFileSync(join(DIR, g, "examples.json"), "utf8")) as Raw[]).map((c) => ({ ...c, group: g })));
}
export function loadLeftOut(): { id: string; reason: string; group: "A" | "B" | "C" | "D" }[] {
  return (["A", "B", "C", "D"] as const).flatMap((g) => (JSON.parse(readFileSync(join(DIR, g, "left-out.json"), "utf8")) as { id: string; reason: string }[]).map((x) => ({ ...x, group: g })));
}

export type CaseStatus = "agrees" | "ruled" | "differs";
export interface CaseOutcome {
  key: string;
  id: string;
  group: "A" | "B" | "C" | "D";
  status: CaseStatus;
  /** Expected results the run produced a number for and that were compared (after any mapping). */
  compared: number;
  /** Compared and within the case's tolerance without a ruling. */
  agree: number;
  /** Compared with the help of a ruling (a renamed result, or the section constants the author took). */
  ruled: number;
  /** 1 when the case is refused by the function as the ruling expects (nothing is compared). */
  refused: number;
  detail: string[];
}

const relErr = (got: number, want: number) => (want === 0 ? Math.abs(got) : Math.abs(got - want) / Math.abs(want));

function evaluate(c: SecondCase, ruling: Ruling | undefined): CaseOutcome {
  const key = `${c.id}::${c.case}`;
  const out: CaseOutcome = { key, id: c.id, group: c.group, status: "agrees", compared: 0, agree: 0, ruled: 0, refused: 0, detail: [] };
  let results: Record<string, unknown> | null = null;
  let refusal = "";
  try {
    results = Object.fromEntries(Object.entries(runCalc(c.id, c.args).results).map(([k, v]) => [k, v.value]));
  } catch (e) {
    refusal = (e as Error).message.split("\n")[0];
  }
  if (results === null) {
    if (ruling?.refused) return { ...out, status: "ruled", refused: 1, detail: [] };
    return { ...out, status: "differs", detail: [`refused: ${refusal}`] };
  }
  if (ruling?.refused) return { ...out, status: "differs", detail: ["the ruling expects a refusal and the function answers"] };
  for (const [name, want] of Object.entries(c.expect)) {
    const mapped = ruling?.map?.[name];
    const got = results[mapped ?? name];
    // The author expects the result to be absent (null): a helix-free cut has no axial force, a case without a spindle rating no power available.
    // The function agrees when it gives no number either; a number where the author has none is a difference.
    if (want === null) {
      out.compared++;
      if (got === null || got === undefined) out.agree++;
      else out.detail.push(`${name}: got ${String(got)}, the author expects no value (null)`);
      continue;
    }
    if (typeof got !== "number") {
      out.detail.push(`${name}${mapped ? ` (as ${mapped})` : ""}: ${got === undefined ? "no such result" : `not a number (${String(got)})`}`);
      continue;
    }
    out.compared++;
    const power = ruling?.rounding?.power[name];
    if (mapped) {
      // a renamed result needs the ruling to be found at all
      if (relErr(got, want) <= c.tolerance) out.ruled++;
      else out.detail.push(`${name} (as ${mapped}): got ${got}, expected ${want} (tolerance ${c.tolerance})`);
    } else if (relErr(got, want) <= c.tolerance) out.agree++;
    else if (power !== undefined && ruling?.rounding) {
      // the plain run must give exactly what the stated cause gives: the author's value times (rounded / exact) ^ power
      const expected = want * Math.pow(ruling.rounding.rounded / ruling.rounding.exact, power);
      if (relErr(got, expected) <= c.tolerance) out.ruled++;
      else out.detail.push(`${name}: got ${got}; the author's ${want} with the rounded constant would be ${expected} (tolerance ${c.tolerance})`);
    } else out.detail.push(`${name}: got ${got}, expected ${want} (tolerance ${c.tolerance})`);
  }
  return { ...out, status: out.detail.length ? "differs" : out.ruled > 0 ? "ruled" : "agrees" };
}

export function runSecondCase(c: SecondCase): CaseOutcome {
  const ruling = RULINGS[`${c.id}::${c.case}`];
  const out = evaluate(c, ruling);
  if (ruling && !ruling.refused && out.status === "agrees") return { ...out, status: "differs", detail: ["a ruling is listed but the case agrees without it"] };
  return out;
}

export interface SecondReport {
  cases: CaseOutcome[];
  calculations: number;
  compared: number;
  agree: number;
  ruled: number;
  refused: number;
  differing: CaseOutcome[];
  byEntry: Record<string, "agrees" | "ruled" | "differs">;
  leftOut: string[];
}

export function secondExampleReport(): SecondReport {
  const cases = loadSecondCases().map(runSecondCase);
  const byEntry: SecondReport["byEntry"] = {};
  for (const c of cases) {
    const was = byEntry[c.id];
    byEntry[c.id] = c.status === "differs" || was === "differs" ? "differs" : c.status === "ruled" || was === "ruled" ? "ruled" : "agrees";
  }
  return {
    cases,
    calculations: Object.keys(byEntry).length,
    compared: cases.reduce((a, c) => a + c.compared, 0),
    agree: cases.reduce((a, c) => a + c.agree, 0),
    ruled: cases.reduce((a, c) => a + c.ruled, 0),
    refused: cases.reduce((a, c) => a + c.refused, 0),
    differing: cases.filter((c) => c.status === "differs"),
    byEntry,
    leftOut: loadLeftOut().map((x) => x.id),
  };
}

let memo: SecondReport | undefined;
/** The report, run once per process (about a hundred and fifty small calculations). */
export const secondExamples = (): SecondReport => (memo ??= secondExampleReport());
export type SecondExample = "agrees" | "ruled" | "differs" | "none";
export const secondExampleOf = (id: string): SecondExample => secondExamples().byEntry[id] ?? "none";
