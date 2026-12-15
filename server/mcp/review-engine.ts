// Runs part reviews in a child process (review-worker.ts) with a time limit. The child is killed when a review
// runs over, and started again when the next one arrives. While a review is pending the child and its channel
// keep the server's event loop alive; when idle they do not, so the server can exit when its input closes.
import { type ChildProcess, fork } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ReviewReply, ReviewRequest } from "./review-worker";

export type ReviewOutcome = ReviewReply | { id: number; ok: false; message: string; timeout: true };
export type { ReviewReply };

const engines = new Set<ReviewEngine>();

type Chan = { ref(): void; unref(): void };
const channelOf = (c: ChildProcess) => (c as unknown as { channel?: Chan }).channel;

export class ReviewEngine {
  private child: ChildProcess | null = null;
  private ready: Promise<boolean> | null = null;
  private pending: { id: number; resolve: (r: ReviewOutcome) => void } | null = null;
  private seq = 0;
  /** How many times the child was started. */
  starts = 0;

  constructor() {
    engines.add(this);
  }

  private start(): Promise<boolean> {
    const require = createRequire(import.meta.url);
    const tsx = pathToFileURL(require.resolve("tsx/esm")).href;
    const child = fork(fileURLToPath(new URL("./review-worker.ts", import.meta.url)), [], {
      execArgv: ["--import", tsx],
      serialization: "advanced",
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    this.child = child;
    this.starts++;
    return new Promise<boolean>((resolve) => {
      child.on("message", (m: { ready?: boolean } & Partial<ReviewReply>) => {
        if (m.ready) resolve(true);
        else if (this.pending && m.id === this.pending.id) {
          const p = this.pending;
          this.pending = null;
          p.resolve(m as ReviewReply);
        }
      });
      const gone = (why: string) => {
        if (this.child === child) this.child = this.ready = null;
        resolve(false);
        if (this.pending) {
          const p = this.pending;
          this.pending = null;
          p.resolve({ id: p.id, ok: false, message: why });
        }
      };
      child.on("exit", (code, signal) => gone(`the review process ended (${signal ?? `exit code ${code}`})`));
      child.on("error", (e) => gone(`the review process failed: ${e.message}`));
      // Idle until a request is pending.
      child.unref();
      channelOf(child)?.unref();
    });
  }

  private setRef(on: boolean): void {
    const c = this.child;
    if (!c) return;
    if (on) {
      c.ref();
      channelOf(c)?.ref();
    } else {
      c.unref();
      channelOf(c)?.unref();
    }
  }

  kill(): void {
    const c = this.child;
    this.child = this.ready = null;
    c?.kill("SIGKILL");
  }

  async run(req: Omit<ReviewRequest, "id">, timeoutMs: number): Promise<ReviewOutcome> {
    const id = ++this.seq;
    this.ready ??= this.start();
    const ready = this.ready;
    const child = this.child;
    if (child) this.setRef(true); // keep the process alive while the child starts and works
    const started = new Promise<boolean>((r) => void ready.then(r));
    return new Promise<ReviewOutcome>((resolve) => {
      let done = false;
      const finish = (r: ReviewOutcome) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.setRef(false);
        resolve(r);
      };
      const timer = setTimeout(() => {
        if (this.pending?.id === id) this.pending = null;
        this.setRef(false);
        this.kill();
        finish({ id, ok: false, timeout: true, message: `the review ran over its time limit of ${Math.round(timeoutMs / 100) / 10} s and was stopped; the model is too complex, or the limit is too short` });
      }, timeoutMs);
      void started.then((up) => {
        if (done) return;
        if (!up || !this.child) return finish({ id, ok: false, message: "the review process did not start" });
        this.pending = { id, resolve: finish };
        this.setRef(true);
        this.child.send({ id, ...req }, (err) => {
          if (err && this.pending?.id === id) {
            this.pending = null;
            finish({ id, ok: false, message: `could not send the part to the review process: ${err.message}` });
          }
        });
      });
    });
  }

  close(): void {
    this.kill();
    engines.delete(this);
  }
}

/** Stop every review process this process started. */
export function closeReviewEngines(): void {
  for (const e of [...engines]) e.close();
}
process.on("exit", closeReviewEngines);
