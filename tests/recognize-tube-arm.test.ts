// RC19: an arm standing radially on a tube. Its root across the width follows the tube, so the free length runs
// from 9.8 mm (the middle, where the wall is highest) to 10.1 mm (the sides). The strain must use the shortest
// (the highest strain), the wall behind the root is the tube's 2 mm, and no undercut line is printed for an area
// of 0. LIMITS names the cases that are not read.
import { beforeAll, describe, expect, it } from "vitest";
import { makeCylinder, type Shape3D } from "replicad";
import { LIMITS, recognize } from "../src/review/recognize";
import { segmentMesh } from "../src/review/mesh/segment";
import { reviewPart, snapFindings } from "../src/review/rules";
import { getMaterial, getProcess } from "../src/eng";
import type { CantileverFeature, PartFeatures } from "../src/review/types";
import { initKernel, meshOfShape } from "./fixtures/parts";
import { arm } from "./fixtures/recognize-poses";

beforeAll(() => initKernel(), 60_000);

const R = 15.3, WALL = 2, B = 6, ZROOT = R - 0.35, LDESIGN = 10.15;
/** Tube along y (outer radius R, wall 2), the arm rising along +z from its top, 6 wide across the tube. */
const tubeArm = (): Shape3D => {
  const tube = makeCylinder(R, 24, [0, -12, 0], [0, 1, 0]).cut(makeCylinder(R - WALL, 24, [0, -12, 0], [0, 1, 0])) as Shape3D;
  return tube.fuse(arm({ x0: 0, y0: -0.75, z0: ZROOT, L: LDESIGN, b: B, t: 1.5, H: 1.1, lead: 30, ret: 70 })) as Shape3D;
};
// Free length (root to hook crest) in the middle and at the sides of the arm.
const SHORTEST = ZROOT + LDESIGN - R;
const LONGEST = ZROOT + LDESIGN - Math.sqrt(R * R - (B / 2) ** 2);
const cant = (pf: PartFeatures) => pf.features.filter((f): f is CantileverFeature => f.type === "cantilever");

describe("RC19: a radial arm on a tube", () => {
  it(`the free length runs from ${SHORTEST.toFixed(3)} to ${LONGEST.toFixed(3)} mm`, () => {
    expect(SHORTEST).toBeCloseTo(9.8, 6);
    expect(LONGEST).toBeCloseTo(10.097, 3);
  });
  const shape = () => tubeArm();
  for (const src of ["exact", "stl 0.01"] as const)
    it(`${src}: length and strain from the shortest free length, the tube's wall behind the root`, () => {
      const s = shape();
      const pf =
        src === "exact"
          ? recognize(meshOfShape(s))
          : (() => {
              const m = s.mesh({ tolerance: 0.01, angularTolerance: 0.2 });
              return recognize(segmentMesh(new Float32Array(m.vertices), new Uint32Array(m.triangles)));
            })();
      const [c] = cant(pf);
      expect(cant(pf)).toHaveLength(1);
      expect(c.form).toBe("snap-arm");
      expect(Math.abs(c.length - SHORTEST) / SHORTEST).toBeLessThan(0.005);
      expect(Math.abs(c.baseThickness! - WALL) / WALL).toBeLessThan(0.02);
      const strain = snapFindings(c, getMaterial("abs")!, getProcess("im"), undefined, undefined).find((f) => f.ruleId === "snap.strain")!;
      expect(strain.values.length).toBe(c.length);
      expect(strain.detail).toMatch(/\(L 9\.8 mm, t 1\.5 mm/);
    });
});

describe("RC19: no undercut line for an area of 0", () => {
  it("an arm whose trapped area along the pull is 0 gets no 'Hook is an undercut'; a positive area and no analysis still do", () => {
    const [c] = cant(recognize(meshOfShape(tubeArm())));
    const titles = (u: { area: number } | null | undefined) => snapFindings(c, getMaterial("abs")!, getProcess("im"), undefined, u).map((f) => f.title);
    expect(titles({ area: 0 })).not.toContain("Hook is an undercut");
    expect(titles({ area: 7.03 })).toContain("Hook is an undercut");
    expect(titles(undefined)).toContain("Hook is an undercut");
    expect(titles(null)).not.toContain("Hook is an undercut");
    // Along the tube's axis nothing of the arm is trapped: no line at all.
    const pf = recognize(meshOfShape(tubeArm()), { pullDirection: [0, 1, 0] });
    expect(reviewPart(pf, { material: "abs", process: "im", pullDirection: [0, 1, 0] }).map((f) => f.title)).not.toContain("Hook is an undercut");
  });
});

describe("RC19: LIMITS", () => {
  it("names arms cut in curved walls, hooks on a narrow side and crush ribs with a bump", () => {
    const all = LIMITS.join(" ");
    expect(all).toMatch(/An arm standing on a curved wall is read from where the wall under it is highest/);
    expect(all).toMatch(/A hook on a narrow side of an arm .* is not found/);
    expect(all).toMatch(/A crush rib or other rib with a bump near its end reads as a snap arm/);
  });
});
