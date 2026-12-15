// The scoreboard command (pipeline/scoreboard.ts): it runs, exits 0 when every built board is green, and the figures on
// the page equal the same figures computed directly from the code, the benchmark and the property checks.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { CALCS } from "../src/eng/catalog";
import { buildReport, loadProblems } from "../benchmark/runner";
import { ROOT, computeGrades, countByGrade } from "../benchmark/grades";
import { checkDeclaredProperties, checkDimensionalScaling, checkToolBoundary, checkUnitInvariance } from "../benchmark/properties";
import { BUILT_BOARDS, planBoards, render, type Scoreboard } from "../pipeline/scoreboard";

const run = (...args: string[]) => spawnSync("npx", ["tsx", "pipeline/scoreboard.ts", ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });

let json: Scoreboard;
let page: string;
let jsonStatus: number | null;
let pageStatus: number | null;
beforeAll(() => {
  const a = run("--json");
  jsonStatus = a.status;
  json = JSON.parse(a.stdout);
  const b = run();
  pageStatus = b.status;
  page = b.stdout;
}, 60_000);

describe("scoreboard command", () => {
  it("exits 0 exactly when no built board is red, and prints the same verdict on the page", () => {
    expect(json.red).toEqual([]);
    expect(jsonStatus).toBe(json.red.length ? 1 : 0);
    expect(pageStatus).toBe(0);
    expect(page).toContain("GREEN");
  });

  it("benchmark figures equal the runner's", () => {
    const report = buildReport(loadProblems([join(ROOT, "benchmark", "problems"), join(ROOT, "benchmark", "private")], ROOT));
    expect(json.benchmark.totals).toEqual(report.totals);
    expect(json.benchmark.sections.map((s) => [s.id, s.problems, s.passed, s.failed, s.keySuspect, s.publishedPassed])).toEqual(report.sections.map((s) => [s.id, s.problems, s.passed, s.failed, s.keySuspect, s.publishedPassed]));
    for (const s of report.sections) expect(page).toContain(`${s.id}. ${s.name}`);
    for (const k of report.keySuspect) expect(page).toContain(k.id);
  });

  it("closed-form figures equal the table and the functions", () => {
    const g = computeGrades();
    const cases = (JSON.parse(readFileSync(join(ROOT, "benchmark", "reference", "closed-form.json"), "utf8")) as { cases: unknown[] }).cases.length;
    expect(json.closedForm.cases).toBe(cases);
    expect(json.closedForm.covered).toBe(g.closedForm.covered);
    expect(json.closedForm.agreeing).toBe(g.closedForm.agreeing);
    expect(page).toContain(`cases ${cases}`);
  });

  it("grade counts equal the derived grades", () => {
    const g = computeGrades();
    expect(json.grades.calculations).toEqual({ total: CALCS.length, byGrade: countByGrade(g.calculations) });
    expect(json.grades.solvers.byGrade).toEqual(countByGrade(g.solvers));
    expect(json.grades.seedRules.byGrade).toEqual(countByGrade(g.seedRules));
    expect(json.grades.reviewRules.byGrade).toEqual(countByGrade(g.reviewRules));
    expect(json.grades.checks.total).toBe(g.checks.total);
    expect(json.grades.inconsistencies).toEqual(g.inconsistencies);
    expect(page).toContain("No rule is above V0 until its threshold is confirmed against two sources");
  });

  it("property figures equal the checks'", async () => {
    const [p1, p2, p3, p4] = [await checkUnitInvariance(), checkDimensionalScaling(), checkDeclaredProperties(), checkToolBoundary()];
    expect(json.properties.P1).toMatchObject({ tested: p1.tested, failing: p1.failures.length });
    expect(json.properties.P2).toMatchObject({ tested: p2.tested, failing: p2.failures.length });
    expect(json.properties.P2.exempt).toEqual(Object.fromEntries(Object.entries(p2.exempt).map(([k, v]) => [k, v.length])));
    expect(json.properties.P3).toMatchObject({ entries: p3.entries, statements: p3.statements, failing: p3.failures.length });
    expect(json.properties.P4).toMatchObject({ probes: p4.probes, errors: p4.errors, finite: p4.finite, failing: p4.failures.length });
  });

  it("lists every other board of the plan as not built, and builds only the ones it says", () => {
    const boards = planBoards();
    expect(json.notBuilt.map((b) => b.number)).toEqual(boards.filter((b) => !(b.number in BUILT_BOARDS)).map((b) => b.number));
    expect(page.match(/: not built/g)?.length).toBe(json.notBuilt.length);
    expect(json.notBuilt.length + Object.keys(BUILT_BOARDS).length).toBe(boards.length);
  });

  it("a red board gives a RED page and names the failure", () => {
    const red: Scoreboard = { ...json, red: ["properties P2: 1 failure(s)"], properties: { ...json.properties, P2: { ...json.properties.P2, failing: 1, failures: [{ id: "x.y", message: "P2: planted" }] } } };
    const text = render(red);
    expect(text).toContain("RED");
    expect(text).toContain("x.y: P2: planted");
    expect(text).not.toContain("GREEN");
  });

  it("carries no model names or personal details", () => {
    expect(page).not.toMatch(/claude|anthropic|opus|sonnet|haiku|@[a-z]+\.[a-z]+|\/home\//i);
  });
});
