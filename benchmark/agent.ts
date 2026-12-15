// npm run bench:agent -- --client claude-code|anthropic|openai [--model m] [--no-tools] [--limit N] [--section II]
//   [--problem id[,id]] [--max-turns N] [--out benchmark/results] [--resume] [--timeout seconds]
//   [--claude-bin path] [--default-system-prompt] [--isolate-settings] [--base-url url] [--api-key-env NAME] [--set frozen|heldout] [--freeze-exam]
// Lets a model sit the project's exam, with or without the calculation tools, and scores it against the published keys.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { anthropicExamClient } from "./exam/clients/anthropic";
import { claudeCodeExamClient } from "./exam/clients/claude-code";
import { openaiExamClient } from "./exam/clients/openai";
import { ClientError, type ExamClient } from "./exam/clients/types";
import { buildExam, drift, freeze, frozenPath, readFrozen, REPO_ROOT, type ExamSet } from "./exam/exam";
import { runExam, summary } from "./exam/run";
import { ToolRunner } from "./exam/tools";

export interface Args {
  client?: string;
  model?: string;
  noTools: boolean;
  limit?: number;
  section?: string;
  problems?: string[];
  maxTurns: number;
  out: string;
  resume: boolean;
  timeoutSec?: number;
  claudeBin?: string;
  baseUrl?: string;
  apiKeyEnv?: string;
  freezeExam: boolean;
  defaultSystemPrompt: boolean;
  isolateSettings: boolean;
  set: ExamSet;
}

const VALUE_FLAGS = new Set(["--client", "--model", "--limit", "--section", "--problem", "--max-turns", "--out", "--timeout", "--claude-bin", "--base-url", "--api-key-env", "--set"]);
const BOOL_FLAGS = new Set(["--no-tools", "--resume", "--freeze-exam", "--default-system-prompt", "--isolate-settings"]);

export function parseArgs(argv: string[]): Args {
  const a: Args = { noTools: false, maxTurns: 12, out: "benchmark/results", resume: false, freezeExam: false, defaultSystemPrompt: false, isolateSettings: false, set: "frozen" };
  const posInt = (flag: string, v: string) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw new Error(`${flag} needs a whole number of at least 1`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i];
    if (BOOL_FLAGS.has(f)) {
      if (f === "--no-tools") a.noTools = true;
      else if (f === "--resume") a.resume = true;
      else if (f === "--default-system-prompt") a.defaultSystemPrompt = true;
      else if (f === "--isolate-settings") a.isolateSettings = true;
      else a.freezeExam = true;
    } else if (VALUE_FLAGS.has(f)) {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${f} needs a value`);
      if (f === "--client") a.client = v;
      else if (f === "--set") {
        if (v !== "frozen" && v !== "heldout") throw new Error("--set must be frozen or heldout");
        a.set = v;
      }
      else if (f === "--model") a.model = v;
      else if (f === "--limit") a.limit = posInt(f, v);
      else if (f === "--section") a.section = v;
      else if (f === "--problem") a.problems = v.split(",").map((s) => s.trim()).filter(Boolean);
      else if (f === "--max-turns") a.maxTurns = posInt(f, v);
      else if (f === "--out") a.out = v;
      else if (f === "--timeout") a.timeoutSec = posInt(f, v);
      else if (f === "--claude-bin") a.claudeBin = v;
      else if (f === "--base-url") a.baseUrl = v;
      else a.apiKeyEnv = v;
    } else throw new Error(`unknown argument "${f}"`);
  }
  return a;
}

export interface MainIo {
  say: (line: string) => void;
  env: Record<string, string | undefined>;
  /** For tests: build a client instead of the real ones. */
  makeClient?: (a: Args) => ExamClient;
  /** For tests: the repository root that holds benchmark/problems, benchmark/heldout and benchmark/exam. */
  root?: string;
}

/** Returns the exit code: 0 done, 1 error or bad input, 2 stopped by a usage limit. */
export async function main(argv: string[], io: MainIo): Promise<number> {
  let a: Args;
  try {
    a = parseArgs(argv);
  } catch (e) {
    io.say((e as Error).message);
    return 1;
  }
  const root = io.root ?? REPO_ROOT;
  const all = buildExam(root, a.set);
  if (a.set === "heldout" && !all.length) {
    io.say("The held-out set has no problems yet (benchmark/heldout/ is empty or missing). Nothing to freeze or run.");
    return 1;
  }
  const path = frozenPath(a.set, root);
  if (a.freezeExam) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(freeze(all), null, 2) + "\n");
    io.say(`wrote ${path}: ${all.length} problems (${a.set} set)`);
    return 0;
  }
  if (!a.client || !["claude-code", "anthropic", "openai"].includes(a.client)) {
    io.say("--client claude-code|anthropic|openai is required");
    return 1;
  }
  const changes = drift(all, readFrozen(path));
  if (changes.length) {
    io.say(`The exam set differs from its frozen file (${path}):`);
    for (const c of changes.slice(0, 10)) io.say(`  ${c}`);
    io.say(`Run "npm run bench:agent -- --freeze-exam${a.set === "heldout" ? " --set heldout" : ""}" to refresh it, then compare only runs made on the same set.`);
    return 1;
  }
  let items = all;
  if (a.section) items = items.filter((i) => i.section === a.section);
  if (a.problems) {
    const unknown = a.problems.filter((p) => !all.some((i) => i.id === p));
    if (unknown.length) {
      io.say(`not in the exam: ${unknown.join(", ")}`);
      return 1;
    }
    items = items.filter((i) => a.problems!.includes(i.id));
  }
  if (a.limit) items = items.slice(0, a.limit);
  if (!items.length) {
    io.say("no problems selected");
    return 1;
  }
  const mode = a.noTools ? "no-tools" : "tools";
  const out = resolve(a.out);
  mkdirSync(out, { recursive: true });
  let client: (ExamClient & { dispose?: () => void }) | undefined;
  try {
    client = io.makeClient ? io.makeClient(a) : makeClient(a, io);
    await client.preflight?.({ tools: !a.noTools });
    io.say(`${client.name} / ${client.model} / ${mode}: ${items.length} problems of ${all.length}`);
    const outcome = await runExam({
      client, items, mode, out, set: a.set, resume: a.resume, maxTurns: a.maxTurns,
      timeoutMs: (a.timeoutSec ?? (a.client === "claude-code" ? 900 : 300)) * 1000, say: io.say,
    });
    io.say("");
    const cur = (set: ExamSet) => new Map(buildExam(root, set).map((i) => [i.id, i.sha256]));
    io.say(summary(out, client.name, client.model, mode, { frozen: cur("frozen"), heldout: cur("heldout") }));
    io.say(`results: ${outcome.file}`);
    return outcome.stoppedBy ? 2 : 0;
  } catch (e) {
    if (e instanceof ClientError) {
      io.say(`${a.client}: ${e.message}`);
      return 1;
    }
    throw e;
  } finally {
    client?.dispose?.();
  }
}

function makeClient(a: Args, io: MainIo): ExamClient & { dispose?: () => void } {
  if (a.client === "claude-code") return claudeCodeExamClient({ bin: a.claudeBin ?? io.env.DEZEIGNER_CLAUDE_BIN ?? "claude", model: a.model, env: io.env, say: io.say, defaultSystemPrompt: a.defaultSystemPrompt, isolateSettings: a.isolateSettings });
  const runner = new ToolRunner();
  if (a.client === "anthropic") return anthropicExamClient({ model: a.model, baseUrl: a.baseUrl, env: io.env, runner });
  return openaiExamClient({ baseUrl: a.baseUrl ?? "", model: a.model ?? "", apiKeyEnv: a.apiKeyEnv, env: io.env, runner });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2), { say: (l) => console.log(l), env: process.env }).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    },
  );
}
