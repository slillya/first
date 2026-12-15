import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ProblemSchema, SUBTOPIC_IDS, type ProblemInput } from "../benchmark/schema";
import { SOLVERS } from "../benchmark/solvers";
import { buildReport, compare, exitCode, loadProblems, parseProblem, runProblem } from "../benchmark/runner";
import { convert, fromCanonical, toCanonical, unitDimension } from "../benchmark/units";
import spec from "../benchmark/spec.json";

const root = join(__dirname, "..");
const bench = join(root, "benchmark");

const source = { id: "fixture", title: "Fixture", url: "none", license: "original", locator: "n/a" };
const fixture = (over: Partial<ProblemInput> = {}): ProblemInput => ({
  id: "fx-1",
  topic: "II.A",
  keyOrigin: "original",
  source,
  statement: "A bar in tension.",
  givens: { F: { value: 10, unit: "kN" }, d: { value: 20, unit: "mm" } },
  asks: [{ quantity: "bearing pressure", unit: "MPa", answer: 25, tolerance: 0.02 }],
  // bearingPressure(load, d, L) = load / (d * L): 10000 N / (20 mm * 20 mm) = 25 MPa
  solver: { fn: "bearingPressure", args: { load: "F", d: "d", L: "d" }, pick: { "bearing pressure": "" } },
  ...over,
});
const load = (p: ProblemInput) => {
  const r = parseProblem(JSON.stringify(p));
  if (!r.problem) throw new Error(r.error);
  return r.problem;
};

describe("spec.json", () => {
  it("has six sections with ranges and ids that match the sub-topics", () => {
    expect(spec.sections.map((s) => s.id)).toEqual(["I", "II", "III", "IV", "V", "VI"]);
    expect(spec.sections.find((s) => s.id === "II")!.questions).toEqual([17, 26]);
    for (const s of spec.sections) for (const t of s.subtopics) expect(t.id.startsWith(s.id + ".")).toBe(true);
    expect(SUBTOPIC_IDS).toContain("II.C");
  });
});

describe("public problem files", () => {
  const loaded = loadProblems([join(bench, "problems")], root);
  it("finds problems", () => expect(loaded.length).toBeGreaterThan(0));
  for (const l of loaded)
    it(`${l.file} validates`, () => {
      expect(l.error).toBeUndefined();
      expect(l.problem).toBeDefined();
      const p = l.problem!;
      expect(p.source.license.length).toBeGreaterThan(0);
      expect(p.source.locator.length).toBeGreaterThan(0);
    });
  it("ids are unique", () => {
    const ids = loaded.map((l) => l.problem?.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("private folder is ignored by git except README and template", () => {
    const ig = readFileSync(join(bench, ".gitignore"), "utf8");
    expect(ig).toContain("private/*");
    expect(ig).toContain("!private/README.md");
    expect(ig).toContain("!private/template.json");
    expect(existsSync(join(bench, "private", "template.json"))).toBe(true);
  });
  it("the private template is itself a valid problem", () => {
    expect(parseProblem(readFileSync(join(bench, "private", "template.json"), "utf8")).error).toBeUndefined();
  });
});

describe("schema", () => {
  it("applies the default tolerance of 2%", () => {
    const p = ProblemSchema.parse({ ...fixture(), asks: [{ quantity: "x", unit: "MPa", answer: 1 }], solver: undefined });
    expect(p.asks[0].tolerance).toBe(0.02);
  });
  it("rejects an unknown topic, unknown unit, missing pick and missing source", () => {
    expect(parseProblem(JSON.stringify(fixture({ topic: "II.Z" }))).error).toMatch(/topic/);
    expect(parseProblem(JSON.stringify(fixture({ givens: { F: { value: 1, unit: "furlong" } } }))).error).toMatch(/unit/);
    expect(parseProblem(JSON.stringify(fixture({ solver: { fn: "x", args: {}, pick: {} } }))).error).toMatch(/pick/);
    const { source: _s, ...noSource } = fixture();
    expect(parseProblem(JSON.stringify(noSource)).error).toMatch(/source/);
    expect(parseProblem("{not json").error).toMatch(/invalid JSON/);
  });
});

describe("units", () => {
  it("converts US customary to SI canonical units", () => {
    expect(toCanonical(1, "in")).toBeCloseTo(25.4, 12);
    expect(toCanonical(2, "ft")).toBeCloseTo(609.6, 9);
    expect(toCanonical(1, "lbf")).toBeCloseTo(4.4482216, 6);
    expect(toCanonical(1, "psi")).toBeCloseTo(0.00689476, 8);
    expect(toCanonical(30000, "ksi") / 1000).toBeCloseTo(206.8427, 3);
    expect(toCanonical(1, "lbf.in")).toBeCloseTo(112.98483, 4);
    expect(toCanonical(1, "lbf.ft")).toBeCloseTo(1355.8179, 3);
    expect(toCanonical(1, "hp")).toBeCloseTo(745.6999, 3);
    expect(toCanonical(60, "rpm")).toBeCloseTo(2 * Math.PI, 12);
    expect(toCanonical(212, "degF")).toBeCloseTo(100, 9);
    expect(toCanonical(32, "degF")).toBeCloseTo(0, 9);
    expect(toCanonical(300, "K")).toBeCloseTo(26.85, 9);
  });
  it("converts SI units and round-trips", () => {
    expect(toCanonical(2, "kN")).toBe(2000);
    expect(toCanonical(1, "GPa")).toBe(1000);
    expect(toCanonical(1, "N.m")).toBe(1000);
    expect(toCanonical(25, "um")).toBeCloseTo(0.025, 12);
    expect(convert(1, "in", "mm")).toBeCloseTo(25.4, 12);
    expect(convert(1000, "psi", "ksi")).toBeCloseTo(1, 12);
    expect(convert(100, "degC", "degF")).toBeCloseTo(212, 9);
    for (const [v, u] of [[3.7, "ksi"], [98.6, "degF"], [12, "lbf.ft"]] as const) expect(fromCanonical(toCanonical(v, u), u)).toBeCloseTo(v, 9);
  });
  it("refuses unknown units and mixed dimensions", () => {
    expect(() => toCanonical(1, "furlong")).toThrow(/unknown unit/);
    expect(() => convert(1, "in", "psi")).toThrow(/dimensions/);
    expect(unitDimension("hp")).toBe("power");
  });
});

describe("solver unit handling", () => {
  const archard = (sVal: number, sUnit: string, over: Partial<ProblemInput> = {}) =>
    load(fixture({
      id: "wear-1",
      givens: { k: { value: 1e-6, unit: "mm3/N.m" }, p: { value: 2, unit: "MPa" }, s: { value: sVal, unit: sUnit } },
      asks: [{ quantity: "depth", unit: "mm", answer: 0.002, tolerance: 0.02 }],
      solver: { fn: "archardDepth", args: { k: "k", p: "p", s: "s" }, pick: { depth: "" } },
      ...over,
    }));
  it("Archard: sliding distance given in m and in mm gives the same depth (function wants metres)", () => {
    expect(runProblem(archard(1000, "m")).status).toBe("pass");
    expect(runProblem(archard(1e6, "mm")).status).toBe("pass");
    expect(runProblem(archard(1, "km")).status).toBe("pass");
    const wrong = runProblem(archard(1000, "m", { asks: [{ quantity: "depth", unit: "mm", answer: 2, tolerance: 0.02 }] }));
    expect(wrong.status).toBe("fail"); // the 1000x slip would have passed this
  });
  const speed = (rpm: { value: number; unit: string }, ans: number, ansUnit: string) =>
    runProblem(load(fixture({
      id: "speed-1",
      givens: { d: { value: 50, unit: "mm" }, n: rpm },
      asks: [{ quantity: "speed", unit: ansUnit, answer: ans, tolerance: 0.01 }],
      solver: { fn: "surfaceSpeed", args: { d: "d", rpm: "n" }, pick: { speed: "" } },
    })));
  it("surface speed: answer keyed in m/s and in mm/s both pass, whatever unit the speed is given in", () => {
    const ms = (Math.PI * 50 * 600) / 60000;
    expect(speed({ value: 600, unit: "rpm" }, ms, "m/s").status).toBe("pass");
    expect(speed({ value: 600, unit: "rpm" }, ms * 1000, "mm/s").status).toBe("pass");
    expect(speed({ value: 20 * Math.PI, unit: "rad/s" }, ms, "m/s").status).toBe("pass");
    expect(speed({ value: 600, unit: "rpm" }, ms * 1000, "m/s").status).toBe("fail");
  });
  it("refuses a pick whose result unit is not declared, and a pick unit that contradicts the solver", () => {
    SOLVERS.undeclaredFixture = { run: () => 3, args: {}, result: {} };
    const p = (pick: unknown) => runProblem(load(fixture({ givens: {}, asks: [{ quantity: "x", unit: "mm", answer: 3 }], solver: { fn: "undeclaredFixture", args: {}, pick: { x: pick as never } } })));
    const bare = p("");
    expect(bare.status).toBe("fail");
    expect(bare.message).toMatch(/not declared/);
    expect(p({ path: "", unit: "mm" }).status).toBe("pass"); // the pick declares it
    delete SOLVERS.undeclaredFixture;
    const conflict = runProblem(load(fixture({ asks: [{ quantity: "bearing pressure", unit: "MPa", answer: 25 }], solver: { fn: "bearingPressure", args: { load: "F", d: "d", L: "d" }, pick: { "bearing pressure": { path: "", unit: "psi" } } } })));
    expect(conflict.status).toBe("fail");
    expect(conflict.message).toMatch(/conflicts/);
  });
  it("refuses a numeric argument whose unit the solver does not declare", () => {
    SOLVERS.noArgUnits = { run: () => 1, args: {}, result: { "*": "mm" } };
    const r = runProblem(load(fixture({ asks: [{ quantity: "x", unit: "mm", answer: 1 }], solver: { fn: "noArgUnits", args: { a: "F" }, pick: { x: "" } } })));
    delete SOLVERS.noArgUnits;
    expect(r.status).toBe("fail");
    expect(r.message).toMatch(/declares no unit/);
  });
});

describe("compare", () => {
  it("is relative, inclusive at the tolerance, and handles zero keys", () => {
    expect(compare(100, 102, 0.02).pass).toBe(true);
    expect(compare(100, 102.5, 0.02).pass).toBe(false);
    expect(compare(0, 0, 0.02).pass).toBe(true);
    expect(compare(0, 0.1, 0.02).pass).toBe(false);
    expect(compare(5, NaN, 0.02).pass).toBe(false);
  });
});

describe("runner behaviour", () => {
  it("passes a correct key, converting given units to SI", () => {
    const r = runProblem(load(fixture()));
    expect(r.status).toBe("pass");
    expect(r.asks[0].actual).toBeCloseTo(25, 9);
  });
  it("converts the answer unit: the same problem keyed in psi passes", () => {
    const r = runProblem(load(fixture({ asks: [{ quantity: "bearing pressure", unit: "psi", answer: 25 / 0.00689475729, tolerance: 0.02 }] })));
    expect(r.status).toBe("pass");
  });
  it("fails a wrong key, with the error reported", () => {
    const r = runProblem(load(fixture({ asks: [{ quantity: "bearing pressure", unit: "MPa", answer: 30, tolerance: 0.02 }] })));
    expect(r.status).toBe("fail");
    expect(r.asks[0].error).toBeCloseTo(1 / 6, 6);
  });
  it("respects a per-ask tolerance", () => {
    const loose = runProblem(load(fixture({ asks: [{ quantity: "bearing pressure", unit: "MPa", answer: 26, tolerance: 0.05 }] })));
    expect(loose.status).toBe("pass");
  });
  it("reports not covered when there is no solver", () => {
    expect(runProblem(load(fixture({ solver: undefined }))).status).toBe("notCovered");
  });
  it("counts keySuspect separately even when the solver disagrees", () => {
    const p = fixture({ asks: [{ quantity: "bearing pressure", unit: "MPa", answer: 30, tolerance: 0.02 }], keySuspect: { reason: "key appears to use the wrong area" } });
    expect(runProblem(load(p)).status).toBe("keySuspect");
    expect(runProblem(load({ ...p, solver: undefined })).status).toBe("keySuspect");
  });
  it("fails, not crashes, on an unknown solver or a throwing one", () => {
    const unknown = runProblem(load(fixture({ solver: { fn: "noSuchSolver", args: {}, pick: { "bearing pressure": "" } } })));
    expect(unknown.status).toBe("fail");
    expect(unknown.message).toMatch(/no solver/);
    const missingArg = runProblem(load(fixture({ solver: { fn: "bearingPressure", args: { load: "F" }, pick: { "bearing pressure": "" } } })));
    expect(missingArg.status).toBe("fail");
  });
  it("section report counts and exit code", () => {
    const mk = (id: string, topic: string, over: Partial<ProblemInput>) => ({ file: id, problem: load(fixture({ id, topic, ...over })) });
    const bad = { asks: [{ quantity: "bearing pressure", unit: "MPa", answer: 99, tolerance: 0.02 }] };
    const loaded = [
      mk("a", "II.A", {}),
      mk("b", "II.B", bad),
      mk("c", "II.C", { solver: undefined }),
      mk("d", "III.A", { ...bad, keySuspect: { reason: "x" } }),
    ];
    const rep = buildReport(loaded);
    const II = rep.sections.find((s) => s.id === "II")!;
    expect(II).toMatchObject({ problems: 3, passed: 1, failed: 1, notCovered: 1, keySuspect: 0, questions: [17, 26] });
    expect(rep.sections.find((s) => s.id === "III")).toMatchObject({ problems: 1, keySuspect: 1, failed: 0 });
    expect(rep.passRate).toBe(0.5);
    expect(exitCode(rep)).toBe(1);
    const ok = buildReport([mk("a", "II.A", {}), mk("d", "III.A", { ...bad, keySuspect: { reason: "x" } }), mk("c", "II.C", { solver: undefined })]);
    expect(exitCode(ok)).toBe(0);
    expect(buildReport([{ file: "broken.json", error: "invalid JSON" }]).invalid).toHaveLength(1);
    expect(exitCode(buildReport([{ file: "broken.json", error: "x" }]))).toBe(1);
  });
  it("plan-reference and original problems pass against src/eng and are not counted as externally keyed", () => {
    const rep = buildReport(loadProblems([join(bench, "problems", "original"), join(bench, "problems", "plan-reference")], root));
    expect(rep.invalid).toEqual([]);
    expect(rep.failures).toEqual([]);
    expect(rep.totals.passed).toBeGreaterThanOrEqual(10);
    expect(rep.totals.publishedPassed).toBe(0);
    for (const r of rep.results) expect(["plan-reference", "original"]).toContain(r.keyOrigin);
    const snap = rep.results.find((r) => r.id === "snapfit-bayer-pc")!;
    expect(snap.topic).toBe("II.C");
    expect(rep.results.filter((r) => r.id.startsWith("fit-")).every((r) => r.topic === "VI.B")).toBe(true);
    expect(rep.results.find((r) => r.id === "pressfit-lame-steel")!.topic).toBe("II.I");
  });
  it("counts only published keys as externally keyed; a key origin is stated, never assumed", () => {
    const ocw = { id: "fixture", title: "Fixture", url: "https://ocw.mit.edu/courses/fixture/", license: "CC BY-NC-SA 4.0", locator: "problem 1" };
    const mk = (id: string, keyOrigin: "published" | "plan-reference" | "original") => ({ file: id, problem: load(fixture({ id, keyOrigin, ...(keyOrigin === "published" ? { source: ocw } : {}) })) });
    const rep = buildReport([mk("a", "published"), mk("b", "published"), mk("c", "plan-reference"), mk("d", "original")]);
    expect(rep.totals.passed).toBe(4);
    expect(rep.totals.publishedPassed).toBe(2);
    expect(rep.sections.find((s) => s.id === "II")!.publishedPassed).toBe(2);
    // no keyOrigin: refused (it used to default to published)
    const { keyOrigin: _k, ...bare } = fixture({ source: ocw });
    expect(parseProblem(JSON.stringify(bare)).error).toMatch(/keyOrigin/);
    // a published key must cite a fetchable source on a listed host, with a locator
    expect(parseProblem(JSON.stringify(fixture({ keyOrigin: "published" }))).error).toMatch(/must cite an https URL on one of ocw\.mit\.edu/);
    expect(parseProblem(JSON.stringify(fixture({ keyOrigin: "published", source: { ...ocw, url: "http://ocw.mit.edu/x" } }))).error).toMatch(/https URL/);
    expect(parseProblem(JSON.stringify(fixture({ keyOrigin: "published", source: { ...ocw, url: "https://example.com/solution" } }))).error).toMatch(/https URL/);
    expect(parseProblem(JSON.stringify(fixture({ keyOrigin: "published", source: { ...ocw, locator: " " } }))).error).toMatch(/locator/);
    // a plan-reference or original problem carries no URL it was not read from
    expect(parseProblem(JSON.stringify(fixture({ keyOrigin: "plan-reference", source: { ...ocw } }))).error).toMatch(/must not carry a URL/);
    expect(parseProblem(JSON.stringify(fixture({ keyOrigin: "original", source: { ...ocw } }))).error).toMatch(/must not carry a URL/);
    // the held-out exam loader, and only it, names the default
    expect(parseProblem(JSON.stringify(bare), { defaultKeyOrigin: "published" }).error).toBeUndefined();
  });

});
