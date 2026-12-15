// Child process of the MCP server: loads one part into the CAD kernel, recognises its features and applies the
// rules. It runs here, not in the server, so a model that takes too long can be stopped by killing this process.
// Its stdout is not connected to anything; diagnostics go to stderr.
import { createRequire } from "node:module";
import type { Finding, PartFeatures, Vec3 } from "../../src/review/types";

export interface ReviewRequest {
  id: number;
  format: "step" | "stl";
  bytes: Uint8Array;
  material?: string;
  process?: string;
  pullDirection?: Vec3;
  buildDirection?: Vec3;
  /** Time allowed to the recognizer, ms; it stops itself and says so (the parent's kill is the backstop). */
  budgetMs?: number;
  /** Most triangles an STL may hold (reviewed on the mesh alone). */
  maxTriangles: number;
}

export type ReviewReply =
  | { id: number; ok: true; features: PartFeatures; findings: Finding[]; triangles: number }
  | { id: number; ok: false; tooComplex: true; stage: string; allowedMs: number; elapsedMs: number; triangles: number | null; message: string }
  | { id: number; ok: false; message: string };

let kernel: Promise<void> | null = null;

function initKernel(): Promise<void> {
  kernel ??= (async () => {
    const require = createRequire(import.meta.url);
    const { default: opencascade } = await import("replicad-opencascadejs");
    const { setOC } = await import("replicad");
    const oc = await (opencascade as unknown as (o: object) => Promise<unknown>)({
      locateFile: () => require.resolve("replicad-opencascadejs/wasm"),
      print: (s: string) => console.error(s),
      printErr: (s: string) => console.error(s),
    });
    setOC(oc as never);
  })();
  return kernel;
}

/** An STL is reviewed on its mesh: no solid is built and the CAD kernel is not started. */
async function reviewMesh(m: ReviewRequest, data: ArrayBuffer): Promise<ReviewReply> {
  const { stlTriangles } = await import("../../src/kernel/importer");
  const { parseSTL, segmentMesh } = await import("../../src/review/mesh/segment");
  const { recognize } = await import("../../src/review/recognize");
  const { RecognizeTimeoutError } = await import("../../src/review/budget");
  const { reviewPart } = await import("../../src/review/rules");
  const triangles = stlTriangles(data); // strict: throws for a file that is both binary and ASCII
  if (triangles === 0) throw new Error("the STL file has no triangles (it is neither a binary STL nor an ASCII STL starting with \"solid\")");
  if (triangles > m.maxTriangles) throw new Error(`the STL has ${triangles.toLocaleString("en")} triangles; the limit is ${m.maxTriangles.toLocaleString("en")}`);
  // One deadline over segmentation and recognition.
  const deadline = m.budgetMs !== undefined ? Date.now() + m.budgetMs : undefined;
  try {
    const { positions, indices } = parseSTL(new Uint8Array(data));
    if (!indices.length) throw new Error("the STL file has no triangles");
    const mesh = segmentMesh(positions, indices, deadline !== undefined ? { deadline } : {});
    const features = recognize(mesh, {
      ...(m.pullDirection ? { pullDirection: m.pullDirection } : {}),
      ...(m.buildDirection ? { buildDirection: m.buildDirection } : {}),
      ...(deadline !== undefined ? { deadline } : {}),
    });
    const findings = rules(m, features, reviewPart);
    return { id: m.id, ok: true, features, findings, triangles };
  } catch (e) {
    if (e instanceof RecognizeTimeoutError)
      return { id: m.id, ok: false, tooComplex: true, stage: e.stage, allowedMs: e.budgetMs, elapsedMs: e.elapsedMs, triangles, message: e.message };
    throw e;
  }
}

function rules(m: ReviewRequest, features: PartFeatures, reviewPart: (pf: PartFeatures, ctx: { material: string; process: string; pullDirection?: Vec3; buildDirection?: Vec3 }) => Finding[]): Finding[] {
  return m.material && m.process
    ? reviewPart(features, { material: m.material, process: m.process, ...(m.pullDirection ? { pullDirection: m.pullDirection } : {}), ...(m.buildDirection ? { buildDirection: m.buildDirection } : {}) })
    : [];
}

async function review(m: ReviewRequest): Promise<ReviewReply> {
  const data = m.bytes.buffer.slice(m.bytes.byteOffset, m.bytes.byteOffset + m.bytes.byteLength) as ArrayBuffer;
  if (m.format === "stl") return reviewMesh(m, data);
  await initKernel();
  const { importAsset } = await import("../../src/kernel/importer");
  const { analyzeShape } = await import("../../src/review/analyze");
  const { reviewPart } = await import("../../src/review/rules");
  const { reviewTolerance } = await import("../../src/review/brep");
  const { RecognizeTimeoutError } = await import("../../src/review/budget");
  const shape = await importAsset("step", data);
  const triangleCount = (): number | null => {
    try {
      return shape.mesh(reviewTolerance(shape)).triangles.length / 3;
    } catch {
      return null;
    }
  };
  let features: PartFeatures;
  try {
    features = analyzeShape(shape, false, {
      ...(m.pullDirection ? { pullDirection: m.pullDirection } : {}),
      ...(m.buildDirection ? { buildDirection: m.buildDirection } : {}),
      ...(m.budgetMs !== undefined ? { budgetMs: m.budgetMs } : {}),
    });
  } catch (e) {
    if (e instanceof RecognizeTimeoutError)
      return { id: m.id, ok: false, tooComplex: true, stage: e.stage, allowedMs: e.budgetMs, elapsedMs: e.elapsedMs, triangles: triangleCount(), message: e.message };
    throw e;
  }
  return { id: m.id, ok: true, features, findings: rules(m, features, reviewPart), triangles: triangleCount() ?? 0 };
}

if (process.send) {
  process.on("message", (m: ReviewRequest) => {
    review(m)
      .catch((e): ReviewReply => ({ id: m.id, ok: false, message: e instanceof Error ? e.message : String(e) }))
      .then((r) => process.send!(r));
  });
  process.send({ ready: true });
}
