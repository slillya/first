// Synthetic expert judgements for exercising the scoring and the case base. Pure and deterministic (seeded).
//
// NOT engineering data. Parts are random cantilever snap tabs; the "system" applies a strain threshold and a
// root-radius check; three invented experts judge them with different, stated habits and a little noise:
//   ana   - strict: flags strain from 0.7 of the limit, error above 0.9;
//   ben   - pragmatic: a tab assembled once in the factory may run to 1.6x the repeated-use limit before it is an
//           error; mentions root radius only on tabs above 0.8 of the limit;
//   carol - follows the strain rule and also raises short beams (L/t < 5) as info, which the system misses.
// Case metrics include the computed strainRatio, as real findings carry it in Finding.values.
// The strain model is Bayer's constant-section formula eps = 1.5 t y / L^2 against an invented 2% limit.

import type { Severity } from "../plm/types";
import type { CantileverFeature } from "../review/types";
import type { PartFeatureContext } from "./precedent";
import { featureMetrics } from "./similarity";
import type { ExpertReview, ScoredFinding, SystemReview } from "./types";

export const SYNTHETIC_PERMISSIBLE_STRAIN = 0.02;

export interface SyntheticPart {
  partId: string;
  feature: CantileverFeature;
  assembledOnce: boolean;
  strainRatio: number;
}

export interface SyntheticDataset {
  parts: SyntheticPart[];
  system: SystemReview[];
  reviews: ExpertReview[];
  features: { partId: string; features: PartFeatureContext[] }[];
}

/** mulberry32 */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EXPERTS = ["ana", "ben", "carol"] as const;

function systemFindings(p: SyntheticPart): ScoredFinding[] {
  const out: ScoredFinding[] = [];
  if (p.strainRatio > 1) out.push({ featureId: "c1", key: "snap.strain", severity: "error" });
  else if (p.strainRatio > 0.8) out.push({ featureId: "c1", key: "snap.strain", severity: "warn" });
  if ((p.feature.rootRadius ?? 0) / p.feature.thicknessRoot < 0.25) out.push({ featureId: "c1", key: "snap.root-radius", severity: "warn" });
  return out;
}

function expertFindings(expert: (typeof EXPERTS)[number], p: SyntheticPart): ScoredFinding[] {
  const out: ScoredFinding[] = [];
  const r = p.strainRatio;
  const f = p.feature;
  const sharpRoot = (f.rootRadius ?? 0) / f.thicknessRoot < 0.25;
  const strain = (sev: Severity | null) => sev && out.push({ featureId: "c1", key: "snap.strain", severity: sev });
  if (expert === "ana") {
    strain(r > 0.9 ? "error" : r > 0.7 ? "warn" : null);
    if (sharpRoot) out.push({ featureId: "c1", key: "snap.root-radius", severity: "warn" });
  } else if (expert === "ben") {
    const limit = p.assembledOnce ? 1.6 : 1;
    strain(r > limit ? "error" : r > 0.8 * limit ? "warn" : null);
    if (sharpRoot && r > 0.8) out.push({ featureId: "c1", key: "snap.root-radius", severity: "warn" });
  } else {
    strain(r > 1 ? "error" : r > 0.8 ? "warn" : null);
    if (sharpRoot) out.push({ featureId: "c1", key: "snap.root-radius", severity: "warn" });
    if (f.length / f.thicknessRoot < 5) out.push({ featureId: "c1", key: "snap.short-beam", severity: "info" });
  }
  return out;
}

/** Perturb a judgement: with probability `noise`, drop a finding or shift its severity one step. */
function jitter(list: ScoredFinding[], noise: number, rand: () => number): ScoredFinding[] {
  const order: Severity[] = ["info", "warn", "error"];
  const out: ScoredFinding[] = [];
  for (const f of list) {
    if (rand() >= noise) {
      out.push(f);
      continue;
    }
    if (rand() < 0.5) continue; // dropped
    const i = order.indexOf(f.severity) + (rand() < 0.5 ? -1 : 1);
    out.push({ ...f, severity: order[Math.min(2, Math.max(0, i))] });
  }
  return out;
}

export function syntheticDataset(o: { seed?: number; parts?: number; noise?: number } = {}): SyntheticDataset {
  const rand = rng(o.seed ?? 42);
  const n = o.parts ?? 150;
  const noise = o.noise ?? 0.05;
  const u = (a: number, b: number) => a + (b - a) * rand();
  const parts: SyntheticPart[] = [];
  for (let i = 0; i < n; i++) {
    const t = u(0.8, 2.5);
    const L = u(3.5, 9) * t;
    const y = u(0.4, 2.0);
    const rootR = rand() < 0.4 ? null : u(0.05, 0.7) * t;
    const feature: CantileverFeature = {
      type: "cantilever",
      id: "c1",
      length: L,
      width: u(3, 8) * t,
      thicknessRoot: t,
      thicknessTip: t,
      rootCenter: [0, 0, 0],
      tipCenter: [L, 0, 0],
      axis: [1, 0, 0],
      bendNormal: [0, 0, 1],
      inWall: rand() < 0.3,
      rootRadius: rootR,
      hook: { height: y, leadAngleDeg: 30, returnAngleDeg: 45 },
      faceIds: [],
    };
    const eps = (1.5 * t * y) / (L * L);
    parts.push({ partId: `syn-${String(i).padStart(4, "0")}`, feature, assembledOnce: rand() < 0.35, strainRatio: eps / SYNTHETIC_PERMISSIBLE_STRAIN });
  }
  const system = parts.map((p) => ({ partId: p.partId, findings: systemFindings(p) }));
  const reviews: ExpertReview[] = [];
  parts.forEach((p, i) => {
    // Each part is reviewed by two of the three experts, rotating, so every pair overlaps.
    const pair = [EXPERTS[i % 3], EXPERTS[(i + 1) % 3]];
    for (const e of pair) reviews.push({ expert: e, partId: p.partId, findings: jitter(expertFindings(e, p), noise, rand) });
  });
  const features = parts.map((p) => ({
    partId: p.partId,
    features: [{ featureId: "c1", featureType: "cantilever", metrics: { ...featureMetrics(p.feature), strainRatio: p.strainRatio, assembledOnce: p.assembledOnce ? 1 : 0 }, material: "abs", process: "injection-moulding" }],
  }));
  return { parts, system, reviews, features };
}
