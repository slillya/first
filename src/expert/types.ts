// Expert-capture types. Pure: safe to import from the browser bundle.
import type { Severity } from "../plm/types";

export type Verdict = Severity | "ok";

/** One expert judgement on one feature, kept as precedent and retrieved by similarity. */
export interface ExpertCase {
  id: string;
  revisionId: string | null;
  dispositionId: string | null;
  featureId: string | null;
  featureType: string;
  /** Normalised metrics from featureMetrics(), plus any context metrics (see similarity.ts). */
  metrics: Record<string, number>;
  material: string | null;
  process: string | null;
  ruleId: string | null;
  verdict: Verdict;
  title: string | null;
  reason: string;
  fix: string | null;
  expert: string;
  createdAt: string;
}

export type CaseInput = Omit<ExpertCase, "id" | "createdAt" | "revisionId" | "dispositionId" | "featureId" | "material" | "process" | "ruleId" | "title" | "fix"> &
  Partial<Pick<ExpertCase, "revisionId" | "dispositionId" | "featureId" | "material" | "process" | "ruleId" | "title" | "fix">>;

export interface RuleApplies {
  features: string[];
  families: string[];
  processes: string[];
}

export interface ExpertRule {
  id: string;
  title: string;
  statement: string;
  applies: RuleApplies;
  severity: Severity;
  status: "candidate" | "verified" | "rejected";
  proposedBy: string;
  evidence: string[];
  signedBy: string | null;
  signedRole: string | null;
  signedAt: string | null;
  signoffNote: string | null;
  createdAt: string;
}

// ---- scoring ----------------------------------------------------------------

/** A finding reduced to what scoring compares. key identifies the issue: usually the rule id, else a short slug. */
export interface ScoredFinding {
  featureId: string | null;
  key: string;
  severity: Severity;
}

/** What one expert raised on one part (an empty list means "reviewed, no issues"). */
export interface ExpertReview {
  expert: string;
  partId: string;
  findings: ScoredFinding[];
}

export interface SystemReview {
  partId: string;
  findings: ScoredFinding[];
}

// ---- interviews -------------------------------------------------------------

/** A pluggable text model. The production client wraps the Messages API; tests pass a stub. */
export interface InterviewModel {
  complete(req: { system: string; prompt: string; maxTokens: number }): Promise<string>;
}

export interface InterviewTopic {
  /** "rule:<id>", "disagreement:<part>|<key>" or "conflict:<caseA>|<caseB>" */
  id: string;
  kind: "rule-override" | "expert-disagreement" | "case-conflict";
  /** Why the system is unsure, in one sentence with the numbers. */
  summary: string;
  /** Higher first. */
  priority: number;
  context: Record<string, unknown>;
}

export interface InterviewQuestion {
  topicId: string;
  question: string;
  why: string;
  generatedBy: "model" | "template";
}
