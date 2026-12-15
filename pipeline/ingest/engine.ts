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
  resolve: (r: EngineResult) => void;
}

/**
 * One long-lived child process. It is killed when a model goes over the time budget, and started again
 * (kernel and all) only when the next model arrives.
 */
export class WorkerEngine implements AnalysisEngine {
  private child: ChildProcess | null = null;
  private ready: Promise<boolean> | null = null;
  private pending: Pending | null = null;
  private seq = 0;
  /** How many times the child was started (for tests and the run summary). */
  starts = 0;

  private start(): Promise<boolean> {
    const require = createRequire(import.meta.url);
    // The worker is TypeScript: load it through tsx, the same loader the npm scripts use.
    const tsx = pathToFileURL(require.resolve("tsx/esm")).href;
    const child = fork(fileURLToPath(new URL("./model-worker.ts", import.meta.url)), [], { execArgv: ["--import", tsx], serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"] });
    this.child = child;
    this.starts++;
    const ready = new Promise<boolean>((resolve) => {
      child.on("message", (m: { ready?: boolean; id?: number; result?: EngineResult }) => {
        if (m.ready) resolve(true);
        else if (this.pending && m.id === this.pending.id && m.result) {
          const p = this.pending;
          this.pending = null;
          p.resolve(m.result);
        }
      });
      const gone = (why: string) => {
        if (this.child === child) this.child = this.ready = null;
        resolve(false);
        if (this.pending) {
          const p = this.pending;
          this.pending = null;
          p.resolve({ ok: false, kind: "error", message: why });
        }
      };
      child.on("exit", (code, signal) => gone(`the analysis process ended (${signal ?? `exit code ${code}`})`));
      child.on("error", (e) => gone(`the analysis process failed: ${e.message}`));
    });
    child.unref();
    (child as unknown as { channel?: { unref(): void } }).channel?.unref();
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
    return new Promise<EngineResult>((resolve) => {
      const timer = setTimeout(() => {
        if (this.pending?.id === id) this.pending = null;
        this.kill();
        resolve({ ok: false, kind: "timeout", message: `time limit of ${Math.round(timeoutMs / 100) / 10} s exceeded` });
      }, timeoutMs);
      this.pending = {
        id,
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
      };
      child.send({ id, ...req }, (err) => {
        if (err && this.pending?.id === id) {
          this.pending.resolve({ ok: false, kind: "error", message: `could not send the model to the analysis process: ${err.message}` });
          this.pending = null;
        }
      });
    });
  }

  async close(): Promise<void> {
    this.kill();
  }
}
