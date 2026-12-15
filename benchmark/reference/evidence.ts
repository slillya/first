// Grades of the catalog results from the stored mutation evidence (benchmark/reference/mutation.json, made by benchmark/mutation.ts).
// V2 is granted by this evidence only: a catalog result is V2 when it is a direct image of a function field (or of a whole function that
// returns a plain number) that published-key problems check in both directions. Nothing else, no call map and no list, grants it.
import { CALCS, runCalc, type CalcDef } from "../../src/eng/catalog";
import { secondExampleOf, type SecondExample } from "./second";
import { FACTOR, currentInputsHash, killedBothWays, type Evidence, type Unit } from "../mutation";

export type ResultGradeName = "V0" | "V1" | "V2";
export interface ResultGrade {
  grade: ResultGradeName;
  /** "function" or "function.field" whose published-key check makes the result V2. */
  via?: string;
  /** The published-key problems that check the `via` unit (a kill in either direction), by id; present when the grade is V2. */
  problems?: string[];
  /** A key-checked function that feeds this result without being the entry's own function (a note only; it never raises the grade). */
  helper?: string;
  /** Same measured link, checked by problems with a plan-reference or original key only. */
  refVia?: string;
}
export interface EntryGrade {
  id: string;
  /** The lowest grade of the numeric results; V1 when the example reproduces and V0 when it does not. */
  grade: ResultGradeName;
  results: Record<string, ResultGrade>;
  /** Results with no number to mutate (text, flags) are not graded. */
  ungraded: string[];
  derivedKeyed: "published" | "plan-reference" | "none";
  /** A second, independently derived example (benchmark/reference/second-examples): agrees, ruled (at least one case needed a ruling), differs (a case differs with no ruling), none. It raises no grade. */
  secondExample: SecondExample;
}

export const STALE_MESSAGE = "mutation evidence is stale: run npm run mutation and commit benchmark/reference/mutation.json";
export const MISSING_MESSAGE = "mutation evidence is missing: run npm run mutation and commit benchmark/reference/mutation.json";

/** The message when the stored evidence cannot be used, or undefined when it is fresh. */
export function evidenceProblem(ev: Evidence | undefined, hash: () => string = currentInputsHash): string | undefined {
  if (!ev) return MISSING_MESSAGE;
  return ev.inputsHash === hash() ? undefined : STALE_MESSAGE;
}

/** Whether the example of an entry reproduces its expected values; the first difference otherwise. */
export function exampleReproduces(c: CalcDef): string | null {
  try {
    const r = runCalc(c.id, c.example.args);
    for (const [name, want] of Object.entries(c.example.expect)) {
      const got = r.results[name]?.value;
      if (typeof got !== "number") return `result ${name} is not a number`;
      const err = want === 0 ? Math.abs(got) : Math.abs(got - want) / Math.abs(want);
      if (!(err <= c.example.tolerance)) return `${name}: got ${got}, expected ${want}`;
    }
    return null;
  } catch (e) {
    return (e as Error).message.split("\n")[0];
  }
}

const near = (x: unknown, f: number) => typeof x === "number" && Math.abs(x / f - 1) <= 1e-6;
const hasNumber = (v: unknown): boolean => (typeof v === "number" ? true : Array.isArray(v) ? v.some(hasNumber) : v !== null && typeof v === "object" ? Object.values(v).some(hasNumber) : false);

/**
 * The grade of every result of every entry. `evidence` undefined (or stale, which the caller decides) gives no V2 at all.
 * A function field counts as key-checked when published-key problems fail under its 1.07 mutant in both directions; a
 * result is its direct image when the catalog result changes by the factor itself, both directions (within 1e-6).
 */
export function gradeEntries(evidence: Evidence | undefined, calcs: CalcDef[] = CALCS): EntryGrade[] {
  const images = new Map<string, { via: string; keyed: boolean; ref: boolean; ids: string[] }[]>();
  const helpers = new Map<string, string[]>();
  if (evidence) {
    for (const [fn, e] of Object.entries(evidence.functions)) {
      const units: [string, Unit][] = e.shape === "record" ? Object.entries(e.fields).map(([k, u]) => [`${fn}.${k}`, u]) : [[fn, e.whole]];
      for (const [name, u] of units)
        for (const [key, r] of Object.entries(u.catalog))
          if (near(r.up, FACTOR) && near(r.down, 1 / FACTOR)) {
            // Only a mutant of the entry's own function grades the entry; the function of an entry <module>.<fn> is fn.
            if (key.split(".")[1] === fn) images.set(key, [...(images.get(key) ?? []), { via: name, keyed: killedBothWays(u), ref: u.refUp.length > 0 && u.refDown.length > 0, ids: [...new Set([...u.up, ...u.down])].sort() }]);
            else if (killedBothWays(u)) helpers.set(key, [...(helpers.get(key) ?? []), name]);
          }
    }
  }
  return calcs.map((c) => {
    const reproduces = exampleReproduces(c) === null;
    let values: Record<string, unknown> = {};
    try {
      values = Object.fromEntries(Object.entries(runCalc(c.id, c.example.args).results).map(([k, v]) => [k, v.value]));
    } catch {
      /* the example does not run: every result is V0 */
    }
    const results: Record<string, ResultGrade> = {};
    const ungraded: string[] = [];
    for (const name of Object.keys(c.results)) {
      if (!hasNumber(values[name])) {
        ungraded.push(name);
        continue;
      }
      const im = images.get(`${c.id}.${name}`) ?? [];
      const v2 = im.find((i) => i.keyed);
      const ref = im.find((i) => i.ref);
      results[name] = { grade: v2 ? "V2" : reproduces ? "V1" : "V0", ...(v2 ? { via: v2.via, problems: v2.ids } : {}), ...(ref ? { refVia: ref.via } : {}), ...(!v2 && helpers.has(`${c.id}.${name}`) ? { helper: helpers.get(`${c.id}.${name}`)!.join(", ") } : {}) };
    }
    const gs = Object.values(results).map((r) => r.grade);
    const grade: ResultGradeName = gs.length === 0 ? (reproduces ? "V1" : "V0") : gs.includes("V0") ? "V0" : gs.includes("V1") ? "V1" : "V2";
    const derivedKeyed = gs.includes("V2") ? "published" : Object.values(results).some((r) => r.refVia) ? "plan-reference" : "none";
    return { id: c.id, grade, results, ungraded, derivedKeyed, secondExample: secondExampleOf(c.id) };
  });
}

/**
 * For calc_describe and calc_list: the grade of each result, only when the results of an entry differ. `evidence` is what
 * verifiedEvidence() returned (undefined when it could not be verified: every result is then V1 and nothing differs).
 */
export function describeGrades(id: string, evidence: Evidence | undefined): Record<string, ResultGradeName> | undefined {
  const c = CALCS.find((x) => x.id === id);
  if (!c || !evidence) return undefined;
  const g = gradeEntries(evidence, [c])[0];
  const names = Object.keys(g.results);
  return new Set(names.map((n) => g.results[n].grade)).size > 1 ? Object.fromEntries(names.map((n) => [n, g.results[n].grade])) : undefined;
}
