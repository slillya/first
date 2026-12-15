// The calculation boundary shared by the tool call (calc_run) and the benchmark solvers: units converted to the
// entry's labels for numbers, lists and objects; refusals; the same answer from the tool and from callCalc; and
// old and new solvers running side by side.
import { describe, expect, it } from "vitest";
import { callCalc, convertInputs, ToolError } from "../server/mcp/boundary";
import { callTool, createTools } from "../server/mcp/tools";
import { CALCS, findCalc } from "../src/eng/catalog";
import { SOLVERS } from "../benchmark/solvers";
import { ENTRY, pair, usesBoundary } from "../benchmark/solver-types";
import { parseProblem, runProblem } from "../benchmark/runner";
import type { ProblemInput } from "../benchmark/schema";

const conv = (id: string, args: Record<string, unknown>) => convertInputs(findCalc(id), args);

describe("scalars", () => {
  it("converts {value, unit} to the label and leaves a plain number alone", () => {
    expect(conv("snapfit.strainAtRoot", { t: { value: 0.0015, unit: "m" }, y: 1.2, L: { value: 0.8, unit: "cm" } }).args).toEqual({ t: 1.5, y: 1.2, L: 8 });
  });
  it("refuses another dimension and an unknown unit, naming the argument", () => {
    expect(() => conv("snapfit.strainAtRoot", { t: { value: 1, unit: "kg" }, y: 1, L: 1 })).toThrow(/argument "t" is declared in mm but was given in kg/);
    expect(() => conv("snapfit.strainAtRoot", { t: { value: 1, unit: "furlong" }, y: 1, L: 1 })).toThrow(/unknown unit "furlong"/);
    expect(() => conv("snapfit.strainAtRoot", { t: { value: 1, unit: "mm" }, nope: 1 })).toThrow(ToolError);
  });
});

describe("lists and objects are converted per element and per field", () => {
  it("a list: elementwise, or as {value: [..], unit} for the whole list", () => {
    const id = "machineelements.shaftCriticalSpeedRayleigh";
    const a = conv(id, { masses: [{ value: 1000, unit: "g" }, 2], deflections: { value: [0.1, 0.2], unit: "cm" } }).args;
    expect(a.masses).toEqual([1, 2]);
    expect(a.deflections).toEqual([1, 2]);
    expect(() => conv(id, { masses: [{ value: 1, unit: "mm" }, 2] })).toThrow(/argument "masses\[0\]" is declared in kg but was given in mm/);
    expect(() => conv(id, { deflections: { value: [1, 2], unit: "kg" } })).toThrow(/"deflections\[0\]"/);
  });
  it("a list of objects with field units: each named field in its own unit", () => {
    const r = conv("statics.rigidBeamPinnedOnSprings", { load: 1, loadPos: 1, springs: [{ pos: { value: 0.1, unit: "m" }, k: { value: 5000, unit: "N/m" } }, { pos: 200, k: 3 }] });
    expect(r.args.springs).toEqual([{ pos: 100, k: 5 }, { pos: 200, k: 3 }]);
    expect(Object.keys(r.given)).toEqual(["springs"]);
    expect(() => conv("statics.rigidBeamPinnedOnSprings", { springs: [{ pos: { value: 1, unit: "N" }, k: 1 }] })).toThrow(/argument "springs\[0\]\.pos" is declared in mm but was given in N/);
  });
  it("an object with one unit for all of it (a polygon in mm), at any depth", () => {
    expect(conv("sections.polygonSection", { vertices: [[{ value: 0, unit: "m" }, 0], [{ value: 0.01, unit: "m" }, 0], [0, { value: 1, unit: "cm" }]] }).args.vertices).toEqual([[0, 0], [10, 0], [0, 10]]);
  });
  it("every list or object argument of the catalog declares a unit or the unit of each field", () => {
    for (const c of CALCS)
      for (const [n, a] of Object.entries(c.args)) {
        if ((a.kind ?? "number") !== "object" && a.kind !== "number[]") continue;
        expect(a.unit !== "-" || (a.fields !== undefined && Object.keys(a.fields).length > 0), `${c.id}.${n}`).toBe(true);
      }
  });
});

describe("one boundary for the tool and the solvers", () => {
  it("callCalc and calc_run give the same results and the same refusals", async () => {
    const args = { t: { value: 1.5, unit: "mm" }, y: { value: 0.12, unit: "cm" }, L: 8 };
    const direct = callCalc("snapfit.strainAtRoot", args);
    const tool = JSON.parse((await callTool(createTools(), "calc_run", { id: "snapfit.strainAtRoot", args })).text);
    expect(tool.results).toEqual(JSON.parse(JSON.stringify(direct.run.results)));
    expect(direct.run.results.value.unit).toBe("1");
    expect(tool.inputs.y).toEqual({ value: 1.2, unit: "mm", given: { value: 0.12, unit: "cm" } });
    const bad = await callTool(createTools(), "calc_run", { id: "snapfit.strainAtRoot", args: { t: { value: 1, unit: "kg" }, y: 1, L: 1 } });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/declared in mm but was given in kg/);
    expect(() => callCalc("snapfit.noSuchThing", {})).toThrow(/unknown calculation/);
  });
  it("a list given in other units gives the same answer as the converted list", async () => {
    const id = "statics.rigidBeamPinnedOnSprings";
    const a = callCalc(id, { load: { value: 1, unit: "kN" }, loadPos: 300, springs: [{ pos: { value: 0.1, unit: "m" }, k: { value: 5000, unit: "N/m" } }, { pos: 200, k: 3 }] }).run.results;
    const b = callCalc(id, { load: 1000, loadPos: 300, springs: [{ pos: 100, k: 5 }, { pos: 200, k: 3 }] }).run.results;
    expect(a).toEqual(b);
  });
});

const source = { id: "fixture", title: "Fixture", url: "none", license: "original", locator: "n/a" };
const problem = (over: Partial<ProblemInput>): ProblemInput => ({
  id: "fx-b", topic: "II.A", keyOrigin: "original", source, statement: "A snap-fit root strain.",
  givens: { t: { value: 0.0015, unit: "m" }, y: { value: 1.2, unit: "mm" }, L: { value: 0.8, unit: "cm" } },
  asks: [{ quantity: "strain", unit: "1", answer: 0.0421875, tolerance: 1e-6 }],
  solver: { fn: "newKindFixture", args: { t: "t", y: "y", L: "L" }, pick: { strain: "value" } },
  ...over,
});
const run = (p: ProblemInput) => {
  const r = parseProblem(JSON.stringify(p));
  if (!r.problem) throw new Error(r.error);
  return runProblem(r.problem);
};

describe("old and new solvers side by side", () => {
  it("a solver of the new kind gets the givens in the problem's units and the unit of its answer from the entry", () => {
    SOLVERS.newKindFixture = { run: (a, call) => call("snapfit.strainAtRoot", { t: a.t, y: a.y, L: a.L }) };
    try {
      expect(usesBoundary(SOLVERS.newKindFixture)).toBe(true);
      expect(run(problem({})).status).toBe("pass");
      // the answer keyed in per cent: the unit comes from the entry's reply ("1"), the checker converts
      expect(run(problem({ asks: [{ quantity: "strain", unit: "%", answer: 4.21875, tolerance: 1e-6 }] })).status).toBe("pass");
      // a given of another dimension is refused by the boundary and the problem fails
      const wrong = run(problem({ givens: { t: { value: 1.5, unit: "kg" }, y: { value: 1.2, unit: "mm" }, L: { value: 8, unit: "mm" } } }));
      expect(wrong.status).toBe("fail");
      expect(wrong.message).toMatch(/declared in mm but was given in kg/);
      // the solver's own arithmetic is stated with its unit
      SOLVERS.newKindFixture = { run: (a, call) => ({ twice: pair((call("snapfit.strainAtRoot", { t: a.t, y: a.y, L: a.L }).value.value as number) * 2, "1") }) };
      expect(run(problem({ asks: [{ quantity: "strain", unit: "1", answer: 0.084375, tolerance: 1e-6 }], solver: { fn: "newKindFixture", args: { t: "t", y: "y", L: "L" }, pick: { strain: "twice" } } })).status).toBe("pass");
    } finally {
      delete SOLVERS.newKindFixture;
    }
  });
  it("a solver of the old kind is unchanged: it still declares units, and receives numbers", () => {
    const old = SOLVERS.strainAtRoot;
    expect(usesBoundary(old)).toBe(false);
    expect(old.args).toEqual({ t: "mm", y: "mm", L: "mm" });
    const r = run(problem({ solver: { fn: "strainAtRoot", args: { t: "t", y: "y", L: "L", section: { literal: "constant" } }, pick: { strain: "" } } }));
    expect(r.message ?? r.asks[0].actual).toBeCloseTo(0.0421875, 6);
    expect(r.status).toBe("pass");
  });
  it("the solvers of the new kind are exactly the keys of ENTRY plus the ones not moved; the registry has 75 solvers", () => {
    // not moved and of the old kind in the registry: none is listed here; torsionalForcedResponse stays old (ruling 6)
    const newKind = Object.keys(SOLVERS).filter((n) => usesBoundary(SOLVERS[n])).sort();
    expect(newKind).toEqual([...Object.keys(ENTRY)].sort());
    expect(usesBoundary(SOLVERS.torsionalForcedResponse)).toBe(false);
    expect(Object.keys(SOLVERS)).toHaveLength(75);
  });
});
