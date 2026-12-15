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
}

export type ReviewReply =
  | { id: number; ok: true; features: PartFeatures; findings: Finding[] }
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

async function review(m: ReviewRequest): Promise<ReviewReply> {
  await initKernel();
  const { importAsset } = await import("../../src/kernel/importer");
  const { analyzeShape } = await import("../../src/review/analyze");
  const { reviewPart } = await import("../../src/review/rules");
  const data = m.bytes.buffer.slice(m.bytes.byteOffset, m.bytes.byteOffset + m.bytes.byteLength) as ArrayBuffer;
  const shape = await importAsset(m.format, data);
  const features = analyzeShape(shape, m.format === "stl", {
    ...(m.pullDirection ? { pullDirection: m.pullDirection } : {}),
    ...(m.buildDirection ? { buildDirection: m.buildDirection } : {}),
  });
  const findings =
    m.material && m.process
      ? reviewPart(features, { material: m.material, process: m.process, ...(m.pullDirection ? { pullDirection: m.pullDirection } : {}), ...(m.buildDirection ? { buildDirection: m.buildDirection } : {}) })
      : [];
  return { id: m.id, ok: true, features, findings };
}

if (process.send) {
  process.on("message", (m: ReviewRequest) => {
    review(m)
      .catch((e): ReviewReply => ({ id: m.id, ok: false, message: e instanceof Error ? e.message : String(e) }))
      .then((r) => process.send!(r));
  });
  process.send({ ready: true });
}
