// Grades derived from the code, the benchmark and the tests (benchmark/grades.ts, benchmark/callmap.ts): the catalog's
// `keyed` field, the verification lists and the call map must agree. Nothing here is a typed-in count.
import { describe, expect, it } from "vitest";
import { CALCS } from "../src/eng/catalog";
import { analyzeSolvers, buildCallMap, engFunctionNames } from "../benchmark/callmap";
import { NOT_EXTERNALLY_VERIFIED, PARTLY_VERIFIED_NAMES, RULE_TEST_FILES, computeGrades, countByGrade, nameOf, reviewRuleIds } from "../benchmark/grades";
import { COVERED } from "../benchmark/reference/covered";
import { SOLVERS } from "../benchmark/solvers";
import { SEED_RULES } from "../knowledge/seed-search";

const g = computeGrades();
const grade = (id: string) => g.calculations.find((c) => c.id === id)!;

describe("call map", () => {
  it("knows every exported function of src/eng and every solver of the registry", () => {
    expect(Object.keys(g.callmap.engFunctions).sort()).toEqual(engFunctionNames());
    expect(Object.keys(g.callmap.solverFunctions).sort()).toEqual(Object.keys(SOLVERS).sort());
  });

  it("follows calls from one function to another and from a composite solver to its parts", () => {
    // squareVersusCircleShaft (torsion.ts) calls noncircularTorsionalStiffness; snapfitDesign chains three snapfit functions
    expect(g.callmap.solverFunctions.squareVersusCircleShaft).toContain("noncircularTorsionalStiffness");
    expect(g.callmap.solverFunctions.snapfitDesign).toEqual(expect.arrayContaining(["thicknessForStrain", "deflectionForce", "axialForce"]));
    // a module imported as a namespace names no function: the drive solver for the chain tension does not reach powerFromTorqueAndSpeed
    expect(g.callmap.solverFunctions.slopeDriveChainTension).not.toContain("powerFromTorqueAndSpeed");
  });

  it("lists, for every function, only problems whose solver reaches it", () => {
    for (const [fn, ps] of Object.entries(g.callmap.problemsByFunction)) for (const p of ps) expect(g.callmap.solverFunctions[p.solver], `${fn} / ${p.id}`).toContain(fn);
  });

  it("gives every problem with a solver to at least one function or to none, and statuses agree with the runner", () => {
    const status = new Map(g.report.results.map((r) => [r.id, r.status]));
    for (const ps of Object.values(g.callmap.problemsByFunction))
      for (const p of ps) expect(p.status === "pass" ? "pass" : p.status === "fail" ? "fail" : p.status === "suspect" ? "keySuspect" : "notCovered").toBe(status.get(p.id));
  });

  it("is rebuilt from the same inputs to the same result", () => {
    const again = buildCallMap(g.loaded, g.report, analyzeSolvers());
    expect(again).toEqual(g.callmap);
  });

  it("covers the closed-form cases too: every covered case names at least one function", () => {
    for (const id of Object.keys(COVERED)) expect(g.callmap.caseFunctions[id]?.length, id).toBeGreaterThan(0);
  });
});

describe("grades of the calculations", () => {
  it("the catalog's keyed field says published exactly when the derived grade is V2", () => {
    const wrong = CALCS.filter((c) => (c.keyed === "published") !== (grade(c.id).grade === "V2")).map((c) => `${c.id}: keyed ${c.keyed}, derived ${grade(c.id).grade}`);
    expect(wrong).toEqual([]);
  });

  it("V2 rests on passing published-key problems; V1 on a reproduced example or an agreeing closed-form case; PARTLY_VERIFIED is V1 with its note", () => {
    for (const c of g.calculations) {
      expect(c.grade, c.id).not.toBe("V0");
      expect(c.evidence.length, c.id).toBeGreaterThan(0);
      if (c.grade === "V2") for (const id of c.evidence) expect(g.report.results.find((r) => r.id === id), `${c.id}: ${id}`).toMatchObject({ status: "pass", keyOrigin: "published" });
      else expect(c.evidence.some((e) => e.startsWith("catalog example reproduces") || e.startsWith("closed-form"))).toBe(true);
    }
    for (const name of PARTLY_VERIFIED_NAMES) for (const c of CALCS.filter((x) => nameOf(x.id) === name)) expect(grade(c.id)).toMatchObject({ grade: "V1", evidence: expect.arrayContaining([expect.stringContaining("partly keyed")]) });
  });

  it("counts per grade add up to the catalog size", () => {
    const by = countByGrade(g.calculations);
    expect(Object.values(by).reduce((a, b) => a + b, 0)).toBe(CALCS.length);
  });
});

describe("the verification lists", () => {
  it("every exported function of src/eng is in exactly one of derived V2, NOT_EXTERNALLY_VERIFIED, PARTLY_VERIFIED, EXCLUDED", () => {
    expect(g.inconsistencies).toEqual([]);
    for (const f of g.functions) expect(f.classes, f.fn).toHaveLength(1);
  });

  it("no list names a function twice, one that does not exist, or one a published key already verifies", () => {
    expect(new Set(NOT_EXTERNALLY_VERIFIED).size).toBe(NOT_EXTERNALLY_VERIFIED.length);
    for (const n of [...NOT_EXTERNALLY_VERIFIED, ...PARTLY_VERIFIED_NAMES]) expect(g.callmap.engFunctions, n).toHaveProperty(n);
    for (const n of NOT_EXTERNALLY_VERIFIED) expect(g.callmap.problemsByFunction[n].some((p) => p.status === "pass" && p.keyOrigin === "published"), `${n} is verified by a published key but listed as not`).toBe(false);
  });
});

describe("grades of rules and checks", () => {
  it("a seed rule's grade follows its status, and a seed is V0", () => {
    expect(g.seedRules).toHaveLength(SEED_RULES.length);
    for (const r of g.seedRules) {
      const status = SEED_RULES.find((s) => s.id === r.id)!.status ?? "seed";
      expect(r.grade, r.id).toBe(status === "verified" ? "V2" : "V0");
    }
    expect(g.seedRules.filter((r) => r.grade !== "V0")).toEqual([]);
  });

  it("a review rule is V1 exactly when a test file names its id, and every review rule is a seed rule", () => {
    expect(g.reviewRules.map((r) => r.id)).toEqual(reviewRuleIds());
    for (const r of g.reviewRules) {
      expect(SEED_RULES.some((s) => s.id === r.id), r.id).toBe(true);
      expect(r.grade === "V1", r.id).toBe(r.evidence.some((e) => RULE_TEST_FILES.some((f) => e.includes(f))));
    }
  });

  it("every manufacturing capability value is V0 until verified against a named source", () => {
    expect(g.checks.total).toBe(g.checks.byGrade.V0 + g.checks.byGrade.V1);
    expect(g.checks.byGrade.V1).toBe(g.checks.verified);
  });

  it("a solver is V2 only when a passing published-key problem uses it", () => {
    for (const s of g.solvers) if (s.grade === "V2") for (const id of s.evidence) expect(g.report.results.find((r) => r.id === id)).toMatchObject({ status: "pass", keyOrigin: "published" });
  });
});

describe("closed-form table in the grades", () => {
  it("every covered case agrees with its function", () => {
    expect(g.closedForm.disagreements).toEqual([]);
    expect(g.closedForm.covered).toBe(Object.keys(COVERED).length);
    expect(g.closedForm.agreeing).toBe(g.closedForm.covered);
  });
});
