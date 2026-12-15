// The calculation catalog: coverage of src/eng, uniqueness, units, worked examples and the call rules of runCalc.
import { join } from "node:path";
import { doorRuns, solverRuns, unitLabelCoverage } from "../benchmark/unitlabels";
import { buildReport, loadProblems, parseProblem, runProblem } from "../benchmark/runner";
import { pair, usesBoundary } from "../benchmark/solver-types";
import type { ProblemInput } from "../benchmark/schema";
import { describe, expect, it } from "vitest";
import * as eng from "../src/eng";
import { CALCS, EXCLUDED, findCalc, runCalc, searchCalcs, suggestCalcIds, CalcError } from "../src/eng/catalog";
import { convert, knownUnits } from "../benchmark/units";
import { SOLVERS } from "../benchmark/solvers";

const functionNames = Object.entries(eng).filter(([, v]) => typeof v === "function").map(([k]) => k);
const exportNames = Object.keys(eng);
const nameOf = (id: string) => id.slice(id.indexOf(".") + 1);
const moduleOf = (id: string) => id.slice(0, id.indexOf("."));

describe("catalog coverage", () => {
  it("every function exported from src/eng/index.ts is cataloged or excluded, and never both", () => {
    const cataloged = new Set(CALCS.map((c) => nameOf(c.id)));
    const missing = functionNames.filter((f) => !cataloged.has(f) && !(f in EXCLUDED));
    expect(missing).toEqual([]);
    for (const f of cataloged) expect(f in EXCLUDED, `${f} is both cataloged and excluded`).toBe(false);
  });

  it("every other export (constants, tables) is excluded with a reason, and no exclusion is stale", () => {
    for (const n of exportNames.filter((n) => !functionNames.includes(n))) expect(EXCLUDED[n], `${n} needs an exclusion reason`).toBeTruthy();
    for (const [n, why] of Object.entries(EXCLUDED)) {
      expect(exportNames, `EXCLUDED has "${n}" which src/eng does not export`).toContain(n);
      expect(why.length, n).toBeGreaterThan(5);
    }
  });

  it("every id is <module>.<function>, unique, and names a function of that module", async () => {
    const ids = CALCS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CALCS) {
      expect(c.id, c.id).toMatch(/^[a-z]+\.[A-Za-z0-9]+$/);
      const mod = (await import(`../src/eng/${moduleOf(c.id)}.ts`)) as Record<string, unknown>;
      expect(typeof mod[nameOf(c.id)], `${c.id}: no such function in src/eng/${moduleOf(c.id)}.ts`).toBe("function");
    }
  });

  it("has descriptive text, a short lower-case domain and a known keyed value on every entry", () => {
    for (const c of CALCS) {
      expect(c.title.length, c.id).toBeGreaterThan(5);
      expect(c.summary.length, c.id).toBeGreaterThan(10);
      expect(c.domain, c.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
      expect(["published", "plan-reference", "none"], c.id).toContain(c.keyed);
      expect(c.example.origin.length, c.id).toBeGreaterThan(10);
      expect(Object.keys(c.results).length, c.id).toBeGreaterThan(0);
    }
  });
});

describe("units", () => {
  it("every unit string of every argument and result is known to benchmark/units.ts", () => {
    const known = new Set(knownUnits());
    for (const c of CALCS) {
      for (const [n, a] of Object.entries(c.args)) expect(known.has(a.unit), `${c.id} argument ${n}: unknown unit "${a.unit}"`).toBe(true);
      for (const [n, r] of Object.entries(c.results)) expect(known.has(r.unit), `${c.id} result ${n}: unknown unit "${r.unit}"`).toBe(true);
    }
  });

  it("agrees with the unit a benchmark solver of the same name declares, for every entry that has one", () => {
    const r = unitLabelCoverage(CALCS);
    expect(r.mismatches).toEqual([]);
    expect(r.unconfirmed.length + r.confirmed).toBe(CALCS.length);
    // A solver of the new kind declares nothing: the declarations alone confirm only the old-kind solvers' entries.
    // The labels of the converted solvers are confirmed by the run record at the door; with it nothing is lost:
    // at least the 39 entries that had a confirmed label before the conversion, 18 entries and 98 labels on the published-run basis.
    const full = fullCoverage();
    expect(full.mismatches).toEqual([]);
    expect(full.unconfirmed.length + full.confirmed).toBe(CALCS.length);
    expect(full.confirmed).toBeGreaterThanOrEqual(39);
    expect(full.byBasis["published-run"]).toBeGreaterThanOrEqual(18);
    expect(full.labelCounts.byBasis["published-run"]).toBeGreaterThanOrEqual(98);
  });

  it("catches a label of the wrong dimension and an m/mm mix-up where a solver declares the unit, and lists the others as unconfirmed", () => {
    const withUnit = (id: string, where: "args" | "results", name: string, unit: string) =>
      CALCS.map((c) => (c.id === id ? { ...c, [where]: { ...c[where], [name]: { ...c[where][name], unit } } } : c));
    // wear.archardDepth argument s: m to mm
    const s = CALCS.find((c) => c.id === "wear.archardDepth")!.args.s.unit;
    expect(unitLabelCoverage(withUnit("wear.archardDepth", "args", "s", s === "m" ? "mm" : "m")).mismatches.map((m) => m.id)).toContain("wear.archardDepth");
    // a label that disagrees with its solver is not counted as confirmed
    const before = unitLabelCoverage(CALCS).entries.find((e) => e.id === "wear.archardDepth")!;
    const after = unitLabelCoverage(withUnit("wear.archardDepth", "args", "s", s === "m" ? "mm" : "m")).entries.find((e) => e.id === "wear.archardDepth")!;
    expect(after.argsConfirmed).toBe(before.argsConfirmed - 1);
    // vibration.staticDeflection and machineelements.shaftCriticalSpeedSingleMass have no declaration elsewhere: each is listed as unconfirmed
    const base = unitLabelCoverage(CALCS);
    expect(base.unconfirmed).toContain("vibration.staticDeflection");
    expect(base.unconfirmed).toContain("machineelements.shaftCriticalSpeedSingleMass");
  });
});

const here = join(__dirname, "..", "benchmark");
const fullRun = (() => {
  let memo: { loaded: ReturnType<typeof loadProblems>; report: ReturnType<typeof buildReport> } | undefined;
  return () => (memo ??= (() => { const loaded = loadProblems([join(here, "problems"), join(here, "private")], join(here, "..")); return { loaded, report: buildReport(loaded) }; })());
})();
/** The coverage as the page computes it: declarations of old-kind solvers, run records of passing problems at the door. */
function fullCoverage() {
  const { loaded, report } = fullRun();
  return unitLabelCoverage(CALCS, undefined, solverRuns(loaded, report), doorRuns(report, CALCS, loaded));
}
const source = { id: "fixture", title: "Fixture", url: "none", license: "original", locator: "n/a" };
const fixture = (over: Partial<ProblemInput> = {}) => {
  const origin = over.keyOrigin ?? "published";
  const r = parseProblem(JSON.stringify({
    id: "fx-door", topic: "II.A", source, statement: "A snap-fit root strain.",
    givens: { t: { value: 0.0015, unit: "m" }, y: { value: 1.2, unit: "mm" }, L: { value: 8, unit: "mm" } },
    asks: [{ quantity: "strain", unit: "1", answer: 0.0421875, tolerance: 1e-6 }],
    solver: { fn: "doorFixture", args: { t: "t", y: "y", L: "L" }, pick: { strain: "value" } },
    ...over,
    keyOrigin: "original",
  } as ProblemInput));
  if (!r.problem) throw new Error(r.error);
  // a published key must cite a source on an allowed host; the fixture only needs the origin the page reads
  r.problem.keyOrigin = origin;
  return r.problem;
};
const withFixture = <T,>(run: (a: Record<string, unknown>, call: (id: string, args: Record<string, unknown>) => Record<string, { value: unknown; unit: string }>) => unknown, f: () => T): T => {
  SOLVERS.doorFixture = { run: run as never };
  try {
    return f();
  } finally {
    delete SOLVERS.doorFixture;
  }
};

describe("unit labels of a solver of the new kind are confirmed by the run record at the door, and by nothing else", () => {
  const call = (a: Record<string, unknown>, c: (id: string, args: Record<string, unknown>) => Record<string, { value: unknown; unit: string }>) => c("snapfit.strainAtRoot", { t: a.t, y: a.y, L: a.L });
  it("records, per call, which argument arrived with a unit and which as a bare number; and which reply the picked leaf is", () => {
    const r = withFixture((a, c) => c("snapfit.strainAtRoot", { t: a.t, y: 1.2, L: a.L }), () => runProblem(fixture()));
    expect(r.status).toBe("pass");
    expect(r.door!.calls).toEqual([{ id: "snapfit.strainAtRoot", args: [{ name: "t", unit: "m" }, { name: "y", unit: null }, { name: "L", unit: "mm" }] }]);
    expect(r.door!.picks).toEqual([{ quantity: "strain", id: "snapfit.strainAtRoot", result: "value" }]);
  });
  it("a number the solver computed or re-labelled is not the entry's reply", () => {
    const own = withFixture((a, c) => ({ value: pair(call(a, c).value.value as number, "1") }), () => runProblem(fixture()));
    expect(own.status).toBe("pass");
    expect(own.door!.picks).toEqual([{ quantity: "strain", id: null, result: null }]);
    const relabelled = withFixture((a, c) => ({ value: { ...call(a, c).value } }), () => runProblem(fixture()));
    expect(relabelled.door!.picks[0].id).toBeNull();
  });
  it("an old-kind solver has no record", () => {
    expect(runProblem(fixture({ solver: { fn: "strainAtRoot", args: { t: "t", y: "y", L: "L", section: { literal: "constant" } }, pick: { strain: "" } } as never })).door).toBeUndefined();
  });
  it("only a passing problem's record confirms a label, the key origin gives the basis, a bare number confirms nothing and is listed", () => {
    const rec = (over: Partial<ProblemInput>, run: Parameters<typeof withFixture>[0]) => {
      const loaded = [{ file: "fx", problem: fixture(over) }] as never;
      return withFixture(run, () => {
        const report = buildReport(loaded);
        return { report, loaded, cov: unitLabelCoverage(CALCS, {}, {}, doorRuns(report, CALCS, loaded)) };
      });
    };
    const label = (cov: ReturnType<typeof unitLabelCoverage>, n: string) => cov.entries.find((e) => e.id === "snapfit.strainAtRoot")!.labels.find((l) => l.name === n)!.basis;
    const pub = rec({}, (a, c) => c("snapfit.strainAtRoot", { t: a.t, y: 1.2, L: a.L }));
    expect(label(pub.cov, "t")).toBe("published-run");
    expect(label(pub.cov, "L")).toBe("published-run");
    expect(label(pub.cov, "y")).toBeNull();
    expect(label(pub.cov, "value")).toBe("published-run");
    expect(pub.cov.bare).toEqual([{ id: "snapfit.strainAtRoot", arg: "y", problem: "fx-door" }]);
    const other = rec({ keyOrigin: "original" }, (a, c) => call(a, c) && c("snapfit.strainAtRoot", { t: a.t, y: a.y, L: a.L }));
    expect(label(other.cov, "t")).toBe("other-run");
    const failing = rec({ asks: [{ quantity: "strain", unit: "1", answer: 0.5, tolerance: 1e-6 }] }, (a, c) => call(a, c));
    expect(failing.report.results[0].status).toBe("fail");
    expect(label(failing.cov, "t")).toBeNull();
    // a solver declaring units by the old tables is not needed for a new-kind solver's labels: the run records are all there is
    const ownResult = rec({}, (a, c) => ({ value: pair(call(a, c).value.value as number, "1") }));
    expect(label(ownResult.cov, "t")).toBe("published-run");
    expect(label(ownResult.cov, "value")).toBeNull();
  });
  it("a new-kind solver's labels are not counted from a solver run count or a declaration: with no run record every label is unconfirmed", () => {
    const solverRunsOnly = { thinCylinderStresses: { published: 3, other: 0, publishedArgs: ["p", "t"], publishedResults: ["hoop"] } };
    expect(usesBoundary(SOLVERS.thinCylinderStresses)).toBe(true);
    const e = unitLabelCoverage(CALCS, undefined, solverRunsOnly).entries.find((x) => x.id === "stress.thinCylinderStresses")!;
    expect(e.labels.every((l) => l.basis === null)).toBe(true);
    expect(e.argsConfirmed + e.resultsConfirmed).toBe(0);
  });
  it("every entry that a passing problem sends through the door has at least one label on a run basis (so a later step cannot lose labels silently)", () => {
    const { loaded, report } = fullRun();
    const cov = fullCoverage();
    const runBasis = (id: string) => cov.entries.find((e) => e.id === id)!.labels.some((l) => l.basis === "published-run" || l.basis === "other-run");
    const origin = new Map(loaded.filter((l) => l.problem).map((l) => [l.problem!.id, l.problem!.solver?.fn]));
    let checked = 0;
    for (const r of report.results) {
      if (r.status !== "pass" || !r.door) continue;
      expect(usesBoundary(SOLVERS[origin.get(r.id)!]), r.id).toBe(true);
      for (const id of new Set(r.door.calls.map((k) => k.id))) {
        expect(runBasis(id), `${id} (called by ${origin.get(r.id)} in ${r.id})`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("unit labels are counted by label", () => {
  it("a label is on the published-run basis only when a published-key problem passes a value through that label", () => {
    // old-kind solver (the declaration confirms, the run record gives the basis): wear.archardDepth, solver archardDepth
    expect(usesBoundary(SOLVERS.archardDepth)).toBe(false);
    const runs = { archardDepth: { published: 1, other: 0, publishedArgs: ["k"], publishedResults: ["value"], otherArgs: ["p"], otherResults: [] } };
    const e = unitLabelCoverage(CALCS, undefined, runs).entries.find((x) => x.id === "wear.archardDepth")!;
    const basis = (n: string) => e.labels.find((l) => l.name === n)!.basis;
    expect(basis("k")).toBe("published-run");
    expect(basis("value")).toBe("published-run");
    expect(basis("p")).toBe("other-run");
    expect(basis("s")).toBe("not-run");
    // the same solver run by a published problem confirms no label that the problem does not use
    expect(unitLabelCoverage(CALCS, undefined, { archardDepth: { published: 1, other: 0 } }).entries.find((x) => x.id === "wear.archardDepth")!.labels.every((l) => l.basis !== "published-run")).toBe(true);
    // new-kind solver (stress.thinCylinderStresses): the run record at the door gives the basis, a label no run touches is unconfirmed
    expect(usesBoundary(SOLVERS.thinCylinderStresses)).toBe(true);
    const door = { runs: { "stress.thinCylinderStresses": { publishedArgs: ["p"], publishedResults: ["hoop"], otherArgs: ["radius"], otherResults: [] } }, bare: [] };
    const d = unitLabelCoverage(CALCS, undefined, {}, door).entries.find((x) => x.id === "stress.thinCylinderStresses")!;
    const dbasis = (n: string) => d.labels.find((l) => l.name === n)!.basis;
    expect(dbasis("p")).toBe("published-run");
    expect(dbasis("hoop")).toBe("published-run");
    expect(dbasis("radius")).toBe("other-run");
    expect(dbasis("torque")).toBeNull();
    // a solver that is merely run (a solver run count) confirms no label of a new-kind entry
    expect(unitLabelCoverage(CALCS, undefined, { thinCylinderStresses: { published: 1, other: 0 } }).entries.find((x) => x.id === "stress.thinCylinderStresses")!.labels.every((l) => l.basis === null)).toBe(true);
  });
});

describe("keyed", () => {
  it("is derived from the mutation evidence (tests/grades.test.ts compares it); both published and plan-reference entries exist", () => {
    expect(CALCS.some((c) => c.keyed === "published")).toBe(true);
    expect(CALCS.some((c) => c.keyed === "plan-reference")).toBe(true);
    for (const c of CALCS) if (c.keyedNote) expect(c.keyedNote.length, c.id).toBeGreaterThan(10);
  });
});

describe("worked examples", () => {
  for (const c of CALCS)
    it(`${c.id} reproduces its example`, () => {
      const r = runCalc(c.id, c.example.args);
      for (const [name, want] of Object.entries(c.example.expect)) {
        expect(c.results[name], `${c.id}: expect names unknown result "${name}"`).toBeTruthy();
        const got = r.results[name].value;
        expect(typeof got, `${c.id} ${name}`).toBe("number");
        const err = want === 0 ? Math.abs(got as number) : Math.abs((got as number) - want) / Math.abs(want);
        expect(err, `${c.id} ${name}: got ${got}, want ${want}`).toBeLessThanOrEqual(c.example.tolerance);
      }
      for (const name of Object.keys(c.example.args)) expect(c.args[name], `${c.id}: example uses unknown argument "${name}"`).toBeTruthy();
      expect(Object.keys(c.example.expect).length).toBeGreaterThan(0);
    });
});

describe("runCalc", () => {
  it("reports the units with every result and does not convert silently", () => {
    const mm = runCalc("snapfit.thicknessForStrain", { eps: 0.02, y: 2.4, L: 19, section: "taper-thickness" });
    expect(mm.results.value.unit).toBe("mm");
    // the same lengths written in inches are read as millimetres: the arguments are taken in the stated unit, never converted
    const inch = runCalc("snapfit.thicknessForStrain", { eps: 0.02, y: 2.4 / 25.4, L: 19 / 25.4, section: "taper-thickness" });
    expect(inch.results.value.value as number).toBeCloseTo((mm.results.value.value as number) / 25.4, 9);
  });

  it("rejects an unknown argument name and lists the arguments", () => {
    expect(() => runCalc("snapfit.strainAtRoot", { t: 1, y: 1, L: 8, thickness: 2 })).toThrow(/unknown argument.*"thickness"[\s\S]*t \[mm\]/);
  });

  it("rejects a missing required argument and lists every argument with its unit", () => {
    try {
      runCalc("snapfit.strainAtRoot", { t: 1.5 });
      expect.unreachable();
    } catch (e) {
      const m = (e as Error).message;
      expect(e).toBeInstanceOf(CalcError);
      expect(m).toMatch(/missing required argument\(s\) "y", "L"/);
      for (const frag of ["t [mm]", "y [mm]", "L [mm]", "section [-]", "Q [1]"]) expect(m).toContain(frag);
    }
  });

  it("rejects wrong types, values outside an enumeration and non-finite arguments", () => {
    expect(() => runCalc("snapfit.strainAtRoot", { t: "1.5", y: 1, L: 8 })).toThrow(/finite number in mm/);
    expect(() => runCalc("snapfit.strainAtRoot", { t: 1, y: 1, L: Infinity })).toThrow(/finite number/);
    expect(() => runCalc("snapfit.strainAtRoot", { t: 1, y: 1, L: 8, section: "round" })).toThrow(/one of constant, taper-thickness, taper-width/);
    expect(() => runCalc("stress.rosetteStrains", { anglesDeg: [0, 45], readings: [1, 2, 3] })).toThrow(/exactly 3/);
  });

  it("makes a non-finite numeric result an error", () => {
    // a 90 degree ramp needs an infinite force
    expect(() => runCalc("snapfit.axialForce", { P: 10, mu: 0.5, angleDeg: 90 })).toThrow(/not finite/);
    // a result that is unbounded inside a larger result is null with a warning, not a number
    const r = runCalc("snapfit.analyzeSnap", { L: 8, b: 5, t: 1.5, y: 1.2, E: 2300, mu: 0.5, returnAngleDeg: 90 });
    expect(r.results.retention.value).toBeNull();
    expect(r.results.selfLocking.value).toBe(true);
    expect(r.warnings.join(" ")).toMatch(/retention/);
  });

  it("turns a failure inside a function into a message with the arguments", () => {
    expect(() => runCalc("fits.IT", { grade: 7, size: 600 })).toThrow(/fits\.IT failed:.*500 mm[\s\S]*size \[mm\]/);
  });

  it("answers an unknown id with the nearest ids", () => {
    try {
      runCalc("snapfit.strainAtRoots", { t: 1, y: 1, L: 8 });
      expect.unreachable();
    } catch (e) {
      expect((e as CalcError).code).toBe("unknown-id");
      expect((e as CalcError).suggestions[0]).toBe("snapfit.strainAtRoot");
    }
    expect(suggestCalcIds("strain at root")).toContain("snapfit.strainAtRoot");
  });

  it("accepts null for an optional argument as absent", () => {
    const a = runCalc("snapfit.strainAtRoot", { t: 1.5, y: 1.2, L: 8, section: null, Q: null });
    expect(a.results.value.value).toBeCloseTo(0.0421875, 9);
  });
});

describe("findCalc and searchCalcs", () => {
  it("finds by id and searches by words in the id, title and summary", () => {
    expect(findCalc("snapfit.strainAtRoot")?.domain).toBe("snap-fit");
    expect(findCalc("nope.nothing")).toBeUndefined();
    expect(searchCalcs("snap fit strain").map((c) => c.id)).toContain("snapfit.strainAtRoot");
    expect(searchCalcs("critical crack length")[0].id).toMatch(/^fracture\./);
    expect(searchCalcs("natural frequency", "vibration").every((c) => c.domain === "vibration")).toBe(true);
    expect(searchCalcs("", "gears").length).toBeGreaterThan(3);
    expect(searchCalcs("xyzzy")).toEqual([]);
    expect(searchCalcs("stress", undefined, 3)).toHaveLength(3);
  });
});

describe("range guards in src/eng", () => {
  it("returns a thrown error as a CalcError carrying the function's message", () => {
    const cases: [string, Record<string, number>][] = [
      ["endurance.sizeFactor", { d: 1000 }],
      ["vibration.logarithmicDecrementFromDampingRatio", { dampingRatio: 1.2 }],
      ["machineelements.wahlFactor", { springIndex: 0.5 }],
    ];
    for (const [id, args] of cases) {
      expect(findCalc(id), id).toBeTruthy();
      expect(() => runCalc(id, args), id).toThrow(/failed:/);
    }
  });
});

describe("electromechanical and related units", () => {
  const cases: [number, string, string, number][] = [
    [1, "um/(m.K)", "1/K", 1e-6],
    [55.847, "g/mol", "kg/mol", 0.055847],
    [1, "V.s/rad", "N.m/A", 1],
    [2, "L", "mm3", 2e6],
    [1e6, "N.m2", "N.mm2", 1e12],
  ];
  for (const [v, from, to, want] of cases)
    it(`converts ${v} ${from} to ${want} ${to}`, () => expect(convert(v, from, to)).toBeCloseTo(want, 9));
  it("knows V, ohm, T, MPa.m/s and 1/mol, each only convertible to its own dimension", () => {
    for (const u of ["V", "ohm", "T", "MPa.m/s", "1/mol", "N.mm2"]) {
      expect(knownUnits()).toContain(u);
      expect(convert(3, u, u)).toBe(3);
    }
    expect(() => convert(1, "V", "ohm")).toThrow(/different dimensions/);
  });
});

describe("fits.gradeForTolerance on a table value", () => {
  it("gives IT7 for 21 um at 25 mm, whichever unit the tolerance was converted through", async () => {
    const { gradeForTolerance, gradeRequiredForTolerance } = await import("../src/eng/fits");
    const { convert } = await import("../benchmark/units");
    const ex = findCalc("fits.gradeForTolerance")!.example;
    expect(ex.args).toEqual({ size: 25, toleranceUm: 21 });
    expect(ex.expect).toEqual({ required: 7, containing: 7 });
    for (const unit of ["um", "mm", "cm", "m", "km"]) expect(gradeRequiredForTolerance(25, convert(convert(21, "um", unit), unit, "um")), unit).toBe(7);
    for (const unit of ["um", "mm", "cm", "m", "km"]) expect(gradeForTolerance(25, convert(convert(21, "um", unit), unit, "um")), unit).toBe(7);
    // the values a unit conversion really produces for 21 um, among them one just below 21
    for (const x of [21, 20.999999999999996, 21.000000000000004, 21 * (1 - 1e-10)]) expect(gradeForTolerance(25, x), String(x)).toBe(7);
    // the margin is a rounding allowance, not a change of grade: 21.01 um is already IT8
    expect(gradeForTolerance(25, 21.01)).toBe(8);
    expect(gradeForTolerance(25, 20.9)).toBe(7);
    // the two questions differ off a table value: 40 mm, 30 um is held by IT7 (25 um) and falls in IT8 (39 um); 20.9 um at 25 mm needs IT6
    expect(gradeRequiredForTolerance(40, 30)).toBe(7);
    expect(gradeForTolerance(40, 30)).toBe(8);
    expect(gradeRequiredForTolerance(25, 21.01)).toBe(7);
    expect(gradeRequiredForTolerance(25, 20.9)).toBe(6);
    expect(() => gradeRequiredForTolerance(25, 1)).toThrow(/narrower than IT4/);
  });
});

describe("the lead's rulings on the second-author findings (round 6)", () => {
  const calc = (id: string) => findCalc(id)!;
  it("C1: fits.gradeForTolerance returns required and containing, and no value", () => {
    const c = calc("fits.gradeForTolerance");
    expect(Object.keys(c.results).sort()).toEqual(["containing", "required"]);
    expect(c.summary).toMatch(/required.*coarsest.*at most/);
    expect(c.summary).toMatch(/containing.*finest.*at least/);
  });
  it("C2: the size factor summary says that sizes below 2.79 mm and above 254 mm are refused", () => {
    expect(calc("endurance.sizeFactor").summary).toMatch(/below 2\.79 mm and above 254 mm are refused/);
    expect(() => runCalc("endurance.sizeFactor", { d: 2.2 })).toThrow(/outside the valid range 2\.79 to 254 mm/);
  });
  it("C3: the surface factor summary names the edition and the revised table; the numbers do not change", () => {
    const s = calc("endurance.surfaceFactor").summary;
    expect(s).toMatch(/9th and 10th editions/);
    expect(s).toMatch(/11th edition.*lower/);
    expect(runCalc("endurance.surfaceFactor", { Sut: 600, finish: "machined" }).results.value.value).toBeCloseTo(0.82788, 4);
  });
  it("C4: the snap-fit section constants are the exact integrals, and the description says the guide rounds them", async () => {
    const { SECTION_C } = await import("../src/eng/snapfit");
    expect(SECTION_C["taper-thickness"]).toBeCloseTo(4 * (4 * Math.log(2) - 2.5), 14);
    expect(SECTION_C["taper-width"]).toBeCloseTo((8 / 27) * (1.5 + Math.log(4)), 14);
    expect(SECTION_C["taper-thickness"]).toBeCloseTo(1.090355, 6);
    expect(SECTION_C["taper-width"]).toBeCloseTo(0.855198, 6);
    expect(calc("snapfit.analyzeSnap").args.section.description).toMatch(/rounds these to 1\.09 and 0\.86/);
  });
  it("C5: descriptions state what the second authors had to assume", () => {
    expect(calc("motors.dcMotorTorqueConstantFromGeometry").args.turns.description).toMatch(/two active conductors/);
    expect(calc("machineelements.bearingL10Life").args.kind.description).toMatch(/default ball/);
    expect(calc("stress.principalStressesPlane").results.angle2.description).toMatch(/\(-90, 90\]/);
    expect(calc("thermalstress.thermalGradientCantileverTipHeld").results.rootStress.description).toMatch(/compression on the warmer/);
    expect(calc("thermalstress.laminateUniformHeating").results.thicknessChange.description).toMatch(/Poisson/);
    expect(calc("beams.microcantileverResonance").results.omega.description).toMatch(/without the added mass/);
    expect(calc("snapfit.analyzeSnap").results.verdict.description).toMatch(/over-strained when strain\/permissible is above 1, marginal from 0\.8/);
    for (const id of ["endurance.goodmanSafetyFactor", "endurance.soderbergSafetyFactor", "endurance.gerberSafetyFactor"]) expect(calc(id).summary, id).toMatch(/compressive \(negative\) mean stress/);
  });
  it("C5: at a negative mean stress the three criteria return Se/sa (the mean is taken as zero)", () => {
    const n = (id: string, extra: Record<string, number>) => runCalc(id, { sa: 100, sm: -50, Se: 200, ...extra }).results.value.value;
    expect(n("endurance.goodmanSafetyFactor", { Sut: 600 })).toBe(2);
    expect(n("endurance.soderbergSafetyFactor", { Sy: 300 })).toBe(2);
    expect(n("endurance.gerberSafetyFactor", { Sut: 600 })).toBe(2);
  });
});
