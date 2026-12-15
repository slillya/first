// Ingestion run: read the collectors' manifest and send each stored item to the handler that matches it.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { KnowledgeStore } from "../../knowledge/store";
import { Store } from "../collect/store";
import { type ManifestEntry, SUCCESS } from "../collect/types";
import type { ModelClient } from "../extract-rules";
import { documentsHandler } from "./handlers/documents";
import { githubHandler } from "./handlers/github";
import { createModelsHandler, ModelAnalyzer, modelIdOf } from "./handlers/models";
import { nasaHandler } from "./handlers/nasa";
import { recallsHandler } from "./handlers/recalls";
import { createReposHandler } from "./handlers/repos";
import { stackexchangeHandler } from "./handlers/stackexchange";
import { wikipediaHandler } from "./handlers/wikipedia";
import { Ledger } from "./ledger";
import { type Counts, DEFAULT_LIMITS, type HandlerResult, type IngestContext, type IngestHandler, type IngestLimits, type Logger } from "./types";
import { addCounts, metaKind, metaStr } from "./util";

/** Handlers in matching order: the first one that matches an entry takes it. Documents come last, as the catch-all for text. */
export function defaultHandlers(analyzer: ModelAnalyzer = new ModelAnalyzer()): IngestHandler[] {
  return [createReposHandler(analyzer), createModelsHandler(analyzer), recallsHandler, wikipediaHandler, stackexchangeHandler, nasaHandler, githubHandler, documentsHandler];
}

export interface HandlerSummary {
  /** Items handed to this handler, including the ones already done. */
  items: number;
  ok: number;
  /** Deliberately skipped by the handler or the license gate. */
  skipped: number;
  /** Already in the ledger from an earlier run. */
  alreadyDone: number;
  failed: number;
  /** Dry run only: items that would be processed. */
  planned: number;
  counts: Counts;
}

export interface RunSummary {
  handlers: Record<string, HandlerSummary>;
  /** Manifest lines that stored nothing (failed or refused fetches). */
  notStored: number;
  limitHit: boolean;
  failures: Array<{ source: string; url: string; handler: string; error: string }>;
}

export interface RunOptions {
  root: string;
  kb: KnowledgeStore;
  source?: string;
  limit?: number;
  force?: boolean;
  dryRun?: boolean;
  extractRules?: ModelClient;
  limits?: Partial<IngestLimits>;
  handlers?: IngestHandler[];
  log?: Logger;
}

/** The handler used for items nothing matches, and for the license gate. Both write ledger rows only. */
export const NO_HANDLER = "none";
export const LICENSE_GATE = "license-gate";

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 500);

export async function runIngest(opts: RunOptions): Promise<RunSummary> {
  const log = opts.log ?? { info: () => {}, warn: () => {} };
  const store = new Store(opts.root);
  const manifest = await store.readManifest();
  const handlers = opts.handlers ?? defaultHandlers();
  const ledger = new Ledger(opts.kb.db);
  const force = opts.force ?? false;
  const dryRun = opts.dryRun ?? false;
  const limit = opts.limit ?? Infinity;

  // Downloaded models by repository file, so commits and bug reports can point at them.
  const modelIds = new Map<string, string>();
  const modelPaths = new Map<string, string[]>();
  for (const m of manifest) {
    if (metaKind(m) !== "model" || !m.sha256 || !SUCCESS(m.status)) continue;
    const [owner, repo, p] = [metaStr(m, "owner"), metaStr(m, "repo"), metaStr(m, "path")];
    if (!owner || !repo || !p) continue;
    modelIds.set(`${owner}/${repo}/${p}`, modelIdOf(m));
    modelPaths.set(`${owner}/${repo}`, [...(modelPaths.get(`${owner}/${repo}`) ?? []), p]);
  }

  let tmp: string | null = null;
  const sourcesSeen = new Set<string>();
  const ctx: IngestContext = {
    kb: opts.kb,
    store,
    root: opts.root,
    manifest,
    force,
    extractRules: opts.extractRules,
    limits: { ...DEFAULT_LIMITS, ...opts.limits },
    log,
    tmpDir: async () => (tmp ??= await mkdtemp(path.join(os.tmpdir(), "ingest-"))),
    modelIdFor: (o, r, p) => modelIds.get(`${o}/${r}/${p}`),
    modelPathsOf: (o, r) => modelPaths.get(`${o}/${r}`) ?? [],
    async ensureSource(source) {
      const id = `collected:${source}`;
      if (!sourcesSeen.has(id)) {
        sourcesSeen.add(id);
        const old = await opts.kb.db.all<{ id: string }>("SELECT id FROM sources WHERE id = ?", [id]);
        if (!old.length) await opts.kb.upsertSource({ id, title: `Collected data: ${source}`, url: null, license: "per item: see each document" });
      }
      return id;
    },
  };

  const summary: RunSummary = { handlers: {}, notStored: 0, limitHit: false, failures: [] };
  const of = (id: string): HandlerSummary => (summary.handlers[id] ??= { items: 0, ok: 0, skipped: 0, alreadyDone: 0, failed: 0, planned: 0, counts: {} });
  const seen = new Set<string>(); // dry run: the ledger does not change, so remember what was planned
  let processed = 0;

  try {
    for (const entry of manifest) {
      if (opts.source && entry.source !== opts.source) continue;
      if (!SUCCESS(entry.status) || !entry.sha256 || !entry.path) {
        summary.notStored++;
        continue;
      }
      const handler = handlers.find((h) => h.matches(entry));
      const hid = handler?.id ?? NO_HANDLER;
      const version = handler?.version ?? 1;

      // The license gate: an item with no license is never stored.
      if (!entry.license?.trim()) {
        const g = of(LICENSE_GATE);
        g.items++;
        g.skipped++;
        if (!dryRun) await ledger.record({ sha256: entry.sha256, source: entry.source, url: entry.url, handler: LICENSE_GATE, handler_version: 1, status: "skipped", detail: "the manifest entry has no license", rows_written: 0 });
        continue;
      }
      const h = of(hid);
      h.items++;

      const key = `${entry.sha256}\n${hid}\n${version}`;
      if (!force && (seen.has(key) || (await ledger.isDone(entry.sha256, hid, version)))) {
        h.alreadyDone++;
        continue;
      }
      if (processed >= limit) {
        summary.limitHit = true;
        h.items--;
        break;
      }
      processed++;
      seen.add(key);

      if (!handler) {
        h.skipped++;
        if (!dryRun) await ledger.record({ sha256: entry.sha256, source: entry.source, url: entry.url, handler: NO_HANDLER, handler_version: 1, status: "skipped", detail: `no handler for ${entry.contentType || "unknown type"}${metaKind(entry) ? ` (${metaKind(entry)})` : ""}`, rows_written: 0 });
        continue;
      }
      if (dryRun) {
        h.planned++;
        log.info(`plan     ${hid.padEnd(13)} ${entry.url}`);
        continue;
      }

      let result: HandlerResult;
      try {
        const isDir = entry.contentType === "application/x-git-repository";
        const body = isDir ? Buffer.alloc(0) : await store.readBody(entry);
        if (!body) throw new Error(`the raw file ${entry.path} is missing`);
        result = await handler.ingest(ctx, entry, body);
      } catch (e) {
        result = { counts: {}, status: "error", detail: msg(e) };
      }
      const status = result.status ?? "ok";
      const rows = Object.values(result.counts).reduce((a, b) => a + b, 0);
      addCounts(h.counts, result.counts);
      if (status === "error") {
        h.failed++;
        summary.failures.push({ source: entry.source, url: entry.url, handler: hid, error: result.detail ?? "" });
        log.warn(`failed   ${hid}: ${entry.url}: ${result.detail}`);
      } else if (status === "skipped") h.skipped++;
      else h.ok++;
      try {
        await ledger.record({ sha256: entry.sha256, source: entry.source, url: entry.url, handler: hid, handler_version: version, status, detail: result.detail ?? null, rows_written: rows });
      } catch (e) {
        throw new Error(`could not write the ledger: ${msg(e)}`);
      }
    }
  } finally {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  }
  return summary;
}

export type { ManifestEntry };
