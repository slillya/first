// Collector CLI.
//   npm run collect -- list
//   npm run collect -- status [--data <dir>]
//   npm run collect -- all [--limit N] [--dry-run] [--data <dir>]
//   npm run collect -- doctor [--online] [--data <dir>]
//   npm run collect -- <source> [--limit N] [--dry-run] [--data <dir>]
// Common: --max-mb N caps each download. Source-specific flags: --only a,b and --accept-license
// (datasets); --models, --clone-depth N, --max-models N (open-hardware).
// Dry run does no network and writes nothing; it prints what would be fetched.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { runDoctor, printChecks } from "./doctor";
import { Fetcher } from "./fetcher";
import { consoleLogger, FatalRunError, loadSeeds, runConnector, summariseManifest } from "./runner";
import { dataRoot, Store } from "./store";
import { connectors, findConnector } from "./sources";
import type { Logger, Summary } from "./types";

export interface Args {
  _: string[];
  [k: string]: string | boolean | string[];
}

const BOOLEAN_FLAGS = new Set(["dry-run", "accept-license", "models", "help", "online"]);

export function parseArgs(argv: string[]): Args {
  const out: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
      else if (BOOLEAN_FLAGS.has(a.slice(2)) || i + 1 >= argv.length || argv[i + 1].startsWith("--")) out[a.slice(2)] = true;
      else out[a.slice(2)] = argv[++i];
    } else out._.push(a);
  }
  return out;
}

const USAGE = `usage:
  npm run collect -- list
  npm run collect -- status [--data <dir>]
  npm run collect -- all [--limit N] [--dry-run]
  npm run collect -- doctor [--online]
  npm run collect -- <source> [--limit N] [--dry-run] [--data <dir>]`;

export async function main(argv: string[], log: Logger = consoleLogger, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const args = parseArgs(argv);
  const cmd = args._[0];
  if (!cmd || args.help) {
    log.info(USAGE);
    return cmd || args.help ? 0 : 1;
  }
  const root = typeof args.data === "string" ? path.resolve(args.data) : dataRoot(env);

  if (cmd === "list") {
    for (const c of connectors) {
      const seeds = await loadSeeds(c);
      log.info(`${c.id.padEnd(16)} ${c.liveTested ? "live-tested " : "NOT tested  "} ${seeds.length} seeds  ${c.description}`);
      log.info(`${"".padEnd(16)} stands in for: ${c.standsInFor}`);
      log.info(`${"".padEnd(16)} license: ${c.licensePosition}`);
    }
    return 0;
  }

  if (cmd === "status") {
    const rows = summariseManifest(await new Store(root).readManifest());
    log.info(`data root: ${root}`);
    if (!rows.length) log.info("manifest is empty");
    for (const r of rows) {
      log.info(`${r.source.padEnd(16)} ok ${String(r.ok).padStart(5)}  failed ${String(r.failed).padStart(4)}  robots-refused ${String(r.disallowed).padStart(3)}  ${r.bytes} bytes  last ${r.last ?? "-"}`);
    }
    return 0;
  }

  if (cmd === "doctor") return printChecks(await runDoctor({ root, online: !!args.online, env }), log);

  if (cmd === "all") return runAll(args, root, log, env);

  const connector = findConnector(cmd);
  if (!connector) {
    log.error(`unknown source "${cmd}". Run "list" to see sources.`);
    return 1;
  }
  const limit = args.limit === undefined ? Infinity : Number(args.limit);
  if (!(limit >= 0)) {
    log.error("--limit needs a non-negative number");
    return 1;
  }
  const options = optionsOf(args);

  const store = new Store(root);
  let fetcher: Fetcher;
  try {
    fetcher = new Fetcher({ env });
  } catch (e) {
    log.error((e as Error).message);
    return 1;
  }
  log.info(`${connector.id} (${connector.liveTested ? "live-tested" : "NOT live-tested"}) -> ${root}${args["dry-run"] ? " [dry run]" : ""}`);
  let s: Summary;
  try {
    s = await runConnector(connector, { fetcher, store, limit, dryRun: !!args["dry-run"], log, options });
  } catch (e) {
    if (e instanceof FatalRunError) {
      log.error(e.message);
      return 1;
    }
    throw e;
  }
  for (const n of s.notes) log.info(`note: ${n}`);
  log.info(`done: fetched ${s.fetched}, skipped ${s.skipped}, planned ${s.planned}, failed ${s.failed}, refused ${s.refused}${s.limitHit ? " (limit reached)" : ""}`);
  return 0;
}

function optionsOf(args: Args): Record<string, string | boolean> {
  const options: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(args)) if (k !== "_" && typeof v !== "object") options[k] = v;
  return options;
}

/** Run every source that is not opt-in, one after another; a failing source does not stop the rest. */
async function runAll(args: Args, root: string, log: Logger, env: NodeJS.ProcessEnv): Promise<number> {
  const limit = args.limit === undefined ? Infinity : Number(args.limit);
  if (!(limit >= 0)) {
    log.error("--limit needs a non-negative number");
    return 1;
  }
  const store = new Store(root);
  let fetcher: Fetcher;
  try {
    fetcher = new Fetcher({ env });
  } catch (e) {
    log.error((e as Error).message);
    return 1;
  }
  const rows: Array<{ id: string; result: string; s?: Summary }> = [];
  for (const c of connectors) {
    if (c.optIn) {
      rows.push({ id: c.id, result: "skipped (opt-in: run it by name)" });
      continue;
    }
    log.info(`== ${c.id}`);
    try {
      const s = await runConnector(c, { fetcher, store, limit, dryRun: !!args["dry-run"], log, options: optionsOf(args) });
      rows.push({ id: c.id, result: "ok", s });
    } catch (e) {
      log.error(`${c.id} failed: ${(e as Error).message}`);
      rows.push({ id: c.id, result: `error: ${(e as Error).message}` });
      if (e instanceof FatalRunError) {
        rows.push({ id: "(rest)", result: "not run: stopped by a fatal error" });
        break;
      }
    }
  }
  log.info("");
  log.info(`${"source".padEnd(16)} ${"fetched".padStart(7)} ${"skipped".padStart(7)} ${"planned".padStart(7)} ${"failed".padStart(6)} ${"refused".padStart(7)}  result`);
  for (const r of rows) {
    const s = r.s;
    log.info(`${r.id.padEnd(16)} ${String(s?.fetched ?? "-").padStart(7)} ${String(s?.skipped ?? "-").padStart(7)} ${String(s?.planned ?? "-").padStart(7)} ${String(s?.failed ?? "-").padStart(6)} ${String(s?.refused ?? "-").padStart(7)}  ${r.result}${s?.limitHit ? " (limit reached)" : ""}`);
  }
  const notes = [...new Set(rows.flatMap((r) => r.s?.notes ?? []))];
  if (notes.length) {
    log.info("notes:");
    for (const n of notes) log.info(`  ${n}`);
  }
  return rows.some((r) => r.result.startsWith("error")) ? 1 : 0;
}

/** Node's fetch only honours HTTPS_PROXY when NODE_USE_ENV_PROXY=1 at start-up; re-launch once with it. */
function relaunchForProxy(): number | null {
  const proxied = process.env.HTTPS_PROXY || process.env.https_proxy;
  if (!proxied || process.env.NODE_USE_ENV_PROXY) return null;
  const r = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1", NODE_NO_WARNINGS: "1" } });
  return r.status ?? 1;
}

if (process.argv[1] && /collect[\\/]cli\.[tj]s$/.test(process.argv[1])) {
  const first = process.argv[2];
  const needsNetwork = first && first !== "list" && first !== "status" && first !== "inbox" && !process.argv.includes("--dry-run") && (first !== "doctor" || process.argv.includes("--online"));
  const code = needsNetwork ? relaunchForProxy() : null;
  if (code !== null) process.exit(code);
  main(process.argv.slice(2)).then(
    (c) => process.exit(c),
    (e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    },
  );
}
