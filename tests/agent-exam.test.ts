// The agent exam: the frozen set, the leak guard, grading, the three clients against stubs, resume and the summary.
// No network and no real login: Claude Code is a stub script, the two API clients talk to local stub servers.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main, parseArgs } from "../benchmark/agent";
import { anthropicExamClient } from "../benchmark/exam/clients/anthropic";
import { OPTIONAL_FLAGS, parseHelpFlags, requiredFlags, ALLOWED_TOOLS, BUILTIN_DISALLOWED, DISALLOWED_TOOLS, buildCommand, childEnv, claudeCodeExamClient, insideRepo, mcpConfig } from "../benchmark/exam/clients/claude-code";
import { openaiExamClient } from "../benchmark/exam/clients/openai";
import { ClientError } from "../benchmark/exam/clients/types";
import { REPO_ROOT, buildExam, drift, freeze, readFrozen, type ExamItem } from "../benchmark/exam/exam";
import { gradeReply } from "../benchmark/exam/grade";
import { loadProblems } from "../benchmark/runner";
import { createHash } from "node:crypto";
import { parseReply, systemPrompt, userPrompt } from "../benchmark/exam/prompt";
import { runExam } from "../benchmark/exam/run";
import { FAVOURABLE_NOTE, isFinished, resultFile, readResults, summary, type ResultLine } from "../benchmark/exam/results";
import { EXAM_TOOLS, ToolRunner } from "../benchmark/exam/tools";

const root = mkdtempSync(join(tmpdir(), "agent-exam-test-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const exam = buildExam();
const byId = new Map(exam.map((i) => [i.id, i]));
const correct = (item: ExamItem) => item.problem.asks.map((a) => ({ quantity: a.quantity, value: a.answer, unit: a.unit }));
const replyFor = (id: string, mutate?: (a: { quantity: string; value: number; unit: string }) => unknown) =>
  JSON.stringify({ answers: correct(byId.get(id)!).map((a) => (mutate ? mutate(a) : a)), note: "stub" });
const idOf = (text: string) => exam.find((i) => text.includes(i.shown.statement))?.id ?? "";
const say = (lines: string[]) => (l: string) => void lines.push(l);

// ---- the stub standing in for the Claude Code executable ----------------------------------------------
const stubPath = join(root, "stub-claude.mjs");
const answersPath = join(root, "answers.json");
const stubLog = join(root, "stub-log.jsonl");
const FLAGS = ["--print", "--output-format", "--json-schema", "--max-turns", "--model", "--mcp-config", "--strict-mcp-config", "--allowedTools", "--disallowedTools"];
writeFileSync(
  stubPath,
  `#!/usr/bin/env node
import { appendFileSync, readFileSync, readdirSync } from "node:fs";
const STATEMENTS = ${JSON.stringify(exam.map((i) => [i.id, i.shown.statement]))};
const a = process.argv.slice(2);
const mode = process.env.STUB_MODE || "ok";
if (a.includes("--version")) { console.log("9.9.9 (stub)"); process.exit(0); }
if (a.includes("--help")) {
  if (process.env.STUB_HELP_FILE) { process.stdout.write(readFileSync(process.env.STUB_HELP_FILE, "utf8")); process.exit(0); }
  const flags = ${JSON.stringify(FLAGS)}.filter((f) => f !== process.env.STUB_MISSING);
  console.log("Usage: claude [options]\\nOptions:\\n" + flags.map((f) => "  " + f + " <value>  stub").join("\\n"));
  process.exit(0);
}
const prompt = readFileSync(0, "utf8");
const id = STATEMENTS.find(([, st]) => prompt.includes(st))?.[0];
appendFileSync(process.env.STUB_LOG, JSON.stringify({ id, args: a, cwd: process.cwd(), entries: readdirSync(process.cwd()), hasKey: "ANTHROPIC_API_KEY" in process.env, hasToken: "ANTHROPIC_AUTH_TOKEN" in process.env }) + "\\n");
const answers = JSON.parse(readFileSync(process.env.STUB_ANSWERS, "utf8"))[id] || [];
const out = (o) => console.log(JSON.stringify({ type: "result", ...(process.env.STUB_MODEL ? { model: process.env.STUB_MODEL } : {}), subtype: "success", is_error: false, num_turns: 3, total_cost_usd: 0.01, usage: { input_tokens: 10, output_tokens: 5 }, ...o }));
if (mode === "hang") { setTimeout(() => {}, 20000); }
else if (mode === "malformed") console.log("{not json");
else if (mode === "limit") out({ is_error: true, subtype: "error_during_execution", result: "5-hour usage limit reached. Resets at 3pm." });
else if (mode === "maxturns") out({ subtype: "error_max_turns", is_error: process.env.STUB_ISERR === "1", result: "" });
else if (mode === "noanswer") out({ structured_output: { answers: [], note: "" }, result: "" });
else if (mode === "wrongvalue") out({ structured_output: { answers: answers.map((x) => ({ ...x, value: x.value * 3 + 1 })), note: "" }, result: "" });
else if (mode === "wrongunit") out({ structured_output: { answers: answers.map((x) => ({ ...x, unit: x.unit === "s" ? "kg" : "s" })), note: "" }, result: "" });
else if (mode === "text") out({ result: JSON.stringify({ answers, note: "in text" }) });
else out({ structured_output: { answers, note: "" }, result: "" });
`,
);
chmodSync(stubPath, 0o755);
writeFileSync(answersPath, JSON.stringify(Object.fromEntries(exam.map((i) => [i.id, correct(i)]))));
const stubEnv = (mode: string, extra: Record<string, string> = {}) => ({ ...process.env, STUB_MODE: mode, STUB_ANSWERS: answersPath, STUB_LOG: stubLog, ...extra }) as Record<string, string>;
const stubLines = () => (existsSync(stubLog) ? readFileSync(stubLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const resetLog = () => rmSync(stubLog, { force: true });

describe("the frozen exam", () => {
  it("is built from published, passing, non-suspect problems and matches benchmark/exam/frozen-exam.json", () => {
    expect(exam.length).toBeGreaterThan(30);
    for (const i of exam) {
      expect(i.problem.keyOrigin).toBe("published");
      expect(i.problem.keySuspect).toBeUndefined();
    }
    expect(drift(exam, readFrozen())).toEqual([]);
    expect(readFrozen()!.setSha256).toBe(freeze(exam).setSha256);
  });
  it("reports drift when a problem is added, removed or changed", () => {
    const f = freeze(exam);
    expect(drift(exam.slice(1), f)[0]).toMatch(/no longer in the exam|added|changed/);
    expect(drift(exam, { ...f, items: f.items.slice(1) })[0]).toMatch(/added to the bank/);
    expect(drift([{ ...exam[0], sha256: "x" }, ...exam.slice(1)], f)[0]).toMatch(/changed/);
    expect(drift(exam, null)[0]).toMatch(/missing/);
  });
  it("never puts the id, source, notes or solver name in what the model sees", () => {
    for (const i of exam) {
      const text = systemPrompt(true) + systemPrompt(false) + userPrompt(i.shown);
      const p = i.problem;
      const secrets = [p.id, p.source.id, p.source.locator, p.solver?.fn, ...(p.notes ? p.notes.split(/(?<=[.;])\s+/).filter((x) => x.length > 12) : [])].filter(Boolean) as string[];
      for (const sct of secrets) expect(text, `${i.id}: ${sct}`).not.toContain(sct);
    }
  });
  it("hashes the user prompt text exactly", () => {
    for (const i of exam) expect(i.sha256).toBe(createHash("sha256").update(userPrompt(i.shown)).digest("hex"));
  });
  it("shows the model only the statement, givens with units and the asks' names and units", () => {
    for (const i of exam) {
      expect(Object.keys(i.shown).sort()).toEqual(["asks", "givens", "statement"]);
      for (const a of i.shown.asks) expect(Object.keys(a).sort()).toEqual(["quantity", "unit"]);
      const text = userPrompt(i.shown);
      for (const word of ["tolerance", "solver", "keySuspect", i.problem.source.url]) expect(text).not.toContain(word);
    }
  });
});

describe("keys are unreachable for claude-code", () => {
  const cmd = buildCommand({ bin: "claude", cwd: join(tmpdir(), "x"), mcpConfigPath: "/tmp/mcp.json", tools: true, model: "sonnet", maxTurns: 7, listed: new Set(["--max-turns"]) });
  const arg = (flag: string) => cmd.args[cmd.args.indexOf(flag) + 1];
  it("allows exactly the eight tools, in the project server's namespace", () => {
    const allowed = arg("--allowedTools").split(",");
    expect(allowed).toEqual(EXAM_TOOLS.map((t) => `mcp__dezeigner__${t}`));
    expect(allowed).toEqual(ALLOWED_TOOLS);
    expect(allowed.length).toBe(8);
    for (const w of ["bench_run", "part_review", "kb_search", "kb_rules", "kb_stats"]) expect(allowed.join()).not.toContain(w);
  });
  it("allows no file, shell, search, web or agent tool and disallows them by name", () => {
    const allowed = arg("--allowedTools").split(",");
    const disallowed = arg("--disallowedTools").split(",");
    for (const t of ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "WebFetch", "WebSearch", "NotebookEdit", "Task"]) {
      expect(allowed).not.toContain(t);
      expect(disallowed).toContain(t);
    }
    for (const t of BUILTIN_DISALLOWED) expect(allowed).not.toContain(t);
    expect(disallowed).toEqual(DISALLOWED_TOOLS);
    expect(allowed.every((t) => t.startsWith("mcp__dezeigner__"))).toBe(true);
    expect(cmd.args).toContain("--strict-mcp-config");
  });
  it("runs in a folder outside the repository, and the prompt is not on the command line", () => {
    expect(insideRepo(cmd.cwd)).toBe(false);
    expect(insideRepo(join(REPO_ROOT, "benchmark"))).toBe(true);
    expect(insideRepo(REPO_ROOT)).toBe(true);
    expect(cmd.args.join(" ")).not.toContain("statement");
  });
  it("starts the project's server by absolute path", () => {
    const c = mcpConfig(REPO_ROOT) as any;
    const s = c.mcpServers.dezeigner;
    expect(s.command.startsWith("/")).toBe(true);
    expect(s.args.every((x: string) => x.startsWith("/") || x.startsWith("--"))).toBe(true);
    expect(s.args.some((x: string) => x.endsWith("server/mcp/server.ts"))).toBe(true);
  });
  it("a no-tools command has no MCP configuration and still disallows the built-ins", () => {
    const c = buildCommand({ bin: "claude", cwd: "/x", mcpConfigPath: "/tmp/empty.json", tools: false, maxTurns: 3, listed: new Set() });
    expect(c.args).toContain("--mcp-config");
    expect(c.args).toContain("--strict-mcp-config");
    expect(mcpConfig(REPO_ROOT, undefined, false)).toEqual({ mcpServers: {} });
    expect(c.args).not.toContain("--allowedTools");
    expect(c.args).toContain("--disallowedTools");
  });
  it("the spawned process sees an empty temporary working folder and no API key variables", async () => {
    resetLog();
    const lines: string[] = [];
    const client = claudeCodeExamClient({ bin: stubPath, env: stubEnv("ok", { ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "t" }), say: say(lines) });
    try {
      await client.preflight!({ tools: true });
      await client.run("sys", userPrompt(exam[0].shown), { tools: true, maxTurns: 5, timeoutMs: 30_000 });
    } finally {
      client.dispose();
    }
    const [l] = stubLines();
    expect(insideRepo(l.cwd)).toBe(false);
    expect(l.entries).toEqual([]);
    expect(l.hasKey).toBe(false);
    expect(l.hasToken).toBe(false);
    expect(l.args).toContain("--strict-mcp-config");
    expect(lines.filter((x) => x.includes("subscription login")).length).toBe(1);
    expect(childEnv({ ANTHROPIC_API_KEY: "k", A: "b" }).env).toEqual({ A: "b" });
  });
});

describe("claude-code against the help text of version 2.1.347", () => {
  const HELP = join(__dirname, "fixtures", "claude-help-2.1.347.txt");
  const OLD_HELP = join(root, "help-old.txt");
  writeFileSync(OLD_HELP, "Options:\n" + [...FLAGS, "--max-turns"].map((f) => `  ${f} <v>  x`).join("\n") + "\n");
  const first = exam[0];
  async function runOnce(helpFile: string, opts: Record<string, unknown> = {}, tools = true) {
    resetLog();
    const lines: string[] = [];
    const client = claudeCodeExamClient({ bin: stubPath, env: stubEnv("ok", { STUB_HELP_FILE: helpFile }), say: say(lines), ...opts });
    try {
      await client.preflight!({ tools });
      const r = await client.run("SYSTEM TEXT", userPrompt(first.shown), { tools, maxTurns: 5, timeoutMs: 30_000 });
      return { lines, r, log: stubLines()[0] };
    } finally {
      client.dispose();
    }
  }
  it("lists the flags the client needs, and --max-turns is not among them", () => {
    const listed = parseHelpFlags(readFileSync(HELP, "utf8"));
    for (const f of requiredFlags(true, true)) expect(listed.has(f), f).toBe(true);
    expect(listed.has("--max-turns")).toBe(false);
    for (const f of OPTIONAL_FLAGS.filter((x) => x !== "--max-turns")) expect(listed.has(f), f).toBe(true);
    expect(requiredFlags(true, true)).not.toContain("--max-turns");
  });
  it("passes the preflight, omits --max-turns and uses --tools \"\", --permission-prompts none, --system-prompt and --no-session-persistence", async () => {
    const { log, lines, r } = await runOnce(HELP);
    const a: string[] = log.args;
    expect(a).not.toContain("--max-turns");
    expect(a[a.indexOf("--tools") + 1]).toBe("");
    expect(a[a.indexOf("--permission-prompts") + 1]).toBe("none");
    expect(a).toContain("--no-session-persistence");
    expect(a.some((x) => x.startsWith("--system-prompt=SYSTEM TEXT"))).toBe(true);
    expect(a).not.toContain("--bare");
    expect(a).not.toContain("--fallback-model");
    expect(a).not.toContain("--setting-sources");
    expect(lines.join("\n")).toMatch(/optional flags in use: .*--tools.*not listed by this version: --max-turns/);
    expect(r.meta).toMatchObject({ turnCap: false, systemPrompt: "flag" });
  });
  it("sends only the problem on stdin with --system-prompt, and the system text on stdin with --default-system-prompt", async () => {
    const dflt = await runOnce(HELP, { defaultSystemPrompt: true });
    expect(dflt.log.args.some((x: string) => x.startsWith("--system-prompt"))).toBe(false);
    expect(dflt.r.meta?.systemPrompt).toBe("stdin");
    const iso = await runOnce(HELP, { isolateSettings: true });
    const a: string[] = iso.log.args;
    expect(a[a.indexOf("--setting-sources") + 1]).toBe("project,local");
  });
  it("a system prompt that starts with a dash stays one --system-prompt= argument", () => {
    const c = buildCommand({ bin: "c", cwd: "/x", mcpConfigPath: "/m", tools: false, maxTurns: 1, listed: new Set(["--system-prompt"]), systemPrompt: "--print --bare" });
    expect(c.args).toContain("--system-prompt=--print --bare");
    expect(c.args).not.toContain("--bare");
  });
  it("without --tools and with --max-turns listed it passes the turn cap and the name denylist only", async () => {
    const { log, r } = await runOnce(OLD_HELP);
    const a: string[] = log.args;
    expect(a[a.indexOf("--max-turns") + 1]).toBe("5");
    for (const f of ["--tools", "--permission-prompts", "--no-session-persistence"]) expect(a).not.toContain(f);
    expect(a.some((x) => x.startsWith("--system-prompt"))).toBe(false);
    expect(a).toContain("--disallowedTools");
    expect(r.meta).toMatchObject({ turnCap: true, systemPrompt: "stdin" });
  });
  it("refuses a result from another model than the one asked for", async () => {
    resetLog();
    const client = claudeCodeExamClient({ bin: stubPath, model: "opus", env: stubEnv("ok", { STUB_HELP_FILE: HELP, STUB_MODEL: "claude-haiku-5-5" }) });
    try {
      await expect(client.run("s", userPrompt(first.shown), { tools: true, maxTurns: 3, timeoutMs: 30_000 })).rejects.toMatchObject({ kind: "client", message: expect.stringMatching(/not graded/) });
    } finally {
      client.dispose();
    }
  });
  it("--isolate-settings is refused when --setting-sources is not listed", async () => {
    const client = claudeCodeExamClient({ bin: stubPath, isolateSettings: true, env: stubEnv("ok", { STUB_HELP_FILE: OLD_HELP }) });
    try {
      await expect(client.preflight!({ tools: true })).rejects.toThrow(/--setting-sources/);
    } finally {
      client.dispose();
    }
  });
});

describe("tools offered", () => {
  it("are the eight, and bench_run, part_review and the kb tools are refused", async () => {
    const r = new ToolRunner();
    expect(r.definitions.map((d) => d.name)).toEqual([...EXAM_TOOLS]);
    for (const n of ["bench_run", "part_review", "kb_search", "kb_rules", "kb_stats", "nothing"]) {
      const x = await r.call(n, {});
      expect(x.isError, n).toBe(true);
    }
    const u = await r.call("unit_convert", { value: 1, from: "in", to: "mm" });
    expect(u.isError).toBe(false);
    expect(JSON.parse(u.text).value ?? u.text).toBeTruthy();
  });
});

describe("parsing and grading", () => {
  const item = exam.find((i) => i.problem.asks.length === 1 && i.problem.asks[0].unit === "mm") ?? exam.find((i) => i.problem.asks.length === 1)!;
  const ask = item.problem.asks[0];
  const reply = (value: unknown, unit: string) => parseReply(JSON.stringify({ answers: [{ quantity: ask.quantity, value, unit }], note: "" }));
  it("parses plain, fenced and prose-wrapped JSON and refuses the rest", () => {
    const o = JSON.stringify({ answers: [{ quantity: "q", value: 1, unit: "mm" }], note: "n" });
    expect(parseReply(o)!.answers[0].value).toBe(1);
    expect(parseReply("```json\n" + o + "\n```")!.answers[0].unit).toBe("mm");
    expect(parseReply("Here you go: " + o + " done")!.note).toBe("n");
    expect(parseReply("no json at all")).toBeNull();
    expect(parseReply('{"answers":"x"}')).toBeNull();
    expect(parseReply("x".repeat(30_000))).toBeNull();
    expect(parseReply({ answers: [{ quantity: "q", value: "12 mm", unit: "mm" }] })!.answers[0].value).toBeNull();
    expect(parseReply({ answers: new Array(100).fill({ quantity: "q", value: 1, unit: "mm" }) })).toBeNull();
  });
  it("passes the key, converts the model's unit and labels the misses", () => {
    expect(gradeReply(item.problem, reply(ask.answer, ask.unit))[0].label).toBe("pass");
    if (ask.unit === "mm") {
      expect(gradeReply(item.problem, reply(ask.answer / 1000, "m"))[0].label).toBe("pass");
      expect(gradeReply(item.problem, reply(ask.answer / 25.4, "in"))[0].label).toBe("pass");
    }
    expect(gradeReply(item.problem, reply(ask.answer * 1.5 + 1, ask.unit))[0].label).toBe("wrong value");
    expect(gradeReply(item.problem, reply(ask.answer, ask.unit === "s" ? "kg" : "s"))[0].label).toBe("unit");
    expect(gradeReply(item.problem, reply(ask.answer, "furlongs"))[0].label).toBe("unit");
    expect(gradeReply(item.problem, reply("a lot", ask.unit))[0].label).toBe("no answer");
    expect(gradeReply(item.problem, reply(null, ask.unit))[0].label).toBe("no answer");
    expect(gradeReply(item.problem, parseReply('{"answers":[],"note":"I am sure I am right"}'))[0].label).toBe("no answer");
    expect(gradeReply(item.problem, null)[0].label).toBe("no answer");
  });
  it("matches answers to asks by name and grades every ask of a multi-ask problem", () => {
    const multi = exam.find((i) => i.problem.asks.length > 1)!;
    const asks = multi.problem.asks;
    const swapped = parseReply({ answers: [...correct(multi)].reverse() })!;
    expect(gradeReply(multi.problem, swapped).every((g) => g.label === "pass")).toBe(true);
    const half = parseReply({ answers: [correct(multi)[0]] })!;
    const g = gradeReply(multi.problem, half);
    expect(g.length).toBe(asks.length);
    expect(g[0].label).toBe("pass");
    expect(g[1].label).toBe("no answer");
  });
});

describe("claude-code client against the stub", () => {
  const two = exam.slice(0, 2);
  async function runMode(mode: string, timeoutMs = 30_000) {
    resetLog();
    const out = mkdtempSync(join(root, "out-"));
    const client = claudeCodeExamClient({ bin: stubPath, env: stubEnv(mode) });
    const lines: string[] = [];
    try {
      const o = await runExam({ client, items: two, mode: "tools", out, resume: false, maxTurns: 5, timeoutMs, say: say(lines) });
      return { o, lines, rows: [...readResults(o.file).values()] };
    } finally {
      client.dispose();
    }
  }
  it("scores a correct answer, structured or in text", async () => {
    for (const mode of ["ok", "text"]) {
      const { rows } = await runMode(mode);
      expect(rows.map((r) => r.pass)).toEqual([true, true]);
      expect(rows[0].turns).toBe(3);
      expect(rows[0].costUsd).toBe(0.01);
      expect(rows[0].client).toBe("claude-code");
    }
  });
  it("labels a wrong value, a wrong unit, no answer, a time-out and malformed output", async () => {
    const miss = async (mode: string, t?: number) => (await runMode(mode, t)).rows.map((r) => r.miss);
    expect(await miss("wrongvalue")).toEqual(["wrong value", "wrong value"]);
    expect(await miss("wrongunit")).toEqual(["unit", "unit"]);
    expect(await miss("noanswer")).toEqual(["no answer", "no answer"]);
    expect(await miss("malformed")).toEqual(["client error", "client error"]);
    expect(await miss("hang", 400)).toEqual(["time-out", "time-out"]);
  });
  it("stops cleanly on a usage limit, writes nothing for that problem and says how to resume", async () => {
    const { o, lines, rows } = await runMode("limit");
    expect(o.stoppedBy).toMatch(/usage limit/);
    expect(rows).toEqual([]);
    expect(lines.join("\n")).toMatch(/--resume/);
  });
  it("stops the whole run with the flag named when --help lacks one", async () => {
    resetLog();
    const lines: string[] = [];
    const out = join(root, "out-missing");
    const code = await main(["--client", "claude-code", "--claude-bin", stubPath, "--out", out, "--limit", "1"], { say: say(lines), env: stubEnv("ok", { STUB_MISSING: "--json-schema" }) });
    expect(code).toBe(1);
    expect(lines.join("\n")).toContain("--json-schema");
    expect(stubLines()).toEqual([]);
    expect(existsSync(out) ? readdirSync(out) : []).toEqual([]);
  });
  it("runs through the command, resumes without repeating finished problems and prints the table", async () => {
    resetLog();
    const out = join(root, "out-main");
    const lines: string[] = [];
    const env = stubEnv("ok", { ANTHROPIC_API_KEY: "dummy" });
    expect(await main(["--client", "claude-code", "--claude-bin", stubPath, "--out", out, "--limit", "2"], { say: say(lines), env })).toBe(0);
    expect(stubLines().length).toBe(2);
    expect(lines.join("\n")).toContain("removed for the child process");
    expect(lines.join("\n")).toMatch(/Section\s+Problems\s+Passed/);
    const lines2: string[] = [];
    expect(await main(["--client", "claude-code", "--claude-bin", stubPath, "--out", out, "--limit", "3", "--resume"], { say: say(lines2), env })).toBe(0);
    const ran = stubLines().map((l) => l.id);
    expect(ran.length).toBe(3);
    expect(new Set(ran).size).toBe(3);
    const file = resultFile(out, "claude-code", "default", "tools");
    expect(readFileSync(file, "utf8").trim().split("\n").length).toBe(3);
    // a no-tools run into the same folder adds the other mode to the table
    const lines3: string[] = [];
    expect(await main(["--client", "claude-code", "--claude-bin", stubPath, "--out", out, "--limit", "2", "--no-tools"], { say: say(lines3), env })).toBe(0);
    expect(lines3.join("\n")).toMatch(/default \/ tools/);
    expect(lines3.join("\n")).toMatch(/passed with tools/);
    const noTools = stubLines().slice(-2);
    for (const l of noTools) {
      expect(l.args).toContain("--strict-mcp-config");
      expect(l.args).not.toContain("--allowedTools");
    }
  });
  it("exits 2 with a resume hint when a usage limit stops the run", async () => {
    const lines: string[] = [];
    const code = await main(["--client", "claude-code", "--claude-bin", stubPath, "--out", join(root, "out-limit"), "--limit", "2"], { say: say(lines), env: stubEnv("limit") });
    expect(code).toBe(2);
    expect(lines.join("\n")).toContain("--resume");
  });
});

// ---- local stub servers for the API clients -----------------------------------------------------------
function serve(handler: (body: any, req: IncomingMessage, n: number) => { status?: number; body?: unknown; headers?: Record<string, string> }) {
  const seen: any[] = [];
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url, auth: req.headers.authorization, apiKey: req.headers["x-api-key"], body });
      const r = handler(body, req, seen.length);
      res.writeHead(r.status ?? 200, { "content-type": "application/json", ...(r.headers ?? {}) });
      res.end(JSON.stringify(r.body ?? {}));
    });
  });
  return new Promise<{ url: string; seen: any[]; close: () => void }>((ok) => server.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => server.close() })));
}

describe("anthropic client against a stub server", () => {
  const item = exam[0];
  it("runs the tool loop: one tool call, then the answer", async () => {
    const srv = await serve((body, _r, n) => {
      const msgs = body.messages as any[];
      if (n === 1)
        return { body: { id: "m1", type: "message", role: "assistant", model: body.model, content: [{ type: "tool_use", id: "tu_1", name: "unit_convert", input: { value: 1, from: "in", to: "mm" } }], stop_reason: "tool_use", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 4 } } };
      const id = idOf(msgs[0].content);
      return { body: { id: "m2", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: replyFor(id) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 20, output_tokens: 6 } } };
    });
    try {
      const client = anthropicExamClient({ baseUrl: srv.url, env: { ANTHROPIC_API_KEY: "stub-key" }, runner: new ToolRunner(), maxRetries: 0 });
      const out = mkdtempSync(join(root, "a-"));
      const o = await runExam({ client, items: [item], mode: "tools", out, resume: false, maxTurns: 5, timeoutMs: 20_000, say: () => undefined });
      const [r] = [...readResults(o.file).values()];
      expect(r.pass).toBe(true);
      expect(r.toolCalls).toEqual(["unit_convert"]);
      expect(r.turns).toBe(2);
      expect(r.usage).toMatchObject({ input_tokens: 30, output_tokens: 10 });
      expect(srv.seen[0].url).toBe("/v1/messages");
      expect(JSON.stringify([srv.seen[0].apiKey, srv.seen[0].auth])).toContain("stub-key");
      expect(srv.seen[0].body.tools.map((t: any) => t.name)).toEqual([...EXAM_TOOLS]);
      const second = srv.seen[1].body.messages;
      expect(second[second.length - 1].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "tu_1" });
      expect(JSON.stringify(srv.seen)).not.toContain("expected");
    } finally {
      srv.close();
    }
  });
  it("sends no tools in the no-tools mode, maps 429 to a usage-limit stop and a missing key to an error", async () => {
    const srv = await serve((body) => ({ body: { id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: replyFor(idOf(body.messages[0].content)) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }));
    const limited = await serve(() => ({ status: 429, body: { type: "error", error: { type: "rate_limit_error", message: "slow down" } } }));
    try {
      const client = anthropicExamClient({ baseUrl: srv.url, env: { ANTHROPIC_API_KEY: "k" }, runner: new ToolRunner(), maxRetries: 0 });
      const r = await client.run("s", userPrompt(item.shown), { tools: false, maxTurns: 3, timeoutMs: 20_000 });
      expect(r.toolCalls).toEqual([]);
      expect(srv.seen[0].body.tools).toBeUndefined();
      const lim = anthropicExamClient({ baseUrl: limited.url, env: { ANTHROPIC_API_KEY: "k" }, runner: new ToolRunner(), maxRetries: 0 });
      const lines: string[] = [];
      const o = await runExam({ client: lim, items: [item], mode: "tools", out: mkdtempSync(join(root, "al-")), resume: false, maxTurns: 3, timeoutMs: 20_000, say: say(lines) });
      expect(o.stoppedBy).toBeTruthy();
      expect(lines.join("\n")).toContain("--resume");
      expect(() => anthropicExamClient({ env: {}, runner: new ToolRunner() })).toThrow(/ANTHROPIC_API_KEY/);
    } finally {
      srv.close();
      limited.close();
    }
  });
  it("runs through the command with a base address override", async () => {
    const srv = await serve((body) => ({ body: { id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: replyFor(idOf(body.messages[0].content)) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }));
    try {
      const lines: string[] = [];
      const code = await main(["--client", "anthropic", "--base-url", srv.url, "--limit", "2", "--out", join(root, "out-anth"), "--no-tools"], { say: say(lines), env: { ANTHROPIC_API_KEY: "k" } });
      expect(code).toBe(0);
      expect(lines.join("\n")).toMatch(/anthropic \/ claude-opus-5-5 \/ no-tools/);
      expect(srv.seen.length).toBe(2);
    } finally {
      srv.close();
    }
  });
});

describe("openai-compatible client against a stub server", () => {
  const item = exam[0];
  const chat = (message: unknown) => ({ body: { choices: [{ index: 0, message, finish_reason: "stop" }], usage: { prompt_tokens: 7, completion_tokens: 3 } } });
  it("runs the tool loop with function tools", async () => {
    const srv = await serve((body, _r, n) => {
      if (n === 1) return chat({ role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "unit_convert", arguments: '{"value":1,"from":"in","to":"mm"}' } }] });
      return chat({ role: "assistant", content: replyFor(idOf(body.messages[1].content)) });
    });
    try {
      const client = openaiExamClient({ baseUrl: srv.url + "/v1/", model: "local-model", runner: new ToolRunner(), env: {} });
      const out = mkdtempSync(join(root, "o-"));
      const o = await runExam({ client, items: [item], mode: "tools", out, resume: false, maxTurns: 5, timeoutMs: 20_000, say: () => undefined });
      const [r] = [...readResults(o.file).values()];
      expect(r.pass).toBe(true);
      expect(r.toolCalls).toEqual(["unit_convert"]);
      expect(srv.seen[0].url).toBe("/v1/chat/completions");
      expect(srv.seen[0].auth).toBeUndefined();
      expect(srv.seen[0].body.tools.map((t: any) => t.function.name)).toEqual([...EXAM_TOOLS]);
      const last = srv.seen[1].body.messages.at(-1);
      expect(last).toMatchObject({ role: "tool", tool_call_id: "c1" });
      expect(last.content).toContain("25.4");
    } finally {
      srv.close();
    }
  });
  it("answers a bad tool-call argument string with a tool error to the model, not a crash", async () => {
    const srv = await serve((body, _r, n) =>
      n === 1 ? chat({ role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "bench_run", arguments: "{oops" } }] }) : chat({ role: "assistant", content: replyFor(idOf(body.messages[1].content)) }),
    );
    try {
      const client = openaiExamClient({ baseUrl: srv.url, model: "m", runner: new ToolRunner(), env: {} });
      const r = await client.run("s", userPrompt(item.shown), { tools: true, maxTurns: 4, timeoutMs: 20_000 });
      expect(r.toolCalls).toEqual(["bench_run"]);
      expect(srv.seen[1].body.messages.at(-1).content).toMatch(/not valid JSON/);
    } finally {
      srv.close();
    }
  });
  it("refuses redirects, maps 429 to a usage limit and sends the key only to a safe address", async () => {
    const redirect = await serve(() => ({ status: 302, headers: { location: "http://127.0.0.1:1/elsewhere" } }));
    const limited = await serve(() => ({ status: 429, body: {} }));
    try {
      const mk = (url: string) => openaiExamClient({ baseUrl: url, model: "m", runner: new ToolRunner(), env: {} });
      await expect(mk(redirect.url).run("s", "u", { tools: false, maxTurns: 2, timeoutMs: 5000 })).rejects.toMatchObject({ kind: "client", message: expect.stringMatching(/redirect/) });
      await expect(mk(limited.url).run("s", "u", { tools: false, maxTurns: 2, timeoutMs: 5000 })).rejects.toMatchObject({ kind: "usage-limit" });
      expect(() => openaiExamClient({ baseUrl: "http://example.com/v1", model: "m", apiKeyEnv: "K", env: { K: "secret" }, runner: new ToolRunner() })).toThrow(ClientError);
      expect(() => openaiExamClient({ baseUrl: "https://example.com/v1", model: "m", apiKeyEnv: "K", env: { K: "secret" }, runner: new ToolRunner() })).not.toThrow();
      expect(() => openaiExamClient({ baseUrl: "http://localhost:11434/v1", model: "m", apiKeyEnv: "K", env: { K: "secret" }, runner: new ToolRunner() })).not.toThrow();
      expect(() => openaiExamClient({ baseUrl: "http://localhost:1/v1", model: "m", apiKeyEnv: "UNSET", env: {}, runner: new ToolRunner() })).toThrow(/UNSET/);
    } finally {
      redirect.close();
      limited.close();
    }
  });
  it("sends the key from the named variable as a bearer token", async () => {
    const srv = await serve((body) => chat({ role: "assistant", content: replyFor(idOf(body.messages[1].content)) }));
    try {
      const client = openaiExamClient({ baseUrl: srv.url, model: "m", apiKeyEnv: "MY_KEY", env: { MY_KEY: "abc" }, runner: new ToolRunner() });
      await client.run("s", userPrompt(item.shown), { tools: false, maxTurns: 2, timeoutMs: 5000 });
      expect(srv.seen[0].auth).toBe("Bearer abc");
      expect(srv.seen[0].body.tools).toBeUndefined();
    } finally {
      srv.close();
    }
  });
});

describe("arguments and the summary table", () => {
  it("parses the documented flags and rejects the rest", () => {
    const a = parseArgs(["--client", "openai", "--model", "m", "--no-tools", "--limit", "3", "--section", "II", "--problem", "a,b", "--max-turns", "4", "--out", "x", "--resume"]);
    expect(a).toMatchObject({ client: "openai", model: "m", noTools: true, limit: 3, section: "II", problems: ["a", "b"], maxTurns: 4, out: "x", resume: true });
    expect(() => parseArgs(["--bogus"])).toThrow(/unknown/);
    expect(() => parseArgs(["--limit", "0"])).toThrow();
    expect(() => parseArgs(["--model"])).toThrow(/value/);
  });
  it("prints a table per section with misses by label, and the other mode when present", () => {
    const dir = mkdtempSync(join(root, "sum-"));
    const line = (id: string, section: string, mode: "tools" | "no-tools", pass: boolean, miss?: ResultLine["miss"]): string =>
      JSON.stringify({ id, section, mode, client: "c", model: "m", answers: null, grades: [{ quantity: "q", label: pass ? "pass" : "wrong value", actual: null, error: null }], pass, miss, turns: 1, toolCalls: [], ms: 1, at: "t" });
    mkdirSync(dir, { recursive: true });
    writeFileSync(resultFile(dir, "c", "m", "tools"), [line("a", "I", "tools", true), line("b", "II", "tools", false, "unit"), line("c", "II", "tools", false, "time-out"), line("d", "II", "tools", true)].join("\n") + "\n");
    writeFileSync(resultFile(dir, "c", "m", "no-tools"), [line("a", "I", "no-tools", false, "wrong value"), line("b", "II", "no-tools", false, "no answer")].join("\n") + "\n");
    const s = summary(dir, "c", "m", "tools", {});
    expect(s).toMatch(/c \/ m \/ tools/);
    expect(s).toMatch(/c \/ m \/ no-tools/);
    expect(s).toMatch(/II\s+3\s+1\s+0\s+1\s+0\s+0\s+1\s+0/);
    expect(s).toMatch(/Total\s+4\s+2/);
    expect(s).toMatch(/On the 2 problems run in both modes: 1 passed with tools, 0 without/);
  });
  it("skips a half-written last line when reading results", () => {
    const f = join(root, "cut.jsonl");
    writeFileSync(f, JSON.stringify({ id: "a", grades: [] }) + '\n{"id":"b","gra');
    expect([...readResults(f).keys()]).toEqual(["a"]);
  });
});

// ---- fix round: temperature differences, final-answer parsing, tolerance edge, stale lines, refusals, held-out ----

const tempItem = exam.find((i) => i.id === "2002-hw2-thermal-gradient-cantilever");
describe("temperature-difference asks", () => {
  const p = { ...exam[0].problem, asks: [{ quantity: "dT", unit: "delta_K", answer: 92.6, tolerance: 0.02 }] } as any;
  const g = (value: number, unit: string) => gradeReply(p, parseReply({ answers: [{ quantity: "dT", value, unit }] }))[0];
  it("reads K, degC and degF as differences on the same scale", () => {
    for (const [v, u] of [[92.6, "K"], [92.6, "degC"], [166.68, "degF"], [166.68, "delta_degF"], [92.6, "delta_degC"], [92.6, "C"], [166.68, "F"]] as [number, string][]) expect(g(v, u).label, `${v} ${u}`).toBe("pass");
    expect(g(365.75, "K").label).toBe("wrong value");
    expect(g(92.6, "degF").label).toBe("wrong value");
  });
  it("records the unit as given and as read, and never reads an absolute ask as a difference", () => {
    expect(g(92.6, "degC")).toMatchObject({ unitGiven: "degC", unitRead: "delta_degC" });
    const abs = { ...p, asks: [{ quantity: "T", unit: "degC", answer: 92.6, tolerance: 0.02 }] };
    expect(gradeReply(abs, parseReply({ answers: [{ quantity: "T", value: 92.6, unit: "delta_degC" }] }))[0].label).toBe("unit");
  });
  it("is fixed for the real exam item", () => {
    if (!tempItem) return;
    const asks = tempItem.problem.asks;
    const r = parseReply({ answers: asks.map((a) => ({ quantity: a.quantity, value: a.answer, unit: "K" })) });
    expect(gradeReply(tempItem.problem, r).map((x) => x.label)).toEqual(asks.map(() => "pass"));
  });
});

describe("the last answer counts, and numbers are read strictly", () => {
  const p = { ...exam[0].problem, asks: [{ quantity: "q", unit: "mm", answer: 4, tolerance: 0.02 }] } as any;
  const J = (value: unknown) => JSON.stringify({ answers: [{ quantity: "q", value, unit: "mm" }], note: "" });
  const label = (text: string) => gradeReply(p, parseReply(text))[0].label;
  const M = (o: string) => "FINAL ANSWER\n" + o;
  it("takes the LAST answer object after the last marker (ruling 10: a later correction replaces an earlier object)", () => {
    expect(label("Draft:\n```json\n" + J(1) + "\n```\n" + M(J(4)))).toBe("pass");
    expect(label(M(J(1)) + "\nCorrected.\n" + M(J(4)))).toBe("pass");
    // ruling 10: what follows the answer and names the ask is the answer; before, the first object won
    expect(label(M(J(4)) + '\nFor example the format is ' + J(1))).toBe("wrong value");
    expect(label(M("```json\n" + J(4) + "\n```"))).toBe("pass");
    expect(parseReply(M(J(4)))!.marker).toBe(true);
    expect(label("FINAL ANSWER\nnot json")).toBe("no answer");
  });
  it("without a marker, conflicting candidates are no answer with the reason, and agreeing or single ones are graded", () => {
    const g = (t: string) => gradeReply(p, parseReply(t))[0];
    expect(g("Draft:\n```json\n" + J(1) + "\n```\nFinal:\n" + J(4))).toMatchObject({ label: "no answer", reason: "more than one answer" });
    expect(g(J(4) + "\n" + J(1))).toMatchObject({ label: "no answer", reason: "more than one answer" });
    expect(g(J(4) + "\nagain " + J(4.01))).toMatchObject({ label: "pass" });
    expect(g(J(4))).toMatchObject({ label: "pass" });
    expect(parseReply(J(4))!.marker).toBe(false);
    // only one candidate holds the asked quantity
    const other = JSON.stringify({ answers: [{ quantity: "other", value: 9, unit: "mm" }], note: "" });
    expect(g(J(4) + "\n" + other).label).toBe("pass");
  });
  it("is not confused by an inch mark or stray quotes in the prose before the answer", () => {
    expect(label('The 2" shaft carries 5" of load. ' + J(4))).toBe("pass");
    expect(label('A 2" shaft.\n' + M(J(4)))).toBe("pass");
  });
  it("a quantity given twice with different values is no answer for that quantity", () => {
    const twice = (v1: number, v2: number) => JSON.stringify({ answers: [{ quantity: "q", value: v1, unit: "mm" }, { quantity: "q", value: v2, unit: "mm" }], note: "" });
    expect(gradeReply(p, parseReply(twice(1, 4)))[0]).toMatchObject({ label: "no answer", reason: "conflicting values" });
    expect(gradeReply(p, parseReply(twice(4, 1)))[0]).toMatchObject({ label: "no answer", reason: "conflicting values" });
    expect(gradeReply(p, parseReply(twice(4, 4)))[0].label).toBe("pass");
  });
  it("searches the last 20000 characters of a long reply", () => {
    expect(label("x".repeat(50_000) + J(4))).toBe("pass");
    expect(parseReply("x".repeat(50_000))).toBeNull();
  });
  it("accepts a whole-string decimal with leniency recorded, and nothing else", () => {
    const r = parseReply(J("4.0"))!;
    expect(r.lenient).toEqual(["numeric-string"]);
    expect(r.answers[0]).toMatchObject({ value: 4, lenient: "numeric-string" });
    expect(label(J("1.3 mm"))).toBe("no answer");
    expect(label(J(" 4 "))).toBe("pass");
    expect(parseReply(J("1.3333 "))!.lenient).toEqual(["numeric-string"]);
    for (const bad of ["", "0x10", "1e", "Infinity", "NaN", "4,5", "1/2", "--4"]) expect(label(J(bad)), bad).toBe("no answer");
    expect(parseReply(J("-1.5e3"))!.answers[0].value).toBe(-1500);
    expect(parseReply(J(4))!.lenient).toEqual([]);
  });
});

describe("tolerance edge", () => {
  it("passes exactly at key x (1 +/- tolerance) and fails 1e-6 outside", () => {
    for (const p of exam.slice(0, 20).map((i) => ({ ...i.problem, asks: [i.problem.asks[0]] }))) {
      const a = p.asks[0];
      const at = (v: number) => gradeReply(p as any, parseReply({ answers: [{ quantity: a.quantity, value: v, unit: a.unit }] }))[0].label;
      expect(at(a.answer * (1 + a.tolerance))).toBe("pass");
      expect(at(a.answer * (1 - a.tolerance))).toBe("pass");
      if (a.answer !== 0) {
        expect(at(a.answer * (1 + a.tolerance * (1 + 1e-6)))).toBe("wrong value");
        expect(at(a.answer * (1 - a.tolerance * (1 + 1e-6)))).toBe("wrong value");
      }
    }
    const p = { ...exam[0].problem, asks: [{ quantity: "q", unit: "mm", answer: 0.07, tolerance: 0.1 }] } as any;
    for (const v of [0.07 * 1.1, 0.07 * 0.9]) expect(gradeReply(p, parseReply({ answers: [{ quantity: "q", value: v, unit: "mm" }] }))[0].label).toBe("pass");
  });
});

describe("stale result lines", () => {
  const item = exam[0];
  const okClient = (name = "c"): any => ({
    name: "anthropic", model: name,
    async run() { return { reply: replyFor(item.id), turns: 1, toolCalls: [] }; },
  });
  it("--resume runs a line again when its hash differs or is missing, and the summary leaves such lines out", async () => {
    const out = mkdtempSync(join(root, "stale-"));
    const file = resultFile(out, "anthropic", "stale", "tools");
    const base = { id: item.id, section: item.section, mode: "tools", client: "anthropic", model: "stale", answers: null, grades: [{ quantity: "q", label: "pass", actual: null, error: null }], pass: true, turns: 1, toolCalls: [], ms: 1, at: "t" };
    expect(isFinished({ ...base, sha256: item.sha256 } as any, item.sha256)).toBe(true);
    expect(isFinished({ ...base, sha256: "old" } as any, item.sha256)).toBe(false);
    expect(isFinished(base as any, item.sha256)).toBe(false);
    for (const sha of ["old", undefined]) {
      rmSync(file, { force: true });
      writeFileSync(file, JSON.stringify({ ...base, sha256: sha }) + "\n");
      const s = summary(out, "anthropic", "stale", "tools", { frozen: new Map([[item.id, item.sha256]]) });
      expect(s).toMatch(/1 result line\(s\) left out/);
      const o = await runExam({ client: okClient("stale"), items: [item], mode: "tools", out, resume: true, maxTurns: 3, timeoutMs: 5000, say: () => undefined });
      expect(o.skipped).toBe(0);
      expect(o.completed).toBe(1);
      expect(readResults(file).get(item.id)!.sha256).toBe(item.sha256);
    }
    const o2 = await runExam({ client: okClient("stale"), items: [item], mode: "tools", out, resume: true, maxTurns: 3, timeoutMs: 5000, say: () => undefined });
    expect(o2.skipped).toBe(1);
    expect(summary(out, "anthropic", "stale", "tools", { frozen: new Map([[item.id, item.sha256]]) })).not.toMatch(/left out/);
  });
});

describe("refusals, cut-off replies and turn limits", () => {
  const item = exam[0];
  const mk = (noAnswer: "refusal" | "cut off" | "turn limit"): any => ({ name: "openai", model: "na-" + noAnswer, async run() { return { reply: replyFor(item.id), noAnswer, turns: 1, toolCalls: [] }; } });
  it("is a graded miss labelled no answer with the reason, not retried by --resume", async () => {
    for (const reason of ["refusal", "cut off", "turn limit"] as const) {
      const out = mkdtempSync(join(root, "na-"));
      const client = mk(reason);
      const o = await runExam({ client, items: [item], mode: "tools", out, resume: false, maxTurns: 3, timeoutMs: 5000, say: () => undefined });
      const r = readResults(o.file).get(item.id)!;
      expect(r).toMatchObject({ pass: false, miss: "no answer", reason });
      expect(r.error).toBeUndefined();
      expect(r.answers).toBeNull();
      const again = await runExam({ client, items: [item], mode: "tools", out, resume: true, maxTurns: 3, timeoutMs: 5000, say: () => undefined });
      expect(again.skipped).toBe(1);
      expect(summary(out, "openai", client.model, "tools", {})).toContain(`${reason} 1`);
    }
  });
  it("anthropic: refusal, max_tokens and the context-window stop are no answer", async () => {
    for (const [stop, reason] of [["refusal", "refusal"], ["max_tokens", "cut off"], ["model_context_window_exceeded", "cut off"]] as const) {
      const srv = await serve((body) => ({ body: { id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: replyFor(item.id) }], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }));
      try {
        const client = anthropicExamClient({ baseUrl: srv.url, env: { ANTHROPIC_API_KEY: "k" }, runner: new ToolRunner(), maxRetries: 0 });
        const r = await client.run("s", userPrompt(item.shown), { tools: false, maxTurns: 3, timeoutMs: 20_000 });
        expect(r.noAnswer).toBe(reason);
        expect(r.reply).toBeNull();
      } finally {
        srv.close();
      }
    }
  });
  it("openai: finish_reason length is cut off, content_filter or a refusal field is a refusal", async () => {
    for (const [finish, extra, reason] of [["length", {}, "cut off"], ["content_filter", {}, "refusal"], ["stop", { refusal: "I can't" }, "refusal"]] as const) {
      const srv = await serve(() => ({ body: { choices: [{ index: 0, message: { role: "assistant", content: replyFor(item.id), ...extra }, finish_reason: finish }] } }));
      try {
        const client = openaiExamClient({ baseUrl: srv.url, model: "m", runner: new ToolRunner(), env: {} });
        expect((await client.run("s", "u", { tools: false, maxTurns: 3, timeoutMs: 5000 })).noAnswer).toBe(reason);
      } finally {
        srv.close();
      }
    }
  });
  it("claude-code: error_max_turns is a turn limit with or without is_error", async () => {
    for (const isErr of ["0", "1"]) {
      const client = claudeCodeExamClient({ bin: stubPath, env: stubEnv("maxturns", { STUB_ISERR: isErr }) });
      try {
        const r = await client.run("s", userPrompt(item.shown), { tools: true, maxTurns: 3, timeoutMs: 30_000 });
        expect(r.noAnswer).toBe("turn limit");
      } finally {
        client.dispose();
      }
    }
  });
});

describe("wording", () => {
  it("says next to the figure that it is an upper bound on a favourable set", () => {
    expect(FAVOURABLE_NOTE).toMatch(/upper bound on a favourable set, not an estimate for unseen problems/);
    const readme = readFileSync(join(REPO_ROOT, "benchmark/exam/README.md"), "utf8");
    expect(readme).toMatch(/upper bound on a favourable set/);
    expect(readme).not.toMatch(/meaningful figure/);
  });
});

describe("held-out set", () => {
  const hroot = mkdtempSync(join(root, "ho-"));
  const mkProblem = (id: string, statement: string, answer: number) => ({
    id, topic: "II.G", statement,
    source: { id: "src-" + id, title: "t", url: "https://ocw.mit.edu/x", license: "l", locator: "loc" },
    givens: { L: { value: 100, unit: "mm" } },
    asks: [{ quantity: "length", unit: "mm", answer, tolerance: 0.02 }],
  });
  const answersBy = new Map<string, number>([["Find twice the length alpha.", 200], ["Find three times the length beta.", 300]]);
  const heldClient = (): any => ({
    name: "anthropic", model: "held",
    async run(_s: string, u: string) {
      const [st, v] = [...answersBy].find(([k]) => u.includes(k))!;
      void st;
      return { reply: JSON.stringify({ answers: [{ quantity: "length", value: v, unit: "mm" }], note: "" }), turns: 1, toolCalls: [] };
    },
  });
  it("with no benchmark/heldout the command says so and exits 1", async () => {
    const lines: string[] = [];
    expect(await main(["--set", "heldout", "--client", "anthropic"], { say: say(lines), env: {}, root: hroot })).toBe(1);
    expect(lines.join("\n")).toMatch(/held-out set has no problems yet/);
    expect(await main(["--set", "heldout", "--freeze-exam"], { say: () => undefined, env: {}, root: hroot })).toBe(1);
  });
  it("loads published keys without a solver, freezes, runs, names the files by set and reports the sets separately", async () => {
    mkdirSync(join(hroot, "benchmark", "heldout"), { recursive: true });
    writeFileSync(join(hroot, "benchmark", "heldout", "a.json"), JSON.stringify(mkProblem("h-alpha", "Find twice the length alpha.", 200)));
    writeFileSync(join(hroot, "benchmark", "heldout", "b.json"), JSON.stringify(mkProblem("h-beta", "Find three times the length beta.", 300)));
    writeFileSync(join(hroot, "benchmark", "heldout", "c.json"), JSON.stringify({ ...mkProblem("h-gamma", "Suspect.", 1), keySuspect: { reason: "x" } }));
    writeFileSync(join(hroot, "benchmark", "heldout", "d.json"), JSON.stringify({ ...mkProblem("h-delta", "Plan.", 1), keyOrigin: "plan-reference" }));
    const items = buildExam(hroot, "heldout");
    expect(items.map((i) => i.id)).toEqual(["h-alpha", "h-beta"]);
    const lines: string[] = [];
    const run = (extra: string[]) => main(["--set", "heldout", "--client", "anthropic", "--out", join(hroot, "out"), ...extra], { say: say(lines), env: {}, root: hroot, makeClient: heldClient });
    expect(await run([])).toBe(1); // not frozen yet
    expect(await main(["--set", "heldout", "--freeze-exam"], { say: say(lines), env: {}, root: hroot })).toBe(0);
    expect(existsSync(join(hroot, "benchmark", "exam", "frozen-heldout.json"))).toBe(true);
    expect(readFrozen(join(hroot, "benchmark", "exam", "frozen-heldout.json"))!.count).toBe(2);
    expect(drift(items, readFrozen(join(hroot, "benchmark", "exam", "frozen-heldout.json")))).toEqual([]);
    lines.length = 0;
    expect(await run(["--no-tools"])).toBe(0);
    const files = readdirSync(join(hroot, "out"));
    expect(files).toEqual(["anthropic__held__no-tools__heldout.jsonl"]);
    const txt = lines.join("\n");
    expect(txt).toContain("== heldout set ==");
    expect(txt).not.toContain("== frozen set ==");
    expect(txt).toMatch(/Total\s+2\s+2/);
    const row = readResults(join(hroot, "out", files[0])).get("h-alpha")!;
    expect(row).toMatchObject({ set: "heldout", pass: true, sha256: items[0].sha256 });
  });
  it("--set accepts only frozen or heldout", () => {
    expect(parseArgs(["--set", "heldout"]).set).toBe("heldout");
    expect(parseArgs([]).set).toBe("frozen");
    expect(() => parseArgs(["--set", "all"])).toThrow(/frozen or heldout/);
  });
  it("summary never pools the two sets", () => {
    const dir = mkdtempSync(join(root, "pool-"));
    const line = (id: string, set: string, pass: boolean) => JSON.stringify({ id, set, section: "II", mode: "tools", client: "c", model: "m", answers: null, grades: [], pass, turns: 1, toolCalls: [], ms: 1, at: "t" });
    writeFileSync(resultFile(dir, "c", "m", "tools", "frozen"), line("a", "frozen", true) + "\n");
    writeFileSync(resultFile(dir, "c", "m", "tools", "heldout"), line("h", "heldout", false) + "\n");
    const s = summary(dir, "c", "m", "tools", {});
    expect(s.indexOf("== frozen set ==")).toBeLessThan(s.indexOf("== heldout set =="));
    expect(s.match(/Total\s+1\s+1/)).toBeTruthy();
    expect(s.match(/Total\s+1\s+0/)).toBeTruthy();
  });
});

describe("unit spellings", () => {
  const mk = (unit: string, answer: number) => ({ ...exam[0].problem, asks: [{ quantity: "q", unit, answer, tolerance: 0.02 }] }) as any;
  const label = (askUnit: string, answer: number, value: number, unit: string) => gradeReply(mk(askUnit, answer), parseReply({ answers: [{ quantity: "q", value, unit }] }))[0].label;
  it("reads each spelling as the unit it stands for", () => {
    for (const u of ["N·m", "N⋅m", "N*m", "N×m", "Nm", "N m", "N.m"]) expect(label("N.m", 10, 10, u), u).toBe("pass");
    expect(label("N.m", 10, 0.01, "kN.m")).toBe("pass");
    expect(label("N.m", 10, 0.01, "kNm")).toBe("pass");
    expect(label("N.mm", 10, 0.01, "Nm")).toBe("pass");
    expect(label("degC", 20, 20, "°C")).toBe("pass");
    expect(label("degF", 68, 68, "°F")).toBe("pass");
    expect(label("degC", 20, 68, "°F")).toBe("pass");
    expect(label("um", 5, 5, "µm")).toBe("pass");
    expect(label("um", 5, 5, "μm")).toBe("pass");
    expect(label("mm2", 100, 100, "mm²")).toBe("pass");
    expect(label("mm2", 100, 100, "mm^2")).toBe("pass");
    expect(label("m2", 1, 1, "m^2")).toBe("pass");
    expect(label("m/s2", 9.81, 9.81, "m/s²")).toBe("pass");
    expect(label("1", 0.13, 13, "%")).toBe("pass");
    expect(label("1", 0.13, 13, "percent")).toBe("pass");
    expect(label("MPa.sqrt(m)", 30, 30, "MPa·m^0.5")).toBe("pass");
    expect(label("MPa.sqrt(m)", 30, 30, "MPa√m")).toBe("pass");
    expect(label("MPa.sqrt(m)", 30, 30, "MPa*sqrt(m)")).toBe("pass");
  });
  it("still fails a unit of another dimension, and records both spellings", () => {
    expect(label("N.m", 10, 10, "N/m")).toBe("unit");
    expect(label("mm2", 100, 100, "mm")).toBe("unit");
    expect(label("mm", 100, 100, "mm²")).toBe("unit");
    expect(label("delta_K", 92.6, 92.6, "K")).toBe("pass");
    expect(label("degC", 20, 20, "delta_degC")).toBe("unit");
    expect(label("N.m", 10, 10, "furlong·m")).toBe("unit");
    expect(gradeReply(mk("N.m", 10), parseReply({ answers: [{ quantity: "q", value: 10, unit: "N·m" }] }))[0]).toMatchObject({ unitGiven: "N·m", unitRead: "N.m" });
  });
});

describe("no marker: each ask is decided on its own", () => {
  const p = { ...exam[0].problem, asks: [{ quantity: "stress", unit: "MPa", answer: 100, tolerance: 0.02 }, { quantity: "moment", unit: "N.m", answer: 50, tolerance: 0.02 }] } as any;
  const O = (...a: [string, number, string][]) => JSON.stringify({ answers: a.map(([quantity, value, unit]) => ({ quantity, value, unit })), note: "n" });
  const labels = (text: string) => gradeReply(p, parseReply(text)).map((g) => g.label);
  const full = (s: number, m: number) => O(["stress", s, "MPa"], ["moment", m, "N.m"]);
  it("a later partial correction of one ask makes that ask no answer and leaves the other graded", () => {
    const g = gradeReply(p, parseReply(full(100, 50) + "\n" + O(["stress", 150, "MPa"])));
    expect(g.map((x) => x.label)).toEqual(["no answer", "pass"]);
    expect(g[0].reason).toBe("more than one answer");
  });
  it("the mirror: a wrong full answer, then a partial with the right value", () => {
    expect(labels(full(150, 50) + "\n" + O(["stress", 100, "MPa"]))).toEqual(["no answer", "pass"]);
    expect(labels(full(150, 60) + "\n" + O(["stress", 100, "MPa"]))).toEqual(["no answer", "wrong value"]);
  });
  it("two full candidates that agree pass, and two that differ in one ask only lose that ask", () => {
    expect(labels(full(100, 50) + "\n" + full(101, 50.5))).toEqual(["pass", "pass"]);
    expect(labels(full(100, 50) + "\n" + full(100, 80))).toEqual(["pass", "no answer"]);
  });
  it("a partial candidate that repeats the same value within tolerance passes", () => {
    expect(labels(full(100, 50) + "\n" + O(["stress", 101, "MPa"]))).toEqual(["pass", "pass"]);
  });
  it("one readable and one unit error for the same ask conflict; an ask no candidate names is no answer", () => {
    expect(gradeReply(p, parseReply(full(100, 50) + "\n" + O(["stress", 100, "mm"])))[0]).toMatchObject({ label: "no answer", reason: "more than one answer" });
    expect(labels(O(["stress", 100, "MPa"]) + "\n" + O(["stress", 100, "MPa"]))).toEqual(["pass", "no answer"]);
  });
  it("the marker path is unchanged: the object after the last marker alone counts", () => {
    expect(labels(full(150, 60) + "\nFINAL ANSWER\n" + full(100, 50))).toEqual(["pass", "pass"]);
  });
});

// ---- reply forms from two independent reviews ---------------------------------------------------------
describe("reply forms in common use", () => {
  const mk = (asks: { quantity: string; unit: string; answer: number }[]) => ({ ...exam[0].problem, asks: asks.map((a) => ({ ...a, tolerance: 0.02 })) }) as any;
  const gear = mk([{ quantity: "centre distance", unit: "in", answer: 0.625 }, { quantity: "tangential force", unit: "lbf", answer: 144 }, { quantity: "separation force", unit: "lbf", answer: 52.5 }]);
  const ratio = mk([{ quantity: "torque ratio", unit: "1", answer: 1.3333 }]);
  const frac = mk([{ quantity: "peak stress", unit: "MPa", answer: 555 }, { quantity: "fracture toughness", unit: "MPa.sqrt(m)", answer: 130 }]);
  const J = (o: unknown) => JSON.stringify(o);
  const G = (c = 0.625, wt = 144, wr = 52.5, u: string[] = ["in", "lbf", "lbf"]) =>
    J({ answers: [{ quantity: "centre distance", value: c, unit: u[0] }, { quantity: "tangential force", value: wt, unit: u[1] }, { quantity: "separation force", value: wr, unit: u[2] }], note: "n" });
  const R = (v: unknown, unit = "") => J({ answers: [{ quantity: "torque ratio", value: v, unit }], note: "n" });
  const F = (unit: string, k = 130, sUnit = "MPa") => J({ answers: [{ quantity: "peak stress", value: 555, unit: sUnit }, { quantity: "fracture toughness", value: k, unit }], note: "n" });
  const L = (p: any, text: string) => gradeReply(p, parseReply(text)).map((g) => g.label).join(" | ");
  const ALL = "pass | pass | pass";

  it("marker in any letter case, on a line of its own", () => {
    for (const m of ["FINAL ANSWER", "Final Answer", "final answer", "**Final Answer:**", "## final answer"]) expect(L(gear, `Work.\n${m}\n${G()}`), m).toBe(ALL);
    expect(parseReply(`Final answer\n${G()}`)!.marker).toBe(true);
  });
  it("a title-case marker inside a sentence is not a marker", () => {
    const wrong = G(0.7, 160, 60);
    expect(parseReply(`my Final Answer is below\n${wrong}\n${G()}`)!.marker).toBe(false);
    expect(L(gear, `my Final Answer is below\n${wrong}\n${G()}`)).toBe("no answer | no answer | no answer");
  });
  it("prose, LaTeX or a fence between the marker and the object", () => {
    expect(L(gear, `FINAL ANSWER\nwith $\\frac{2T}{d}$:\n${G()}`)).toBe(ALL);
    expect(L(gear, `FINAL ANSWER\nwith $\\left\\{ a \\right.$ and the set {x, y} and $\\frac{a}{b}$:\n\`\`\`json\n${G()}\n\`\`\``)).toBe(ALL);
    expect(L(gear, `FINAL ANSWER\nThe values are below.\n${G()}`)).toBe(ALL);
  });
  it("no JSON object after the marker is no answer", () => {
    expect(L(gear, `${G()}\nFINAL ANSWER\nsee the table: | q | v |`)).toBe("no answer | no answer | no answer");
    expect(L(gear, "FINAL ANSWER\n$\\frac{a}{b}$")).toBe("no answer | no answer | no answer");
  });
  it("false-pass guards around the marker", () => {
    expect(L(gear, `${G(0.7, 160, 60)}\nFINAL ANSWER\n${G()}`)).toBe(ALL);
    expect(L(gear, `${G()}\nFINAL ANSWER\n${G(0.7, 160, 60)}`)).toBe("wrong value | wrong value | wrong value");
    expect(L(gear, `FINAL ANSWER\nThe set {a, b} and $\\frac{1}{2}$ then\n${G()}`)).toBe(ALL);
    expect(L(gear, `FINAL ANSWER\n${J({ answers: [{ quantity: "other", value: 1, unit: "mm" }], note: "" })}\n${G()}`)).toBe(ALL);
    // ruling 10: the last object after the marker is the answer, whichever of the two is right
    expect(L(gear, `FINAL ANSWER\n${G()}\nand also ${G(0.7, 160, 60)}`)).toBe("wrong value | wrong value | wrong value");
    expect(L(gear, `FINAL ANSWER\n${G(0.7, 160, 60)}\n${G()}`)).toBe(ALL);
  });
  it("a trailing comma is read, a comment is not", () => {
    const withComma = G().replace('"note":"n"', '"note":"n",').replace(/\}\],/, "},],");
    expect(L(gear, `FINAL ANSWER\n${withComma}`)).toBe(ALL);
    expect(parseReply(`FINAL ANSWER\n${withComma}`)!.lenient).toContain("trailing-comma");
    expect(L(gear, `FINAL ANSWER\n${G().replace('"unit":"in"}', '"unit":"in"} // c\n')}`)).toBe("no answer | no answer | no answer");
    expect(L(gear, `${G().replace(/\}\],/, "},],")}`)).toBe(ALL);
  });
  it("inches and pounds", () => {
    expect(L(gear, G(0.625, 144, 52.5, ["inches", "lbf", "lbf"]))).toBe(ALL);
    expect(L(gear, G(0.625, 144, 52.5, ["inch", "lb", "lbs"]))).toBe(ALL);
    // lb is read as lbf only where lbf is expected
    expect(L(mk([{ quantity: "m", unit: "kg", answer: 10 }]), J({ answers: [{ quantity: "m", value: 10, unit: "lb" }] }))).toBe("unit");
    expect(L(mk([{ quantity: "m", unit: "lbm", answer: 10 }]), J({ answers: [{ quantity: "m", value: 10, unit: "lb" }] }))).toBe("unit");
    expect(L(gear, G(0.625, 144, 52.5, ["in", "kN", "lbf"]))).toBe("pass | wrong value | pass");
  });
  it("no unit: empty, dash, 1, dimensionless, unitless; only where none is expected", () => {
    for (const u of ["", "-", "1", "dimensionless", "unitless", "Dimensionless"]) expect(L(ratio, R(1.3333, u)), `[${u}]`).toBe("pass");
    expect(L(ratio, R(1.5, "dimensionless"))).toBe("wrong value");
    expect(L(mk([{ quantity: "m", unit: "mm", answer: 10 }]), J({ answers: [{ quantity: "m", value: 10, unit: "dimensionless" }] }))).toBe("unit");
    expect(L(mk([{ quantity: "m", unit: "mm", answer: 10 }]), J({ answers: [{ quantity: "m", value: 10, unit: "" }] }))).toBe("unit");
    expect(L(ratio, R("4/3"))).toBe("no answer");
  });
  it("fracture-toughness spellings", () => {
    for (const u of ["MPa√m", "MPa·m^0.5", "MPa m^1/2", "MPa·m^(1/2)", "MPa*m^0.5", "MPa sqrt(m)", "MPa m^(0.5)"]) expect(L(frac, F(u)), u).toBe("pass | pass");
    expect(L(frac, F("MPa m^1/2", 100))).toBe("pass | wrong value");
    expect(L(frac, F("MPa m"))).toBe("pass | unit");
    expect(L(frac, F("MPa√m", 130, "MPa m^1/2"))).toBe("unit | pass");
  });
  it("letter case of SI prefixes stays significant", () => {
    expect(L(frac, F("MPa√m", 130, "mpa"))).toBe("unit | pass");
    expect(L(mk([{ quantity: "l", unit: "mm", answer: 10 }]), J({ answers: [{ quantity: "l", value: 10, unit: "Mm" }] }))).toBe("unit");
    expect(L(mk([{ quantity: "l", unit: "mm", answer: 10 }]), J({ answers: [{ quantity: "l", value: 10, unit: "MM" }] }))).toBe("unit");
  });
  it("forms that stay no answer by design", () => {
    expect(L(gear, `| q | v |\n|---|---|\n| centre distance | 0.625 in |`)).toBe("no answer | no answer | no answer");
    expect(L(gear, "The centre distance is 0.625 in, Wt = 144 lbf and Wr = 52.5 lbf.")).toBe("no answer | no answer | no answer");
    expect(L(gear, G("0.625 in" as any, "144 lbf" as any, "52.5 lbf" as any))).toBe("no answer | no answer | no answer");
    expect(L(gear, "I can't help with that.")).toBe("no answer | no answer | no answer");
    expect(L(gear, `${G(0.6, 150, 50)}\nWait, recheck: ${G()}`)).toBe("no answer | no answer | no answer");
  });
});

// ---- ruling 10: the last object after the marker, ambiguity without one, and the spellings of a unit -------------
describe("the grader reads spellings and decides among several answers", () => {
  const P = Object.fromEntries(loadProblems([join(REPO_ROOT, "benchmark", "problems")], REPO_ROOT).filter((l) => l.problem).map((l) => [l.problem!.id, l.problem!]));
  const M = "FINAL ANSWER";
  const J = (answers: unknown[]) => JSON.stringify({ answers, note: "n" });
  const A = (quantity: string, value: unknown, unit: string) => ({ quantity, value, unit });
  const labelOf = (pid: string, reply: string, ask: string) => gradeReply(P[pid], parseReply(reply)).find((x) => x.quantity === ask)!;
  const SH = "1050-ps9-w10x60-shear-stress", NA = "shear stress at neutral axis", WF = "shear stress at web-flange junction";
  const both = (na: unknown, u: string) => [A(NA, na, u), A(WF, 1130.7, "psi")];

  it("takes the last answer object after the marker: a right object followed by a correction to a wrong value fails", () => {
    expect(labelOf(SH, `${M}\n${J(both(1277.3, "psi"))}`, NA).label).toBe("pass");
    expect(labelOf(SH, `${M}\n${J(both(1277.3, "psi"))}\nCorrection:\n${J(both(1900, "psi"))}`, NA).label).toBe("wrong value");
    expect(labelOf(SH, `${M}\n${J(both(1900, "psi"))}\nCorrection:\n${J(both(1277.3, "psi"))}`, NA).label).toBe("pass");
    // an example object that names no ask does not count as the last object
    expect(labelOf(SH, `${M}\n${J(both(1277.3, "psi"))}\nformat: ${J([A("x", 0, "psi")])}`, NA).label).toBe("pass");
  });
  it("without a marker, an ask with more than one candidate value fails as ambiguous, also under a near name", () => {
    const right = J(both(1277.3, "psi"));
    expect(labelOf(SH, `${right}\nor perhaps ${J([A(`${NA} (alt)`, 1900, "psi"), A(WF, 1130.7, "psi")])}`, NA)).toMatchObject({ label: "no answer", reason: "more than one answer" });
    expect(labelOf(SH, `${J(both(1900, "psi"))} or ${right}`, NA).label).toBe("no answer");
    expect(labelOf(SH, `${right} and again ${right}`, NA).label).toBe("pass");
  });
  it("reads lbf/in^2 and lb/in2 as psi, and a number with thousands separators", () => {
    for (const u of ["lbf/in^2", "lb/in2", "lbf/in2", "psi"]) expect(labelOf(SH, `${M}\n${J(both(1277.3, u))}`, NA).label, u).toBe("pass");
    expect(labelOf(SH, `${M}\n${J(both("1,277.3", "psi"))}`, NA).label).toBe("pass");
    expect(labelOf(SH, `${M}\n${J(both("1,2773", "psi"))}`, NA).label).toBe("no answer");
  });
  it("reads N-m, N m, N·m, ft-lb, lb·ft and ft·lbf for a torque, and N·m or ft-lbf for an energy; never J for a torque", () => {
    const gear = "2007-exam2a-gear-pair-px32";
    for (const u of ["N-m", "N m", "N·m"]) expect(labelOf(gear, `${M}\n${J([A("output torque", 5.4233, u)])}`, "output torque").label, u).toBe("pass");
    for (const u of ["ft-lb", "lb·ft", "ft·lbf", "ft-lbf", "lbf.ft"]) expect(labelOf(gear, `${M}\n${J([A("output torque", 4, u)])}`, "output torque").label, u).toBe("pass");
    expect(labelOf(gear, `${M}\n${J([A("output torque", 5.4233, "J")])}`, "output torque").label).toBe("unit");
    const tank = "2007-hw3-pneumatic-tank";
    for (const [v, u] of [[850, "N·m"], [0.85, "kJ"], [850, "J"]] as const) expect(labelOf(tank, `${M}\n${J([A("isothermal fill energy", v, u)])}`, "isothermal fill energy").label, u).toBe("pass");
    for (const u of ["lbs", "pounds", "lb", "lbf"]) expect(labelOf(tank, `${M}\n${J([A("piston force", 47, u)])}`, "piston force").label, u).toBe("pass");
  });
  it("reads radians, rad/sec, 1/s and, said so, Hz for an angular frequency (Hz is converted by 2 pi)", () => {
    const b = "2002-hw1-bacteria-cantilever";
    for (const [v, u] of [[185000, "rad/sec"], [185000, "1/s"], [185000, "rad/s"]] as const) expect(labelOf(b, `${M}\n${J([A("natural frequency", v, u), A("frequency shift", -3250, "rad/s")])}`, "natural frequency").label, u).toBe("pass");
    const hz = labelOf(b, `${M}\n${J([A("natural frequency", 29443.7, "Hz"), A("frequency shift", -3250, "rad/s")])}`, "natural frequency");
    expect(hz.label).toBe("pass");
    expect(hz.unitRead).toMatch(/Hz.*2 pi/);
    expect(labelOf(b, `${M}\n${J([A("natural frequency", 185000, "Hz"), A("frequency shift", -3250, "rad/s")])}`, "natural frequency").label).toBe("wrong value");
    expect(labelOf("1050-ps8-aluminium-shaft-twist", `${M}\n${J([A("angle of twist", 1.06, "radians"), A("max shear stress", 236, "MPa")])}`, "angle of twist").label).toBe("pass");
  });
  it("reads µN/µm for N/m and MN/m^(3/2) for MPa.sqrt(m), and still refuses a wrong prefix", () => {
    expect(labelOf("2002-hw1-afm-cantilever-stiffness", `${M}\n${J([A("stiffness", 0.11, "µN/µm")])}`, "stiffness").label).toBe("pass");
    expect(labelOf("2002-hw1-afm-cantilever-stiffness", `${M}\n${J([A("stiffness", 0.11, "mN/mm2")])}`, "stiffness").label).toBe("unit");
    expect(labelOf("2002-hw1-afm-cantilever-stiffness", `${M}\n${J([A("stiffness", 0.11, "N/m")])}`, "stiffness").label).toBe("pass");
    expect(labelOf("2002-hw1-afm-cantilever-stiffness", `${M}\n${J([A("stiffness", 0.0011, "N/m")])}`, "stiffness").label).toBe("wrong value");
    expect(labelOf("2002-quiz2-tank-fracture-toughness", `${M}\n${J([A("stress intensity at fracture", 161.3, "MN/m^(3/2)")])}`, "stress intensity at fracture").label).toBe("pass");
    expect(labelOf("2002-quiz2-tank-fracture-toughness", `${M}\n${J([A("stress intensity at fracture", 161.3, "MPa")])}`, "stress intensity at fracture").label).toBe("unit");
  });
});
