// Result lines (one JSON object per problem), resume, and the per-section summary table.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AskGrade } from "./grade";

export type Mode = "tools" | "no-tools";
export const MISS_LABELS = ["wrong value", "unit", "no answer", "tool error", "time-out", "client error"] as const;
export type MissLabel = (typeof MISS_LABELS)[number];

export interface ResultLine {
  id: string;
  section: string;
  mode: Mode;
  client: string;
  model: string;
  answers: { quantity: string; value: number | null; unit: string }[] | null;
  note?: string;
  grades: AskGrade[];
  pass: boolean;
  /** Set when the problem is a miss: why. */
  miss?: MissLabel;
  turns: number;
  /** Names of the tools called; null when the client cannot report them. */
  toolCalls: string[] | null;
  ms: number;
  usage?: Record<string, number>;
  costUsd?: number;
  /** Claude Code only: was a turn cap applied, how the system prompt was sent, which model the result reported. */
  meta?: { turnCap?: boolean; systemPrompt?: "flag" | "stdin"; modelReported?: string };
  error?: { kind: "timeout" | "client" | "tool"; message: string };
  at: string;
}

const slug = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80) || "default";
export const resultFile = (dir: string, client: string, model: string, mode: Mode) => join(dir, `${slug(client)}__${slug(model)}__${mode}.jsonl`);

export function appendResult(file: string, line: ResultLine): void {
  mkdirSync(join(file, ".."), { recursive: true });
  appendFileSync(file, JSON.stringify(line) + "\n");
}

/** All lines in the file, skipping unreadable ones. The last line for an id wins. */
export function readResults(file: string): Map<string, ResultLine> {
  const out = new Map<string, ResultLine>();
  if (!existsSync(file)) return out;
  for (const l of readFileSync(file, "utf8").split("\n")) {
    if (!l.trim()) continue;
    try {
      const r = JSON.parse(l) as ResultLine;
      if (r && typeof r.id === "string" && Array.isArray(r.grades)) out.set(r.id, r);
    } catch {
      /* a line cut off by a crash */
    }
  }
  return out;
}

/** A problem is finished unless it ended in a client error or time-out, which a resumed run tries again. */
export const isFinished = (r: ResultLine) => !r.error || r.error.kind === "tool";

export function missOf(error: ResultLine["error"] | undefined, grades: AskGrade[]): MissLabel | undefined {
  if (error) return error.kind === "timeout" ? "time-out" : error.kind === "tool" ? "tool error" : "client error";
  const bad = grades.find((g) => g.label !== "pass");
  return bad ? (bad.label as MissLabel) : undefined;
}

export interface SectionCounts {
  section: string;
  problems: number;
  passed: number;
  missed: Record<MissLabel, number>;
}

export function tally(rows: Iterable<ResultLine>): SectionCounts[] {
  const by = new Map<string, SectionCounts>();
  for (const r of rows) {
    let c = by.get(r.section);
    if (!c) by.set(r.section, (c = { section: r.section, problems: 0, passed: 0, missed: Object.fromEntries(MISS_LABELS.map((l) => [l, 0])) as Record<MissLabel, number> }));
    c.problems++;
    if (r.pass) c.passed++;
    else c.missed[r.miss ?? missOf(r.error, r.grades) ?? "wrong value"]++;
  }
  const order = ["I", "II", "III", "IV", "V", "VI"];
  return [...by.values()].sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section));
}

function table(title: string, rows: SectionCounts[]): string[] {
  const w = [8, 9, 7, ...MISS_LABELS.map((l) => l.length + 2)];
  const head = ["Section", "Problems", "Passed", ...MISS_LABELS];
  const fmt = (cells: (string | number)[]) => cells.map((c, i) => (i === 0 ? String(c).padEnd(w[i]) : String(c).padStart(w[i]))).join(" ");
  const total: SectionCounts = { section: "Total", problems: 0, passed: 0, missed: Object.fromEntries(MISS_LABELS.map((l) => [l, 0])) as Record<MissLabel, number> };
  const lines = [title, fmt(head)];
  for (const r of rows) {
    lines.push(fmt([r.section, r.problems, r.passed, ...MISS_LABELS.map((l) => r.missed[l])]));
    total.problems += r.problems;
    total.passed += r.passed;
    for (const l of MISS_LABELS) total.missed[l] += r.missed[l];
  }
  lines.push(fmt([total.section, total.problems, total.passed, ...MISS_LABELS.map((l) => total.missed[l])]));
  return lines;
}

/** The table for this run's mode and, if its results are in the folder, the other mode too. */
export function summary(dir: string, client: string, model: string, mode: Mode, ids: Set<string> | null): string {
  const other: Mode = mode === "tools" ? "no-tools" : "tools";
  const pick = (m: Mode) => [...readResults(resultFile(dir, client, model, m)).values()].filter((r) => !ids || ids.has(r.id));
  const a = pick(mode);
  const b = pick(other);
  const lines = [...table(`${client} / ${model} / ${mode}`, tally(a))];
  if (b.length) {
    lines.push("", ...table(`${client} / ${model} / ${other}`, tally(b)));
    const bothIds = new Set(b.map((r) => r.id));
    const both = a.filter((r) => bothIds.has(r.id));
    if (both.length) {
      const p = (m: ResultLine[]) => m.filter((r) => r.pass).length;
      const bm = new Map(b.map((r) => [r.id, r]));
      const withTools = mode === "tools" ? p(both) : p(both.map((r) => bm.get(r.id)!));
      const without = mode === "tools" ? p(both.map((r) => bm.get(r.id)!)) : p(both);
      lines.push("", `On the ${both.length} problems run in both modes: ${withTools} passed with tools, ${without} without.`);
    }
  }
  return lines.join("\n");
}
