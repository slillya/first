// Plan package 36: cost of the pair search and the exact pair work on synthetic assemblies of 100 and 500 blocks
// (measured and reported, no pass mark beyond completing). Each block touches the one above it; neighbours in the
// plane stand 2 mm apart, inside the default margin, so they are examined as candidates and found clear.
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { analyzeAssembly } from "../src/assembly/analysis";
import { synthetic } from "./fixtures/assemblies";

describe("assembly analysis: synthetic assemblies (timings)", () => {
  beforeAll(initKernel);
  for (const n of [100, 500])
    it(`${n} blocks`, () => {
      const parts = synthetic(n).parts;
      const t0 = performance.now();
      const r = analyzeAssembly(parts);
      const ms = performance.now() - t0;
      const contacts = r.pairs.filter((p) => p.status === "contact").length;
      expect(contacts).toBe(n / 2);
      expect(r.pairs.filter((p) => p.interference)).toEqual([]);
      // all blocks are one part
      expect(r.instances).toHaveLength(1);
      expect(r.instances[0].parts).toHaveLength(n);
      const per = (k: string) => `${k} ${(r.timings[k] ?? 0).toFixed(0)}`;
      console.log(
        `[assembly] synthetic ${n}: ${ms.toFixed(0)} ms total; ${r.pairSearch.candidates} candidate pairs of ${r.pairSearch.allPairs} (search ${r.pairSearch.timeMs.toFixed(1)} ms); ` +
          `${(ms / Math.max(1, r.pairSearch.candidates)).toFixed(1)} ms per candidate overall; ms by stage: ${["partGeometry", "identity", "common", "distance", "contacts", "fits", "pairFreedom", "kinematics"].map(per).join(", ")}`,
      );
    }, 3_600_000);
});
