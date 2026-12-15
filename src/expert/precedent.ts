// Precedent: adjust the reviewer's findings by the verdicts of the most similar past expert cases.
// Pure: safe in the browser. It changes a finding only when enough close cases agree, so a sparse case base
// leaves the rule-based result alone. Every change carries the case ids it rests on.

import type { Severity } from "../plm/types";
import { nearestCases, type DistanceOptions } from "./similarity";
import type { ExpertCase, ScoredFinding, Verdict } from "./types";

export interface PartFeatureContext {
  featureId: string;
  featureType: string;
  metrics: Record<string, number>;
  material?: string | null;
  process?: string | null;
}

export interface PrecedentOptions extends DistanceOptions {
  k?: number;
  /** Cases farther than this (scaled units) are ignored. */
  maxDistance?: number;
  /** Minimum number of close cases before precedent may change a finding. */
  minSupport?: number;
  /** Winning verdict's share of the inverse-distance-weighted vote needed to act. */
  minShare?: number;
}

export interface PrecedentChange {
  featureId: string;
  key: string;
  from: Severity | null;
  to: Severity | null;
  caseIds: string[];
  share: number;
}

export function vote(neighbours: { case: Pick<ExpertCase, "verdict">; distance: number }[]): { verdict: Verdict; share: number } | null {
  if (!neighbours.length) return null;
  const w = new Map<Verdict, number>();
  let total = 0;
  for (const n of neighbours) {
    const x = 1 / (n.distance + 0.5);
    w.set(n.case.verdict, (w.get(n.case.verdict) ?? 0) + x);
    total += x;
  }
  const [verdict, weight] = [...w].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0];
  return { verdict, share: weight / total };
}

export function applyPrecedent(
  features: PartFeatureContext[],
  findings: ScoredFinding[],
  cases: ExpertCase[],
  o: PrecedentOptions = {},
): { findings: ScoredFinding[]; changes: PrecedentChange[] } {
  const k = o.k ?? 5;
  const minSupport = o.minSupport ?? 3;
  const minShare = o.minShare ?? 0.6;
  const maxDistance = o.maxDistance ?? 2;
  const out = new Map(findings.map((f) => [`${f.featureId ?? "part"}|${f.key}`, { ...f }]));
  const changes: PrecedentChange[] = [];

  for (const feat of features) {
    const sameType = cases.filter((c) => c.featureType === feat.featureType);
    const keys = new Set<string>([
      ...findings.filter((f) => f.featureId === feat.featureId).map((f) => f.key),
      ...sameType.map((c) => c.ruleId).filter((x): x is string => !!x),
    ]);
    for (const key of keys) {
      const pool = sameType.filter((c) => c.ruleId === key);
      const near = nearestCases({ ...feat, ruleId: key }, pool, k, { ...o, maxDistance });
      if (near.length < minSupport) continue;
      const v = vote(near);
      if (!v || v.share < minShare) continue;
      const id = `${feat.featureId}|${key}`;
      const current = out.get(id) ?? null;
      const to: Severity | null = v.verdict === "ok" ? null : v.verdict;
      const from = current?.severity ?? null;
      if (from === to) continue;
      if (to === null) out.delete(id);
      else out.set(id, { featureId: feat.featureId, key, severity: to });
      changes.push({ featureId: feat.featureId, key, from, to, caseIds: near.map((n) => n.case.id), share: v.share });
    }
  }
  return { findings: [...out.values()], changes };
}
