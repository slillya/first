import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { evaluate } from "../src/kernel/evaluate";
import { importAsset, MAX_STL_TRIANGLES } from "../src/kernel/importer";
import { meshOf } from "../src/kernel/mesh";
import { FeatureSchema, type Feature } from "../src/model/schema";
import { normalizeSketch } from "../src/sketch/build";

const require = createRequire(import.meta.url);

beforeAll(async () => {
  const oc = await (opencascade as unknown as (o: object) => Promise<unknown>)({
    locateFile: () => require.resolve("replicad-opencascadejs/wasm"),
  });
  setOC(oc as never);
}, 60_000);

const parse = (fs: unknown[]): Feature[] =>
  fs.map((f) => {
    const p = FeatureSchema.parse(f);
    return p.type === "sketch" ? normalizeSketch(p) : p;
  });

const plate: unknown[] = [
  {
    id: "sk1",
    type: "sketch",
    plane: { base: "XY" },
    profiles: [
      { type: "rect", cx: 0, cy: 0, w: 40, h: 20 },
      { type: "circle", cx: 0, cy: 0, d: 10 },
    ],
  },
  { id: "ex1", type: "extrude", sketch: "sk1", distance: 5, op: "add" },
];

const cutFeatures: unknown[] = [
  { id: "sk2", type: "sketch", plane: { base: "XY", offset: 5 }, profiles: [{ type: "rect", cx: 12, cy: 0, w: 6, h: 6 }] },
  { id: "ex2", type: "extrude", sketch: "sk2", distance: 2, op: "cut" },
];

const imp = (format: "step" | "stl") => ({ id: "im1", type: "import", format, blob: "b1", fileName: `plate.${format}` });

async function roundTrip(format: "step" | "stl") {
  const src = evaluate(parse(plate));
  const blob = format === "step" ? src.shape!.blobSTEP() : src.shape!.blobSTL({ tolerance: 0.01, angularTolerance: 0.1 });
  const data = await blob.arrayBuffer();
  const shape = await importAsset(format, data);
  return { src, shape, features: parse([imp(format), ...cutFeatures]) };
}

describe.each([
  ["step", 0.001],
  ["stl", 0.01],
] as const)("%s import", (format, tol) => {
  it("round-trips volume and bounding box", async () => {
    const { src, shape, features } = await roundTrip(format);
    const r = evaluate(features.slice(0, 1), new Map([["b1", shape]]));
    expect(r.status.im1).toEqual({ ok: true });
    expect(Math.abs(r.body!.volume / src.body!.volume - 1)).toBeLessThan(tol);
    for (let i = 0; i < 3; i++) {
      const size = src.body!.bbox.max[i] - src.body!.bbox.min[i];
      expect(Math.abs(r.body!.bbox.min[i] - src.body!.bbox.min[i])).toBeLessThan(size * tol);
      expect(Math.abs(r.body!.bbox.max[i] - src.body!.bbox.max[i])).toBeLessThan(size * tol);
    }
    expect(meshOf(shape).indices.length).toBeGreaterThan(0);
  });

  it("can be cut after import", async () => {
    const { src, shape, features } = await roundTrip(format);
    const r = evaluate(features, new Map([["b1", shape]]));
    expect(r.status.ex2).toEqual({ ok: true });
    expect(Math.abs(src.body!.volume - r.body!.volume - 6 * 6 * 2) / (6 * 6 * 2)).toBeLessThan(tol * 20);
  });

  it("reports a missing blob as a feature error without throwing", () => {
    const r = evaluate(parse([imp(format)]));
    expect(r.status.im1.ok).toBe(false);
    expect(r.status.im1.error).toMatch(/missing/);
    expect(r.shape).toBeNull();
  });
});

describe("import edge cases", () => {
  it("fuses several solids from one STEP file", async () => {
    const mk = (cx: number) =>
      evaluate(
        parse([
          { id: "s", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx, cy: 0, w: 10, h: 10 }] },
          { id: "e", type: "extrude", sketch: "s", distance: 5, op: "add" },
        ]),
      ).shape!;
    const { makeCompound } = await import("replicad");
    const data = await makeCompound([mk(0), mk(30)]).blobSTEP().arrayBuffer();
    const shape = await importAsset("step", data);
    const r = evaluate(parse([imp("step")]), new Map([["b1", shape]]));
    expect(r.body!.volume).toBeCloseTo(1000, 0);
  });

  it("rejects a STEP with no solid and oversized or empty STLs", async () => {
    await expect(importAsset("step", new TextEncoder().encode("not a step file").buffer as ArrayBuffer)).rejects.toThrow();
    const big = new ArrayBuffer(84 + (MAX_STL_TRIANGLES + 1) * 50);
    new DataView(big).setUint32(80, MAX_STL_TRIANGLES + 1, true);
    await expect(importAsset("stl", big)).rejects.toThrow(/triangles/);
    await expect(importAsset("stl", new ArrayBuffer(10))).rejects.toThrow(/no triangles/);
  });
});

describe("STL triangle count is strict", () => {
  const binary = (declared: number, triangles: number, header = "", extra = 0) => {
    const buf = new Uint8Array(84 + triangles * 50 + extra);
    buf.set(new TextEncoder().encode(header.slice(0, 80)));
    new DataView(buf.buffer).setUint32(80, declared, true);
    return buf.buffer as ArrayBuffer;
  };

  it("refuses a binary STL whose header says one triangle but whose body holds thousands, with 'endfacet' in the header and a spare byte", async () => {
    const data = binary(1, MAX_STL_TRIANGLES + 1000, "solid x endfacet endfacet", 1);
    await expect(importAsset("stl", data)).rejects.toThrow(/triangles; the limit/);
  });

  it("refuses a file that is both a binary STL and ASCII facets", async () => {
    const data = binary(3, 3, "solid both");
    new Uint8Array(data).set(new TextEncoder().encode("vertex 0 0 0 vertex 1 0 0 vertex 0 1 0"), 90);
    await expect(importAsset("stl", data)).rejects.toThrow(/ambiguous/);
  });

  it("counts an ASCII STL by its vertex lines and refuses one without 'solid' at the start", async () => {
    const facet = "facet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\n";
    const ascii = (n: number) => new TextEncoder().encode(`solid t\n${facet.repeat(n)}endsolid t\n`).buffer as ArrayBuffer;
    await expect(importAsset("stl", ascii(MAX_STL_TRIANGLES + 1))).rejects.toThrow(/triangles; the limit/);
    const noSolid = new TextEncoder().encode(facet.repeat(3)).buffer as ArrayBuffer;
    await expect(importAsset("stl", noSolid)).rejects.toThrow(/no triangles/);
  });
});
