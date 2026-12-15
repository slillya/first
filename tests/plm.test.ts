import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { d1Driver, type D1Like, type D1PreparedLike } from "../knowledge/driver";
import { PlmError, PlmStore, revLetter, splitSql } from "../src/plm/index";
import { openLocalPlm, PLM_SCHEMA_PATH, plmSchemaSql } from "../src/plm/node";
import type { PartFeatures } from "../src/review/types";

const features: PartFeatures = {
  bbox: { min: [0, 0, 0], max: [40, 20, 10] },
  thickness: { min: 1.5, minAt: [0, 0, 0], median: 2 },
  features: [{ type: "hole", id: "h1", diameter: 3.4, depth: 10, through: true, axis: [0, 0, 1], center: [10, 10, 0], faceIds: [4] }],
};

let clock = 0;
const opts = () => ({ now: () => new Date(Date.UTC(2026, 0, 1) + clock++ * 1000).toISOString() });

async function expectPlmError(p: Promise<unknown>, code: PlmError["code"]) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof PlmError && e.code === code);
}

describe("schema script and revision letters", () => {
  it("splitSql keeps trigger bodies whole", () => {
    const stmts = splitSql(plmSchemaSql());
    const triggers = stmts.filter((s) => /^CREATE TRIGGER/i.test(s));
    expect(triggers.length).toBe(12);
    for (const t of triggers) expect(t).toMatch(/BEGIN[\s\S]*RAISE[\s\S]*END$/);
    expect(stmts.every((s) => !s.startsWith("--"))).toBe(true);
    expect(splitSql("SELECT 'a;b'; SELECT 2")).toEqual(["SELECT 'a;b'", "SELECT 2"]);
  });

  it("revision letters skip I O Q S X Z", () => {
    expect([1, 8, 9, 12, 13, 14, 20, 21, 22, 40, 41].map(revLetter)).toEqual(["A", "H", "J", "M", "N", "P", "Y", "AA", "AB", "AY", "BA"]);
    expect(() => revLetter(0)).toThrow();
  });
});

describe("PLM store", () => {
  let plm: PlmStore;
  beforeEach(async () => {
    plm = await openLocalPlm(":memory:", opts());
  });

  it("lifecycle: a released revision cannot be modified, by the API or by SQL", async () => {
    const { item, revision: a } = await plm.createItem({ number: "P-100", name: "Latch", kind: "part" }, "ana", { material: "abs", process: "fdm", features });
    expect(a.rev).toBe("A");
    expect(a.state).toBe("draft");
    expect((await plm.updateDraft(a.id, { mass: 0.012, finish: "none" }, "ana")).mass).toBe(0.012);
    await plm.submitForReview(a.id, "ana");
    await expectPlmError(plm.updateDraft(a.id, { mass: 1 }, "ana"), "frozen"); // in review is frozen too
    const released = await plm.release(a.id, "lead");
    expect(released.state).toBe("released");
    expect(released.releasedBy).toBe("lead");
    expect(released.features).toEqual(features);

    await expectPlmError(plm.updateDraft(a.id, { material: "pc" }, "ana"), "frozen");
    await expectPlmError(plm.submitForReview(a.id, "ana"), "transition");
    // The database refuses even if the API is bypassed.
    await expect(plm.db.run("UPDATE plm_revisions SET material = 'pc' WHERE id = ?", [a.id])).rejects.toThrow(/frozen/);
    await expect(plm.db.run("UPDATE plm_revisions SET state = 'draft' WHERE id = ?", [a.id])).rejects.toThrow(/transition/);
    await expect(plm.db.run("UPDATE plm_revisions SET released_by = 'mallory' WHERE id = ?", [a.id])).rejects.toThrow(/stamps/);
    await expect(plm.db.run("DELETE FROM plm_revisions WHERE id = ?", [a.id])).rejects.toThrow(/draft/);
    expect((await plm.getRevision(a.id))!.material).toBe("abs");
    expect(item.number).toBe("P-100");
  });

  it("a change creates the next revision with the same content, and releasing it obsoletes the previous one", async () => {
    const { item, revision: a } = await plm.createItem({ number: "P-200", name: "Bracket", kind: "part" }, "ana", { material: "al-6061-t6", process: "cnc-milling", features });
    await expectPlmError(plm.startChange({ itemId: item.id, reasonCategory: "cost", description: "x", requestedBy: "ana" }), "conflict"); // A not released
    await plm.submitForReview(a.id, "ana");
    await plm.release(a.id, "lead");

    const { change, revision: b } = await plm.startChange({ itemId: item.id, reasonCategory: "manufacturability", description: "Open inside corner radius to 3 mm", requestedBy: "ben" });
    expect(change.number).toBe("ECO-0001");
    expect(b.rev).toBe("B");
    expect(b.previousRevisionId).toBe(a.id);
    expect(b.material).toBe("al-6061-t6");
    expect(b.features).toEqual(features);
    expect(change.fromRevisionId).toBe(a.id);
    expect(change.toRevisionId).toBe(b.id);
    await expectPlmError(plm.startChange({ itemId: item.id, reasonCategory: "cost", description: "second", requestedBy: "ben" }), "conflict"); // B is open

    await plm.updateDraft(b.id, { geometryHash: "sha256:bbb" }, "ben");
    expect((await plm.getRevision(a.id))!.geometryHash).toBeNull(); // A untouched
    await plm.submitForReview(b.id, "ben");
    await plm.release(b.id, "lead");
    expect((await plm.getRevision(a.id))!.state).toBe("obsolete");
    expect((await plm.releasedRevision(item.id))!.id).toBe(b.id);
    await expect(plm.db.run("UPDATE plm_revisions SET state = 'released' WHERE id = ?", [a.id])).rejects.toThrow(/transition/);
  });

  it("BOM, where-used across levels, frozen BOMs and cycle checks", async () => {
    const pin = await plm.createItem({ number: "P-1", name: "Pin", kind: "part" }, "ana");
    const screw = await plm.createItem({ number: "B-M3", name: "M3x8 screw", kind: "purchased", supplier: "Acme", supplierPartNumber: "ISO 4762 M3x8" }, "ana");
    const sub = await plm.createItem({ number: "A-10", name: "Hinge", kind: "assembly" }, "ana");
    const top = await plm.createItem({ number: "A-1", name: "Box", kind: "assembly" }, "ana");

    await expectPlmError(plm.setBom(pin.revision.id, [{ childItemId: screw.item.id, quantity: 1 }], "ana"), "invalid"); // parts have no BOM
    await plm.setBom(sub.revision.id, [{ childItemId: pin.item.id, quantity: 2, findNumber: 1 }, { childItemId: screw.item.id, quantity: 4, findNumber: 2 }], "ana");
    await plm.setBom(top.revision.id, [{ childItemId: sub.item.id, quantity: 1, findNumber: 1 }, { childItemId: screw.item.id, quantity: 2, findNumber: 2 }], "ana");
    await expectPlmError(plm.setBom(sub.revision.id, [{ childItemId: top.item.id, quantity: 1 }], "ana"), "invalid"); // cycle
    await expectPlmError(plm.setBom(sub.revision.id, [{ childItemId: sub.item.id, quantity: 1 }], "ana"), "invalid"); // self

    const wu = await plm.whereUsed(pin.item.id);
    expect(wu.map((w) => [w.level, w.parentNumber, w.quantity])).toEqual([
      [1, "A-10", 2],
      [2, "A-1", 1],
    ]);
    const wuScrew = await plm.whereUsed(screw.item.id, { maxDepth: 1 });
    expect(wuScrew.map((w) => w.parentNumber).sort()).toEqual(["A-1", "A-10"]);

    // An assembly cannot be released before its children are.
    await plm.submitForReview(sub.revision.id, "ana");
    await expectPlmError(plm.release(sub.revision.id, "lead"), "invalid");
    for (const r of [pin.revision, screw.revision]) {
      await plm.submitForReview(r.id, "ana");
      await plm.release(r.id, "lead");
    }
    await plm.release(sub.revision.id, "lead");
    expect(await plm.whereUsed(pin.item.id, { states: ["released"] })).toHaveLength(1);

    // Released BOM is frozen in the API and in SQL.
    await expectPlmError(plm.setBom(sub.revision.id, [], "ana"), "frozen");
    await expect(plm.db.run("DELETE FROM plm_bom_lines WHERE parent_revision_id = ?", [sub.revision.id])).rejects.toThrow(/frozen/);
    await expect(
      plm.db.run("INSERT INTO plm_bom_lines (parent_revision_id, child_item_id, quantity) VALUES (?, ?, 1)", [sub.revision.id, pin.item.id]),
    ).rejects.toThrow(/frozen/);
    expect(await plm.getBom(sub.revision.id)).toHaveLength(2);

    // A change to the sub-assembly copies its BOM into the new draft revision.
    const { revision: subB } = await plm.startChange({ itemId: sub.item.id, reasonCategory: "cost", description: "Drop to two screws", requestedBy: "ana" });
    expect((await plm.getBom(subB.id)).map((l) => l.quantity)).toEqual([2, 4]);
    await plm.setBom(subB.id, [{ childItemId: pin.item.id, quantity: 2, findNumber: 1 }, { childItemId: screw.item.id, quantity: 2, findNumber: 2 }], "ana");
    expect((await plm.getBom(sub.revision.id)).map((l) => l.quantity)).toEqual([2, 4]);
  });

  it("reviews, dispositions, manufacturing, inspection, tests, failures and full history", async () => {
    const { item, revision: a } = await plm.createItem({ number: "P-300", name: "Clip", kind: "part" }, "ana", { material: "abs", process: "injection-moulding" });
    const review = await plm.addReview(a.id, {
      reviewer: "napkin-review",
      kind: "automated",
      findings: [{ id: "f1", severity: "error", featureId: "c1", title: "Snap tab over-strained", detail: "", values: { strainRatio: 1.4 }, fix: "", ruleId: "snap.strain", source: "bayer-snapfit" }],
    });
    await plm.addDisposition({ reviewId: review.id, findingId: "f1", featureId: "c1", featureType: "cantilever", ruleId: "snap.strain", disposition: "severity-changed", originalSeverity: "error", severity: "warn", reason: "Assembled once in the factory", measured: { strainRatio: 1.4 }, expert: "carol" });
    await plm.addDisposition({ reviewId: review.id, featureId: "h1", featureType: "hole", disposition: "added", severity: "warn", title: "Boss too close to edge", reason: "Sink on cosmetic face", expert: "carol" });
    await expectPlmError(plm.addDisposition({ reviewId: review.id, findingId: "f1", disposition: "severity-changed", originalSeverity: "error", severity: "error", reason: "x", expert: "carol" }), "invalid");
    await expectPlmError(plm.addDisposition({ reviewId: review.id, disposition: "added", reason: "x", expert: "carol" }), "invalid");
    await expectPlmError(plm.addDisposition({ reviewId: review.id, findingId: "f1", disposition: "agree", reason: "ok", expert: " " }), "invalid");
    await expect(plm.db.run("UPDATE plm_dispositions SET severity = 'error'")).rejects.toThrow(/append-only/);

    await plm.addManufacturing(a.id, { vendor: "Moulder Ltd", process: "injection-moulding", quantity: 5000, unitCost: 0.42, toolingCost: 14000, currency: "EUR", leadTimeDays: 42, dfmFeedback: "Add 1 degree draft on the clip sides", recordedBy: "ana" });
    const ok = await plm.addInspection(a.id, { featureId: "h1", characteristic: "hole diameter", nominal: 3.4, tolMinus: 0, tolPlus: 0.1, measured: 3.48, inspector: "dan", machine: "cmm-1", lot: "L1" });
    const bad = await plm.addInspection(a.id, { featureId: "h1", characteristic: "hole diameter", nominal: 3.4, tolMinus: 0, tolPlus: 0.1, measured: 3.38, inspector: "dan" });
    const edge = await plm.addInspection(a.id, { characteristic: "length", nominal: 40, tolMinus: -0.2, tolPlus: 0.2, measured: 40.2, inspector: "dan" });
    expect([ok.inTolerance, bad.inTolerance, edge.inTolerance]).toEqual([true, false, true]);
    await expectPlmError(plm.addInspection(a.id, { characteristic: "x", nominal: 1, tolMinus: 0.1, tolPlus: -0.1, measured: 1, inspector: "dan" }), "invalid");
    await plm.addTest(a.id, { featureId: "c1", name: "1000-cycle latch", result: "fail", value: 640, unit: "cycles", lowerLimit: 1000, testedBy: "eve" });
    await plm.addFailure(a.id, { featureId: "c1", origin: "test", mode: "cracked at tab root", cause: "sharp root", correctiveAction: "0.5 mm root fillet", severity: "error", reportedBy: "eve" });

    const h = await plm.history(item.id);
    expect(h.item.number).toBe("P-300");
    expect(h.revisions).toHaveLength(1);
    const r = h.revisions[0];
    expect(r.reviews[0].findings[0].ruleId).toBe("snap.strain");
    expect(r.dispositions.map((d) => d.disposition)).toEqual(["severity-changed", "added"]);
    expect(r.dispositions[0].measured).toEqual({ strainRatio: 1.4 });
    expect(r.manufacturing[0].dfmFeedback).toMatch(/draft/);
    expect(r.inspections).toHaveLength(3);
    expect(r.tests[0].result).toBe("fail");
    expect(r.failures[0].mode).toMatch(/tab root/);
    expect(h.audit.map((x) => x.action)).toEqual([
      "item.create",
      "revision.create",
      "review.create",
      "disposition.create",
      "disposition.create",
      "manufacturing.create",
      "inspection.create",
      "inspection.create",
      "inspection.create",
      "test.create",
      "failure.create",
    ]);
    await expect(plm.db.run("DELETE FROM plm_audit")).rejects.toThrow(/append-only/);
    await expect(plm.db.run("UPDATE plm_audit SET actor = 'x'")).rejects.toThrow(/append-only/);
  });

  it("rejects duplicate part numbers", async () => {
    await plm.createItem({ number: "P-1", name: "a", kind: "part" }, "ana");
    await expectPlmError(plm.createItem({ number: "P-1", name: "b", kind: "part" }, "ana"), "conflict");
  });
});

describe("D1 driver path", () => {
  // A minimal D1-shaped wrapper over node:sqlite, to check the schema applies statement by statement and triggers fire.
  function fakeD1(): D1Like {
    const db = new DatabaseSync(":memory:");
    const prep = (sql: string, params: unknown[] = []): D1PreparedLike => ({
      bind: (...v: unknown[]) => prep(sql, v),
      run: async () => {
        const r = db.prepare(sql).run(...(params as never[]));
        return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      },
      all: async <T>() => ({ results: db.prepare(sql).all(...(params as never[])) as T[] }),
    });
    return { prepare: (sql) => prep(sql), exec: async (sql) => db.exec(sql) };
  }

  it("works on a D1-shaped driver", async () => {
    const plm = new PlmStore(d1Driver(fakeD1()), opts());
    await plm.init(readFileSync(PLM_SCHEMA_PATH, "utf8"));
    const { revision } = await plm.createItem({ number: "P-9", name: "x", kind: "part" }, "ana");
    await plm.submitForReview(revision.id, "ana");
    await plm.release(revision.id, "lead");
    await expect(plm.db.run("UPDATE plm_revisions SET mass = 1 WHERE id = ?", [revision.id])).rejects.toThrow(/frozen/);
  });
});
