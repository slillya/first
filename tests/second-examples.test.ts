// Second-author examples: two authors who saw only each entry's interface derived worked examples from first principles.
// The files are copied byte for byte (their sha256 is asserted, and derive.py reproduces examples.json), every case is run
// through the catalog at the case's own tolerance, and a case that differs or is refused must carry a ruling in RULINGS.
// A second example raises no grade; it appears beside the grade as secondExample.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CALCS } from "../src/eng/catalog";
import { SECTION_C } from "../src/eng/snapfit";
import { gradeEntries } from "../benchmark/reference/evidence";
import { loadLeftOut, loadSecondCases, RULINGS, runSecondCase, secondExamples, SECOND_FILES, type SecondCase } from "../benchmark/reference/second";
import { verifiedEvidence } from "../benchmark/mutation";
import { callTool, createTools, defaultEnv } from "../server/mcp/tools";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHA256: Record<string, string> = {
  "A/derive.py": "0afbeb189130f21190a9efbf40d08c9201aa37594151f5741b0c60da1979098a",
  "A/examples.json": "07af6e8d8df6dac165a9de11dfa1e95435e1b0eab4a04d5500d20e2b1db59ecb",
  "A/left-out.json": "59e931dc0e0776a7eb620c45355d438b1d8b71b5484cb75d532b59c393e7be38",
  "B/derive.py": "4ed9922567b65fa4739601dc951e9e99078583ec65a32774791b617b40a4b4f2",
  "B/examples.json": "df8edef49dcaacfefd2162ba8d89463b7f34981832a838c2be4fb050528cd1f0",
  "B/left-out.json": "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
  "C/derive.py": "63fad4a0c922df5a7bdfe8615a7b86b7f0514f9a9b9532d3414ba518be48a430",
  "C/examples.json": "b3d846ea3fe13cc92428e92267cd6fb951266df00aa71ac565251f949d037add",
  "C/left-out.json": "37517e5f3dc66819f61f5a7bb8ace1921282415f10551d2defa5c3eb0985b570",
  "D/derive.py": "f6cd55d02f2e1994ed4c0e76baea8738b8b9efb76d680f2cfcdce63dc361aa55",
  "D/examples.json": "2f6323c504c1ecb9406e5845507e1a2e8b4c6028858ec3dab5b194a5c3a5643e",
  "D/left-out.json": "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
};
const dir = (f: string) => join(ROOT, "benchmark", "reference", "second-examples", f);
const python = spawnSync("python3", ["-I", "-c", "pass"]);
const havePython = !python.error && python.status === 0;

describe("the second-author files are the authors' files, byte for byte", () => {
  it("lists exactly the twelve files", () => expect(SECOND_FILES.length).toBe(Object.keys(SHA256).length));
  for (const [f, sha] of Object.entries(SHA256))
    it(`${f} has the recorded sha256`, () => expect(createHash("sha256").update(readFileSync(dir(f))).digest("hex")).toBe(sha));
  for (const g of ["A", "B", "C", "D"])
    it.skipIf(!havePython)(`python3 -I derive.py in a temporary copy reproduces ${g}/examples.json and ${g}/left-out.json byte for byte`, () => {
      const tmp = mkdtempSync(join(tmpdir(), "second-"));
      try {
        copyFileSync(dir(`${g}/derive.py`), join(tmp, "derive.py"));
        const r = spawnSync("python3", ["-I", "derive.py"], { cwd: tmp, encoding: "utf8" });
        expect(r.status, r.stderr).toBe(0);
        for (const f of ["examples.json", "left-out.json"]) expect(readFileSync(join(tmp, f)).equals(readFileSync(dir(`${g}/${f}`))), `${g}/${f}`).toBe(true);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    });
  if (!havePython) it("python3 is not available: the derive.py reproduction is skipped (as the closed-form table's is)", () => expect(havePython).toBe(false));
});

describe("every case through the catalog at its own tolerance", () => {
  const cases = loadSecondCases();
  it("has 236 cases for 115 calculations from four groups, and 7 calculations left out", () => {
    expect(cases.length).toBe(236);
    expect(cases.filter((c) => c.group === "A").length).toBe(88);
    expect(cases.filter((c) => c.group === "B").length).toBe(67);
    expect(cases.filter((c) => c.group === "C").length).toBe(45);
    expect(cases.filter((c) => c.group === "D").length).toBe(36);
    expect(new Set(cases.map((c) => c.id)).size).toBe(115);
    expect(loadLeftOut().map((x) => x.id).sort()).toEqual(["fits.nearestPreferredFit", "fits.processITGrades", "materials.permissibleStrain", "processes.processTolerance", "snapfit.rootCompliance", "snapfit.rootKt", "wear.pvLimit"]);
    for (const c of cases) expect(CALCS.some((x) => x.id === c.id), c.id).toBe(true);
  });
  for (const c of cases as SecondCase[])
    it(`${c.id}: ${c.case}`, () => {
      const o = runSecondCase(c);
      expect(o.detail, `${o.key} ${RULINGS[o.key] ? "(ruled)" : ""}`).toEqual([]);
      expect(o.status === "agrees" || o.status === "ruled").toBe(true);
    });
  it("every ruling names a case that exists and is still needed", () => {
    const keys = new Set(cases.map((c) => `${c.id}::${c.case}`));
    for (const k of Object.keys(RULINGS)) {
      expect(keys.has(k), k).toBe(true);
      expect(RULINGS[k].ruling.length, k).toBeGreaterThan(60);
      expect(runSecondCase(cases.find((c) => `${c.id}::${c.case}` === k)!).status, k).toBe("ruled");
    }
  });
  it("a case that differs and has no ruling is reported as differing", () => {
    const c = cases.find((x) => x.id === "endurance.unmodifiedEnduranceLimit")!;
    const o = runSecondCase({ ...c, case: "planted", expect: { value: (c.expect.value as number) * 1.01 }, tolerance: 1e-6 });
    expect(o.status).toBe("differs");
    expect(o.detail[0]).toMatch(/got .* expected/);
  });
  it("an expected absent result (null) agrees with a result that is absent and differs from a number", () => {
    const peak = cases.find((x) => x.id === "cutting.peakToothForce" && x.expect.axial === null)!;
    const o = runSecondCase(peak);
    expect(o.status).toBe("agrees");
    expect(o.agree).toBe(o.compared);
    const wrongly = runSecondCase({ ...peak, case: "planted", expect: { ...peak.expect, axial: 5 } });
    expect(wrongly.status).toBe("differs");
    const numeric = Object.keys(peak.expect).find((k) => typeof peak.expect[k] === "number")!;
    const planted = runSecondCase({ ...peak, case: "planted", expect: { ...peak.expect, [numeric]: null } });
    expect(planted.status).toBe("differs");
    expect(planted.detail[0]).toMatch(/the author expects no value/);
  });
  it("a ruling holds the plain run to the exact result it allows: a wrong exact constant shows as a difference (ruling 6)", () => {
    const thick = cases.filter((x) => RULINGS[`${x.id}::${x.case}`]?.rounding && /thickness/.test(x.case));
    expect(thick.length).toBeGreaterThan(1);
    for (const c of thick) expect(runSecondCase(c).status, c.case).toBe("ruled");
    const saved = SECTION_C["taper-thickness"];
    try {
      SECTION_C["taper-thickness"] = 1.25;
      for (const c of thick) expect(runSecondCase(c).status, `${c.case} with the constant 1.25`).toBe("differs");
      // the rounded value itself is not allowed either: the plain run must be the exact constant's result
      SECTION_C["taper-thickness"] = 1.09;
      for (const c of thick) expect(runSecondCase(c).status, `${c.case} with the rounded constant`).toBe("differs");
    } finally {
      SECTION_C["taper-thickness"] = saved;
    }
  });
  it("counts as agreeing a result that needs no ruling, also inside a ruled case; only the results that need it are ruled", () => {
    const c = cases.find((x) => x.id === "snapfit.analyzeSnap" && RULINGS[`${x.id}::${x.case}`])!;
    const o = runSecondCase(c);
    expect(o.status).toBe("ruled");
    expect(o.agree).toBeGreaterThan(0);
    expect(o.ruled).toBeGreaterThan(0);
    expect(o.agree + o.ruled).toBe(o.compared);
  });
  it("a ruled case is ruled, with the counts the page prints", () => {
    const r = secondExamples();
    expect(r.differing).toEqual([]);
    expect(r.calculations).toBe(115);
    expect(r.compared).toBe(r.agree + r.ruled);
    expect(r.refused).toBe(1);
    expect(r.cases.filter((c) => c.status === "ruled").map((c) => c.key).sort()).toEqual(Object.keys(RULINGS).sort());
  });
});

describe("the second example beside the grade", () => {
  it("raises no grade and says agrees, ruled or none per entry", async () => {
    const ev = (await verifiedEvidence()).evidence;
    const withSecond = gradeEntries(ev);
    const without = gradeEntries(undefined);
    const by = (id: string) => withSecond.find((e) => e.id === id)!;
    expect(by("snapfit.strainAtRoot").secondExample).toBe("ruled");
    expect(by("fits.gradeForTolerance").secondExample).toBe("ruled");
    expect(by("endurance.goodmanSafetyFactor").secondExample).toBe("agrees");
    expect(by("snapfit.rootKt").secondExample).toBe("none");
    // what rests on its author's example alone: no second example and not V2 (the seven left out)
    expect(withSecond.filter((e) => e.secondExample === "none" && e.grade !== "V2" && !Object.values(e.results).some((r) => r.unaudited)).map((e) => e.id).sort()).toEqual(loadLeftOut().map((x) => x.id).sort());
    expect(withSecond.filter((e) => e.secondExample === "differs")).toEqual([]);
    // grades do not depend on the second examples: the same grades with the evidence withheld are V1
    for (const e of without) expect(["V0", "V1"]).toContain(e.grade);
  });
  it("calc_describe says it in words, computed in the running process", async () => {
    const t = createTools(defaultEnv());
    const say = async (id: string) => JSON.parse((await callTool(t, "calc_describe", { id })).text).secondExample as string;
    expect(await say("endurance.goodmanSafetyFactor")).toMatch(/a second, independently derived example agrees/);
    expect(await say("snapfit.strainAtRoot")).toMatch(/agrees after a ruling/);
    expect(await say("snapfit.rootKt")).toMatch(/no second, independently derived example/);
  });
});
