// The exam set: problems with a published key that pass the deterministic benchmark and are not key-suspect.
// What the model is shown (statement, givens with units, the name and unit of each ask) is built here and
// hashed; the expected values, tolerances, solver blocks, notes and sources are never part of it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProblems, runProblem } from "../runner";
import type { Problem } from "../schema";
import { userPrompt } from "./prompt";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(here, "..", "..");
export const FROZEN_PATH = join(here, "frozen-exam.json");
export type ExamSet = "frozen" | "heldout";
export const SETS: ExamSet[] = ["frozen", "heldout"];
export const frozenPath = (set: ExamSet = "frozen", root: string = REPO_ROOT) => join(root, "benchmark", "exam", set === "frozen" ? "frozen-exam.json" : "frozen-heldout.json");

export interface Shown {
  statement: string;
  givens: { name: string; value: number | string; unit: string }[];
  asks: { quantity: string; unit: string }[];
}

export interface ExamItem {
  id: string;
  section: string;
  topic: string;
  shown: Shown;
  sha256: string;
  /** Held by the grader only. Never passed to a client. */
  problem: Problem;
}

export interface Frozen {
  version: 1;
  count: number;
  /** sha256 over the ids and per-problem hashes, in order. */
  setSha256: string;
  items: { id: string; section: string; sha256: string }[];
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function shownOf(p: Problem): Shown {
  return {
    statement: p.statement,
    givens: Object.entries(p.givens).map(([name, g]) => ({ name, value: g.value, unit: g.unit })),
    asks: p.asks.map((a) => ({ quantity: a.quantity, unit: a.unit })),
  };
}

/**
 * Build an exam set.
 * frozen: public problems under benchmark/problems with a published key that pass the deterministic benchmark and are not key-suspect.
 * heldout: problems under benchmark/heldout with a published key; no solver is needed, so "the solver passes" is not a condition.
 * benchmark/private is never used.
 */
export function buildExam(root: string = REPO_ROOT, set: ExamSet = "frozen"): ExamItem[] {
  const dir = join(root, "benchmark", set === "frozen" ? "problems" : "heldout");
  const loaded = loadProblems([dir], root, set === "heldout" ? { defaultKeyOrigin: "published" } : {});
  const items: ExamItem[] = [];
  for (const l of loaded) {
    const p = l.problem;
    if (!p || p.keyOrigin !== "published" || p.keySuspect) continue;
    if (set === "frozen" && runProblem(p).status !== "pass") continue;
    const shown = shownOf(p);
    items.push({ id: p.id, section: p.topic.split(".")[0], topic: p.topic, shown, sha256: sha256(userPrompt(shown)), problem: p });
  }
  return items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function freeze(items: ExamItem[]): Frozen {
  return {
    version: 1,
    count: items.length,
    setSha256: sha256(items.map((i) => `${i.id}:${i.sha256}`).join("\n")),
    items: items.map((i) => ({ id: i.id, section: i.section, sha256: i.sha256 })),
  };
}

export function readFrozen(path: string = FROZEN_PATH): Frozen | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Frozen;
  } catch {
    return null;
  }
}

/** Human-readable differences between the bank and the frozen file; empty when they agree. */
export function drift(items: ExamItem[], frozen: Frozen | null): string[] {
  if (!frozen) return ["the frozen file for this set is missing or unreadable"];
  const out: string[] = [];
  const now = new Map(items.map((i) => [i.id, i.sha256]));
  const then = new Map(frozen.items.map((i) => [i.id, i.sha256]));
  for (const id of now.keys()) if (!then.has(id)) out.push(`added to the bank: ${id}`);
  for (const id of then.keys()) if (!now.has(id)) out.push(`no longer in the exam: ${id}`);
  for (const [id, h] of now) if (then.has(id) && then.get(id) !== h) out.push(`what the model sees changed: ${id}`);
  return out;
}
