// The checks of `npm run doctor`. Each one is a function of the probes and returns a CheckResult (or a few).
// Nothing here prints a secret: key variables are reported only as set or not set.
import path from "node:path";
import { fail, ok, skipped, warn, type CheckResult, type Options, type Probes } from "./types";

const GB = 1024 ** 3;
export const MIN_NODE: [number, number] = [22, 5];
export const WARN_FREE_GB = 50;
export const FAIL_FREE_GB = 5;
export const KERNEL_TIMEOUT_MS = 30_000;
export const ENDPOINT_TIMEOUT_MS = 5_000;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------------------------------------- node and SQLite

export async function checkNode(p: Probes): Promise<CheckResult> {
  const name = "node";
  const [major, minor] = p.nodeVersion.split(".").map(Number);
  if (major < MIN_NODE[0] || (major === MIN_NODE[0] && minor < MIN_NODE[1]))
    return fail(name, `Node ${p.nodeVersion}; ${MIN_NODE.join(".")} or newer is needed`, "Install Node 22 (for example `brew install node@22`, or from nodejs.org), open a new terminal and run `node -v`.");
  try {
    await p.loadSqlite();
  } catch (e) {
    return fail(name, `Node ${p.nodeVersion}, but node:sqlite does not load (${errMsg(e)})`, "Use Node 22.5 or newer; older builds and some builds without SQLite lack node:sqlite.");
  }
  return ok(name, `Node ${p.nodeVersion}, node:sqlite loads`);
}

export async function checkFts5(p: Probes): Promise<CheckResult> {
  const name = "full-text search";
  let sqlite;
  try {
    sqlite = await p.loadSqlite();
  } catch (e) {
    return skipped(name, `node:sqlite is not available (${errMsg(e)})`, "Fix the node check first.");
  }
  try {
    const db = new sqlite.DatabaseSync(":memory:");
    try {
      db.exec("CREATE VIRTUAL TABLE t USING fts5(body)");
      db.exec("INSERT INTO t(body) VALUES ('stainless steel bracket'), ('aluminium plate')");
      const rows = db.prepare("SELECT body FROM t WHERE t MATCH ?").all("steel") as { body: string }[];
      if (rows.length !== 1) return fail(name, `FTS5 table created but a query returned ${rows.length} rows, expected 1`, "This Node build has a faulty SQLite; install Node 22 from nodejs.org.");
    } finally {
      db.close();
    }
  } catch (e) {
    return fail(name, `FTS5 is not available: ${errMsg(e)}`, "The knowledge base needs SQLite FTS5. Install Node 22 from nodejs.org (the official builds include it).");
  }
  return ok(name, "FTS5 table created and queried in memory");
}

// ---------------------------------------------------------------------------------------------- dependencies and kernel

export const REQUIRED_PACKAGES = ["tsx", "typescript", "replicad", "replicad-opencascadejs"];

export function checkDependencies(p: Probes): CheckResult {
  const name = "dependencies";
  const missing: string[] = [];
  for (const pkg of REQUIRED_PACKAGES) {
    try {
      p.resolvePackage(pkg);
    } catch {
      missing.push(pkg);
    }
  }
  if (missing.length) return fail(name, `not installed: ${missing.join(", ")}`, "Run `npm install` in the repository folder.");
  return ok(name, `${REQUIRED_PACKAGES.join(", ")} are installed`);
}

export async function checkKernel(p: Probes, deps: CheckResult): Promise<CheckResult> {
  const name = "CAD kernel";
  if (deps.status === "fail") return skipped(name, "dependencies are missing, so the kernel cannot be started here", "Fix the dependencies check first.");
  const r = await p.startKernel(KERNEL_TIMEOUT_MS);
  if (r.ok) return ok(name, r.detail);
  return fail(name, r.detail, "Run `npm install` again; if it still fails, delete node_modules and run `npm install`. The kernel is a WebAssembly file in replicad-opencascadejs.");
}

// ---------------------------------------------------------------------------------------------- data folder

export function resolveDataDir(p: Probes, o: Options): { dir: string; isDefault: boolean } {
  const given = o.data || p.env.DEZEIGNER_DATA;
  const dir = path.resolve(p.cwd, given || "data");
  const isDefault = !given || dir === path.resolve(p.repoRoot, "data");
  return { dir, isDefault };
}

function nearestExisting(p: Probes, dir: string): string {
  let cur = dir;
  for (;;) {
    if (p.fs.exists(cur)) return cur;
    const up = path.dirname(cur);
    if (up === cur) return cur;
    cur = up;
  }
}

function real(p: Probes, x: string): string {
  try {
    return p.fs.realpath(x);
  } catch {
    return x;
  }
}

export function checkDataFolder(p: Probes, dir: string): CheckResult {
  const name = "data folder";
  if (p.fs.exists(dir)) {
    return p.fs.writable(dir) ? ok(name, `${dir} exists and is writable`) : fail(name, `${dir} exists but is not writable`, "Check the drive is not mounted read-only (NTFS is read-only on a Mac) and that you own the folder.");
  }
  const vol = /^(\/Volumes\/[^/]+)(\/|$)/.exec(dir);
  if (vol && !p.fs.exists(vol[1])) return fail(name, `${dir} does not exist and ${vol[1]} is not mounted`, `Plug in the drive and check that it is named ${path.basename(vol[1])} in Finder, then run doctor again.`);
  const up = nearestExisting(p, dir);
  if (!p.fs.writable(up)) return fail(name, `${dir} does not exist and ${up} is not writable, so it cannot be created`, "Choose a folder you can write to with `--data <dir>` or DEZEIGNER_DATA, or create it yourself with the right permissions.");
  return warn(name, `${dir} does not exist yet; it can be created under ${up}`, `Run \`mkdir -p ${dir}\` (the collector also creates it on first use).`);
}

export async function checkFreeSpace(p: Probes, dir: string): Promise<CheckResult> {
  const name = "free space";
  const at = nearestExisting(p, dir);
  let free: number;
  try {
    const s = await p.fs.statfs(at);
    free = s.bavail * s.bsize;
  } catch (e) {
    return warn(name, `could not read free space of ${at}: ${errMsg(e)}`, "Check free space by hand in Finder (Get Info on the drive).");
  }
  const gb = free / GB;
  const text = `${gb.toFixed(1)} GB free on the volume holding ${at}`;
  if (gb < FAIL_FREE_GB) return fail(name, `${text}; under ${FAIL_FREE_GB} GB`, "Free some space or use a bigger drive. The plan budgets about 500 GB for the whole data folder (docs/dezeigner-master-plan.md, section 14).");
  if (gb < WARN_FREE_GB) return warn(name, `${text}; under ${WARN_FREE_GB} GB`, "A full collection needs far more than this; expect the collector to stop at its caps or the disk to fill. Plan for about 500 GB.");
  return ok(name, text);
}

const CLOUD_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\/Library\/Mobile Documents(\/|$)/i, label: "iCloud Drive" },
  { re: /\/iCloud Drive(\/|$)/i, label: "iCloud Drive" },
  { re: /\/Library\/CloudStorage(\/|$)/i, label: "a cloud storage provider (Library/CloudStorage)" },
  { re: /\/Dropbox( |\/|$)/i, label: "Dropbox" },
  { re: /\/OneDrive( |-|\/|$)/i, label: "OneDrive" },
  { re: /\/(Google ?Drive|GoogleDrive)( |-|\/|$)/i, label: "Google Drive" },
];

export function checkLocation(p: Probes, dir: string, isDefault: boolean): CheckResult {
  const name = "data location";
  const candidates = [dir, real(p, nearestExisting(p, dir))];
  for (const c of candidates) {
    for (const { re, label } of CLOUD_PATTERNS) {
      if (re.test(c)) return fail(name, `${dir} is inside ${label}`, "A synced folder corrupts a live database and re-uploads every file. Put the data folder on the external drive (for example /Volumes/DezeignerV1/data) or another folder that is not synced.");
    }
  }
  const home = p.homedir;
  if (p.platform === "darwin" && home) {
    const rel = path.relative(home, dir);
    const first = rel.split(path.sep)[0];
    if (!rel.startsWith("..") && (first === "Desktop" || first === "Documents"))
      return warn(name, `${dir} is under ~/${first}, which iCloud syncs when "Desktop & Documents Folders" is switched on`, "Switch that setting off, or use a folder outside Desktop and Documents, or the external drive.");
  }
  const ex = nearestExisting(p, dir);
  const target = path.join(real(p, ex), path.relative(ex, dir));
  const rel = path.relative(real(p, p.repoRoot), target);
  const inside = rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  if (inside && !isDefault) return warn(name, `${dir} is inside the repository`, "The repository is public. Keep the data folder outside it (the external drive), so that a commit can never pick up collected files or the owner/ folder.");
  if (inside) return ok(name, `${dir} is the default folder inside the repository (data/ is git-ignored)`);
  return ok(name, `${dir} is outside the repository and not in a synced folder`);
}

interface FsKind {
  type: string;
  mount?: string;
  readOnly?: boolean;
}

/** Parse the output of macOS `mount`: "/dev/disk4s1 on /Volumes/X (exfat, local, nodev, nosuid, noowners)". */
export function parseMountDarwin(out: string, target: string): FsKind | null {
  let best: FsKind | null = null;
  for (const line of out.split("\n")) {
    const m = /^(.+?) on (.+?) \(([^)]*)\)\s*$/.exec(line.trim());
    if (!m) continue;
    const mount = m[2];
    if (target !== mount && !target.startsWith(mount.endsWith("/") ? mount : mount + "/")) continue;
    if (best && best.mount!.length >= mount.length) continue;
    const opts = m[3].split(",").map((s) => s.trim().toLowerCase());
    best = { type: opts[0], mount, readOnly: opts.includes("read-only") };
  }
  return best;
}

/** Parse /proc/mounts: "device mountpoint fstype options 0 0". */
export function parseProcMounts(text: string, target: string): FsKind | null {
  let best: FsKind | null = null;
  for (const line of text.split("\n")) {
    const f = line.trim().split(/\s+/);
    if (f.length < 4) continue;
    const mount = f[1].replace(/\\040/g, " ");
    if (target !== mount && !target.startsWith(mount.endsWith("/") ? mount : mount + "/")) continue;
    if (best && best.mount!.length > mount.length) continue;
    best = { type: f[2].toLowerCase(), mount, readOnly: f[3].split(",").includes("ro") };
  }
  return best;
}

/** Parse `diskutil info <volume>`: "File System Personality: ExFAT" and "Type (Bundle): exfat". */
export function parseDiskutil(out: string): FsKind | null {
  const bundle = /Type \(Bundle\):\s*(\S+)/i.exec(out);
  const pers = /File System Personality:\s*(.+)/i.exec(out);
  const raw = (bundle?.[1] ?? pers?.[1] ?? "").trim().toLowerCase();
  if (!raw) return null;
  const ro = /Volume Read-Only:\s*(Yes)/i.test(out);
  return { type: raw, readOnly: ro };
}

const FS_ADVICE: Array<{ re: RegExp; label: string; level: "ok" | "warn"; why: string }> = [
  { re: /^apfs/, label: "APFS", level: "ok", why: "" },
  { re: /^hfs/, label: "Mac OS Extended (HFS+)", level: "ok", why: "" },
  { re: /^(ext[234]|xfs|btrfs|zfs|f2fs)$/, label: "", level: "ok", why: "" },
  { re: /^exfat/, label: "exFAT", level: "warn", why: "it is slow with very many small files, has no links, and has weak crash safety (an unplugged drive can leave the database damaged)" },
  { re: /^(msdos|vfat|fat|fat32|fat16)/, label: "FAT", level: "warn", why: "it is slow with very many small files, has no links, a 4 GB file size limit, and weak crash safety" },
  { re: /^(ntfs|ntfs3|fuseblk)/, label: "NTFS", level: "warn", why: "a Mac mounts it read-only unless extra software is installed, it is slow with very many small files, and crash safety is weak outside Windows" },
  { re: /^(tmpfs|ramfs)$/, label: "memory-backed file system", level: "warn", why: "everything in it is lost at reboot" },
];

export async function checkFileSystem(p: Probes, dir: string): Promise<CheckResult> {
  const name = "file system";
  if (p.platform !== "darwin" && p.platform !== "linux") return skipped(name, `not checked on ${p.platform}`, "Make sure the data folder is on a journaled file system (not FAT or exFAT).");
  const at = real(p, nearestExisting(p, dir));
  let kind: FsKind | null = null;
  if (p.platform === "darwin") {
    const m = await p.exec("mount", []);
    if (m.code === 0) kind = parseMountDarwin(m.stdout, at);
    if (!kind) {
      const d = await p.exec("diskutil", ["info", at]);
      if (d.code === 0) kind = parseDiskutil(d.stdout);
    }
  } else {
    try {
      kind = parseProcMounts(p.fs.readFile("/proc/mounts"), at);
    } catch {
      /* fall through to stat */
    }
    if (!kind) {
      const s = await p.exec("stat", ["-f", "-c", "%T", at]);
      if (s.code === 0 && s.stdout.trim()) kind = { type: s.stdout.trim().toLowerCase() };
    }
  }
  if (!kind) return warn(name, `could not tell the file system of ${at}`, p.platform === "darwin" ? `Run \`diskutil info "${at}"\` and read "File System Personality"; APFS is best.` : `Run \`stat -f ${at}\` and check the type.`);
  if (kind.readOnly) return fail(name, `${kind.type} volume${kind.mount ? ` at ${kind.mount}` : ""} is mounted read-only`, "Remount it read-write; NTFS drives are read-only on a Mac. Reformat the drive as APFS (Disk Utility) if it holds nothing you need.");
  const adv = FS_ADVICE.find((a) => a.re.test(kind!.type));
  const shown = adv?.label || kind.type;
  if (!adv) return warn(name, `${shown}${kind.mount ? ` at ${kind.mount}` : ""}: not a type this check knows`, "APFS (Mac) or ext4 (Linux) are the tested choices; check that it is journaled and has no size limits.");
  if (adv.level === "warn")
    return warn(name, `${shown}${kind.mount ? ` at ${kind.mount}` : ""}: ${adv.why}`, "Reformat the drive as APFS in Disk Utility (this erases it), or accept the risk and keep a backup of the database.");
  return ok(name, `${shown}${kind.mount ? ` at ${kind.mount}` : ""}`);
}

// ---------------------------------------------------------------------------------------------- collector

/** Folds in the lines of `npm run collect -- doctor`. Its data-folder and free-space lines are left out: the checks above are stricter. */
export async function checkCollector(p: Probes, dir: string, online: boolean): Promise<CheckResult[]> {
  let lines;
  try {
    lines = await p.collectorChecks(dir, online);
  } catch (e) {
    return [fail("collector", `the collector's own checks could not run: ${errMsg(e)}`, "Run `npm run collect -- doctor` to see the error.")];
  }
  return lines
    .filter((l) => l.name !== "data folder" && l.name !== "free space")
    .map((l) => ({
      name: `collector: ${l.name}`,
      status: l.level,
      detail: l.detail,
      remedy: l.level === "ok" ? "" : "See `npm run collect -- doctor` and docs/dezeigner-sources.md.",
    }));
}

// ---------------------------------------------------------------------------------------------- HTTP endpoints

function isLocalOrHttps(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === "https:") return true;
  if (u.protocol !== "http:") return false;
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127\.\d+\.\d+\.\d+$/.test(h);
}

/** Asks `<base>/models` and returns the model ids. Never puts the key in a message. */
async function listModels(p: Probes, base: string, keyVars: string[]): Promise<{ ok: true; models: string[]; keySent: boolean } | { ok: false; why: string }> {
  let url: URL;
  try {
    url = new URL(base.replace(/\/+$/, "") + "/models");
  } catch {
    return { ok: false, why: "the address is not a valid URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, why: "the address must start with http:// or https://" };
  const keyVar = keyVars.find((v) => p.env[v]);
  const headers: Record<string, string> = {};
  let keySent = false;
  if (keyVar && isLocalOrHttps(base)) {
    headers.authorization = `Bearer ${p.env[keyVar]}`;
    keySent = true;
  }
  try {
    const res = await p.fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(ENDPOINT_TIMEOUT_MS) });
    if (res.status >= 300 && res.status < 400) return { ok: false, why: `redirected (HTTP ${res.status}); redirects are not followed` };
    if (!res.ok) return { ok: false, why: `HTTP ${res.status}` };
    const body = (await res.json()) as { data?: Array<{ id?: unknown }>; models?: Array<{ name?: unknown; model?: unknown }> };
    const ids = (body.data ?? []).map((m) => m.id).filter((x): x is string => typeof x === "string");
    // Ollama's own /api/tags style, in case the address points at it.
    for (const m of body.models ?? []) {
      const id = typeof m.name === "string" ? m.name : typeof m.model === "string" ? m.model : null;
      if (id) ids.push(id);
    }
    return { ok: true, models: ids, keySent };
  } catch (e) {
    const err = e as Error;
    const timedOut = err.name === "TimeoutError" || err.name === "AbortError";
    return { ok: false, why: timedOut ? `no answer within ${ENDPOINT_TIMEOUT_MS / 1000} s` : err instanceof SyntaxError ? "the answer is not JSON" : `${err.message}${(err.cause as Error | undefined)?.message ? ` (${(err.cause as Error).message})` : ""}` };
  }
}

export async function checkEmbedding(p: Probes, o: Options): Promise<CheckResult> {
  const name = "embedding endpoint";
  const url = o.embedUrl || p.env.DEZEIGNER_EMBED_URL;
  const wanted = o.embedModel || p.env.DEZEIGNER_EMBED_MODEL;
  if (!url)
    return skipped(name, "no embedding endpoint is configured", "Start a local server that offers /v1/embeddings (Ollama or LM Studio), then run `npm run doctor -- --embed-url http://localhost:11434/v1 --embed-model nomic-embed-text` (or set DEZEIGNER_EMBED_URL and DEZEIGNER_EMBED_MODEL). `npm run embed` takes the same address as --base-url.");
  const r = await listModels(p, url, ["EMBEDDINGS_API_KEY", "OPENAI_API_KEY"]);
  if (!r.ok) return fail(name, `${url}: ${r.why}`, "Start the server (for example `ollama serve`), check the address ends in /v1, and try again.");
  if (!r.models.length) return warn(name, `${url} answers but lists no models`, "Pull an embedding model, for example `ollama pull nomic-embed-text`.");
  if (wanted && !r.models.some((m) => m === wanted || m.startsWith(`${wanted}:`)))
    return warn(name, `${url} answers and lists ${r.models.length} models, but not "${wanted}"`, `Pull it (for example \`ollama pull ${wanted}\`) or pass the name the server lists: ${r.models.slice(0, 5).join(", ")}.`);
  return ok(name, `${url} answers within ${ENDPOINT_TIMEOUT_MS / 1000} s; ${r.models.length} models listed${wanted ? `, including ${wanted}` : ""}${r.keySent ? "; an API key variable is set and was sent" : ""}`);
}

export async function checkLocalModel(p: Probes, o: Options): Promise<CheckResult> {
  const name = "local model server";
  const url = o.llmUrl || p.env.DEZEIGNER_LLM_URL;
  if (!url) return skipped(name, "no address given (only needed to run the exam with a local model)", "Pass `--llm-url http://localhost:11434/v1` (or set DEZEIGNER_LLM_URL) if you will use `npm run bench:agent -- --client openai`.");
  const r = await listModels(p, url, ["OPENAI_API_KEY"]);
  if (!r.ok) return fail(name, `${url}: ${r.why}`, "Start the server (Ollama, LM Studio or llama.cpp) and check the address ends in /v1.");
  if (!r.models.length) return warn(name, `${url} answers but lists no models`, "Load or pull a model that supports tool calls.");
  return ok(name, `${url} answers within ${ENDPOINT_TIMEOUT_MS / 1000} s; models: ${r.models.slice(0, 5).join(", ")}${r.models.length > 5 ? `, and ${r.models.length - 5} more` : ""}`);
}

// ---------------------------------------------------------------------------------------------- Claude Code

/** The same test as the exam's preflight uses on `--help`. */
export function helpListsFlag(help: string, flag: string): boolean {
  return new RegExp(`(^|[\\s,|\\[<(])${flag}(?![A-Za-z-])`).test(help);
}

export async function checkClaudeCode(p: Probes, o: Options): Promise<CheckResult> {
  const name = "Claude Code";
  const bin = o.claudeBin || p.env.DEZEIGNER_CLAUDE_BIN || "claude";
  const v = await p.exec(bin, ["--version"], { timeoutMs: 30_000 });
  if (v.error === "ENOENT")
    return warn(name, `"${bin}" was not found; needed only for the exam with the subscription`, "Install Claude Code (see claude.com/claude-code), sign in once with `claude`, or point to it with `--claude-bin` or DEZEIGNER_CLAUDE_BIN.");
  if (v.code !== 0) return fail(name, `"${bin} --version" failed (${v.error ?? `exit ${v.code}`})`, "Run it by hand to see the error; reinstall Claude Code if needed.");
  const version = v.stdout.trim().split("\n")[0] || "unknown version";
  const h = await p.exec(bin, ["--help"], { timeoutMs: 30_000 });
  if (h.code !== 0) return fail(name, `${version}; "${bin} --help" failed (${h.error ?? `exit ${h.code}`})`, "Run it by hand to see the error; reinstall Claude Code if needed.");
  const help = h.stdout + "\n" + h.stderr;
  let flags: string[];
  try {
    flags = await p.requiredFlags();
  } catch (e) {
    return warn(name, `${version}; the exam's list of required flags could not be loaded (${errMsg(e)})`, "Run `npx tsc --noEmit -p .` to see what is broken in benchmark/exam/clients/claude-code.ts or what it imports.");
  }
  const missing = flags.filter((f) => !helpListsFlag(help, f));
  if (missing.length) return fail(name, `${version}; --help does not list: ${missing.join(", ")}`, "Update Claude Code (`claude update`); if the flags were renamed, adjust benchmark/exam/clients/claude-code.ts. The exam refuses to start without them.");
  return ok(name, `${version}; all ${flags.length} flags the exam needs are listed in --help`);
}

export function checkClaudeBilling(p: Probes): CheckResult {
  const name = "Anthropic key";
  const set = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"].filter((v) => !!p.env[v]);
  if (!set.length) return ok(name, "ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN are not set; Claude Code uses the subscription login");
  return warn(name, `${set.join(" and ")} ${set.length > 1 ? "are" : "is"} set (values not shown)`, "The exam removes these for its own child process, but any other Claude Code run in this terminal would bill the API key instead of the subscription. Run `unset ANTHROPIC_API_KEY` in this terminal, or remove it from your shell profile.");
}

// ---------------------------------------------------------------------------------------------- database and bundle

const MAIN_TABLES = ["sources", "documents", "chunks", "rules", "models", "observations", "ingested"];

export function checkDatabase(p: Probes, dir: string, sqlite: typeof import("node:sqlite") | null): CheckResult {
  const name = "database";
  const file = path.join(dir, "dezeigner.sqlite");
  if (!p.fs.exists(file)) return skipped(name, `no database at ${file} yet`, "It is created by `npm run ingest` after a collect. Nothing to do before that.");
  if (!sqlite) return skipped(name, "node:sqlite is not available", "Fix the node check first.");
  try {
    const db = new sqlite.DatabaseSync(file, { readOnly: true });
    try {
      const have = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view')").all() as { name: string }[]).map((r) => r.name));
      const counts: string[] = [];
      for (const t of MAIN_TABLES) {
        if (!have.has(t)) {
          counts.push(`${t} missing`);
          continue;
        }
        counts.push(`${t} ${(db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n}`);
      }
      const uv = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
      let last = "no ingest recorded";
      if (have.has("ingested")) {
        const r = db.prepare("SELECT MAX(ingested_at) AS t FROM ingested").get() as { t: string | null };
        if (r.t) last = `last ingest ${r.t} UTC`;
      }
      const ic = (db.prepare("PRAGMA quick_check").get() as { quick_check: string }).quick_check;
      const problem = ic !== "ok" ? `integrity check says: ${ic}` : counts.some((c) => c.endsWith("missing")) ? "some tables are missing" : "";
      const detail = `opens read-only; schema version ${uv} (no schema version number is recorded by the pipeline, so 0 is normal); ${counts.join(", ")}; ${last}`;
      if (ic !== "ok") return fail(name, `${file}: ${detail}; ${problem}`, "Restore the database from your backup, or rebuild it with `npm run ingest -- --force` from the raw files (the raw files are not touched).");
      if (problem) return warn(name, `${file}: ${detail}`, "Run `npm run ingest` once; it creates the missing tables.");
      return ok(name, `${file}: ${detail}`);
    } finally {
      db.close();
    }
  } catch (e) {
    return fail(name, `${file} does not open: ${errMsg(e)}`, "Close any program that holds the file, or restore it from your backup.");
  }
}

export function checkBundle(p: Probes, dir: string, deep: boolean): CheckResult {
  const name = "bundle";
  const vec = path.join(dir, "dezeigner.vec");
  const db = path.join(dir, "dezeigner.sqlite");
  const size = p.fs.size(vec);
  if (size === null) return skipped(name, `no vector file at ${vec} yet`, "It is written by `npm run bundle` after `npm run embed`.");
  const mb = (size / 1048576).toFixed(1);
  if (!deep) return ok(name, `${vec} exists (${mb} MB); run with --deep to check it against the recorded hash`);
  try {
    const v = p.verifyBundle(db);
    return v.ok ? ok(name, `${vec} (${mb} MB) matches the hash recorded when it was built`) : fail(name, `${vec}: ${v.reason}`, "Run `npm run bundle` again to rebuild the vector file (the vectors in the database are kept).");
  } catch (e) {
    return fail(name, `the bundle could not be opened: ${errMsg(e)}`, "Run `npm run bundle` again.");
  }
}

// ---------------------------------------------------------------------------------------------- machine and optional tools

export function checkResources(p: Probes): CheckResult {
  const name = "memory and processors";
  const gb = p.totalMemBytes / GB;
  const usable = Math.max(0, gb - 6);
  const billions = Math.floor(usable / 0.6);
  const text =
    gb < 8
      ? "enough for the pipeline's own steps, but a local model larger than about 3 billion parameters will not fit"
      : `a local model of up to about ${billions} billion parameters at 4-bit quantisation should fit`;
  const rule = "Rule of thumb only, not measured here: about 0.6 GB per billion parameters at 4-bit, plus about 6 GB for the system and context; the real figure depends on the model, its context length and what else is open.";
  const detail = `${gb.toFixed(1)} GB memory, ${p.cpuCount} processors: ${text}. ${rule}`;
  if (gb < 8) return warn(name, detail, "Use a hosted model for the exam and review, or a very small local model; close other programs during ingest.");
  if (p.cpuCount < 4) return warn(name, detail, "Ingest and model analysis will be slow; give them time.");
  return ok(name, detail);
}

export async function checkPython(p: Probes): Promise<CheckResult> {
  const name = "python3";
  const r = await p.exec("python3", ["--version"], { timeoutMs: 10_000 });
  if (r.code === 0) return ok(name, (r.stdout || r.stderr).trim() || "python3 present");
  return warn(name, "python3 was not found (optional: one reference script uses it)", "On a Mac run `xcode-select --install` or `brew install python`. Nothing else needs it.");
}
