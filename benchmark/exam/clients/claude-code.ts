// Claude Code in print mode, once per problem. Signed in with a subscription, no API key.
// The model gets only the eight project tools through a temporary MCP configuration, and runs in a new empty
// folder outside the repository, with the built-in file, shell, search and web tools disallowed by name,
// so the answer keys in the repository are unreachable. The prompt goes in on stdin, never on a command line.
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

/** The flags the client depends on, as they must appear in `--help`. */
export function requiredFlags(tools: boolean, model: boolean): string[] {
  return ["--print", "--output-format", "--json-schema", "--max-turns", "--disallowedTools", "--mcp-config", "--strict-mcp-config", ...(tools ? ["--allowedTools"] : []), ...(model ? ["--model"] : [])];
}

export function buildCommand(o: { bin: string; cwd: string; mcpConfigPath: string; tools: boolean; model?: string; maxTurns: number }): CommandLine {
  const args = ["-p", "--output-format", "json", "--json-schema", JSON.stringify(ANSWER_JSON_SCHEMA), "--max-turns", String(o.maxTurns)];
  if (o.model) args.push("--model", o.model);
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
      const missing = requiredFlags(tools, !!o.model).filter((f) => !new RegExp(`(^|[\\s,|\\[<(])${f}(?![A-Za-z-])`).test(help));
      if (missing.length) throw new ClientError("client", `the installed command does not list ${missing.length > 1 ? "these flags" : "this flag"} in --help: ${missing.join(", ")}. Update Claude Code or adjust benchmark/exam/clients/claude-code.ts.`);
    },
    async run(system, user, opts: RunOptions): Promise<ClientRun> {
      announce();
      if (readdirSync(cwd).length) throw new ClientError("client", "the working folder is not empty; refusing to run");
      const cmd = buildCommand({ bin: o.bin, cwd, mcpConfigPath: ensureConfig(opts.tools), tools: opts.tools, model: o.model, maxTurns: opts.maxTurns });
      const r = await exec(cmd.bin, cmd.args, { cwd: cmd.cwd, env, input: `${system}\n\n${user}\n`, timeoutMs: opts.timeoutMs });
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
      if (doc.is_error === true || (typeof doc.subtype === "string" && doc.subtype.startsWith("error") && doc.subtype !== "error_max_turns")) {
        if (LIMIT_RE.test(resultText + r.stderr)) throw new ClientError("usage-limit", resultText.slice(0, 200) || "usage limit reached");
        throw new ClientError("client", `Claude Code reported an error: ${(resultText || String(doc.subtype ?? "unknown")).slice(0, 200)}`);
      }
      const u = doc.usage && typeof doc.usage === "object" ? doc.usage : {};
      const usage: Record<string, number> = {};
      for (const k of ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]) if (typeof u[k] === "number") usage[k] = u[k];
      const structured = doc.structured_output && typeof doc.structured_output === "object" ? doc.structured_output : null;
      return {
        reply: structured ?? (resultText || null),
        turns: typeof doc.num_turns === "number" ? doc.num_turns : 0,
        toolCalls: null,
        usage,
        ...(typeof doc.total_cost_usd === "number" ? { costUsd: doc.total_cost_usd } : {}),
      };
    },
  };
}
