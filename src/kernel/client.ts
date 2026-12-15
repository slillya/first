import type { RecognizeOptions } from "../review/recognize";
import type { PartFeatures } from "../review/types";
import type { Feature } from "../model/schema";
import { getBlob } from "../model/blobs";
import type { AssetData, EvalOutcome, KernelRequest, KernelResponse } from "./protocol";

type Pending = { resolve: (r: KernelResponse) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let seq = 0;
// Blob ids whose bytes the worker already holds; never re-send megabytes on every edit.
const sent = new Set<string>();
const pending = new Map<number, Pending>();

function get(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (ev: MessageEvent<KernelResponse>) => {
    const p = pending.get(ev.data.id);
    if (!p) return;
    pending.delete(ev.data.id);
    if (ev.data.kind === "error") p.reject(new Error(ev.data.message));
    else p.resolve(ev.data);
  };
  worker.onerror = (ev) => {
    const err = new Error(ev.message || "The CAD kernel failed to load");
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    // The next call starts a fresh worker, which holds none of the files sent so far.
    worker?.terminate();
    worker = null;
    sent.clear();
  };
  return worker;
}

type Body<K extends KernelRequest["kind"]> = Omit<Extract<KernelRequest, { kind: K }>, "id">;

function call<K extends KernelRequest["kind"]>(req: Body<K>): Promise<Extract<KernelResponse, { kind: K }>> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as Pending["resolve"], reject });
    get().postMessage({ ...req, id });
  });
}

export const kernel = {
  init: () => call<"init">({ kind: "init" }),
  async evaluate(features: Feature[]): Promise<EvalOutcome> {
    const assets: Record<string, AssetData> = {};
    const fresh: string[] = [];
    for (const f of features) {
      if (f.type !== "import" || f.suppressed || sent.has(f.blob) || assets[f.blob]) continue;
      const bytes = await getBlob(f.blob);
      if (!bytes) continue; // the worker reports "imported file is missing"
      assets[f.blob] = { format: f.format, data: bytes.slice().buffer };
      fresh.push(f.blob);
    }
    const r = await call<"eval">({ kind: "eval", features, assets: fresh.length ? assets : undefined });
    for (const id of fresh) sent.add(id);
    return { status: r.status, body: r.body, mesh: r.mesh };
  },
  async analyze(options?: RecognizeOptions): Promise<{ features: PartFeatures; displayFaceIds: boolean }> {
    const r = await call<"analyze">({ kind: "analyze", options });
    return { features: r.features, displayFaceIds: r.displayFaceIds };
  },
  async export(format: "step" | "stl"): Promise<ArrayBuffer> {
    return (await call<"export">({ kind: "export", format })).data;
  },
};
