// The real probes: the machine this process runs on.
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, promises as fsp, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runDoctor as collectorDoctor } from "../collect/doctor";
import { openBundle } from "../../knowledge/bundle/reader";
import type { ExecResult, Probes } from "./types";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function realExec(cmd: string, args: string[], opts: { timeoutMs?: number; cwd?: string } = {}): Promise<ExecResult> {
  return new Promise((done) => {
    let stdout = "", stderr = "", finished = false, timedOut = false;
    const end = (r: ExecResult) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done(r);
    };
    let child;
    try {
      // No shell: the arguments reach the program as they are.
      child = spawn(cmd, args, { cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"], shell: false });
    } catch (e) {
      return end({ code: null, stdout, stderr, error: (e as Error).message });
    }
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, opts.timeoutMs ?? 30_000);
    child.stdout.on("data", (d: Buffer) => {
      if (stdout.length < 1_000_000) stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      if (stderr.length < 100_000) stderr += d.toString("utf8");
    });
    child.on("error", (e) => end({ code: null, stdout, stderr, error: (e as NodeJS.ErrnoException).code ?? e.message }));
    child.on("close", (code) => end({ code: timedOut ? null : code, stdout, stderr, ...(timedOut ? { error: "timed out" } : {}) }));
  });
}

const KERNEL_SCRIPT = `
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/package.json");
const { default: opencascade } = await import("replicad-opencascadejs");
const { setOC, makeBaseBox } = await import("replicad");
const oc = await opencascade({ locateFile: () => require.resolve("replicad-opencascadejs/wasm"), print() {}, printErr() {} });
setOC(oc);
const box = makeBaseBox(10, 10, 10);
console.log(box.mesh().vertices.length > 0 ? "kernel ok" : "kernel returned an empty mesh");
`;

export function realProbes(repoRoot: string = REPO_ROOT, env: Record<string, string | undefined> = process.env): Probes {
  const req = createRequire(path.join(repoRoot, "package.json"));
  return {
    platform: process.platform,
    env,
    homedir: os.homedir(),
    cwd: process.cwd(),
    repoRoot,
    nodeVersion: process.versions.node,
    totalMemBytes: os.totalmem(),
    cpuCount: os.cpus().length,
    now: () => Date.now(),
    fetch: (...a) => fetch(...a),
    exec: realExec,
    fs: {
      exists: (p) => existsSync(p),
      writable: (p) => {
        try {
          accessSync(p, constants.W_OK);
          return true;
        } catch {
          return false;
        }
      },
      realpath: (p) => realpathSync(p),
      statfs: (p) => fsp.statfs(p).then((s) => ({ bavail: Number(s.bavail), bsize: Number(s.bsize) })),
      readFile: (p) => readFileSync(p, "utf8"),
      size: (p) => {
        try {
          return statSync(p).size;
        } catch {
          return null;
        }
      },
      mkdirp: (p) => void mkdirSync(p, { recursive: true }),
    },
    loadSqlite: () => import("node:sqlite"),
    resolvePackage: (name) => {
      // By location, because some packages do not export their package.json.
      for (const dir of req.resolve.paths(name) ?? []) {
        const f = path.join(dir, name, "package.json");
        if (existsSync(f)) return f;
      }
      throw new Error(`cannot find ${name}`);
    },
    startKernel: async (timeoutMs) => {
      const t0 = Date.now();
      const r = await realExec(process.execPath, ["--input-type=module", "-e", KERNEL_SCRIPT], { cwd: repoRoot, timeoutMs });
      const ms = Date.now() - t0;
      if (r.error === "timed out") return { ok: false, detail: `did not start within ${Math.round(timeoutMs / 1000)} s`, ms };
      if (r.code === 0 && r.stdout.includes("kernel ok")) return { ok: true, detail: `started and built a box in ${(ms / 1000).toFixed(1)} s`, ms };
      return { ok: false, detail: (r.stderr.trim().split("\n").slice(-2).join(" ") || r.stdout.trim() || `exit ${r.code}`).slice(0, 300), ms };
    },
    collectorChecks: (root, online) => collectorDoctor({ root, online, env }),
    requiredFlags: async () => (await import("../../benchmark/exam/clients/claude-code")).requiredFlags(true, true),
    verifyBundle: (dbPath) => {
      const b = openBundle(dbPath);
      try {
        return b.verify();
      } finally {
        b.close();
      }
    },
  };
}

