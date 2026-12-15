// Second opinion on feature labels: compare a model's per-face labels with the rule-based recognizer and report
// disagreement as uncertainty. The recognizer stays the source of every dimension; this only flags where to look.
// Pure: browser-safe.

import type { PartFeatures } from "../review/types";
import type { FaceLabelGuess } from "./types";

export interface LabelUncertainty {
  kind: "label-mismatch" | "possible-missed-feature" | "low-model-support";
  featureId: string | null;
  faceIds: number[];
  recognizer: string | null;
  model: string | null;
  /** Mean model confidence over the faces concerned. */
  confidence: number;
  message: string;
}

/** Labels the model may use that correspond to recognizer feature types. Others ("plane", "fillet") are ignored. */
export const FEATURE_LABELS = new Set(["hole", "shaft", "cantilever", "thin-wall"]);

export function compareLabels(features: PartFeatures, guesses: FaceLabelGuess[], o: { minConfidence?: number } = {}): LabelUncertainty[] {
  const minC = o.minConfidence ?? 0.6;
  const byFace = new Map(guesses.map((g) => [g.faceId, g]));
  const claimed = new Set<number>();
  const out: LabelUncertainty[] = [];
  for (const f of features.features) {
    for (const id of f.faceIds) claimed.add(id);
    const gs = f.faceIds.map((id) => byFace.get(id)).filter((g): g is FaceLabelGuess => !!g);
    if (!gs.length) continue;
    const votes = new Map<string, number>();
    for (const g of gs) votes.set(g.label, (votes.get(g.label) ?? 0) + g.confidence);
    const [top, w] = [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const conf = w / gs.length;
    if (top !== f.type && FEATURE_LABELS.has(top) && conf >= minC)
      out.push({ kind: "label-mismatch", featureId: f.id, faceIds: f.faceIds, recognizer: f.type, model: top, confidence: conf, message: `Recognizer says ${f.type}; the model reads these faces as ${top}. Check before trusting this feature's checks.` });
    else if (top !== f.type && conf < minC)
      out.push({ kind: "low-model-support", featureId: f.id, faceIds: f.faceIds, recognizer: f.type, model: null, confidence: (votes.get(f.type) ?? 0) / gs.length, message: `The model does not confirm this ${f.type}.` });
  }
  // Faces the model calls a feature that the recognizer did not assign to any feature, grouped by label.
  const loose = new Map<string, FaceLabelGuess[]>();
  for (const g of guesses) if (!claimed.has(g.faceId) && FEATURE_LABELS.has(g.label) && g.confidence >= minC) loose.set(g.label, [...(loose.get(g.label) ?? []), g]);
  for (const [label, gs] of [...loose].sort(([a], [b]) => a.localeCompare(b)))
    out.push({
      kind: "possible-missed-feature",
      featureId: null,
      faceIds: gs.map((g) => g.faceId).sort((a, b) => a - b),
      recognizer: null,
      model: label,
      confidence: gs.reduce((s, g) => s + g.confidence, 0) / gs.length,
      message: `The model sees a ${label} the recognizer did not report; it is not checked.`,
    });
  return out;
}
