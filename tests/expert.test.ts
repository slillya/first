import { execFileSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";
import { openLocalStore } from "../knowledge/node";
import {
  agreementReport,
  applyPrecedent,
  caseDistance,
  caseConflictTopics,
  disagreementTopics,
  draftRuleFromAnswer,
  evaluate,
  ExpertError,
  ExpertStore,
  featureMetrics,
  generateQuestions,
  isHeldOut,
  nearestCases,
  ruleOverrideTopics,
  selectTopics,
  syntheticDataset,
  type ExpertCase,
  type ExpertReview,
  type InterviewModel,
  type SystemReview,
} from "../src/expert/index";
import { openLocalPlm } from "../src/plm/node";
import type { PlmStore } from "../src/plm/store";
import type { CantileverFeature } from "../src/review/types";

const tab = (L: number, t: number, y: number, extra: Partial<CantileverFeature> = {}): CantileverFeature => ({
  type: "cantilever",
  id: "c1",
  length: L,
  width: 4 * t,
  thicknessRoot: t,
  thicknessTip: t,
  rootCenter: [0, 0, 0],
  tipCenter: [L, 0, 0],
  axis: [1, 0, 0],
  bendNormal: [0, 0, 1],
  inWall: false,
  rootRadius: 0.5 * t,
  hook: { height: y, leadAngleDeg: 30, returnAngleDeg: 45 },
  faceIds: [],
  ...extra,
});

let n = 0;
const mkCase = (metrics: Record<string, number>, verdict: ExpertCase["verdict"], over: Partial<ExpertCase> = {}): ExpertCase => ({
  id: `k${n++}`,
  revisionId: null,
  dispositionId: null,
  featureId: "c1",
  featureType: "cantilever",
  metrics,
  material: "abs",
  process: "injection-moulding",
  ruleId: "snap.strain",
  verdict,
  title: null,
  reason: "test",
  fix: null,
  expert: "ana",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

describe("similarity", () => {
  it("metrics are scale-free: a tab scaled 2x has the same metrics", () => {
    const a = featureMetrics(tab(10, 1, 0.8));
    const b = featureMetrics(tab(20, 2, 1.6));
    for (const k of Object.keys(a)) expect(b[k]).toBeCloseTo(a[k], 12);
    expect(Math.exp(a.lnStrainIndex)).toBeCloseTo((1.5 * 1 * 0.8) / 100, 12); // Bayer constant section
  });

  it("distance: zero for identical, infinite across types, penalties for material and rule", () => {
    const m = featureMetrics(tab(10, 1, 0.8));
    const c = mkCase(m, "error");
    expect(caseDistance({ featureType: "cantilever", metrics: m, material: "abs", ruleId: "snap.strain" }, c)).toBe(0);
    expect(caseDistance({ featureType: "hole", metrics: m }, c)).toBe(Infinity);
    expect(caseDistance({ featureType: "cantilever", metrics: m, material: "pc" }, c)).toBeCloseTo(1, 12);
    expect(caseDistance({ featureType: "cantilever", metrics: m, ruleId: "snap.root-radius" }, c)).toBeCloseTo(2, 12);
  });

  it("nearestCases ranks by distance and respects maxDistance", () => {
    const q = featureMetrics(tab(10, 1, 0.8));
    const near = mkCase(featureMetrics(tab(10.5, 1, 0.8)), "error");
    const mid = mkCase(featureMetrics(tab(13, 1, 0.8)), "warn");
    const far = mkCase(featureMetrics(tab(30, 1, 0.8)), "ok");
    const r = nearestCases({ featureType: "cantilever", metrics: q }, [far, mid, near], 3, { maxDistance: 2 });
    expect(r.map((x) => x.case.id)).toEqual([near.id, mid.id]);
  });
});

describe("scoring", () => {
  const system: SystemReview[] = [
    { partId: "p1", findings: [{ featureId: "c1", key: "snap.strain", severity: "error" }, { featureId: "c1", key: "snap.root-radius", severity: "warn" }] },
    { partId: "p2", findings: [{ featureId: "c1", key: "snap.strain", severity: "warn" }] },
    { partId: "p3", findings: [] },
  ];
  const reviews: ExpertReview[] = [
    { expert: "ana", partId: "p1", findings: [{ featureId: "c1", key: "snap.strain", severity: "error" }, { featureId: "c1", key: "snap.root-radius", severity: "warn" }] },
    { expert: "ana", partId: "p2", findings: [{ featureId: "c1", key: "snap.strain", severity: "error" }] },
    { expert: "ana", partId: "p3", findings: [{ featureId: "h1", key: "fastener.edge", severity: "warn" }] },
    { expert: "ben", partId: "p1", findings: [{ featureId: "c1", key: "snap.strain", severity: "warn" }] },
    { expert: "ben", partId: "p3", findings: [] },
  ];

  it("precision, recall and severity agreement per expert", () => {
    const r = agreementReport(system, reviews);
    const ana = r.perExpert.find((x) => x.expert === "ana")!;
    expect([ana.systemFindings, ana.expertFindings, ana.matched]).toEqual([3, 4, 3]);
    expect(ana.precision).toBeCloseTo(1, 12);
    expect(ana.recall).toBeCloseTo(0.75, 12);
    expect(ana.severityAgreement).toBeCloseTo(2 / 3, 12);
    expect(ana.severityMAE).toBeCloseTo(1 / 3, 12);
    expect(ana.confusion.warn.error).toBe(1);
    expect(ana.missed).toEqual([{ partId: "p3", key: "h1|fastener.edge", severity: "warn" }]);
    const ben = r.perExpert.find((x) => x.expert === "ben")!;
    expect(ben.precision).toBeCloseTo(0.5, 12);
    expect(ben.recall).toBeCloseTo(1, 12);
    expect(ben.severityAgreement).toBe(0);
  });

  it("records disagreement between experts item by item instead of averaging", () => {
    const r = agreementReport(system, reviews);
    expect(r.disagreements).toEqual([
      { partId: "p1", key: "c1|snap.root-radius", positions: [{ expert: "ana", severity: "warn" }, { expert: "ben", severity: null }], kind: "raised-vs-not" },
      { partId: "p1", key: "c1|snap.strain", positions: [{ expert: "ana", severity: "error" }, { expert: "ben", severity: "warn" }], kind: "severity" },
      { partId: "p3", key: "h1|fastener.edge", positions: [{ expert: "ana", severity: "warn" }, { expert: "ben", severity: null }], kind: "raised-vs-not" },
    ]);
    const pair = r.pairs[0];
    expect(pair.sharedParts).toBe(2);
    expect(pair.jaccard).toBeCloseTo(1 / 3, 12); // p1: {strain, root} vs {strain}; p3: {edge} vs {}
    expect(pair.severityAgreement).toBe(0);
  });

  it("no data is NaN, never 0% or 100%", () => {
    const r = agreementReport([{ partId: "p", findings: [] }], [{ expert: "x", partId: "p", findings: [] }]);
    expect(r.perExpert[0].precision).toBeNaN();
    expect(r.perExpert[0].recall).toBeNaN();
  });

  it("held-out split is deterministic and near the requested fraction", () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `part-${i}`);
    const share = ids.filter((id) => isHeldOut(id, 0.3)).length / ids.length;
    expect(share).toBeGreaterThan(0.25);
    expect(share).toBeLessThan(0.35);
    expect(ids.map((id) => isHeldOut(id))).toEqual(ids.map((id) => isHeldOut(id)));
  });
});

describe("precedent", () => {
  const feat = { featureId: "c1", featureType: "cantilever", metrics: featureMetrics(tab(10, 1, 0.8)), material: "abs", process: "injection-moulding" };
  const sys = [{ featureId: "c1", key: "snap.strain", severity: "error" as const }];

  it("leaves findings alone without enough close cases", () => {
    const cases = [mkCase(feat.metrics, "ok"), mkCase(feat.metrics, "ok")];
    expect(applyPrecedent([feat], sys, cases).changes).toEqual([]);
  });

  it("removes, downgrades or adds a finding when close cases agree, citing them", () => {
    const ok = [0, 1, 2].map(() => mkCase(feat.metrics, "ok"));
    const r1 = applyPrecedent([feat], sys, ok);
    expect(r1.findings).toEqual([]);
    expect(r1.changes[0]).toMatchObject({ key: "snap.strain", from: "error", to: null, caseIds: ok.map((c) => c.id) });

    const warn = [0, 1, 2].map(() => mkCase(feat.metrics, "warn"));
    expect(applyPrecedent([feat], sys, warn).findings).toEqual([{ featureId: "c1", key: "snap.strain", severity: "warn" }]);

    const added = [0, 1, 2].map(() => mkCase(feat.metrics, "info", { ruleId: "snap.short-beam" }));
    expect(applyPrecedent([feat], sys, added).findings).toContainEqual({ featureId: "c1", key: "snap.short-beam", severity: "info" });
  });

  it("does not act on a split vote", () => {
    const split = [mkCase(feat.metrics, "ok"), mkCase(feat.metrics, "error"), mkCase(feat.metrics, "warn")];
    expect(applyPrecedent([feat], sys, split).changes).toEqual([]);
  });
});

describe("interview questions (stub model)", () => {
  const stats = [
    { ruleId: "snap.strain", total: 10, agree: 4, disagree: 2, severityChanged: 4 },
    { ruleId: "im.draft", total: 10, agree: 9, disagree: 1, severityChanged: 0 },
    { ruleId: "fdm.hole", total: 2, agree: 0, disagree: 2, severityChanged: 0 },
  ];

  it("asks about the rules experts overrule most, given enough evidence", () => {
    const topics = ruleOverrideTopics(stats);
    expect(topics.map((t) => t.id)).toEqual(["rule:snap.strain"]);
    expect(topics[0].summary).toMatch(/6 of 10/);
  });

  it("uses the model's wording where valid and templates elsewhere; prompt carries the topics", async () => {
    const conflicts = caseConflictTopics([
      mkCase({ lnStrainIndex: -4 }, "error", { expert: "ana" }),
      mkCase({ lnStrainIndex: -4.05 }, "ok", { expert: "ben" }),
    ]);
    expect(conflicts).toHaveLength(1);
    const dis = disagreementTopics([{ partId: "p1", key: "c1|snap.strain", positions: [{ expert: "ana", severity: "error" }, { expert: "ben", severity: "warn" }], kind: "severity" }]);
    const topics = selectTopics([...ruleOverrideTopics(stats), ...conflicts, ...dis], 5);
    const seen: string[] = [];
    const stub: InterviewModel = {
      async complete(req) {
        seen.push(req.prompt);
        return 'Here you go: {"questions":[{"topicId":"rule:snap.strain","question":"When do you accept a tab above the repeated-use strain limit?","why":"often overruled"},{"topicId":"bogus","question":"ignored question text","why":"x"}]}';
      },
    };
    const qs = await generateQuestions(stub, topics, "carol");
    expect(qs).toHaveLength(topics.length);
    expect(qs.find((q) => q.topicId === "rule:snap.strain")!.generatedBy).toBe("model");
    expect(qs.filter((q) => q.generatedBy === "template")).toHaveLength(topics.length - 1);
    expect(qs.some((q) => q.topicId === "bogus")).toBe(false);
    for (const t of topics) expect(seen[0]).toContain(t.id);
  });

  it("falls back to templates when the model fails, and drafts rules only from valid output", async () => {
    const broken: InterviewModel = { complete: async () => { throw new Error("offline"); } };
    const qs = await generateQuestions(broken, ruleOverrideTopics(stats), "carol");
    expect(qs.map((q) => q.generatedBy)).toEqual(["template"]);
    const drafter: InterviewModel = {
      complete: async () => '{"title":"Single-use tabs","statement":"A tab assembled once may use the single-use strain limit.","severity":"warn","features":["cantilever"]}',
    };
    expect(await draftRuleFromAnswer(drafter, qs[0], "If it is assembled once at the factory, use the single-use limit.")).toMatchObject({ severity: "warn", features: ["cantilever"] });
    expect(await draftRuleFromAnswer({ complete: async () => "no idea" }, qs[0], "x")).toBeNull();
  });
});

describe("ExpertStore", () => {
  let plm: PlmStore;
  let ex: ExpertStore;
  let reviewId: string;
  beforeEach(async () => {
    plm = await openLocalPlm(":memory:");
    ex = new ExpertStore(plm.db, plm);
    const { revision } = await plm.createItem({ number: "P-1", name: "Clip", kind: "part" }, "ana", { material: "abs", process: "injection-moulding" });
    reviewId = (await plm.addReview(revision.id, { reviewer: "napkin-review", kind: "automated" })).id;
  });

  it("records a judgement with measured values as a disposition and a retrievable case", async () => {
    const f = tab(10, 1.2, 1.0);
    const { disposition, case: c } = await ex.recordJudgement({
      reviewId, findingId: "f1", feature: f, ruleId: "snap.strain", disposition: "severity-changed", originalSeverity: "error", severity: "warn",
      reason: "Assembled once in the factory", measured: { strainRatio: 1.3 }, context: { assembledOnce: 1, strainRatio: 1.3 }, expert: "ben",
    });
    expect(disposition.measured).toEqual({ strainRatio: 1.3 });
    expect(c.verdict).toBe("warn");
    expect(c.material).toBe("abs");
    expect(c.metrics.assembledOnce).toBe(1);
    await ex.recordJudgement({ reviewId, findingId: "f2", feature: tab(30, 1.2, 1.0), ruleId: "snap.strain", disposition: "disagree", reason: "Long arm, low strain", expert: "ben" });
    const near = await ex.similarCases({ feature: tab(20, 2.4, 2.0), ruleId: "snap.strain", context: { assembledOnce: 1, strainRatio: 1.3 } }, 2);
    expect(near[0].case.id).toBe(c.id);
    expect(near[1].case.verdict).toBe("ok");
    expect(await ex.ruleOverrideStats()).toEqual([{ ruleId: "snap.strain", total: 2, agree: 0, disagree: 1, severityChanged: 1 }]);
  });

  it("promotion requires a named sign-off by someone other than the proposer, and freezes the rule", async () => {
    const rule = await ex.proposeRule({ id: "expert.single-use-tab", title: "Single-use tabs", statement: "A tab assembled once may be checked against the single-use strain limit.", severity: "warn", applies: { features: ["cantilever"] }, proposedBy: "ben", evidence: ["case-1"] });
    expect(rule.status).toBe("candidate");
    for (const signedBy of ["", "  ", "system", "ben"])
      await expect(ex.promoteRule(rule.id, { signedBy })).rejects.toSatisfy((e: unknown) => e instanceof ExpertError && e.code === "signoff");

    const kb = await openLocalStore(":memory:");
    const done = await ex.promoteRule(rule.id, { signedBy: "Carol Diaz", role: "chief engineer", note: "matches factory practice" }, kb);
    expect(done.status).toBe("verified");
    expect(done.signedBy).toBe("Carol Diaz");
    expect(done.signedRole).toBe("chief engineer");
    expect(done.signedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    const inKb = await kb.getRule(rule.id);
    expect(inKb?.status).toBe("verified");
    expect(inKb?.reviewNote).toMatch(/Signed off by Carol Diaz \(chief engineer\)/);

    await expect(ex.promoteRule(rule.id, { signedBy: "Dan" })).rejects.toThrow(/verified/);
    await expect(plm.db.run("UPDATE expert_rules SET statement = 'changed' WHERE id = ?", [rule.id])).rejects.toThrow(/signed-off/);
    await expect(
      plm.db.run("INSERT INTO expert_rules (id, title, statement, severity, status, proposed_by, created_at) VALUES ('x', 't', 's', 'warn', 'verified', 'ben', 'now')"),
    ).rejects.toThrow(/CHECK/);
    expect((await plm.auditLog()).map((a) => a.action)).toContain("rule.signoff");
  });

  it("stores interview questions and answers once", async () => {
    const [id] = await ex.saveQuestions("carol", [{ topicId: "rule:snap.strain", question: "When do you accept more strain?", why: "overruled", generatedBy: "template" }]);
    await ex.answer(id, "When the tab is assembled once.");
    await expect(ex.answer(id, "again")).rejects.toThrow(/already answered/);
    expect((await ex.listInterviews("carol"))[0].answer).toMatch(/assembled once/);
  });
});

describe("eval:experts", () => {
  it("runs on synthetic judgements, scores per expert and keeps disagreements", () => {
    const data = syntheticDataset({ seed: 7, parts: 300 });
    const r = evaluate(data);
    expect(r.heldOutParts).toBeGreaterThan(60);
    expect(r.baseline.perExpert.map((e) => e.expert)).toEqual(["ana", "ben", "carol"]);
    for (const e of r.baseline.perExpert) for (const v of [e.precision, e.recall, e.severityAgreement]) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThanOrEqual(1);
    expect(new Set(r.baseline.disagreements.map((d) => d.kind))).toEqual(new Set(["raised-vs-not", "severity"]));
    // carol raises short beams the rules miss, so her recall against the rules alone is below 1
    expect(r.baseline.perExpert.find((e) => e.expert === "carol")!.recall).toBeLessThan(0.95);
    expect(r.withCases).not.toBeNull();
    expect(evaluate(syntheticDataset({ seed: 7, parts: 300 }))).toEqual(r); // deterministic
  });

  it("the CLI prints a JSON report", () => {
    const out = execFileSync("npx", ["tsx", "pipeline/eval-experts.ts", "--parts", "120", "--json"], { encoding: "utf8" });
    const j = JSON.parse(out);
    expect(j.data).toMatch(/synthetic/);
    expect(j.baseline.perExpert).toHaveLength(3);
  }, 60000);
});
