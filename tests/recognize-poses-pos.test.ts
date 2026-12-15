// Package 105, RC4 (and RC1 for the look-alikes): parts with snap arms: the same arms (count, kind, certainty) and the same snap findings, and every dimension within 1%, in every pose and from every source; and the canonical reading matches the design values.
// Each part is analysed in its canonical pose and in 50 seeded random rigid motions (rotation uniform over all
// orientations, translation up to 80 mm per axis), as the exact B-rep mesh and as STL at chords 0.01 and 0.1 mm:
// 153 runs per part. The table is printed at the end.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { POSITIVES, type PoseRow, poseCheck, poseTable } from "./fixtures/recognize-poses";

beforeAll(() => initKernel(), 60_000);

const rows: PoseRow[] = [];

describe("pos: same answer in every pose and from every source", () => {
  it("has at least 40 parts", () => expect(POSITIVES.length).toBeGreaterThanOrEqual(40));
  for (const f of POSITIVES)
    it(f.name, () => {
      const r = poseCheck(f);
      rows.push(r);
      expect(r.firstFault, r.firstFault).toBe("");
      expect(r.sameVerdict).toBe(r.runs);
      expect(r.dimsWithin1).toBe(r.runs);
      expect(r.arms, "arms found").toBe(f.arms);
      for (const a of r.canonical) {
        expect(a.form).toBe("snap-arm");
        for (const k of ["b", "t", "H"] as const) {
          const want = f.design?.[k];
          if (want != null) expect(Math.abs((a[k] as number) / want - 1), `${k} ${a[k]} against ${want}`).toBeLessThan(0.02);
        }
      }
      // A clip pair facing each other: each arm is read with its own hook (1.05 and 0.7 mm), never its neighbour's.
      if (f.name === "clip pair hooks facing") expect(r.canonical.map((a) => a.H).sort()).toEqual([0.7, 1.05]);
    }, 300_000);
  afterAll(() => void process.stdout.write(`${poseTable(rows)}\n`));
});
