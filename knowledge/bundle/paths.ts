// Data folder layout and a tiny flag parser shared by the bundle and embed commands. Node only.
import { join, resolve } from "node:path";

export interface DataPaths {
  dir: string;
  db: string;
  vec: string;
  report: string;
}

/** `<data>/dezeigner.sqlite`, with the vector file and report beside it. The folder is --data, else DEZEIGNER_DATA, else ./data. */
export function dataPaths(arg?: string | null, env: Record<string, string | undefined> = process.env): DataPaths {
  const dir = resolve(arg || env.DEZEIGNER_DATA || "./data");
  return { dir, db: join(dir, "dezeigner.sqlite"), vec: join(dir, "dezeigner.vec"), report: join(dir, "bundle-report.json") };
}

export type Flags = Record<string, string | true>;

/** `--name value` and `--flag` pairs. Positional arguments are not used by these commands. */
export function parseFlags(argv: string[], booleans: string[] = []): Flags {
  const out: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`unexpected argument "${a}"`);
    const key = a.slice(2);
    const next = argv[i + 1];
    if (!booleans.includes(key) && next != null && !next.startsWith("--")) {
      out[key] = next;
      i++;
    } else out[key] = true;
  }
  return out;
}

export function intFlag(f: Flags, name: string, fallback?: number): number | undefined {
  const v = f[name];
  if (v === undefined) return fallback;
  const n = typeof v === "string" ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} needs a non-negative integer`);
  return n;
}

export function strFlag(f: Flags, name: string): string | undefined {
  const v = f[name];
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new Error(`--${name} needs a value`);
  return v;
}
