import { describe, expect, it } from "vitest";
import { ExpertStore } from "../src/expert/store";
import {
  CANDIDATE_MODELS,
  compareLabels,
  cosine,
  EmbeddingIndex,
  loadOnnxRuntime,
  nameByExamples,
  normaliseMesh,
  OptionalDependencyMissing,
  PerceptionStore,
  perceive,
  principalExtents,
  renderView,
  renderViews,
  samplePoints,
  STANDARD_VIEWS,
  StubShapeEncoder,
  viewToRgb,
} from "../src/perception/index";
import { boxMesh, cylinderMesh, lBracketMesh, transformMesh, tubeMesh } from "../src/perception/shapes";
import { openLocalPlm } from "../src/plm/node";
import type { PartFeatures, ReviewMesh } from "../src/review/types";

const view = (name: string) => STANDARD_VIEWS.find((v) => v.name === name)!;
const coverage = (m: Uint8Array) => m.reduce((a, b) => a + b, 0) / m.length;

describe("renderer", () => {
  const cube = boxMesh(10, 10, 10);

  it("renders a cube from the top: square silhouette, normals toward the camera, constant depth", () => {
    const v = renderView(cube, view("+z"), 128);
    // Cube side in the unit sphere is 2/sqrt(3); the square covers (1/sqrt(3))^2 / 1 of the [-1,1]^2 frame = 1/3.
    expect(coverage(v.mask)).toBeCloseTo(1 / 3, 1);
    let checked = 0;
    for (let k = 0; k < v.mask.length; k++) {
      if (!v.mask[k]) {
        expect(v.depth[k]).toBe(0);
        expect(v.faceId[k]).toBe(-1);
        continue;
      }
      expect(v.normal[3 * k + 2]).toBeCloseTo(1, 5);
      expect(v.depth[k]).toBeCloseTo((1 + 1 / Math.sqrt(3)) / 2, 4); // top face at distance 1/sqrt(3) toward the camera
      expect(v.faceId[k]).toBe(1); // the "top" face group
      checked++;
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it("an isometric view sees three faces; a cylinder's end view is a disc", () => {
    const iso = renderView(cube, view("iso++"), 96);
    expect(new Set([...iso.faceId].filter((x) => x >= 0)).size).toBe(3);
    const cyl = renderView(cylinderMesh(5, 4), view("+z"), 128);
    // radius in the unit sphere: 5 / hypot(5, 2) ; disc area / frame area = pi r^2 / 4
    const r = 5 / Math.hypot(5, 2);
    expect(coverage(cyl.mask)).toBeCloseTo((Math.PI * r * r) / 4, 1);
  });

  it("does not depend on size or position", () => {
    const a = renderViews(cube, { size: 48 });
    const b = renderViews(transformMesh(boxMesh(37, 37, 37), 0, 0, 0, [100, -20, 5]), { size: 48 });
    for (let i = 0; i < a.length; i++) {
      expect(Array.from(b[i].mask)).toEqual(Array.from(a[i].mask));
      for (let k = 0; k < a[i].depth.length; k++) expect(b[i].depth[k]).toBeCloseTo(a[i].depth[k], 4);
    }
  });

  it("produces RGB images for image encoders", () => {
    const v = renderView(cube, view("iso++"), 32);
    for (const mode of ["normal", "depth", "shaded"] as const) {
      const img = viewToRgb(v, mode);
      expect(img.length).toBe(3 * 32 * 32);
      expect(img[0]).toBe(mode === "depth" ? 0 : 255); // corner is background
    }
  });

  it("samples points area-weighted on the surface, deterministically", () => {
    const plate = boxMesh(50, 50, 2);
    const s = samplePoints(plate, 4000, 3);
    expect(s.points.length).toBe(12000);
    let big = 0;
    for (let i = 0; i < 4000; i++) {
      expect(Math.hypot(s.points[3 * i], s.points[3 * i + 1], s.points[3 * i + 2])).toBeLessThanOrEqual(1 + 1e-5);
      if (Math.abs(s.normals[3 * i + 2]) > 0.9) big++;
    }
    expect(big / 4000).toBeCloseTo(5000 / 5400, 1);
    expect(Array.from(samplePoints(plate, 100, 3).points)).toEqual(Array.from(samplePoints(plate, 100, 3).points));
    const [e1, e2, e3] = principalExtents(s.points);
    expect(e1).toBeCloseTo(e2, 1);
    expect(e3).toBeLessThan(0.1 * e1);
  });

  it("normaliseMesh fits the unit sphere", () => {
    const p = normaliseMesh(lBracketMesh(40, 20, 30, 3));
    let r = 0;
    for (let i = 0; i < p.length; i += 3) r = Math.max(r, Math.hypot(p[i], p[i + 1], p[i + 2]));
    expect(r).toBeCloseTo(1, 5);
  });
});

describe("retrieval and naming with the deterministic stub encoder", () => {
  const enc = new StubShapeEncoder();
  const R = (a: number, b: number, c: number) => (m: ReviewMesh) => transformMesh(m, a, b, c);
  const library: [string, ReviewMesh][] = [
    ["flat plate", boxMesh(50, 40, 2)],
    ["flat plate", R(0.3, 0.2, 1)(boxMesh(60, 60, 3))],
    ["flat plate", R(1.2, 0, 0.4)(boxMesh(45, 55, 2.5))],
    ["shaft", cylinderMesh(4, 80)],
    ["shaft", R(1.5, 0.3, 0)(cylinderMesh(5, 100))],
    ["shaft", R(0.2, 1.1, 0.5)(cylinderMesh(3, 70))],
    ["block", boxMesh(20, 22, 25)],
    ["block", R(0.4, 0.4, 0.4)(boxMesh(30, 28, 26))],
    ["block", R(1, 0, 1)(boxMesh(18, 20, 19))],
    ["bushing or tube", tubeMesh(20, 17, 12)],
    ["bushing or tube", R(1.4, 0, 0)(tubeMesh(25, 22, 15))],
    ["bushing or tube", R(0.3, 0.9, 0)(tubeMesh(18, 15, 10))],
    ["bracket", lBracketMesh(40, 20, 30, 3)],
    ["bracket", R(0, 0.5, 1.2)(lBracketMesh(50, 25, 35, 4))],
    ["bracket", R(1, 1, 0)(lBracketMesh(45, 20, 40, 3))],
  ];
  const queries: [string, ReviewMesh][] = [
    ["flat plate", R(0.7, 0.9, 0.1)(boxMesh(55, 48, 2.2))],
    ["shaft", R(0.9, 0.1, 0.6)(cylinderMesh(4.5, 90))],
    ["block", R(0.2, 1.3, 0.3)(boxMesh(24, 21, 23))],
    ["bushing or tube", R(0.6, 0.2, 0.2)(tubeMesh(22, 19, 13))],
    ["bracket", R(0.5, 0.2, 0.9)(lBracketMesh(42, 22, 33, 3.5))],
  ];

  it("embeddings are deterministic unit vectors", async () => {
    const a = await enc.embed({ mesh: boxMesh(10, 20, 30) });
    const b = await enc.embed({ mesh: boxMesh(10, 20, 30) });
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(a.length).toBe(enc.dim);
    expect(cosine(a, a)).toBeCloseTo(1, 6);
  });

  it("finds the same kind of part first and names it from labelled examples", async () => {
    const index = new EmbeddingIndex<{ label: string }>(enc.dim);
    for (const [i, [label, mesh]] of library.entries()) index.add(`lib-${i}`, (await perceive(mesh, enc)).embedding, { label });
    const results: string[] = [];
    for (const [label, mesh] of queries) {
      const { embedding, names } = await perceive(mesh, enc, { examples: index });
      const hit = index.search(embedding, 1)[0];
      results.push(`${label} -> ${hit.meta.label} (${hit.score.toFixed(3)}), named ${names[0].label} ${names[0].score.toFixed(2)}`);
      expect(hit.meta.label, results.join("\n")).toBe(label);
      expect(names[0].label).toBe(label);
      expect(names.reduce((s, n) => s + n.score, 0)).toBeCloseTo(1, 6);
    }
  });

  it("returns no names rather than guessing when it has neither text labels nor examples", async () => {
    expect((await perceive(boxMesh(1, 1, 1), enc, { labels: ["bracket"] })).names).toEqual([]);
    expect(nameByExamples(new Float32Array(enc.dim), new EmbeddingIndex(enc.dim))).toEqual([]);
  });

  it("stores embeddings per revision and returns similar parts with their expert cases", async () => {
    const plm = await openLocalPlm(":memory:");
    const store = new PerceptionStore(plm.db);
    await store.init();
    const ex = new ExpertStore(plm.db, plm);
    const revs: Record<string, string> = {};
    for (const [i, [label, mesh]] of library.entries()) {
      const { revision } = await plm.createItem({ number: `P-${i}`, name: label, kind: "part" }, "ana");
      revs[`lib-${i}`] = revision.id;
      await store.put(revision.id, enc.id, (await perceive(mesh, enc)).embedding, [{ label, score: 1 }]);
    }
    await ex.addCase({ revisionId: revs["lib-12"], featureType: "thin-wall", metrics: { lnThickness: Math.log(3) }, verdict: "warn", reason: "Leg too thin for the bolt load", expert: "carol" });
    const q = (await perceive(queries[4][1], enc)).embedding;
    const sim = await store.casesOfSimilar(q, enc.id, 3);
    expect(sim[0].names[0].label).toBe("bracket");
    expect(sim.flatMap((s) => s.cases).map((c) => c.reason)).toContain("Leg too thin for the bolt load");
    const byRevision = await store.similar(revs["lib-0"], enc.id, 2); // query by a stored revision excludes itself
    expect(byRevision.map((s) => s.revisionId)).not.toContain(revs["lib-0"]);
    expect(byRevision[0].names[0].label).toBe("flat plate");
    await store.put(revs["lib-0"], enc.id, new Float32Array(enc.dim).fill(1)); // derived data: replaceable
    expect((await store.get(revs["lib-0"], enc.id))!.vector[0]).toBe(1);
  });
});

describe("second opinion on feature labels", () => {
  const features: PartFeatures = {
    bbox: { min: [0, 0, 0], max: [1, 1, 1] },
    thickness: { min: 1, minAt: [0, 0, 0], median: 1 },
    features: [
      { type: "hole", id: "h1", diameter: 3, depth: 5, through: true, axis: [0, 0, 1], center: [0, 0, 0], faceIds: [1, 2] },
      { type: "thin-wall", id: "w1", thickness: 0.8, area: 100, center: [0, 0, 0], normal: [0, 0, 1], faceIds: [3] },
      { type: "shaft", id: "s1", diameter: 4, length: 10, axis: [0, 0, 1], center: [0, 0, 0], faceIds: [6] },
    ],
  };

  it("reports mismatches, weak support and features the recognizer missed; agreement produces nothing", () => {
    const u = compareLabels(features, [
      { faceId: 1, label: "hole", confidence: 0.9 },
      { faceId: 2, label: "hole", confidence: 0.8 },
      { faceId: 3, label: "cantilever", confidence: 0.8 },
      { faceId: 6, label: "plane", confidence: 0.3 },
      { faceId: 4, label: "cantilever", confidence: 0.85 },
      { faceId: 5, label: "cantilever", confidence: 0.75 },
      { faceId: 7, label: "fillet", confidence: 0.99 },
    ]);
    expect(u.map((x) => [x.kind, x.featureId, x.model])).toEqual([
      ["label-mismatch", "w1", "cantilever"],
      ["low-model-support", "s1", null],
      ["possible-missed-feature", null, "cantilever"],
    ]);
    expect(u[2].faceIds).toEqual([4, 5]);
    expect(u[2].confidence).toBeCloseTo(0.8, 6);
  });
});

describe("real encoders (optional dependency)", () => {
  it("the runtime import is guarded and fails with an actionable message when absent", async () => {
    await expect(loadOnnxRuntime("@napkin-test/not-installed-runtime")).rejects.toBeInstanceOf(OptionalDependencyMissing);
    await expect(loadOnnxRuntime("@napkin-test/not-installed-runtime")).rejects.toThrow(/npm install @napkin-test\/not-installed-runtime/);
  });

  it("records every candidate model's license as unconfirmed until read", () => {
    for (const m of Object.values(CANDIDATE_MODELS)) {
      expect(m.license.license).toBe("to confirm");
      expect(m.license.confirmed).toBe(false);
    }
  });
});
