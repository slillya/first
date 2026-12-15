// Try the real encoders on the owner's machine (Node). Not run in CI.
//   npm install @huggingface/transformers        (the optional runtime; weights download on first use)
//   npx tsx src/perception/try-real-encoder.ts   [clip|dinov2]
// Prints zero-shot names (CLIP) and nearest-neighbour retrieval on procedural parts. Before relying on a model,
// read its license on the model card and upstream repository and record it in CANDIDATE_MODELS in onnx.ts.
import { EmbeddingIndex, OnnxClipEncoder, OnnxImageEncoder, PART_LABELS, perceive, type ShapeEncoder } from "./index";
import { boxMesh, cylinderMesh, lBracketMesh, transformMesh, tubeMesh } from "./shapes";

const which = process.argv[2] ?? "clip";
const enc: ShapeEncoder = which === "dinov2" ? OnnxImageEncoder.dinov2Small() : OnnxClipEncoder.clipB32();
const parts = {
  "flat plate": boxMesh(50, 40, 2),
  shaft: cylinderMesh(4, 80),
  "bushing or tube": tubeMesh(20, 17, 12),
  bracket: lBracketMesh(40, 20, 30, 3),
  block: boxMesh(20, 22, 25),
};
const index = new EmbeddingIndex<{ label: string }>(enc.dim);
for (const [label, mesh] of Object.entries(parts)) {
  const r = await perceive(mesh, enc, { labels: enc.name ? PART_LABELS : undefined });
  index.add(label, r.embedding, { label });
  console.log(label.padEnd(18), r.names.slice(0, 3).map((n) => `${n.label} ${n.score.toFixed(2)}`).join(" | "));
}
for (const [label, mesh] of Object.entries(parts)) {
  const q = await perceive(transformMesh(mesh, 0.6, 0.3, 0.9), enc);
  const hit = index.search(q.embedding, 2);
  console.log(`rotated ${label}`.padEnd(26), "->", hit.map((h) => `${h.id} ${h.score.toFixed(3)}`).join(", "));
}
