// Real encoders through an ONNX runtime (transformers.js). UNTESTED IN THIS REPOSITORY: the runtime is not a
// dependency yet and model weights could not be downloaded where this was written. The code follows the
// documented transformers.js API (pipeline, AutoProcessor, AutoTokenizer, CLIP*ModelWithProjection, RawImage);
// run tests/perception.test.ts's "real encoder" steps on a machine with the package and network access.
//
// The runtime is loaded with a guarded dynamic import so that this file typechecks, bundles and tests
// without it installed. Weights download on first use into the runtime's cache (on the owner's machine).
// Browser-safe: no Node imports here; the runtime itself picks WASM or WebGPU in the browser and onnxruntime-node in Node.

import { meanPool, softmax } from "./similarity";
import { renderViews, viewToRgb } from "./render";
import type { EncoderInput, ModelLicense, NamedGuess, RenderedView, ShapeEncoder } from "./types";

export const ONNX_RUNTIME_PACKAGE = "@huggingface/transformers";

export class OptionalDependencyMissing extends Error {
  constructor(readonly pkg: string, cause?: unknown) {
    super(`Optional dependency ${pkg} is not installed. Install it with: npm install ${pkg}`);
    this.name = "OptionalDependencyMissing";
    (this as { cause?: unknown }).cause = cause;
  }
}

// Minimal structural types for the parts of transformers.js used here.
interface Tensor {
  data: Float32Array | number[];
  dims: number[];
}
interface RawImageCtor {
  new (data: Uint8ClampedArray, width: number, height: number, channels: number): unknown;
}
interface Runtime {
  pipeline(task: string, model: string, opts?: Record<string, unknown>): Promise<(input: unknown, opts?: Record<string, unknown>) => Promise<Tensor>>;
  AutoProcessor: { from_pretrained(id: string): Promise<(images: unknown) => Promise<Record<string, unknown>>> };
  AutoTokenizer: { from_pretrained(id: string): Promise<(texts: string[], opts?: Record<string, unknown>) => Record<string, unknown>> };
  CLIPVisionModelWithProjection: { from_pretrained(id: string): Promise<(inputs: Record<string, unknown>) => Promise<{ image_embeds: Tensor }>> };
  CLIPTextModelWithProjection: { from_pretrained(id: string): Promise<(inputs: Record<string, unknown>) => Promise<{ text_embeds: Tensor }>> };
  RawImage: RawImageCtor;
}

let runtime: Promise<Runtime> | null = null;

/** Load the optional runtime, or throw OptionalDependencyMissing. */
export function loadOnnxRuntime(pkg = ONNX_RUNTIME_PACKAGE): Promise<Runtime> {
  if (!runtime || pkg !== ONNX_RUNTIME_PACKAGE) {
    const p = (async () => {
      try {
        // A variable specifier keeps TypeScript and the bundler from resolving the package at build time.
        return (await import(/* @vite-ignore */ pkg)) as Runtime;
      } catch (e) {
        throw new OptionalDependencyMissing(pkg, e);
      }
    })();
    if (pkg !== ONNX_RUNTIME_PACKAGE) return p;
    runtime = p.catch((e) => {
      runtime = null;
      throw e;
    });
  }
  return runtime;
}

/** Candidate models. Hub ids and licenses are to be confirmed on the owner's machine before use. */
export const CANDIDATE_MODELS: Record<string, { hubId: string; role: string; license: ModelLicense }> = {
  "dinov2-small": {
    hubId: "onnx-community/dinov2-small",
    role: "image similarity (self-supervised features)",
    license: { license: "to confirm", url: "the model card on the hub and the upstream facebookresearch/dinov2 repository", confirmed: false },
  },
  "clip-vit-b32": {
    hubId: "Xenova/clip-vit-base-patch32",
    role: "zero-shot naming from text labels, image similarity",
    license: { license: "to confirm", url: "the model card on the hub and the upstream openai/CLIP repository", confirmed: false },
  },
  "siglip-b16": {
    hubId: "Xenova/siglip-base-patch16-224",
    role: "zero-shot naming from text labels",
    license: { license: "to confirm", url: "the model card on the hub and the upstream google-research/big_vision repository", confirmed: false },
  },
};

function toImages(rt: Runtime, views: RenderedView[]) {
  return views.map((v) => new rt.RawImage(viewToRgb(v, "shaded"), v.width, v.height, 3));
}

function rows(t: Tensor): Float32Array[] {
  const [n, d] = t.dims.length === 2 ? t.dims : [1, t.dims[t.dims.length - 1]];
  const data = Float32Array.from(t.data as ArrayLike<number>);
  return Array.from({ length: n }, (_, i) => data.slice(i * d, (i + 1) * d));
}

/**
 * Self-supervised image encoder (DINOv2; a JEPA-family image encoder fits the same shape). Embeds each rendered
 * view and mean-pools. Uses the CLS token of the last hidden state.
 */
export class OnnxImageEncoder implements ShapeEncoder {
  readonly modality = "multiview-image" as const;
  readonly needs = { views: true };
  private extractor: Promise<(input: unknown, opts?: Record<string, unknown>) => Promise<Tensor>> | null = null;

  constructor(
    readonly id: string,
    readonly dim: number,
    private readonly hubId: string,
    readonly license: ModelLicense,
    private readonly opts: { size?: number } = {},
  ) {}

  static dinov2Small() {
    const m = CANDIDATE_MODELS["dinov2-small"];
    return new OnnxImageEncoder("dinov2-small", 384, m.hubId, m.license, { size: 224 });
  }

  async embed(input: EncoderInput): Promise<Float32Array> {
    const rt = await loadOnnxRuntime();
    this.extractor ??= rt.pipeline("image-feature-extraction", this.hubId);
    const ex = await this.extractor;
    const views = input.views ?? renderViews(input.mesh, { size: this.opts.size ?? 224 });
    const out: Float32Array[] = [];
    for (const img of toImages(rt, views)) {
      const t = await ex(img);
      const d = t.dims[t.dims.length - 1];
      out.push(Float32Array.from((t.data as ArrayLike<number>) as number[]).slice(0, d)); // CLS token
    }
    return meanPool(out);
  }
}

/** Joint image-text encoder (CLIP; SigLIP has the same shape with its own model classes): embeds views and names parts. */
export class OnnxClipEncoder implements ShapeEncoder {
  readonly modality = "multiview-image" as const;
  readonly needs = { views: true };
  private vision: Promise<[(images: unknown) => Promise<Record<string, unknown>>, (inputs: Record<string, unknown>) => Promise<{ image_embeds: Tensor }>]> | null = null;
  private text: Promise<[(texts: string[], opts?: Record<string, unknown>) => Record<string, unknown>, (inputs: Record<string, unknown>) => Promise<{ text_embeds: Tensor }>]> | null = null;

  constructor(
    readonly id: string,
    readonly dim: number,
    private readonly hubId: string,
    readonly license: ModelLicense,
    private readonly opts: { size?: number; promptTemplate?: string; logitScale?: number } = {},
  ) {}

  static clipB32() {
    const m = CANDIDATE_MODELS["clip-vit-b32"];
    return new OnnxClipEncoder("clip-vit-b32", 512, m.hubId, m.license, { size: 224 });
  }

  private async imageEmbeds(input: EncoderInput): Promise<Float32Array> {
    const rt = await loadOnnxRuntime();
    this.vision ??= Promise.all([rt.AutoProcessor.from_pretrained(this.hubId), rt.CLIPVisionModelWithProjection.from_pretrained(this.hubId)]);
    const [processor, model] = await this.vision;
    const views = input.views ?? renderViews(input.mesh, { size: this.opts.size ?? 224 });
    const embeds: Float32Array[] = [];
    for (const img of toImages(rt, views)) embeds.push(...rows((await model(await processor(img))).image_embeds));
    return meanPool(embeds);
  }

  embed(input: EncoderInput): Promise<Float32Array> {
    return this.imageEmbeds(input);
  }

  async name(input: EncoderInput, labels: string[]): Promise<NamedGuess[]> {
    const rt = await loadOnnxRuntime();
    this.text ??= Promise.all([rt.AutoTokenizer.from_pretrained(this.hubId), rt.CLIPTextModelWithProjection.from_pretrained(this.hubId)]);
    const [tokenizer, model] = await this.text;
    const template = this.opts.promptTemplate ?? "a grey CAD rendering of a {label}";
    const texts = labels.map((l) => template.replace("{label}", l));
    const textEmb = rows((await model(tokenizer(texts, { padding: true, truncation: true }))).text_embeds).map((r) => meanPool([r]));
    const img = await this.imageEmbeds(input);
    const sims = textEmb.map((t) => t.reduce((s, x, i) => s + x * img[i], 0));
    const p = softmax(sims.map((s) => s * (this.opts.logitScale ?? 100)));
    return labels.map((label, i) => ({ label, score: p[i] })).sort((a, b) => b.score - a.score);
  }
}
