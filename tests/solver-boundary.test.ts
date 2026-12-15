// Solvers that call the catalog through the tool boundary (package 104): the same answers as the old path, the
// boundary's refusals, no private conversion in a converted solver, and the calls each solver makes.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ENTRY, pair, usesBoundary } from "../benchmark/solver-types";
import { SOLVERS, boundaryCall, resolveArgs } from "../benchmark/solvers";
import { loadProblems, parseProblem, runProblem } from "../benchmark/runner";
import { unitDimension } from "../benchmark/units";
import { findCalc } from "../src/eng/catalog";
import type { Problem, ProblemInput } from "../benchmark/schema";

const ROOT = new URL("..", import.meta.url).pathname;
const published = loadProblems([`${ROOT}benchmark/problems`], ROOT).flatMap((l) => (l.problem ? [l.problem] : []));
const usingNew = (name: string): Problem[] => published.filter((p) => p.solver?.fn === name);

// Answers of the old path (solver converting the givens itself and calling src/eng), recorded before the solvers moved,
// in the unit of each ask. Keyed by problem id, then by ask quantity.
const OLD: Record<string, Record<string, number>> = {
  "2002-hw1-afm-cantilever-stiffness": { "stiffness": 0.10992849510972304 },
  "2002-hw1-bacteria-cantilever": { "natural frequency": 185495.55830406732, "frequency shift": -3266.118029278605 },
  "2002-quiz2-part-mass": { "mass": 0.09828 },
  "2002-hw5-7075-edge-crack-stress": { "fracture stress": 192.3471709078336 },
  "2002-quiz2-tank-fracture-toughness": { "stress intensity at fracture": 161.2742113382547 },
  "1050-ps4-thin-can-stresses": { "axial stress": 9599.999999999998, "hoop stress": 19199.999999999996 },
  "1050-ps8-plastic-torque-ratio": { "limit torque / yield torque": 1.3333333333333333 },
  "1050-ps1-block-on-incline": { "F/W to start motion up": 1.6835256420356395, "F/W to prevent sliding down": 0.37806705649457323 },
  "2003-final-isolation-bearings": { "transmissibility": 0.13039725029885588, "response frequency": 10 },
  "2007-exam2-pneumatic-piston-force": { "piston force": 47.1238898038469 },
};

describe("the same answers through the boundary as through the old path", () => {
  const converted = Object.keys(ENTRY);
  for (const name of converted)
    for (const p of usingNew(name))
      it(`${name}: ${p.id}`, () => {
        const old = OLD[p.id];
        expect(old, `no recorded old answer for ${p.id}`).toBeDefined();
        const r = runProblem(p);
        expect(r.message).toBeUndefined();
        expect(r.status).toBe("pass");
        expect(r.asks.map((a) => a.quantity).sort()).toEqual(Object.keys(old).sort());
        for (const a of r.asks) expect(Math.abs(a.actual! - old[a.quantity]) <= 1e-9 * Math.abs(old[a.quantity]) + 1e-12, `${a.quantity}: ${a.actual} against ${old[a.quantity]}`).toBe(true);
      });
  it("every converted solver is run by at least one recorded problem, or says it is not", () => {
    const unrun = converted.filter((n) => usingNew(n).length === 0);
    expect(unrun).toEqual([]);
  });
});

describe("a given of another dimension is refused by the boundary", () => {
  for (const name of Object.keys(ENTRY))
    for (const p of usingNew(name)) {
      const used = Object.values(p.solver!.args).filter((v): v is string => typeof v === "string" && v in p.givens && typeof p.givens[v].value === "number");
      if (used.length === 0) continue; // the solver's arguments are literals: nothing to give in a wrong unit
      it(`${name}: ${p.id}`, () => {
        const g = used[0];
        const wrong = unitDimension(p.givens[g].unit) === unitDimension("kg") ? "s" : "kg";
        const bad: Problem = { ...p, givens: { ...p.givens, [g]: { ...p.givens[g], unit: wrong } } };
        const r = runProblem(bad);
        expect(r.status).toBe("fail");
        expect(r.message).toMatch(/solver threw: .*declared in .* but was given in /);
      });
    }
});

describe("no private conversion in a converted solver", () => {
  const text = ["solvers.ts", "solvers-mechanics.ts", "solvers-machines.ts"].map((f) => readFileSync(`${ROOT}benchmark/${f}`, "utf8")).join("\n").split("\n");
  /** The lines of the solver's own block: from its key to the next key at the same indentation. */
  const block = (name: string): string[] => {
    const i = text.findIndex((l) => l.startsWith(`  ${name}: `));
    expect(i, `solver ${name} not found`).toBeGreaterThanOrEqual(0);
    let j = i + 1;
    while (j < text.length && !/^  (\w+|\/\/)/.test(text[j]) && !/^[}\]]/.test(text[j])) j++;
    return text.slice(i, j);
  };
  const forbidden = [/\bconvert\(/, /\*\s*1e-?\d/, /\/\s*1000\b/, /Math\.PI\s*\/\s*180/, /\beng\./, /\bpositional\(/, /\bobjectArg\(/];
  for (const name of Object.keys(ENTRY))
    it(name, () => {
      for (const line of block(name)) {
        if (line.includes("// solver arithmetic")) continue;
        for (const f of forbidden) expect(f.test(line), `${name}: ${line.trim()}`).toBe(false);
      }
    });
});

describe("ENTRY lists what each solver calls", () => {
  it("lists exactly the solvers of the new kind, apart from the ones reported as not moved", () => {
    expect(Object.keys(ENTRY).sort()).toEqual(Object.keys(SOLVERS).filter((n) => usesBoundary(SOLVERS[n])).sort());
  });
  it("every id exists in the catalog", () => {
    for (const [name, ids] of Object.entries(ENTRY)) for (const id of ids) expect(findCalc(id), `${name}: ${id}`).toBeDefined();
  });
  for (const name of Object.keys(ENTRY))
    for (const p of usingNew(name))
      it(`${name} calls exactly its ids on ${p.id}`, () => {
        const seen: string[] = [];
        SOLVERS[name].run(resolveArgs(p), (id, args) => (seen.push(id), boundaryCall(id, args)));
        expect([...new Set(seen)].sort()).toEqual([...ENTRY[name]].sort());
      });
});

describe("registry", () => {
  it("75 solvers, none defined twice (loading the registry throws on a duplicate)", () => {
    expect(Object.keys(SOLVERS)).toHaveLength(75);
  });
});

describe("a solver of the new kind must return {value, unit} at the picked path", () => {
  const source = { id: "fixture", title: "Fixture", url: "none", license: "original", locator: "n/a" };
  const problem = (pickUnit?: string): ProblemInput => ({
    id: "fx-leaf", topic: "II.A", keyOrigin: "original", source, statement: "A snap-fit root strain.",
    givens: { t: { value: 1.5, unit: "mm" }, y: { value: 1.2, unit: "mm" }, L: { value: 8, unit: "mm" } },
    asks: [{ quantity: "strain", unit: "1", answer: 0.0421875, tolerance: 1e-6 }],
    solver: { fn: "newKindFixture", args: { t: "t", y: "y", L: "L" }, pick: { strain: pickUnit ? { path: "strain", unit: pickUnit } : "strain" } },
  });
  const run = (p: ProblemInput) => {
    const r = parseProblem(JSON.stringify(p));
    if (!r.problem) throw new Error(r.error);
    return runProblem(r.problem);
  };
  const MESSAGE = 'solver "newKindFixture" is of the new kind and must return {value, unit} at "strain"';
  it("a bare number fails, with and without a unit on the pick", () => {
    SOLVERS.newKindFixture = { run: (a, call) => ({ strain: call("snapfit.strainAtRoot", { t: a.t, y: a.y, L: a.L }).value.value }) };
    try {
      for (const u of [undefined, "1"]) {
        const r = run(problem(u));
        expect(r.status).toBe("fail");
        expect(r.message).toContain(MESSAGE);
        expect(r.asks[0].actual).toBeNull();
      }
    } finally {
      delete SOLVERS.newKindFixture;
    }
  });
  it("a {value, unit} leaf passes, a reply of an entry or pair(...), and a pick unit must still agree with it", () => {
    try {
      SOLVERS.newKindFixture = { run: (a, call) => ({ strain: call("snapfit.strainAtRoot", { t: a.t, y: a.y, L: a.L }).value }) };
      expect(run(problem()).status).toBe("pass");
      expect(run(problem("1")).status).toBe("pass");
      expect(run(problem("%")).status).toBe("fail");
      SOLVERS.newKindFixture = { run: () => ({ strain: pair(0.0421875, "1") }) };
      expect(run(problem()).status).toBe("pass");
    } finally {
      delete SOLVERS.newKindFixture;
    }
  });
});
