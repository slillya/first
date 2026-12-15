// How the recognizer scales, and its time budget. The default run is quick and does not trust the clock much:
// one generous wall-clock bound, and growth measured with the work counter. RECOGNIZE_SCALE=1 runs the full timing
// study (three families, 10,000 to 200,000 triangles, minimum of three runs) and prints its table.
import { beforeAll, describe, expect, it } from "vitest";
import { RecognizeTimeoutError, recognize, type RecognizeOptions, type WorkCounter } from "../src/review/recognize";
import { segmentMesh } from "../src/review/mesh/segment";
import { analyzeShape } from "../src/review/analyze";
import type { Shape3D } from "replicad";
import type { PartFeatures, ReviewMesh } from "../src/review/types";
import * as F from "./fixtures/parts";
import { disjointOfSize, mechanicalSoup, type ModelInput, torusOfSize, triangleCount } from "./fixtures/recognize-golden/models";

beforeAll(() => F.initKernel(), 60_000);

const ingest: RecognizeOptions = { pullDirection: null, buildDirection: null };

function run(input: ModelInput, extra: RecognizeOptions = {}): { part: PartFeatures; ms: number; ops: number } {
  if (input.kind !== "soup") throw new Error("soup expected");
  const counter: WorkCounter = { ops: 0 };
  const t0 = performance.now();
  const mesh = segmentMesh(input.positions, input.indices, { counter, ...extra });
  const part = recognize(mesh, { ...ingest, counter, ...extra });
  return { part, ms: performance.now() - t0, ops: counter.ops };
}

/** Least-squares slope of log y against log x. */
function exponent(rows: { n: number; y: number }[]): number {
  const xs = rows.map((r) => Math.log(r.n)), ys = rows.map((r) => Math.log(r.y));
  const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
  return xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
}

describe("recognizer scale (quick)", () => {
  it("a 40,000-triangle mechanical part (STL path) in well under 15 s", async () => {
    const input = await mechanicalSoup(0.001);
    expect(triangleCount(input)).toBeGreaterThan(35_000);
    const { part, ms } = run(input);
    console.info(`mechanical part, ${triangleCount(input)} triangles: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(15_000);
    expect(part.features.filter((f) => f.type === "hole").length).toBeGreaterThanOrEqual(64);
    expect(part.features.filter((f) => f.type === "boss")).toHaveLength(2);
    // Two ribs, and the snap arm on the 3 mm plate as a cantilever (not a third rib).
    expect(part.features.filter((f) => f.type === "rib")).toHaveLength(2);
    expect(part.features.filter((f) => f.type === "cantilever")).toHaveLength(1);
  }, 300_000);

  it("work grows near-linearly with the triangles (operation counter, not the clock)", async () => {
    const families: [string, (k: number) => Promise<ModelInput>][] = [
      ["mechanical", async (k) => mechanicalSoup(k === 1 ? 0.01 : 0.001)],
      ["torus", async (k) => torusOfSize(k === 1 ? 12_500 : 50_000)],
      ["bodies", async (k) => disjointOfSize(k === 1 ? 12_500 : 50_000)],
    ];
    for (const [name, make] of families) {
      const rows = [];
      for (const k of [1, 4]) {
        const input = await make(k);
        rows.push({ n: triangleCount(input), y: run(input).ops });
      }
      const e = exponent(rows);
      console.info(`${name}: ops ${rows.map((r) => `${r.n} -> ${r.y}`).join(", ")}, exponent ${e.toFixed(3)}`);
      expect(e, name).toBeLessThan(1.15);
    }
  }, 180_000);
});

describe("time budget", () => {
  it("a budget of 1 ms on a large model throws RecognizeTimeoutError, from segmentMesh and from recognize", () => {
    const input = torusOfSize(100_000);
    if (input.kind !== "soup") throw new Error("soup expected");
    expect(() => segmentMesh(input.positions, input.indices, { budgetMs: 1 })).toThrow(RecognizeTimeoutError);
    const mesh = segmentMesh(input.positions, input.indices);
    let err: unknown;
    try {
      recognize(mesh, { ...ingest, budgetMs: 1 });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RecognizeTimeoutError);
    expect((err as RecognizeTimeoutError).code).toBe("RECOGNIZE_TIMEOUT");
    expect((err as RecognizeTimeoutError).stage).toMatch(/^recognize: /);
    expect((err as Error).message).toMatch(/time budget is 1 ms/);
    // A deadline already past stops it as well.
    expect(() => recognize(mesh, { ...ingest, deadline: Date.now() - 1 })).toThrow(RecognizeTimeoutError);
  }, 60_000);

  it("a generous budget returns exactly what no budget returns", async () => {
    const input = await mechanicalSoup(0.02);
    if (input.kind !== "soup") throw new Error("soup expected");
    const plain = recognize(segmentMesh(input.positions, input.indices));
    const mesh: ReviewMesh = segmentMesh(input.positions, input.indices, { budgetMs: 600_000 });
    const timed = recognize(mesh, { budgetMs: 600_000, deadline: Date.now() + 600_000 });
    expect(timed).toEqual(plain);
  }, 60_000);

  it("rejects a negative budget", () => {
    const input = torusOfSize(1_000);
    if (input.kind !== "soup") throw new Error("soup expected");
    expect(() => segmentMesh(input.positions, input.indices, { budgetMs: -1 })).toThrow(/budgetMs/);
  });
});

// RC8: a timeout stops within 100 ms + 10% of the budget on meshes up to 500,000 triangles, measured from outside,
// and says the real budget and the real time, that nothing partial is returned, and that kernel meshing cannot be
// interrupted.
describe("time budget: overrun and message", () => {
  const models: [string, () => ModelInput][] = [
    ["torus 500k", () => torusOfSize(500_000)],
    ["disjoint bodies 500k", () => disjointOfSize(500_000)],
  ];
  for (const [name, make] of models)
    it(`${name}: budgets 10 ms to 3.2 s stop within 100 ms + 10%`, () => {
      const input = make();
      if (input.kind !== "soup") throw new Error("soup expected");
      expect(triangleCount(input)).toBeGreaterThan(490_000);
      const rows: string[] = [];
      for (const budgetMs of [10, 50, 200, 800, 3200]) {
        const t0 = performance.now();
        let err: unknown = null;
        try {
          const startedAt = Date.now();
          const mesh = segmentMesh(input.positions, input.indices, { budgetMs });
          recognize(mesh, { ...ingest, deadline: startedAt + budgetMs, startedAt });
        } catch (e) {
          err = e;
        }
        const wall = performance.now() - t0;
        if (err === null) {
          rows.push(`${budgetMs} ms: finished in ${wall.toFixed(0)} ms`);
          continue;
        }
        expect(err).toBeInstanceOf(RecognizeTimeoutError);
        const e = err as RecognizeTimeoutError;
        rows.push(`${budgetMs} ms: stopped after ${wall.toFixed(0)} ms (reported ${e.elapsedMs.toFixed(0)} of ${e.budgetMs.toFixed(0)}) in ${e.stage}`);
        expect(wall - budgetMs).toBeLessThanOrEqual(100 + 0.1 * budgetMs);
        expect(Math.abs(e.budgetMs - budgetMs)).toBeLessThanOrEqual(2);
        expect(Math.abs(e.elapsedMs - wall)).toBeLessThanOrEqual(20);
        expect(e.message).toContain(`${Math.round(e.elapsedMs)} ms`);
        expect(e.message).toContain(`time budget is ${Math.round(e.budgetMs)} ms`);
        expect(e.message).toMatch(/No partial result is returned/);
        expect(e.message).toMatch(/cannot be interrupted.*worker/);
      }
      process.stdout.write(`${name}\n  ${rows.join("\n  ")}\n`);
    }, 300_000);

  it("with a deadline alone the message says the time is that of the step, not of the whole call", () => {
    const input = torusOfSize(200_000);
    if (input.kind !== "soup") throw new Error("soup expected");
    let e: RecognizeTimeoutError | null = null;
    try {
      segmentMesh(input.positions, input.indices, { deadline: Date.now() + 5 });
    } catch (x) {
      e = x as RecognizeTimeoutError;
    }
    expect(e).toBeInstanceOf(RecognizeTimeoutError);
    expect(e!.whole).toBe(false);
    expect(e!.message).toMatch(/the deadline left \d+ ms when this step began/);
    expect(e!.message).toMatch(/No partial result is returned/);
  });
});

// analyzeShape (the worker's and the tool server's entry) fixes one deadline on entry and shares it between
// meshing the solid, segmentation and recognition. On the segmented (STL) path the only use of the solid is its
// tessellation, so a stand-in whose mesh() hands back a large triangle set, or takes a set time, lets the
// deadline be placed without depending on how fast the kernel meshes on this machine.
describe("analyzeShape: one deadline over the whole call", () => {
  const big = torusOfSize(200_000);
  if (big.kind !== "soup") throw new Error("soup expected");
  const standIn = (busyMs = 0): Shape3D =>
    ({
      boundingBox: { bounds: [[-40, -40, -10], [40, 40, 10]] },
      mesh: () => {
        const end = performance.now() + busyMs;
        while (performance.now() < end);
        return { vertices: big.positions, triangles: big.indices };
      },
    }) as unknown as Shape3D;
  const caught = (f: () => unknown): RecognizeTimeoutError => {
    try {
      f();
    } catch (e) {
      if (e instanceof RecognizeTimeoutError) return e;
      throw e;
    }
    throw new Error("no RecognizeTimeoutError");
  };

  it("a small budget on a large STL stops in segmentation with the typed error", () => {
    const e = caught(() => analyzeShape(standIn(), true, { budgetMs: 50 }));
    expect(e.code).toBe("RECOGNIZE_TIMEOUT");
    expect(e.stage).toMatch(/^segment: /);
    expect(e.budgetMs).toBe(50); // the whole call's budget, not what was left for this step
  }, 60_000);

  it("time spent meshing counts against the same budget", () => {
    const e = caught(() => analyzeShape(standIn(120), true, { budgetMs: 60 }));
    expect(e.stage).toBe("meshing the solid");
    expect(e.budgetMs).toBe(60);
    expect(e.elapsedMs).toBeGreaterThanOrEqual(110);
    // A deadline already past stops it too, and a negative budget is refused.
    expect(caught(() => analyzeShape(standIn(), true, { deadline: Date.now() - 1 })).stage).toBe("meshing the solid");
    expect(() => analyzeShape(standIn(), true, { budgetMs: -1 })).toThrow(/budgetMs/);
  });

  it("a generous budget gives the same result as none, on both paths", () => {
    const arm = { L: 12, b: 8, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 };
    for (const segmented of [true, false]) {
      // One shape: B-rep face ids are kernel hash codes and differ between two builds of the same model.
      const shape = F.hookedArm(arm);
      const plain = analyzeShape(shape, segmented);
      expect(plain.features.some((f) => f.type === "cantilever")).toBe(true);
      expect(analyzeShape(shape, segmented, { budgetMs: 600_000 })).toEqual(plain);
      expect(analyzeShape(shape, segmented, { deadline: Date.now() + 600_000 })).toEqual(plain);
    }
  }, 60_000);
});

describe.runIf(process.env.RECOGNIZE_SCALE === "1")("recognizer timing study (RECOGNIZE_SCALE=1)", () => {
  const families: [string, number[], (s: number) => Promise<ModelInput>][] = [
    ["(a) mechanical", [0.01, 0.002, 0.0005, 0.0002, 0.0001, 0.00004], (tol) => mechanicalSoup(tol)],
    ["(b) torus", [10_000, 25_000, 50_000, 100_000, 200_000], async (n) => torusOfSize(n)],
    ["(c) bodies", [10_000, 25_000, 50_000, 100_000, 200_000], async (n) => disjointOfSize(n)],
  ];
  for (const [name, sizes, make] of families)
    it(`${name}: time grows no faster than n^1.2 up to 200,000 triangles, 100,000 in under 5 s`, async () => {
      const rows: { n: number; y: number; ops: number; heapMB: number }[] = [];
      run(await make(sizes[0])); // warm-up, not timed: the first run pays for compiling the code
      for (const s of sizes) {
        const input = await make(s);
        let best = Infinity, ops = 0, heap = 0;
        for (let r = 0; r < 3; r++) {
          const x = run(input);
          best = Math.min(best, x.ms);
          ops = x.ops;
          heap = Math.max(heap, process.memoryUsage().heapUsed / 1e6);
        }
        rows.push({ n: triangleCount(input), y: best, ops, heapMB: Math.round(heap) });
      }
      const e = exponent(rows);
      process.stdout.write(
        [`${name}`, "triangles   min ms        ops   heap MB", ...rows.map((r) => `${String(r.n).padStart(9)} ${r.y.toFixed(0).padStart(8)} ${String(r.ops).padStart(10)} ${String(r.heapMB).padStart(9)}`), `exponent ${e.toFixed(3)}`].join("\n") + "\n",
      );
      expect(e).toBeLessThanOrEqual(1.2);
      const near100k = rows.filter((r) => r.n <= 130_000).pop()!;
      expect(near100k.y).toBeLessThan(5000 * (near100k.n / 100_000) ** 1.2);
    }, 1_200_000);
});
