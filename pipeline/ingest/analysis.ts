// The recognizer run on one model's bytes, with no database. Used in this process and inside the
// worker process (model-worker.ts), so both do exactly the same thing.
import { createRequire } from "node:module";
import { RecognizeTimeoutError } from "../../src/review/budget";
import { recognize } from "../../src/review/recognize";
import { parseSTL, segmentMesh } from "../../src/review/mesh/segment";
import type { HoleFeature, PartFeatures, ReviewMesh } from "../../src/review/types";
import type { ShapeKey } from "../../src/identity";
import { shapeKeyOfMesh } from "../../src/identity";

/**
 * Recognizer input read from a STEP file. A loader that has the solid at hand (the OpenCascade one) also gives its shape key
 * (package 99 part B: the key of the body, not of its tessellation); null when the solid has no key (open, inside-out).
 */
export type StepMesh = ReviewMesh & { shapeKey?: ShapeKey | null };

/** Reads a STEP file into recognizer input. Injected in tests, defaulting to the OpenCascade kernel. */
export type StepLoader = (data: ArrayBuffer) => Promise<StepMesh>;

export interface EngineRequest {
  format: "stl" | "step";
  bytes: Uint8Array;
  maxTriangles: number;
  /** The model's time limit in ms. The recognizer is given this less BUDGET_MARGIN_MS, so it stops itself before the caller's kill. */
  timeLimitMs?: number;
}

/** What the time limit keeps for the parts outside the recognizer (reading the file, starting up, sending the result). */
export const BUDGET_MARGIN_MS = 5000;
/** The recognizer's budget never drops below this, however small the time limit. */
export const MIN_BUDGET_MS = 1000;
export const budgetFor = (timeLimitMs: number): number => Math.max(MIN_BUDGET_MS, timeLimitMs - BUDGET_MARGIN_MS);

/**
 * What the seen-before counts need from one analysed model (package 99 part B), in mm: the holes the recogniser found, the
 * dimensions the unit system is judged from (hole diameters and depths, shaft diameters and lengths, then the three sorted
 * bounding-box sizes) and the shape key (null when the body has none).
 */
export interface CountsAnalysis {
  holes: HoleFeature[];
  dims: number[];
  shapeKey: ShapeKey | null;
}

export type EngineResult =
  | ({ ok: true; triangles: number; part: PartFeatures; seconds: number } & CountsAnalysis)
  | { ok: false; kind: "kernel" | "limit" | "timeout" | "memory" | "error"; message: string; triangles?: number };

/**
 * Triangles in STL bytes, counted the way parseSTL reads them: from the header when the file is binary
 * (header count and file size agree), else one triangle for every three "vertex" lines.
 */
export function stlTriangleCount(bytes: Uint8Array): number {
  if (bytes.byteLength >= 84) {
    const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
    if (84 + n * 50 === bytes.byteLength) return n;
  }
  const text = new TextDecoder().decode(bytes);
  return Math.floor((text.match(/vertex\s+\S+\s+\S+\s+\S+/g) ?? []).length / 3);
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 300);

/** Default STEP loader: starts the OpenCascade kernel once, then reads the file into a tessellated mesh with exact face kinds. */
export async function openCascadeStepLoader(): Promise<StepLoader> {
  const require = createRequire(import.meta.url);
  const [{ setOC }, oc, importer, brep, solid] = await Promise.all([
    import("replicad"),
    import("replicad-opencascadejs"),
    import("../../src/kernel/importer"),
    import("../../src/review/brep"),
    import("../../src/identity/solid"),
  ]);
  const init = (oc as unknown as { default: (o: object) => Promise<unknown> }).default;
  setOC((await init({ locateFile: () => require.resolve("replicad-opencascadejs/wasm") })) as never);
  return async (data) => {
    const shape = await importer.importAsset("step", data);
    const mesh: StepMesh = brep.reviewMeshOf(shape);
    try {
      mesh.shapeKey = solid.bodyOfSolid(shape).key;
    } catch {
      mesh.shapeKey = null; // an open or empty solid has no key: the file is still read for its holes
    }
    return mesh;
  };
}

const sizesOf = (r: PartFeatures): number[] => [0, 1, 2].map((i) => r.bbox.max[i] - r.bbox.min[i]).sort((a, b) => a - b);

/** The dimensions of a part for the unit-system evidence: hole and shaft sizes, then the sorted bounding box. */
export function countDims(r: PartFeatures): number[] {
  const d: number[] = [];
  for (const f of r.features) {
    if (f.type === "hole") d.push(f.diameter, f.depth);
    else if (f.type === "shaft") d.push(f.diameter, f.length);
  }
  return [...d, ...sizesOf(r)].filter((v) => Number.isFinite(v) && v > 0);
}

/**
 * Analyse one model. `stepLoader` starts the kernel when first called, and its promise is kept by the caller,
 * so a failed start is remembered and the kernel is not started again for every file.
 */
export async function analyzeBytes(req: EngineRequest, stepLoader: () => Promise<StepLoader>): Promise<EngineResult> {
  const t0 = performance.now();
  // One deadline for segmentation and recognition together. Without a time limit the recognizer runs unbudgeted.
  const deadline = req.timeLimitMs ? Date.now() + budgetFor(req.timeLimitMs) : undefined;
  let triangles: number | undefined;
  try {
    let mesh: StepMesh;
    if (req.format === "stl") {
      triangles = stlTriangleCount(req.bytes);
      if (triangles > req.maxTriangles) return { ok: false, kind: "limit", message: `${triangles} triangles exceeds the limit of ${req.maxTriangles}`, triangles };
      const { positions, indices } = parseSTL(req.bytes);
      if (!indices.length) throw new Error("the STL file has no triangles");
      mesh = segmentMesh(positions, indices, { deadline });
    } else {
      let load: StepLoader;
      try {
        load = await stepLoader();
      } catch (e) {
        return { ok: false, kind: "kernel", message: msg(e) };
      }
      mesh = await load(new Uint8Array(req.bytes).buffer);
      triangles = mesh.indices.length / 3;
      if (triangles > req.maxTriangles) return { ok: false, kind: "limit", message: `${triangles} triangles exceeds the limit of ${req.maxTriangles}`, triangles };
    }
    // The orientation of a downloaded model is unknown: skip the analyses that depend on a direction.
    const part = recognize(mesh, { pullDirection: null, buildDirection: null, deadline });
    let shapeKey: ShapeKey | null = mesh.shapeKey ?? null;
    if (req.format === "stl") {
      try {
        shapeKey = shapeKeyOfMesh(mesh);
      } catch {
        shapeKey = null; // a mesh that is not closed has no shape key
      }
    }
    const holes = part.features.filter((f): f is HoleFeature => f.type === "hole");
    return { ok: true, triangles, part, seconds: Math.round(((performance.now() - t0) / 1000) * 100) / 100, holes, dims: countDims(part), shapeKey };
  } catch (e) {
    if (e instanceof RecognizeTimeoutError) return { ok: false, kind: "timeout", message: `time limit of ${Math.round((req.timeLimitMs ?? e.budgetMs) / 100) / 10} s exceeded: the analysis stopped itself during "${e.stage}" after ${(e.elapsedMs / 1000).toFixed(1)} s`, ...(typeof triangles === "number" ? { triangles } : {}) };
    return { ok: false, kind: "error", message: msg(e) };
  }
}
