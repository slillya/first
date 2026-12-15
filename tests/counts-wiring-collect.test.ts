// Seen-before counts wiring, specification 2.5 and section 10: what the open-hardware collector records for a fork, against a local server
// that stands in for the host. Nothing leaves the machine, and no file is downloaded.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Fetcher } from "../pipeline/collect/fetcher";
import { runConnector } from "../pipeline/collect/runner";
import { createOpenHardware } from "../pipeline/collect/sources/open-hardware";
import { Store } from "../pipeline/collect/store";
import type { Logger } from "../pipeline/collect/types";

const silent: Logger = { info() {}, warn() {}, error() {} };
let server: Server;
let base: string;
let paths: string[];
let root: string;
let body: (p: string) => unknown | undefined;

beforeEach(async () => {
  paths = [];
  root = await mkdtemp(path.join(os.tmpdir(), "counts-collect-"));
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    paths.push(u.pathname);
    const b = body(u.pathname);
    res.writeHead(b === undefined ? 404 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(b ?? {}));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  await rm(root, { recursive: true, force: true });
});

const run = async (seedUrl: string) => {
  const store = new Store(root);
  const fetcher = new Fetcher({ allowPrivateHosts: true, now: () => 1, sleep: async () => {} });
  await runConnector(createOpenHardware({ apiBase: base, rawBase: base }), { fetcher, store, log: silent, seeds: [{ url: seedUrl, title: "t", license: "MIT", verified: false }] });
  return store.readManifest();
};

describe("the collector and forks", () => {
  it("records the parent's and the root's trees and one comparison for a fork, and nothing more for a plain repository", async () => {
    body = (p) => {
      if (p === "/repos/fork/proj") return { full_name: "fork/proj", default_branch: "main", license: { spdx_id: "MIT", name: "MIT" }, fork: true, created_at: "2021-03-04T00:00:00Z", parent: { full_name: "mid/proj", default_branch: "dev" }, source: { full_name: "maker/proj", default_branch: "main" } };
      if (p.startsWith("/repos/") && p.includes("/git/trees/")) return { tree: [{ path: "a.step", type: "blob", sha: "b1" }] };
      if (p.includes("/compare/")) return { ahead_by: 2, files: [{ filename: "x.step" }] };
      return [];
    };
    const m = await run("https://github.com/fork/proj");
    const kinds = m.map((e) => `${(e.meta as { kind: string }).kind}:${(e.meta as { owner?: string }).owner ?? ""}`);
    expect(kinds).toContain("tree:mid");
    expect(kinds).toContain("tree:maker");
    expect(kinds).toContain("fork-compare:fork");
    expect(paths.some((p) => p === "/repos/mid/proj/git/trees/dev")).toBe(true);
    expect(paths.some((p) => p.startsWith("/repos/fork/proj/compare/"))).toBe(true);
  });

  it("makes no extra request for a repository that is not a fork", async () => {
    body = (p) => (p === "/repos/acme/printer" ? { full_name: "acme/printer", default_branch: "main", license: { spdx_id: "MIT", name: "MIT" }, fork: false } : p.includes("/git/trees/") ? { tree: [] } : []);
    const m = await run("https://github.com/acme/printer");
    expect(paths.some((p) => p.includes("/compare/"))).toBe(false);
    expect(m.map((e) => (e.meta as { kind: string }).kind)).not.toContain("fork-compare");
  });
});
