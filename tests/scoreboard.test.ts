// The scoreboard command (pipeline/scoreboard.ts): it runs, exits 0 when every built board is green, and the figures on
// the page equal the same figures computed directly from the code, the benchmark and the property checks.
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runIntegrity } from "../benchmark/reference/integrity-scan";
import { beforeAll, describe, expect, it } from "vitest";
import { CALCS } from "../src/eng/catalog";
import { buildReport, loadProblems } from "../benchmark/runner";
import { ROOT, closedFormSummary, computeGrades, countByGrade, runDerive } from "../benchmark/grades";
import { checkDeclaredProperties, checkDimensionalScaling, checkToolBoundary, checkUnitInvariance } from "../benchmark/properties";
import { verifiedEvidence, useStoredEvidenceText, EVIDENCE_FILE, currentInputsHash, serializeEvidence, type Evidence } from "../benchmark/mutation";
import { BUILT_BOARDS, boardCounts, collect, planBoards, privateFiles, render, type Scoreboard } from "../pipeline/scoreboard";

const run = (...args: string[]) => spawnSync("npx", ["tsx", "pipeline/scoreboard.ts", ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });

const verified = await verifiedEvidence();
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
}, 300_000);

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
    const g = computeGrades(undefined, undefined, verified.evidence ?? null);
    const cases = (JSON.parse(readFileSync(join(ROOT, "benchmark", "reference", "closed-form.json"), "utf8")) as { cases: unknown[] }).cases.length;
    expect(json.closedForm.cases).toBe(cases);
    expect(json.closedForm.covered).toBe(g.closedForm.covered);
    expect(json.closedForm.agreeing).toBe(g.closedForm.agreeing);
    expect(page).toContain(`cases ${cases}`);
  });

  it("states what P1 to P4 cannot catch, one P4 line of facts, and the unit-label coverage with the unconfirmed entries", () => {
    expect(page).toContain("a wrong label of the right dimension passes");
    expect(page).toContain("not m for mm");
    expect(page).toContain("None of P1 to P4 can catch a wrong coefficient or a prefix error within one dimension");
    expect(page).toMatch(/P4 tool boundary: entries \d+   probes \d+   refusals \d+   finite answers \d+   failures 0   arguments open on purpose \d+/);
    expect(json.properties.unitLabels.confirmed + json.properties.unitLabels.unconfirmed.length).toBe(CALCS.length);
    expect(page).toContain("unit labels unconfirmed");
    const b = json.properties.unitLabels.byBasis;
    const lc = json.properties.unitLabels.labelCounts;
    const ec = json.properties.unitLabels.entryCounts;
    expect(page).toContain(`unit labels (numeric arguments and results with a unit): ${lc.total}; confirmed by the declaration of an old-kind solver, or by a value with a unit sent through the door of a new-kind solver: ${lc.confirmed}; of those, a passing published-key problem's run passes a value through that very label: ${lc.byBasis["published-run"]}`);
    // the solvers of the new kind and the bare numbers at labels with a dimension are printed
    const nk = json.properties.unitLabels.newKind;
    expect(nk.of).toBe(75);
    expect(nk.solvers).toBeGreaterThan(0);
    expect(page).toContain(`through the tool boundary and declare no units; their labels are confirmed only by what the runner saw at the door: an argument that received a value with a unit, a result whose reply is the leaf the problem picks): ${nk.solvers} of ${nk.of}`);
    const bare = json.properties.unitLabels.bare as { id: string; arg: string; problem: string }[];
    expect(page).toContain(`bare numbers that reached a label with a dimension in the runs of passing problems (they confirm nothing): ${bare.length}`);
    for (const b of bare) expect(page).toContain(`${b.id}.${b.arg} in ${b.problem}`);
    expect(lc.byBasis["published-run"] + lc.byBasis["other-run"] + lc.byBasis["not-run"]).toBe(lc.confirmed);
    // the label basis is stricter than the entry basis: fewer labels than declared labels pass through a published run
    expect(lc.byBasis["published-run"]).toBeLessThan(lc.confirmed);
    for (const k of ["any", "published"] as const) expect(ec[k].all + ec[k].some + ec[k].none).toBe(CALCS.length);
    expect(page).toContain(`on the published-run basis: all labels ${ec.published.all}, some ${ec.published.some}, none ${ec.published.none}`);
    expect(b["published-run"] + b["other-run"] + b["not-run"]).toBe(json.properties.unitLabels.confirmed);
    expect(page).toContain("P4 probes points");
    expect(page).toContain("re-derived in this run by a full re-run of the mutants");
    // the three label faults the reviewer planted are not confirmed by anything here: each is listed as unconfirmed, or caught by a declaration
    for (const id of ["vibration.staticDeflection", "machineelements.shaftCriticalSpeedSingleMass"]) expect(json.properties.unitLabels.unconfirmed).toContain(id);
  });

  it("says what V2 rests on, computed from the evidence, and what the check does not cover", () => {
    const e = json.grades.entries;
    expect(e.v2).toBe(json.grades.calculations.byGrade.V2);
    // ruling 2: no published key is confirmed against its source yet, so V2 is 0 until the audit is imported
    if (json.grades.publishedKeys.confirmed === 0) expect(e.v2).toBe(0);
    expect(e.v2Single).toBeLessThanOrEqual(e.v2);
    expect(e.v2UnitsSingle).toBeLessThanOrEqual(e.v2Units);
    expect(page).toContain(`${e.v2} entries are V2 (${e.v2Single} of them rest on a single published problem)`);
    const pk = json.grades.publishedKeys;
    expect(page).toContain(`published keys ${pk.total}; confirmed against the source ${pk.confirmed}`);
    expect(page).toContain(`; differ ${pk.differs}; not audited ${pk.notAudited}`);
    if (pk.suspect.length) expect(page).toContain(`of these ${pk.suspect.length} marked suspect because the source itself is wrong, not used`);
    expect(page).toContain("V2 certifies: a published key, confirmed against its source");
    expect(page).toContain("V2 does not certify: other operating points, other branches, signs, arguments that the problem passes as a constant");
    // ruling 8: a solver is not graded V0 to V2; the page says what was shown
    const sv = json.grades.solvers.byGrade;
    expect(page).toContain(`run by a passing published problem ${sv.V2}; only by a passing plan-reference or original problem ${sv.V1}; not run by a passing problem ${sv.V0}`);
    expect(page).not.toContain("a solver is V2 when");
  });

  it("prints the exam-integrity lines of the scan it runs, and an unjudged hit or a stale judgement is RED", () => {
    const run = runIntegrity();
    expect(json.integrity).toEqual(run.lines);
    for (const l of run.lines) expect(page).toContain(l);
    expect(json.integrityProblems).toEqual([...run.unjudged.map((u) => `exam integrity: unjudged hit: ${u}`), ...run.stale.map((x) => `exam integrity: ${x}`)]);
    expect(page).toContain("held-out set: hits 7: judged by the lead as coincidences 7");
    expect(page).toContain("examples that reuse a published item's givens: to be changed: 0");
    expect(page).toMatch(/a sentence copying an item whose numbers are all short and without units would not be found: 3 of 55 published items \(.*\), 0 of 45 held-out/);
    expect(page).toMatch(/givens and answers, converted to another unit, unit written \(text\): published \d+\/55, held-out \d+\/45/);
  });

  it("prints the second-author examples: cases, calculations, results compared, agree, ruled, and what rests on its author's example alone", () => {
    const x = json.grades.secondExamples;
    expect(x.cases).toBe(236);
    expect(x.calculations).toBe(115);
    expect(x.differing).toEqual([]);
    expect(x.compared).toBe(x.agree + x.ruled);
    expect(x.leftOut.length).toBe(7);
    expect([...x.alone].sort()).toEqual([...x.leftOut].sort());
    expect(page).toContain(`${x.cases} cases for ${x.calculations} calculations; results compared ${x.compared}, agree ${x.agree}, agree after a ruling ${x.ruled}`);
    expect(page).toContain(`calculations that still rest on their author's example alone (no published key checks them, not even an unaudited one, and no second example): ${x.aloneCount}: ${x.alone.join(", ")}`);
  });

  it("says how many passing problems have published keys and how many have plan-reference or original keys", () => {
    const t = json.benchmark.totals;
    expect(page).toContain(`${t.publishedPassed} of the ${t.passed} passing problems have published keys from course solutions; ${t.passed - t.publishedPassed} have plan-reference or original keys`);
    expect(page).not.toContain("answer keys from course solutions)");
  });

  it("grade counts equal the derived grades", () => {
    const g = computeGrades(undefined, undefined, verified.evidence ?? null);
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

describe("the closed-form board does not trust the stored numbers", () => {
  type Table = { cases: { id: string; outputs: { name: string; value: number }[]; crossCheck: { comparison: { quantity: string; crossValue: number }[] } }[] };
  const table = (): Table => JSON.parse(readFileSync(join(ROOT, "benchmark", "reference", "closed-form.json"), "utf8"));
  const redFor = async (edit: (t: Table) => void) => {
    const t = table();
    edit(t);
    const dir = mkdtempSync(join(tmpdir(), "cf-"));
    try {
      const f = join(dir, "closed-form.json");
      writeFileSync(f, JSON.stringify(t, null, 2) + "\n");
      return (await collect({ table: f })).red.filter((x) => x.startsWith("closed-form"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const out = (t: Table, id: string, name: string) => t.cases.find((c) => c.id === id)!.outputs.find((o) => o.name === name)!;

  it("is green on the stored table", async () => {
    expect(await redFor(() => undefined)).toEqual([]);
  }, 300_000);

  it("turns RED when the membrane stress of the thin sphere is raised 5%", async () => {
    expect((await redFor((t) => (out(t, "thin-sphere-internal-pressure", "membrane_stress").value *= 1.05))).join(" ")).toMatch(/derive\.py does not reproduce/);
  }, 300_000);

  it("turns RED when the second string frequency is doubled", async () => {
    expect((await redFor((t) => (out(t, "vibration-stretched-string", "frequency_2").value *= 2))).join(" ")).toMatch(/derive\.py does not reproduce/);
  }, 300_000);

  it("turns RED when the tip slope of the cantilever, which no project function computes, is doubled", async () => {
    expect((await redFor((t) => (out(t, "beam-cantilever-end-load", "tip_slope").value *= 2))).join(" ")).toMatch(/derive\.py does not reproduce/);
  }, 300_000);

  it("turns RED when the stored cross value of the sphere is moved 50% and its relDiff is left", async () => {
    const red = await redFor((t) => (t.cases.find((c) => c.id === "thin-sphere-internal-pressure")!.crossCheck.comparison[0].crossValue *= 1.5));
    expect(red.join(" ")).toMatch(/stored relDiff .* but its stored values give/);
  }, 300_000);

  it("is INCOMPLETE with exit code 3, not GREEN, when python3 cannot be run", () => {
    const r = spawnSync("npx", ["tsx", "pipeline/scoreboard.ts"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, NO_COLOR: "1", SCOREBOARD_PYTHON: "python3-that-does-not-exist" } });
    expect(r.status).toBe(3);
    expect(r.stdout).toContain("not re-derived in this run (python3 not found)");
    expect(r.stdout).toContain("INCOMPLETE");
    expect(r.stdout).not.toContain("GREEN");
  }, 300_000);

  it("counts outputs, lists the ones no project function computes, and classifies the second routes", () => {
    const c = json.closedForm;
    expect(c.outputsWithSecondRoute).toBeLessThan(c.outputs);
    expect(c.comparedOutputs).toBeLessThan(c.coveredOutputs);
    expect(c.notCompared).toContain("beam-cantilever-end-load.tip_slope");
    for (const gone of ["column-euler-fixed-pinned", "stress-state-three-dimensional", "beam-fixed-fixed-uniform-load", "beam-propped-cantilever-uniform-load"]) expect(c.notCompared.join(" ")).not.toContain(gone);
    expect(Object.keys(c.secondRoute).sort()).toEqual(["checks-no-output", "independent", "same-algebra", "same-integrand-numerical", "unclassified"]);
    expect(page).toContain("second route is:");
    expect(page).toContain("outputs in");
  });
});

describe("a forged evidence file with a valid hash", () => {
  it("prints no grade count taken from the forged file: the page and the counts equal an evidence-less run, and say why", async () => {
    const forged = JSON.parse(readFileSync(join(ROOT, EVIDENCE_FILE), "utf8")) as Evidence;
    forged.functions.archardDepth.whole.up = ["2003-final-propeller-torsion"];
    forged.functions.archardDepth.whole.down = ["2003-final-propeller-torsion"];
    forged.inputsHash = currentInputsHash();
    try {
      useStoredEvidenceText(serializeEvidence(forged));
      const bad = await collect();
      const none = computeGrades(undefined, undefined, null);
      expect(bad.red.join(" ")).toMatch(/does not equal a fresh run/);
      expect(bad.grades.calculations.byGrade).toEqual(countByGrade(none.calculations));
      expect(bad.grades.calculations.byGrade.V2).toBe(0);
      const text = render(bad);
      expect(text).toContain("No grade above V1 is printed");
      // the honest file still gives what the evidence says
      useStoredEvidenceText(null);
      const good = await collect();
      expect(good.grades.calculations.byGrade).toEqual(countByGrade(computeGrades(undefined, undefined, verified.evidence ?? null).calculations));
      expect(good.grades.publishedKeys.unauditedEntries + good.grades.calculations.byGrade.V2).toBeGreaterThan(90);
    } finally {
      useStoredEvidenceText(null);
    }
  }, 300_000);
});

// ---- ruling 7: nothing hangs ----------------------------------------------------------------------------------------
describe("a failing benchmark problem and a private file end with a message, not a hang", () => {
  const copyTree = () => {
    const d = mkdtempSync(join(tmpdir(), "sb-hang-"));
    for (const dir of ["src", "benchmark", "pipeline", "server", "knowledge", "tests", "docs"]) cpSync(join(ROOT, dir), join(d, dir), { recursive: true, filter: (p) => !/benchmark[\\/](results|private)/.test(p) });
    for (const f of ["package.json", "tsconfig.json"]) cpSync(join(ROOT, f), join(d, f));
    symlinkSync(join(ROOT, "node_modules"), join(d, "node_modules"), "dir");
    return d;
  };
  const workersOf = (d: string) => spawnSync("pgrep", ["-f", `${d}.*--worker`], { encoding: "utf8" }).stdout.trim();

  it("npm run mutation and --check end with a message and exit code 2 when a benchmark problem fails, and leave no worker", () => {
    const d = copyTree();
    try {
      const f = join(d, "benchmark", "problems", "ocw-2.002-s2004", "2002-hw1-afm-cantilever-stiffness.json");
      writeFileSync(f, readFileSync(f, "utf8").replace('"answer": 0.11', '"answer": 0.2'));
      for (const args of [["--check"], []]) {
        const r = spawnSync("npx", ["tsx", "benchmark/mutation.ts", ...args], { cwd: d, encoding: "utf8", timeout: 100_000 });
        expect(r.error, `mutation ${args.join(" ")} did not finish`).toBeUndefined();
        expect(r.status).toBe(2);
        expect(r.stdout + r.stderr).toMatch(/the benchmark has failing problems \(2002-hw1-afm-cantilever-stiffness\)/);
        expect(workersOf(d)).toBe("");
      }
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 240_000);

  it("a file in benchmark/private makes the page RED and the command exit, with no worker left", () => {
    const d = copyTree();
    try {
      mkdirSync(join(d, "benchmark", "private", "x"), { recursive: true });
      const base = JSON.parse(readFileSync(join(d, "benchmark", "problems", "plan-reference", "fit-25-h7-g6.json"), "utf8"));
      writeFileSync(join(d, "benchmark", "private", "x", "private-fit.json"), JSON.stringify({ ...base, id: "private-fit", source: { ...base.source, license: "private" } }));
      expect(privateFiles(d)).toEqual(["benchmark/private/x/private-fit.json"]);
      const r = spawnSync("npx", ["tsx", "pipeline/scoreboard.ts"], { cwd: d, encoding: "utf8", timeout: 170_000, env: { ...process.env, NO_COLOR: "1" } });
      expect(r.error, "the scoreboard did not finish").toBeUndefined();
      expect(r.status).toBe(1);
      expect(r.stdout).toMatch(/^RED: boards built 3, passing 3.*, not built \d+/m);
      expect(workersOf(d)).toBe("");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 200_000);
  it("the template in benchmark/private is not a private problem", () => {
    expect(privateFiles(ROOT)).toEqual([]);
  });
});

// ---- ruling 5: the scoreboard compares the recomputed numbers itself --------------------------------------------------
describe("the closed-form board compares the numbers itself", () => {
  const table = join(ROOT, "benchmark", "reference", "closed-form.json");
  it("counts the values it compared and names the interpreter and its version", () => {
    const d = runDerive(table);
    expect(d.status).toBe("ok");
    expect(d.compared).toBeGreaterThan(200);
    expect(d.interpreter).toMatch(/python/i);
    expect(d.version).toMatch(/^3\.\d+/);
    expect(page).toContain(`${d.compared} stored values in ${json.closedForm.cases} cases, all reproduced; interpreter ${d.interpreter} (Python ${d.version})`);
  });
  it("an interpreter that only prints ok proves nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "fakepy-"));
    try {
      const fake = join(dir, "fakepy.sh");
      writeFileSync(fake, '#!/bin/sh\necho "ok: 62 cases reproduced"\n');
      chmodSync(fake, 0o755);
      const d = runDerive(table, fake);
      expect(d.status).toBe("mismatch");
      expect(d.message).toMatch(/did not print the recomputed values as JSON/);
      expect(closedFormSummary(table, fake).disagreements.join(" ")).toMatch(/did not print the recomputed values/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("a stored value that the formulas do not give is found by the comparison, not by the script's verdict", () => {
    const dir = mkdtempSync(join(tmpdir(), "cf-"));
    try {
      const doc = JSON.parse(readFileSync(table, "utf8"));
      doc.cases[0].outputs[0].value *= 1.5;
      const f = join(dir, "closed-form.json");
      writeFileSync(f, JSON.stringify(doc));
      const d = runDerive(f);
      expect(d.status).toBe("mismatch");
      expect(d.message).toContain(`${doc.cases[0].id}.${doc.cases[0].outputs[0].name}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the page says exactly what was shown (ruling 8)", () => {
  it("does not claim that every figure is derived and nothing typed", () => {
    expect(page).not.toContain("nothing is typed in");
    expect(page).not.toContain("cases agreeing");
  });
  it("names the cases with an independent second route and that those agree; the rest use the same route", () => {
    const c = json.closedForm;
    expect(c.independentCases).toBe(c.secondRoute.independent);
    expect(c.independentAgreeing).toBeLessThanOrEqual(c.independentCases);
    expect(page).toContain(`cases with an independent second route (a different method, not the same algebra or integrand): ${c.independentCases} of ${c.cases}; of these ${c.independentAgreeing} agree within their limit; the other ${c.cases - c.independentCases} cases are recomputed by the same route`);
  });
  it("the verdict line gives the boards built, passing and not built", () => {
    const bc = boardCounts(json);
    expect(bc.built).toBe(Object.keys(BUILT_BOARDS).length);
    expect(bc.notBuilt).toBe(planBoards().length - bc.built);
    expect(page).toMatch(new RegExp(`^(GREEN|RED|INCOMPLETE): boards built ${bc.built}, passing ${bc.pass}`, "m"));
    const bad = { ...json, red: ["benchmark: 1 problem(s) fail: x", "grades: 1 inconsistency"] };
    expect(boardCounts(bad)).toMatchObject({ built: 3, pass: 2, failing: ["1 benchmark"] });
  });
  it("says how many unit labels run by a published problem are angles, counts or dimensionless", () => {
    const lc = json.properties.unitLabels.labelCounts;
    expect(lc.publishedBlind).toBeGreaterThanOrEqual(0);
    expect(lc.publishedBlind).toBeLessThanOrEqual(lc.byBasis["published-run"]);
    expect(page).toContain(`${lc.byBasis["published-run"]} (the only count that is evidence of the label; of these ${lc.publishedBlind} are angles, counts or dimensionless, where a wrong prefix cannot show)`);
  });
});
