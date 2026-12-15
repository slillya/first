// Shared types for `npm run doctor`. Every check takes a Probes object, so tests can fake the machine.
export type Status = "ok" | "warn" | "fail" | "skipped";

export interface CheckResult {
  name: string;
  status: Status;
  detail: string;
  /** What to do about it. Empty for ok. */
  remedy: string;
}

export interface ExecResult {
  /** Exit code, or null when the program could not be started or timed out. */
  code: number | null;
  stdout: string;
  stderr: string;
  /** Set when the program could not be started (for example ENOENT) or timed out. */
  error?: string;
}

export interface StatfsResult {
  bavail: number;
  bsize: number;
}

export interface Probes {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  homedir: string;
  cwd: string;
  /** The repository root (where package.json lives). */
  repoRoot: string;
  nodeVersion: string;
  totalMemBytes: number;
  cpuCount: number;
  now: () => number;
  fetch: typeof fetch;
  exec: (cmd: string, args: string[], opts?: { timeoutMs?: number; cwd?: string }) => Promise<ExecResult>;
  fs: {
    exists: (p: string) => boolean;
    /** True when the path can be written by this user. */
    writable: (p: string) => boolean;
    realpath: (p: string) => string;
    statfs: (p: string) => Promise<StatfsResult>;
    readFile: (p: string) => string;
    size: (p: string) => number | null;
    mkdirp: (p: string) => void;
  };
  /** Loads node:sqlite; throws when it is not there. */
  loadSqlite: () => Promise<typeof import("node:sqlite")>;
  /** Resolves a package's package.json from the repository; throws when it is not installed. */
  resolvePackage: (name: string) => string;
  /** Starts the CAD kernel in a child process, within the limit. */
  startKernel: (timeoutMs: number) => Promise<{ ok: boolean; detail: string; ms: number }>;
  /** The collector's own checks (pipeline/collect/doctor.ts). */
  collectorChecks: (root: string, online: boolean) => Promise<Array<{ level: "ok" | "warn" | "fail"; name: string; detail: string }>>;
  /** The flags the exam needs from Claude Code, with tools and a model (requiredFlags in benchmark/exam/clients/claude-code.ts). */
  requiredFlags: () => Promise<string[]>;
  /** Hash check of the bundle's vector file. */
  verifyBundle: (dbPath: string) => { ok: boolean; reason: string | null };
}

export interface Options {
  data?: string;
  deep: boolean;
  online: boolean;
  embedUrl?: string;
  embedModel?: string;
  llmUrl?: string;
  claudeBin?: string;
}

export const ok = (name: string, detail: string): CheckResult => ({ name, status: "ok", detail, remedy: "" });
export const warn = (name: string, detail: string, remedy: string): CheckResult => ({ name, status: "warn", detail, remedy });
export const fail = (name: string, detail: string, remedy: string): CheckResult => ({ name, status: "fail", detail, remedy });
export const skipped = (name: string, detail: string, remedy = ""): CheckResult => ({ name, status: "skipped", detail, remedy });
