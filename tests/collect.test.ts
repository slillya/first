// Collector framework tests. All HTTP goes to a local fixture server on 127.0.0.1.
// Every payload below is SYNTHETIC: hand-written in the documented shape of the
// real service, not recorded from it.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readdir, readFile, rm, writeFile, appendFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main, parseArgs } from "../pipeline/collect/cli";
import { denyReason, Fetcher, FetchError, type FetcherOptions } from "../pipeline/collect/fetcher";
import { extractLinks, htmlTitle } from "../pipeline/collect/html";
import { groupFor, isAllowed, parseRobots } from "../pipeline/collect/robots";
import { loadSeeds, runConnector, summariseManifest } from "../pipeline/collect/runner";
import { connectors } from "../pipeline/collect/sources";
import { createDatasets, DATASET_POSITIONS, parseZenodoSearch } from "../pipeline/collect/sources/datasets";
import { createDatasheets } from "../pipeline/collect/sources/datasheets";
import { createNasa, ntrsFetchable, parseNtrsSearch } from "../pipeline/collect/sources/nasa";
import { openCourseware } from "../pipeline/collect/sources/open-courseware";
import { createOpenHardware, summariseCommit, summariseIssues } from "../pipeline/collect/sources/open-hardware";
import { countRecords, recallKind, recalls } from "../pipeline/collect/sources/recalls";
import { createStackExchange, parseQuestionPage } from "../pipeline/collect/sources/stackexchange";
import { usGov } from "../pipeline/collect/sources/us-gov";
import { categoryFromUrl, createWikipedia, parseCategoryMembers, parseExtract } from "../pipeline/collect/sources/wikipedia";
import { cadFilesFromTree, parseRepoMeta, parseRepoUrl } from "../pipeline/collect/github";
import { extFor, sha256Hex, Store } from "../pipeline/collect/store";
import type { Connector, Logger, Seed } from "../pipeline/collect/types";

// ---------- helpers ----------

type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
interface Hit {
  path: string;
  host: string;
  headers: IncomingMessage["headers"];
}

let server: Server;
let base: string;
let hits: Hit[];
let routes: Map<string, Handler>;
let root: string;

function route(p: string, h: Handler) {
  routes.set(p, h);
}
function text(body: string, type = "text/plain", status = 200, extra: Record<string, string> = {}): Handler {
  return (_req, res) => {
    res.writeHead(status, { "content-type": type, ...extra });
    res.end(body);
  };
}
function json(obj: unknown, status = 200): Handler {
  return text(JSON.stringify(obj), "application/json", status);
}

beforeEach(async () => {
  hits = [];
  routes = new Map();
  root = await mkdtemp(path.join(os.tmpdir(), "collect-test-"));
  server = createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    hits.push({ path: u.pathname + u.search, host: req.headers.host ?? "", headers: req.headers });
    const h = routes.get(u.pathname);
    if (h) return void (await h(req, res));
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  await rm(root, { recursive: true, force: true });
});

class Clock {
  t = 1_000_000;
  slept: number[] = [];
  now = () => this.t;
  sleep = async (ms: number) => {
    this.slept.push(ms);
    this.t += ms;
  };
}

function makeFetcher(over: FetcherOptions = {}) {
  const clock = new Clock();
  const f = new Fetcher({ allowPrivateHosts: true, now: clock.now, sleep: clock.sleep, ...over });
  return { f, clock };
}

const silent: Logger & { lines: string[] } = {
  lines: [],
  info(m) {
    this.lines.push(m);
  },
  warn(m) {
    this.lines.push("WARN " + m);
  },
  error(m) {
    this.lines.push("ERROR " + m);
  },
};
const mkLog = (): Logger & { lines: string[] } => ({ ...silent, lines: [] });
const seed = (url: string, extra: Partial<Seed> = {}): Seed => ({ url, title: "t", license: "CC-BY-4.0", verified: false, ...extra });
const robotsHits = () => hits.filter((h) => h.path === "/robots.txt").length;

// ---------- robots parser ----------

describe("robots.txt parser", () => {
  const txt = `
# comment
User-agent: *
Disallow: /private/
Allow: /private/public/
Disallow: /*.pdf$
Crawl-delay: 5

User-agent: dezeigner-collector
Disallow: /only-us/
`;
  it("picks the most specific group for our agent, else *", () => {
    const g = parseRobots(txt);
    expect(isAllowed(groupFor(g, "dezeigner-collector/0.1"), "/only-us/x")).toBe(false);
    expect(isAllowed(groupFor(g, "dezeigner-collector/0.1"), "/private/x")).toBe(true);
    expect(isAllowed(groupFor(g, "otherbot/1"), "/private/x")).toBe(false);
    expect(groupFor(g, "otherbot/1").crawlDelay).toBe(5);
    expect(groupFor(g, "dezeigner-collector/0.1").crawlDelay).toBeUndefined();
  });
  it("uses longest match, Allow winning ties, with * and $", () => {
    const g = groupFor(parseRobots(txt), "otherbot/1");
    expect(isAllowed(g, "/private/public/a")).toBe(true);
    expect(isAllowed(g, "/private/a")).toBe(false);
    expect(isAllowed(g, "/doc/a.pdf")).toBe(false);
    expect(isAllowed(g, "/doc/a.pdf?x=1")).toBe(true); // $ anchors the end
    expect(isAllowed(g, "/")).toBe(true);
    const tie = groupFor(parseRobots("User-agent: *\nDisallow: /a\nAllow: /a"), "x");
    expect(isAllowed(tie, "/a")).toBe(true);
  });
  it("treats empty Disallow as allow-all and shares one group across stacked agents", () => {
    const g = parseRobots("User-agent: a\nUser-agent: b\nDisallow:\n");
    expect(g).toHaveLength(1);
    expect(g[0].agents).toEqual(["a", "b"]);
    expect(isAllowed(groupFor(g, "a/1"), "/anything")).toBe(true);
  });
  it("always allows /robots.txt itself", () => {
    expect(isAllowed(groupFor(parseRobots("User-agent: *\nDisallow: /"), "x"), "/robots.txt")).toBe(true);
  });
});

// ---------- fetcher ----------

describe("fetcher: robots", () => {
  it("refuses a disallowed path without requesting it", async () => {
    route("/robots.txt", text("User-agent: *\nDisallow: /secret/"));
    route("/secret/a", text("nope"));
    const { f } = makeFetcher();
    await expect(f.get(`${base}/secret/a`)).rejects.toMatchObject({ code: "robots", robots: "disallowed" });
    expect(hits.some((h) => h.path === "/secret/a")).toBe(false);
  });
  it("allows when robots.txt allows, caching it per host", async () => {
    route("/robots.txt", text("User-agent: *\nDisallow: /secret/"));
    route("/ok", text("fine"));
    const { f } = makeFetcher();
    const a = await f.get(`${base}/ok`);
    await f.get(`${base}/ok`);
    expect(a.robots).toBe("allowed");
    expect(robotsHits()).toBe(1);
  });
  it("treats a 4xx robots.txt as no policy (unknown, allowed)", async () => {
    route("/ok", text("fine"));
    const { f } = makeFetcher();
    const r = await f.get(`${base}/ok`);
    expect(r.status).toBe(200);
    expect(r.robots).toBe("unknown");
  });
  it("treats a 5xx robots.txt as host disallowed for the run", async () => {
    route("/robots.txt", text("boom", "text/plain", 500));
    route("/ok", text("fine"));
    const { f } = makeFetcher({ maxRetries: 1 });
    await expect(f.get(`${base}/ok`)).rejects.toMatchObject({ code: "robots" });
    expect(hits.some((h) => h.path === "/ok")).toBe(false);
  });
  it("treats an unreachable robots.txt host as disallowed", async () => {
    const { f } = makeFetcher({ maxRetries: 0 });
    await expect(f.get("http://127.0.0.1:1/ok")).rejects.toMatchObject({ code: "robots" });
  });
});

describe("fetcher: rate limiting", () => {
  it("waits one second between requests to a host", async () => {
    route("/a", text("a"));
    route("/b", text("b"));
    const { f, clock } = makeFetcher();
    await f.get(`${base}/a`); // robots.txt then /a
    await f.get(`${base}/b`);
    expect(clock.slept.length).toBe(2);
    expect(clock.slept.every((ms) => ms === 1000)).toBe(true);
  });
  it("raises the gap to the Crawl-delay", async () => {
    route("/robots.txt", text("User-agent: *\nCrawl-delay: 4"));
    route("/a", text("a"));
    route("/b", text("b"));
    const { f, clock } = makeFetcher();
    await f.get(`${base}/a`);
    await f.get(`${base}/b`);
    expect(f.intervalFor(new URL(base).host)).toBe(4000);
    expect(Math.max(...clock.slept)).toBe(4000);
  });
});

describe("fetcher: retries", () => {
  it("retries a 429 honouring Retry-After", async () => {
    let n = 0;
    route("/x", (_q, res) => {
      if (n++ === 0) {
        res.writeHead(429, { "retry-after": "7" });
        return void res.end();
      }
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
    });
    const { f, clock } = makeFetcher();
    const r = await f.get(`${base}/x`);
    expect(r.status).toBe(200);
    expect(r.attempts).toBe(2);
    expect(clock.slept).toContain(7000);
  });
  it("backs off exponentially on 5xx, then gives up returning the last response", async () => {
    route("/x", text("err", "text/plain", 503));
    const { f, clock } = makeFetcher({ maxRetries: 3 });
    const r = await f.get(`${base}/x`);
    expect(r.status).toBe(503);
    expect(r.ok).toBe(false);
    expect(r.attempts).toBe(4);
    expect(hits.filter((h) => h.path === "/x")).toHaveLength(4);
    expect(clock.slept).toEqual(expect.arrayContaining([2000, 4000]));
  });
  it("caps an absurd Retry-After", async () => {
    let n = 0;
    route("/x", (_q, res) => {
      res.writeHead(n++ ? 200 : 429, { "retry-after": "99999" });
      res.end("x");
    });
    const { f, clock } = makeFetcher({ maxRetryAfterMs: 5000 });
    await f.get(`${base}/x`);
    expect(Math.max(...clock.slept)).toBe(5000);
  });
  it("does not retry a 404", async () => {
    const { f } = makeFetcher();
    const r = await f.get(`${base}/missing`);
    expect(r.status).toBe(404);
    expect(r.attempts).toBe(1);
  });
});

describe("fetcher: redirects", () => {
  it("follows a redirect", async () => {
    route("/old", (_q, res) => {
      res.writeHead(302, { location: "/new" });
      res.end();
    });
    route("/new", text("here"));
    const { f } = makeFetcher();
    const r = await f.get(`${base}/old`);
    expect(r.status).toBe(200);
    expect(r.finalUrl).toBe(`${base}/new`);
    expect(r.body.toString()).toBe("here");
  });
  it("re-checks robots for the redirect target", async () => {
    route("/robots.txt", text("User-agent: *\nDisallow: /blocked"));
    route("/old", (_q, res) => {
      res.writeHead(301, { location: "/blocked" });
      res.end();
    });
    route("/blocked", text("secret"));
    const { f } = makeFetcher();
    await expect(f.get(`${base}/old`)).rejects.toMatchObject({ code: "robots" });
    expect(hits.some((h) => h.path === "/blocked")).toBe(false);
  });
  it("loads robots again for a redirect to another host and drops caller headers there", async () => {
    const other = `http://localhost:${new URL(base).port}`;
    route("/old", (_q, res) => {
      res.writeHead(302, { location: `${other}/new` });
      res.end();
    });
    route("/new", text("ok"));
    const { f } = makeFetcher();
    const r = await f.get(`${base}/old`, { headers: { authorization: "Bearer t" } });
    expect(r.status).toBe(200);
    expect(robotsHits()).toBe(2);
    expect(hits.find((h) => h.path === "/old")!.headers.authorization).toBe("Bearer t");
    expect(hits.find((h) => h.path === "/new")!.headers.authorization).toBeUndefined();
  });
  it("gives up on a redirect loop", async () => {
    route("/loop", (_q, res) => {
      res.writeHead(302, { location: "/loop" });
      res.end();
    });
    const { f } = makeFetcher({ maxRedirects: 3 });
    await expect(f.get(`${base}/loop`)).rejects.toMatchObject({ code: "redirects" });
  });
});

describe("fetcher: limits and hygiene", () => {
  it("rejects a body over the size cap by declared length", async () => {
    route("/big", text("x".repeat(5000)));
    const { f } = makeFetcher({ maxBytes: 1000 });
    await expect(f.get(`${base}/big`)).rejects.toMatchObject({ code: "too-large" });
  });
  it("rejects a streamed body over the size cap when no length is declared", async () => {
    route("/stream", (_q, res) => {
      res.writeHead(200, { "content-type": "text/plain" }); // chunked
      res.write("x".repeat(600));
      setTimeout(() => res.end("y".repeat(600)), 10);
    });
    const { f } = makeFetcher({ maxBytes: 1000 });
    await expect(f.get(`${base}/stream`)).rejects.toMatchObject({ code: "too-large" });
  });
  it("times out a hung server", async () => {
    route("/hang", () => {});
    const { f } = makeFetcher({ timeoutMs: 80, maxRetries: 0 });
    await expect(f.get(`${base}/hang`)).rejects.toMatchObject({ code: "timeout" });
  });
  it("sends a generic User-Agent and never a cookie, even when asked", async () => {
    route("/set", text("a", "text/plain", 200, { "set-cookie": "sid=1" }));
    route("/next", text("b"));
    const { f } = makeFetcher();
    await f.get(`${base}/set`, { headers: { cookie: "sid=evil" } });
    await f.get(`${base}/next`);
    for (const h of hits) {
      expect(h.headers.cookie).toBeUndefined();
      expect(h.headers["user-agent"]).toBe("dezeigner-collector/0.1");
    }
  });
  it("refuses private hosts and non-http schemes by default", async () => {
    const f = new Fetcher();
    await expect(f.get("http://127.0.0.1/x")).rejects.toMatchObject({ code: "bad-url" });
    await expect(f.get("http://169.254.169.254/latest")).rejects.toMatchObject({ code: "bad-url" });
    await expect(f.get("file:///etc/passwd")).rejects.toMatchObject({ code: "bad-url" });
  });
});

describe("denylist", () => {
  it("refuses excluded hosts with a clear message before any request", async () => {
    let calls = 0;
    const f = new Fetcher({ fetchImpl: (async () => void calls++) as unknown as typeof fetch, sleep: async () => {} });
    for (const u of ["https://www.mcmaster.com/products/screws", "https://grabcad.com/library", "https://www.scribd.com/doc/1", "https://libgen.is/book", "https://annas-archive.org/x"]) {
      const err = await f.get(u).catch((e) => e);
      expect(err).toBeInstanceOf(FetchError);
      expect(err.code).toBe("denylist");
      expect(err.message).toMatch(/excluded by the plan/);
    }
    expect(calls).toBe(0);
  });
  it("does not match lookalike hosts", () => {
    expect(denyReason("www.mcmaster.com")).toMatch(/McMaster/);
    expect(denyReason("notmcmaster.com")).toBeNull();
    expect(denyReason("ocw.mit.edu")).toBeNull();
  });
  it("is refused by the runner and not written to the manifest", async () => {
    const store = new Store(root);
    const conn: Connector = { id: "t", description: "", standsInFor: "", licensePosition: "", liveTested: false, collect: (ctx) => ctx.fetch("https://grabcad.com/x", { license: "x" }).then(() => {}) };
    const s = await runConnector(conn, { fetcher: makeFetcher().f, store, log: silent, seeds: [] });
    expect(s.refused).toBe(1);
    expect(await store.readManifest()).toHaveLength(0);
  });
});

// ---------- store ----------

describe("store", () => {
  it("writes content-addressed files and a manifest line", async () => {
    const store = new Store(root);
    const body = Buffer.from("hello");
    const e = await store.save({ source: "wikipedia", url: "http://x/a", body, contentType: "text/html", license: "CC-BY-SA-4.0", robots: "allowed", status: 200, title: "A" });
    expect(e.sha256).toBe(sha256Hex(body));
    expect(e.path).toBe(`raw/wikipedia/${e.sha256}.html`);
    expect(await readFile(path.join(root, e.path), "utf8")).toBe("hello");
    const lines = (await readFile(store.manifestPath, "utf8")).trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ source: "wikipedia", url: "http://x/a", bytes: 5, contentType: "text/html", license: "CC-BY-SA-4.0", robots: "allowed", status: 200, title: "A" });
  });
  it("stores identical bytes once but records every fetch; models go under models/", async () => {
    const store = new Store(root);
    const body = Buffer.from("same");
    await store.save({ source: "nasa", url: "http://x/1", body, contentType: "application/pdf", license: "x", robots: "allowed", status: 200 });
    await store.save({ source: "nasa", url: "http://x/2", body, contentType: "application/pdf", license: "x", robots: "allowed", status: 200 });
    expect(await readdir(path.join(root, "raw", "nasa"))).toHaveLength(1);
    expect(await store.readManifest()).toHaveLength(2);
    const m = await store.save({ source: "open-hardware", url: "http://x/p.stl", body: Buffer.from("solid"), contentType: "model/stl", license: "MIT", robots: "unknown", status: 200, kind: "model" });
    expect(m.path).toBe(`models/${m.sha256}.stl`);
  });
  it("leaves no temp files and rejects bad source ids", async () => {
    const store = new Store(root);
    await store.save({ source: "nasa", url: "http://x/1", body: Buffer.from("a"), contentType: "text/plain", license: "x", robots: "allowed", status: 200 });
    expect((await readdir(path.join(root, "raw", "nasa"))).some((f) => f.endsWith(".tmp"))).toBe(false);
    await expect(store.save({ source: "../evil", url: "http://x", body: Buffer.from("a"), contentType: "text/plain", license: "x", robots: "allowed", status: 200 })).rejects.toThrow(/bad source/);
  });
  it("cleans up the temp file when a write fails", async () => {
    const store = new Store(root);
    await writeFile(path.join(root, "blocker"), "file");
    await expect(store.writeAtomic(path.join(root, "blocker", "sub", "f"), Buffer.from("x"))).rejects.toThrow();
    expect((await readdir(root)).filter((f) => f.endsWith(".tmp"))).toHaveLength(0);
  });
  it("keeps concurrent appends as whole lines", async () => {
    const store = new Store(root);
    await Promise.all(
      Array.from({ length: 40 }, (_, i) => store.save({ source: "nasa", url: `http://x/${i}`, body: Buffer.from(`body ${i}`.repeat(500)), contentType: "text/plain", license: "x", robots: "allowed", status: 200 })),
    );
    const lines = (await readFile(store.manifestPath, "utf8")).trim().split("\n");
    expect(lines).toHaveLength(40);
    for (const l of lines) expect(() => JSON.parse(l)).not.toThrow();
  });
  it("survives a torn last line from an interrupted write", async () => {
    const store = new Store(root);
    await store.save({ source: "nasa", url: "http://x/ok", body: Buffer.from("a"), contentType: "text/plain", license: "x", robots: "allowed", status: 200 });
    await appendFile(store.manifestPath, '{"source":"nasa","url":"http://x/torn","fetch'); // no newline
    const again = new Store(root);
    expect(await again.lookup("nasa", "http://x/ok")).toBeTruthy();
    expect(await again.lookup("nasa", "http://x/torn")).toBeUndefined();
    await again.save({ source: "nasa", url: "http://x/after", body: Buffer.from("b"), contentType: "text/plain", license: "x", robots: "allowed", status: 200 });
    expect((await new Store(root).readManifest()).map((e) => e.url)).toEqual(["http://x/ok", "http://x/after"]);
  });
  it("derives extensions from type or URL", () => {
    expect(extFor("application/pdf", "http://x/a")).toBe("pdf");
    expect(extFor("application/octet-stream", "http://x/part.step")).toBe("step");
    expect(extFor("text/html", "http://x/a/")).toBe("html");
    expect(extFor("", "http://x/a")).toBe("bin");
  });
});

// ---------- runner: resume, limit, dry run ----------

function pageConnector(urls: string[]): Connector {
  return {
    id: "walker",
    description: "",
    standsInFor: "",
    licensePosition: "",
    liveTested: false,
    async collect(ctx) {
      for (const u of urls) await ctx.fetch(u, { license: "CC0-1.0", licenseNote: "note", title: "p" });
    },
  };
}

describe("runner", () => {
  beforeEach(() => {
    for (const p of ["/a", "/b", "/c"]) route(p, text(`page ${p}`, "text/html"));
  });
  it("resumes: a second run makes no page requests", async () => {
    const store = new Store(root);
    const conn = pageConnector([`${base}/a`, `${base}/b`]);
    const s1 = await runConnector(conn, { fetcher: makeFetcher().f, store, log: silent, seeds: [] });
    expect(s1.fetched).toBe(2);
    const before = hits.length;
    const s2 = await runConnector(conn, { fetcher: makeFetcher().f, store: new Store(root), log: silent, seeds: [] });
    expect(s2).toMatchObject({ fetched: 0, skipped: 2 });
    expect(hits.length).toBe(before);
    expect(await new Store(root).readManifest()).toHaveLength(2);
  });
  it("honours --limit and continues on the next run", async () => {
    const conn = pageConnector([`${base}/a`, `${base}/b`, `${base}/c`]);
    const s1 = await runConnector(conn, { fetcher: makeFetcher().f, store: new Store(root), limit: 2, log: silent, seeds: [] });
    expect(s1).toMatchObject({ fetched: 2, limitHit: true });
    const s2 = await runConnector(conn, { fetcher: makeFetcher().f, store: new Store(root), limit: 2, log: silent, seeds: [] });
    expect(s2).toMatchObject({ fetched: 1, skipped: 2 });
  });
  it("dry run does no network and writes nothing", async () => {
    const conn = pageConnector([`${base}/a`, `${base}/b`]);
    const s = await runConnector(conn, { fetcher: makeFetcher().f, store: new Store(root), dryRun: true, log: silent, seeds: [] });
    expect(s.planned).toBe(2);
    expect(hits).toHaveLength(0);
    expect(await readdir(root)).toHaveLength(0);
  });
  it("records failures and refusals in the manifest and retries them next run", async () => {
    route("/robots.txt", text("User-agent: *\nDisallow: /b"));
    route("/c", text("gone", "text/plain", 500));
    const conn = pageConnector([`${base}/a`, `${base}/b`, `${base}/c`]);
    const s = await runConnector(conn, { fetcher: makeFetcher({ maxRetries: 0 }).f, store: new Store(root), log: silent, seeds: [] });
    expect(s).toMatchObject({ fetched: 1, refused: 1, failed: 1 });
    const m = await new Store(root).readManifest();
    expect(m.find((e) => e.url.endsWith("/b"))).toMatchObject({ robots: "disallowed", status: 0, path: "" });
    expect(m.find((e) => e.url.endsWith("/c"))).toMatchObject({ status: 500 });
    const st = summariseManifest(m)[0];
    expect(st).toMatchObject({ source: "walker", ok: 1, failed: 2, disallowed: 1 });
    const s2 = await runConnector(conn, { fetcher: makeFetcher({ maxRetries: 0 }).f, store: new Store(root), log: silent, seeds: [] });
    expect(s2.skipped).toBe(1);
    expect(s2.refused + s2.failed).toBe(2);
  });
  it("records the final URL after a redirect and the license on each line", async () => {
    route("/r", (_q, res) => {
      res.writeHead(302, { location: "/a" });
      res.end();
    });
    await runConnector(pageConnector([`${base}/r`]), { fetcher: makeFetcher().f, store: new Store(root), log: silent, seeds: [] });
    const [e] = await new Store(root).readManifest();
    expect(e).toMatchObject({ url: `${base}/r`, license: "CC0-1.0", licenseNote: "note", robots: "unknown", status: 200, title: "p" });
    expect(e.meta).toMatchObject({ finalUrl: `${base}/a` });
  });
});

// ---------- cli ----------

describe("cli", () => {
  it("parses flags", () => {
    expect(parseArgs(["datasets", "--only", "abc,mfcad", "--accept-license", "--limit", "3", "--dry-run", "--data=/x"])).toMatchObject({
      _: ["datasets"],
      only: "abc,mfcad",
      "accept-license": true,
      limit: "3",
      "dry-run": true,
      data: "/x",
    });
  });
  it("lists sources with their tested status and summarises the manifest", async () => {
    const log = { ...silent, lines: [] as string[] };
    expect(await main(["list"], log)).toBe(0);
    for (const c of connectors) expect(log.lines.join("\n")).toContain(c.id);
    expect(log.lines.join("\n")).toMatch(/open-courseware\s+live-tested/);
    expect(log.lines.join("\n")).toMatch(/stackexchange\s+NOT tested/);
    const store = new Store(root);
    await store.save({ source: "nasa", url: "http://x/1", body: Buffer.from("abc"), contentType: "text/plain", license: "x", robots: "allowed", status: 200 });
    const log2 = { ...silent, lines: [] as string[] };
    await main(["status", "--data", root], log2);
    expect(log2.lines.join("\n")).toMatch(/nasa\s+ok\s+1/);
  });
  it("rejects an unknown source and a bad limit", async () => {
    expect(await main(["nope"], mkLog())).toBe(1);
    expect(await main(["nasa", "--limit", "abc"], mkLog())).toBe(1);
  });
  it("dry run through main plans seeds without touching the data dir", async () => {
    const log = { ...silent, lines: [] as string[] };
    expect(await main(["recalls", "--dry-run", "--data", root], log)).toBe(0);
    expect(log.lines.filter((l) => l.startsWith("plan")).length).toBeGreaterThan(0);
    expect(await readdir(root)).toHaveLength(0);
  });
});

// ---------- seeds ----------

describe("seed files", () => {
  it("exist for every connector with unverified, https, parseable entries", async () => {
    for (const c of connectors) {
      const seeds = await loadSeeds(c);
      expect(seeds.length, c.id).toBeGreaterThan(0);
      for (const s of seeds) {
        expect(s.verified, `${c.id} ${s.url}`).toBe(false);
        expect(new URL(s.url).protocol).toBe("https:");
        expect(s.title.length).toBeGreaterThan(0);
        expect(s.license.length).toBeGreaterThan(0);
        expect(denyReason(new URL(s.url).hostname), s.url).toBeNull();
      }
    }
  });
  it("marks only open-courseware as live-tested", () => {
    expect(connectors.filter((c) => c.liveTested).map((c) => c.id)).toEqual(["open-courseware"]);
    expect(connectors.map((c) => c.id).sort()).toEqual(["datasets", "datasheets", "maker-guides", "nasa", "open-courseware", "open-hardware", "recalls", "stackexchange", "us-gov", "wikipedia"]);
  });
});

// ---------- html helpers and seed walker ----------

describe("html helpers and seed walking (synthetic pages)", () => {
  const page = `<html><head><title> Course &amp; Notes </title><script>var x="<a href='/evil'>"</script></head>
    <body><a href="/c/pages/one/">1</a><a href='/c/pages/two/#frag'>2</a><a href=/c/pages/one/>dup</a>
    <a href="mailto:a@b.c">m</a><a href="https://other.example/c/pages/x/">off</a><a href="javascript:alert(1)">j</a></body></html>`;
  it("extracts titles and links tolerantly", () => {
    expect(htmlTitle(page)).toBe("Course & Notes");
    expect(extractLinks(page, "http://h/c/")).toEqual(["http://h/c/pages/one/", "http://h/c/pages/two/", "https://other.example/c/pages/x/"]);
  });
  it("walks a seed and follows only same-host matching links, up to max", async () => {
    route("/c/", text(page.replace(/https:\/\/other\.example/g, "https://other.example"), "text/html"));
    route("/c/pages/one/", text("<html>one</html>", "text/html"));
    route("/c/pages/two/", text("<html>two</html>", "text/html"));
    const store = new Store(root);
    const s = await runConnector(openCourseware, { fetcher: makeFetcher().f, store, log: silent, seeds: [seed(`${base}/c/`, { follow: { pattern: "/c/pages/", max: 5 } })] });
    expect(s.fetched).toBe(3);
    expect(hits.filter((h) => h.path !== "/robots.txt").map((h) => h.path)).toEqual(["/c/", "/c/pages/one/", "/c/pages/two/"]);
    // second run resumes through the stored page without network
    const n = hits.length;
    const s2 = await runConnector(openCourseware, { fetcher: makeFetcher().f, store: new Store(root), log: silent, seeds: [seed(`${base}/c/`, { follow: { pattern: "/c/pages/", max: 5 } })] });
    expect(s2).toMatchObject({ fetched: 0, skipped: 3 });
    expect(hits.length).toBe(n);
  });
  it("us-gov walks plain seeds and records the seed license", async () => {
    route("/hb", text("%PDF-1.4 synthetic", "application/pdf"));
    const store = new Store(root);
    await runConnector(usGov, { fetcher: makeFetcher().f, store, log: silent, seeds: [seed(`${base}/hb`, { license: "US-Government-Work", note: "handbook" })] });
    const [e] = await store.readManifest();
    expect(e).toMatchObject({ source: "us-gov", license: "US-Government-Work", licenseNote: "handbook", contentType: "application/pdf" });
    expect(e.path.endsWith(".pdf")).toBe(true);
  });
});

// ---------- connectors against synthetic service responses ----------

describe("open-hardware (synthetic GitHub responses)", () => {
  const repo = (license: unknown) => ({ full_name: "acme/printer", default_branch: "main", description: "d", license });
  const tree = { tree: [{ path: "cad/frame.step", type: "blob" }, { path: "cad/Plate.STL", type: "blob" }, { path: "README.md", type: "blob" }, { path: "cad", type: "tree" }] };

  it("parses repo, tree, commit and issues shapes", () => {
    expect(parseRepoUrl("https://github.com/acme/printer.git")).toEqual({ owner: "acme", repo: "printer" });
    expect(parseRepoUrl("https://gitlab.com/a/b")).toBeNull();
    expect(parseRepoMeta(repo({ spdx_id: "MIT", name: "MIT License" }))).toMatchObject({ license: "MIT", defaultBranch: "main" });
    expect(parseRepoMeta(repo(null))!.license).toBe("");
    expect(cadFilesFromTree(tree)).toEqual(["cad/frame.step", "cad/Plate.STL"]);
    expect(summariseCommit({ sha: "abc", commit: { message: "Thicken rib", author: { date: "2023-01-02T00:00:00Z" } }, files: [{ filename: "cad/frame.step" }] })).toEqual({ sha: "abc", message: "Thicken rib", date: "2023-01-02T00:00:00Z", files: ["cad/frame.step"] });
    expect(summariseIssues([{ number: 1, title: "Crack at hinge", body: "b", labels: [{ name: "bug" }], state: "open" }, { number: 2, title: "PR", pull_request: {} }])).toEqual([{ number: 1, title: "Crack at hinge", body: "b", labels: ["bug"], state: "open" }]);
  });

  function serve(license: unknown) {
    route("/repos/acme/printer", json(repo(license)));
    route("/repos/acme/printer/git/trees/main", json(tree));
    route("/repos/acme/printer/commits", json([{ sha: "c1" }, { sha: "c2" }]));
    route("/repos/acme/printer/commits/c1", json({ sha: "c1", commit: { message: "m", author: { date: "d" } }, files: [{ filename: "cad/frame.step" }] }));
    route("/repos/acme/printer/commits/c2", json({ sha: "c2", commit: { message: "m2", author: { date: "d" } }, files: [] }));
    route("/repos/acme/printer/issues", json([{ number: 1, title: "t", body: "b", labels: [], state: "open" }]));
    route("/acme/printer/main/cad/frame.step", text("ISO-10303-21; synthetic", "application/octet-stream"));
    route("/acme/printer/main/cad/Plate.STL", text("solid synthetic", "model/stl"));
  }
  const conn = () => createOpenHardware({ apiBase: base, rawBase: base });
  const github = (u = "https://github.com/acme/printer") => seed(u);

  it("collects metadata, tree, commits and issues, sending the API accept header", async () => {
    serve({ spdx_id: "CERN-OHL-S-2.0", name: "CERN OHL" });
    const store = new Store(root);
    const s = await runConnector(conn(), { fetcher: makeFetcher().f, store, log: silent, seeds: [github()] });
    expect(s.failed).toBe(0);
    const m = await store.readManifest();
    const kinds = m.map((e) => (e.meta as { kind: string }).kind);
    expect(kinds).toEqual(["repo", "tree", "commits", "commits", "commit", "commit", "issues"]);
    expect(m.slice(1).every((e) => e.license === "CERN-OHL-S-2.0")).toBe(true); // repo line itself carries the seed license
    expect(hits.find((h) => h.path.startsWith("/repos/acme/printer/commits?"))!.path).toContain("path=cad%2Fframe.step");
    expect(hits.find((h) => h.path === "/repos/acme/printer")!.headers.accept).toBe("application/vnd.github+json");
    expect(m.some((e) => e.path.startsWith("models/"))).toBe(false); // models only with --models
  });
  it("downloads CAD files into models/ only with --models and a declared license", async () => {
    serve({ spdx_id: "MIT", name: "MIT" });
    const store = new Store(root);
    await runConnector(conn(), { fetcher: makeFetcher().f, store, log: silent, seeds: [github()], options: { models: true } });
    const models = (await store.readManifest()).filter((e) => e.path.startsWith("models/"));
    expect(models.map((e) => e.path.split(".").pop()).sort()).toEqual(["step", "stl"]);
    expect(models.every((e) => e.license === "MIT")).toBe(true);
  });
  it("records an unlicensed repo as metadata only and refuses to download its models", async () => {
    serve(null);
    const store = new Store(root);
    const log = { ...silent, lines: [] as string[] };
    await runConnector(conn(), { fetcher: makeFetcher().f, store, log, seeds: [github()], options: { models: true } });
    const m = await store.readManifest();
    expect(m.some((e) => e.path.startsWith("models/"))).toBe(false);
    expect(m.slice(1).every((e) => e.license === "none-declared")).toBe(true);
    expect(log.lines.join("\n")).toMatch(/no declared license/);
  });
  it("tolerates a 404 repo (limited API access) and non-GitHub seeds", async () => {
    const s = await runConnector(conn(), { fetcher: makeFetcher({ maxRetries: 0 }).f, store: new Store(root), log: silent, seeds: [github("https://github.com/acme/missing"), github("https://example.com/x")] });
    expect(s.failed).toBe(1);
    expect(s.fetched).toBe(0);
  });
  it("sends GITHUB_TOKEN as a bearer header when set", async () => {
    serve({ spdx_id: "MIT", name: "MIT" });
    const old = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = "tok";
    try {
      await runConnector(conn(), { fetcher: makeFetcher().f, store: new Store(root), log: silent, seeds: [github()], limit: 1 });
    } finally {
      if (old === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = old;
    }
    expect(hits.find((h) => h.path === "/repos/acme/printer")!.headers.authorization).toBe("Bearer tok");
  });
  it("is marked untested and says so in its header", async () => {
    expect(conn().liveTested).toBe(false);
    const src = await readFile(path.join(__dirname, "../pipeline/collect/sources/open-hardware.ts"), "utf8");
    expect(src).toMatch(/NOT LIVE-TESTED/);
  });
});

describe("stackexchange (synthetic API responses)", () => {
  it("parses a question page", () => {
    expect(parseQuestionPage({ items: [{ question_id: 5 }, { question_id: 9 }], has_more: true, backoff: 2 })).toEqual({ ids: [5, 9], hasMore: true, backoff: 2 });
    expect(parseQuestionPage(null)).toEqual({ ids: [], hasMore: false, backoff: 0 });
  });
  it("pages questions, fetches answers for their ids, honours backoff, stops when has_more is false", async () => {
    route("/2.3/search/advanced", (req, res) => {
      const page = new URL(req.url!, "http://x").searchParams.get("page");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(page === "1" ? { items: [{ question_id: 11 }, { question_id: 12 }], has_more: true, backoff: 3 } : { items: [{ question_id: 13 }], has_more: false }));
    });
    route("/2.3/questions/11;12/answers", json({ items: [{ answer_id: 1, is_accepted: true, body: "<p>Use a fillet</p>" }], has_more: false }));
    route("/2.3/questions/13/answers", json({ items: [], has_more: false }));
    const { f, clock } = makeFetcher();
    const store = new Store(root);
    const conn = createStackExchange({ apiBase: `${base}/2.3` });
    const s = await runConnector(conn, { fetcher: f, store, log: silent, seeds: [seed("https://engineering.stackexchange.com/", { query: "engineering", license: "CC-BY-SA-4.0" })], options: { "max-pages": "5" } });
    expect(s.fetched).toBe(4);
    const m = await store.readManifest();
    expect(m.map((e) => (e.meta as { kind: string }).kind)).toEqual(["questions", "answers", "questions", "answers"]);
    expect(clock.slept).toContain(3000);
    expect(hits.find((h) => h.path.startsWith("/2.3/search/advanced"))!.path).toMatch(/site=engineering.*filter=withbody/);
  });
  it("skips seeds without a valid site name", async () => {
    const s = await runConnector(createStackExchange({ apiBase: `${base}/2.3` }), { fetcher: makeFetcher().f, store: new Store(root), log: silent, seeds: [seed("https://x/", { query: "bad site;" })] });
    expect(s.fetched).toBe(0);
    expect(hits).toHaveLength(0);
  });
});

describe("nasa (synthetic NTRS responses)", () => {
  const body = {
    results: [
      { id: 100, title: "Fatigue of lugs", distribution: "PUBLIC", copyright: { determination: "U.S. Government Work--Not protected by U.S. copyright" }, downloads: [{ links: { pdf: "/api/citations/100/downloads/100.pdf" } }] },
      { id: 101, title: "Vendor paper", distribution: "PUBLIC", copyright: { determination: "Copyright" }, downloads: [{ links: { pdf: "/api/citations/101/downloads/101.pdf" } }] },
      { id: 102, title: "Restricted", distribution: "NASA ONLY", copyright: { determination: "U.S. Government Work" }, downloads: [] },
    ],
  };
  it("parses hits and decides what is fetchable", () => {
    const hits = parseNtrsSearch(body);
    expect(hits.map((h) => ntrsFetchable(h))).toEqual([true, false, false]);
    expect(hits[0].files).toEqual(["/api/citations/100/downloads/100.pdf"]);
  });
  it("downloads only public, uncopyrighted documents and walks plain seeds", async () => {
    route("/api/citations/search", json(body));
    route("/api/citations/100/downloads/100.pdf", text("%PDF synthetic", "application/pdf"));
    route("/std", text("<title>Standards</title>", "text/html"));
    const store = new Store(root);
    await runConnector(createNasa({ ntrsBase: base }), {
      fetcher: makeFetcher().f,
      store,
      log: silent,
      seeds: [seed(`${base}/`, { kind: "ntrs-search", query: "fatigue lug", license: "US-Government-Work" }), seed(`${base}/std`)],
    });
    const m = await store.readManifest();
    expect(m.map((e) => e.url.replace(base, ""))).toEqual(["/api/citations/search?q=fatigue%20lug&page.size=5", "/api/citations/100/downloads/100.pdf", "/std"]);
    expect(m[1]).toMatchObject({ license: "US-Government-Work", contentType: "application/pdf" });
    expect(m[1].licenseNote).toMatch(/NTRS 100/);
  });
});

describe("recalls (synthetic responses)", () => {
  it("classifies URLs and counts records", () => {
    expect(recallKind("https://www.saferproducts.gov/RestWebServices/Recall?format=json")).toBe("cpsc-recalls");
    expect(recallKind("https://api.nhtsa.gov/complaints/complaintsByVehicle?make=a")).toBe("nhtsa-complaints");
    expect(recallKind("https://api.nhtsa.gov/recalls/recallsByVehicle?make=a")).toBe("nhtsa-recalls");
    expect(countRecords([{ a: 1 }, { a: 2 }])).toBe(2);
    expect(countRecords({ Count: 1, results: [{}] })).toBe(1);
  });
  it("fetches each seed query as JSON", async () => {
    route("/Recall", json([{ RecallID: 1, Title: "Ladder recall", Hazards: [{ Name: "Fall" }] }]));
    const store = new Store(root);
    await runConnector(recalls, { fetcher: makeFetcher().f, store, log: silent, seeds: [seed(`${base}/Recall?format=json`, { license: "US-Government-Work" })] });
    const [e] = await store.readManifest();
    expect(e).toMatchObject({ source: "recalls", contentType: "application/json", license: "US-Government-Work" });
    expect(e.path.endsWith(".json")).toBe(true);
  });
});

describe("wikipedia (synthetic MediaWiki responses)", () => {
  it("parses category URLs, members and extracts", () => {
    expect(categoryFromUrl("https://en.wikipedia.org/wiki/Category:3D_printing_processes")).toBe("Category:3D printing processes");
    expect(categoryFromUrl("https://en.wikipedia.org/wiki/Welding")).toBeNull();
    expect(parseCategoryMembers({ query: { categorymembers: [{ title: "Milling", ns: 0 }, { title: "Category:Sub", ns: 14 }] } })).toEqual(["Milling"]);
    expect(parseExtract({ query: { pages: [{ title: "Milling", extract: "Milling is...", revisions: [{ revid: 77 }] }] } })).toEqual({ title: "Milling", text: "Milling is...", revid: 77 });
    expect(parseExtract({ query: { pages: [{ title: "X", missing: true }] } })).toBeNull();
  });
  it("lists a category then fetches each article with a license note", async () => {
    route("/w/api.php", (req, res) => {
      const q = new URL(req.url!, "http://x").searchParams;
      res.writeHead(200, { "content-type": "application/json" });
      if (q.get("list") === "categorymembers") return void res.end(JSON.stringify({ query: { categorymembers: [{ title: "Milling", ns: 0 }, { title: "Turning", ns: 0 }] } }));
      res.end(JSON.stringify({ query: { pages: [{ title: q.get("titles"), extract: "text", revisions: [{ revid: 1 }] }] } }));
    });
    const store = new Store(root);
    await runConnector(createWikipedia({ apiBase: `${base}/w/api.php` }), { fetcher: makeFetcher().f, store, log: silent, seeds: [seed("https://en.wikipedia.org/wiki/Category:Machining", { license: "CC-BY-SA-4.0" })] });
    const m = await store.readManifest();
    expect(m).toHaveLength(3);
    expect(m.slice(1).map((e) => e.title)).toEqual(["Milling", "Turning"]);
    expect(m[1].licenseNote).toMatch(/Milling/);
  });
});

describe("datasheets (synthetic GitHub responses)", () => {
  it("fetches repo metadata and top-level tree for github seeds, pages for the rest", async () => {
    route("/repos/o/lib", json({ full_name: "o/lib", default_branch: "master", license: { spdx_id: "LGPL-2.1", name: "LGPL" } }));
    route("/repos/o/lib/git/trees/master", json({ tree: [{ path: "a.step", type: "blob" }], truncated: false }));
    route("/ds", text("%PDF", "application/pdf"));
    const store = new Store(root);
    await runConnector(createDatasheets({ apiBase: base }), { fetcher: makeFetcher().f, store, log: silent, seeds: [seed("https://github.com/o/lib", { kind: "github-repo" }), seed(`${base}/ds`)] });
    const m = await store.readManifest();
    expect(m.map((e) => (e.meta as { kind?: string }).kind ?? "page")).toEqual(["repo", "tree-top", "page"]);
    expect(m[1].license).toBe("LGPL-2.1");
  });
});

describe("datasets (opt-in, license gate)", () => {
  const ds = () => createDatasets({ zenodoBase: base });
  const mkSeeds = () => [seed(`${base}/abc`, { dataset: "abc", license: "research-only" }), seed(`${base}/thing`, { dataset: "thingi10k", license: "mixed" })];
  let seeds: Seed[];
  beforeEach(() => {
    seeds = mkSeeds();
    route("/abc", text("abc landing", "text/html"));
    route("/thing", text("thingi landing", "text/html"));
  });
  it("downloads nothing without --only", async () => {
    const log = { ...silent, lines: [] as string[] };
    const s = await runConnector(ds(), { fetcher: makeFetcher().f, store: new Store(root), log, seeds });
    expect(hits).toHaveLength(0);
    expect(s.fetched).toBe(0);
    expect(log.lines.join("\n")).toContain("--only");
  });
  it("prints the license position and refuses without --accept-license", async () => {
    const log = { ...silent, lines: [] as string[] };
    await runConnector(ds(), { fetcher: makeFetcher().f, store: new Store(root), log, seeds, options: { only: "abc" } });
    expect(hits).toHaveLength(0);
    expect(log.lines.join("\n")).toContain(DATASET_POSITIONS.abc);
    expect(log.lines.join("\n")).toMatch(/--accept-license/);
  });
  it("downloads only the named dataset once accepted, and rejects unknown names", async () => {
    const store = new Store(root);
    await runConnector(ds(), { fetcher: makeFetcher().f, store, log: silent, seeds, options: { only: "abc", "accept-license": true } });
    expect((await store.readManifest()).map((e) => e.url.replace(base, ""))).toEqual(["/abc"]);
    expect((await store.readManifest())[0].licenseNote).toContain("ABC dataset");
    const log = { ...silent, lines: [] as string[] };
    await runConnector(ds(), { fetcher: makeFetcher().f, store: new Store(root), log, seeds, options: { only: "nope", "accept-license": true } });
    expect(log.lines.join("\n")).toMatch(/unknown dataset/);
  });
  it("parses Zenodo and downloads only open-licensed, small files", async () => {
    const rec = (id: number, lic: string) => ({ id, metadata: { title: `R${id}`, license: { id: lic } }, files: [{ key: `f${id}.csv`, size: 10, links: { self: `${base}/files/${id}.csv` } }] });
    const body = { hits: { hits: [rec(1, "cc-by-4.0"), rec(2, "other-closed")] } };
    expect(parseZenodoSearch(body)[0]).toMatchObject({ id: "1", license: "cc-by-4.0" });
    route("/api/records", json(body));
    route("/files/1.csv", text("a,b\n1,2", "text/csv"));
    route("/files/2.csv", text("closed", "text/csv"));
    const store = new Store(root);
    await runConnector(ds(), { fetcher: makeFetcher().f, store, log: silent, seeds: [seed("https://zenodo.org/", { dataset: "zenodo", kind: "zenodo-search", query: "fatigue" })], options: { only: "zenodo", "accept-license": true } });
    expect(hits.some((h) => h.path === "/files/2.csv")).toBe(false);
    expect((await store.readManifest()).some((e) => e.url.endsWith("/files/1.csv") && e.license === "cc-by-4.0")).toBe(true);
  });
});

describe("every connector header states its test status", () => {
  it("says live-tested or not in the first lines", async () => {
    for (const c of connectors) {
      const src = await readFile(path.join(__dirname, "../pipeline/collect/sources", `${c.id}.ts`), "utf8");
      const head = src.split("\n").slice(0, 8).join("\n");
      expect(head, c.id).toMatch(c.liveTested ? /LIVE-TESTED ONLY AGAINST/ : /NOT LIVE-TESTED/);
    }
  });
});
