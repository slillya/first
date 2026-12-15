// Expert capture store: dispositions with measured values, the case base, candidate rules with named sign-off,
// and interviews. Built on the knowledge-base SQL driver and the PLM store (same database, tables in knowledge/plm.sql).
// No Node imports.

import type { SqlDriver, SqlValue } from "../../knowledge/driver";
import type { KnowledgeStore } from "../../knowledge/store";
import type { PlmStore } from "../plm/store";
import type { Disposition, DispositionInput, Severity } from "../plm/types";
import type { Feature } from "../review/types";
import type { RuleOverrideStat } from "./interview";
import { featureMetrics, nearestCases, type CaseQuery, type DistanceOptions } from "./similarity";
import type { CaseInput, ExpertCase, ExpertRule, InterviewQuestion, RuleApplies } from "./types";

export class ExpertError extends Error {
  constructor(
    readonly code: "not-found" | "invalid" | "signoff",
    message: string,
  ) {
    super(message);
    this.name = "ExpertError";
  }
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? null : String(v));
const parse = <T>(v: unknown, fallback: T): T => (typeof v === "string" && v.length ? (JSON.parse(v) as T) : fallback);

export interface JudgementInput extends Omit<DispositionInput, "featureType"> {
  /** The recognised feature the judgement is about; its metrics go into the case. */
  feature?: Feature;
  featureType?: string | null;
  /** Context metrics that are not geometry (e.g. assembledOnce: 1, strainRatio: 1.3). Merged into case metrics. */
  context?: Record<string, number>;
  material?: string | null;
  process?: string | null;
}

export interface ExpertStoreOptions {
  now?: () => string;
  newId?: () => string;
  /** Allow the proposer to sign off their own rule. Default false (a second, named person signs). */
  allowSelfSignoff?: boolean;
}

export class ExpertStore {
  private readonly now: () => string;
  private readonly newId: () => string;

  constructor(
    readonly db: SqlDriver,
    readonly plm: PlmStore,
    private readonly opts: ExpertStoreOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date().toISOString());
    this.newId = opts.newId ?? (() => crypto.randomUUID());
  }

  // ---- judgements and cases -------------------------------------------------

  /**
   * Record an expert's judgement on a finding (or a finding they added) with the measured values, and file it
   * as a case. Verdict "ok" means the expert sees no issue.
   */
  async recordJudgement(input: JudgementInput): Promise<{ disposition: Disposition; case: ExpertCase }> {
    const featureType = input.feature?.type ?? input.featureType ?? null;
    if (!featureType) throw new ExpertError("invalid", "a judgement needs the feature or its type");
    const featureId = input.feature?.id ?? input.featureId ?? null;
    const disposition = await this.plm.addDisposition({ ...input, featureId, featureType });
    const rev = await this.plm.getRevision(disposition.revisionId);
    const metrics = { ...(input.feature ? featureMetrics(input.feature) : {}), ...(input.context ?? {}) };
    const c = await this.addCase({
      revisionId: disposition.revisionId,
      dispositionId: disposition.id,
      featureId,
      featureType,
      metrics,
      material: input.material ?? rev?.material ?? null,
      process: input.process ?? rev?.process ?? null,
      ruleId: input.ruleId ?? null,
      verdict: disposition.severity ?? "ok",
      title: input.title ?? null,
      reason: input.reason,
      fix: input.fix ?? null,
      expert: input.expert,
    });
    return { disposition, case: c };
  }

  /** Add a case directly (imports, synthetic data). */
  async addCase(c: CaseInput): Promise<ExpertCase> {
    if (!c.expert?.trim()) throw new ExpertError("invalid", "a case needs the expert's name");
    if (!c.reason?.trim()) throw new ExpertError("invalid", "a case needs a reason");
    const id = this.newId();
    await this.db.run(
      `INSERT INTO expert_cases (id, revision_id, disposition_id, feature_id, feature_type, metrics, material, process, rule_id, verdict, title, reason, fix, expert, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        c.revisionId ?? null,
        c.dispositionId ?? null,
        c.featureId ?? null,
        c.featureType,
        JSON.stringify(c.metrics ?? {}),
        c.material ?? null,
        c.process ?? null,
        c.ruleId ?? null,
        c.verdict,
        c.title ?? null,
        c.reason,
        c.fix ?? null,
        c.expert,
        this.now(),
      ],
    );
    const itemId = c.revisionId ? ((await this.plm.getRevision(c.revisionId))?.itemId ?? null) : null;
    await this.plm.recordAudit(c.expert, "case.create", "case", id, itemId, { featureType: c.featureType, verdict: c.verdict, ruleId: c.ruleId ?? null });
    return (await this.listCases({ id }))[0];
  }

  async listCases(filter: { id?: string; featureType?: string; expert?: string; ruleId?: string } = {}): Promise<ExpertCase[]> {
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (filter.id) (where.push("id = ?"), params.push(filter.id));
    if (filter.featureType) (where.push("feature_type = ?"), params.push(filter.featureType));
    if (filter.expert) (where.push("expert = ?"), params.push(filter.expert));
    if (filter.ruleId) (where.push("rule_id = ?"), params.push(filter.ruleId));
    const rows = await this.db.all<Row>(`SELECT * FROM expert_cases ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at, id`, params);
    return rows.map(toCase);
  }

  /** The k most similar past cases for a feature (same feature type), closest first. */
  async similarCases(q: CaseQuery | { feature: Feature; material?: string | null; process?: string | null; ruleId?: string | null; context?: Record<string, number> }, k = 5, o: DistanceOptions & { maxDistance?: number } = {}) {
    const query: CaseQuery =
      "feature" in q
        ? { featureType: q.feature.type, metrics: { ...featureMetrics(q.feature), ...(q.context ?? {}) }, material: q.material, process: q.process, ruleId: q.ruleId }
        : q;
    return nearestCases(query, await this.listCases({ featureType: query.featureType }), k, o);
  }

  /** How often experts overrule each rule, from the dispositions. */
  async ruleOverrideStats(): Promise<RuleOverrideStat[]> {
    const rows = await this.db.all<Row>(
      `SELECT rule_id, COUNT(*) AS total,
              SUM(CASE WHEN disposition = 'agree' THEN 1 ELSE 0 END) AS agree,
              SUM(CASE WHEN disposition = 'disagree' THEN 1 ELSE 0 END) AS disagree,
              SUM(CASE WHEN disposition = 'severity-changed' THEN 1 ELSE 0 END) AS severity_changed
         FROM plm_dispositions WHERE rule_id IS NOT NULL AND disposition <> 'added' GROUP BY rule_id ORDER BY rule_id`,
    );
    return rows.map((r) => ({
      ruleId: String(r.rule_id),
      total: Number(r.total),
      agree: Number(r.agree),
      disagree: Number(r.disagree),
      severityChanged: Number(r.severity_changed),
    }));
  }

  // ---- candidate rules and sign-off --------------------------------------------

  async proposeRule(input: {
    id?: string;
    title: string;
    statement: string;
    applies?: Partial<RuleApplies>;
    severity: Severity;
    proposedBy: string;
    evidence?: string[];
  }): Promise<ExpertRule> {
    if (!input.proposedBy.trim()) throw new ExpertError("invalid", "a rule needs the name of whoever proposes it");
    if (input.statement.trim().length < 10) throw new ExpertError("invalid", "a rule needs a statement");
    const id = input.id ?? `expert.${this.newId().slice(0, 8)}`;
    const applies: RuleApplies = { features: input.applies?.features ?? [], families: input.applies?.families ?? [], processes: input.applies?.processes ?? [] };
    await this.db.run(
      `INSERT INTO expert_rules (id, title, statement, applies, severity, status, proposed_by, evidence, created_at) VALUES (?, ?, ?, ?, ?, 'candidate', ?, ?, ?)`,
      [id, input.title, input.statement, JSON.stringify(applies), input.severity, input.proposedBy, JSON.stringify(input.evidence ?? []), this.now()],
    );
    await this.plm.recordAudit(input.proposedBy, "rule.propose", "expert-rule", id, null, { title: input.title });
    return (await this.getRule(id))!;
  }

  async getRule(id: string): Promise<ExpertRule | null> {
    const rows = await this.db.all<Row>("SELECT * FROM expert_rules WHERE id = ?", [id]);
    return rows.length ? toRule(rows[0]) : null;
  }

  async listRules(status?: ExpertRule["status"]): Promise<ExpertRule[]> {
    const rows = status
      ? await this.db.all<Row>("SELECT * FROM expert_rules WHERE status = ? ORDER BY created_at, id", [status])
      : await this.db.all<Row>("SELECT * FROM expert_rules ORDER BY created_at, id");
    return rows.map(toRule);
  }

  /**
   * Promote a candidate rule. Requires a named person; by default not the proposer. The sign-off (who, role, when)
   * is stored with the rule and the rule can no longer be edited (database trigger). When a knowledge store is given,
   * the rule is also written there as "verified" with the sign-off in its review note, so review search finds it.
   */
  async promoteRule(id: string, signoff: { signedBy: string; role?: string; note?: string }, kb?: KnowledgeStore): Promise<ExpertRule> {
    const r = await this.getRule(id);
    if (!r) throw new ExpertError("not-found", `no rule ${id}`);
    if (r.status !== "candidate") throw new ExpertError("invalid", `rule ${id} is ${r.status}; only candidates can be promoted`);
    const who = signoff.signedBy?.trim();
    if (!who) throw new ExpertError("signoff", "promotion needs the name of the person signing it off");
    if (/^(system|auto|model|anonymous|unknown)$/i.test(who)) throw new ExpertError("signoff", `"${who}" is not a person`);
    if (!this.opts.allowSelfSignoff && who.toLowerCase() === r.proposedBy.trim().toLowerCase())
      throw new ExpertError("signoff", "the proposer cannot sign off their own rule; a second engineer must");
    const at = this.now();
    await this.db.run("UPDATE expert_rules SET status = 'verified', signed_by = ?, signed_role = ?, signed_at = ?, signoff_note = ? WHERE id = ?", [
      who,
      signoff.role ?? null,
      at,
      signoff.note ?? null,
      id,
    ]);
    await this.plm.recordAudit(who, "rule.signoff", "expert-rule", id, null, { role: signoff.role ?? null, proposedBy: r.proposedBy });
    if (kb) {
      await kb.upsertRule({
        id,
        title: r.title,
        statement: r.statement,
        applies: r.applies,
        severity: r.severity,
        source: null,
        confidence: "expert",
        status: "verified",
        reviewNote: `Signed off by ${who}${signoff.role ? ` (${signoff.role})` : ""} at ${at}; proposed by ${r.proposedBy}; evidence: ${r.evidence.join(", ") || "none"}`,
      });
    }
    return (await this.getRule(id))!;
  }

  async rejectRule(id: string, by: string, note: string): Promise<ExpertRule> {
    const r = await this.getRule(id);
    if (!r) throw new ExpertError("not-found", `no rule ${id}`);
    if (r.status !== "candidate") throw new ExpertError("invalid", `rule ${id} is ${r.status}`);
    if (!by.trim()) throw new ExpertError("signoff", "rejection needs a name");
    await this.db.run("UPDATE expert_rules SET status = 'rejected', signoff_note = ? WHERE id = ?", [`rejected by ${by}: ${note}`, id]);
    await this.plm.recordAudit(by, "rule.reject", "expert-rule", id, null, { note });
    return (await this.getRule(id))!;
  }

  // ---- interviews ----------------------------------------------------------------

  async saveQuestions(expert: string, questions: InterviewQuestion[], context: Record<string, Record<string, unknown>> = {}): Promise<string[]> {
    const ids: string[] = [];
    for (const q of questions) {
      const id = this.newId();
      await this.db.run("INSERT INTO expert_interviews (id, expert, topic, question, context, created_at) VALUES (?, ?, ?, ?, ?, ?)", [
        id,
        expert,
        q.topicId,
        q.question,
        JSON.stringify({ why: q.why, generatedBy: q.generatedBy, ...(context[q.topicId] ?? {}) }),
        this.now(),
      ]);
      ids.push(id);
    }
    return ids;
  }

  async answer(interviewId: string, answer: string): Promise<void> {
    const r = await this.db.run("UPDATE expert_interviews SET answer = ?, answered_at = ? WHERE id = ? AND answer IS NULL", [answer, this.now(), interviewId]);
    if (!r.changes) throw new ExpertError("invalid", `interview ${interviewId} not found or already answered`);
  }

  async listInterviews(expert?: string) {
    const rows = expert
      ? await this.db.all<Row>("SELECT * FROM expert_interviews WHERE expert = ? ORDER BY created_at, id", [expert])
      : await this.db.all<Row>("SELECT * FROM expert_interviews ORDER BY created_at, id");
    return rows.map((r) => ({
      id: String(r.id),
      expert: String(r.expert),
      topic: String(r.topic),
      question: String(r.question),
      context: parse<Record<string, unknown>>(r.context, {}),
      answer: str(r.answer),
      answeredAt: str(r.answered_at),
      createdAt: String(r.created_at),
    }));
  }
}

function toCase(r: Row): ExpertCase {
  return {
    id: String(r.id),
    revisionId: str(r.revision_id),
    dispositionId: str(r.disposition_id),
    featureId: str(r.feature_id),
    featureType: String(r.feature_type),
    metrics: parse<Record<string, number>>(r.metrics, {}),
    material: str(r.material),
    process: str(r.process),
    ruleId: str(r.rule_id),
    verdict: r.verdict as ExpertCase["verdict"],
    title: str(r.title),
    reason: String(r.reason),
    fix: str(r.fix),
    expert: String(r.expert),
    createdAt: String(r.created_at),
  };
}

function toRule(r: Row): ExpertRule {
  return {
    id: String(r.id),
    title: String(r.title),
    statement: String(r.statement),
    applies: parse<RuleApplies>(r.applies, { features: [], families: [], processes: [] }),
    severity: r.severity as Severity,
    status: r.status as ExpertRule["status"],
    proposedBy: String(r.proposed_by),
    evidence: parse<string[]>(r.evidence, []),
    signedBy: str(r.signed_by),
    signedRole: str(r.signed_role),
    signedAt: str(r.signed_at),
    signoffNote: str(r.signoff_note),
    createdAt: String(r.created_at),
  };
}
