// part_review on an STL goes through the mesh alone: limits, the time budget, and agreement with the solid path.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callTool, createTools, type ToolEnv } from "../server/mcp/tools";
import { closeReviewEngines } from "../server/mcp/review-engine";
import { importAsset } from "../src/kernel/importer";
import { analyzeShape } from "../src/review/analyze";
import { reviewPart } from "../src/review/rules";
import { recognize } from "../src/review/recognize";
import { parseSTL, segmentMesh } from "../src/review/mesh/segment";
import type { Feature, Finding, PartFeatures } from "../src/review/types";
import * as F from "./fixtures/parts";

const root = mkdtempSync(join(tmpdir(), "mcp-mesh-"));
const dir = join(root, "data");
const env: ToolEnv = { dataDir: dir, workDir: root, maxFileBytes: 20 * 1024 * 1024, reviewTimeoutMs: 120_000, maxStlTriangles: 200_000 };
beforeAll(async () => {
  mkdirSync(dir);
  await F.initKernel();
}, 60_000);
afterAll(() => {
  closeReviewEngines();
  rmSync(root, { recursive: true, force: true });
});

const review = async (file: string, e: ToolEnv = env, extra: Record<string, unknown> = {}) => {
  const r = await callTool(createTools(e), "part_review", { path: file, material: "abs", process: "im", ...extra });
  return { isError: r.isError === true, data: JSON.parse(r.text) as Record<string, any> };
};

/** A UV sphere of about `triangles` triangles as a binary STL (closed, radius 20 mm). */
function sphereStl(triangles: number): Buffer {
  const lon = Math.round(Math.sqrt(triangles * 1.25));
  const lat = Math.round(triangles / 2 / lon);
  const p = (i: number, j: number): [number, number, number] => {
    const th = (Math.PI * i) / lat;
    const ph = (2 * Math.PI * (j % lon)) / lon;
    return [20 * Math.sin(th) * Math.cos(ph), 20 * Math.sin(th) * Math.sin(ph), 20 * Math.cos(th)];
  };
  const tris: number[][] = [];
  for (let i = 0; i < lat; i++)
    for (let j = 0; j < lon; j++) {
      const a = p(i, j), b = p(i + 1, j), c = p(i + 1, j + 1), d = p(i, j + 1);
      if (i > 0) tris.push([...a, ...b, ...d]);
      if (i < lat - 1) tris.push([...b, ...c, ...d]);
    }
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, k) => t.forEach((v, q) => buf.writeFloatLE(v, 84 + k * 50 + 12 + q * 4)));
  return buf;
}

describe("STL review on the mesh", () => {
  it("reviews a 100,000-triangle STL and reports its triangle count", async () => {
    const stl = sphereStl(100_000);
    const n = stl.readUInt32LE(80);
    expect(n).toBeGreaterThan(95_000);
    writeFileSync(join(dir, "big.stl"), stl);
    const t0 = Date.now();
    const r = await review(join(dir, "big.stl"));
    console.error(`[timing] ${n} triangles reviewed in ${Date.now() - t0} ms`);
    expect(r.isError, JSON.stringify(r.data).slice(0, 300)).toBe(false);
    expect(r.data.file.triangles).toBe(n);
  }, 150_000);

  it("refuses an STL over the limit with the count and the limit, before any analysis", async () => {
    writeFileSync(join(dir, "mid.stl"), sphereStl(3000));
    const r = await review(join(dir, "mid.stl"), { ...env, maxStlTriangles: 1000 });
    expect(r.isError).toBe(true);
    expect(r.data.error).toMatch(/has [\d,]+ triangles; the limit is 1,000/);
  });

  it("a tiny budget stops in segmentation with the typed result, and the next call works", async () => {
    const tools = createTools({ ...env, reviewBudgetMs: 1 });
    const first = await callTool(tools, "part_review", { path: join(dir, "big.stl"), material: "abs", process: "im" });
    const data = JSON.parse(first.text);
    expect(first.isError).toBe(true);
    expect(data.tooComplex).toBe(true);
    expect(data.stage).toMatch(/^segment/);
    expect(data.triangles).toBeGreaterThan(95_000);
    expect(data.timedOut).toBeUndefined();
    const next = await callTool(createTools(env), "part_review", { path: join(dir, "mid.stl"), material: "abs", process: "im" });
    expect(next.isError).toBeUndefined();
  }, 150_000);

  it("an ASCII STL and a binary STL of the same part give the same result", async () => {
    const stl = Buffer.from(await F.hookedArm({ L: 8, b: 6, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 }).blobSTL({ tolerance: 0.02, angularTolerance: 0.15 }).arrayBuffer());
    const { positions } = parseSTL(stl);
    let text = "solid part\n";
    for (let t = 0; t < positions.length; t += 9) {
      text += "facet normal 0 0 0\nouter loop\n";
      for (let v = 0; v < 3; v++) text += `vertex ${positions[t + 3 * v]} ${positions[t + 3 * v + 1]} ${positions[t + 3 * v + 2]}\n`;
      text += "endloop\nendfacet\n";
    }
    text += "endsolid part\n";
    writeFileSync(join(dir, "arm-bin.stl"), stl);
    writeFileSync(join(dir, "arm-ascii.stl"), text);
    const [a, b] = [await review(join(dir, "arm-bin.stl")), await review(join(dir, "arm-ascii.stl"))];
    expect(a.isError, JSON.stringify(a.data).slice(0, 200)).toBe(false);
    expect(b.isError).toBe(false);
    expect(b.data.part).toEqual(a.data.part);
    expect(b.data.findings).toEqual(a.data.findings);
    expect(b.data.file.triangles).toBe(a.data.file.triangles);
  }, 60_000);
});

// ---- the mesh path against the solid path, on the same STL -----------------------------------------------

const rel = (x: number, y: number) => Math.abs(x - y) / Math.max(1e-9, Math.abs(y));

/** Largest difference between two numbers-and-text trees, as a relative difference (absolute 0.05 mm / degrees for values near zero). */
function worst(a: unknown, b: unknown, path: string, out: string[], tol: number): void {
  // The two walls of a pair share a thickness and have opposite normals: which is listed first is arbitrary, so a normal is compared up to sign.
  if (path.endsWith(".normal") && Array.isArray(a) && Array.isArray(b)) {
    if (!(a as number[]).every((x, i) => Math.abs(Math.abs(x) - Math.abs((b as number[])[i])) < 0.05)) out.push(`${path}: ${JSON.stringify(a)} against ${JSON.stringify(b)}`);
    return;
  }
  if (typeof a === "number" && typeof b === "number") {
    if (Math.abs(a - b) > 0.05 && rel(a, b) > tol) out.push(`${path}: ${a} against ${b}`);
  } else if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.push(`${path}: length ${a.length} against ${b.length}`);
    else a.forEach((x, i) => worst(x, b[i], `${path}[${i}]`, out, tol));
  } else if (a && b && typeof a === "object" && typeof b === "object") {
    for (const k of Object.keys(b as object)) if (k !== "faceIds" && k !== "faceId" && k !== "id" && k !== "center" && k !== "minAt") worst((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, out, tol);
  } else if (a !== b) out.push(`${path}: ${String(a)} against ${String(b)}`);
}

const sortKey = (f: Feature) => {
  const nums = Object.entries(f).filter(([k]) => !["faceIds", "id", "center", "rootCenter", "tipCenter", "bbox", "type"].includes(k)).flatMap(([, v]) => JSON.stringify(v).match(/-?\d+\.?\d*/g) ?? []).map((x) => Math.abs(Number(x)).toFixed(1));
  return `${f.type}:${nums.join(":")}`;
};

describe("mesh path against the solid path on kernel-built fixtures", () => {
  const cases: [string, () => ReturnType<typeof F.box>][] = [
    ["snap arm", () => F.hookedArm({ L: 8, b: 6, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 })],
    ["plate with holes", () => F.plateWithHoles()],
    ["box", () => F.box()],
  ];
  for (const [name, make] of cases)
    it(`${name}: features and findings agree`, async () => {
      const stl = Buffer.from(await make().blobSTL({ tolerance: 0.02, angularTolerance: 0.15 }).arrayBuffer());
      const data = stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength) as ArrayBuffer;
      // old: the STL as a solid of one face per triangle, tessellated again and segmented
      const solid: PartFeatures = analyzeShape(await importAsset("stl", data), true);
      // new: the mesh alone
      const { positions, indices } = parseSTL(stl);
      const mesh: PartFeatures = recognize(segmentMesh(positions, indices));
      const diffs: string[] = [];
      expect(mesh.features.map((f) => f.type).sort(), name).toEqual(solid.features.map((f) => f.type).sort());
      worst(
        { ...mesh, features: [...mesh.features].sort((x, y) => sortKey(x).localeCompare(sortKey(y))) },
        { ...solid, features: [...solid.features].sort((x, y) => sortKey(x).localeCompare(sortKey(y))) },
        "part",
        diffs,
        0.03,
      );
      const key = (f: Finding) => `${f.ruleId}:${f.severity}:${f.title}`;
      const fa = reviewPart(mesh, { material: "abs", process: "im" });
      const fb = reviewPart(solid, { material: "abs", process: "im" });
      expect(fa.map(key).sort(), name).toEqual(fb.map(key).sort());
      console.error(`[equivalence] ${name}: ${mesh.features.length} features, ${fa.length} findings, differences: ${diffs.length ? diffs.join(" | ") : "none"}`);
      expect(diffs, name).toEqual([]);
    }, 60_000);
});
