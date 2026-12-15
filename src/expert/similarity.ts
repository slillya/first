// Feature metrics and nearest-neighbour retrieval for the case base. Pure: safe in the browser.
//
// Metrics are dimensionless or logarithmic so that cases of different absolute size compare by shape:
// a 20 mm tab 2 mm thick behaves like a 10 mm tab 1 mm thick for strain. Each metric has a scale: the difference
// that counts as "one unit" of dissimilarity. Scales are judgement, chosen so that a change an engineer would call
// significant (about 35% in L/t, a doubling in b/t) is about one unit.

import type { Feature } from "../review/types";
import type { ExpertCase } from "./types";

export const METRIC_SCALES: Record<string, number> = {
  // cantilever
  lnLengthToThickness: 0.3,
  lnStrainIndex: 0.3, // ln(1.5 t y / L^2): proportional to root strain of a constant-section beam (Bayer, C = 2/3)
  lnWidthToThickness: 0.7,
  taper: 0.2, // thicknessTip / thicknessRoot
  rootRadiusToThickness: 0.25,
  inWall: 1,
  hasHook: 1,
  // hole
  lnDiameter: 0.3,
  lnDepthToDiameter: 0.5,
  through: 1,
  // shaft
  lnLengthToDiameter: 0.5,
  // thin wall
  lnThickness: 0.2,
  lnArea: 1.0,
  // context metrics that callers may add (0/1 or ratios)
  assembledOnce: 1,
  strainRatio: 0.2,
};

const ln = (x: number) => Math.log(Math.max(x, 1e-9));

/** Normalised metrics of a recognised feature. */
export function featureMetrics(f: Feature): Record<string, number> {
  switch (f.type) {
    case "cantilever": {
      const t = f.thicknessRoot;
      const y = f.hook?.height ?? 0;
      const m: Record<string, number> = {
        lnLengthToThickness: ln(f.length / t),
        lnWidthToThickness: ln(f.width / t),
        taper: f.thicknessTip / t,
        rootRadiusToThickness: Math.min(1, (f.rootRadius ?? 0) / t),
        inWall: f.inWall ? 1 : 0,
        hasHook: f.hook ? 1 : 0,
      };
      if (y > 0) m.lnStrainIndex = ln((1.5 * t * y) / (f.length * f.length));
      return m;
    }
    case "hole":
      return { lnDiameter: ln(f.diameter), lnDepthToDiameter: ln(f.depth / f.diameter), through: f.through ? 1 : 0 };
    case "shaft":
      return { lnDiameter: ln(f.diameter), lnLengthToDiameter: ln(f.length / f.diameter) };
    case "thin-wall":
      return { lnThickness: ln(f.thickness), lnArea: ln(f.area) };
    default:
      return {};
  }
}

export interface CaseQuery {
  featureType: string;
  metrics: Record<string, number>;
  material?: string | null;
  process?: string | null;
  ruleId?: string | null;
}

export interface DistanceOptions {
  scales?: Record<string, number>;
  /** Added (in units) when materials differ / processes differ / rules differ. */
  materialPenalty?: number;
  processPenalty?: number;
  rulePenalty?: number;
  /** Added per metric present in one side only. */
  missingPenalty?: number;
}

/** Weighted Euclidean distance in scaled metric units, plus categorical penalties. Infinity across feature types. */
export function caseDistance(q: CaseQuery, c: Pick<ExpertCase, "featureType" | "metrics" | "material" | "process" | "ruleId">, o: DistanceOptions = {}): number {
  if (q.featureType !== c.featureType) return Infinity;
  const scales = { ...METRIC_SCALES, ...o.scales };
  const keys = new Set([...Object.keys(q.metrics), ...Object.keys(c.metrics)]);
  let sum = 0;
  for (const k of keys) {
    const a = q.metrics[k];
    const b = c.metrics[k];
    if (a === undefined || b === undefined) {
      sum += (o.missingPenalty ?? 1) ** 2;
      continue;
    }
    const s = scales[k] ?? 1;
    sum += ((a - b) / s) ** 2;
  }
  if (q.material && c.material && q.material !== c.material) sum += (o.materialPenalty ?? 1) ** 2;
  if (q.process && c.process && q.process !== c.process) sum += (o.processPenalty ?? 1) ** 2;
  if (q.ruleId && c.ruleId && q.ruleId !== c.ruleId) sum += (o.rulePenalty ?? 2) ** 2;
  return Math.sqrt(sum);
}

/** The k nearest cases, closest first; ties broken by newer case first, then id. */
export function nearestCases<C extends Pick<ExpertCase, "id" | "featureType" | "metrics" | "material" | "process" | "ruleId" | "createdAt">>(
  q: CaseQuery,
  cases: C[],
  k = 5,
  o: DistanceOptions & { maxDistance?: number } = {},
): { case: C; distance: number }[] {
  return cases
    .map((c) => ({ case: c, distance: caseDistance(q, c, o) }))
    .filter((x) => Number.isFinite(x.distance) && x.distance <= (o.maxDistance ?? Infinity))
    .sort((a, b) => a.distance - b.distance || b.case.createdAt.localeCompare(a.case.createdAt) || a.case.id.localeCompare(b.case.id))
    .slice(0, k);
}
