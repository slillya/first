// Interview question generator. Pure apart from the injected model client: safe in the browser.
//
// The system asks about what it is least sure of:
//   rule overrides  - rules experts often overrule (disagree or change severity), from dispositions;
//   disagreements   - findings on which experts split, from the agreement report;
//   case conflicts  - near-identical cases with different verdicts in the case base.
// The model only words the questions. Topic selection and priorities are deterministic, and a template
// question is used when the model output is missing or malformed, so an interview never silently drops a topic.

import { z } from "zod";
import type { Disagreement } from "./scoring";
import { caseDistance } from "./similarity";
import type { ExpertCase, InterviewModel, InterviewQuestion, InterviewTopic } from "./types";

export interface RuleOverrideStat {
  ruleId: string;
  total: number;
  agree: number;
  disagree: number;
  severityChanged: number;
}

export function ruleOverrideTopics(stats: RuleOverrideStat[], o: { minCount?: number; minRate?: number } = {}): InterviewTopic[] {
  const minCount = o.minCount ?? 3;
  const minRate = o.minRate ?? 0.3;
  return stats
    .filter((s) => s.total >= minCount)
    .map((s) => ({ s, rate: (s.disagree + s.severityChanged) / s.total }))
    .filter((x) => x.rate >= minRate)
    .map(({ s, rate }) => ({
      id: `rule:${s.ruleId}`,
      kind: "rule-override" as const,
      summary: `Rule ${s.ruleId} was overruled in ${s.disagree + s.severityChanged} of ${s.total} reviews (${s.disagree} disagree, ${s.severityChanged} severity changed).`,
      // Rate matters most; more evidence raises priority slowly.
      priority: rate * Math.log2(1 + s.total),
      context: { ...s, overrideRate: rate },
    }));
}

export function disagreementTopics(ds: Disagreement[]): InterviewTopic[] {
  return ds.map((d) => ({
    id: `disagreement:${d.partId}|${d.key}`,
    kind: "expert-disagreement" as const,
    summary: `On part ${d.partId}, ${d.key}: ${d.positions.map((p) => `${p.expert} ${p.severity ?? "no issue"}`).join(", ")}.`,
    priority: d.kind === "raised-vs-not" ? 1.5 : 1,
    context: { ...d },
  }));
}

/** Pairs of cases closer than maxDistance whose verdicts differ. */
export function caseConflictTopics(cases: ExpertCase[], maxDistance = 0.75): InterviewTopic[] {
  const out: InterviewTopic[] = [];
  for (let i = 0; i < cases.length; i++)
    for (let j = i + 1; j < cases.length; j++) {
      const a = cases[i];
      const b = cases[j];
      if (a.verdict === b.verdict || a.ruleId !== b.ruleId) continue;
      const d = caseDistance(a, b);
      if (d > maxDistance) continue;
      out.push({
        id: `conflict:${a.id}|${b.id}`,
        kind: "case-conflict",
        summary: `Two similar ${a.featureType} cases (distance ${d.toFixed(2)}) got different verdicts: ${a.expert} ${a.verdict}, ${b.expert} ${b.verdict}.`,
        priority: 1.2 * (1 - d / (maxDistance + 1e-9)) + 0.5,
        context: { a: summarizeCase(a), b: summarizeCase(b), distance: d },
      });
    }
  return out;
}

function summarizeCase(c: ExpertCase) {
  return { id: c.id, expert: c.expert, verdict: c.verdict, ruleId: c.ruleId, material: c.material, process: c.process, metrics: c.metrics, reason: c.reason };
}

export function selectTopics(topics: InterviewTopic[], limit = 5): InterviewTopic[] {
  return [...topics].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id)).slice(0, limit);
}

export function templateQuestion(t: InterviewTopic): InterviewQuestion {
  const q =
    t.kind === "rule-override"
      ? `${t.summary} Under what conditions does this rule not apply, or apply at a different severity? Please give the measurable condition (for example a ratio or a load case).`
      : t.kind === "expert-disagreement"
        ? `${t.summary} What would you need to know about this part to decide, and which way would you decide?`
        : `${t.summary} What distinguishes these two cases? Name the property that changes the verdict.`;
  return { topicId: t.id, question: q, why: t.summary, generatedBy: "template" };
}

const ModelQuestion = z.object({ topicId: z.string(), question: z.string().min(10), why: z.string().min(3) });
type ModelQuestion = z.infer<typeof ModelQuestion>;

export const INTERVIEW_SYSTEM = [
  "You help capture the judgement of senior mechanical design engineers.",
  "For each topic, write one short, specific question that would reveal the condition or exception behind their judgement.",
  "Ask for measurable conditions (ratios, loads, temperatures, materials, processes, assembly cycles). Do not suggest an answer.",
  'Reply with JSON only: {"questions":[{"topicId":"...","question":"...","why":"..."}]}, one entry per topic id given.',
].join(" ");

/** Ask the model to word one question per topic; fall back to a template for any topic it misses or garbles. */
export async function generateQuestions(model: InterviewModel, topics: InterviewTopic[], expert: string): Promise<InterviewQuestion[]> {
  if (!topics.length) return [];
  const prompt = [
    `Expert: ${expert}`,
    "Topics:",
    ...topics.map((t) => JSON.stringify({ topicId: t.id, kind: t.kind, summary: t.summary, context: t.context })),
  ].join("\n");
  // Each item is validated on its own, so one malformed entry does not discard the rest.
  const valid: ModelQuestion[] = [];
  try {
    const text = await model.complete({ system: INTERVIEW_SYSTEM, prompt, maxTokens: 1500 });
    const m = /\{[\s\S]*\}/.exec(text);
    const items: unknown = m ? (JSON.parse(m[0]) as { questions?: unknown }).questions : null;
    if (Array.isArray(items))
      for (const it of items) {
        const r = ModelQuestion.safeParse(it);
        if (r.success) valid.push(r.data);
      }
  } catch {
    // unusable output: every topic gets a template question
  }
  const byTopic = new Map(valid.map((q) => [q.topicId, q]));
  return topics.map((t) => {
    const q = byTopic.get(t.id);
    return q ? { topicId: t.id, question: q.question, why: q.why, generatedBy: "model" as const } : templateQuestion(t);
  });
}

const DraftRule = z.object({
  title: z.string().min(3),
  statement: z.string().min(10),
  severity: z.enum(["error", "warn", "info"]),
  features: z.array(z.string()).default([]),
  processes: z.array(z.string()).default([]),
  families: z.array(z.string()).default([]),
});
export type DraftRule = z.infer<typeof DraftRule>;

/**
 * Turn an expert's answer into a draft rule for the expert to edit. Returns null when the model output is unusable.
 * The draft is only ever stored as a candidate; promotion needs a named sign-off (ExpertStore.promoteRule).
 */
export async function draftRuleFromAnswer(model: InterviewModel, question: InterviewQuestion, answer: string): Promise<DraftRule | null> {
  const text = await model.complete({
    system:
      "Turn an engineer's answer into one design rule. Keep their conditions and numbers exactly; add none of your own. " +
      'Reply with JSON only: {"title":"...","statement":"...","severity":"error|warn|info","features":[],"processes":[],"families":[]}.',
    prompt: `Question: ${question.question}\nAnswer: ${answer}`,
    maxTokens: 600,
  });
  try {
    const m = /\{[\s\S]*\}/.exec(text);
    const r = m ? DraftRule.safeParse(JSON.parse(m[0])) : null;
    return r?.success ? r.data : null;
  } catch {
    return null;
  }
}
