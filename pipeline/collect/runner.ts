// Glue between a connector, the fetcher and the store: resume, limit, dry run.
import { promises as fs } from "node:fs";
import path from "node:path";
import { FetchError, type Fetcher } from "./fetcher";
import type { Store } from "./store";
import { redactUrl } from "./urlutil";
import {
  SUCCESS,
  type CollectContext,
  type Connector,
  type FetchOutcome,
  type FetchRequestOptions,
  type Logger,
  type ManifestEntry,
  type Seed,
  type Summary,
} from "./types";

export const consoleLogger: Logger = {
  info: (m) => console.log(m),
  warn: (m) => console.warn(`warning: ${m}`),
  error: (m) => console.error(`error: ${m}`),
};

/** A failure that makes continuing pointless (for example a full disk). */
export class FatalRunError extends Error {}

/** Remove spool files left behind by an interrupted run (older than staleMs, so a running one is safe). */
export async function clearStaleSpool(store: Store, staleMs = 10 * 60_000): Promise<number> {
  let removed = 0;
  let names: string[];
  try {
    names = await fs.readdir(store.tmpDir);
  } catch {
    return 0;
  }
  for (const n of names) {
    if (!n.endsWith(".part")) continue;
    const f = path.join(store.tmpDir, n);
    try {
      if (Date.now() - (await fs.stat(f)).mtimeMs >= staleMs) {
        await fs.rm(f, { force: true });
        removed++;
      }
    } catch {
      /* gone already */
    }
  }
  return removed;
}

export interface RunOptions {
  /** Age after which a leftover spool file counts as stale. */
  staleSpoolMs?: number;
  fetcher: Fetcher;
  store: Store;
  limit?: number;
  dryRun?: boolean;
  log?: Logger;
  seeds?: Seed[];
  options?: Record<string, string | boolean>;
}

export function loadSeeds(connector: Connector, dir = path.join(__dirnameOf(), "seeds")): Promise<Seed[]> {
  return fs
    .readFile(path.join(dir, `${connector.id}.json`), "utf8")
    .then((t) => {
      const parsed = JSON.parse(t);
      const list = Array.isArray(parsed) ? parsed : parsed.seeds;
      return list as Seed[];
    })
    .catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return connector.defaultSeeds ?? [];
      throw e;
    });
}

function __dirnameOf(): string {
  return path.dirname(new URL(import.meta.url).pathname);
}

export async function runConnector(connector: Connector, run: RunOptions): Promise<Summary> {
  const log = run.log ?? consoleLogger;
  const summary: Summary = { fetched: 0, skipped: 0, planned: 0, failed: 0, refused: 0, limitHit: false, notes: [] };
  const note = (m: string) => {
    if (!summary.notes.includes(m)) summary.notes.push(m);
  };
  const limit = run.limit ?? Infinity;
  const dryRun = run.dryRun ?? false;
  const mb = Number(run.options?.["max-mb"]);
  // --max-mb beats the connector's own cap, which beats the fetcher default.
  const sourceCap = mb > 0 ? mb * 1024 * 1024 : connector.maxBytes;
  const prevNotice = run.fetcher.onNotice;
  run.fetcher.onNotice = (m) => {
    note(m);
    log.warn(m);
  };
  if (!dryRun) {
    const n = await clearStaleSpool(run.store, run.staleSpoolMs);
    if (n) log.info(`removed ${n} stale temporary download file(s)`);
  }

  const ctx: CollectContext = {
    source: connector.id,
    seeds: run.seeds ?? (await loadSeeds(connector)),
    limit,
    dryRun,
    log,
    options: run.options ?? {},
    dataRoot: run.store.root,
    remaining: () => Math.max(0, limit - summary.fetched),
    sleep: (ms) => run.fetcher.sleep(ms),
    record: async (entry: ManifestEntry) => {
      if (dryRun) return;
      await run.store.append(entry);
      summary.fetched++;
    },
    adoptFile: async (file, o) => {
      if (dryRun) {
        summary.planned++;
        log.info(`plan     ${o.url}`);
        return undefined;
      }
      const entry = await run.store.saveFile({ source: connector.id, file, url: o.url, contentType: o.contentType, license: o.license, licenseNote: o.licenseNote, title: o.title, meta: o.meta, kind: o.kind, robots: "unknown", status: 200 });
      summary.fetched++;
      log.info(`stored   ${o.url} -> ${entry.path}`);
      return entry;
    },
    async fetch(realUrl: string, opts: FetchRequestOptions): Promise<FetchOutcome> {
      // Credentials in a URL (user:pass@, key=...) are used for the request only, never stored or logged.
      const url = redactUrl(realUrl);
      const cached = opts.force ? undefined : await run.store.lookup(connector.id, url);
      if (cached) {
        summary.skipped++;
        log.info(`skip     ${url} (in manifest)`);
        return { status: "skipped", url, entry: cached, body: await run.store.readBody(cached), contentType: cached.contentType };
      }
      if (dryRun) {
        summary.planned++;
        log.info(`plan     ${url}`);
        return { status: "planned", url };
      }
      if (summary.fetched >= limit) {
        summary.limitHit = true;
        return { status: "limit", url };
      }
      const base = { source: connector.id, url, license: opts.license, licenseNote: opts.licenseNote, title: opts.title, meta: opts.meta, kind: opts.kind };
      try {
        const r = await run.fetcher.get(realUrl, { headers: opts.headers, accept: opts.accept, maxBytes: sourceCap ?? opts.maxBytes, spoolDir: run.store.tmpDir });
        if (!r.ok) {
          if (r.file) await fs.rm(r.file.path, { force: true });
          summary.failed++;
          log.warn(`http ${r.status} ${url}`);
          const entry = await run.store.saveFailure({ ...base, robots: r.robots, status: r.status, contentType: r.contentType, meta: { ...opts.meta, error: `http ${r.status}`, attempts: r.attempts } });
          return { status: "failed", url, entry, message: `http ${r.status}` };
        }
        const finalShown = redactUrl(r.finalUrl);
        const meta = finalShown !== url ? { ...opts.meta, finalUrl: finalShown } : opts.meta;
        const entry = r.file
          ? await run.store.saveFile({ ...base, meta, file: r.file.path, sha256: r.file.sha256, bytes: r.file.bytes, contentType: r.contentType, robots: r.robots, status: r.status })
          : await run.store.save({ ...base, meta, body: r.body, contentType: r.contentType, robots: r.robots, status: r.status });
        summary.fetched++;
        log.info(`fetched  ${url} ${r.status} ${entry.bytes} bytes -> ${entry.path}`);
        // Large (spooled) bodies are not held in memory; connectors needing them read the stored file.
        return { status: "fetched", url, entry, body: r.file ? undefined : r.body, contentType: r.contentType };
      } catch (e) {
        if (!(e instanceof FetchError)) throw e;
        if (e.code === "disk-full") throw new FatalRunError(e.message);
        const refused = e.code === "robots" || e.code === "denylist";
        if (refused) summary.refused++;
        else summary.failed++;
        log.warn(`${refused ? "refused " : "failed  "} ${url}: ${e.message}`);
        // Denylisted hosts are not recorded; the plan excludes them entirely.
        let entry: ManifestEntry | undefined;
        if (e.code !== "denylist" && e.code !== "bad-url") {
          entry = await run.store.saveFailure({ ...base, robots: e.robots, status: 0, meta: { ...opts.meta, error: e.code, message: e.message } });
        }
        return { status: refused ? "refused" : "failed", url, entry, message: e.message };
      }
    },
  };

  try {
    const res = connector.collect(ctx);
    if (res && typeof (res as AsyncIterable<FetchOutcome>)[Symbol.asyncIterator] === "function") {
      for await (const _ of res as AsyncIterable<FetchOutcome>) void _;
    } else {
      await res;
    }
  } finally {
    run.fetcher.onNotice = prevNotice;
  }
  return summary;
}

/** Per-source summary of the manifest, for `collect status`. */
export interface SourceStatus {
  source: string;
  ok: number;
  failed: number;
  disallowed: number;
  bytes: number;
  last?: string;
}

export function summariseManifest(entries: ManifestEntry[]): SourceStatus[] {
  const by = new Map<string, SourceStatus>();
  const okUrls = new Map<string, Set<string>>();
  for (const e of entries) {
    const s = by.get(e.source) ?? { source: e.source, ok: 0, failed: 0, disallowed: 0, bytes: 0 };
    by.set(e.source, s);
    if (SUCCESS(e.status)) {
      const set = okUrls.get(e.source) ?? new Set();
      okUrls.set(e.source, set);
      if (!set.has(e.url)) {
        set.add(e.url);
        s.ok++;
        s.bytes += e.bytes;
      }
    } else {
      s.failed++;
      if (e.robots === "disallowed") s.disallowed++;
    }
    if (!s.last || e.fetchedAt > s.last) s.last = e.fetchedAt;
  }
  return [...by.values()].sort((a, b) => a.source.localeCompare(b.source));
}
