// Package 105, RC4 (and RC1 for the look-alikes): parts with no snap arm: no snap error or warning, and the same reading, in every pose and from every source.
// Each part is analysed in its canonical pose and in 50 seeded random rigid motions (rotation uniform over all
// orientations, translation up to 80 mm per axis), as the exact B-rep mesh and as STL at chords 0.01 and 0.1 mm:
// 153 runs per part. The table is printed at the end.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { NEGATIVES, type PoseRow, poseCheck, poseTable } from "./fixtures/recognize-poses";

beforeAll(() => initKernel(), 60_000);

const rows: PoseRow[] = [];

describe("neg: same answer in every pose and from every source", () => {
  it("has at least 40 parts", () => expect(NEGATIVES.length).toBeGreaterThanOrEqual(40));
  for (const f of NEGATIVES)
    it(f.name, () => {
      const r = poseCheck(f);
      rows.push(r);
      expect(r.firstFault, r.firstFault).toBe("");
      expect(r.sameVerdict).toBe(r.runs);
      expect(r.dimsWithin1).toBe(r.runs);
      expect(r.loud, "snap errors or warnings").toBe("");
    }, 300_000);
  afterAll(() => void process.stdout.write(`${poseTable(rows)}\n`));
});
