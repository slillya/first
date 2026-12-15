// Perception package entry point. Everything here is browser-safe (no Node imports).
import type { ReviewMesh } from "../review/types";
import { nameByExamples, prepareInput, type EmbeddingIndex } from "./similarity";
import type { NamedGuess, ShapeEncoder } from "./types";

export * from "./types";
export * from "./render";
export * from "./similarity";
export * from "./opinion";
export { StubShapeEncoder, principalExtents } from "./stub";
export { PerceptionStore, PERCEPTION_SCHEMA, type SimilarPart } from "./store";
export { OnnxImageEncoder, OnnxClipEncoder, loadOnnxRuntime, OptionalDependencyMissing, CANDIDATE_MODELS, ONNX_RUNTIME_PACKAGE } from "./onnx";

/** Default part-type labels for zero-shot naming. */
export const PART_LABELS = [
  "enclosure with snap tabs",
  "flat plate",
  "bracket",
  "spur gear",
  "shaft",
  "bushing or tube",
  "housing",
  "knob",
  "clip",
  "hinge",
];

/**
 * Embed a part and name it: zero-shot from text labels when the encoder can read text, else from labelled
 * examples when given. Returns no names rather than guessing when neither is available.
 */
export async function perceive(
  mesh: ReviewMesh,
  encoder: ShapeEncoder,
  opts: { labels?: string[]; examples?: EmbeddingIndex<{ label: string }>; size?: number } = {},
): Promise<{ embedding: Float32Array; names: NamedGuess[] }> {
  const input = prepareInput(mesh, encoder, { size: opts.size });
  const embedding = encoder.dim > 0 ? await encoder.embed(input) : new Float32Array(0);
  let names: NamedGuess[] = [];
  if (encoder.name && opts.labels?.length) names = await encoder.name(input, opts.labels);
  else if (opts.examples?.size && embedding.length) names = nameByExamples(embedding, opts.examples);
  return { embedding, names };
}
