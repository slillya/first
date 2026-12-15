// Held-out evaluation of reviewer-versus-expert agreement, with and without case-base precedent. Pure.
//
// Judgements are split by part (isHeldOut): training parts become cases, held-out parts are scored. Cases are
// built per expert judgement: for every issue the system or that expert raised on a feature, one case with the
// expert's verdict ("ok" when the expert did not raise it).

import { applyPrecedent, type PartFeatureContext, type PrecedentOptions } from "./precedent";
import { agreementReport, isHeldOut, type AgreementReport } from "./scoring";
import type { ExpertCase, ExpertReview, SystemReview } from "./types";

export interface EvalInput {
  system: SystemReview[];
  reviews: ExpertReview[];
  /** Feature metrics per part, needed for precedent. Without them only the baseline is scored. */
  features?: { partId: string; features: PartFeatureContext[] }[];
}

export interface EvalReport {
  trainParts: number;
  heldOutParts: number;
  cases: number;
  baseline: AgreementReport;
  /** System findings adjusted by precedent from every expert's training cases. */
  withCases: AgreementReport | null;
  /** Per expert, adjusted by that expert's own training cases only (personalised). Keyed by expert. */
  withOwnCases: Record<string, AgreementReport["perExpert"][number]> | null;
  precedentChanges: number;
}

export function buildCases(input: EvalInput, partIds: Set<string>): ExpertCase[] {
  const sys = new Map(input.system.map((s) => [s.partId, s.findings]));
  const feats = new Map((input.features ?? []).map((f) => [f.partId, f.features]));
  // Every issue key seen on a feature type, so an expert who did not raise an issue leaves an "ok" case for it.
  const keysByType = new Map<string, Set<string>>();
  for (const [partId, fs] of feats)
    for (const f of fs) {
      const set = keysByType.get(f.featureType) ?? new Set<string>();
      for (const x of [...(sys.get(partId) ?? []), ...input.reviews.filter((r) => r.partId === partId).flatMap((r) => r.findings)])
        if (x.featureId === f.featureId) set.add(x.key);
      keysByType.set(f.featureType, set);
    }
  const out: ExpertCase[] = [];
  let n = 0;
  for (const r of input.reviews) {
    if (!partIds.has(r.partId)) continue;
    for (const f of feats.get(r.partId) ?? []) {
      for (const key of [...(keysByType.get(f.featureType) ?? [])].sort()) {
        const mine = r.findings.find((x) => x.featureId === f.featureId && x.key === key);
        out.push({
          id: `case-${n++}`,
          revisionId: null,
          dispositionId: null,
          featureId: f.featureId,
          featureType: f.featureType,
          metrics: f.metrics,
          material: f.material ?? null,
          process: f.process ?? null,
          ruleId: key,
          verdict: mine?.severity ?? "ok",
          title: null,
          reason: "synthetic or imported judgement",
          fix: null,
          expert: r.expert,
          createdAt: "1970-01-01T00:00:00.000Z",
        });
      }
    }
  }
  return out;
}

export function evaluate(input: EvalInput, o: { heldOutFraction?: number; precedent?: PrecedentOptions } = {}): EvalReport {
  const frac = o.heldOutFraction ?? 0.3;
  const allParts = [...new Set(input.reviews.map((r) => r.partId))];
  const test = new Set(allParts.filter((p) => isHeldOut(p, frac)));
  const train = new Set(allParts.filter((p) => !test.has(p)));
  const testReviews = input.reviews.filter((r) => test.has(r.partId));
  const testSystem = input.system.filter((s) => test.has(s.partId));
  const baseline = agreementReport(testSystem, testReviews);
  if (!input.features?.length) {
    return { trainParts: train.size, heldOutParts: test.size, cases: 0, baseline, withCases: null, withOwnCases: null, precedentChanges: 0 };
  }
  const feats = new Map(input.features.map((f) => [f.partId, f.features]));
  const cases = buildCases(input, train);
  let changes = 0;
  const adjust = (pool: ExpertCase[]) =>
    testSystem.map((s) => {
      const r = applyPrecedent(feats.get(s.partId) ?? [], s.findings, pool, o.precedent);
      changes += r.changes.length;
      return { partId: s.partId, findings: r.findings };
    });
  const withCases = agreementReport(adjust(cases), testReviews);
  const allChanges = changes;
  const withOwnCases: Record<string, AgreementReport["perExpert"][number]> = {};
  for (const e of [...new Set(testReviews.map((r) => r.expert))].sort()) {
    const own = cases.filter((c) => c.expert === e);
    withOwnCases[e] = agreementReport(adjust(own), testReviews.filter((r) => r.expert === e)).perExpert[0];
  }
  return { trainParts: train.size, heldOutParts: test.size, cases: cases.length, baseline, withCases, withOwnCases, precedentChanges: allChanges };
}

const pct = (x: number) => (Number.isNaN(x) ? "  n/a" : `${(100 * x).toFixed(1).padStart(5)}%`);

/** Plain-text report for the CLI. */
export function formatReport(r: EvalReport): string {
  const lines: string[] = [];
  lines.push(`Parts: ${r.trainParts} train, ${r.heldOutParts} held out. Cases from training judgements: ${r.cases}.`);
  lines.push("");
  lines.push("Per expert, held-out parts           precision  recall  severity-agree  findings sys/expert");
  const row = (label: string, s: AgreementReport["perExpert"][number]) =>
    `  ${label.padEnd(34)} ${pct(s.precision)}   ${pct(s.recall)}   ${pct(s.severityAgreement)}        ${s.systemFindings}/${s.expertFindings}`;
  for (const s of r.baseline.perExpert) {
    lines.push(row(`${s.expert}: rules only`, s));
    const w = r.withCases?.perExpert.find((x) => x.expert === s.expert);
    if (w) lines.push(row(`${s.expert}: rules + all experts' cases`, w));
    const own = r.withOwnCases?.[s.expert];
    if (own) lines.push(row(`${s.expert}: rules + own cases`, own));
  }
  lines.push("");
  lines.push("Expert pairs (held-out parts both reviewed)   jaccard  severity-agree");
  for (const p of r.baseline.pairs) lines.push(`  ${`${p.a} / ${p.b} (${p.sharedParts} parts)`.padEnd(44)} ${pct(p.jaccard)}  ${pct(p.severityAgreement)}`);
  lines.push("");
  const ds = r.baseline.disagreements;
  lines.push(`Disagreements between experts (not averaged away): ${ds.length}`);
  for (const d of ds.slice(0, 15)) lines.push(`  ${d.partId} ${d.key}: ${d.positions.map((p) => `${p.expert}=${p.severity ?? "none"}`).join(" ")} (${d.kind})`);
  if (ds.length > 15) lines.push(`  ... ${ds.length - 15} more (use --json for all)`);
  return lines.join("\n");
}
