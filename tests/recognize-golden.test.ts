// The recognizer's output on every fixture and on generated models, held to a dump written by the code
// before the package-101 speed work (tests/fixtures/recognize-golden, see generate.ts there).
// Same features and counts, numbers within 1e-9 relative (1e-9 absolute near zero), order ignored. Fields added
// later (canonical.ts ADDED_FIELDS) are compared only where the record has them.
// A few records were written again on purpose; REBASELINED names each with the reason the old value was wrong, and
// the test prints that list. Every other record still holds the values the old code wrote.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as F from "./fixtures/parts";
import { diff, type GoldenRecord, runCase } from "./fixtures/recognize-golden/canonical";
import { goldenCases } from "./fixtures/recognize-golden/models";

beforeAll(() => F.initKernel(), 60_000);

const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "recognize-golden");

const ARM_ON_THIN_BASE = "the old code missed the snap arm of the generated mechanical part: its base is thinner than tipRunout x the arm width, and the arm's end was taken for its root (commit 524786f)";
/** Records written again after the first dump, and why the old value was wrong. */
export const REBASELINED: Record<string, string> = {
  "gen-a-mechanical-g4.stl.default-dirs": ARM_ON_THIN_BASE,
  "gen-a-mechanical-g8.brep": ARM_ON_THIN_BASE,
  "gen-a-mechanical-tol0.005.stl": ARM_ON_THIN_BASE,
  "gen-a-mechanical-tol0.01.stl": ARM_ON_THIN_BASE,
  "gen-a-mechanical-tol0.02.stl": ARM_ON_THIN_BASE,
  "gen-a-mechanical-tol0.05.stl": ARM_ON_THIN_BASE,
  "gen-c-triangles-200.stl": "a soup of lone triangles is not a solid: the old code reported every facet as a void; the mesh gate now refuses it as not closed (MeshDefectError: open edges, loops, longest loop, largest gap and the healing tolerance, RC12; RC16: the largest gap measured as each open corner's distance to the open boundary across, 0 where a boundary folds back on itself)",
  "gen-c-triangles-600.stl": "a soup of lone triangles is not a solid: the old code reported every facet as a void; the mesh gate now refuses it as not closed (MeshDefectError: open edges, loops, longest loop, largest gap and the healing tolerance, RC12; RC16: the largest gap measured as each open corner's distance to the open boundary across, 0 where a boundary folds back on itself)",
  "gen-c-triangles-1200.stl": "a soup of lone triangles is not a solid: the old code reported every facet as a void; the mesh gate now refuses it as not closed (MeshDefectError: open edges, loops, longest loop, largest gap and the healing tolerance, RC12; RC16: the largest gap measured as each open corner's distance to the open boundary across, 0 where a boundary folds back on itself)",
  "perforated-plate-14.brep.fine": "RC14: four triangles of the kernel's fine tessellation are thinner than the healing limit (1.7e-3 mm) and are now repaired, with a note; the large wall's centre moves from x 0.2382 to 0.2384 (its area-weighted centroid over the repaired triangles)",
  "rotated-arm.brep": "the old code reported a void made of an open sliver shell left by the kernel's tessellation; a void now needs a closed, consistently wound shell (commit fc01783)",
};

describe("recognizer output unchanged against the golden dump", () => {
  const names = new Set<string>();
  for (const c of goldenCases()) {
    names.add(c.name);
    it(c.name, async () => {
      const expected = JSON.parse(readFileSync(join(dir, `${c.name}.json`), "utf8")) as GoldenRecord;
      const actual = JSON.parse(JSON.stringify(await runCase(c))) as GoldenRecord;
      // A different input means the generator changed, not the recognizer.
      expect(actual.input, "input hash").toBe(expected.input);
      expect(actual.triangles).toBe(expected.triangles);
      expect(actual.error ?? null, "mesh gate").toEqual(expected.error ?? null);
      expect(actual.segmentation).toEqual(expected.segmentation);
      const d = diff(expected.part, actual.part);
      expect(d, d.join("\n")).toEqual([]);
    }, 300_000);
  }
  it("every re-baselined record is a case of the dump", () => {
    for (const n of Object.keys(REBASELINED)) expect(names.has(n), n).toBe(true);
  });
  afterAll(() => {
    process.stdout.write(`Re-baselined golden records (${Object.keys(REBASELINED).length} of ${names.size}; the rest hold the old values):\n${Object.entries(REBASELINED).map(([n, why]) => `  ${n}: ${why}`).join("\n")}\n`);
  });
});
