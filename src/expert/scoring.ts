// Agreement between the reviewer and expert judgements, and between experts. Pure: safe in the browser.
//
// Definitions (per expert, over the parts that expert reviewed):
//   a finding matches when part, feature and issue key are equal; severity is compared separately.
//   precision = matched / system findings on those parts
//   recall    = matched / findings the expert raised
//   severityAgreement = matched with equal severity / matched
//   severityMAE = mean |ordinal difference| over matched (info 0, warn 1, error 2)
// Experts are scored separately and compared pairwise. Disagreements between experts are listed item by item;
// they are never averaged into a consensus label, because a split between two good engineers is information.
// An empty set gives NaN for the ratio (not 0 or 1), so "no data" is never reported as perfect or failing.

import type { Severity } from "../plm/types";
import type { ExpertReview, ScoredFinding, SystemReview } from "./types";

export const SEVERITY_RANK: Record<Severity, number> = { info: 0, warn: 1, error: 2 };

export const findingKey = (f: Pick<ScoredFinding, "featureId" | "key">) => `${f.featureId ?? "part"}|${f.key}`;

export interface ExpertScore {
  expert: string;
  parts: number;
  systemFindings: number;
  expertFindings: number;
  matched: number;
  precision: number;
  recall: number;
  f1: number;
  severityAgreement: number;
  severityMAE: number;
  /** confusion[systemSeverity][expertSeverity] over matched findings */
  confusion: Record<Severity, Record<Severity, number>>;
  /** Findings the expert raised that the system missed, and system findings the expert did not raise. */
  missed: { partId: string; key: string; severity: Severity }[];
  extra: { partId: string; key: string; severity: Severity }[];
}

export interface Disagreement {
  partId: string;
  key: string;
  /** null = the expert reviewed the part and did not raise this. */
  positions: { expert: string; severity: Severity | null }[];
  kind: "raised-vs-not" | "severity";
}

export interface PairAgreement {
  a: string;
  b: string;
  sharedParts: number;
  /** |A and B| / |A or B| over finding keys on shared parts */
  jaccard: number;
  /** among keys both raised, share with the same severity */
  severityAgreement: number;
}

export interface AgreementReport {
  perExpert: ExpertScore[];
  pairs: PairAgreement[];
  disagreements: Disagreement[];
}

const ratio = (a: number, b: number) => (b === 0 ? NaN : a / b);
const emptyConfusion = (): ExpertScore["confusion"] => ({
  info: { info: 0, warn: 0, error: 0 },
  warn: { info: 0, warn: 0, error: 0 },
  error: { info: 0, warn: 0, error: 0 },
});

function indexFindings(list: ScoredFinding[]): Map<string, ScoredFinding> {
  const m = new Map<string, ScoredFinding>();
  for (const f of list) {
    const k = findingKey(f);
    const prev = m.get(k);
    // Duplicate keys on one part: keep the most severe, so a finding is counted once.
    if (!prev || SEVERITY_RANK[f.severity] > SEVERITY_RANK[prev.severity]) m.set(k, f);
  }
  return m;
}

export function scoreExpert(expert: string, system: SystemReview[], reviews: ExpertReview[]): ExpertScore {
  const sys = new Map(system.map((s) => [s.partId, indexFindings(s.findings)]));
  const mine = reviews.filter((r) => r.expert === expert);
  const confusion = emptyConfusion();
  let systemFindings = 0;
  let expertFindings = 0;
  let matched = 0;
  let sameSeverity = 0;
  let absErr = 0;
  const missed: ExpertScore["missed"] = [];
  const extra: ExpertScore["extra"] = [];
  for (const r of mine) {
    const s = sys.get(r.partId) ?? new Map<string, ScoredFinding>();
    const e = indexFindings(r.findings);
    systemFindings += s.size;
    expertFindings += e.size;
    for (const [k, ef] of e) {
      const sf = s.get(k);
      if (!sf) {
        missed.push({ partId: r.partId, key: k, severity: ef.severity });
        continue;
      }
      matched++;
      confusion[sf.severity][ef.severity]++;
      if (sf.severity === ef.severity) sameSeverity++;
      absErr += Math.abs(SEVERITY_RANK[sf.severity] - SEVERITY_RANK[ef.severity]);
    }
    for (const [k, sf] of s) if (!e.has(k)) extra.push({ partId: r.partId, key: k, severity: sf.severity });
  }
  const precision = ratio(matched, systemFindings);
  const recall = ratio(matched, expertFindings);
  return {
    expert,
    parts: mine.length,
    systemFindings,
    expertFindings,
    matched,
    precision,
    recall,
    f1: precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : NaN,
    severityAgreement: ratio(sameSeverity, matched),
    severityMAE: ratio(absErr, matched),
    confusion,
    missed,
    extra,
  };
}

export function expertDisagreements(reviews: ExpertReview[]): Disagreement[] {
  const byPart = new Map<string, ExpertReview[]>();
  for (const r of reviews) byPart.set(r.partId, [...(byPart.get(r.partId) ?? []), r]);
  const out: Disagreement[] = [];
  for (const [partId, rs] of [...byPart].sort(([a], [b]) => a.localeCompare(b))) {
    if (new Set(rs.map((r) => r.expert)).size < 2) continue;
    const idx = rs.map((r) => ({ expert: r.expert, f: indexFindings(r.findings) }));
    const keys = [...new Set(idx.flatMap((x) => [...x.f.keys()]))].sort();
    for (const key of keys) {
      const positions = idx.map((x) => ({ expert: x.expert, severity: x.f.get(key)?.severity ?? null })).sort((a, b) => a.expert.localeCompare(b.expert));
      const values = new Set(positions.map((p) => p.severity));
      if (values.size < 2) continue;
      out.push({ partId, key, positions, kind: values.has(null) ? "raised-vs-not" : "severity" });
    }
  }
  return out;
}

export function pairAgreement(reviews: ExpertReview[]): PairAgreement[] {
  const experts = [...new Set(reviews.map((r) => r.expert))].sort();
  const get = (e: string) => new Map(reviews.filter((r) => r.expert === e).map((r) => [r.partId, indexFindings(r.findings)]));
  const out: PairAgreement[] = [];
  for (let i = 0; i < experts.length; i++)
    for (let j = i + 1; j < experts.length; j++) {
      const A = get(experts[i]);
      const B = get(experts[j]);
      let inter = 0;
      let union = 0;
      let both = 0;
      let same = 0;
      let shared = 0;
      for (const [part, fa] of A) {
        const fb = B.get(part);
        if (!fb) continue;
        shared++;
        const keys = new Set([...fa.keys(), ...fb.keys()]);
        union += keys.size;
        for (const k of keys) {
          const a = fa.get(k);
          const b = fb.get(k);
          if (a && b) {
            inter++;
            both++;
            if (a.severity === b.severity) same++;
          }
        }
      }
      out.push({ a: experts[i], b: experts[j], sharedParts: shared, jaccard: shared ? (union ? inter / union : 1) : NaN, severityAgreement: ratio(same, both) });
    }
  return out;
}

export function agreementReport(system: SystemReview[], reviews: ExpertReview[]): AgreementReport {
  const experts = [...new Set(reviews.map((r) => r.expert))].sort();
  return {
    perExpert: experts.map((e) => scoreExpert(e, system, reviews)),
    pairs: pairAgreement(reviews),
    disagreements: expertDisagreements(reviews),
  };
}

/** Deterministic held-out split by part id (FNV-1a hash), so a part's judgements are all train or all test. */
export function isHeldOut(partId: string, fraction = 0.3): boolean {
  let h = 0x811c9dc5;
  for (let i = 0; i < partId.length; i++) {
    h ^= partId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h / 0x100000000 < fraction;
}
