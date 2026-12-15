// Vector similarity, an in-memory index and few-shot naming by labelled examples. Pure: browser-safe.
import { renderViews, samplePoints } from "./render";
import type { EncoderInput, NamedGuess, ShapeEncoder } from "./types";
import type { ReviewMesh } from "../review/types";

export function l2normalise(v: Float32Array): Float32Array {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  const n = Math.sqrt(s) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) throw new Error(`embedding length mismatch ${a.length} vs ${b.length}`);
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}

/** Mean of unit vectors, renormalised (multi-view pooling). */
export function meanPool(vs: Float32Array[]): Float32Array {
  const out = new Float32Array(vs[0].length);
  for (const v of vs) {
    const u = l2normalise(v);
    for (let i = 0; i < u.length; i++) out[i] += u[i];
  }
  return l2normalise(out);
}

export function softmax(xs: number[], temperature = 1): number[] {
  const m = Math.max(...xs);
  const e = xs.map((x) => Math.exp((x - m) / temperature));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
}

export interface IndexEntry<M> {
  id: string;
  vector: Float32Array;
  meta: M;
}

/** Brute-force cosine index; fine to tens of thousands of parts. */
export class EmbeddingIndex<M = unknown> {
  private entries: IndexEntry<M>[] = [];
  constructor(readonly dim: number) {}
  add(id: string, vector: Float32Array, meta: M): void {
    if (vector.length !== this.dim) throw new Error(`expected dim ${this.dim}, got ${vector.length}`);
    this.entries = this.entries.filter((e) => e.id !== id);
    this.entries.push({ id, vector: l2normalise(vector), meta });
  }
  get size() {
    return this.entries.length;
  }
  search(q: Float32Array, k = 5, filter?: (e: IndexEntry<M>) => boolean): { id: string; score: number; meta: M }[] {
    const qq = l2normalise(q);
    return this.entries
      .filter((e) => !filter || filter(e))
      .map((e) => ({ id: e.id, score: cosine(qq, e.vector), meta: e.meta }))
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, k);
  }
}

/** Render views and sample points if the encoder needs them. */
export function prepareInput(mesh: ReviewMesh, encoder: Pick<ShapeEncoder, "needs">, opts: { size?: number; points?: number } = {}): EncoderInput {
  return {
    mesh,
    views: encoder.needs.views ? renderViews(mesh, { size: opts.size }) : undefined,
    points: encoder.needs.points ? samplePoints(mesh, opts.points ?? 2048) : undefined,
  };
}

/**
 * Few-shot naming: label a part by its nearest labelled examples (weighted kNN over cosine similarity).
 * Works with any encoder, including ones that cannot read text. Scores sum to 1 over the labels returned.
 */
export function nameByExamples(q: Float32Array, examples: EmbeddingIndex<{ label: string }>, k = 5, temperature = 0.05): NamedGuess[] {
  const hits = examples.search(q, k);
  if (!hits.length) return [];
  const byLabel = new Map<string, number>();
  const w = softmax(hits.map((h) => h.score), temperature);
  hits.forEach((h, i) => byLabel.set(h.meta.label, (byLabel.get(h.meta.label) ?? 0) + w[i]));
  return [...byLabel].map(([label, score]) => ({ label, score })).sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
}
