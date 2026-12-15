// Polite HTTP client on Node's built-in fetch.
//  - robots.txt fetched and cached per host (4xx: no policy, allowed; 5xx or
//    network error: host treated as disallowed for this run)
//  - per-host rate limit, raised by Crawl-delay
//  - retries with exponential backoff on 429 and 5xx, honouring Retry-After
//  - timeouts and a download size cap
//  - generic User-Agent, no cookies, no credentials
//  - redirects followed by hand, robots and denylist re-checked on every hop
//
// Proxy note: Node's fetch only uses HTTPS_PROXY when NODE_USE_ENV_PROXY=1 is set
// at process start; cli.ts re-launches itself with that variable when needed.
import { groupFor, isAllowed, parseRobots, type RobotsGroup } from "./robots";
import type { RobotsDecision } from "./types";

export const DEFAULT_USER_AGENT = "dezeigner-collector/0.1";

/** Hosts whose terms forbid automated collection, plus document-sharing and pirate sites. */
const DENY: Array<{ test: RegExp; why: string }> = [
  { test: /(^|\.)mcmaster\.com$/, why: "McMaster-Carr terms forbid automated collection" },
  { test: /(^|\.)grabcad\.com$/, why: "GrabCAD terms forbid automated collection" },
  { test: /(^|\.)(scribd|slideshare|studocu|coursehero|vdoc|dokumen|ebin|epdf|pdfcoffee|pdfdrive)\.(com|net|pub|org|me|tips)$/, why: "document-sharing site" },
  { test: /(^|\.)(libgen|sci-hub|annas-archive|z-lib|zlibrary|zlib)[a-z0-9-]*\.[a-z.]+$/, why: "pirated books" },
];

export function denyReason(host: string): string | null {
  const h = host.toLowerCase();
  for (const d of DENY) if (d.test.test(h)) return d.why;
  return null;
}

export type FetchErrorCode = "denylist" | "robots" | "too-large" | "timeout" | "network" | "bad-url" | "redirects";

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

export interface FetchResult {
  url: string;
  finalUrl: string;
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  body: Buffer;
  contentType: string;
  robots: RobotsDecision;
  attempts: number;
}

export interface FetcherOptions {
  userAgent?: string;
  /** Minimum gap between requests to one host, ms. */
  minIntervalMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
  maxRetries?: number;
  backoffBaseMs?: number;
  maxRetryAfterMs?: number;
  maxRedirects?: number;
  /** Tests only: allow localhost and private addresses. */
  allowPrivateHosts?: boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
}

export interface GetOptions {
  headers?: Record<string, string>;
  accept?: string;
  maxBytes?: number;
}

interface RobotsEntry {
  decision: "ok" | "none" | "blocked";
  group?: RobotsGroup;
}

const PRIVATE_HOST =
  /^(localhost|.*\.localhost|.*\.local|.*\.internal|\[?::1\]?|\[?f[cd][0-9a-f]{2}:.*|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(1[6-9]|2\d|3[01])\..*|0\.0\.0\.0)$/i;

export class Fetcher {
  readonly userAgent: string;
  private o: Required<Omit<FetcherOptions, "fetchImpl">> & { fetchImpl: typeof fetch };
  private robotsCache = new Map<string, Promise<RobotsEntry>>();
  private nextSlot = new Map<string, number>();
  private delayMs = new Map<string, number>();

  constructor(opts: FetcherOptions = {}) {
    this.userAgent = opts.userAgent ?? DEFAULT_USER_AGENT;
    this.o = {
      userAgent: this.userAgent,
      minIntervalMs: opts.minIntervalMs ?? 1000,
      timeoutMs: opts.timeoutMs ?? 30_000,
      maxBytes: opts.maxBytes ?? 50 * 1024 * 1024,
      maxRetries: opts.maxRetries ?? 3,
      backoffBaseMs: opts.backoffBaseMs ?? 1000,
      maxRetryAfterMs: opts.maxRetryAfterMs ?? 120_000,
      maxRedirects: opts.maxRedirects ?? 5,
      allowPrivateHosts: opts.allowPrivateHosts ?? false,
      now: opts.now ?? Date.now,
      sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      fetchImpl: opts.fetchImpl ?? ((...a) => fetch(...a)),
    };
  }

  sleep(ms: number): Promise<void> {
    return this.o.sleep(ms);
  }

  /** Effective gap for a host: the larger of the default and its Crawl-delay. */
  intervalFor(host: string): number {
    return Math.max(this.o.minIntervalMs, this.delayMs.get(host) ?? 0);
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
    if (why) throw new FetchError("denylist", `refused ${u.hostname}: ${why}. This source is excluded by the plan.`);
    if (!this.o.allowPrivateHosts && PRIVATE_HOST.test(u.hostname)) throw new FetchError("bad-url", `refused private or local host ${u.hostname}`);
    return u;
  }

  private async waitSlot(host: string): Promise<void> {
    const now = this.o.now();
    const at = Math.max(now, this.nextSlot.get(host) ?? 0);
    // Reserve the slot before sleeping so concurrent callers queue behind it.
    this.nextSlot.set(host, at + this.intervalFor(host));
    if (at > now) await this.o.sleep(at - now);
  }

  private async rawRequest(url: URL, headers: Record<string, string>, maxBytes: number): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
    const h: Record<string, string> = { "user-agent": this.userAgent, accept: "*/*" };
    for (const [k, v] of Object.entries(headers)) {
      const lk = k.toLowerCase();
      if (lk === "cookie" || lk === "cookie2") continue; // never send cookies
      h[lk] = v;
    }
    const signal = AbortSignal.timeout(this.o.timeoutMs);
    let res: Response;
    try {
      res = await this.o.fetchImpl(url, { method: "GET", headers: h, redirect: "manual", credentials: "omit", signal });
    } catch (e) {
      if (signal.aborted) throw new FetchError("timeout", `timeout after ${this.o.timeoutMs} ms: ${url}`);
      throw new FetchError("network", `network error for ${url}: ${(e as Error).message}`);
    }
    const rh: Record<string, string> = {};
    res.headers.forEach((v, k) => (rh[k.toLowerCase()] = v));
    const declared = Number(rh["content-length"]);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new FetchError("too-large", `${url} declares ${declared} bytes, over the ${maxBytes} byte cap`);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new FetchError("too-large", `${url} is over the ${maxBytes} byte cap`);
          }
          chunks.push(Buffer.from(value));
        }
      }
    } catch (e) {
      if (e instanceof FetchError) throw e;
      if (signal.aborted) throw new FetchError("timeout", `timeout after ${this.o.timeoutMs} ms reading ${url}`);
      throw new FetchError("network", `network error reading ${url}: ${(e as Error).message}`);
    }
    return { status: res.status, headers: rh, body: Buffer.concat(chunks) };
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
  private async attempt(url: URL, headers: Record<string, string>, maxBytes: number): Promise<{ status: number; headers: Record<string, string>; body: Buffer; attempts: number }> {
    let attempt = 0;
    for (;;) {
      await this.waitSlot(url.host);
      let res: { status: number; headers: Record<string, string>; body: Buffer } | undefined;
      let err: FetchError | undefined;
      try {
        res = await this.rawRequest(url, headers, maxBytes);
      } catch (e) {
        if (e instanceof FetchError && (e.code === "network" || e.code === "timeout")) err = e;
        else throw e;
      }
      const retryable = err !== undefined || (res !== undefined && (res.status === 429 || res.status >= 500));
      if (!retryable && res) return { ...res, attempts: attempt + 1 };
      if (attempt >= this.o.maxRetries) {
        if (err) throw err;
        return { ...res!, attempts: attempt + 1 };
      }
      await this.o.sleep(this.retryDelay(attempt, res?.headers["retry-after"]));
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

  private async loadRobots(url: URL): Promise<RobotsEntry> {
    const robotsUrl = new URL("/robots.txt", url.origin);
    try {
      let target = robotsUrl;
      for (let hop = 0; hop <= 3; hop++) {
        const r = await this.attempt(target, {}, 512 * 1024);
        if (r.status >= 300 && r.status < 400 && r.headers.location) {
          // robots.txt may redirect (e.g. http to https); stay on the same host.
          const next = new URL(r.headers.location, target);
          if (next.host !== robotsUrl.host) return { decision: "none" };
          target = next;
          continue;
        }
        if (r.status >= 500 || r.status === 429) return { decision: "blocked" };
        if (r.status >= 400) return { decision: "none" };
        const group = groupFor(parseRobots(r.body.toString("utf8")), this.userAgent);
        if (group.crawlDelay !== undefined) this.delayMs.set(url.host, group.crawlDelay * 1000);
        return { decision: "ok", group };
      }
      return { decision: "none" };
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
      const r = await this.attempt(url, headers, maxBytes);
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
        contentType: (r.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase(),
        robots,
        attempts: r.attempts,
      };
    }
    throw new FetchError("redirects", `too many redirects starting at ${raw}`);
  }
}
