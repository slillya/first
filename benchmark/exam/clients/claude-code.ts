// Claude Code in print mode, once per problem. Signed in with a subscription, no API key.
// The model gets only the eight project tools through a temporary MCP configuration, and runs in a new empty
// folder outside the repository, with the built-in file, shell, search and web tools disallowed by name,
// so the answer keys in the repository are unreachable. The problem goes in on stdin, never on a command line.
// Never use --bare: its help says the subscription login is not read in that mode. Never pass --fallback-model:
// the exam must measure the model asked for.
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { REPO_ROOT } from "../exam";
import { ANSWER_JSON_SCHEMA } from "../prompt";
import { EXAM_TOOLS, WITHHELD_TOOLS } from "../tools";
import { ClientError, type ClientRun, type ExamClient, type RunOptions } from "./types";

export const MCP_SERVER_NAME = "dezeigner";
export const ALLOWED_TOOLS = EXAM_TOOLS.map((t) => `mcp__${MCP_SERVER_NAME}__${t}`);
/** Built-in tools that could read the keys, run commands, reach the network or start other agents. */
export const BUILTIN_DISALLOWED = [
  "Bash", "BashOutput", "KillShell", "Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "NotebookRead",
  "Glob", "Grep", "LS", "WebFetch", "WebSearch", "Task", "Agent", "TodoWrite", "SlashCommand", "Skill",
];
export const DISALLOWED_TOOLS = [...BUILTIN_DISALLOWED, ...WITHHELD_TOOLS.map((t) => `mcp__${MCP_SERVER_NAME}__${t}`)];
export const STRIPPED_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

export interface CommandLine {
  bin: string;
  args: string[];
  cwd: string;
}

/** Flags without which the client refuses to start. Others are used when `--help` lists them (see OPTIONAL_FLAGS). */
export function requiredFlags(tools: boolean, model: boolean): string[] {
  return ["--print", "--output-format", "--json-schema", "--disallowedTools", "--mcp-config", "--strict-mcp-config", ...(tools ? ["--allowedTools"] : []), ...(model ? ["--model"] : [])];
}

export const OPTIONAL_FLAGS = ["--max-turns", "--tools", "--permission-prompts", "--system-prompt", "--no-session-persistence"] as const;

/** Every `--flag` that the help text lists. */
export function parseHelpFlags(help: string): Set<string> {
  const out = new Set<string>();
  for (const m of help.matchAll(/(?:^|[\s,|\[<(])(--[A-Za-z][A-Za-z0-9-]*)/g)) out.add(m[1]);
  return out;
}

export interface BuildOptions {
  bin: string;
  cwd: string;
  mcpConfigPath: string;
  tools: boolean;
  model?: string;
  maxTurns: number;
  /** Flags the installed command lists. Optional flags are passed only when present. */
  listed: ReadonlySet<string>;
  /** Pass the exam's system prompt as an argument (needs --system-prompt). */
  systemPrompt?: string;
  isolateSettings?: boolean;
}

export function buildCommand(o: BuildOptions): CommandLine {
  const has = (f: string) => o.listed.has(f);
  const args = ["-p", "--output-format", "json", "--json-schema", JSON.stringify(ANSWER_JSON_SCHEMA)];
  if (has("--max-turns")) args.push("--max-turns", String(o.maxTurns));
  if (o.model) args.push("--model", o.model);
  // No built-in tool at all: "" as a separate, empty argument (no shell is involved, so it arrives as given).
  if (has("--tools")) args.push("--tools", "");
  if (has("--permission-prompts")) args.push("--permission-prompts", "none");
  if (has("--no-session-persistence")) args.push("--no-session-persistence");
  // --flag=value so that a prompt starting with "-" cannot be read as a flag.
  if (o.systemPrompt !== undefined && has("--system-prompt")) args.push(`--system-prompt=${o.systemPrompt}`);
  if (o.isolateSettings) args.push("--setting-sources", "project,local");
  // Always strict, so servers configured at user level on the owner's machine are never loaded.
  args.push("--mcp-config", o.mcpConfigPath, "--strict-mcp-config");
  if (o.tools) args.push("--allowedTools", ALLOWED_TOOLS.join(","));
  args.push("--disallowedTools", DISALLOWED_TOOLS.join(","));
  return { bin: o.bin, args, cwd: o.cwd };
}

export function childEnv(env: Record<string, string | undefined>): { env: Record<string, string>; stripped: string[] } {
  const out: Record<string, string> = {};
  const stripped: string[] = [];
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (STRIPPED_ENV.includes(k)) {
      if (v) stripped.push(k);
      continue;
    }
    out[k] = v;
  }
  return { env: out, stripped };
}

/** True when `dir` is the repository or inside it. */
export function insideRepo(dir: string, repo: string = REPO_ROOT): boolean {
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return resolve(p);
    }
  };
  const rel = relative(real(repo), real(dir));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** MCP configuration that starts the project's server by absolute path. */
export function mcpConfig(repo: string = REPO_ROOT, dataDir?: string, tools = true): unknown {
  if (!tools) return { mcpServers: {} };
  const tsxPkg = createRequire(join(repo, "package.json")).resolve("tsx/package.json");
  const tsxCli = join(tsxPkg, "..", "dist", "cli.mjs");
  return {
    mcpServers: {
      [MCP_SERVER_NAME]: {
        command: process.execPath,
        args: [tsxCli, "--tsconfig", join(repo, "tsconfig.json"), join(repo, "server", "mcp", "server.ts")],
        env: { DEZEIGNER_DATA: resolve(dataDir ?? process.env.DEZEIGNER_DATA ?? join(repo, "data")) },
      },
    },
  };
}

interface Spawned {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function exec(bin: string, args: string[], o: { cwd: string; env: Record<string, string>; input?: string; timeoutMs: number }): Promise<Spawned> {
  return new Promise((done, fail) => {
    // No shell: the arguments reach the program as they are.
    const child = spawn(bin, args, { cwd: o.cwd, env: o.env, stdio: ["pipe", "pipe", "pipe"], shell: false });
    let stdout = "", stderr = "", bytes = 0, timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, o.timeoutMs);
    child.stdout.on("data", (d: Buffer) => {
      bytes += d.length;
      if (bytes > MAX_OUTPUT_BYTES) child.kill("SIGKILL");
      else stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      if (stderr.length < 20_000) stderr += d.toString("utf8");
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      fail(new ClientError("client", `cannot run "${bin}": ${(e as NodeJS.ErrnoException).code ?? e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, stdout, stderr, timedOut });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(o.input ?? "");
  });
}

const LIMIT_RE = /usage limit|rate.?limit|limit reached|too many requests|quota|\b429\b|credit balance|resets? (at|in)/i;

export interface ClaudeCodeOptions {
  bin: string;
  model?: string;
  env?: Record<string, string | undefined>;
  /** Called once with a line to print, when a key variable was removed from the child's environment. */
  say?: (line: string) => void;
  repoRoot?: string;
  dataDir?: string;
  /** Send the system text on stdin with the problem, not with --system-prompt. */
  defaultSystemPrompt?: boolean;
  /** Pass --setting-sources project,local so user-level settings, hooks and plugins do not apply. */
  isolateSettings?: boolean;
}

export function claudeCodeExamClient(o: ClaudeCodeOptions): ExamClient & { dispose(): void } {
  const repo = o.repoRoot ?? REPO_ROOT;
  const { env, stripped } = childEnv(o.env ?? process.env);
  let said = false;
  const cwd = mkdtempSync(join(tmpdir(), "dezeigner-exam-cwd-"));
  const cfgDir = mkdtempSync(join(tmpdir(), "dezeigner-exam-cfg-"));
  if (insideRepo(cwd, repo)) {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(cfgDir, { recursive: true, force: true });
    throw new ClientError("client", "the temporary folder is inside the repository (check TMPDIR); refusing to run");
  }
  const ensureConfig = (tools: boolean) => {
    const path = join(cfgDir, tools ? "mcp.json" : "mcp-empty.json");
    writeFileSync(path, JSON.stringify(mcpConfig(repo, o.dataDir, tools), null, 2));
    return path;
  };
  let listed: Set<string> | undefined;
  const announce = () => {
    if (!said && stripped.length) {
      said = true;
      o.say?.(`claude-code: ${stripped.join(" and ")} set in this environment; removed for the child process so the subscription login is used.`);
    }
  };

  return {
    name: "claude-code",
    model: o.model || "default",
    dispose() {
      rmSync(cwd, { recursive: true, force: true });
      rmSync(cfgDir, { recursive: true, force: true });
    },
    async preflight({ tools }) {
      announce();
      const run = async (flag: string) => {
        const r = await exec(o.bin, [flag], { cwd, env, timeoutMs: 30_000 });
        if (r.timedOut || r.code !== 0) throw new ClientError("client", `"${o.bin} ${flag}" failed (exit ${r.code ?? "none"})`);
        return r.stdout + "\n" + r.stderr;
      };
      const help = await run("--help");
      await run("--version");
      const flags = parseHelpFlags(help);
      listed = flags;
      const need = [...requiredFlags(tools, !!o.model), ...(o.isolateSettings ? ["--setting-sources"] : [])];
      const missing = need.filter((f) => !flags.has(f));
      if (missing.length) throw new ClientError("client", `the installed command does not list ${missing.length > 1 ? "these flags" : "this flag"} in --help: ${missing.join(", ")}. Update Claude Code or adjust benchmark/exam/clients/claude-code.ts.`);
      const inUse = OPTIONAL_FLAGS.filter((f) => flags.has(f) && !(f === "--system-prompt" && o.defaultSystemPrompt));
      const absent = OPTIONAL_FLAGS.filter((f) => !flags.has(f));
      o.say?.(`claude-code: optional flags in use: ${inUse.join(" ") || "none"}; not listed by this version: ${absent.join(" ") || "none"}${o.isolateSettings ? "; --setting-sources project,local (isolate settings)" : ""}.`);
    },
    async run(system, user, opts: RunOptions): Promise<ClientRun> {
      announce();
      if (!listed) await this.preflight!({ tools: opts.tools });
      const set = listed!;
      if (readdirSync(cwd).length) throw new ClientError("client", "the working folder is not empty; refusing to run");
      const viaFlag = set.has("--system-prompt") && !o.defaultSystemPrompt;
      const cmd = buildCommand({ bin: o.bin, cwd, mcpConfigPath: ensureConfig(opts.tools), tools: opts.tools, model: o.model, maxTurns: opts.maxTurns, listed: set, systemPrompt: viaFlag ? system : undefined, isolateSettings: o.isolateSettings });
      const r = await exec(cmd.bin, cmd.args, { cwd: cmd.cwd, env, input: viaFlag ? `${user}\n` : `${system}\n\n${user}\n`, timeoutMs: opts.timeoutMs });
      // Anything the model's session left in the folder is removed before the next problem.
      for (const f of readdirSync(cwd)) rmSync(join(cwd, f), { recursive: true, force: true });
      if (r.timedOut) throw new ClientError("timeout", "the problem ran out of time");
      let doc: any;
      try {
        doc = JSON.parse(r.stdout);
      } catch {
        if (LIMIT_RE.test(r.stdout + r.stderr)) throw new ClientError("usage-limit", "usage limit reached");
        throw new ClientError("client", `no JSON result (exit ${r.code ?? "none"})${r.stderr ? ": " + r.stderr.trim().slice(0, 200) : ""}`);
      }
      if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new ClientError("client", "the result is not a JSON object");
      const resultText = typeof doc.result === "string" ? doc.result : "";
      const meta0 = { turnCap: set.has("--max-turns"), systemPrompt: (viaFlag ? "flag" : "stdin") as "flag" | "stdin" };
      const usage0: Record<string, number> = {};
      const nturns = typeof doc.num_turns === "number" ? doc.num_turns : 0;
      // Out of turns is a miss, not an error, whether or not the result is flagged as an error.
      if (doc.subtype === "error_max_turns") return { reply: null, noAnswer: "turn limit", turns: nturns, toolCalls: null, usage: usage0, meta: meta0 };
      if (doc.stop_reason === "refusal") return { reply: null, noAnswer: "refusal", turns: nturns, toolCalls: null, usage: usage0, meta: meta0 };
      if (doc.stop_reason === "max_tokens" || doc.stop_reason === "model_context_window_exceeded") return { reply: null, noAnswer: "cut off", turns: nturns, toolCalls: null, usage: usage0, meta: meta0 };
      if (doc.is_error === true || (typeof doc.subtype === "string" && doc.subtype.startsWith("error"))) {
        if (LIMIT_RE.test(resultText + r.stderr)) throw new ClientError("usage-limit", resultText.slice(0, 200) || "usage limit reached");
        throw new ClientError("client", `Claude Code reported an error: ${(resultText || String(doc.subtype ?? "unknown")).slice(0, 200)}`);
      }
      const u = doc.usage && typeof doc.usage === "object" ? doc.usage : {};
      const usage: Record<string, number> = {};
      for (const k of ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]) if (typeof u[k] === "number") usage[k] = u[k];
      const structured = doc.structured_output && typeof doc.structured_output === "object" ? doc.structured_output : null;
      // The model that answered, if the result says. A different one than asked for is not graded.
      const reported = typeof doc.model === "string" ? doc.model : doc.modelUsage && typeof doc.modelUsage === "object" ? Object.keys(doc.modelUsage).join(",") : undefined;
      if (o.model && reported && !reported.toLowerCase().includes(o.model.toLowerCase().replace(/\[.*\]$/, "")))
        throw new ClientError("client", `the result reports model "${reported.slice(0, 80)}", not the requested "${o.model}"; not graded`);
      return {
        meta: { turnCap: set.has("--max-turns"), systemPrompt: viaFlag ? "flag" : "stdin", ...(reported ? { modelReported: reported.slice(0, 120) } : {}) },
        reply: structured ?? (resultText || null),
        turns: typeof doc.num_turns === "number" ? doc.num_turns : 0,
        toolCalls: null,
        usage,
        ...(typeof doc.total_cost_usd === "number" ? { costUsd: doc.total_cost_usd } : {}),
      };
    },
  };
}
