// Second-author examples: independent worked examples for calculations that no published key checks. Authors saw only each entry's
// interface (id, title, summary, arguments, results), never its code or its first example, and derived the cases from first principles
// (benchmark/reference/second-examples/{A,B,C}/derive.py writes examples.json; the files are copied byte for byte and never edited).
// Each case is run through the catalog in this process and each expected result compared at the case's own relative tolerance.
// A case that differs, or is refused, is listed in RULINGS with the lead's ruling; anything else that differs is a difference.
// No grade is raised by a second example: it is reported beside the grade (secondExample).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCalc } from "../../src/eng/catalog";
import { SECTION_C, type Section } from "../../src/eng/snapfit";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "second-examples");
export const SECOND_FILES = ["A/derive.py", "A/examples.json", "A/left-out.json", "B/derive.py", "B/examples.json", "B/left-out.json", "C/derive.py", "C/examples.json", "C/left-out.json"].map((f) => join("benchmark", "reference", "second-examples", f));

export interface SecondCase {
  group: "A" | "B" | "C";
  id: string;
  case: string;
  args: Record<string, unknown>;
  expect: Record<string, number>;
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
  /** The author took these section constants from the rounded values the description stated; the case agrees when the catalog runs with them (and only then). */
  roundedSectionC?: Partial<Record<Section, number>>;
}

const LEAD = "Lead's ruling (round 6, part C)";
const IT_TWO = "fits.gradeForTolerance now returns two results, no `value`: `required` (the coarsest IT grade whose tolerance is at most the band: what a process must hold) and `containing` (the finest grade whose tolerance is at least the band: the class the band falls in). The author's `value` is mapped to the one the case asks";
const C4 = `${LEAD} C4: the catalog now uses the exact section constants 4(4 ln 2 - 2.5) = 1.090355 and (8/27)(1.5 + ln 4) = 0.855198; the author took the rounded 1.09 and 0.86 that the argument description stated (the Bayer guide's values). The case agrees with the catalog run on those rounded constants, so the difference is the rounding only`;
const ROUND = { "taper-thickness": 1.09, "taper-width": 0.86 };
export const RULINGS: Record<string, Ruling> = {
  "snapfit.strainAtRoot::taper-thickness option": { ruling: C4, roundedSectionC: ROUND },
  "snapfit.strainAtRoot::taper-width option with Q": { ruling: C4, roundedSectionC: ROUND },
  "snapfit.thicknessForStrain::taper-thickness with Q": { ruling: C4, roundedSectionC: ROUND },
  "snapfit.minLengthForStrain::taper-width option": { ruling: C4, roundedSectionC: ROUND },
  "snapfit.analyzeSnap::taper-thickness, permanent self-locking hook (return 85 deg)": { ruling: C4, roundedSectionC: ROUND },
  "fits.gradeForTolerance::engineering reading (IT <= available)": { ruling: `${LEAD} C1: ${IT_TWO}; this case is the engineering reading (IT <= available): value -> required (IT7, 25 um <= 30 um at 40 mm).`, map: { value: "required" } },
  "fits.gradeForTolerance::summary reading (IT >= wanted)": { ruling: `${LEAD} C1: ${IT_TWO}; this case is the summary reading (IT >= wanted): value -> containing (IT8, 39 um, the class 30 um falls in at 40 mm).`, map: { value: "containing" } },
  "fits.gradeForTolerance::tolerance equals IT7 exactly": { ruling: `${LEAD} C1: ${IT_TWO}; a band equal to a table value (25 um at 40 mm) gives 7 in both readings: value -> containing (required is 7 as well).`, map: { value: "containing" } },
  "endurance.sizeFactor::below 2.79 mm": { ruling: `${LEAD} C2: the function is right and the summary was wrong: the correlation has no data below 2.79 mm (nor above 254 mm), so d = 2.2 mm is refused; the author's 1 is not expected.`, refused: true },
};

type Raw = Omit<SecondCase, "group">;
export function loadSecondCases(): SecondCase[] {
  return (["A", "B", "C"] as const).flatMap((g) => (JSON.parse(readFileSync(join(DIR, g, "examples.json"), "utf8")) as Raw[]).map((c) => ({ ...c, group: g })));
}
export function loadLeftOut(): { id: string; reason: string; group: "A" | "B" | "C" }[] {
  return (["A", "B", "C"] as const).flatMap((g) => (JSON.parse(readFileSync(join(DIR, g, "left-out.json"), "utf8")) as { id: string; reason: string }[]).map((x) => ({ ...x, group: g })));
}

export type CaseStatus = "agrees" | "ruled" | "differs";
export interface CaseOutcome {
  key: string;
  id: string;
  group: "A" | "B" | "C";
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

function evaluate(c: SecondCase, ruling: Ruling | undefined, rounded: boolean): CaseOutcome {
  const key = `${c.id}::${c.case}`;
  const out: CaseOutcome = { key, id: c.id, group: c.group, status: "agrees", compared: 0, agree: 0, ruled: 0, refused: 0, detail: [] };
  let results: Record<string, unknown> | null = null;
  let refusal = "";
  const saved = { ...SECTION_C };
  try {
    if (rounded) Object.assign(SECTION_C, ruling!.roundedSectionC);
    results = Object.fromEntries(Object.entries(runCalc(c.id, c.args).results).map(([k, v]) => [k, v.value]));
  } catch (e) {
    refusal = (e as Error).message.split("\n")[0];
  } finally {
    Object.assign(SECTION_C, saved);
  }
  if (results === null) {
    if (ruling?.refused) return { ...out, status: "ruled", refused: 1, detail: [] };
    return { ...out, status: "differs", detail: [`refused: ${refusal}`] };
  }
  if (ruling?.refused) return { ...out, status: "differs", detail: ["the ruling expects a refusal and the function answers"] };
  for (const [name, want] of Object.entries(c.expect)) {
    const mapped = ruling?.map?.[name];
    const got = results[mapped ?? name];
    if (typeof got !== "number") {
      out.detail.push(`${name}${mapped ? ` (as ${mapped})` : ""}: ${got === undefined ? "no such result" : `not a number (${String(got)})`}`);
      continue;
    }
    out.compared++;
    if (relErr(got, want) <= c.tolerance) {
      if (mapped || rounded) out.ruled++;
      else out.agree++;
    } else out.detail.push(`${name}: got ${got}, expected ${want} (tolerance ${c.tolerance})`);
  }
  return { ...out, status: out.detail.length ? "differs" : out.ruled > 0 ? "ruled" : "agrees" };
}

export function runSecondCase(c: SecondCase): CaseOutcome {
  const ruling = RULINGS[`${c.id}::${c.case}`];
  if (ruling?.roundedSectionC) {
    // the plain run must differ (the ruling is still needed), the run on the rounded constants must agree
    const plain = evaluate(c, undefined, false);
    const rounded = evaluate(c, ruling, true);
    if (plain.status === "agrees") return { ...plain, detail: ["a ruling is listed but the case agrees without it"], status: "differs" };
    return rounded.status === "differs" ? { ...rounded, detail: ["also differs on the rounded constants: " + rounded.detail.join("; ")] } : { ...rounded, ruled: rounded.compared, agree: 0 };
  }
  const out = evaluate(c, ruling, false);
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
