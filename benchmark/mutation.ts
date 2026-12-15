// Mutation evidence for the grades (master plan section 2): which published-key benchmark problems notice when the numbers a
// function of src/eng returns are changed. A grade of V2 rests on this file only (benchmark/reference/mutation.json).
//
//   npx tsx benchmark/mutation.ts            run the mutants and write benchmark/reference/mutation.json
//   npx tsx benchmark/mutation.ts --check    run the mutants again and require the result to equal the committed file byte for byte
//                                            (a forged or edited file fails; about 5 to 10 s): prints fresh or the reason, exits 0 or 1
//
// Method. A temporary copy of src/ and the benchmark (never benchmark/private, never results) is made under the OS temp directory
// and instrumented: every exported function of the calculation modules of src/eng (all but catalog.ts, catalog/ and index.ts) is
// renamed and wrapped by a function of the same name, so calls from inside the module are changed as well. Worker processes run
// the benchmark and the example of every catalog entry in the copy, with one mutant switched on at a time:
//   whole-function mutant  every number the function returns, deep through lists and plain records, times f
//   field mutant           for a function that returns a record, one top-level field times f
// at f = 1.07 and f = 1/1.07. A problem is killed by a mutant when it passes in the baseline and does not pass under the mutant;
// only problems with a published key that are not suspect count (those of other key origins are stored apart). In the same run
// each catalog result that changed by more than 1e-9 relative is recorded with its ratio, which links a catalog result to the
// function field behind it by measurement. A function or field not killed at 1.07 in both directions is also tried at 1.3 and 2
// (information only: the smallest factor killed in both directions, or "never").
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, "..");
export const EVIDENCE_FILE = join("benchmark", "reference", "mutation.json");
export const FACTOR = 1.07;
export const EXTRA_FACTORS = [1.3, 2];
const REL = 1e-9;

// ---------------------------------------------------------------------------------------------------------------------
// evidence shape

export type Ratio = number | "mixed" | "changed" | "error";
export interface Unit {
  /** Published-key, non-suspect problems that pass in the baseline and fail when the numbers are times 1.07 (up) or 1/1.07 (down). */
  up: string[];
  down: string[];
  /** The same for problems whose key is not published (plan-reference and original keys). */
  refUp: string[];
  refDown: string[];
  /** Published-key problems that fail under the mutant with no numeric miss (the solver threw or returned no number): not kills. */
  noAnswerUp: string[];
  noAnswerDown: string[];
  /** Catalog results that changed ("<entry id>.<result>") with the ratio, up and down. */
  catalog: Record<string, { up: Ratio; down: Ratio }>;
  /** Smallest factor among 1.3 and 2 killed in both directions by a published-key problem; "never"; absent when 1.07 kills both ways or the function is not run by the benchmark. */
  weak?: number | "never";
}
export interface FnEvidence {
  module: string;
  /** Whether the benchmark problems call it, and whether the catalog examples call it. */
  calledInBenchmark: boolean;
  calledInCatalog: boolean;
  /** "number", "record", "other" (list or mixed) or "none" (not called at all). */
  shape: "number" | "record" | "other" | "none";
  /** Present when a result holds numbers the scaling wrapper cannot reach (a class instance, typed array, Map or Set): the mutants did not change them, so "not killed" there means "not mutated". */
  notMutated?: string;
  whole: Unit;
  fields: Record<string, Unit>;
}
export interface Evidence {
  method: Record<string, unknown>;
  inputsHash: string;
  functions: Record<string, FnEvidence>;
}

export const killedBothWays = (u: Unit): boolean => u.up.length > 0 && u.down.length > 0;

// ---------------------------------------------------------------------------------------------------------------------
// inputs hash

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const posix = (p: string) => p.split(sep).join("/");

function walk(dir: string, accept: (p: string) => boolean, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir).sort()) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, accept, out);
    else if (accept(p)) out.push(p);
  }
  return out;
}

/** benchmark/*.ts files that benchmark/run.ts imports, followed through relative imports that stay in benchmark/. */
function benchmarkImports(root: string): string[] {
  const seen = new Set<string>();
  const todo = ["run.ts"];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const text = readFileSync(join(root, "benchmark", f), "utf8");
    for (const m of text.matchAll(/from\s+"\.\/([\w-]+)"/g)) if (existsSync(join(root, "benchmark", `${m[1]}.ts`))) todo.push(`${m[1]}.ts`);
  }
  seen.add("mutation.ts");
  return [...seen].sort().map((f) => `benchmark/${f}`);
}

/** Files outside benchmark/ and src/eng that the solvers run through: the tool boundary (units and argument conversion). A change there changes what a solver computes. */
const BOUNDARY_FILES = ["server/mcp/boundary.ts"];

/** sha256 over the sorted (path, sha256 of bytes) of every file under src/eng (whatever its extension), the benchmark files the run imports, problems, spec.json and mutation.ts. */
export function currentInputsHash(root: string = ROOT): string {
  const files = [
    ...walk(join(root, "src", "eng"), () => true).map((p) => posix(relative(root, p))),
    ...benchmarkImports(root),
    ...walk(join(root, "benchmark", "problems"), () => true).map((p) => posix(relative(root, p))),
    "benchmark/spec.json",
    ...BOUNDARY_FILES,
  ];
  const h = createHash("sha256");
  for (const f of [...new Set(files)].sort()) h.update(`${f}\0${sha(readFileSync(join(root, f)))}\n`);
  return h.digest("hex");
}

// ---------------------------------------------------------------------------------------------------------------------
// stable JSON

const round = (x: number) => Number(x.toPrecision(12));
function sortKeys(v: unknown): unknown {
  if (typeof v === "number") return round(v);
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v as object)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  return v;
}
/** Sorted keys, 12 significant digits, one space of indent, trailing newline: the same evidence gives the same bytes. */
export function serializeEvidence(e: Evidence): string {
  return JSON.stringify(sortKeys(e), null, 1) + "\n";
}

export function readEvidence(root: string = ROOT): Evidence | undefined {
  const f = join(root, EVIDENCE_FILE);
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as Evidence) : undefined;
}

const MISSING = "mutation evidence is missing: run npm run mutation and commit benchmark/reference/mutation.json";
const STALE = "mutation evidence is stale: run npm run mutation and commit benchmark/reference/mutation.json";
const MESSAGE_EDITED = "mutation evidence does not equal a fresh run of the mutants: the file was edited or is not reproducible; run npm run mutation and commit benchmark/reference/mutation.json";
let fresh: Promise<string> | undefined;
/** The evidence text a full run of the mutants gives now (computed once per process). */
export function freshEvidenceText(log: (s: string) => void = () => {}): Promise<string> {
  fresh ??= runMutation({ log }).then(serializeEvidence, (e) => {
    fresh = undefined;
    throw e;
  });
  return fresh;
}

/** Evidence that may be used for a grade above V1 (re-derived in this process and byte-equal to the stored file), or the reason it may not. */
export interface VerifiedEvidence {
  evidence?: Evidence;
  problem?: string;
}
export const VERIFY_LIMIT_MS = 120_000;
/**
 * The one function every grade above V1 comes from. The stored text is used only when a full re-run of the mutants in this process gives the
 * same bytes; otherwise (edited, stale, missing, the re-run fails or takes longer than the limit) there is no evidence and the reason is
 * given in plain words. Nothing is cached on disk.
 */
export async function verifiedEvidenceFrom(stored: string | undefined, opts: { limitMs?: number; log?: (s: string) => void } = {}): Promise<VerifiedEvidence> {
  const limitMs = opts.limitMs ?? VERIFY_LIMIT_MS;
  if (stored === undefined) return { problem: `${MISSING}; no grade above V1 is given` };
  let parsed: Evidence;
  try {
    parsed = JSON.parse(stored) as Evidence;
  } catch {
    return { problem: `${MESSAGE_EDITED}; no grade above V1 is given` };
  }
  if (parsed.inputsHash !== currentInputsHash()) return { problem: `${STALE}; no grade above V1 is given` };
  let timer: NodeJS.Timeout | undefined;
  try {
    const limit = new Promise<"timeout">((res) => (timer = setTimeout(() => res("timeout"), limitMs)));
    const text = await Promise.race([freshEvidenceText(opts.log), limit]);
    if (text === "timeout") return { problem: `the mutation evidence could not be re-derived within ${Math.round(limitMs / 1000)} s; no grade above V1 is given` };
    return text === stored ? { evidence: parsed } : { problem: `${MESSAGE_EDITED}; no grade above V1 is given` };
  } catch (e) {
    return { problem: `the mutation evidence could not be re-derived (${(e as Error).message.split("\n")[0]}); no grade above V1 is given` };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
let verifiedMemo: Promise<VerifiedEvidence> | undefined;
/** Verified evidence from the stored file, computed once per process on the first call that needs it. */
export function verifiedEvidence(root: string = ROOT): Promise<VerifiedEvidence> {
  verifiedMemo ??= (() => {
    const f = join(root, EVIDENCE_FILE);
    return verifiedEvidenceFrom(existsSync(f) ? readFileSync(f, "utf8") : undefined);
  })();
  return verifiedMemo;
}
/** For tests: what verifiedEvidence() answers for this stored text (null: back to the file), without touching the file. */
export function useStoredEvidenceText(stored: string | null): void {
  verifiedMemo = stored === null ? undefined : verifiedEvidenceFrom(stored);
}
/** The problem with a stored evidence text (a string, as committed) against a full re-derivation; undefined when it is byte-equal. */
export async function verifyEvidenceText(stored: string | undefined, log?: (s: string) => void): Promise<string | undefined> {
  if (stored === undefined) return "mutation evidence is missing: run npm run mutation and commit benchmark/reference/mutation.json";
  return stored === (await freshEvidenceText(log)) ? undefined : MESSAGE_EDITED;
}
export async function verifyEvidence(root: string = ROOT, log?: (s: string) => void): Promise<string | undefined> {
  const f = join(root, EVIDENCE_FILE);
  return verifyEvidenceText(existsSync(f) ? readFileSync(f, "utf8") : undefined, log);
}

// ---------------------------------------------------------------------------------------------------------------------
// candidates and instrumentation

/** Exported functions of the calculation modules of src/eng, read from the source text (not from the call map). */
export function candidates(root: string = ROOT): { fn: string; module: string }[] {
  const dir = join(root, "src", "eng");
  const out: { fn: string; module: string }[] = [];
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith(".ts") || f === "catalog.ts" || f === "index.ts") continue;
    const text = readFileSync(join(dir, f), "utf8");
    for (const m of text.matchAll(/^export function (\w+)/gm)) out.push({ fn: m[1], module: f.slice(0, -3) });
  }
  const names = out.map((c) => c.fn);
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new Error(`mutation: the function name ${dup} is exported by two modules`);
  return out;
}

const RUNTIME = `// instrumentation runtime of benchmark/mutation.ts (exists only in the temporary copy)
type Mut = { key?: string; field?: string; f: number; rec?: Map<string, { n: number; shapes: Set<string>; fields: Set<string> }> };
export function __mut(key: string, r: unknown): unknown {
  const s = (globalThis as unknown as { __MUT?: Mut }).__MUT;
  if (!s) return r;
  if (s.rec) {
    let e = s.rec.get(key);
    if (!e) s.rec.set(key, (e = { n: 0, shapes: new Set(), fields: new Set() }));
    e.n++;
    if (typeof r === "number") e.shapes.add("number");
    else if (r !== null && typeof r === "object" && !Array.isArray(r) && Object.getPrototypeOf(r) === Object.prototype) {
      e.shapes.add("record");
      for (const [k, v] of Object.entries(r)) if (hasNumber(v)) e.fields.add(k);
    } else e.shapes.add("other");
    if (unreached(r)) e.shapes.add("unscalable");
  }
  if (s.key !== key) return r;
  if (s.field === undefined) return scale(r, s.f);
  if (r !== null && typeof r === "object" && !Array.isArray(r)) return { ...(r as object), [s.field]: scale((r as Record<string, unknown>)[s.field], s.f) };
  return r;
}
function hasNumber(v: unknown): boolean {
  if (typeof v === "number") return true;
  if (Array.isArray(v)) return v.some(hasNumber);
  if (v !== null && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) return Object.values(v).some(hasNumber);
  return false;
}
/** A number inside a shape scale() cannot reach (class instance, typed array, Map, Set): such a result is "not mutated", not "not killed". */
function unreached(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(unreached);
  if (v === null || typeof v !== "object") return false;
  if (Object.getPrototypeOf(v) === Object.prototype) return Object.values(v).some(unreached);
  if (ArrayBuffer.isView(v)) return true;
  if (v instanceof Map || v instanceof Set) return [...v.values()].length > 0;
  return Object.values(v).some((x) => typeof x === "number" || unreached(x));
}
function scale(v: unknown, f: number): unknown {
  if (typeof v === "number") return v * f;
  if (Array.isArray(v)) return v.map((x) => scale(x, f));
  if (v !== null && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scale(x, f)]));
  return v;
}
`;

function instrument(copy: string, list: { fn: string; module: string }[]): void {
  writeFileSync(join(copy, "src", "eng", "__mut.ts"), RUNTIME);
  const byModule = new Map<string, string[]>();
  for (const c of list) byModule.set(c.module, [...(byModule.get(c.module) ?? []), c.fn]);
  for (const [module, fns] of byModule) {
    const file = join(copy, "src", "eng", `${module}.ts`);
    let text = readFileSync(file, "utf8");
    for (const fn of fns) text = text.replace(new RegExp(`^export function ${fn}\\b`, "m"), `function ${fn}__orig`);
    text = `import { __mut } from "./__mut";\n${text}\n`;
    for (const fn of fns) text += `export function ${fn}(...a: any[]): any { return __mut(${JSON.stringify(`${module}.${fn}`)}, (${fn}__orig as any)(...a)); }\n`;
    writeFileSync(file, text);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// worker: runs inside the copy

interface Snapshot {
  /** Problem id -> status and key origin. */
  problems: Record<string, { status: string; origin: string; miss: boolean }>;
  /** "<entry>.<result>" -> every number of the result, or null when the entry threw. */
  catalog: Record<string, number[] | null>;
}
interface Job {
  key?: string;
  field?: string;
  f: number;
  /** Also record the catalog changes (the 1.07 jobs). */
  withCatalog: boolean;
}
export interface JobResult {
  killed: string[];
  killedRef: string[];
  noAnswer: string[];
  catalog: Record<string, Ratio>;
}

function flatten(v: unknown, out: number[] = []): number[] {
  if (typeof v === "number") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => flatten(x, out));
  else if (v !== null && typeof v === "object") Object.values(v).forEach((x) => flatten(x, out));
  return out;
}

async function worker(): Promise<void> {
  const { buildReport, loadProblems } = await import(pathToFileURL(join(HERE, "runner.ts")).href);
  const { CALCS, runCalc } = await import(pathToFileURL(join(ROOT, "src", "eng", "catalog.ts")).href);
  const loaded = loadProblems([join(HERE, "problems")], ROOT);
  const g = globalThis as unknown as { __MUT?: unknown };
  const bench = (): Snapshot["problems"] => {
    const rep = buildReport(loaded);
    // miss: the solver returned a finite number for an ask and that number misses the key at the ask's tolerance (a numeric miss)
    return Object.fromEntries(
      rep.results.map((r: { id: string; status: string; keyOrigin: string; asks: { actual: number | null; pass: boolean }[] }) => [
        r.id,
        { status: r.status, origin: r.keyOrigin, miss: r.asks.some((a) => typeof a.actual === "number" && Number.isFinite(a.actual) && !a.pass) },
      ]),
    );
  };
  const cat = (): Snapshot["catalog"] => {
    const out: Snapshot["catalog"] = {};
    for (const c of CALCS) {
      try {
        const run = runCalc(c.id, c.example.args);
        for (const [name, r] of Object.entries(run.results as Record<string, { value: unknown }>)) out[`${c.id}.${name}`] = flatten(r.value);
      } catch {
        for (const name of Object.keys(c.results)) out[`${c.id}.${name}`] = null;
      }
    }
    return out;
  };
  // discovery (baseline, with the recorder on): once for the benchmark, once for the catalog
  const recBench = new Map();
  g.__MUT = { f: 1, rec: recBench };
  const baseProblems = bench();
  const recCat = new Map();
  g.__MUT = { f: 1, rec: recCat };
  const baseCatalog = cat();
  g.__MUT = undefined;
  const info = (m: Map<string, { n: number; shapes: Set<string>; fields: Set<string> }>) =>
    Object.fromEntries([...m].map(([k, v]) => [k, { n: v.n, shapes: [...v.shapes].sort(), fields: [...v.fields].sort() }]));
  const send = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");
  send({ ready: true, baseProblems, discovery: { bench: info(recBench), catalog: info(recCat) } });

  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) {
    const { id, job } = JSON.parse(line) as { id: number; job: Job };
    g.__MUT = { key: job.key, field: job.field, f: job.f };
    let problems: Snapshot["problems"] = {};
    let catalog: Snapshot["catalog"] = {};
    try {
      problems = bench();
    } catch {
      problems = Object.fromEntries(Object.keys(baseProblems).map((k) => [k, { status: "error", origin: baseProblems[k].origin, miss: false }]));
    }
    if (job.withCatalog) catalog = cat();
    g.__MUT = undefined;
    const killed: string[] = [];
    const killedRef: string[] = [];
    const noAnswer: string[] = [];
    for (const [pid, b] of Object.entries(baseProblems)) {
      if (b.status !== "pass") continue;
      if ((problems[pid]?.status ?? "missing") === "pass") continue;
      // a kill is a numeric miss: the solver still returned a number and it misses the key
      if (!problems[pid]?.miss) {
        if (b.origin === "published") noAnswer.push(pid);
        continue;
      }
      (b.origin === "published" ? killed : killedRef).push(pid);
    }
    const changed: Record<string, Ratio> = {};
    if (job.withCatalog) {
      for (const [k, base] of Object.entries(baseCatalog)) {
        const now = catalog[k];
        if (base === null && now === null) continue;
        if (base === null || now === null) {
          changed[k] = "error";
          continue;
        }
        if (base.length !== now.length) {
          changed[k] = "changed";
          continue;
        }
        const ratios: number[] = [];
        let unchangedNonzero = false;
        base.forEach((b, i) => {
          const same = Math.abs(now[i] - b) <= REL * Math.max(Math.abs(b), Math.abs(now[i]));
          if (!same) ratios.push(now[i] / b);
          else if (b !== 0) unchangedNonzero = true;
        });
        if (!ratios.length) continue;
        const r0 = ratios[0];
        const uniform = Number.isFinite(r0) && ratios.every((r) => Math.abs(r - r0) <= 1e-9 * Math.abs(r0));
        changed[k] = uniform && !unchangedNonzero ? r0 : "mixed";
      }
    }
    send({ id, killed: killed.sort(), killedRef: killedRef.sort(), noAnswer: noAnswer.sort(), catalog: changed });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// main

interface Worker {
  send(job: Job): Promise<JobResult>;
  close(): void;
  /** Ends the process at once (on every exit path of a run, also after an error). */
  kill(): void;
}
interface Ready {
  baseProblems: Snapshot["problems"];
  discovery: { bench: Record<string, { n: number; shapes: string[]; fields: string[] }>; catalog: Record<string, { n: number; shapes: string[]; fields: string[] }> };
}

/** Every worker process started and not yet ended: all are killed when a run ends, however it ends. */
const LIVE = new Set<{ kill(signal?: NodeJS.Signals): boolean }>();
const killWorkers = () => {
  for (const c of LIVE) c.kill("SIGKILL");
  LIVE.clear();
};

function startWorker(copy: string): Promise<{ w: Worker; ready: Ready }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", join(copy, "benchmark", "mutation.ts"), "--worker"], { cwd: copy, stdio: ["pipe", "pipe", "inherit"] });
    LIVE.add(child);
    child.on("exit", () => LIVE.delete(child));
    const pending = new Map<number, (r: JobResult) => void>();
    let next = 1;
    let readyDone = false;
    const rl = createInterface({ input: child.stdout! });
    rl.on("line", (line) => {
      const o = JSON.parse(line);
      if (o.ready) {
        readyDone = true;
        resolve({
          w: {
            send: (job) => new Promise((res) => {
              const id = next++;
              pending.set(id, res);
              child.stdin!.write(JSON.stringify({ id, job }) + "\n");
            }),
            close: () => child.stdin!.end(),
            kill: () => void child.kill("SIGKILL"),
          },
          ready: o,
        });
      } else pending.get(o.id)?.(o), pending.delete(o.id);
    });
    child.on("exit", (code) => {
      if (!readyDone) reject(new Error(`mutation worker exited with code ${code} before it was ready`));
    });
  });
}

const emptyUnit = (): Unit => ({ up: [], down: [], refUp: [], refDown: [], noAnswerUp: [], noAnswerDown: [], catalog: {} });

export async function runMutation(opts: { log?: (s: string) => void } = {}): Promise<Evidence> {
  const log = opts.log ?? (() => undefined);
  const t0 = Date.now();
  const hashBefore = currentInputsHash();
  const list = candidates();
  const copy = mkdtempSync(join(tmpdir(), "mutation-"));
  try {
    mkdirCopy(copy);
    instrument(copy, list);
    const workers = Math.max(1, availableParallelism() - 1);
    log(`copy ready, starting ${workers} worker(s) for ${list.length} functions`);
    const started = await Promise.all(Array.from({ length: workers }, () => startWorker(copy)));
    const ready = started[0].ready;
    const ws = started.map((s) => s.w);

    // the instrumented copy must give the statuses of the real tree
    let realText: string;
    try {
      realText = execFileSync(process.execPath, ["--import", "tsx", join("benchmark", "run.ts"), "--json"], { cwd: ROOT, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"], timeout: 120_000 }).toString();
    } catch (e) {
      // run.ts exits non-zero when a problem fails: say which, instead of leaving workers running
      realText = String((e as { stdout?: Buffer }).stdout ?? "");
      let failing: string[] = [];
      try {
        failing = (JSON.parse(realText.replace(/^[^{]*/, "")) as { results: { id: string; status: string }[] }).results.filter((r) => r.status === "fail").map((r) => r.id);
      } catch {
        // no usable output
      }
      throw new Error(failing.length ? `mutation: the benchmark has failing problems (${failing.join(", ")}); the evidence is made only from a passing benchmark. Fix or mark them first.` : `mutation: the benchmark run failed: ${(e as Error).message.split("\n")[0]}`);
    }
    const real = JSON.parse(realText.replace(/^[^{]*/, "")) as {
      results: { id: string; status: string }[];
    };
    for (const r of real.results) {
      const b = ready.baseProblems[r.id];
      if (!b) throw new Error(`mutation: problem ${r.id} of the real tree is not in the copy (a private problem?)`);
      if (b.status !== r.status) throw new Error(`mutation: baseline status of ${r.id} is ${b.status} in the copy but ${r.status} in the real tree`);
    }
    if (Object.keys(ready.baseProblems).length !== real.results.length) throw new Error("mutation: the copy and the real tree run different problems");

    // jobs
    interface Task {
      fn: string;
      field?: string;
      f: number;
      dir: "up" | "down";
      withCatalog: boolean;
    }
    const evidence: Record<string, FnEvidence> = {};
    const tasks: Task[] = [];
    for (const c of list) {
      const key = `${c.module}.${c.fn}`;
      const b = ready.discovery.bench[key];
      const k = ready.discovery.catalog[key];
      const seen = [b, k].filter(Boolean) as { shapes: string[]; fields: string[] }[];
      const shapes = new Set(seen.flatMap((s) => s.shapes));
      const fields = [...new Set(seen.flatMap((s) => s.fields))].sort();
      const unscalable = shapes.delete("unscalable");
      const shape: FnEvidence["shape"] = !seen.length ? "none" : shapes.size === 1 && shapes.has("number") ? "number" : shapes.size === 1 && shapes.has("record") ? "record" : "other";
      evidence[c.fn] = { module: c.module, calledInBenchmark: !!b, calledInCatalog: !!k, shape, ...(unscalable ? { notMutated: "a result holds numbers inside a class instance, typed array, Map or Set, which the scaling wrapper does not reach" } : {}), whole: emptyUnit(), fields: Object.fromEntries(fields.map((f) => [f, emptyUnit()])) };
      if (shape === "none") continue;
      for (const dir of ["up", "down"] as const) {
        tasks.push({ fn: c.fn, f: dir === "up" ? FACTOR : 1 / FACTOR, dir, withCatalog: true });
        if (shape === "record") for (const f of fields) tasks.push({ fn: c.fn, field: f, f: dir === "up" ? FACTOR : 1 / FACTOR, dir, withCatalog: true });
      }
    }
    const unitOf = (t: Task): Unit => (t.field === undefined ? evidence[t.fn].whole : evidence[t.fn].fields[t.field]);
    const keyOf = (t: Task) => `${evidence[t.fn].module}.${t.fn}`;

    const runAll = async (ts: Task[], label: string, apply: (t: Task, r: JobResult) => void) => {
      let i = 0;
      let done = 0;
      await Promise.all(
        ws.map(async (w) => {
          for (;;) {
            const t = ts[i++];
            if (!t) return;
            const r = await w.send({ key: keyOf(t), field: t.field, f: t.f, withCatalog: t.withCatalog });
            apply(t, r);
            if (++done % 100 === 0 || done === ts.length) log(`${label}: ${done}/${ts.length}  (${Math.round((Date.now() - t0) / 1000)} s)`);
          }
        }),
      );
    };
    await runAll(tasks, "mutants at 1.07", (t, r) => {
      const u = unitOf(t);
      if (t.dir === "up") {
        u.up = r.killed;
        u.refUp = r.killedRef;
        u.noAnswerUp = r.noAnswer;
      } else {
        u.down = r.killed;
        u.refDown = r.killedRef;
        u.noAnswerDown = r.noAnswer;
      }
      for (const [k, ratio] of Object.entries(r.catalog)) (u.catalog[k] ??= { up: "changed", down: "changed" })[t.dir] = ratio;
    });
    // catalog entries seen in only one direction (cannot happen for a deterministic function) keep "changed"; the rest as measured

    // weak constraints: a unit the benchmark runs but 1.07 does not kill both ways
    const weakTasks: Task[] = [];
    const weakUnits: { fn: string; field?: string }[] = [];
    for (const [fn, e] of Object.entries(evidence)) {
      if (!e.calledInBenchmark) continue;
      const units: [string | undefined, Unit][] = [[undefined, e.whole], ...Object.entries(e.fields).map(([k, u]) => [k, u] as [string, Unit])];
      for (const [field, u] of units) {
        if (killedBothWays(u)) continue;
        weakUnits.push({ fn, field });
        for (const f of EXTRA_FACTORS) for (const dir of ["up", "down"] as const) weakTasks.push({ fn, field, f: dir === "up" ? f : 1 / f, dir, withCatalog: false });
      }
    }
    const weakKilled = new Map<string, { up: Set<number>; down: Set<number> }>();
    await runAll(weakTasks, "mutants at 1.3 and 2", (t, r) => {
      const id = `${t.fn}/${t.field ?? ""}`;
      const e = weakKilled.get(id) ?? { up: new Set(), down: new Set() };
      if (r.killed.length) e[t.dir].add(t.dir === "up" ? t.f : 1 / t.f);
      weakKilled.set(id, e);
    });
    for (const { fn, field } of weakUnits) {
      const e = weakKilled.get(`${fn}/${field ?? ""}`);
      const u = field === undefined ? evidence[fn].whole : evidence[fn].fields[field];
      u.weak = EXTRA_FACTORS.find((f) => e?.up.has(f) && e?.down.has(1 / f)) ?? "never";
    }
    ws.forEach((w) => w.close());

    if (currentInputsHash() !== hashBefore) throw new Error("mutation: the inputs changed while the mutants were running; run again");
    const result: Evidence = {
      method: {
        factor: FACTOR,
        directions: "every number a function returns (whole function) or the numbers under one top-level field (field mutant), times 1.07 (up) and 1/1.07 (down)",
        extraFactors: EXTRA_FACTORS,
        kill: "a problem with a published key that is not suspect passes in the baseline and, under the mutant, the solver still returns a finite number for an ask and that number misses the key at the ask tolerance (a solver that throws or returns no number is listed under noAnswerUp/noAnswerDown and does not count); problems of other key origins are listed apart (refUp, refDown)",
        catalog: "ratio by which a catalog result of the entry's example changes under the mutant, when it changes by more than 1e-9 relative; mixed when its numbers do not all change by one ratio",
        candidates: "every exported function of the modules of src/eng except catalog.ts, catalog/ and index.ts",
        weak: "smallest of 1.3 and 2 killed in both directions, for a unit the benchmark runs that 1.07 does not kill both ways",
      },
      inputsHash: hashBefore,
      functions: evidence,
    };
    log(`done in ${Math.round((Date.now() - t0) / 1000)} s`);
    return result;
  } finally {
    killWorkers();
    rmSync(copy, { recursive: true, force: true });
  }
}

function mkdirCopy(copy: string): void {
  const skip = (p: string) => {
    const rel = posix(relative(ROOT, p));
    return !(rel.startsWith("benchmark/private") || rel.startsWith("benchmark/results") || rel.startsWith("benchmark/reference") || rel.startsWith("benchmark/exam"));
  };
  cpSync(join(ROOT, "src"), join(copy, "src"), { recursive: true, filter: skip });
  cpSync(join(ROOT, "benchmark"), join(copy, "benchmark"), { recursive: true, filter: (p) => skip(p) && !p.endsWith("agent.ts") });
  for (const f of ["package.json", "tsconfig.json"]) cpSync(join(ROOT, f), join(copy, f));
  for (const f of BOUNDARY_FILES) {
    mkdirSync(join(copy, dirname(f)), { recursive: true });
    cpSync(join(ROOT, f), join(copy, f));
  }
  symlinkSync(join(ROOT, "node_modules"), join(copy, "node_modules"), "dir");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--worker")) return worker();
  if (args.includes("--check")) {
    const t0 = Date.now();
    const problem = await verifyEvidence(ROOT);
    console.log(problem ?? `mutation evidence is fresh (byte-equal to a full re-run, ${Math.round((Date.now() - t0) / 1000)} s)`);
    process.exitCode = problem ? 1 : 0;
    return;
  }
  const t = Date.now();
  const ev = await runMutation({ log: (s) => console.error(s) });
  writeFileSync(join(ROOT, EVIDENCE_FILE), serializeEvidence(ev));
  console.log(`wrote ${EVIDENCE_FILE} in ${Math.round((Date.now() - t) / 1000)} s`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    killWorkers();
    console.error(e instanceof Error && e.message.startsWith("mutation:") ? e.message : e);
    process.exitCode = 2;
    process.exit(2);
  });
}
