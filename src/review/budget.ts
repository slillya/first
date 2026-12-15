// Time budget for segmentMesh and recognize: checked cooperatively, it only ever aborts. Results never depend on
// the clock: either the whole analysis finishes, or a RecognizeTimeoutError is thrown and nothing is returned.

/** Counts the work units of a run (rays, triangles and vertices visited). Deterministic, unlike the clock. */
export interface WorkCounter {
  ops: number;
}

export interface BudgetOptions {
  /** Stop with RecognizeTimeoutError once this many milliseconds have passed since the call started. */
  budgetMs?: number;
  /** Stop with RecognizeTimeoutError after this absolute time, in Date.now() milliseconds. */
  deadline?: number;
  /** Work units done are added here (for tests that measure growth without a clock). */
  counter?: WorkCounter;
  /**
   * When a larger call (analyzeShape) shares one deadline across several steps: the Date.now() time it
   * started, so a timeout reports the whole call's budget and elapsed time, not just this step's.
   */
  startedAt?: number;
}

/** Thrown when segmentMesh or recognize runs past its budget or deadline. No partial result exists. */
export class RecognizeTimeoutError extends Error {
  readonly code = "RECOGNIZE_TIMEOUT";
  constructor(
    /** The step that was running */
    readonly stage: string,
    /** Milliseconds allowed (from budgetMs, or the deadline less the start time) */
    readonly budgetMs: number,
    readonly elapsedMs: number,
  ) {
    super(`analysis stopped after ${Math.round(elapsedMs)} ms during ${stage}: the time budget is ${Math.round(budgetMs)} ms`);
    this.name = "RecognizeTimeoutError";
  }
}

const CHECK_EVERY = 1 << 14;

export class Budget {
  ops = 0;
  stage = "start";
  private nextCheck = CHECK_EVERY;
  private readonly start: number;
  private readonly end: number;
  private readonly allowed: number;
  private readonly counter?: WorkCounter;

  constructor(opts: BudgetOptions = {}) {
    const now = performance.now();
    const ago = opts.startedAt != null && Number.isFinite(opts.startedAt) ? Math.max(0, Date.now() - opts.startedAt) : 0;
    this.start = now - ago;
    let allowed = Infinity;
    if (opts.budgetMs != null) {
      if (!(opts.budgetMs >= 0)) throw new Error("budgetMs must be a non-negative number");
      allowed = opts.budgetMs;
    }
    if (opts.deadline != null) {
      if (!Number.isFinite(opts.deadline)) throw new Error("deadline must be a finite time in milliseconds");
      allowed = Math.min(allowed, opts.deadline - Date.now() + ago);
    }
    this.allowed = allowed;
    this.end = this.start + allowed;
    this.counter = opts.counter;
    if (!Number.isFinite(allowed)) this.nextCheck = Infinity;
  }

  /** Record n work units; looks at the clock every few thousand. */
  tick(n = 1): void {
    this.ops += n;
    if (this.ops >= this.nextCheck) this.check();
  }

  /** Look at the clock now. */
  check(): void {
    if (!Number.isFinite(this.allowed)) return;
    this.nextCheck = this.ops + CHECK_EVERY;
    const now = performance.now();
    if (now > this.end) throw new RecognizeTimeoutError(this.stage, Math.max(0, this.allowed), now - this.start);
  }

  /** Add the work done to the caller's counter (call once, in a finally). */
  report(): void {
    if (this.counter) this.counter.ops += this.ops;
  }
}
