import { beforeAll, describe, expect, it } from "vitest";
import type { Shape3D } from "replicad";
import { recognize } from "../src/review/recognize";
import { parseSTL, reviewMeshFromSTL } from "../src/review/mesh/segment";
import type { CantileverFeature, Feature, HoleFeature, PartFeatures, ShaftFeature, ThinWallFeature } from "../src/review/types";
import * as F from "./fixtures/parts";

beforeAll(() => F.initKernel(), 60_000);

// Plan targets: diameters within 1%, L and b within 5%, t within 3%, hook height within 5%, angles within 3 degrees.
const rel = (actual: number, expected: number, tol: number) => expect(Math.abs(actual - expected) / expected).toBeLessThanOrEqual(tol);
const deg = (actual: number | null, expected: number) => expect(Math.abs((actual ?? NaN) - expected)).toBeLessThanOrEqual(3);

const of = <T extends Feature["type"]>(r: PartFeatures, type: T) => r.features.filter((f) => f.type === type) as Extract<Feature, { type: T }>[];

async function both(shape: Shape3D): Promise<[string, PartFeatures][]> {
  const stl = await shape.blobSTL({ tolerance: 0.02, angularTolerance: 0.15 }).arrayBuffer();
  return [
    ["B-rep mesh", recognize(F.meshOfShape(shape))],
    ["STL", recognize(reviewMeshFromSTL(stl))],
  ];
}

function expectArm(c: CantileverFeature, a: F.ArmSpec, inWall: boolean) {
  rel(c.length, a.L, 0.05);
  rel(c.width, a.b, 0.05);
  rel(c.thicknessRoot, a.t, 0.03);
  rel(c.hook!.height, a.H, 0.05);
  deg(c.hook!.leadAngleDeg, a.leadDeg);
  deg(c.hook!.returnAngleDeg, a.returnDeg);
  expect(c.inWall).toBe(inWall);
}

describe("recognizer on kernel-built fixtures (B-rep mesh and STL)", () => {
  it("plate with a through hole and a blind hole", async () => {
    for (const [mode, r] of await both(F.plateWithHoles())) {
      const holes = of(r, "hole") as HoleFeature[];
      expect(holes, mode).toHaveLength(2);
      const through = holes.find((h) => h.through)!;
      const blind = holes.find((h) => !h.through)!;
      rel(through.diameter, 6, 0.01);
      rel(through.depth, 6, 0.01);
      rel(blind.diameter, 5, 0.01);
      rel(blind.depth, 3, 0.01);
      expect(blind.axis[2]).toBeCloseTo(1, 6); // points out of the opening
      expect(blind.center[0]).toBeCloseTo(10, 3);
      expect(of(r, "cantilever"), mode).toHaveLength(0);
      expect(r.bbox).toEqual({ min: [-20, -15, 0], max: [20, 15, 6] });
    }
  });

  it("pin on a base", async () => {
    for (const [mode, r] of await both(F.pinPlate())) {
      const shafts = of(r, "shaft") as ShaftFeature[];
      expect(shafts, mode).toHaveLength(1);
      rel(shafts[0].diameter, 8, 0.01);
      rel(shafts[0].length, 12, 0.01);
      expect(of(r, "hole")).toHaveLength(0);
      expect(of(r, "cantilever"), mode).toHaveLength(0);
    }
  });

  const arm: F.ArmSpec = { L: 12, b: 8, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 };

  it("protruding hooked tab", async () => {
    for (const [mode, r] of await both(F.hookedArm(arm))) {
      const cs = of(r, "cantilever");
      expect(cs, mode).toHaveLength(1);
      expectArm(cs[0], arm, false);
      expect(cs[0].rootRadius).toBeNull();
      expect(cs[0].axis[2]).toBeCloseTo(1, 6);
      expect(cs[0].bendNormal[1]).toBeCloseTo(1, 6); // toward the hook
      expect(cs[0].rootCenter[2]).toBeCloseTo(5, 3);
      expect(cs[0].faceIds.length).toBeGreaterThan(4);
      // The arm's own faces are not also reported as a wall.
      expect(of(r, "thin-wall")).toHaveLength(0);
    }
  });

  it("hooked tab with a root fillet and a releasable return angle", async () => {
    const a = { ...arm, returnDeg: 45, rootFillet: 0.75 };
    for (const [mode, r] of await both(F.hookedArm(a))) {
      const cs = of(r, "cantilever");
      expect(cs, mode).toHaveLength(1);
      expectArm(cs[0], a, false);
      rel(cs[0].rootRadius!, 0.75, 0.01);
    }
  });

  it("tapered arm: thickness at root and at the hook", async () => {
    const a = { ...arm, t: 2 };
    for (const [mode, r] of await both(F.taperedArm(a, 1))) {
      const cs = of(r, "cantilever");
      expect(cs, mode).toHaveLength(1);
      expectArm(cs[0], a, false);
      rel(cs[0].thicknessTip, 1, 0.03);
    }
  });

  it("arm in an arbitrary orientation", async () => {
    const shape = F.hookedArm(arm).rotate(30, [0, 0, 0], [1, 1, 0]).rotate(17, [3, 0, 0], [0, 0, 1]);
    for (const [mode, r] of await both(shape)) {
      const cs = of(r, "cantilever");
      expect(cs, mode).toHaveLength(1);
      expectArm(cs[0], arm, false);
    }
  });

  it("U-slot tab in a wall", async () => {
    for (const a of [
      { L: 14, b: 8, t: 2, H: 1.2, leadDeg: 30, returnDeg: 45 },
      { L: 10, b: 6, t: 1.5, H: 1.0, leadDeg: 35, returnDeg: 90 },
    ]) {
      for (const [mode, r] of await both(F.uSlotTab(a))) {
        const cs = of(r, "cantilever");
        expect(cs, mode).toHaveLength(1);
        expectArm(cs[0], a, true);
        // The wall itself is a thin wall; the tab is not reported twice.
        const walls = of(r, "thin-wall") as ThinWallFeature[];
        expect(walls).toHaveLength(1);
        rel(walls[0].thickness, a.t, 0.03);
      }
    }
  });

  it("thin-walled box: walls found, no cantilever", async () => {
    for (const [mode, r] of await both(F.box(1.2))) {
      expect(of(r, "cantilever"), mode).toHaveLength(0);
      const walls = of(r, "thin-wall") as ThinWallFeature[];
      expect(walls).toHaveLength(5); // floor and four sides
      for (const w of walls) rel(w.thickness, 1.2, 0.03);
      rel(r.thickness.min, 1.2, 0.03);
      rel(r.thickness.median, 1.2, 0.03);
    }
  });

  it("no cantilever on a plain plate, a slotted plate, an L bracket or a plate with a rib", async () => {
    for (const shape of [F.plainPlate(), F.slotPlate(), F.lBracket(), F.ribPlate()])
      for (const [mode, r] of await both(shape)) expect(of(r, "cantilever"), mode).toHaveLength(0);
  });

  it("50k triangles in under 2 s", () => {
    const mesh = F.meshOfShape(F.perforatedPlate(14), 0.002);
    expect(mesh.indices.length / 3).toBeGreaterThan(50_000);
    const t0 = performance.now();
    const r = recognize(mesh);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(2000);
    expect(of(r, "hole")).toHaveLength(196);
  });
});

describe("STL parsing", () => {
  it("reads ASCII and binary STL", () => {
    const ascii = `solid t
facet normal 0 0 1
outer loop
vertex 0 0 0
vertex 1 0 0
vertex 0 1 0
endloop
endfacet
endsolid t`;
    const a = parseSTL(new TextEncoder().encode(ascii));
    expect(Array.from(a.positions)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const buf = new ArrayBuffer(84 + 50);
    const dv = new DataView(buf);
    dv.setUint32(80, 1, true);
    [0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 2, 0].forEach((v, i) => dv.setFloat32(84 + 4 * i, v, true));
    const b = parseSTL(buf);
    expect(Array.from(b.positions)).toEqual([0, 0, 0, 2, 0, 0, 0, 2, 0]);
    expect(() => parseSTL(new TextEncoder().encode("hello"))).toThrow();
  });
});
