// `npm run doctor [-- --json] [--data <dir>] [--deep] [--online] [--embed-url U --embed-model M] [--llm-url U] [--claude-bin P]`
// Checks this machine for what the pipeline needs and names anything missing, with what to do about it.
// Offline by default: the only network traffic is to addresses you give (--embed-url, --llm-url, or the
// DEZEIGNER_EMBED_URL / DEZEIGNER_LLM_URL variables), and with --online one robots.txt request per collector source.
// Exit code 1 if any check fails, 0 otherwise. Never prints a secret: key variables are reported as set or not set.
// Nothing here has been run on a Mac yet; the macOS file-system checks are tested against sample output only.
import { fileURLToPath } from "node:url";
import {
  checkBundle, checkClaudeBilling, checkClaudeCode, checkCollector, checkDatabase, checkDataFolder, checkDependencies, checkEmbedding,
  checkFileSystem, checkFreeSpace, checkFts5, checkKernel, checkLocalModel, checkLocation, checkNode, checkPython, checkResources, resolveDataDir,
} from "./doctor/checks";
import { realProbes } from "./doctor/probes";
import type { CheckResult, Options, Probes } from "./doctor/types";

export type { CheckResult, Options, Probes } from "./doctor/types";

const USAGE = `usage: npm run doctor -- [--json] [--data <dir>] [--deep] [--online]
         [--embed-url <url> [--embed-model <name>]] [--llm-url <url>] [--claude-bin <path>]
  --data         data folder (default: DEZEIGNER_DATA, else ./data)
  --deep         also check the bundle's vector file against its recorded hash (reads the whole file)
  --online       also ask each collector source's first host for robots.txt
  --json         print the checks as JSON
  Exit code 1 if any check fails.`;

const VALUE_FLAGS: Record<string, keyof Options> = { "--data": "data", "--embed-url": "embedUrl", "--embed-model": "embedModel", "--llm-url": "llmUrl", "--claude-bin": "claudeBin" };

export function parseArgs(argv: string[]): { options: Options; json: boolean; help: boolean } {
  const options: Options = { deep: false, online: false };
  let json = false, help = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.indexOf("=");
    const flag = eq > 0 ? a.slice(0, eq) : a;
    if (flag === "--json") json = true;
    else if (flag === "--deep") options.deep = true;
    else if (flag === "--online") options.online = true;
    else if (flag === "--help" || flag === "-h") help = true;
    else if (VALUE_FLAGS[flag]) {
      const v = eq > 0 ? a.slice(eq + 1) : argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`${flag} needs a value`);
      (options as unknown as Record<string, string>)[VALUE_FLAGS[flag]] = v;
    } else throw new Error(`unknown argument "${a}"`);
  }
  return { options, json, help };
}

export async function runChecks(p: Probes, o: Options): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  const { dir, isDefault } = resolveDataDir(p, o);
  out.push(await checkNode(p));
  out.push(await checkFts5(p));
  const deps = checkDependencies(p);
  out.push(deps);
  out.push(await checkKernel(p, deps));
  out.push(checkDataFolder(p, dir));
  out.push(await checkFreeSpace(p, dir));
  out.push(checkLocation(p, dir, isDefault));
  out.push(await checkFileSystem(p, dir));
  out.push(...(await checkCollector(p, dir, o.online)));
  out.push(await checkEmbedding(p, o));
  out.push(await checkClaudeCode(p, o));
  out.push(checkClaudeBilling(p));
  out.push(await checkLocalModel(p, o));
  let sqlite: typeof import("node:sqlite") | null = null;
  try {
    sqlite = await p.loadSqlite();
  } catch {
    /* the node check already says so */
  }
  out.push(checkDatabase(p, dir, sqlite));
  out.push(checkBundle(p, dir, o.deep));
  out.push(checkResources(p));
  out.push(await checkPython(p));
  return out;
}

export function formatText(checks: CheckResult[]): string[] {
  const lines: string[] = [];
  for (const c of checks) {
    lines.push(`${c.status.toUpperCase().padEnd(7)} ${c.name.padEnd(28)} ${c.detail}`);
    if (c.status !== "ok" && c.remedy) lines.push(`${"".padEnd(8)}-> ${c.remedy}`);
  }
  const n = (s: string) => checks.filter((c) => c.status === s).length;
  lines.push(`${checks.length} checks: ${n("ok")} ok, ${n("warn")} warnings, ${n("fail")} failed, ${n("skipped")} skipped`);
  return lines;
}

export const exitCodeOf = (checks: CheckResult[]): number => (checks.some((c) => c.status === "fail") ? 1 : 0);

export async function main(argv: string[], log: (s: string) => void = console.log, probes?: Probes): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    log(`${(e as Error).message}\n${USAGE}`);
    return 1;
  }
  if (parsed.help) {
    log(USAGE);
    return 0;
  }
  const checks = await runChecks(probes ?? realProbes(), parsed.options);
  if (parsed.json) log(JSON.stringify({ checks, failed: checks.filter((c) => c.status === "fail").length }, null, 2));
  else for (const l of formatText(checks)) log(l);
  return exitCodeOf(checks);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // node:sqlite prints an experimental-feature warning; it would sit above every report.
  process.removeAllListeners("warning");
  process.on("warning", (w) => {
    if (!/SQLite/.test(w.message)) console.error(`${w.name}: ${w.message}`);
  });
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    },
  );
}
