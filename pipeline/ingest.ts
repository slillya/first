// Ingestion CLI: turn what the collectors downloaded into database rows.
//   npm run ingest -- [--data <dir>] [--source <id>] [--limit N] [--force] [--dry-run] [--extract-rules [--model <m>]]
//                     [--max-model-mb N] [--max-triangles N] [--time-limit S] [--retry-errors]
// Reads <data>/manifest.jsonl and writes <data>/dezeigner.sqlite. Items already in the ledger are skipped
// (same sha256, handler and handler version) unless --force. A failed item is recorded and counted, and the run
// goes on: only a fatal error (no data folder, database cannot be opened) gives a non-zero exit.
import { existsSync } from "node:fs";
import path from "node:path";
import { dataRoot } from "./collect/store";
import { anthropicClient, type ModelClient } from "./extract-rules";
import { openBundleStore } from "./ingest/db";
import { type RunSummary, runIngest as run } from "./ingest/run";
import { DEFAULT_LIMITS, type IngestLimits } from "./ingest/types";

const BOOLEAN = new Set(["force", "dry-run", "extract-rules", "retry-errors", "help"]);

export interface Args {
  _: string[];
  [k: string]: string | boolean | string[];
}

export function parseArgs(argv: string[]): Args {
  const out: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      out._.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
    else if (BOOLEAN.has(a.slice(2)) || i + 1 >= argv.length || argv[i + 1].startsWith("--")) out[a.slice(2)] = true;
    else out[a.slice(2)] = argv[++i];
  }
  return out;
}

const USAGE = "usage: npm run ingest -- [--data <dir>] [--source <id>] [--limit N] [--force] [--dry-run] [--extract-rules] [--max-model-mb N] [--max-triangles N] [--time-limit S] [--retry-errors]";

export function formatSummary(s: RunSummary, dryRun: boolean): string[] {
  const lines: string[] = [];
  for (const [id, h] of Object.entries(s.handlers).sort()) {
    const counts = Object.entries(h.counts).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(", ");
    lines.push(
      `${id.padEnd(13)} items ${h.items}  ` + (dryRun ? `would process ${h.planned}  ` : `ok ${h.ok}  skipped ${h.skipped}  `) + `already done ${h.alreadyDone}` + (h.provenanceAdded ? ` (provenance added ${h.provenanceAdded})` : "") + (h.gaveUp ? `  gave up ${h.gaveUp}` : "") + (h.timedOut ? `  timed out or out of memory ${h.timedOut} (retry with --retry-errors or a larger --time-limit)` : "") + `  failed ${h.failed}` + (counts ? `  rows: ${counts}` : ""),
    );
  }
  if (!lines.length) lines.push("nothing to ingest");
  if (s.notStored) lines.push(`${s.notStored} manifest lines stored nothing (failed or refused fetches) and were ignored`);
  if (s.limitHit) lines.push("stopped at --limit");
  return lines;
}

export async function main(argv: string[], log: (s: string) => void = console.log, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const args = parseArgs(argv);
  if (args.help) {
    log(USAGE);
    return 0;
  }
  let kb: Awaited<ReturnType<typeof openBundleStore>> | null = null;
  try {
    const root = typeof args.data === "string" ? path.resolve(args.data) : dataRoot(env);
    if (!existsSync(root)) throw new Error(`the data folder ${root} does not exist (set DEZEIGNER_DATA or pass --data)`);
    const num = (k: string): number | undefined => {
      if (args[k] === undefined) return undefined;
      const n = Number(args[k]);
      if (!Number.isFinite(n) || n <= 0) throw new Error(`--${k} needs a positive number`);
      return n;
    };
    const limit = num("limit");
    const limits: Partial<IngestLimits> = {};
    if (num("max-model-mb")) limits.maxModelBytes = num("max-model-mb")! * 1024 * 1024;
    if (num("max-triangles")) limits.maxTriangles = num("max-triangles")!;
    if (num("time-limit")) limits.timeLimitMs = num("time-limit")! * 1000;
    const source = typeof args.source === "string" ? args.source : undefined;
    const dryRun = args["dry-run"] === true;

    let client: ModelClient | undefined;
    if (args["extract-rules"]) {
      try {
        client = anthropicClient({ model: typeof args.model === "string" ? args.model : undefined });
      } catch (e) {
        log(`warning: no model client is configured, so no candidate rules will be extracted (${(e as Error).message})`);
      }
    }

    const dbFile = path.join(root, "dezeigner.sqlite");
    // A dry run never creates the database: with none yet, it plans against an empty ledger.
    kb = await openBundleStore(dryRun && !existsSync(dbFile) ? ":memory:" : dbFile);
    log(`${dryRun ? "dry run on" : "ingesting"} ${root}${source ? ` (source ${source})` : ""}${limit ? `, limit ${limit}` : ""}`);
    const summary = await run({
      root,
      kb,
      source,
      limit,
      force: args.force === true,
      retryErrors: args["retry-errors"] === true,
      dryRun,
      extractRules: client,
      limits: { ...DEFAULT_LIMITS, ...limits },
      log: { info: log, warn: (m) => log(`warning: ${m}`) },
    });
    for (const l of formatSummary(summary, dryRun)) log(l);
    if (summary.failures.length) log(`${summary.failures.length} items failed and are recorded in the ledger (table ingested, status error). An item is tried again until it has failed 3 times, and after that only with --retry-errors`);
    return 0;
  } catch (e) {
    log(`Error: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    await kb?.db.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
