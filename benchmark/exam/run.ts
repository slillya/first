// Run the exam: one problem at a time through a client, grade, write a line, stop cleanly on a usage limit.
import { existsSync } from "node:fs";
import type { ExamSet } from "./exam";
import type { ExamItem } from "./exam";
import { gradeReply } from "./grade";
import { parseReply, systemPrompt, userPrompt } from "./prompt";
import { appendResult, isFinished, missOf, readResults, resultFile, summary, type Mode, type ResultLine } from "./results";
import { ClientError, type ExamClient } from "./clients/types";

export interface RunExamOptions {
  client: ExamClient;
  items: ExamItem[];
  mode: Mode;
  out: string;
  resume: boolean;
  set?: ExamSet;
  maxTurns: number;
  timeoutMs: number;
  say: (line: string) => void;
  now?: () => number;
}

export interface RunExamOutcome {
  completed: number;
  skipped: number;
  /** Set when a usage or rate limit stopped the run. */
  stoppedBy?: string;
  file: string;
}

export async function runExam(o: RunExamOptions): Promise<RunExamOutcome> {
  const tools = o.mode === "tools";
  const file = resultFile(o.out, o.client.name, o.client.model, o.mode, o.set ?? "frozen");
  const done = o.resume ? readResults(file) : new Map<string, ResultLine>();
  if (!o.resume && existsSync(file)) o.say(`note: ${file} already holds results; new lines are appended and the last line for a problem wins. Use --resume to skip finished problems.`);
  const now = o.now ?? Date.now;
  let completed = 0, skipped = 0;
  const system = systemPrompt(tools);
  for (const item of o.items) {
    const prior = done.get(item.id);
    if (prior && isFinished(prior, item.sha256)) {
      skipped++;
      continue;
    }
    const t0 = now();
    let line: ResultLine;
    try {
      const run = await o.client.run(system, userPrompt(item.shown), { tools, maxTurns: o.maxTurns, timeoutMs: o.timeoutMs });
      const reply = run.noAnswer ? null : parseReply(run.reply);
      const grades = gradeReply(item.problem, reply);
      line = {
        id: item.id, sha256: item.sha256, set: o.set ?? "frozen", section: item.section, mode: o.mode, client: o.client.name, model: o.client.model,
        answers: reply ? reply.answers : null, ...(run.noAnswer || grades.some((g) => g.reason) ? { reason: run.noAnswer ?? grades.find((g) => g.reason)!.reason } : {}), ...(reply ? { marker: reply.marker } : {}), ...(reply?.lenient.length ? { lenient: reply.lenient } : {}), ...(reply?.note ? { note: reply.note } : {}),
        grades, pass: grades.every((g) => g.label === "pass"), turns: run.turns, toolCalls: run.toolCalls, ms: now() - t0,
        ...(run.usage ? { usage: run.usage } : {}), ...(run.costUsd !== undefined ? { costUsd: run.costUsd } : {}), ...(run.meta ? { meta: run.meta } : {}), at: new Date().toISOString(),
      };
    } catch (e) {
      if (!(e instanceof ClientError)) throw e;
      if (e.kind === "usage-limit") {
        o.say(`${o.client.name}: stopped at ${item.id}: ${e.message}`);
        o.say(`Wait for the limit to reset, then continue with the same command plus --resume (finished problems are not repeated).`);
        return { completed, skipped, stoppedBy: e.message, file };
      }
      const grades = gradeReply(item.problem, null);
      line = {
        id: item.id, sha256: item.sha256, set: o.set ?? "frozen", section: item.section, mode: o.mode, client: o.client.name, model: o.client.model, answers: null,
        grades, pass: false, turns: 0, toolCalls: null, ms: now() - t0, error: { kind: e.kind, message: e.message.slice(0, 300) }, at: new Date().toISOString(),
      };
    }
    line.miss = line.pass ? undefined : missOf(line.error, line.grades);
    if (!line.miss) delete line.miss;
    appendResult(file, line);
    completed++;
    o.say(`${line.pass ? "pass" : "miss"} ${item.id}${line.miss ? ` (${line.miss})` : ""}`);
  }
  return { completed, skipped, file };
}

export { summary };
