// Shared knowledge-base types. Pure: safe to import from the browser bundle.

export type RuleStatus = "seed" | "candidate" | "verified" | "rejected";
export type Severity = "error" | "warn" | "info";

export interface RuleApplies {
  /** Recognizer feature types, plus "part" for whole-part rules. Empty = any. */
  features: string[];
  /** Material families (materials.json family). Empty = any. */
  families: string[];
  /** Process ids (processes.json). Empty = any. */
  processes: string[];
}

export interface Rule {
  id: string;
  title: string;
  statement: string;
  applies: RuleApplies;
  check?: string | null;
  severity: Severity;
  source: string | null;
  confidence: string | null;
  status?: RuleStatus;
  quote?: string | null;
  locator?: string | null;
  documentId?: string | null;
  reviewNote?: string | null;
}

export interface Source {
  id: string;
  title: string;
  publisher?: string | null;
  year?: number | null;
  url?: string | null;
  license: string;
}

export interface RuleFilter {
  feature?: string | string[];
  family?: string;
  process?: string;
  /** Statuses to include. Default: seed and verified (candidates and rejected are excluded). */
  statuses?: RuleStatus[];
  /** Shorthand: also include candidates. */
  includeCandidates?: boolean;
}

export const TRUSTED: RuleStatus[] = ["seed", "verified"];

export function statusesOf(f: RuleFilter): RuleStatus[] {
  if (f.statuses) return f.statuses;
  return f.includeCandidates ? [...TRUSTED, "candidate"] : TRUSTED;
}

/** Whether a rule applies to the given feature / material family / process. */
export function ruleApplies(r: Rule, f: RuleFilter): boolean {
  const feats = f.feature == null ? [] : Array.isArray(f.feature) ? f.feature : [f.feature];
  if (feats.length && r.applies.features.length && !feats.some((x) => r.applies.features.includes(x))) return false;
  if (f.family && r.applies.families.length && !r.applies.families.includes(f.family)) return false;
  if (f.process && r.applies.processes.length && !r.applies.processes.includes(f.process)) return false;
  return statusesOf(f).includes(r.status ?? "seed");
}

export interface SearchHit {
  kind: "rule" | "chunk";
  id: string;
  title: string;
  text: string;
  score: number;
  source: string | null;
  status?: RuleStatus;
  locator?: string | null;
  /** Document the passage (or the rule's extracted quote) belongs to. */
  documentId?: string | null;
  /** Address of the document, when it has one. */
  url?: string | null;
  /** License of the document, or of the rule's source. */
  license?: string | null;
}

/** Text embedding model. Optional: with none configured, search is full-text only. */
export interface Embedder {
  readonly dim: number;
  embed(texts: string[]): Promise<Float32Array[]>;
}
