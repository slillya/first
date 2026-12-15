// Seen-before counts wiring, round 2, W9: copies of one part at other scales, and its mirror image, with real geometry. The parts are
// built by the kernel, written to STEP and read back through the ingestion engine, so the keys are the ones ingestion stores.
import { beforeAll, describe, expect, it } from "vitest";
import { exportSTEP, makeBox, makeCylinder } from "replicad";
import type { Shape3D } from "replicad";
import { buildCounts } from "../pipeline/counts/build";
import { bodyLoader } from "../pipeline/counts/bodies";
import { recordCounts, type CountsFile } from "../pipeline/counts/ingest";
import { holding, openMemoryDb, sha256Of } from "../pipeline/counts/testkit";
import { InProcessEngine } from "../pipeline/ingest/engine";
import { initKernel } from "./fixtures/parts";

/** An asymmetric part (a through hole, a blind hole and a boss off the middle), so that its mirror image is a different hand. */
function original(): Shape3D {
  let b = makeBox([-20, -15, 0], [20, 15, 12]);
  b = b.cut(makeCylinder(5.1054 / 2, 14, [8, 5, -1], [0, 0, 1]));
  b = b.cut(makeCylinder(4, 6, [-10, -6, 6], [0, 0, 1]));
  return b.fuse(makeCylinder(4, 3, [12, -8, 12], [0, 0, 1]));
}

describe("scaled and mirrored copies, real geometry (W9)", () => {
  const bytes = new Map<string, Uint8Array>();
  const files: Record<string, Extract<CountsFile, { ok: true }>> = {};
  beforeAll(async () => {
    await initKernel();
    const shapes: [string, Shape3D][] = [["base", original()], ["x1.01", original().scale(1.01)], ["x1.13", original().scale(1.13)], ["x1.28", original().scale(1.28)], ["mirror", original().mirror("YZ")], ["mirror x1.13", original().mirror("YZ").scale(1.13)]];
    const written: [string, Uint8Array][] = [];
    for (const [n, s] of shapes) written.push([n, new Uint8Array(await exportSTEP([{ shape: s, name: "p" }], { unit: "MM", modelUnit: "MM" }).arrayBuffer())]);
    const engine = new InProcessEngine();
    for (const [n, b] of written) {
      const r = await engine.analyze({ format: "step", bytes: b, maxTriangles: 2_000_000, timeLimitMs: 60_000 });
      if (!r.ok || !r.shapeKey) throw new Error(`${n}: ${r.ok ? "no shape key" : r.message}`);
      const sha = sha256Of(b);
      bytes.set(sha, b);
      files[n] = { sha256: sha, format: "step", ok: true, holes: r.holes, dims: r.dims, shapeKey: r.shapeKey, bytes: b };
    }
  }, 300_000);

  const solidDesigns = (r: Awaited<ReturnType<typeof buildCounts>>) => r.strata.filter((s) => s.geometry === "solid").reduce((n, s) => n + s.designs, 0);

  it("gives the same family key at every scale and for the mirror image, and different shape classes for the scaled copies", () => {
    const fam = new Set(Object.values(files).map((f) => f.shapeKey!.family));
    expect(fam.size).toBe(1);
    expect(files["x1.01"].shapeKey!.code).not.toBe(files["base"].shapeKey!.code);
    expect(files["mirror"].shapeKey!.code).toBe(files["base"].shapeKey!.code);
  });

  it("merges them into one design inside one origin", async () => {
    const kb = await openMemoryDb();
    const bodyOf = bodyLoader(async (f) => bytes.get(f.sha256) ?? null);
    for (const n of Object.keys(files)) await recordCounts(kb.db, files[n], holding("author-a"), { bodyOf });
    const classes = await kb.db.all<{ shape_class: number }>("SELECT DISTINCT shape_class FROM count_shapes");
    expect(classes.length).toBeGreaterThan(1); // the scaled copies are not the same part: only the family key joins them
    const r = await buildCounts(kb.db, { bodyOf });
    expect(solidDesigns(r)).toBe(1);
  }, 120_000);

  it("reports what the family key does across origins: the scaled copy on another origin is a design of its own and is not questioned", async () => {
    const kb = await openMemoryDb();
    const bodyOf = bodyLoader(async (f) => bytes.get(f.sha256) ?? null);
    for (const n of ["base", "x1.01", "mirror"]) await recordCounts(kb.db, files[n], holding("author-a"), { bodyOf });
    await recordCounts(kb.db, files["x1.13"], holding("author-b"), { bodyOf });
    const r = await buildCounts(kb.db, { bodyOf });
    expect(solidDesigns(r)).toBe(2);
    // the shared-shape rule of section 11.1 is on shape classes: a copy at another scale is another class, so nothing is questioned
    expect(r.questionedShapes).toEqual([]);
    expect(r.questioned).toEqual([]);
    // the mirror image of a part is the same class' keys (the code is equal) but not the same part: the same hand is needed
    await recordCounts(kb.db, files["base"], holding("author-b"), { bodyOf });
    const r2 = await buildCounts(kb.db, { bodyOf });
    expect(r2.questionedShapes.length).toBe(1); // the identical file on both origins is the shared shape
  }, 120_000);
});
