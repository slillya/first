// Polite HTTP client on Node's built-in fetch.
//  - robots.txt fetched and cached per host (4xx: no policy, allowed; 5xx or
//    network error: host treated as disallowed for this run)
//  - per-host rate limit, raised by Crawl-delay
//  - retries with exponential backoff on 429 and 5xx, honouring Retry-After
//  - header timeout, idle timeout and a size-scaled overall ceiling
//  - bodies over a few MB are streamed to a temp file and hashed on the way
//  - rate-limit response headers are read; the host is paused until reset
//  - generic User-Agent (plus DEZEIGNER_CONTACT if the owner sets it), no cookies
//  - redirects followed by hand, robots and denylist re-checked on every hop
//
// Proxy note: Node's fetch only uses HTTPS_PROXY when NODE_USE_ENV_PROXY=1 is set
// at process start; cli.ts re-launches itself with that variable when needed.
import { createHash, randomBytes } from "node:crypto";
import { createWriteStream, promises as fsp } from "node:fs";
import path from "node:path";
import { groupFor, isAllowed, parseRobots, type RobotsGroup } from "./robots";
import type { RobotsDecision } from "./types";

export const DEFAULT_USER_AGENT = "dezeigner-collector/0.1";

interface DenyGroup {
  hosts: string[];
  why: string;
}

/** Hosts matched with their subdomains. Reasons are from docs/dezeigner-sources.md, "Do not collect". */
const DENY_HOSTS: DenyGroup[] = [
  { hosts: ["mcmaster.com"], why: "McMaster-Carr terms forbid automated collection" },
  { hosts: ["grabcad.com"], why: "GrabCAD terms forbid automated collection" },
  { hosts: ["traceparts.com"], why: "TraceParts terms restrict bulk use and redistribution of CAD" },
  { hosts: ["3dcontentcentral.com"], why: "3D ContentCentral terms restrict redistribution" },
  { hosts: ["misumi-ec.com", "misumi.co.jp"], why: "Misumi CAD downloads are for personal design use only" },
  { hosts: ["ifixit.com"], why: "iFixit terms bar training models on its content" },
  { hosts: ["codes.iccsafe.org"], why: "ICC codes viewer: all rights reserved, copying barred" },
  { hosts: ["link.nfpa.org"], why: "NFPA free-access viewer is view-only" },
  { hosts: ["astm.org"], why: "ASTM reading room and store bar download and scraping" },
  { hosts: ["ibr.ansi.org"], why: "ANSI IBR portal forbids reproduction" },
  { hosts: ["webstore.ansi.org", "techstreet.com", "accuristech.com", "shop.bsigroup.com", "webstore.iec.ch"], why: "paid standards store" },
  { hosts: ["shopulstandards.com", "ulse.org"], why: "UL standards are view-only" },
  { hosts: ["ashrae.org"], why: "ASHRAE read-only versions forbid download" },
  { hosts: ["iso.org"], why: "ISO online browsing platform and store forbid collection" },
  { hosts: ["electropedia.org"], why: "IEC Electropedia standards text may not be copied" },
  { hosts: ["ieeexplore.ieee.org"], why: "IEEE Xplore forbids automated collection" },
  { hosts: ["jedec.org"], why: "JEDEC does not permit automated bulk download" },
  { hosts: ["aisc.org"], why: "AISC does not authorise bulk copying" },
  { hosts: ["asce7hazardtool.online"], why: "ASCE 7 hazard tool allows lookups only" },
  { hosts: ["assist.dla.mil", "quicksearch.dla.mil"], why: "DLA ASSIST bars scripted bulk crawling without written permission" },
  { hosts: ["patents.google.com"], why: "Google Patents web interface forbids scraping (use PatentsView or BigQuery)" },
  { hosts: ["pe.usps.com"], why: "USPS terms of use apply to automated access" },
  { hosts: ["business.cpsc.gov"], why: "CPSC Regulatory Robot is an interactive tool with no API" },
  { hosts: ["onshape.com"], why: "Onshape free-plan documents are public but not for commercial use; not a collection route" },
];

/** Document-sharing and pirate sites, matched by pattern because of their many domains. */
const DENY_PATTERNS: Array<{ test: RegExp; why: string }> = [
  { test: /(^|\.)(scribd|slideshare|studocu|coursehero|vdoc|dokumen|ebin|epdf|pdfcoffee|pdfdrive)\.(com|net|pub|org|me|tips)$/, why: "document-sharing site" },
  { test: /(^|\.)(libgen|sci-hub|annas-archive|z-lib|zlibrary|zlib)[a-z0-9-]*\.[a-z.]+$/, why: "pirated books" },
];

export function denyReason(host: string): string | null {
  const h = host.toLowerCase().replace(/\.$/, "");
  for (const g of DENY_HOSTS) if (g.hosts.some((d) => h === d || h.endsWith("." + d))) return g.why;
  for (const d of DENY_PATTERNS) if (d.test.test(h)) return d.why;
  return null;
}

/** Every denied host, for tests and the doctor. */
export const DENIED_HOSTS: string[] = DENY_HOSTS.flatMap((g) => g.hosts);

export type FetchErrorCode = "denylist" | "robots" | "too-large" | "timeout" | "network" | "bad-url" | "redirects" | "rate-limit";

export class FetchError extends Error {
  constructor(
    public code: FetchErrorCode,
    message: string,
    public robots: RobotsDecision = "unknown",
  ) {
    super(message);
    this.name = "FetchError";
  }
}

export interface SpooledFile {
  path: string;
  sha256: string;
  bytes: number;
}

export interface FetchResult {
  url: string;
  finalUrl: string;
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  /** Empty when the body was spooled to `file`. */
  body: Buffer;
  /** Set when the body exceeded the in-memory limit; the caller must move or delete it. */
  file?: SpooledFile;
  contentType: string;
  robots: RobotsDecision;
  attempts: number;
}

export interface FetcherOptions {
  userAgent?: string;
  /** Minimum gap between requests to one host, ms. */
  minIntervalMs?: number;
  /** Time allowed to receive the response headers. */
  timeoutMs?: number;
  /** Time allowed with no bytes arriving while the body is read. */
  idleMs?: number;
  /** Overall ceiling = ceilingBaseMs + size / minBytesPerSec. */
  ceilingBaseMs?: number;
  minBytesPerSec?: number;
  /** Bodies larger than this are streamed to a temp file. */
  memLimitBytes?: number;
  maxBytes?: number;
  maxRetries?: number;
  backoffBaseMs?: number;
  maxRetryAfterMs?: number;
  /** Longest wait for a rate-limit reset before giving up on the request. */
  maxRateWaitMs?: number;
  maxRedirects?: number;
  /** Tests only: allow localhost and private addresses. */
  allowPrivateHosts?: boolean;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
}

export interface GetOptions {
  headers?: Record<string, string>;
  accept?: string;
  maxBytes?: number;
  /** Directory for spooled large bodies (inside the store). Without it bodies stay in memory. */
  spoolDir?: string;
}

interface RobotsEntry {
  decision: "ok" | "none" | "blocked";
  group?: RobotsGroup;
}

interface RawResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  file?: SpooledFile;
}

const PRIVATE_HOST =
  /^(localhost|.*\.localhost|.*\.local|.*\.internal|\[?::1\]?|\[?f[cd][0-9a-f]{2}:.*|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(1[6-9]|2\d|3[01])\..*|0\.0\.0\.0)$/i;

/** User-Agent with the owner's optional contact appended. Only DEZEIGNER_CONTACT is read; it is never logged. */
export function userAgentFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const contact = (env.DEZEIGNER_CONTACT ?? "").replace(/[\u0000-\u001f\u007f()]/g, " ").trim().slice(0, 200);
  return contact ? `${DEFAULT_USER_AGENT} (${contact})` : DEFAULT_USER_AGENT;
}

export class Fetcher {
  readonly userAgent: string;
  /** Called with a short message when the fetcher waits for a rate-limit reset. */
  onNotice?: (msg: string) => void;
  private o: Required<Omit<FetcherOptions, "fetchImpl" | "userAgent" | "env">> & { fetchImpl: typeof fetch };
  private robotsCache = new Map<string, Promise<RobotsEntry>>();
  private nextSlot = new Map<string, number>();
  private delayMs = new Map<string, number>();
  private blockedUntil = new Map<string, number>();

  constructor(opts: FetcherOptions = {}) {
    this.userAgent = opts.userAgent ?? userAgentFromEnv(opts.env ?? process.env);
    this.o = {
      minIntervalMs: opts.minIntervalMs ?? 1000,
      timeoutMs: opts.timeoutMs ?? 30_000,
      idleMs: opts.idleMs ?? 30_000,
      ceilingBaseMs: opts.ceilingBaseMs ?? 120_000,
      minBytesPerSec: opts.minBytesPerSec ?? 50 * 1024,
      memLimitBytes: opts.memLimitBytes ?? 4 * 1024 * 1024,
      maxBytes: opts.maxBytes ?? 50 * 1024 * 1024,
      maxRetries: opts.maxRetries ?? 3,
      backoffBaseMs: opts.backoffBaseMs ?? 1000,
      maxRetryAfterMs: opts.maxRetryAfterMs ?? 120_000,
      maxRateWaitMs: opts.maxRateWaitMs ?? 600_000,
      maxRedirects: opts.maxRedirects ?? 5,
      allowPrivateHosts: opts.allowPrivateHosts ?? false,
      now: opts.now ?? Date.now,
      sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      fetchImpl: opts.fetchImpl ?? ((...a) => fetch(...a)),
    };
  }

  get defaultMaxBytes(): number {
    return this.o.maxBytes;
  }

  sleep(ms: number): Promise<void> {
    return this.o.sleep(ms);
  }

  /** Effective gap for a host: the larger of the default and its Crawl-delay. */
  intervalFor(host: string): number {
    return Math.max(this.o.minIntervalMs, this.delayMs.get(host) ?? 0);
  }

  private notice(msg: string) {
    this.onNotice?.(msg);
  }

  private checkUrl(raw: string): URL {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new FetchError("bad-url", `not a valid URL: ${raw}`);
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new FetchError("bad-url", `only http and https are allowed: ${raw}`);
    const why = denyReason(u.hostname);
    if (why) throw new FetchError("denylist", `refused ${u.hostname}: ${why}. This source is excluded by the plan. No request was made; download the file by hand and place it in the inbox folder (inbox/ in the data folder), then run "collect inbox".`);
    if (!this.o.allowPrivateHosts && PRIVATE_HOST.test(u.hostname)) throw new FetchError("bad-url", `refused private or local host ${u.hostname}`);
    return u;
  }

  private async waitSlot(host: string): Promise<void> {
    let now = this.o.now();
    const blocked = this.blockedUntil.get(host) ?? 0;
    if (blocked > now) {
      const wait = blocked - now;
      if (wait > this.o.maxRateWaitMs) {
        throw new FetchError("rate-limit", `${host} rate limit resets in ${Math.ceil(wait / 1000)} s, over the ${Math.ceil(this.o.maxRateWaitMs / 1000)} s cap; try again later`);
      }
      this.notice(`rate limit on ${host}: waiting ${Math.ceil(wait / 1000)} s for the reset`);
      await this.o.sleep(wait);
      this.blockedUntil.delete(host);
      now = this.o.now();
    }
    const at = Math.max(now, this.nextSlot.get(host) ?? 0);
    // Reserve the slot before sleeping so concurrent callers queue behind it.
    this.nextSlot.set(host, at + this.intervalFor(host));
    if (at > now) await this.o.sleep(at - now);
  }

  /** Read X-RateLimit-* style headers. Returns the epoch ms at which the limit resets when it is exhausted. */
  private resetTime(h: Record<string, string>): number | undefined {
    const remaining = h["x-ratelimit-remaining"] ?? h["ratelimit-remaining"];
    const reset = Number(h["x-ratelimit-reset"]);
    const resetDelta = Number(h["ratelimit-reset"]);
    const retry = Number(h["retry-after"]);
    if (remaining !== undefined && Number(remaining) <= 0) {
      if (Number.isFinite(reset) && h["x-ratelimit-reset"]) return reset * 1000;
      if (Number.isFinite(resetDelta) && h["ratelimit-reset"]) return this.o.now() + resetDelta * 1000;
      if (Number.isFinite(retry) && h["retry-after"]) return this.o.now() + retry * 1000;
    }
    return undefined;
  }

  private async rawRequest(url: URL, headers: Record<string, string>, maxBytes: number, spoolDir?: string): Promise<RawResponse> {
    const h: Record<string, string> = { "user-agent": this.userAgent, accept: "*/*" };
    for (const [k, v] of Object.entries(headers)) {
      const lk = k.toLowerCase();
      if (lk === "cookie" || lk === "cookie2") continue; // never send cookies
      h[lk] = v;
    }
    const ctl = new AbortController();
    let timedOut = "";
    const abort = (why: string) => {
      timedOut = why;
      ctl.abort();
    };
    let timer: ReturnType<typeof setTimeout> = setTimeout(() => abort(`no response headers within ${this.o.timeoutMs} ms`), this.o.timeoutMs);
    const clear = () => clearTimeout(timer);
    let spool: { path: string; stream: ReturnType<typeof createWriteStream>; hash: ReturnType<typeof createHash> } | undefined;
    const dropSpool = async () => {
      if (!spool) return;
      spool.stream.destroy();
      await fsp.rm(spool.path, { force: true });
      spool = undefined;
    };
    try {
      let res: Response;
      try {
        res = await this.o.fetchImpl(url, { method: "GET", headers: h, redirect: "manual", credentials: "omit", signal: ctl.signal });
      } catch (e) {
        if (timedOut) throw new FetchError("timeout", `timeout (${timedOut}): ${url}`);
        throw new FetchError("network", `network error for ${url}: ${(e as Error).message}`);
      }
      const rh: Record<string, string> = {};
      res.headers.forEach((v, k) => (rh[k.toLowerCase()] = v));
      const declared = Number(rh["content-length"]);
      if (Number.isFinite(declared) && declared > maxBytes) {
        await res.body?.cancel().catch(() => {});
        throw new FetchError("too-large", `${url} declares ${declared} bytes, over the ${maxBytes} byte cap`);
      }
      const started = Date.now();
      const armIdle = () => {
        clearTimeout(timer);
        timer = setTimeout(() => abort(`no data for ${this.o.idleMs} ms`), this.o.idleMs);
      };
      armIdle();
      const chunks: Buffer[] = [];
      let total = 0;
      try {
        if (res.body) {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            armIdle();
            total += value.byteLength;
            if (total > maxBytes) {
              await reader.cancel().catch(() => {});
              throw new FetchError("too-large", `${url} passed the ${maxBytes} byte cap while downloading; stopped`);
            }
            const ceiling = this.o.ceilingBaseMs + (Math.max(total, Number.isFinite(declared) ? declared : 0) / this.o.minBytesPerSec) * 1000;
            if (Date.now() - started > ceiling) {
              await reader.cancel().catch(() => {});
              throw new FetchError("timeout", `timeout (overall ceiling ${Math.round(ceiling)} ms for ${total} bytes): ${url}`);
            }
            const buf = Buffer.from(value);
            if (!spool && spoolDir && total > this.o.memLimitBytes) {
              await fsp.mkdir(spoolDir, { recursive: true });
              const sp = path.join(spoolDir, `${randomBytes(8).toString("hex")}.part`);
              spool = { path: sp, stream: createWriteStream(sp), hash: createHash("sha256") };
              for (const c of chunks.splice(0)) {
                spool.hash.update(c);
                await writeChunk(spool.stream, c);
              }
            }
            if (spool) {
              spool.hash.update(buf);
              await writeChunk(spool.stream, buf);
            } else chunks.push(buf);
          }
        }
      } catch (e) {
        await dropSpool();
        if (e instanceof FetchError) throw e;
        if (timedOut) throw new FetchError("timeout", `timeout (${timedOut}) reading ${url}`);
        throw new FetchError("network", `network error reading ${url}: ${(e as Error).message}`);
      }
      if (spool) {
        const sp = spool;
        await new Promise<void>((resolve, reject) => sp.stream.end((err?: Error | null) => (err ? reject(err) : resolve())));
        return { status: res.status, headers: rh, body: Buffer.alloc(0), file: { path: sp.path, sha256: sp.hash.digest("hex"), bytes: total } };
      }
      return { status: res.status, headers: rh, body: Buffer.concat(chunks) };
    } finally {
      clear();
    }
  }

  private retryDelay(attempt: number, retryAfter?: string): number {
    if (retryAfter) {
      const secs = Number(retryAfter);
      let ms = NaN;
      if (Number.isFinite(secs)) ms = secs * 1000;
      else {
        const t = Date.parse(retryAfter);
        if (!Number.isNaN(t)) ms = t - this.o.now();
      }
      if (Number.isFinite(ms)) return Math.min(Math.max(ms, 0), this.o.maxRetryAfterMs);
    }
    return Math.min(this.o.backoffBaseMs * 2 ** attempt, this.o.maxRetryAfterMs);
  }

  /** One request with rate limiting and retries (no robots check, no redirect following). */
  private async attempt(url: URL, headers: Record<string, string>, maxBytes: number, spoolDir?: string): Promise<RawResponse & { attempts: number }> {
    let attempt = 0;
    for (;;) {
      await this.waitSlot(url.host);
      let res: RawResponse | undefined;
      let err: FetchError | undefined;
      try {
        res = await this.rawRequest(url, headers, maxBytes, spoolDir);
      } catch (e) {
        if (e instanceof FetchError && (e.code === "network" || e.code === "timeout")) err = e;
        else throw e;
      }
      let wait: number | undefined;
      if (res) {
        const reset = this.resetTime(res.headers);
        const limited = res.status === 429 || res.status === 403;
        if (reset !== undefined) {
          // Quota exhausted: pause this host until the stated time, for any status.
          this.blockedUntil.set(url.host, reset);
          if (limited) wait = Math.max(0, reset - this.o.now());
        } else if (res.status === 403 && res.headers["retry-after"]) {
          wait = this.retryDelay(attempt, res.headers["retry-after"]);
        } else if (res.status === 429) wait = this.retryDelay(attempt, res.headers["retry-after"]);
        else if (res.status >= 500) wait = this.retryDelay(attempt);
      } else wait = this.retryDelay(attempt);
      if (wait === undefined) return { ...res!, attempts: attempt + 1 };
      if (res?.file) await fsp.rm(res.file.path, { force: true });
      if (attempt >= this.o.maxRetries || wait > this.o.maxRateWaitMs) {
        if (res && wait > this.o.maxRateWaitMs) this.notice(`${url.host} asks for a ${Math.ceil(wait / 1000)} s wait, over the cap; giving up on ${url.pathname}`);
        if (err) throw err;
        return { ...res!, attempts: attempt + 1 };
      }
      // A stated reset time is waited for in waitSlot (and reported there); other delays here.
      if (!this.blockedUntil.has(url.host) || (this.blockedUntil.get(url.host) ?? 0) <= this.o.now()) await this.o.sleep(wait);
      attempt++;
    }
  }

  private robotsFor(url: URL): Promise<RobotsEntry> {
    const key = url.origin;
    let p = this.robotsCache.get(key);
    if (!p) {
      p = this.loadRobots(url);
      this.robotsCache.set(key, p);
    }
    return p;
  }

  /**
   * RFC 9309: follow up to five redirects (any host) for the robots file; 4xx means no
   * restrictions, 5xx or unreachable means do not fetch. The result applies to the original host.
   */
  private async loadRobots(url: URL): Promise<RobotsEntry> {
    let target = new URL("/robots.txt", url.origin);
    try {
      for (let hop = 0; hop <= 5; hop++) {
        const r = await this.attempt(target, {}, 512 * 1024);
        if (r.status >= 300 && r.status < 400 && r.headers.location) {
          target = this.checkUrl(new URL(r.headers.location, target).href);
          continue;
        }
        if (r.status >= 500 || r.status === 429) return { decision: "blocked" };
        if (r.status >= 400) return { decision: "none" };
        const group = groupFor(parseRobots(r.body.toString("utf8")), this.userAgent);
        if (group.crawlDelay !== undefined) this.delayMs.set(url.host, group.crawlDelay * 1000);
        return { decision: "ok", group };
      }
      return { decision: "none" }; // more than five hops: treated as unavailable (4xx)
    } catch {
      return { decision: "blocked" };
    }
  }

  private async robotsDecision(url: URL): Promise<RobotsDecision> {
    const r = await this.robotsFor(url);
    if (r.decision === "blocked") return "disallowed";
    if (r.decision === "none") return "unknown";
    return isAllowed(r.group!, url.pathname + url.search) ? "allowed" : "disallowed";
  }

  /** Check robots for a URL without fetching it. */
  async checkRobots(raw: string): Promise<RobotsDecision> {
    return this.robotsDecision(this.checkUrl(raw));
  }

  async get(raw: string, opts: GetOptions = {}): Promise<FetchResult> {
    let url = this.checkUrl(raw);
    const startHost = url.host;
    const maxBytes = opts.maxBytes ?? this.o.maxBytes;
    let robots: RobotsDecision = "unknown";
    for (let hop = 0; hop <= this.o.maxRedirects; hop++) {
      url = this.checkUrl(url.href);
      robots = await this.robotsDecision(url);
      if (robots === "disallowed") {
        throw new FetchError("robots", `robots.txt on ${url.host} disallows ${url.pathname} (or could not be read)`, "disallowed");
      }
      // Caller headers (e.g. an API token) are only sent to the host the caller asked for.
      const headers: Record<string, string> = { accept: opts.accept ?? "*/*" };
      if (url.host === startHost) Object.assign(headers, opts.headers ?? {});
      const r = await this.attempt(url, headers, maxBytes, opts.spoolDir);
      if (r.status >= 300 && r.status < 400 && r.headers.location) {
        try {
          url = new URL(r.headers.location, url);
        } catch {
          throw new FetchError("bad-url", `bad redirect target from ${url}`);
        }
        continue;
      }
      return {
        url: raw,
        finalUrl: url.href,
        status: r.status,
        ok: r.status >= 200 && r.status < 300,
        headers: r.headers,
        body: r.body,
        file: r.file,
        contentType: (r.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase(),
        robots,
        attempts: r.attempts,
      };
    }
    throw new FetchError("redirects", `too many redirects starting at ${raw}`);
  }
}

function writeChunk(stream: ReturnType<typeof createWriteStream>, buf: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.write(buf, (err) => (err ? reject(err) : resolve()));
  });
}
