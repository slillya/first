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
// Private-address protection: literal addresses are classified with net.BlockList
// (loopback, private, link-local, shared, mapped and compatible IPv6 forms) and
// names such as localhost or metadata hosts are refused. On direct connections
// names are also resolved here and refused if any answer is private. Limits:
// the lookup is a pre-check (a DNS answer that changes between check and connect
// is not caught; closing that needs an undici Agent with connect.lookup, which
// is only a transitive dependency here), and behind a proxy the proxy resolves
// names, so the local check cannot see the real address.
//
// Proxy note: Node's fetch only uses HTTPS_PROXY when NODE_USE_ENV_PROXY=1 is set
// at process start; cli.ts re-launches itself with that variable when needed.
import { createHash, randomBytes } from "node:crypto";
import { promises as dnsp } from "node:dns";
import { createWriteStream, promises as fsp } from "node:fs";
import net from "node:net";
import type { Writable } from "node:stream";
import path from "node:path";
import { groupFor, isAllowed, parseRobots, type RobotsGroup } from "./robots";
import type { RobotsDecision } from "./types";
import { redactUrl } from "./urlutil";

export const DEFAULT_USER_AGENT = "dezeigner-collector/0.1";

interface DenyGroup {
  hosts: string[];
  why: string;
  /** Also match the brand name under any listed public suffix (scribd.co.uk for scribd.com). */
  anySuffix?: boolean;
}

/** Public suffixes written out explicitly; used to match country variants of a brand name. */
const PUBLIC_SUFFIXES = ["com", "net", "org", "pub", "me", "tips", "co", "io", "info", "biz", "eu", "de", "fr", "es", "it", "nl", "pl", "ru", "ca", "se", "ch", "at", "be", "jp", "cn", "in", "br", "mx", "co.uk", "org.uk", "com.au", "co.nz", "co.za", "co.jp", "co.in", "com.br", "com.mx", "com.cn", "com.tr", "com.sg"];

/** Hosts matched with their subdomains. Reasons are from docs/dezeigner-sources.md, "Do not collect". */
const DENY_HOSTS: DenyGroup[] = [
  { hosts: ["mcmaster.com"], why: "McMaster-Carr terms forbid automated collection", anySuffix: true },
  { hosts: ["grabcad.com"], why: "GrabCAD terms forbid automated collection", anySuffix: true },
  { hosts: ["traceparts.com"], why: "TraceParts terms restrict bulk use and redistribution of CAD", anySuffix: true },
  { hosts: ["3dcontentcentral.com"], why: "3D ContentCentral terms restrict redistribution", anySuffix: true },
  { hosts: ["misumi-ec.com", "misumi.co.jp"], why: "Misumi CAD downloads are for personal design use only" },
  { hosts: ["ifixit.com"], why: "iFixit terms bar training models on its content", anySuffix: true },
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

/** Document-sharing and pirate brand names, matched under any listed public suffix. */
const DENY_BRANDS: Array<{ names: string[]; why: string }> = [
  { names: ["scribd", "slideshare", "studocu", "coursehero", "vdoc", "dokumen", "ebin", "epdf", "pdfcoffee", "pdfdrive"], why: "document-sharing site" },
];
const DENY_PIRATE = /(^|\.)(libgen|sci-hub|annas-archive|z-lib|zlibrary|zlib)[a-z0-9-]*\.[a-z.]+$/;

/** Host in lower case without any trailing dots. */
export function normaliseHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, "");
}

function underSuffix(h: string, name: string): boolean {
  return PUBLIC_SUFFIXES.some((sfx) => h === `${name}.${sfx}` || h.endsWith(`.${name}.${sfx}`));
}

export function denyReason(host: string): string | null {
  const h = normaliseHost(host);
  for (const g of DENY_HOSTS) {
    if (g.hosts.some((d) => h === d || h.endsWith("." + d))) return g.why;
    if (g.anySuffix && g.hosts.some((d) => underSuffix(h, d.slice(0, d.indexOf("."))))) return g.why;
  }
  for (const b of DENY_BRANDS) if (b.names.some((n) => underSuffix(h, n))) return b.why;
  if (DENY_PIRATE.test(h)) return "pirated books";
  return null;
}

/** Every denied host, for tests and the doctor. */
export const DENIED_HOSTS: string[] = DENY_HOSTS.flatMap((g) => g.hosts);

// ---- private address classification ----

const BLOCK = new net.BlockList();
for (const [a, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) BLOCK.addSubnet(a, bits, "ipv4");
BLOCK.addAddress("::", "ipv6");
BLOCK.addAddress("::1", "ipv6");
for (const [a, bits] of [["::", 96], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8]] as const) BLOCK.addSubnet(a, bits, "ipv6");

/** True when a literal IPv4 or IPv6 address is loopback, private, link-local, shared, mapped or otherwise not public. */
export function isPrivateAddress(addr: string): boolean {
  const a = addr.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const fam = net.isIP(a);
  if (!fam) return false;
  if (BLOCK.check(a, fam === 4 ? "ipv4" : "ipv6")) return true;
  // Mapped and compatible forms carry an IPv4 address in the last 32 bits; check it too.
  if (fam === 6) {
    const m = /^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/i.exec(a);
    if (m && BLOCK.check(m[1], "ipv4")) return true;
  }
  return false;
}

const PRIVATE_NAME = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.localdomain|.*\.lan|.*\.home\.arpa|metadata|metadata\.goog|instance-data|kubernetes|kubernetes\.default)$/i;

/** Reason a host spelling is refused as private, or null. Names are not resolved here. */
export function privateHostReason(host: string): string | null {
  const h = normaliseHost(host).replace(/^\[|\]$/g, "");
  if (net.isIP(h)) return isPrivateAddress(h) ? "private, loopback or link-local address" : null;
  if (PRIVATE_NAME.test(h)) return "local or internal name";
  if (!h.includes(".")) return "single-label name";
  return null;
}

export type FetchErrorCode = "denylist" | "robots" | "too-large" | "timeout" | "network" | "bad-url" | "redirects" | "rate-limit" | "too-slow" | "bad-request" | "disk-full";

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
  /** After rateGraceMs of body time, the average rate must stay above minBytesPerSec or the download is dropped. */
  rateGraceMs?: number;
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
  /** Resolve names and refuse private answers. Default: on for direct connections, off behind a proxy. */
  checkResolution?: boolean;
  resolver?: (host: string) => Promise<string[]>;
  /** Opens the spool file; replaceable in tests. */
  openSpool?: (file: string) => Writable;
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
  reason?: string;
}

interface Spool {
  path: string;
  stream: Writable;
  hash: ReturnType<typeof createHash>;
  error?: Error;
}

interface RawResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  file?: SpooledFile;
}

/**
 * User-Agent with the owner's optional contact appended. Only DEZEIGNER_CONTACT is read and it is
 * never logged. Only printable ASCII is accepted (anything else makes every request throw).
 */
export function userAgentFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.DEZEIGNER_CONTACT ?? "").trim();
  if (!raw) return DEFAULT_USER_AGENT;
  if (!/^[\x20-\x7e]+$/.test(raw)) throw new Error("DEZEIGNER_CONTACT must contain printable ASCII characters only; fix or unset it");
  const contact = raw.replace(/[()]/g, " ").trim().slice(0, 200);
  return contact ? `${DEFAULT_USER_AGENT} (${contact})` : DEFAULT_USER_AGENT;
}

/** Longest delay Node's timers accept; larger values wrap to 1 ms. */
export const MAX_TIMER_MS = 2 ** 31 - 1;
/** Longest Crawl-delay honoured; a larger one skips the host. */
export const MAX_CRAWL_DELAY_S = 60;

function proxied(env: NodeJS.ProcessEnv): boolean {
  return !!(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy);
}

export class Fetcher {
  readonly userAgent: string;
  /** Called with a short message when the fetcher waits for a rate-limit reset. */
  onNotice?: (msg: string) => void;
  private o: Required<Omit<FetcherOptions, "fetchImpl" | "userAgent" | "env" | "checkResolution">> & { fetchImpl: typeof fetch; checkResolution: boolean };
  private resolved = new Map<string, Promise<void>>();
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
      rateGraceMs: opts.rateGraceMs ?? 60_000,
      minBytesPerSec: opts.minBytesPerSec ?? 8 * 1024,
      memLimitBytes: opts.memLimitBytes ?? 4 * 1024 * 1024,
      maxBytes: opts.maxBytes ?? 50 * 1024 * 1024,
      maxRetries: opts.maxRetries ?? 3,
      backoffBaseMs: opts.backoffBaseMs ?? 1000,
      maxRetryAfterMs: opts.maxRetryAfterMs ?? 120_000,
      maxRateWaitMs: opts.maxRateWaitMs ?? 600_000,
      maxRedirects: opts.maxRedirects ?? 5,
      allowPrivateHosts: opts.allowPrivateHosts ?? false,
      checkResolution: opts.checkResolution ?? !(opts.allowPrivateHosts || proxied(opts.env ?? process.env)),
      resolver: opts.resolver ?? (async (h) => (await dnsp.lookup(h, { all: true })).map((r) => r.address)),
      openSpool: opts.openSpool ?? ((f) => createWriteStream(f)),
      now: opts.now ?? Date.now,
      sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      fetchImpl: opts.fetchImpl ?? ((...a) => fetch(...a)),
    };
  }

  get defaultMaxBytes(): number {
    return this.o.maxBytes;
  }

  /** Sleep, never longer than a timer can hold. */
  sleep(ms: number): Promise<void> {
    const n = Number.isFinite(ms) ? Math.min(Math.max(0, ms), MAX_TIMER_MS) : 0;
    return this.o.sleep(n);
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
      throw new FetchError("bad-url", "not a valid URL");
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new FetchError("bad-url", `only http and https are allowed: ${redactUrl(raw)}`);
    if (u.username || u.password) throw new FetchError("bad-url", `refused ${u.host}: URLs with embedded credentials are never fetched`);
    const why = denyReason(u.hostname);
    if (why) throw new FetchError("denylist", `refused ${u.hostname}: ${why}. This source is excluded by the plan. No request was made; download the file by hand and place it in the inbox folder (inbox/ in the data folder), then run "collect inbox".`);
    if (!this.o.allowPrivateHosts) {
      const priv = privateHostReason(u.hostname);
      if (priv) throw new FetchError("bad-url", `refused ${u.hostname}: ${priv}`);
    }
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
      await this.sleep(wait);
      this.blockedUntil.delete(host);
      now = this.o.now();
    }
    const at = Math.max(now, this.nextSlot.get(host) ?? 0);
    // Reserve the slot before sleeping so concurrent callers queue behind it.
    this.nextSlot.set(host, at + this.intervalFor(host));
    if (at > now) await this.sleep(at - now);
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

  private async rawRequest(url: URL, headers: Record<string, string>, maxBytes: number, spoolDir?: string, softCap = false): Promise<RawResponse> {
    const shown = redactUrl(url.href);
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
    let timer: ReturnType<typeof setTimeout> = setTimeout(() => abort(`no response headers within ${this.o.timeoutMs} ms`), Math.min(this.o.timeoutMs, MAX_TIMER_MS));
    let spool: Spool | undefined;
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
        if (timedOut) throw new FetchError("timeout", `timeout (${timedOut}): ${shown}`);
        // A TypeError without a cause is the request being malformed (e.g. a bad header value), not the network.
        if (e instanceof TypeError && !(e as { cause?: unknown }).cause) throw new FetchError("bad-request", `request could not be built for ${shown}: ${e.message}`);
        throw new FetchError("network", `network error for ${shown}: ${(e as Error).message}`);
      }
      const rh: Record<string, string> = {};
      res.headers.forEach((v, k) => (rh[k.toLowerCase()] = v));
      const declared = Number(rh["content-length"]);
      if (!softCap && Number.isFinite(declared) && declared > maxBytes) {
        await res.body?.cancel().catch(() => {});
        throw new FetchError("too-large", `${shown} declares ${declared} bytes, over the ${maxBytes} byte cap`);
      }
      const started = Date.now();
      const armIdle = () => {
        clearTimeout(timer);
        timer = setTimeout(() => abort(`no data for ${this.o.idleMs} ms`), Math.min(this.o.idleMs, MAX_TIMER_MS));
      };
      armIdle();
      const chunks: Buffer[] = [];
      let total = 0;
      let truncated = false;
      try {
        if (res.body) {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            armIdle();
            let buf = Buffer.from(value);
            total += buf.length;
            if (total > maxBytes) {
              await reader.cancel().catch(() => {});
              if (!softCap) throw new FetchError("too-large", `${shown} passed the ${maxBytes} byte cap while downloading; stopped`);
              buf = buf.subarray(0, buf.length - (total - maxBytes)); // robots.txt: use the first part
              total = maxBytes;
              truncated = true;
            }
            // Average rate over the bytes actually received, once the grace period has passed.
            const elapsed = Date.now() - started;
            if (elapsed > this.o.rateGraceMs && total / (elapsed / 1000) < this.o.minBytesPerSec) {
              await reader.cancel().catch(() => {});
              throw new FetchError("too-slow", `download too slow (${Math.round(total / (elapsed / 1000))} bytes/s after ${Math.round(elapsed / 1000)} s, minimum ${this.o.minBytesPerSec}): ${shown}`);
            }
            if (!spool && spoolDir && total > this.o.memLimitBytes) {
              await fsp.mkdir(spoolDir, { recursive: true });
              const sp = path.join(spoolDir, `${randomBytes(8).toString("hex")}.part`);
              const created = { path: sp, stream: this.o.openSpool(sp), hash: createHash("sha256") } as Spool;
              created.stream.on("error", (err) => (created.error = err));
              spool = created;
              for (const c of chunks.splice(0)) {
                created.hash.update(c);
                await writeChunk(created, c);
              }
            }
            const active = spool as Spool | undefined;
            if (active) {
              active.hash.update(buf);
              await writeChunk(active, buf);
            } else chunks.push(buf);
            if (truncated) break;
          }
        }
      } catch (e) {
        await dropSpool();
        if (e instanceof FetchError) throw e;
        if ((e as NodeJS.ErrnoException).code === "ENOSPC" || (e as NodeJS.ErrnoException).code === "EDQUOT") {
          throw new FetchError("disk-full", `disk full while writing the download of ${shown}; stopping the run. Free space and run again (the manifest keeps what finished).`);
        }
        if (e && (e as { spool?: boolean }).spool) throw new FetchError("bad-request", `could not write the temporary file for ${shown}: ${(e as Error).message}`);
        if (timedOut) throw new FetchError("timeout", `timeout (${timedOut}) reading ${shown}`);
        throw new FetchError("network", `network error reading ${shown}: ${(e as Error).message}`);
      }
      if (spool) {
        const sp = spool;
        try {
          await new Promise<void>((resolve, reject) => {
            if (sp.error) return reject(sp.error);
            sp.stream.once("error", reject);
            sp.stream.end((err?: Error | null) => (err ? reject(err) : resolve()));
          });
        } catch (e) {
          await dropSpool();
          const code = (e as NodeJS.ErrnoException).code;
          if (code === "ENOSPC" || code === "EDQUOT") throw new FetchError("disk-full", `disk full while writing the download of ${shown}; stopping the run. Free space and run again.`);
          throw new FetchError("bad-request", `could not write the temporary file for ${shown}: ${(e as Error).message}`);
        }
        return { status: res.status, headers: rh, body: Buffer.alloc(0), file: { path: sp.path, sha256: sp.hash.digest("hex"), bytes: total } };
      }
      return { status: res.status, headers: rh, body: Buffer.concat(chunks) };
    } finally {
      clearTimeout(timer);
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
  /** Refuse names that resolve to private addresses (direct connections only). */
  private guardResolution(url: URL): Promise<void> {
    if (!this.o.checkResolution) return Promise.resolve();
    const host = normaliseHost(url.hostname).replace(/^\[|\]$/g, "");
    if (net.isIP(host)) return Promise.resolve();
    let p = this.resolved.get(host);
    if (!p) {
      p = (async () => {
        let addrs: string[];
        try {
          addrs = await this.o.resolver(host);
        } catch (e) {
          throw new FetchError("network", `could not resolve ${host}: ${(e as Error).message}`);
        }
        const bad = addrs.find((a) => isPrivateAddress(a));
        if (bad) throw new FetchError("bad-url", `refused ${host}: it resolves to a private address`);
      })();
      this.resolved.set(host, p);
    }
    return p;
  }

  private async attempt(url: URL, headers: Record<string, string>, maxBytes: number, spoolDir?: string, softCap = false): Promise<RawResponse & { attempts: number }> {
    let attempt = 0;
    await this.guardResolution(url);
    for (;;) {
      await this.waitSlot(url.host);
      let res: RawResponse | undefined;
      let err: FetchError | undefined;
      try {
        res = await this.rawRequest(url, headers, maxBytes, spoolDir, softCap);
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
      if (!this.blockedUntil.has(url.host) || (this.blockedUntil.get(url.host) ?? 0) <= this.o.now()) await this.sleep(wait);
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
   * Only the first 500 KiB are parsed. A Crawl-delay above the cap skips the host.
   */
  private async loadRobots(url: URL): Promise<RobotsEntry> {
    let target = new URL("/robots.txt", url.origin);
    try {
      for (let hop = 0; hop <= 5; hop++) {
        const r = await this.attempt(target, {}, 500 * 1024, undefined, true);
        if (r.status >= 300 && r.status < 400) {
          if (!r.headers.location) return { decision: "blocked", reason: `robots.txt on ${url.host} answered ${r.status} without a Location` };
          target = this.checkUrl(new URL(r.headers.location, target).href);
          continue;
        }
        if (r.status >= 500 || r.status === 429) return { decision: "blocked", reason: `robots.txt on ${url.host} answered ${r.status}` };
        if (r.status >= 400) return { decision: "none" };
        const group = groupFor(parseRobots(r.body.toString("utf8")), this.userAgent);
        if (group.crawlDelay !== undefined) {
          if (group.crawlDelay > MAX_CRAWL_DELAY_S) {
            const reason = `${url.host} asks for a Crawl-delay of ${group.crawlDelay} s, over the ${MAX_CRAWL_DELAY_S} s cap: host skipped`;
            this.notice(reason);
            return { decision: "blocked", reason };
          }
          this.delayMs.set(url.host, group.crawlDelay * 1000);
        }
        return { decision: "ok", group };
      }
      return { decision: "none" }; // more than five hops: treated as unavailable (4xx)
    } catch (e) {
      // Only network-level trouble counts as "robots.txt unreachable"; anything else is a real error.
      if (e instanceof FetchError && ["network", "timeout", "denylist", "bad-url", "redirects", "too-slow", "too-large"].includes(e.code)) return { decision: "blocked", reason: `robots.txt on ${url.host} could not be read (${e.code})` };
      throw e;
    }
  }

  private async robotsCheck(url: URL): Promise<{ decision: RobotsDecision; reason?: string }> {
    const r = await this.robotsFor(url);
    if (r.decision === "blocked") return { decision: "disallowed", reason: r.reason };
    if (r.decision === "none") return { decision: "unknown" };
    return { decision: isAllowed(r.group!, url.pathname + url.search) ? "allowed" : "disallowed" };
  }

  /** Check robots for a URL without fetching it. */
  async checkRobots(raw: string): Promise<RobotsDecision> {
    return (await this.robotsCheck(this.checkUrl(raw))).decision;
  }

  async get(raw: string, opts: GetOptions = {}): Promise<FetchResult> {
    let url = this.checkUrl(raw);
    const startOrigin = url.origin;
    const maxBytes = opts.maxBytes ?? this.o.maxBytes;
    let robots: RobotsDecision = "unknown";
    for (let hop = 0; hop <= this.o.maxRedirects; hop++) {
      url = this.checkUrl(url.href);
      await this.guardResolution(url);
      const rc = await this.robotsCheck(url);
      robots = rc.decision;
      if (robots === "disallowed") {
        throw new FetchError("robots", rc.reason ?? `robots.txt on ${url.host} disallows ${url.pathname}`, "disallowed");
      }
      // Caller headers (e.g. an API token) are only sent to the origin (scheme, host, port) the caller asked for.
      const headers: Record<string, string> = { accept: opts.accept ?? "*/*" };
      if (url.origin === startOrigin) Object.assign(headers, opts.headers ?? {});
      const r = await this.attempt(url, headers, maxBytes, opts.spoolDir);
      if (r.status >= 300 && r.status < 400 && r.headers.location) {
        try {
          url = new URL(r.headers.location, url);
        } catch {
          throw new FetchError("bad-url", `bad redirect target from ${redactUrl(url.href)}`);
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
    throw new FetchError("redirects", `too many redirects starting at ${redactUrl(raw)}`);
  }
}

function writeChunk(spool: { stream: Writable; error?: Error }, buf: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (spool.error) return reject(Object.assign(spool.error, { spool: true }));
    spool.stream.write(buf, (err) => (err ? reject(Object.assign(err, { spool: true })) : resolve()));
  });
}
