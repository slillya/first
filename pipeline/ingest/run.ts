// Ingestion run: read the collectors' manifest and send each stored item to the handler that matches it.
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { licenseClass } from "../../knowledge/license";
import type { KnowledgeStore } from "../../knowledge/store";
import { safeJoin, Store } from "../collect/store";
import { type ManifestEntry, SUCCESS } from "../collect/types";
import type { ModelClient } from "../extract-rules";
import { WorkerEngine } from "./engine";
import { documentsHandler } from "./handlers/documents";
import { githubHandler } from "./handlers/github";
import { createModelsHandler, ModelAnalyzer, modelIdOf } from "./handlers/models";
import { nasaHandler } from "./handlers/nasa";
import { recallsHandler } from "./handlers/recalls";
import { createReposHandler } from "./handlers/repos";
import { stackexchangeHandler } from "./handlers/stackexchange";
import { wikipediaHandler } from "./handlers/wikipedia";
import { Ledger } from "./ledger";
import { applyEffectiveLicense, recordProvenance } from "./provenance";
import { type Counts, DEFAULT_LIMITS, type HandlerResult, type IngestContext, type IngestHandler, type IngestLimits, type Logger, type TrackedTable } from "./types";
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
  /** Already stored from another source or address: only a provenance row was added. */
  provenanceAdded: number;
  /** Models that ran out of time or memory: tried again only on request (--retry-errors, or a larger --time-limit). */
  timedOut: number;
  /** Failed MAX_ATTEMPTS times in earlier runs and left alone (see --retry-errors). */
  gaveUp: number;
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
  /** Try items again even when they have failed MAX_ATTEMPTS times. */
  retryErrors?: boolean;
  extractRules?: ModelClient;
  limits?: Partial<IngestLimits>;
  /** Replaces the default handlers. The caller then owns the analyzer's engine. */
  handlers?: IngestHandler[];
  log?: Logger;
}

/** Handler names used for ledger rows that no real handler owns. */
export const NO_HANDLER = "none";
export const LICENSE_GATE = "license-gate";
export const MANIFEST_CHECK = "manifest";

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 500);
/** Failures that say nothing about the item: the database was busy, or the analysis process would not start. */
export const isTransient = (detail: string | null | undefined): boolean => /SQLITE_BUSY|database is locked|database table is locked|analysis process did not start/i.test(detail ?? "");
const hash = (s: string): string => createHash("sha256").update(s).digest("hex");

const STRING_FIELDS = ["sha256", "path", "contentType", "license", "licenseNote", "fetchedAt", "title"] as const;

/** Check the field types of a manifest line. The collectors write them right, but the file is plain text anyone can edit. */
export function validateEntry(raw: ManifestEntry): { entry: ManifestEntry } | { error: string } {
  const o = raw as unknown as Record<string, unknown>;
  for (const k of STRING_FIELDS) if (o[k] !== undefined && typeof o[k] !== "string") return { error: `manifest field ${k} is not a string` };
  // The hash names temporary files and builds ids: nothing but 64 hex digits is allowed through.
  if (typeof o.sha256 === "string" && o.sha256 !== "" && !/^[0-9a-f]{64}$/.test(o.sha256)) return { error: "manifest field sha256 is not a SHA-256 in hex" };
  if (o.status !== undefined && typeof o.status !== "number") return { error: "manifest field status is not a number" };
  if (o.bytes !== undefined && typeof o.bytes !== "number") return { error: "manifest field bytes is not a number" };
  if (o.meta !== undefined && (o.meta === null || typeof o.meta !== "object" || Array.isArray(o.meta))) return { error: "manifest field meta is not an object" };
  return {
    entry: {
      ...raw,
      sha256: (o.sha256 as string) ?? "",
      path: (o.path as string) ?? "",
      contentType: (o.contentType as string) ?? "",
      license: (o.license as string) ?? "",
      licenseNote: (o.licenseNote as string) ?? "",
      fetchedAt: (o.fetchedAt as string) ?? "",
      status: (o.status as number) ?? 0,
      bytes: (o.bytes as number) ?? 0,
    },
  };
}

export async function runIngest(opts: RunOptions): Promise<RunSummary> {
  const log = opts.log ?? { info: () => {}, warn: () => {} };
  const store = new Store(opts.root);
  const manifest = await store.readManifest();
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const ownAnalyzer = opts.handlers ? null : new ModelAnalyzer(new WorkerEngine(), limits.timeLimitMs);
  const handlers = opts.handlers ?? defaultHandlers(ownAnalyzer!);
  const ledger = new Ledger(opts.kb.db);
  const force = opts.force ?? false;
  const dryRun = opts.dryRun ?? false;
  const limit = opts.limit ?? Infinity;

  // Downloaded models by repository file, so commits and bug reports can point at them.
  const modelIds = new Map<string, string>();
  const modelPaths = new Map<string, string[]>();
  for (const m of manifest) {
    if (metaKind(m) !== "model" || typeof m.sha256 !== "string" || !m.sha256 || !SUCCESS(m.status)) continue;
    const [owner, repo, p] = [metaStr(m, "owner"), metaStr(m, "repo"), metaStr(m, "path")];
    if (!owner || !repo || !p) continue;
    modelIds.set(`${owner}/${repo}/${p}`, modelIdOf(m));
    modelPaths.set(`${owner}/${repo}`, [...(modelPaths.get(`${owner}/${repo}`) ?? []), p]);
  }

  let tmp: string | null = null;
  let written: Array<{ table: TrackedTable; id: string }> = [];
  const sourcesSeen = new Set<string>();
  const ctx: IngestContext = {
    kb: opts.kb,
    store,
    root: opts.root,
    manifest,
    force,
    extractRules: opts.extractRules,
    limits,
    log,
    tmpDir: async () => (tmp ??= await mkdtemp(path.join(os.tmpdir(), "ingest-"))),
    modelIdFor: (o, r, p) => modelIds.get(`${o}/${r}/${p}`),
    modelPathsOf: (o, r) => modelPaths.get(`${o}/${r}`) ?? [],
    track: (table, id) => void written.push({ table, id }),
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
  const of = (id: string): HandlerSummary => (summary.handlers[id] ??= { items: 0, ok: 0, skipped: 0, alreadyDone: 0, provenanceAdded: 0, timedOut: 0, gaveUp: 0, failed: 0, planned: 0, counts: {} });
  const seen = new Set<string>(); // dry run: the ledger does not change, so remember what was planned
  let processed = 0;
  const db = opts.kb.db;

  /** Handlers that match some manifest entry of each item, so rows of a handler that no longer matches can be removed. */
  const handlersOf = new Map<string, Set<string>>();
  for (const raw of manifest) {
    const v = validateEntry(raw);
    if ("error" in v || !v.entry.sha256) continue;
    try {
      const id = handlers.find((h) => h.matches(v.entry))?.id;
      if (id) handlersOf.set(v.entry.sha256, (handlersOf.get(v.entry.sha256) ?? new Set()).add(id));
    } catch {
      /* the entry itself is dealt with when it comes up in the run */
    }
  }

  /**
   * After an item was ingested again: remove the rows an older version of its handler wrote, and the rows of a handler
   * that no longer matches it, unless the new run wrote the same row or another item did. Runs only after a success,
   * so a failed attempt never costs the old rows.
   */
  const purgeStale = async (sha: string, handler: string, version: number): Promise<void> => {
    const current = handlersOf.get(sha) ?? new Set<string>();
    const all = await db.all<{ handler: string; handler_version: number }>("SELECT DISTINCT handler, handler_version FROM ingested_rows WHERE sha256 = ?", [sha]);
    for (const st of all) {
      if (st.handler === handler ? st.handler_version === version : current.has(st.handler)) continue;
      const rows = await db.all<{ table_name: TrackedTable; row_id: string }>("SELECT table_name, row_id FROM ingested_rows WHERE sha256 = ? AND handler = ? AND handler_version = ?", [sha, st.handler, st.handler_version]);
      for (const r of rows) {
        const keep = await db.all(
          "SELECT 1 AS x FROM ingested_rows WHERE table_name = ? AND row_id = ? AND (sha256 != ? OR (handler = ? AND handler_version = ?)) LIMIT 1",
          [r.table_name, r.row_id, sha, handler, version],
        );
        if (keep.length) continue;
        if (r.table_name === "documents") {
          const cands = await db.all<{ id: string }>("SELECT id FROM rules WHERE document_id = ? AND status = 'candidate'", [r.row_id]);
          for (const c of cands) {
            await db.run("DELETE FROM rules_fts WHERE id = ?", [c.id]);
            await db.run("DELETE FROM rules WHERE id = ?", [c.id]);
          }
          await opts.kb.deleteDocument(r.row_id);
        } else if (r.table_name === "models") {
          await db.run("DELETE FROM observations WHERE model_id = ?", [r.row_id]);
          await db.run("DELETE FROM model_analysis WHERE model_id = ?", [r.row_id]);
          await db.run("DELETE FROM models WHERE id = ?", [r.row_id]);
        } else await db.run(`DELETE FROM ${r.table_name} WHERE id = ?`, [r.row_id]);
      }
      await db.run("DELETE FROM ingested_rows WHERE sha256 = ? AND handler = ? AND handler_version = ?", [sha, st.handler, st.handler_version]);
      await db.run("DELETE FROM ingested WHERE sha256 = ? AND handler = ? AND handler_version = ?", [sha, st.handler, st.handler_version]);
    }
  };

  const recordGate = (e: ManifestEntry, detail: string) =>
    ledger.record({ sha256: e.sha256, source: e.source, url: e.url, handler: LICENSE_GATE, handler_version: 1, status: "skipped", detail, rows_written: 0 });

  try {
    for (const raw of manifest) {
      if (opts.source && raw.source !== opts.source) continue;
      const checked = validateEntry(raw);
      const rawSha = (raw as unknown as { sha256?: unknown }).sha256;
      const keySha = typeof rawSha === "string" && /^[0-9a-f]{64}$/.test(rawSha) ? rawSha : hash(`invalid:${raw.source}\n${raw.url}`);
      if ("error" in checked) {
        const h = of(MANIFEST_CHECK);
        h.items++;
        h.failed++;
        summary.failures.push({ source: raw.source, url: raw.url, handler: MANIFEST_CHECK, error: checked.error });
        if (!dryRun) await ledger.record({ sha256: keySha, source: raw.source, url: raw.url, handler: MANIFEST_CHECK, handler_version: 1, status: "error", detail: checked.error, rows_written: 0 });
        continue;
      }
      const entry = checked.entry;
      if (!SUCCESS(entry.status) || !entry.sha256 || !entry.path) {
        summary.notStored++;
        continue;
      }
      let hid = NO_HANDLER;
      try {
        // Every sighting of the bytes is kept, whether or not they are processed again.
        const newSighting = dryRun ? false : await recordProvenance(db, entry);
        // What search and export see is never looser than the strictest license any sighting carried.
        if (newSighting) await applyEffectiveLicense(db, entry.sha256);
        const handler = handlers.find((h) => h.matches(entry));
        hid = handler?.id ?? NO_HANDLER;
        const version = handler?.version ?? 1;

        // The license gate. An empty license is never stored. Handlers that name license classes accept only those.
        const cls = licenseClass(entry.license);
        const refusal = !entry.license.trim()
          ? "the manifest entry has no license"
          : handler?.licenseClasses && !handler.licenseClasses.includes(cls)
            ? `license "${entry.license.slice(0, 80)}" (class ${cls}) is not accepted for ${hid}`
            : null;
        if (refusal) {
          const g = of(LICENSE_GATE);
          g.items++;
          g.skipped++;
          if (!dryRun) await recordGate(entry, refusal);
          continue;
        }

        const h = of(hid);
        h.items++;
        const key = `${entry.sha256}\n${hid}\n${version}`;
        const state = force ? "todo" : seen.has(key) ? "done" : await ledger.state(entry.sha256, hid, version, { retryErrors: opts.retryErrors, timeLimitMs: limits.timeLimitMs });
        if (state === "done") {
          h.alreadyDone++;
          if (newSighting) {
            h.provenanceAdded++;
            log.info(`already stored, provenance added: ${entry.source} ${entry.url}`);
          }
          continue;
        }
        if (state === "gave-up") {
          h.gaveUp++;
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
        written = [];
        try {
          // A clone is a folder: its handler checks the path itself. Everything else is read through the checked resolver.
          const body = metaKind(entry) === "clone" ? Buffer.alloc(0) : await readFile(await safeJoin(opts.root, entry.path));
          result = await handler.ingest(ctx, entry, body);
        } catch (e) {
          result = { counts: {}, status: "error", detail: msg(e) };
        }
        const status = result.status ?? "ok";
        const rows = Object.values(result.counts).reduce((a, b) => a + b, 0);
        addCounts(h.counts, result.counts);
        if (status === "timeout" || status === "memory") {
          h.timedOut++;
          log.warn(`${status === "timeout" ? "timeout " : "memory  "} ${hid}: ${entry.url}: ${result.detail}`);
        } else if (status === "error") {
          h.failed++;
          summary.failures.push({ source: entry.source, url: entry.url, handler: hid, error: result.detail ?? "" });
          log.warn(`failed   ${hid}: ${entry.url}: ${result.detail}`);
        } else if (status === "skipped") h.skipped++;
        else h.ok++;
        try {
          await db.run("DELETE FROM ingested_rows WHERE sha256 = ? AND handler = ? AND handler_version = ?", [entry.sha256, hid, version]);
          for (const w of new Map(written.map((x) => [`${x.table}\n${x.id}`, x])).values())
            await db.run("INSERT OR IGNORE INTO ingested_rows (sha256, handler, handler_version, table_name, row_id) VALUES (?, ?, ?, ?, ?)", [entry.sha256, hid, version, w.table, w.id]);
          if (status === "ok" || status === "skipped") {
            await purgeStale(entry.sha256, hid, version);
            await applyEffectiveLicense(db, entry.sha256);
          }
          await ledger.record({ sha256: entry.sha256, source: entry.source, url: entry.url, handler: hid, handler_version: version, status, detail: result.detail ?? null, rows_written: rows, transient: status === "error" && (result.transient || isTransient(result.detail)) });
        } catch (e) {
          throw new Error(`could not write the ledger: ${msg(e)}`);
        }
      } catch (e) {
        // One bad entry never stops the run: it becomes an error row.
        if (e instanceof Error && e.message.startsWith("could not write the ledger")) throw e;
        const h = of(hid);
        h.failed++;
        summary.failures.push({ source: entry.source, url: entry.url, handler: hid, error: msg(e) });
        if (!dryRun) await ledger.record({ sha256: entry.sha256, source: entry.source, url: entry.url, handler: MANIFEST_CHECK, handler_version: 1, status: "error", detail: msg(e), rows_written: 0, transient: isTransient(msg(e)) });
      }
    }
  } finally {
    if (tmp) await rm(tmp, { recursive: true, force: true });
    await ownAnalyzer?.close();
  }
  return summary;
}

export type { ManifestEntry };
