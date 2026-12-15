// The recognizer's output on every fixture and on generated models, held to a dump written by the code
// before the package-101 speed work (tests/fixtures/recognize-golden, see generate.ts there).
// Same features and counts, numbers within 1e-9 relative (1e-9 absolute near zero), order ignored.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import * as F from "./fixtures/parts";
import { diff, type GoldenRecord, runCase } from "./fixtures/recognize-golden/canonical";
import { goldenCases } from "./fixtures/recognize-golden/models";

beforeAll(() => F.initKernel(), 60_000);

const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "recognize-golden");

describe("recognizer output unchanged against the golden dump", () => {
  for (const c of goldenCases()) {
    it(c.name, async () => {
      const expected = JSON.parse(readFileSync(join(dir, `${c.name}.json`), "utf8")) as GoldenRecord;
      const actual = JSON.parse(JSON.stringify(await runCase(c))) as GoldenRecord;
      // A different input means the generator changed, not the recognizer.
      expect(actual.input, "input hash").toBe(expected.input);
      expect(actual.triangles).toBe(expected.triangles);
      expect(actual.segmentation).toEqual(expected.segmentation);
      const d = diff(expected.part, actual.part);
      expect(d, d.join("\n")).toEqual([]);
    }, 120_000);
  }
});
