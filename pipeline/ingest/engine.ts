// Where a model is analysed: in this process (no time limit, used in tests) or in a child process
// that is killed when a model runs over its time budget (the default for the command line).
import { type ChildProcess, fork } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { analyzeBytes, type EngineRequest, type EngineResult, openCascadeStepLoader, type StepLoader } from "./analysis";

export interface AnalysisEngine {
  /** `timeoutMs` is honoured only by engines that can stop the analysis. */
  analyze(req: EngineRequest, timeoutMs: number): Promise<EngineResult>;
  close(): Promise<void>;
}

/** Runs the analysis in this process. It cannot be stopped, so a time budget is not enforced. */
export class InProcessEngine implements AnalysisEngine {
  private kernel: Promise<StepLoader> | null = null;
  constructor(private loadKernel: () => Promise<StepLoader> = openCascadeStepLoader) {}
  analyze(req: EngineRequest): Promise<EngineResult> {
    // The kernel's promise is kept, failed or not, so it is started at most once.
    return analyzeBytes(req, () => (this.kernel ??= this.loadKernel()));
  }
  async close(): Promise<void> {}
}

interface Pending {
  id: number;
  /** The child this request was sent to. A late event of an older (killed) child must not touch it. */
  child: ChildProcess;
  resolve: (r: EngineResult) => void;
}

/** Memory cap of the child, in MB. A model that needs more is reported as out of memory, not left to swap the machine. */
export const WORKER_MEMORY_MB = 2048;

type Channel = { ref(): void; unref(): void };
const channelOf = (c: ChildProcess): Channel | undefined => (c as unknown as { channel?: Channel }).channel;

/**
 * One long-lived child process. It is killed when a model goes over the time budget, and started again
 * (kernel and all) only when the next model arrives. The child and its channel keep this process alive
 * while the child starts and while a request is out, and only an idle child is left unreferenced.
 */
export class WorkerEngine implements AnalysisEngine {
  private child: ChildProcess | null = null;
  private ready: Promise<boolean> | null = null;
  private pending: Pending | null = null;
  private seq = 0;
  /** How many times the child was started (for tests and the run summary). */
  starts = 0;

  /** `workerPath`: the child's module, default ./model-worker.ts (tests pass a stub that hangs on request). */
  constructor(private readonly workerPath: string = fileURLToPath(new URL("./model-worker.ts", import.meta.url))) {}

  /** Process id of the running child, if any. */
  get pid(): number | undefined {
    return this.child?.pid;
  }

  private hold(c: ChildProcess, on: boolean): void {
    if (on) {
      c.ref();
      channelOf(c)?.ref();
    } else {
      c.unref();
      channelOf(c)?.unref();
    }
  }

  private start(): Promise<boolean> {
    const require = createRequire(import.meta.url);
    // The worker is TypeScript: load it through tsx, the same loader the npm scripts use.
    const tsx = pathToFileURL(require.resolve("tsx/esm")).href;
    const child = fork(this.workerPath, [], {
      execArgv: [`--max-old-space-size=${WORKER_MEMORY_MB}`, "--import", tsx],
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    this.child = child;
    this.starts++;
    const ready = new Promise<boolean>((resolve) => {
      child.on("message", (m: { ready?: boolean; id?: number; result?: EngineResult }) => {
        if (m.ready) {
          this.hold(child, false); // idle until a request comes
          resolve(true);
        } else if (this.pending && this.pending.child === child && m.id === this.pending.id && m.result) {
          const p = this.pending;
          this.pending = null;
          p.resolve(m.result);
        }
      });
      const gone = (why: string, kind: "error" | "memory") => {
        if (this.child === child) this.child = this.ready = null;
        resolve(false);
        if (this.pending && this.pending.child === child) {
          const p = this.pending;
          this.pending = null;
          p.resolve({ ok: false, kind, message: why });
        }
      };
      child.on("exit", (code, signal) => {
        // V8 aborts when the heap limit is hit: SIGABRT, or exit code 134 where the shell reports it.
        if (signal === "SIGABRT" || code === 134) gone(`the analysis process ran out of memory (limit ${WORKER_MEMORY_MB} MB)`, "memory");
        else gone(`the analysis process ended (${signal ?? `exit code ${code}`})`, "error");
      });
      child.on("error", (e) => gone(`the analysis process failed: ${e.message}`, "error"));
    });
    return ready;
  }

  private kill(): void {
    const c = this.child;
    this.child = this.ready = null;
    c?.kill("SIGKILL");
  }

  async analyze(req: EngineRequest, timeoutMs: number): Promise<EngineResult> {
    this.ready ??= this.start();
    if (!(await this.ready) || !this.child) return { ok: false, kind: "error", message: "the analysis process did not start" };
    const child = this.child;
    const id = ++this.seq;
    this.hold(child, true);
    return new Promise<EngineResult>((resolve) => {
      const done = (r: EngineResult) => {
        clearTimeout(timer);
        if (this.child === child) this.hold(child, false);
        resolve(r);
      };
      const timer = setTimeout(() => {
        if (this.pending?.id === id) this.pending = null;
        this.kill();
        resolve({ ok: false, kind: "timeout", message: `time limit of ${Math.round(timeoutMs / 100) / 10} s exceeded` });
      }, timeoutMs);
      this.pending = { id, child, resolve: done };
      child.send({ id, ...req }, (err) => {
        if (err && this.pending?.id === id) {
          const p = this.pending;
          this.pending = null;
          p.resolve({ ok: false, kind: "error", message: `could not send the model to the analysis process: ${err.message}` });
        }
      });
    });
  }

  async close(): Promise<void> {
    this.kill();
  }
}
