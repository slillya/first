import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import { drawPolysides, exportSTEP, getOC, makeBox, makeCompound, makeCylinder, setOC, type Shape3D } from "replicad";
import { importAsset, importStepSolids, MAX_STEP_FACES } from "../src/kernel/importer";

const require = createRequire(import.meta.url);

beforeAll(async () => {
  const oc = await (opencascade as unknown as (o: object) => Promise<unknown>)({
    locateFile: () => require.resolve("replicad-opencascadejs/wasm"),
  });
  setOC(oc as never);
}, 60_000);

type V3 = [number, number, number];

/** A box with its low corner at `at`. */
const box = (w: number, d: number, h: number, at: V3 = [0, 0, 0]): Shape3D => makeBox(at, [at[0] + w, at[1] + d, at[2] + h]) as Shape3D;
const cyl = (r: number, h: number, at: V3 = [0, 0, 0]): Shape3D => makeCylinder(r, h, at, [0, 0, 1]) as Shape3D;

/** The kernel writes the file (millimetres), the way tests/fixtures/assemblies.ts does. */
function step(parts: { shape: Shape3D; name?: string }[]): Promise<ArrayBuffer> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const oc: any = getOC();
  try {
    return exportSTEP(parts.map((p, i) => ({ shape: p.shape.clone(), name: p.name ?? `part${i}` })), { unit: "MM", modelUnit: "MM" }).arrayBuffer();
  } finally {
    oc.Interface_Static.SetCVal("xstep.cascade.unit", "MM");
    oc.Interface_Static.SetCVal("write.step.unit", "MM");
  }
}

const near = (a: number, b: number, rel = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.abs(b));
const boxNear = (got: { min: V3; max: V3 }, want: { min: V3; max: V3 }) => {
  for (let i = 0; i < 3; i++) {
    expect(Math.abs(got.min[i] - want.min[i])).toBeLessThan(1e-6);
    expect(Math.abs(got.max[i] - want.max[i])).toBeLessThan(1e-6);
  }
};
const sortedVolumes = (r: { solids: { volume: number }[] }) => r.solids.map((s) => s.volume).sort((a, b) => a - b);
const asBuffer = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

describe("importStepSolids", () => {
  it("1. returns three separate solids with their own volume and box, in a stable order", async () => {
    const a = box(23.7, 17.3, 11.9);
    const b = cyl(6.35, 19.1, [40.2, 3.1, 0]);
    const c = box(31.3, 21.7, 9.3, [70.4, -5.9, 2.2]).cut(cyl(4.15, 40, [80.1, 3.3, -5])) as Shape3D;
    const want = [
      { volume: 23.7 * 17.3 * 11.9, min: [0, 0, 0] as V3, max: [23.7, 17.3, 11.9] as V3 },
      { volume: Math.PI * 6.35 * 6.35 * 19.1, min: [40.2 - 6.35, 3.1 - 6.35, 0] as V3, max: [40.2 + 6.35, 3.1 + 6.35, 19.1] as V3 },
      { volume: 31.3 * 21.7 * 9.3 - Math.PI * 4.15 * 4.15 * 9.3, min: [70.4, -5.9, 2.2] as V3, max: [101.7, 15.8, 11.5] as V3 },
    ];
    const data = await step([{ shape: a }, { shape: b }, { shape: c }]);
    const r1 = await importStepSolids(data);
    const r2 = await importStepSolids(data);
    expect(r1.solids).toHaveLength(3);
    // the file's order is not necessarily the order written, so match each expected solid by its volume
    for (const w of want) {
      const got = r1.solids.find((s) => Math.abs(s.volume - w.volume) <= 1e-6 * w.volume);
      expect(got, `volume ${w.volume}`).toBeDefined();
      boxNear(got!.bbox, w);
    }
    expect(r1.solids.map((s) => s.index)).toEqual([0, 1, 2]);
    expect(r2.solids.map((s) => s.volume)).toEqual(r1.solids.map((s) => s.volume));
    expect(r2.solids.map((s) => s.bbox)).toEqual(r1.solids.map((s) => s.bbox));
  });

  it("2. keeps two boxes that share a face apart, where importAsset fuses them", async () => {
    const v1 = 21.3 * 14.7 * 9.1, v2 = 21.3 * 14.7 * 6.9;
    const data = await step([{ shape: box(21.3, 14.7, 9.1) }, { shape: box(21.3, 14.7, 6.9, [0, 0, 9.1]) }]);
    const r = await importStepSolids(data);
    expect(r.solids).toHaveLength(2);
    const vols = sortedVolumes(r);
    near(vols[0], Math.min(v1, v2));
    near(vols[1], Math.max(v1, v2));
    const fused = await importAsset("step", data);
    near(fused.boundingBox.bounds[1][2] - fused.boundingBox.bounds[0][2], 16);
    // importAsset: one body with the summed volume
    const { measureVolume } = await import("replicad");
    near(measureVolume(fused), v1 + v2);
    expect(fused.solids).toHaveLength(1);
  });

  it("3. returns a pin in a hole with clearance as two solids", async () => {
    const plate = box(40.3, 30.7, 12.9).cut(cyl(5.1, 20, [20.1, 15.3, -3])) as Shape3D;
    const pin = cyl(4.85, 17.3, [20.1, 15.3, -2.2]);
    const data = await step([{ shape: plate }, { shape: pin }]);
    const r = await importStepSolids(data);
    expect(r.solids).toHaveLength(2);
    const vols = sortedVolumes(r);
    const vPlate = 40.3 * 30.7 * 12.9 - Math.PI * 5.1 * 5.1 * 12.9;
    const vPin = Math.PI * 4.85 * 4.85 * 17.3;
    near(vols[0], Math.min(vPlate, vPin));
    near(vols[1], Math.max(vPlate, vPin));
    const pinOut = r.solids.find((s) => Math.abs(s.volume - vPin) < 1e-6 * vPin)!;
    boxNear(pinOut.bbox, { min: [20.1 - 4.85, 15.3 - 4.85, -2.2], max: [20.1 + 4.85, 15.3 + 4.85, 15.1] });
  });

  it("4. returns two overlapping solids whose volumes exceed the fused volume by the overlap", async () => {
    const w = 23.7, d = 17.3, h = 11.9, dx = 10.3;
    const overlap = (w - dx) * d * h;
    const data = await step([{ shape: box(w, d, h) }, { shape: box(w, d, h, [dx, 0, 0]) }]);
    const r = await importStepSolids(data);
    expect(r.solids).toHaveLength(2);
    near(r.solids[0].volume, w * d * h);
    near(r.solids[1].volume, w * d * h);
    const { measureVolume } = await import("replicad");
    const fusedVolume = measureVolume(await importAsset("step", data));
    near(fusedVolume, 2 * w * d * h - overlap);
    near(r.solids[0].volume + r.solids[1].volume - fusedVolume, overlap, 1e-6);
  });

  it("5. returns forty copies of one part, at their placed boxes", async () => {
    const part = box(7.3, 5.9, 4.7).cut(cyl(1.3, 10, [3.65, 2.95, -1])) as Shape3D;
    const vPart = 7.3 * 5.9 * 4.7 - Math.PI * 1.3 * 1.3 * 4.7;
    const places: V3[] = [];
    for (let i = 0; i < 40; i++) places.push([(i % 8) * 11.3 + 0.37, Math.floor(i / 8) * 9.1 - 3.13, (i % 3) * 5.7]);
    const data = await step(places.map((p) => ({ shape: part.clone().translate(p[0], p[1], p[2]) as Shape3D })));
    const r = await importStepSolids(data);
    expect(r.solids).toHaveLength(40);
    const used = new Set<number>();
    for (const s of r.solids) {
      near(s.volume, vPart);
      const k = places.findIndex((p, j) => !used.has(j) && Math.abs(s.bbox.min[0] - p[0]) < 1e-6 && Math.abs(s.bbox.min[1] - p[1]) < 1e-6 && Math.abs(s.bbox.min[2] - p[2]) < 1e-6);
      expect(k, `no placement for solid ${s.index}`).toBeGreaterThanOrEqual(0);
      used.add(k);
      boxNear(s.bbox, { min: places[k], max: [places[k][0] + 7.3, places[k][1] + 5.9, places[k][2] + 4.7] });
    }
    expect(used.size).toBe(40);
  }, 300_000);

  it("6. refuses a file above the solid limit, above the face limit and with no solid, as importAsset does", async () => {
    const many = await step(Array.from({ length: 65 }, (_, i) => ({ shape: box(3.1, 2.7, 1.9, [i * 4.3, 0, 0]) })));
    await expect(importStepSolids(many)).rejects.toThrow("the STEP file has 65 separate solids; the limit is 64");
    await expect(importAsset("step", many)).rejects.toThrow("the STEP file has 65 separate solids; the limit is 64");

    // 60 prisms of 340 sides: 60 * 342 faces, above MAX_STEP_FACES
    const prism = (k: number): Shape3D =>
      (drawPolysides(10, 340).sketchOnPlane("XY", [k * 30, 0, 0]) as unknown as { extrude(h: number): Shape3D }).extrude(4.7);
    const faces = 60 * 342;
    expect(faces).toBeGreaterThan(MAX_STEP_FACES);
    const heavy = await step(Array.from({ length: 60 }, (_, k) => ({ shape: prism(k) })));
    const sentence = `the STEP file has ${faces.toLocaleString("en")} faces; the limit is ${MAX_STEP_FACES.toLocaleString("en")}`;
    await expect(importStepSolids(heavy)).rejects.toThrow(sentence);
    await expect(importAsset("step", heavy)).rejects.toThrow(sentence);

    const face = (box(5.3, 4.1, 3.7).faces[0]) as unknown as Shape3D;
    const none = await step([{ shape: face }]);
    const noSolid = "the STEP file contains no solid (only surfaces or curves)";
    await expect(importStepSolids(none)).rejects.toThrow(noSolid);
    await expect(importAsset("step", none)).rejects.toThrow(noSolid);
  }, 300_000);

  it("7. exported again and imported, gives the same count and volumes", async () => {
    const data = await step([{ shape: box(23.7, 17.3, 11.9) }, { shape: cyl(6.35, 19.1, [40.2, 3.1, 0]) }, { shape: box(31.3, 21.7, 9.3, [70.4, -5.9, 2.2]) }]);
    const first = await importStepSolids(data);
    const again = await importStepSolids(await step(first.solids.map((s) => ({ shape: s.shape }))));
    expect(again.solids).toHaveLength(first.solids.length);
    const a = sortedVolumes(first), b = sortedVolumes(again);
    for (let i = 0; i < a.length; i++) near(b[i], a[i]);
  });

  it("8. says that the names cannot be read on this kernel build", async () => {
    const named = await importStepSolids(await step([{ shape: box(23.7, 17.3, 11.9), name: "bracket" }, { shape: cyl(6.35, 19.1), name: "pin" }]));
    expect(named.names).toBe("not available");
    expect(named.solids.every((s) => s.name === null)).toBe(true);
    expect(named.notes.some((n) => /names/.test(n))).toBe(true);
    // the kernel build has the CAF writer and no CAF reader
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const oc: any = getOC();
    expect(typeof oc.STEPCAFControl_Writer).toBe("function");
    expect(oc.STEPCAFControl_Reader).toBeUndefined();
    expect(oc.XCAFApp_Application).toBeUndefined();
  });

  it("9. leaves out a loose face beside a solid, with a note", async () => {
    const solid = box(23.7, 17.3, 11.9);
    const loose = box(5.3, 4.1, 3.7, [60.3, 0, 0]).faces[0] as unknown as Shape3D;
    const data = await (async () => {
      const blob = makeCompound([solid.clone(), loose]).blobSTEP();
      return blob.arrayBuffer();
    })();
    const r = await importStepSolids(data);
    expect(r.solids).toHaveLength(1);
    near(r.solids[0].volume, 23.7 * 17.3 * 11.9);
    expect(r.notes).toContain("Left out because they belong to no solid: 1 shell, 1 face.");
    const clean = await importStepSolids(await step([{ shape: solid }]));
    expect(clean.notes.some((n) => /Left out/.test(n))).toBe(false);
  });
});
