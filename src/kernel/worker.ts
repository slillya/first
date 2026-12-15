/// <reference lib="webworker" />
// CAD kernel worker: owns the OpenCascade WASM instance so the UI thread
// never blocks on booleans or fillets.
import opencascade from "replicad-opencascadejs";
import wasmUrl from "replicad-opencascadejs/wasm?url";
import { setOC, type Shape3D } from "replicad";
import { evaluate } from "./evaluate";
import { analyzeShape } from "../review/analyze";
import { importAsset } from "./importer";
import { meshOf } from "./mesh";
import type { KernelRequest, KernelResponse, MeshData } from "./protocol";

// Build-time constant: true only in the Claude artifact build (see scripts/build-artifact.mjs).
const ARTIFACT = import.meta.env.MODE === "artifact";

let ready: Promise<void> | null = null;
let current: Shape3D | null = null;
// An imported STL is merged facets, so the recognizer must fit its faces instead of trusting B-rep kinds.
let currentFromStl = false;
// Imported solids by blob id, so a file is parsed once however often the part is rebuilt.
const imported = new Map<string, Shape3D>();
const importErrors = new Map<string, string>();

type OcFactory = (options: object) => Promise<unknown>;

async function loadKernel(): Promise<unknown> {
  const factory = opencascade as unknown as OcFactory;
  if (!ARTIFACT) return factory({ locateFile: () => wasmUrl });
  // Artifact files are capped below the kernel's size, so it is published in two halves next to the page.
  const parts = await Promise.all(
    ["../kernel.0.wasm", "../kernel.1.wasm"].map(async (name) => {
      const res = await fetch(new URL(name, self.location.href));
      if (!res.ok) throw new Error(`Could not download the CAD kernel (${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    }),
  );
  const bytes = new Uint8Array(parts[0].length + parts[1].length);
  bytes.set(parts[0]);
  bytes.set(parts[1], parts[0].length);
  return factory({
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) {
      void WebAssembly.instantiate(bytes, imports).then((r) => done(r.instance, r.module));
      return {};
    },
  });
}

function init(): Promise<void> {
  ready ??= loadKernel().then((oc) => setOC(oc as never));
  return ready;
}

const post = (msg: KernelResponse, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

self.onmessage = async (ev: MessageEvent<KernelRequest>) => {
  const req = ev.data;
  try {
    await init();
    if (req.kind === "init") {
      post({ id: req.id, kind: "init" });
    } else if (req.kind === "eval") {
      for (const [blob, a] of Object.entries(req.assets ?? {})) {
        if (imported.has(blob)) continue;
        try {
          imported.set(blob, await importAsset(a.format, a.data));
          importErrors.delete(blob);
        } catch (e) {
          importErrors.set(blob, e instanceof Error ? e.message : "the file could not be read");
        }
      }
      const r = evaluate(req.features, imported);
      for (const f of req.features)
        if (f.type === "import" && !f.suppressed && importErrors.has(f.blob) && !imported.has(f.blob))
          r.status[f.id] = { ok: false, error: `Could not import ${f.fileName}: ${importErrors.get(f.blob)}` };
      current = r.shape;
      // A part mixing an STL import with native features is analysed entirely as segmented STL: exact face kinds and face highlighting are lost for every face.
      currentFromStl = req.features.some((f) => f.type === "import" && !f.suppressed && f.format === "stl");
      let mesh: MeshData | null = null;
      if (r.shape) {
        try {
          mesh = meshOf(r.shape);
        } catch {
          mesh = null;
        }
      }
      post(
        { id: req.id, kind: "eval", status: r.status, body: r.body, mesh },
        mesh ? [mesh.positions.buffer, mesh.normals.buffer, mesh.indices.buffer, mesh.lines.buffer] : [],
      );
    } else if (req.kind === "export") {
      if (!current) throw new Error("There is no solid to export yet");
      const blob = req.format === "step" ? current.blobSTEP() : current.blobSTL({ tolerance: 0.02, angularTolerance: 0.15 });
      post({ id: req.id, kind: "export", data: await blob.arrayBuffer() });
    } else if (req.kind === "analyze") {
      if (!current) throw new Error("There is no solid to measure yet");
      post({ id: req.id, kind: "analyze", features: analyzeShape(current, currentFromStl, req.options), displayFaceIds: !currentFromStl });
    }
  } catch (e) {
    post({ id: req.id, kind: "error", message: e instanceof Error ? e.message : String(e) });
  }
};
