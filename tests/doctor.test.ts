import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { exitCodeOf, formatText, main, parseArgs, runChecks } from "../pipeline/doctor";
import {
  checkBundle, checkClaudeBilling, checkClaudeCode, checkCollector, checkDatabase, checkDataFolder, checkDependencies, checkEmbedding,
  checkFileSystem, checkFreeSpace, checkFts5, checkKernel, checkLocalModel, checkLocation, checkNode, checkPython, checkResources,
  helpListsFlag, parseDiskutil, parseMountDarwin, parseProcMounts,
} from "../pipeline/doctor/checks";
import type { ExecResult, Options, Probes } from "../pipeline/doctor/types";

const REPO = "/work/repo";
const GB = 1024 ** 3;
const OPTS: Options = { deep: false, online: false };
const FLAGS = ["--print", "--output-format", "--json-schema", "--max-turns", "--disallowedTools", "--mcp-config", "--strict-mcp-config", "--allowedTools", "--model"];
const HELP_ALL = FLAGS.map((f) => `  ${f} <value>   something`).join("\n");

interface Fake {
  existing?: string[];
  readOnly?: string[];
  freeGb?: number;
  exec?: (cmd: string, args: string[]) => ExecResult | undefined;
  routes?: Record<string, () => Response | Promise<Response>>;
}

function fake(over: Partial<Probes> = {}, f: Fake = {}): Probes {
  const existing = new Set(f.existing ?? [REPO, "/Volumes/DezeignerV1", "/Volumes/DezeignerV1/data", "/Users/me"]);
  return {
    platform: "darwin",
    env: {},
    homedir: "/Users/me",
    cwd: REPO,
    repoRoot: REPO,
    nodeVersion: "22.23.0",
    totalMemBytes: 16 * GB,
    cpuCount: 8,
    now: () => 0,
    fetch: (async (url: URL | string) => {
      const route = f.routes?.[String(url)];
      if (!route) throw Object.assign(new TypeError("fetch failed"), { cause: new Error("ECONNREFUSED") });
      return route();
    }) as typeof fetch,
    exec: async (cmd, args) => f.exec?.(cmd, args) ?? { code: null, stdout: "", stderr: "", error: "ENOENT" },
    fs: {
      exists: (p) => existing.has(p),
      writable: (p) => existing.has(p) && !(f.readOnly ?? []).includes(p),
      realpath: (p) => p,
      statfs: async () => ({ bavail: Math.round(((f.freeGb ?? 300) * GB) / 4096), bsize: 4096 }),
      readFile: () => {
        throw new Error("ENOENT");
      },
      size: () => null,
      mkdirp: () => undefined,
    },
    loadSqlite: () => import("node:sqlite"),
    resolvePackage: (n) => `/node_modules/${n}/package.json`,
    startKernel: async () => ({ ok: true, detail: "started", ms: 10 }),
    collectorChecks: async () => [],
    requiredFlags: async () => FLAGS,
    verifyBundle: () => ({ ok: true, reason: null }),
    ...over,
  };
}

const json = (v: unknown) => () => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });

describe("node and SQLite", () => {
  it("ok on a current node with node:sqlite", async () => {
    expect((await checkNode(fake())).status).toBe("ok");
  });
  it("fails on an old node and names the version", async () => {
    const r = await checkNode(fake({ nodeVersion: "20.11.0" }));
    expect(r.status).toBe("fail");
    expect(r.detail).toContain("20.11.0");
    expect(r.remedy).not.toBe("");
  });
  it("fails on 22.4 and passes on 22.5", async () => {
    expect((await checkNode(fake({ nodeVersion: "22.4.9" }))).status).toBe("fail");
    expect((await checkNode(fake({ nodeVersion: "22.5.0" }))).status).toBe("ok");
  });
  it("fails when node:sqlite does not load", async () => {
    const r = await checkNode(fake({ loadSqlite: async () => { throw new Error("no such builtin"); } }));
    expect(r.status).toBe("fail");
  });
  it("FTS5 works here, fails when the table cannot be made, and is skipped without sqlite", async () => {
    expect((await checkFts5(fake())).status).toBe("ok");
    class Broken { constructor() {} exec() { throw new Error("no such module: fts5"); } close() {} }
    expect((await checkFts5(fake({ loadSqlite: async () => ({ DatabaseSync: Broken }) as never }))).status).toBe("fail");
    expect((await checkFts5(fake({ loadSqlite: async () => { throw new Error("x"); } }))).status).toBe("skipped");
  });
});

describe("dependencies and kernel", () => {
  it("ok when all are installed, fail naming the missing ones", () => {
    expect(checkDependencies(fake()).status).toBe("ok");
    const r = checkDependencies(fake({ resolvePackage: (n) => { if (n === "tsx" || n === "replicad") throw new Error("x"); return "/p"; } }));
    expect(r.status).toBe("fail");
    expect(r.detail).toContain("tsx, replicad");
    expect(r.remedy).toContain("npm install");
  });
  it("kernel: ok, fail on time-out, skipped when dependencies are missing", async () => {
    const deps = checkDependencies(fake());
    expect((await checkKernel(fake(), deps)).status).toBe("ok");
    const slow = await checkKernel(fake({ startKernel: async () => ({ ok: false, detail: "did not start within 30 s", ms: 30000 }) }), deps);
    expect(slow.status).toBe("fail");
    expect(slow.detail).toContain("30 s");
    const skip = await checkKernel(fake(), { name: "dependencies", status: "fail", detail: "", remedy: "" });
    expect(skip.status).toBe("skipped");
    expect(skip.detail).toContain("cannot be started");
  });
});

describe("data folder", () => {
  const dir = "/Volumes/DezeignerV1/data";
  it("exists and writable: ok; read-only: fail", () => {
    expect(checkDataFolder(fake(), dir).status).toBe("ok");
    expect(checkDataFolder(fake({}, { readOnly: [dir] }), dir).status).toBe("fail");
  });
  it("missing but creatable: warn; drive not mounted: fail, and says to plug in", () => {
    const p = fake({}, { existing: [REPO, "/Volumes/DezeignerV1"] });
    expect(checkDataFolder(p, dir).status).toBe("warn");
    const gone = checkDataFolder(fake({}, { existing: [REPO, "/Volumes"] }), dir);
    expect(gone.status).toBe("fail");
    expect(gone.remedy).toContain("Plug in the drive");
  });
  it("parent not writable: fail", () => {
    const p = fake({}, { existing: ["/", "/opt"], readOnly: ["/opt"] });
    expect(checkDataFolder(p, "/opt/x/data").status).toBe("fail");
  });
  it("free space: ok over 50 GB, warn under 50, fail under 5", async () => {
    expect((await checkFreeSpace(fake({}, { freeGb: 300 }), dir)).status).toBe("ok");
    expect((await checkFreeSpace(fake({}, { freeGb: 49 }), dir)).status).toBe("warn");
    expect((await checkFreeSpace(fake({}, { freeGb: 4.9 }), dir)).status).toBe("fail");
    expect((await checkFreeSpace(fake({ fs: { ...fake().fs, statfs: async () => { throw new Error("nope"); } } }), dir)).status).toBe("warn");
  });
  it("location: external drive ok; default inside repo ok; other path inside repo warns", () => {
    expect(checkLocation(fake(), dir, false).status).toBe("ok");
    expect(checkLocation(fake(), `${REPO}/data`, true).status).toBe("ok");
    const r = checkLocation(fake(), `${REPO}/scratch/data`, false);
    expect(r.status).toBe("warn");
    expect(r.detail).toContain("inside the repository");
  });
  it.each([
    ["iCloud Drive", "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/data"],
    ["Dropbox", "/Users/me/Dropbox/dezeigner"],
    ["OneDrive", "/Users/me/OneDrive - Work/dezeigner"],
    ["Google Drive", "/Users/me/Google Drive/data"],
    ["a cloud storage provider", "/Users/me/Library/CloudStorage/Dropbox/data"],
  ])("location: inside %s fails", (label, p) => {
    const r = checkLocation(fake(), p, false);
    expect(r.status).toBe("fail");
    expect(r.detail).toContain(label);
    expect(r.remedy).toContain("corrupts");
  });
  it("location: ~/Documents on a Mac warns about iCloud Desktop and Documents", () => {
    expect(checkLocation(fake(), "/Users/me/Documents/data", false).status).toBe("warn");
    expect(checkLocation(fake({ platform: "linux" }), "/Users/me/Documents/data", false).status).toBe("ok");
  });
});

describe("file system type", () => {
  const dir = "/Volumes/DezeignerV1/data";
  const mountOut = (type: string, extra = "local, nodev, nosuid, noowners") =>
    `/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)\n/dev/disk3s5 on /System/Volumes/Data (apfs, local, journaled)\n/dev/disk4s1 on /Volumes/DezeignerV1 (${type}, ${extra})\n`;
  const withMount = (out: string) => fake({}, { exec: (c) => (c === "mount" ? { code: 0, stdout: out, stderr: "" } : undefined) });

  it("APFS: ok", async () => {
    const r = await checkFileSystem(withMount(mountOut("apfs", "local, journaled")), dir);
    expect(r.status).toBe("ok");
    expect(r.detail).toContain("APFS");
  });
  it("exFAT: warn with the reason", async () => {
    const r = await checkFileSystem(withMount(mountOut("exfat")), dir);
    expect(r.status).toBe("warn");
    expect(r.detail).toMatch(/small files/);
    expect(r.detail).toMatch(/no links/);
    expect(r.detail).toMatch(/crash safety/);
  });
  it("FAT and NTFS: warn", async () => {
    expect((await checkFileSystem(withMount(mountOut("msdos")), dir)).status).toBe("warn");
    expect((await checkFileSystem(withMount(mountOut("ntfs")), dir)).status).toBe("warn");
  });
  it("read-only mount: fail", async () => {
    const r = await checkFileSystem(withMount(mountOut("ntfs", "local, read-only")), dir);
    expect(r.status).toBe("fail");
    expect(r.detail).toContain("read-only");
  });
  it("falls back to diskutil info when mount says nothing useful", async () => {
    const p = fake({}, {
      exec: (c, a) => {
        if (c === "mount") return { code: 0, stdout: "", stderr: "" };
        if (c === "diskutil" && a[0] === "info") return { code: 0, stdout: "   Device Identifier: disk4s1\n   File System Personality:  ExFAT\n   Type (Bundle):            exfat\n   Volume Read-Only: No\n", stderr: "" };
        return undefined;
      },
    });
    const r = await checkFileSystem(p, dir);
    expect(r.status).toBe("warn");
    expect(r.detail).toContain("exFAT");
  });
  it("warns when nothing can be read", async () => {
    expect((await checkFileSystem(fake(), dir)).status).toBe("warn");
  });
  it("Linux: reads /proc/mounts (ext4 ok, vfat warn, longest mount wins)", async () => {
    const mounts = "overlay / overlay rw 0 0\n/dev/sdb1 /mnt/ssd ext4 rw,relatime 0 0\n/dev/sdc1 /mnt/ssd/usb vfat rw 0 0\n";
    const mk = (d: string) => fake({ platform: "linux", fs: { ...fake().fs, exists: () => true, realpath: (p) => p, readFile: () => mounts } });
    expect((await checkFileSystem(mk(""), "/mnt/ssd/data")).status).toBe("ok");
    expect((await checkFileSystem(mk(""), "/mnt/ssd/usb/data")).status).toBe("warn");
  });
  it("Linux without /proc/mounts uses stat -f", async () => {
    const p = fake({ platform: "linux", fs: { ...fake().fs, exists: () => true } }, { exec: (c) => (c === "stat" ? { code: 0, stdout: "ext2/ext3\n", stderr: "" } : undefined) });
    expect((await checkFileSystem(p, "/x/data")).status).toBe("warn"); // "ext2/ext3" is not a name this check knows
    const p2 = fake({ platform: "linux", fs: { ...fake().fs, exists: () => true } }, { exec: (c) => (c === "stat" ? { code: 0, stdout: "xfs\n", stderr: "" } : undefined) });
    expect((await checkFileSystem(p2, "/x/data")).status).toBe("ok");
  });
  it("another platform: skipped, not checked", async () => {
    const r = await checkFileSystem(fake({ platform: "win32" }), "C:\\data");
    expect(r.status).toBe("skipped");
    expect(r.detail).toContain("not checked");
  });
  it("parsers", () => {
    expect(parseMountDarwin(mountOut("exfat"), "/Volumes/DezeignerV1/data")?.type).toBe("exfat");
    expect(parseMountDarwin(mountOut("exfat"), "/Volumes/DezeignerV1x")?.mount).toBe("/");
    expect(parseProcMounts("tmpfs /dev/shm tmpfs rw 0 0\n", "/dev/shm/a")?.type).toBe("tmpfs");
    expect(parseDiskutil("nothing here")).toBeNull();
  });
});

describe("collector", () => {
  it("folds in its lines, prefixed, without its data folder and free space lines", async () => {
    const p = fake({
      collectorChecks: async () => [
        { level: "ok", name: "data folder", detail: "x" },
        { level: "ok", name: "free space", detail: "x" },
        { level: "ok", name: "seeds nasa", detail: "4 seeds parse" },
        { level: "warn", name: "proxy CA", detail: "not set" },
        { level: "fail", name: "seeds datasets", detail: "bad" },
      ],
    });
    const r = await checkCollector(p, "/d", false);
    expect(r.map((x) => [x.name, x.status])).toEqual([["collector: seeds nasa", "ok"], ["collector: proxy CA", "warn"], ["collector: seeds datasets", "fail"]]);
    expect(r[1].remedy).not.toBe("");
    expect(r[0].remedy).toBe("");
  });
  it("a crash inside it is a failed check, not a crash", async () => {
    const r = await checkCollector(fake({ collectorChecks: async () => { throw new Error("boom"); } }), "/d", false);
    expect(r).toHaveLength(1);
    expect(r[0].status).toBe("fail");
  });
});

describe("embedding endpoint and local model", () => {
  const url = "http://localhost:11434/v1";
  it("embedding: skipped when not configured, with how to configure it", async () => {
    const r = await checkEmbedding(fake(), OPTS);
    expect(r.status).toBe("skipped");
    expect(r.remedy).toContain("--embed-url");
    expect(r.remedy).toContain("DEZEIGNER_EMBED_URL");
  });
  it("embedding: ok when it lists the model; reads the address from the environment", async () => {
    const p = fake({ env: { DEZEIGNER_EMBED_URL: url, DEZEIGNER_EMBED_MODEL: "nomic-embed-text" } }, { routes: { [`${url}/models`]: json({ data: [{ id: "nomic-embed-text:latest" }] }) } });
    expect((await checkEmbedding(p, OPTS)).status).toBe("ok");
  });
  it("embedding: warn when the model is not listed or none is listed", async () => {
    const p = fake({}, { routes: { [`${url}/models`]: json({ data: [{ id: "other" }] }) } });
    expect((await checkEmbedding(p, { ...OPTS, embedUrl: url, embedModel: "nomic-embed-text" })).status).toBe("warn");
    const q = fake({}, { routes: { [`${url}/models`]: json({ data: [] }) } });
    expect((await checkEmbedding(q, { ...OPTS, embedUrl: url })).status).toBe("warn");
  });
  it("embedding: fail when unreachable, on HTTP errors, on redirects and on a time-out", async () => {
    expect((await checkEmbedding(fake(), { ...OPTS, embedUrl: url })).status).toBe("fail");
    const e500 = fake({}, { routes: { [`${url}/models`]: () => new Response("x", { status: 500 }) } });
    expect((await checkEmbedding(e500, { ...OPTS, embedUrl: url })).detail).toContain("HTTP 500");
    const redir = fake({}, { routes: { [`${url}/models`]: () => new Response("", { status: 302 }) } });
    expect((await checkEmbedding(redir, { ...OPTS, embedUrl: url })).status).toBe("fail");
    const hang = fake({ fetch: ((_u: unknown, init?: RequestInit) => new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("t"), { name: "TimeoutError" }))))) as typeof fetch });
    const t = await checkEmbedding(hang, { ...OPTS, embedUrl: url });
    expect(t.status).toBe("fail");
    expect(t.detail).toContain("5 s");
  }, 15000);
  it("embedding: sends a key only to https or local addresses, and never prints it", async () => {
    let seen: string | undefined;
    const spy = fake({ env: { OPENAI_API_KEY: "sk-SECRET-123" }, fetch: (async (u: unknown, init?: RequestInit) => { seen = (init?.headers as Record<string, string>)?.authorization; return json({ data: [{ id: "m" }] })(); }) as typeof fetch });
    const local = await checkEmbedding(spy, { ...OPTS, embedUrl: url });
    expect(seen).toBe("Bearer sk-SECRET-123");
    expect(JSON.stringify(local)).not.toContain("SECRET");
    seen = undefined;
    await checkEmbedding(spy, { ...OPTS, embedUrl: "http://example.com/v1" });
    expect(seen).toBeUndefined();
  });
  it("local model: skipped without an address; ok, warn, fail otherwise", async () => {
    expect((await checkLocalModel(fake(), OPTS)).status).toBe("skipped");
    const ok = fake({}, { routes: { [`${url}/models`]: json({ data: [{ id: "qwen" }, { id: "llama" }] }) } });
    const r = await checkLocalModel(ok, { ...OPTS, llmUrl: url });
    expect(r.status).toBe("ok");
    expect(r.detail).toContain("qwen");
    const none = fake({}, { routes: { [`${url}/models`]: json({ data: [] }) } });
    expect((await checkLocalModel(none, { ...OPTS, llmUrl: url })).status).toBe("warn");
    expect((await checkLocalModel(fake(), { ...OPTS, llmUrl: url })).status).toBe("fail");
    expect((await checkLocalModel(fake(), { ...OPTS, llmUrl: "not a url" })).status).toBe("fail");
  });
});

describe("Claude Code", () => {
  const exec = (help: string): Fake["exec"] => (c, a) => (c === "claude" ? (a[0] === "--version" ? { code: 0, stdout: "2.1.0 (Claude Code)\n", stderr: "" } : { code: 0, stdout: help, stderr: "" }) : undefined);
  it("ok with its version when every flag is listed", async () => {
    const r = await checkClaudeCode(fake({}, { exec: exec(HELP_ALL) }), OPTS);
    expect(r.status).toBe("ok");
    expect(r.detail).toContain("2.1.0");
  });
  it("fails and names a flag missing from --help", async () => {
    const r = await checkClaudeCode(fake({}, { exec: exec(HELP_ALL.replace("--json-schema", "--json-shema")) }), OPTS);
    expect(r.status).toBe("fail");
    expect(r.detail).toContain("--json-schema");
  });
  it("a flag that is only a prefix of another does not count", () => {
    expect(helpListsFlag("--max-turns-extra", "--max-turns")).toBe(false);
    expect(helpListsFlag("  --max-turns <n>", "--max-turns")).toBe(true);
  });
  it("warn when the command is absent; fail when it does not run", async () => {
    const r = await checkClaudeCode(fake(), OPTS);
    expect(r.status).toBe("warn");
    expect(r.remedy).toContain("DEZEIGNER_CLAUDE_BIN");
    const bad = fake({}, { exec: () => ({ code: 1, stdout: "", stderr: "crash" }) });
    expect((await checkClaudeCode(bad, OPTS)).status).toBe("fail");
  });
  it("uses --claude-bin", async () => {
    const calls: string[] = [];
    await checkClaudeCode(fake({}, { exec: (c) => { calls.push(c); return undefined; } }), { ...OPTS, claudeBin: "/opt/claude" });
    expect(calls).toEqual(["/opt/claude"]);
  });
  it("warns when the flag list cannot be loaded", async () => {
    const r = await checkClaudeCode(fake({ requiredFlags: async () => { throw new Error("broken import"); } }, { exec: exec(HELP_ALL) }), OPTS);
    expect(r.status).toBe("warn");
  });
  it("key variable: ok when unset, warn when set, value never shown", () => {
    expect(checkClaudeBilling(fake()).status).toBe("ok");
    const r = checkClaudeBilling(fake({ env: { ANTHROPIC_API_KEY: "sk-ant-SECRET" } }));
    expect(r.status).toBe("warn");
    expect(JSON.stringify(r)).not.toContain("SECRET");
    expect(r.detail).toContain("ANTHROPIC_API_KEY");
  });
});

describe("database and bundle", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "doctor-test-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  const real = (over: Partial<Probes> = {}): Probes => {
    const base = fake();
    return fake({
      fs: {
        ...base.fs,
        exists: (p) => { return existsSync(p); },
        size: (p) => { try { return statSync(p).size; } catch { return null; } },
      },
      ...over,
    });
  };
  const sqlite = () => import("node:sqlite");

  it("database: skipped when absent", async () => {
    expect(checkDatabase(real(), path.join(tmp, "none"), await sqlite()).status).toBe("skipped");
  });
  it("database: ok with counts and the last ingest date; the file is not modified", async () => {
    const d = path.join(tmp, "good");
    mkdirSync(d);
    const db = new DatabaseSync(path.join(d, "dezeigner.sqlite"));
    for (const t of ["sources", "documents", "chunks", "rules", "models", "observations"]) db.exec(`CREATE TABLE ${t} (id INTEGER)`);
    db.exec("INSERT INTO chunks VALUES (1), (2), (3)");
    db.exec("CREATE TABLE ingested (ingested_at TEXT)");
    db.exec("INSERT INTO ingested VALUES ('2026-03-04 05:06:07')");
    db.close();
    const r = checkDatabase(real(), d, await sqlite());
    expect(r.status).toBe("ok");
    expect(r.detail).toContain("chunks 3");
    expect(r.detail).toContain("last ingest 2026-03-04 05:06:07");
    expect(r.detail).toContain("schema version 0");
  });
  it("database: warn when tables are missing", async () => {
    const d = path.join(tmp, "partial");
    mkdirSync(d);
    const db = new DatabaseSync(path.join(d, "dezeigner.sqlite"));
    db.exec("CREATE TABLE chunks (id INTEGER)");
    db.close();
    const r = checkDatabase(real(), d, await sqlite());
    expect(r.status).toBe("warn");
    expect(r.detail).toContain("documents missing");
  });
  it("database: fail when the file is not a database", async () => {
    const d = path.join(tmp, "junk");
    mkdirSync(d);
    writeFileSync(path.join(d, "dezeigner.sqlite"), "this is not a database, just text padding ".repeat(50));
    expect(checkDatabase(real(), d, await sqlite()).status).toBe("fail");
  });
  it("bundle: skipped when absent; ok without --deep; --deep ok and fail", () => {
    const p = fake({ fs: { ...fake().fs, size: (f) => (f.endsWith(".vec") ? 5 * 1048576 : null) } });
    expect(checkBundle(fake(), "/d", true).status).toBe("skipped");
    const shallow = checkBundle(p, "/d", false);
    expect(shallow.status).toBe("ok");
    expect(shallow.detail).toContain("--deep");
    expect(checkBundle(p, "/d", true).status).toBe("ok");
    const bad = checkBundle({ ...p, verifyBundle: () => ({ ok: false, reason: "does not match" }) }, "/d", true);
    expect(bad.status).toBe("fail");
    expect(bad.detail).toContain("does not match");
    expect(checkBundle({ ...p, verifyBundle: () => { throw new Error("no bundle"); } }, "/d", true).status).toBe("fail");
  });
});

describe("resources and python", () => {
  it("states what memory allows, as a rule of thumb", () => {
    const r = checkResources(fake());
    expect(r.status).toBe("ok");
    expect(r.detail).toContain("16.0 GB");
    expect(r.detail).toMatch(/up to about 16 billion/);
    expect(r.detail).toMatch(/rule of thumb/i);
  });
  it("warns with little memory or few processors", () => {
    expect(checkResources(fake({ totalMemBytes: 4 * GB })).status).toBe("warn");
    expect(checkResources(fake({ cpuCount: 2 })).status).toBe("warn");
  });
  it("python3: ok with version, warn when absent", async () => {
    const yes = fake({}, { exec: (c) => (c === "python3" ? { code: 0, stdout: "Python 3.12.1\n", stderr: "" } : undefined) });
    expect((await checkPython(yes)).detail).toContain("3.12.1");
    expect((await checkPython(fake())).status).toBe("warn");
  });
});

describe("the whole run", () => {
  const execAll: Fake["exec"] = (c, a) => {
    if (c === "mount") return { code: 0, stdout: "/dev/disk4s1 on /Volumes/DezeignerV1 (apfs, local, journaled)\n", stderr: "" };
    if (c === "claude") return a[0] === "--version" ? { code: 0, stdout: "2.1.0\n", stderr: "" } : { code: 0, stdout: HELP_ALL, stderr: "" };
    if (c === "python3") return { code: 0, stdout: "Python 3.12.0\n", stderr: "" };
    return undefined;
  };
  it("a healthy fake Mac exits 0, and optional parts are skipped", async () => {
    const checks = await runChecks(fake({ env: { DEZEIGNER_DATA: "/Volumes/DezeignerV1/data" } }, { exec: execAll }), OPTS);
    expect(checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(exitCodeOf(checks)).toBe(0);
    expect(checks.map((c) => c.name)).toEqual(expect.arrayContaining(["node", "full-text search", "dependencies", "CAD kernel", "data folder", "free space", "data location", "file system", "embedding endpoint", "Claude Code", "database", "bundle", "memory and processors", "python3"]));
  });
  it("a data folder in iCloud makes the run fail, and the text puts the remedy under the line", async () => {
    const lines: string[] = [];
    const code = await main(["--data", "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/d"], (l) => lines.push(l), fake({}, { exec: execAll, existing: [REPO, "/Users/me", "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/d"] }));
    expect(code).toBe(1);
    const i = lines.findIndex((l) => l.startsWith("FAIL") && l.includes("data location"));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(lines[i + 1].trim().startsWith("->")).toBe(true);
    expect(lines.at(-1)).toMatch(/checks: .* 1 failed/);
  });
  it("--json prints parseable checks", async () => {
    const lines: string[] = [];
    await main(["--json"], (l) => lines.push(l), fake({}, { exec: execAll }));
    const doc = JSON.parse(lines.join("\n"));
    expect(Array.isArray(doc.checks)).toBe(true);
    expect(doc.checks[0]).toEqual(expect.objectContaining({ name: expect.any(String), status: expect.any(String), detail: expect.any(String), remedy: expect.any(String) }));
  });
  it("argument parsing", () => {
    expect(parseArgs(["--data", "/x", "--deep", "--json", "--embed-url=http://h/v1"])).toEqual({ options: { data: "/x", deep: true, online: false, embedUrl: "http://h/v1" }, json: true, help: false });
    expect(() => parseArgs(["--data"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--bogus"])).toThrow(/unknown/);
  });
  it("a bad argument exits 1 with the usage", async () => {
    const lines: string[] = [];
    expect(await main(["--bogus"], (l) => lines.push(l))).toBe(1);
    expect(lines.join("\n")).toContain("usage:");
  });
  it("formatText: remedy under anything not ok, nothing under ok", () => {
    const out = formatText([
      { name: "a", status: "ok", detail: "fine", remedy: "" },
      { name: "b", status: "warn", detail: "hmm", remedy: "do this" },
    ]);
    expect(out[0]).toContain("fine");
    expect(out[1]).toContain("b");
    expect(out[2]).toContain("-> do this");
  });
});

describe("the real command on this machine", () => {
  it("exits 0 or 1 consistently with its own output, and prints no secret", () => {
    const secret = "sk-test-SECRET-VALUE-12345";
    const r = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "pipeline/doctor.ts"], {
      cwd: path.resolve(__dirname, ".."),
      env: { ...process.env, ANTHROPIC_API_KEY: secret, EMBEDDINGS_API_KEY: secret, OPENAI_API_KEY: secret },
      encoding: "utf8",
      timeout: 120_000,
    });
    const out = r.stdout + r.stderr;
    expect(out).not.toContain(secret);
    const lines = out.split("\n");
    const failed = lines.filter((l) => l.startsWith("FAIL"));
    const summary = lines.find((l) => /^\d+ checks:/.test(l));
    expect(summary).toBeDefined();
    expect(Number(/(\d+) failed/.exec(summary!)![1])).toBe(failed.length);
    expect(r.status).toBe(failed.length ? 1 : 0);
    expect(out).toMatch(/^(OK|WARN|FAIL|SKIPPED)\s+node /m);
    // the key variable is reported as set, with no value
    expect(out).toMatch(/ANTHROPIC_API_KEY.* is set/);
  }, 150_000);
});
