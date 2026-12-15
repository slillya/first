// Grades derived from the code, the benchmark, the tests and the stored mutation evidence (benchmark/grades.ts,
// benchmark/mutation.ts): the catalog's `keyed` field must agree with the evidence. Nothing here is a typed-in count.
import { afterAll, describe, expect, it } from "vitest";
import { callTool, createTools, defaultEnv } from "../server/mcp/tools";
import { CALCS } from "../src/eng/catalog";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { findCalc } from "../src/eng/catalog";
import { ROOT, RULE_TEST_FILES, computeGrades, countByGrade, nameOf, reviewRuleIds } from "../benchmark/grades";
import { EVIDENCE_FILE, verifiedEvidence, useStoredEvidenceText, verifyEvidence, verifyEvidenceText, candidates, currentInputsHash, killedBothWays, readEvidence, serializeEvidence, type Evidence, type Unit } from "../benchmark/mutation";
import { STALE_MESSAGE, evidenceProblem, gradeEntries, servedKeyed } from "../benchmark/reference/evidence";
import { COVERED } from "../benchmark/reference/covered";
import { importAudit } from "../benchmark/reference/audit-import";
import { checkManifest, readManifest, type AuditState } from "../benchmark/reference/published-keys";
import { SOLVERS } from "../benchmark/solvers";
import { SEED_RULES } from "../knowledge/seed-search";

// grades above V1 are taken only from evidence that a full re-run in this process reproduced
const verified = await verifiedEvidence();
// g: the grades as the page gives them, with the audit states of the manifest as they are (a V2 needs a confirmed published key);
// gc: the same evidence with every published key taken as confirmed, to test the mechanism that grants V2 while no audit has landed.
const g = computeGrades(undefined, undefined, verified.evidence ?? null);
const publishedIds = g.loaded.flatMap((l) => (l.problem?.keyOrigin === "published" ? [l.problem.id] : []));
const allConfirmed = new Map<string, AuditState>(publishedIds.map((id) => [id, "confirmed"]));
const gc = computeGrades(g.loaded, g.report, verified.evidence ?? null, undefined, allConfirmed);
const evidence = readEvidence()!;
const grade = (id: string) => gc.calculations.find((c) => c.id === id)!;

describe("mutation evidence", () => {
  it("is fresh: it was made from the files as they are now", () => {
    expect(readEvidence(), "mutation evidence is missing: run npm run mutation and commit benchmark/reference/mutation.json").toBeTruthy();
    expect(readEvidence()!.inputsHash === currentInputsHash() ? "fresh" : STALE_MESSAGE, STALE_MESSAGE).toBe("fresh");
    expect(g.evidenceProblem).toBeUndefined();
  });

  it("equals a full re-run of the mutants, byte for byte; a forged file with a fixed hash fails", async () => {
    // the whole check: the evidence is derived again from the code and the problems, never trusted for its content
    expect(await verifyEvidence(ROOT)).toBeUndefined();
    const stored = readFileSync(join(ROOT, EVIDENCE_FILE), "utf8");
    const forged = JSON.parse(stored) as Evidence;
    // a function the benchmark never calls gets made-up kills in both directions; the hash is the real one
    const fn = "keyShearStress";
    const e = forged.functions[fn];
    expect(e.calledInBenchmark).toBe(false);
    const pid = "2003-final-propeller-torsion";
    e.whole.up = [pid];
    e.whole.down = [pid];
    forged.inputsHash = currentInputsHash();
    expect(fn).toBeTruthy();
    expect(evidenceProblem(forged)).toBeUndefined(); // the hash check alone accepts it
    expect(await verifyEvidenceText(serializeEvidence(forged))).toMatch(/does not equal a fresh run/);
    expect(await verifyEvidenceText(undefined)).toMatch(/missing/);
  }, 300_000);

  describe("a forged kill with a valid hash", () => {
    const forgedText = () => {
      const forged = JSON.parse(readFileSync(join(ROOT, EVIDENCE_FILE), "utf8")) as Evidence;
      const u = forged.functions.archardDepth.whole;
      expect(forged.functions.archardDepth.calledInBenchmark).toBe(false);
      u.up = ["2003-final-propeller-torsion"];
      u.down = ["2003-final-propeller-torsion"];
      forged.inputsHash = currentInputsHash();
      return serializeEvidence(forged);
    };
    afterAll(() => useStoredEvidenceText(null));

    it("the honest file gives V2 to the entry the forgery targets only if the evidence says so (V1 here), and the forged one is refused", async () => {
      expect(grade("wear.archardDepth").grade).toBe("V1");
      useStoredEvidenceText(forgedText());
      const v = await verifiedEvidence();
      expect(v.evidence).toBeUndefined();
      expect(v.problem).toMatch(/does not equal a fresh run.*no grade above V1/);
      // with the stored file taken on its hash alone the entry would be V2: that is the forgery
      const forgedEv = JSON.parse(forgedText()) as Evidence;
      expect(evidenceProblem(forgedEv)).toBeUndefined();
      expect(gradeEntries(forgedEv, [findCalc("wear.archardDepth")!], allConfirmed)[0].grade).toBe("V2");
    }, 300_000);

    it("calc_describe and calc_search serve V1 for the forged entry, with the reason", async () => {
      useStoredEvidenceText(forgedText());
      const tools = createTools(defaultEnv());
      const d = await callTool(tools, "calc_describe", { id: "wear.archardDepth" });
      const data = JSON.parse(d.text);
      expect(data.grade).toBe("V1");
      expect(Object.values(data.results as Record<string, { grade: string }>).map((r) => r.grade)).toEqual(["V1"]);
      expect(data.gradeNote).toMatch(/No grade above V1 is given: .*does not equal a fresh run/);
      // a published entry the evidence really grades V2 is V1 too while the file is refused
      const real = JSON.parse((await callTool(tools, "calc_describe", { id: "beams.cantileverTipDeflection" })).text);
      expect(real.grade).toBe("V1");
      // the keyed flag is not vouched for either: it is shown as unverified, not as "published"
      expect(data.keyed).toBe("unverified");
      expect(real.keyed).toBe("unverified");
      expect(real.keyedNote).toMatch(/rests on the mutation evidence, which could not be verified/);
      const run = JSON.parse((await callTool(tools, "calc_run", { id: "snapfit.strainAtRoot", args: { t: 1.5, y: 1.2, L: 8 } })).text);
      expect(JSON.stringify(run)).toContain("unverified");
      const s = JSON.parse((await callTool(tools, "calc_search", { query: "archard wear depth" })).text);
      expect(s.gradeNote).toMatch(/no grade above V1/);
      // the honest file again: the grades are back
      useStoredEvidenceText(null);
      const again = JSON.parse((await callTool(tools, "calc_describe", { id: "beams.cantileverTipDeflection" })).text);
      expect(again.grade).toBe(grade("beams.cantileverTipDeflection").grade);
      expect(again.keyed).toBe(findCalc("beams.cantileverTipDeflection")!.keyed);
    }, 300_000);
  });

  it("counts a kill only as a numeric miss: a direction that rests on a solver giving no answer is recorded and does not count", () => {
    const plf = evidence.functions.powerLawFlowStrength.whole;
    expect(plf.noAnswerUp.length + plf.noAnswerDown.length).toBeGreaterThan(0);
    for (const e of Object.values(evidence.functions)) for (const u of [e.whole, ...Object.values(e.fields)]) {
      for (const pid of u.up) expect(u.noAnswerUp).not.toContain(pid);
      for (const pid of u.down) expect(u.noAnswerDown).not.toContain(pid);
    }
    expect(grade("plasticity.powerLawFlowStrength").results.value.grade).not.toBe("V2");
  });

  it("covers every exported function of the calculation modules, chosen from the source and not from a call map", () => {
    expect(Object.keys(evidence.functions).sort()).toEqual(candidates().map((c) => c.fn).sort());
  });

  it("is stored as stable bytes: sorted keys, no machine paths, no timestamps, trailing newline", () => {
    const text = readFileSync(join(ROOT, EVIDENCE_FILE), "utf8");
    expect(serializeEvidence(JSON.parse(text))).toBe(text);
    expect(text.endsWith("\n")).toBe(true);
    expect(text).not.toMatch(/\/home\/|\/tmp\/|\/Users\/|[0-9]{4}-[0-9]{2}-[0-9]{2}T/);
    // key order does not matter
    expect(serializeEvidence({ inputsHash: "x", method: { b: 1, a: 2 }, functions: {} })).toBe(serializeEvidence({ functions: {}, method: { a: 2, b: 1 }, inputsHash: "x" }));
  });

  it("hashes the inputs: a changed source file changes the hash, an unrelated file does not", () => {
    const dir = mkdtempSync(join(tmpdir(), "hash-"));
    try {
      const w = (f: string, t: string) => {
        mkdirSync(dirname(join(dir, f)), { recursive: true });
        writeFileSync(join(dir, f), t);
      };
      w("src/eng/a.ts", "export const a = 1;");
      w("benchmark/run.ts", 'import "./runner";');
      w("benchmark/runner.ts", "export {};");
      w("benchmark/mutation.ts", "export {};");
      w("benchmark/spec.json", "{}");
      w("benchmark/problems/x.json", "{}");
      w("server/mcp/boundary.ts", "export {};");
      const h0 = currentInputsHash(dir);
      w("server/mcp/boundary.ts", "export const changed = 1;");
      expect(currentInputsHash(dir), "the tool boundary the solvers run through is hashed").not.toBe(h0);
      w("server/mcp/boundary.ts", "export {};");
      expect(currentInputsHash(dir)).toBe(h0);
      w("benchmark/agent.ts", "export {};");
      w("src/review/x.ts", "export {};");
      expect(currentInputsHash(dir)).toBe(h0);
      w("src/eng/data/table.json", "{}");
      const hj = currentInputsHash(dir);
      expect(hj, "a file of src/eng whatever its extension is hashed").not.toBe(h0);
      w("src/eng/data/table.json", '{"a":1}');
      expect(currentInputsHash(dir)).not.toBe(hj);
      w("src/eng/data/table.json", "{}");
      w("src/eng/a.ts", "export const a = 2;");
      const h1 = currentInputsHash(dir);
      expect(h1).not.toBe(h0);
      w("benchmark/problems/x.json", '{"a":1}');
      expect(currentInputsHash(dir)).not.toBe(h1);
      w("benchmark/runner.ts", "export const r = 1;");
      expect(currentInputsHash(dir)).not.toBe(h1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports stale or missing evidence with the instruction to rerun it", () => {
    expect(evidenceProblem(undefined)).toMatch(/missing/);
    expect(evidenceProblem({ ...evidence, inputsHash: "0" })).toBe(STALE_MESSAGE);
    expect(evidenceProblem(evidence)).toBeUndefined();
  });
});

const unit = (o: Partial<Unit> = {}): Unit => ({ up: [], down: [], refUp: [], refDown: [], noAnswerUp: [], noAnswerDown: [], catalog: {}, ...o });
const fake = (fnName: string, id: string, u: Partial<Unit>, shape: "number" | "record" = "number", field = "value"): Evidence => ({
  method: {},
  inputsHash: "x",
  functions: { [fnName]: { module: "m", calledInBenchmark: true, calledInCatalog: true, shape, whole: shape === "number" ? unit({ ...u, catalog: { [`${id}.${field}`]: { up: F, down: 1 / F } } }) : unit(), fields: shape === "record" ? { [field]: unit({ ...u, catalog: { [`${id}.${field}`]: { up: F, down: 1 / F } } }) } : {} } },
});
const F = 1.07;
const resultGrade = (ev: Evidence, state: AuditState = "confirmed") => gradeEntries(ev, [findCalc("basic.partMassFromVolume")!], new Map<string, AuditState>([["p", state]]))[0].results.value.grade;

describe("V2 comes from mutation evidence only", () => {
  const id = "basic.partMassFromVolume";
  it("a function no published-key problem kills is not V2, whatever reaches it", () => {
    expect(resultGrade(fake("partMassFromVolume", id, {}))).toBe("V1");
    expect(resultGrade(fake("partMassFromVolume", id, { refUp: ["p"], refDown: ["p"] }))).toBe("V1");
  });
  it("a function killed in one direction only is not V2", () => {
    expect(resultGrade(fake("partMassFromVolume", id, { up: ["p"] }))).toBe("V1");
    expect(resultGrade(fake("partMassFromVolume", id, { down: ["p"] }))).toBe("V1");
  });
  it("a function killed in both directions is V2", () => {
    expect(resultGrade(fake("partMassFromVolume", id, { up: ["p"], down: ["p"] }))).toBe("V2");
  });
  it("a published key that nobody has compared with its source, or one that differs from it, gives V1 and says why; only a confirmed key gives V2", () => {
    const ev = fake("partMassFromVolume", id, { up: ["p"], down: ["p"] });
    const one = (state: AuditState) => gradeEntries(ev, [findCalc("basic.partMassFromVolume")!], new Map<string, AuditState>([["p", state]]))[0];
    expect(one("not-audited").results.value.grade).toBe("V1");
    expect(one("not-audited").results.value.unaudited?.state).toBe("not-audited");
    expect(one("differs").results.value.grade).toBe("V1");
    expect(one("differs").results.value.unaudited?.state).toBe("differs");
    expect(one("confirmed").results.value.grade).toBe("V2");
    expect(servedKeyed(one("not-audited"), true)).toBe("published key not yet audited");
    expect(servedKeyed(one("differs"), true)).toBe("published key differs from its source");
    expect(servedKeyed(one("confirmed"), true)).toBe("published");
    expect(servedKeyed(one("confirmed"), false)).toBe("unverified");
    // derived keyed does not depend on the audit: the typed word is compared with it either way
    expect(one("not-audited").derivedKeyed).toBe("published");
  });
  it("a catalog result that does not change by the factor itself is not V2", () => {
    const ev = fake("partMassFromVolume", id, { up: ["p"], down: ["p"] });
    ev.functions.partMassFromVolume.whole.catalog[`${id}.value`] = { up: 1.07 ** 2, down: 1 / 1.07 };
    expect(resultGrade(ev)).toBe("V1");
    ev.functions.partMassFromVolume.whole.catalog[`${id}.value`] = { up: "mixed", down: "mixed" };
    expect(resultGrade(ev)).toBe("V1");
  });
  it("a field is V2 only through its own mutant, not through the whole record", () => {
    const ev = fake("partMassFromVolume", id, { up: ["p"], down: ["p"] }, "record");
    expect(resultGrade(ev)).toBe("V2");
    ev.functions.partMassFromVolume.fields.value.down = [];
    expect(resultGrade(ev)).toBe("V1");
  });
  it("reachability alone grants nothing: an evidence-free grade run has no V2, with every problem passing", () => {
    const none = gradeEntries(undefined);
    expect(none.filter((e) => e.grade === "V2")).toEqual([]);
    // a solver that calls a function it never uses (the attack) adds a call edge, not evidence: grades read no call map
    expect(Object.keys(g)).not.toContain("callmap");
  });
  it("the grades of an entry are per result and the entry takes the lowest", () => {
    const rect = gc.calculations.find((c) => c.id === "sections.rectangleSection")!;
    expect(Object.fromEntries(Object.entries(rect.results).map(([k, r]) => [k, r.grade]))).toEqual({ area: "V1", I: "V2", c: "V2", S: "V1", Z: "V1" });
    expect(rect.grade).toBe("V1");
  });
});

describe("the named weakly-keyed functions and fields in the real evidence", () => {
  const f = (fn: string, field?: string) => (field ? evidence.functions[fn].fields[field] : evidence.functions[fn].whole);
  it("are not key-checked", () => {
    for (const [fn, field] of [
      ["baseMotionIsolation", "frequencyRatio"], ["microcantileverResonance", "stiffness"], ["microcantileverResonance", "mass"], ["planeStressNormalStrains", "ey"],
      ["principalStressesPlane", "tauMaxInPlane"], ["rectangleSection", "area"], ["rectangleSection", "S"], ["rectangleSection", "Z"], ["sdofForcedResponse", "magnification"],
      ["sdofFreeResponseFromInitialConditions", "dampedFrequency"], ["servoVehicleClimb", "torquePerServo"], ["slipLimitedResonantDrive", "accelerationAmplitude"], ["thermoelasticStress", "s23"],
    ] as const) expect(killedBothWays(f(fn, field)), `${fn}.${field}`).toBe(false);
    expect(killedBothWays(f("spurGearMatingPitchDiameter"))).toBe(false);
    expect(killedBothWays(f("planeStrainRollingEquivalentStrain"))).toBe(false);
    // planeStrainRollingEquivalentStrain is noticed only by a larger error
    expect(f("planeStrainRollingEquivalentStrain").weak).toBeTruthy();
  });
  it("leave the entries that are images of them below V2", () => {
    for (const [id, result] of [["gears.spurGearMatingPitchDiameter", "value"], ["plasticity.planeStrainRollingEquivalentStrain", "value"], ["sections.rectangleSection", "area"], ["vibration.baseMotionIsolation", "frequencyRatio"], ["stress.planeStressNormalStrains", "ey"], ["stress.principalStressesPlane", "tauMaxInPlane"], ["beams.microcantileverResonance", "mass"],
      ["vibration.sdofForcedResponse", "magnification"], ["vibration.sdofFreeResponseFromInitialConditions", "dampedFrequency"], ["beams.microcantileverResonance", "stiffness"],
      ["sections.rectangleSection", "S"], ["sections.rectangleSection", "Z"], ["thermalstress.thermoelasticStress", "s23"]] as const)
      expect(gc.calculations.find((c) => c.id === id)!.results[result].grade, `${id}.${result}`).not.toBe("V2");
  });
  it("a key-checked helper does not grade the entry that returns its value in a field no key checks; the helper is noted", () => {
    const r = gc.calculations.find((c) => c.id === "vibration.sdofForcedResponse")!.results.magnification;
    expect(r.grade).not.toBe("V2");
    expect(r.helper).toContain("dynamicMagnification");
    // only a mutant of the entry's own function grades it: every V2 via-name begins with the entry's function
    for (const c of gc.calculations) for (const [r2, x] of Object.entries(c.results)) if (x.grade === "V2") expect(x.via!.split(".")[0], `${c.id}.${r2}`).toBe(c.id.split(".")[1]);
  });
  it("every V2 result rests on a unit killed in both directions by a passing published-key problem", () => {
    expect(gc.calculations.some((c) => c.grade === "V2")).toBe(true);
    for (const c of gc.calculations)
      for (const [r, x] of Object.entries(c.results)) {
        if (x.grade !== "V2") continue;
        const [fn, field] = x.via!.split(".");
        const u = field ? evidence.functions[fn].fields[field] : evidence.functions[fn].whole;
        expect(killedBothWays(u), `${c.id}.${r}`).toBe(true);
        for (const pid of [...u.up, ...u.down]) expect(g.report.results.find((p) => p.id === pid), `${c.id}.${r}: ${pid}`).toMatchObject({ status: "pass", keyOrigin: "published" });
      }
  });
});

describe("V2 needs a confirmed published key", () => {
  it("the manifest counts add up, and V2 is exactly what the confirmed keys check (computed from the manifest, not typed)", () => {
    // before the audit import every key is not audited and V2 is 0; after it the confirmed keys decide. Nothing here is typed in.
    expect(g.manifest.problems).toEqual([]);
    expect(g.manifest.total).toBe(58);
    expect(g.manifest.notAudited + g.manifest.confirmed + g.manifest.differs).toBe(58);
    const v2 = g.calculations.filter((c) => c.grade === "V2").length;
    const unaudited = g.calculations.filter((c) => c.grade !== "V2" && Object.values(c.results).every((r) => r.grade === "V2" || r.unaudited) && Object.values(c.results).some((r) => r.unaudited)).length;
    if (g.manifest.confirmed === 0) expect(v2).toBe(0);
    // every calculation a published key checks is V2 (confirmed) or unaudited (not confirmed): together they are what the all-confirmed reading gives
    expect(v2 + unaudited).toBe(gc.calculations.filter((c) => c.grade === "V2").length);
    expect(gc.calculations.filter((c) => c.grade === "V2").length).toBeGreaterThan(90);
  });
  it("a suspect problem (the source's own solution is wrong) gives no V2 and no 'checked by a published key', whatever its audit says", () => {
    const suspects = g.loaded.flatMap((l) => (l.problem?.keyOrigin === "published" && l.problem.keySuspect ? [l.problem.id] : []));
    expect(suspects.length).toBe(3);
    const m = JSON.parse(JSON.stringify(readManifest()!));
    for (const e of m.entries) e.audit.state = "confirmed";
    const r = checkManifest(g.loaded, m);
    expect(r.suspect).toEqual([...suspects].sort());
    expect(r.confirmed).toBe(58);
    for (const id of suspects) expect(r.usable.get(id), id).toBe("not-audited");
    // a kill list that names a suspect problem does not grade
    const ev = JSON.parse(JSON.stringify(evidence)) as Evidence;
    ev.functions.archardDepth.whole.up = [suspects[0]];
    ev.functions.archardDepth.whole.down = [suspects[0]];
    const e = gradeEntries(ev, [findCalc("wear.archardDepth")!], r.usable)[0];
    expect(e.grade).not.toBe("V2");
    // and a problem that is marked suspect never passes, so it can never be in a kill list of the evidence
    for (const id of suspects) for (const f of Object.values(evidence.functions)) for (const u of [f.whole, ...Object.values(f.fields)]) expect([...u.up, ...u.down], id).not.toContain(id);
  });
  it("the same evidence with every published key confirmed gives the V2 entries the evidence supports", () => {
    expect(gc.calculations.filter((c) => c.grade === "V2").length).toBeGreaterThan(90);
    for (const c of gc.calculations) expect(c.derivedKeyed, c.id).toBe(g.calculations.find((x) => x.id === c.id)!.derivedKeyed);
  });
  it("the manifest check is RED for a published problem missing from it and for an entry that has no problem", () => {
    const m = JSON.parse(JSON.stringify(readManifest()!));
    const gone = m.entries.pop();
    expect(checkManifest(g.loaded, m).problems.join(" ")).toContain(gone.id);
    const m2 = JSON.parse(JSON.stringify(readManifest()!));
    m2.entries.push({ ...m2.entries[0], id: "no-such-problem" });
    expect(checkManifest(g.loaded, m2).problems.join(" ")).toContain("no-such-problem");
  });
  it("the audit importer maps the auditor's states, refuses an unknown id, a changed problem and a changed key, and writes nothing on a refusal", () => {
    // start from a manifest in which nothing is audited, whatever the committed one says
    const m = { ...readManifest()!, entries: readManifest()!.entries.map((e) => ({ ...e, audit: { state: "not-audited" as const, by: null, on: null, note: "" } })) };
    const probs = g.loaded.flatMap((l) => (l.problem?.keyOrigin === "published" ? [l.problem] : []));
    const p = probs[0];
    const a = p.asks[0];
    const ok = { id: p.id, state: "confirmed", sourceSha256: "ab".repeat(32), values: [{ ask: a.quantity, key: a.answer, source: a.answer, agrees: true }], note: "n" };
    const r = importAudit(m, probs, [ok], "t", "2026-01-01");
    expect(r.refused).toEqual([]);
    expect(r.manifest!.entries.find((e) => e.id === p.id)!.audit).toMatchObject({ state: "confirmed", by: "t", on: "2026-01-01", sourceSha256: "ab".repeat(32) });
    expect(r.manifest!.entries.filter((e) => e.audit.state === "confirmed").length).toBe(1);
    expect(importAudit(m, probs, [{ ...ok, state: "confirmed-by-evaluation" }], "t", "d").manifest!.entries.find((e) => e.id === p.id)!.audit.state).toBe("confirmed");
    expect(importAudit(m, probs, [{ ...ok, state: "differs" }], "t", "d").manifest!.entries.find((e) => e.id === p.id)!.audit.state).toBe("differs");
    for (const st of ["locator-not-found", "source-unreachable", "no-solution-in-source"]) {
      const x = importAudit(m, probs, [{ ...ok, state: st }], "t", "d").manifest!.entries.find((e) => e.id === p.id)!.audit;
      expect(x.state).toBe("not-audited");
      expect(x.note).toContain(st);
    }
    expect(importAudit(m, probs, [{ ...ok, id: "nope" }], "t", "d").manifest).toBeUndefined();
    expect(importAudit(m, probs, [{ ...ok, state: "maybe" }], "t", "d").manifest).toBeUndefined();
    expect(importAudit(m, probs, [{ ...ok, sourceSha256: undefined }], "t", "d").manifest).toBeUndefined();
    expect(importAudit(m, probs, [{ ...ok, values: [{ ...ok.values[0], key: a.answer * 2 }] }], "t", "d").refused.join(" ")).toMatch(/changed since the audit/);
    const changed = probs.map((q) => (q.id === p.id ? { ...q, asks: q.asks.map((x) => ({ ...x, answer: x.answer * 2 })) } : q));
    expect(importAudit(m, changed, [ok], "t", "d").refused.join(" ")).toMatch(/hash differs/);
  });
  it("a published key that is confirmed counts only while the problem is unchanged: a changed problem is not audited", () => {
    const p = g.loaded.find((l) => l.problem?.keyOrigin === "published")!.problem!;
    const m = JSON.parse(JSON.stringify(readManifest()!));
    m.entries.find((e: { id: string }) => e.id === p.id).audit.state = "confirmed";
    expect(checkManifest(g.loaded, m).states.get(p.id)).toBe("confirmed");
    const changed = g.loaded.map((l) => (l.problem?.id === p.id ? { ...l, problem: { ...p, asks: p.asks.map((a) => ({ ...a, answer: a.answer * 1.5 })) } } : l));
    const r = checkManifest(changed, m);
    expect(r.states.get(p.id)).toBe("not-audited");
    expect(r.problems.join(" ")).toMatch(/has changed since the manifest entry was made/);
  });
});

describe("grades of the calculations", () => {
  it("the catalog's keyed field equals what the evidence gives", () => {
    const wrong = CALCS.filter((c) => c.keyed !== grade(c.id).derivedKeyed).map((c) => `${c.id}: keyed ${c.keyed}, evidence ${grade(c.id).derivedKeyed}`);
    expect(wrong).toEqual([]);
    expect(CALCS.filter((c) => (c.keyed === "published") !== Object.values(grade(c.id).results).some((r) => r.grade === "V2" || r.unaudited)).map((c) => c.id)).toEqual([]);
  });

  it("every entry is at least V1 and has a reason", () => {
    for (const c of g.calculations) {
      expect(c.grade, c.id).not.toBe("V0");
      expect(c.evidence.length, c.id).toBeGreaterThan(0);
    }
  });

  it("counts per grade add up to the catalog size, and the entry grade is the lowest of its results", () => {
    const by = countByGrade(g.calculations);
    expect(Object.values(by).reduce((a, b) => a + b, 0)).toBe(CALCS.length);
    const order = { V0: 0, V1: 1, V2: 2 } as Record<string, number>;
    for (const c of g.calculations) if (Object.keys(c.results).length) expect(order[c.grade], c.id).toBe(Math.min(...Object.values(c.results).map((r) => order[r.grade])));
  });
});

describe("the exclusion list", () => {
  it("names only functions that exist and have no catalog entry; no other list changes a grade", () => {
    expect(g.inconsistencies).toEqual([]);
    for (const f of g.functions.filter((x) => x.excluded)) expect(CALCS.some((c) => nameOf(c.id) === f.fn), f.fn).toBe(false);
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
