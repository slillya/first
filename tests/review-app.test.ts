// The review in the app, without a browser: the tool runner, the anchor
// logic, and the kernel's analyze path on a real solid.
import { beforeAll, describe, expect, it } from "vitest";
import { cappedPart, PAYLOAD_CAP } from "../src/review/runner";
import { parsePart } from "../src/model/files";
import { meshOf } from "../src/kernel/mesh";
import { analyzeShape } from "../src/review/analyze";
import { anchorOf } from "../src/review/anchor";
import { runReviewTool, type ReviewToolContext } from "../src/review/runner";
import { reviewPart } from "../src/review/rules";
import { REVIEW_SYSTEM_PROMPT } from "../src/review/prompt";
import type { CantileverFeature, Finding, PartFeatures } from "../src/review/types";
import * as F from "./fixtures/parts";

beforeAll(() => F.initKernel(), 60_000);

const ARM = { L: 8, b: 8, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 };

const empty = (): ReviewToolContext & { added: Finding[] } => {
  const added: Finding[] = [];
  return { features: null, material: null, process: null, useCase: "", findings: [], addFindings: (f) => added.push(...f), added };
};
const run = (name: string, input: unknown, ctx: ReviewToolContext = empty()) => {
  const r = runReviewTool(name, input, ctx);
  return { ...r, json: r.isError ? null : JSON.parse(r.content) };
};
const within = (actual: number, expected: number, tol = 0.01) => expect(Math.abs(actual - expected) / expected).toBeLessThanOrEqual(tol);

describe("review tools", () => {
  it("check_snap_fit reproduces the worked example (PC, taper to half, L 19, b 9.5, y 2.4, 2% strain)", () => {
    // The function takes t and returns strain, so the t from the example goes in and the strain, forces come out.
    const r = run("check_snap_fit", {
      length: 19, rootThickness: 3.28, width: 9.5, deflection: 2.4, profile: "taper-thickness",
      modulus: 1815, friction: 0.6, permissibleStrain: 0.02, leadAngleDeg: 30,
    });
    expect(r.isError).toBeUndefined();
    within(r.json.strain, 0.02);
    within(r.json.P, 32.5);
    within(r.json.W, 58.5);
    // And the other direction: the thickest root that meets 2% is the example's 3.28 mm.
    within(r.json.maxThickness, 3.28);
  });

  it("check_snap_fit takes a material and reports an unknown one", () => {
    const r = run("check_snap_fit", { length: 10, rootThickness: 1.5, width: 8, deflection: 1.2, material: "abs", returnAngleDeg: 90 });
    expect(r.json.use).toBe("single");
    expect(r.json.verdict).toBeTruthy();
    expect(r.json.retention).toBe("infinite");
    expect(run("check_snap_fit", { length: 10, rootThickness: 1.5, width: 8, deflection: 1.2, material: "unobtainium" }).isError).toBe(true);
    expect(run("check_snap_fit", { length: 10, rootThickness: 1.5, width: 8, deflection: 1.2 }).isError).toBe(true);
  });

  it("check_fit: 25 H7/g6 has 7 to 41 um clearance, and a clearance finds nearby preferred fits", () => {
    const r = run("check_fit", { size: 25, hole: "H7", shaft: "g6" });
    expect(r.json.clearanceUm).toEqual({ min: 7, max: 41 });
    expect(r.json.kind).toBe("clearance");
    expect(r.json.hole).toMatchObject({ min: 25, max: 25.021 });
    expect(r.json.nearestPreferredFits).toHaveLength(3);
    const c = run("check_fit", { size: 25, clearanceMm: 0.024 });
    expect(c.json.nearestPreferredFits[0].clearanceUm.min).toBeLessThan(c.json.nearestPreferredFits[0].clearanceUm.max);
    expect(run("check_fit", { size: 25 }).isError).toBe(true);
    expect(run("check_fit", { size: 25, hole: "H7", shaft: "zz" }).isError).toBe(true);
  });

  it("lookup_material and lookup_process return records or the available ids", () => {
    expect(run("lookup_material", { query: "ABS" }).json).toMatchObject({ id: "abs", family: "amorphous" });
    expect(run("lookup_material", { query: "mithril" }).json).toMatchObject({ found: false });
    expect(run("lookup_material", { query: "mithril" }).json.available).toContain("pc");
    expect(run("lookup_process", { id: "fdm" }).json.minWall).toBeGreaterThan(0);
    expect(run("lookup_process", { id: "forge" }).json.available).toContain("im");
  });

  it("search_knowledge finds snap-fit rules for 'latch too stiff', with source titles", () => {
    const r = run("search_knowledge", { query: "latch too stiff" });
    expect(r.json.rules.length).toBeGreaterThan(0);
    expect(r.json.rules.some((x: { id: string }) => x.id.startsWith("snap."))).toBe(true);
    const first = r.json.rules[0];
    expect(Object.keys(first).sort()).toEqual(["id", "severity", "sourceId", "sourceTitle", "statement", "title"]);
    expect(run("search_knowledge", { query: "wall", process: "im", limit: 2 }).json.rules.length).toBeLessThanOrEqual(2);
  });

  it("report_findings rejects malformed input and accepts valid input", () => {
    const ctx = empty();
    const good = { severity: "warn", featureId: null, title: "Hook may shear", detail: "Layer lines run across the hook root.", values: { layers: 1 }, fix: "Print the arm on its side.", ruleId: null, source: null };
    expect(run("report_findings", { findings: [] }, ctx).isError).toBe(true);
    expect(run("report_findings", { findings: [{ ...good, severity: "fatal" }] }, ctx).isError).toBe(true);
    expect(run("report_findings", { findings: [{ ...good, values: { a: "x" } }] }, ctx).isError).toBe(true);
    expect(run("report_findings", { findings: [{ title: "x" }] }, ctx).isError).toBe(true);
    expect(ctx.added).toHaveLength(0);
    const ok = run("report_findings", { findings: [good] }, ctx);
    expect(ok.json).toEqual({ accepted: 1 });
    expect(ctx.added[0]).toMatchObject({ title: "Hook may shear", severity: "warn" });
  });

  it("report_findings drops citations and features Claude could not have been given", () => {
    const ctx = empty();
    const f = { severity: "info", featureId: "ghost", title: "Note", detail: "Something.", values: {}, fix: "Nothing.", ruleId: "made.up", source: "nowhere" };
    const r = run("report_findings", { findings: [f] }, ctx);
    expect(r.json.notes).toHaveLength(3);
    expect(ctx.added[0]).toMatchObject({ ruleId: null, source: null, featureId: null });
    const real = run("search_knowledge", { query: "snap" }).json.rules[0];
    const ok = run("report_findings", { findings: [{ ...f, featureId: null, ruleId: real.id, source: real.sourceId }] }, ctx);
    expect(ok.json.notes).toBeUndefined();
    expect(ctx.added[1].ruleId).toBe(real.id);
  });

  it("report_findings takes the source from the rule, and keeps a bare source only if search returned it", () => {
    const base = { severity: "info", featureId: null, title: "Note", detail: "Something.", values: {}, fix: "Nothing.", ruleId: null, source: null };
    const ctx = empty();
    const rule = run("search_knowledge", { query: "snap" }, ctx).json.rules[0];
    // A valid rule with a wrong source: the rule's own source replaces it.
    const wrong = rule.sourceId === "other" ? "x" : "other";
    run("report_findings", { findings: [{ ...base, ruleId: rule.id, source: wrong }] }, ctx);
    expect(ctx.added[0]).toMatchObject({ ruleId: rule.id, source: rule.sourceId });
    // A valid rule with no source given still gets the rule's.
    run("report_findings", { findings: [{ ...base, ruleId: rule.id }] }, ctx);
    expect(ctx.added[1].source).toBe(rule.sourceId);
    // The source on a matching automatic finding is used for a rule that is not in the seed set.
    const auto = { ...base, id: "kb:1", ruleId: "kb.custom", source: "kb-src" } as Finding;
    const c2 = { ...empty(), findings: [auto] };
    run("report_findings", { findings: [{ ...base, ruleId: "kb.custom", source: "bogus" }] }, c2);
    expect(c2.added[0]).toMatchObject({ ruleId: "kb.custom", source: "kb-src" });
    // No rule: a source is dropped unless search_knowledge returned it in this turn.
    const c3 = empty();
    run("report_findings", { findings: [{ ...base, source: rule.sourceId }] }, c3);
    expect(c3.added[0].source).toBeNull();
    run("search_knowledge", { query: "snap" }, c3);
    run("report_findings", { findings: [{ ...base, source: rule.sourceId }] }, c3);
    expect(c3.added[1].source).toBe(rule.sourceId);
  });

  it("small numbers keep four significant figures", () => {
    const ctx = { ...empty(), findings: [{ id: "a", severity: "info", featureId: null, title: "t", detail: "d", values: { strain: 0.0045678 }, fix: "f", ruleId: null, source: null } as Finding] };
    expect(run("get_features", {}, ctx).json.automaticFindings[0].values.strain).toBe(0.004568);
  });

  it("rejects an unknown tool and invalid input without throwing", () => {
    expect(run("rm_rf", {}).isError).toBe(true);
    expect(run("check_fit", { size: -1 }).isError).toBe(true);
  });

  it("the prompt names every tool", () => {
    for (const t of ["get_features", "check_snap_fit", "check_fit", "lookup_material", "lookup_process", "search_knowledge", "report_findings"]) expect(REVIEW_SYSTEM_PROMPT).toContain(t);
  });
});

describe("analyze path", () => {
  it("returns face ids that exist in the display mesh, and get_features carries the measurements", () => {
    const shape = F.hookedArm(ARM);
    const display = meshOf(shape);
    const pf = analyzeShape(shape, false);
    const shown = new Set(display.faceGroups.map((g) => g.faceId));
    const ids = pf.features.flatMap((f) => f.faceIds);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(shown.has(id)).toBe(true);

    const arm = pf.features.find((f) => f.type === "cantilever") as CantileverFeature;
    expect(arm).toBeTruthy();
    within(arm.thicknessRoot, 1.5, 0.03);

    const findings = reviewPart(pf, { material: "abs", process: "fdm" });
    const ctx = { ...empty(), features: pf, material: "abs", process: "fdm", useCase: "latch", findings };
    const g = run("get_features", {}, ctx).json;
    expect(g.material).toBe("abs");
    expect(g.useCase).toBe("latch");
    expect(JSON.stringify(g)).not.toContain("faceIds");
    expect(g.automaticFindings.length).toBe(findings.length);
    // Four significant figures, so a small strain keeps its precision.
    const sig = (d: string) => d.replace(/^0\.0*/, "").replace(".", "").replace(/^0+/, "").length;
    for (const d of JSON.stringify(g.part).match(/\d+\.\d+/g) ?? []) expect(sig(d)).toBeLessThanOrEqual(4);
  });

  it("the segmented path (imported STL) recognises the arm too, but its ids are not display ids", () => {
    const shape = F.hookedArm(ARM);
    const pf = analyzeShape(shape, true);
    expect(pf.features.some((f) => f.type === "cantilever")).toBe(true);
    const arm = pf.features.find((f) => f.type === "cantilever") as CantileverFeature;
    // The anchor still works, but no faces are offered for highlighting.
    const finding = { id: "x", severity: "info", featureId: arm.id, title: "", detail: "", values: {}, fix: "", ruleId: null, source: null } as Finding;
    expect(anchorOf(finding, pf, false)?.faceIds).toBeUndefined();
    expect(anchorOf(finding, pf, true)?.faceIds?.length).toBeGreaterThan(0);
  });

  it("anchors: midpoint of an arm, thickness minimum for part-level findings, nothing for an unknown shape", () => {
    const pf = {
      bbox: { min: [0, 0, 0], max: [1, 1, 1] },
      thickness: { min: 1, minAt: [5, 6, 7], median: 2 },
      features: [
        { type: "cantilever", id: "c1", rootCenter: [0, 0, 0], tipCenter: [0, 0, 10], faceIds: [1] },
        { type: "boss", id: "b1", at: [3, 3, 3] },
        { type: "void", id: "v1" },
      ],
    } as unknown as PartFeatures;
    const f = (featureId: string | null) => ({ id: "x", featureId }) as Finding;
    expect(anchorOf(f("c1"), pf, true)).toEqual({ point: [0, 0, 5], faceIds: [1] });
    expect(anchorOf(f(null), pf, true)).toEqual({ point: [5, 6, 7] });
    expect(anchorOf(f("b1"), pf, true)).toEqual({ point: [3, 3, 3] });
    expect(anchorOf(f("v1"), pf, true)).toBeNull();
    // A direction finding has no feature; its face centre is in x, y, z.
    expect(anchorOf({ id: "u", featureId: null, values: { area: 5, x: 1, y: 2, z: 3 } } as unknown as Finding, pf, true)).toEqual({ point: [1, 2, 3] });
  });
});

describe("get_features payload", () => {
  it("keeps the worst of many inside corners and says how many were left out", () => {
    const corners = Array.from({ length: 40 }, (_, i) => ({ type: "inside-corner", id: `ic${i}`, radius: i === 17 ? 0 : 0.5 + i * 0.01, wallThickness: 2, length: 5, center: [i, 0, 0], faceIds: [] }));
    const pf = {
      bbox: { min: [0, 0, 0], max: [1, 1, 1] },
      thickness: { min: 1, minAt: [0, 0, 0], median: 2 },
      features: [{ type: "hole", id: "h1", diameter: 3, depth: 4, through: true, axis: [0, 0, 1], center: [0, 0, 0], faceIds: [] }, ...corners],
      draft: { pull: [0, 0, 1], listBelowDeg: 2, faces: Array.from({ length: 30 }, (_, i) => ({ faceId: i, draftDeg: 30 - i, area: 1, center: [0, 0, 0] })) },
    } as unknown as PartFeatures;
    const out = cappedPart(pf) as { features: { id: string; type: string }[]; leftOut: Record<string, number>; draft: { faces: { draftDeg: number }[] } };
    const kept = out.features.filter((f) => f.type === "inside-corner");
    expect(kept).toHaveLength(PAYLOAD_CAP);
    expect(kept.some((f) => f.id === "ic17")).toBe(true); // the sharp one survives
    expect(out.features.some((f) => f.id === "h1")).toBe(true);
    expect(out.leftOut).toEqual({ "inside-corner": 40 - PAYLOAD_CAP, "draft faces": 30 - PAYLOAD_CAP });
    expect(Math.max(...out.draft.faces.map((f) => f.draftDeg))).toBeLessThanOrEqual(30 - 17); // least draft kept
    const ctx = { ...empty(), features: pf };
    expect(JSON.parse(runReviewTool("get_features", {}, ctx).content).part.leftOut["inside-corner"]).toBe(28);
  });

  it("a short list is left whole", () => {
    expect((cappedPart({ bbox: { min: [0, 0, 0], max: [1, 1, 1] }, thickness: { min: 1, minAt: [0, 0, 0], median: 1 }, features: [] } as unknown as PartFeatures) as { leftOut?: unknown }).leftOut).toBeUndefined();
  });
});

describe("part properties", () => {
  it("are kept when a part is loaded, and bad values are dropped", () => {
    const d = parsePart({ name: "P", features: [], material: "ABS", process: "fdm", useCase: "x".repeat(600) });
    expect(d).toMatchObject({ material: "abs", process: "fdm" });
    expect(d.useCase).toHaveLength(500);
    const bad = parsePart({ name: "P", features: [], material: "wood", process: 3 });
    expect(bad).toEqual({ name: "P", features: [] });
    expect(parsePart({ name: "P", features: [], pullDirection: "-X", buildDirection: "up" })).toEqual({ name: "P", features: [], pullDirection: "-X" });
  });
});
