import { beforeAll, describe, expect, it } from "vitest";
import type { Shape3D } from "replicad";
import { getMaterial, getProcess } from "../src/eng";
import { MeshDefectError, recognize } from "../src/review/recognize";
import { snapFindings } from "../src/review/rules";
import { parseSTL, reviewMeshFromSTL, segmentMesh } from "../src/review/mesh/segment";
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

  // Speed without a wall-clock limit that depends on machine load: n and 4n triangles timed in the same run,
  // best of 3 each after a warm-up, and the ratio held under 4^1.5 = 8. Linear code gives about 4 or less (fixed
  // costs make it smaller), n log n about 4.5, and quadratic code 16. A loose absolute ceiling stays as a backstop.
  it("50k triangles: time grows near-linearly from n to 4n, under a loose ceiling", () => {
    const opts = { pullDirection: null, buildDirection: null };
    const small = F.meshOfShape(F.perforatedPlate(7), 0.002);
    const large = F.meshOfShape(F.perforatedPlate(14), 0.002);
    const nS = small.indices.length / 3, nL = large.indices.length / 3;
    expect(nL).toBeGreaterThan(50_000);
    expect(nL / nS).toBeCloseTo(4, 1);
    recognize(small, opts); // warm-up
    const best = (mesh: typeof small) => {
      let ms = Infinity, r!: PartFeatures;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        r = recognize(mesh, opts);
        ms = Math.min(ms, performance.now() - t0);
      }
      return { ms, r };
    };
    const s = best(small), l = best(large);
    const ratio = l.ms / s.ms;
    expect(of(s.r, "hole")).toHaveLength(49);
    expect(of(l.r, "hole")).toHaveLength(196);
    // Base recognition only: the direction analyses are timed separately below.
    const t1 = performance.now();
    const d = recognize(large);
    const total = performance.now() - t1;
    console.info(`recognize ${nS} -> ${nL} triangles: ${s.ms.toFixed(0)} -> ${l.ms.toFixed(0)} ms (ratio ${ratio.toFixed(2)}); with draft, undercuts and overhangs ${total.toFixed(0)} ms`);
    expect(ratio).toBeLessThan(8);
    expect(l.ms).toBeLessThan(20_000);
    expect(d.undercuts!.faces).toHaveLength(0);
    expect(d.overhangs!.faces).toHaveLength(0);
    // Most of the test's time is the kernel meshing the plates (30 s and more on a loaded machine), not the
    // recognizer, whose own time is held above.
  }, 300_000);
});

describe("second-tier features (B-rep mesh and STL)", () => {
  it("boss: pin with a blind hole", async () => {
    for (const [mode, r] of await both(F.bossPlate())) {
      const [b] = of(r, "boss");
      expect(of(r, "boss"), mode).toHaveLength(1);
      rel(b.outerDiameter, 8, 0.01);
      rel(b.holeDiameter, 3, 0.01);
      rel(b.wall, 2.5, 0.01);
      rel(b.height, 12, 0.01);
      rel(b.holeDepth, 8, 0.01);
      expect(b.center).toEqual([0, 0, 10]);
      expect(of(r, "coaxial-pair"), mode).toHaveLength(0);
    }
  });

  it("a plain pin is not a boss", async () => {
    for (const [mode, r] of await both(F.pinPlate())) {
      expect(of(r, "boss"), mode).toHaveLength(0);
      expect(of(r, "coaxial-pair"), mode).toHaveLength(0);
    }
  });

  it("pin inside a hole of the same part, with its clearance", async () => {
    for (const [mode, r] of await both(F.pinInHole())) {
      const pairs = of(r, "coaxial-pair");
      expect(pairs, mode).toHaveLength(1);
      expect(pairs[0].clearance).toBeCloseTo(0.5, 3);
      rel(pairs[0].holeDiameter, 6.5, 0.01);
      rel(pairs[0].shaftDiameter, 6, 0.01);
      rel(pairs[0].overlap, 6, 0.01);
      expect(of(r, "boss"), mode).toHaveLength(0);
      expect(of(r, "inside-corner"), mode).toHaveLength(0); // the hole's two halves meet at a seam, not a corner
    }
  });

  it("ribs: thickness, height, length, wall and spacing", async () => {
    for (const [mode, r] of await both(F.twoRibPlate())) {
      const ribs = of(r, "rib");
      expect(ribs, mode).toHaveLength(2);
      for (const rib of ribs) {
        rel(rib.thickness, 1.5, 0.03);
        rel(rib.height, 10, 0.01);
        rel(rib.length, 30, 0.01);
        rel(rib.wallThickness, 3, 0.03);
        rel(rib.spacing!, 8, 0.01);
      }
    }
    for (const [mode, r] of await both(F.ribPlate())) {
      expect(of(r, "rib"), mode).toHaveLength(1);
      expect(of(r, "rib")[0].spacing).toBeNull();
    }
  });

  it("no rib on a box, an L bracket, a plate, or a snap arm", async () => {
    for (const shape of [F.box(1.2), F.lBracket(), F.plainPlate(), F.hookedArm({ L: 12, b: 8, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 })])
      for (const [mode, r] of await both(shape)) expect(of(r, "rib"), mode).toHaveLength(0);
  });

  it("inside corners: sharp and filleted", async () => {
    for (const [mode, r] of await both(F.lBracket())) {
      const c = of(r, "inside-corner");
      expect(c, mode).toHaveLength(1);
      expect(c[0].radius).toBe(0);
      rel(c[0].wallThickness, 2, 0.03);
      rel(c[0].length, 20, 0.01);
    }
    for (const [mode, r] of await both(F.filletedBracket(1))) {
      const c = of(r, "inside-corner");
      expect(c, mode).toHaveLength(1);
      rel(c[0].radius, 1, 0.01);
      rel(c[0].wallThickness, 2, 0.03);
    }
    for (const [mode, r] of await both(F.hookedArm({ L: 12, b: 8, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 70, rootFillet: 0.75 }))) {
      const fillets = of(r, "inside-corner").filter((c) => c.radius > 0);
      expect(fillets, mode).toHaveLength(2);
      for (const f of fillets) rel(f.radius, 0.75, 0.01);
    }
    for (const shape of [F.plainPlate(), F.perforatedPlate(3)])
      for (const [mode, r] of await both(shape)) expect(of(r, "inside-corner"), mode).toHaveLength(0);
    // Only the bottom of the blind hole folds inward; the through hole's rims are outside edges.
    for (const [mode, r] of await both(F.plateWithHoles())) {
      const c = of(r, "inside-corner");
      expect(c, mode).toHaveLength(1);
      expect(c[0].center).toEqual([10, 0, 3]);
    }
  });

  it("enclosed void: volume and location", async () => {
    for (const [mode, r] of await both(F.voidBlock())) {
      const v = of(r, "void");
      expect(v, mode).toHaveLength(1);
      rel(v[0].volume, 800, 0.001);
      expect(v[0].center).toEqual([0, 0, 10]);
      expect(v[0].bbox).toEqual({ min: [-5, -5, 6], max: [5, 5, 14] });
    }
    for (const shape of [F.box(1.2), F.pinInHole()]) for (const [mode, r] of await both(shape)) expect(of(r, "void"), mode).toHaveLength(0);
  });
});

describe("direction analyses (B-rep mesh and STL)", () => {
  const arm = { L: 12, b: 8, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 };

  it("draft: a drafted block lists its sides at the drafted angle; a square block at 0", async () => {
    for (const [mode, r] of await both(F.draftedBlock(1.5))) {
      expect(r.draft!.pull).toEqual([0, 0, 1]);
      expect(r.draft!.faces, mode).toHaveLength(4);
      for (const f of r.draft!.faces) expect(f.draftDeg).toBeCloseTo(1.5, 2);
    }
    for (const [mode, r] of await both(F.box(1.2))) {
      expect(r.draft!.faces, mode).toHaveLength(8); // four outside and four inside walls
      for (const f of r.draft!.faces) expect(f.draftDeg).toBe(0);
    }
    for (const [mode, r] of await both(F.pinPlate())) {
      const pin = r.draft!.faces.find((f) => f.center[0] === 0 && f.center[1] === 0);
      expect(pin?.draftDeg, mode).toBe(0); // the pin's cylinder, coaxial with the pull
    }
  });

  it("draft follows the pull direction it is given, and null skips it", async () => {
    const mesh = F.meshOfShape(F.draftedBlock(1.5));
    const sideways = recognize(mesh, { pullDirection: [2, 0, 0] });
    expect(sideways.draft!.pull).toEqual([1, 0, 0]);
    // Pulled along X, the top, bottom and +-Y sides are parallel to the pull (within the 1.5 degree draft).
    expect(sideways.draft!.faces.length).toBe(4);
    const none = recognize(mesh, { pullDirection: null, buildDirection: null });
    expect(none.draft).toBeUndefined();
    expect(none.undercuts).toBeUndefined();
    expect(none.overhangs).toBeUndefined();
    expect(() => recognize(mesh, { pullDirection: [0, 0, 0] })).toThrow(/non-zero/);
  });

  it("undercut: a hook over its base is trapped; a window under the hook frees it", async () => {
    for (const [mode, r] of await both(F.hookedArm(arm))) {
      const u = r.undercuts!;
      expect(u.faces.length, mode).toBeGreaterThan(0);
      // The return face of the hook, 8 x 1.2, is among them.
      expect(u.faces.some((f) => Math.abs(f.area - 9.6) < 0.5 && Math.abs(f.center[2] - 17) < 0.01), mode).toBe(true);
    }
    for (const shape of [F.hookedArmWindow(arm), F.draftedBlock(1.5), F.box(1.2), F.plateWithHoles(), F.pinPlate(), F.voidBlock()])
      for (const [mode, r] of await both(shape)) expect(r.undercuts!.faces, mode).toHaveLength(0);
  });

  it("overhang: a ledge and a bridge are listed with their span; supported parts are not", async () => {
    for (const [mode, r] of await both(F.ledge())) {
      const o = r.overhangs!.faces;
      expect(o, mode).toHaveLength(1);
      expect(o[0].angleDeg).toBe(90);
      rel(o[0].area, 480, 0.001);
      rel(o[0].span!, 16, 0.001);
    }
    for (const [mode, r] of await both(F.bridge())) {
      const o = r.overhangs!.faces;
      expect(o, mode).toHaveLength(1);
      rel(o[0].span!, 8, 0.001);
    }
    for (const shape of [F.pinPlate(), F.plateWithHoles(), F.draftedBlock(1.5), F.box(1.2)])
      for (const [mode, r] of await both(shape)) expect(r.overhangs!.faces, mode).toHaveLength(0);
    // Printed on its side, the pin plate's base overhangs.
    const side = recognize(F.meshOfShape(F.pinPlate()), { buildDirection: [1, 0, 0] });
    expect(side.overhangs!.faces.length).toBeGreaterThan(0);
  });
});

describe("large inputs", () => {
  it("a curved face of 200,000 triangles goes through the default draft analysis without a stack overflow", () => {
    // Torus R 30, r 10: one smooth face. Math.max(...angles) over its triangles used to throw a RangeError.
    const nu = 1000, nv = 100;
    const P = (i: number, j: number) => {
      const u = (2 * Math.PI * i) / nu, v = (2 * Math.PI * j) / nv;
      return [(30 + 10 * Math.cos(v)) * Math.cos(u), (30 + 10 * Math.cos(v)) * Math.sin(u), 10 * Math.sin(v)];
    };
    const pos: number[] = [];
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
        pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      }
    const positions = new Float32Array(pos);
    const indices = Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);
    const r = recognize(segmentMesh(positions, indices));
    expect(r.draft!.faces).toHaveLength(0);
    expect(r.features).toHaveLength(0);
  }, 60_000);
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

// A snap arm on a base thinner than the arm is wide: root and tip are told apart by where the arm is
// attached, not by how thick the body under it is.
describe("snap arm on a thin base", () => {
  const spec = (b: number, t = 1.5): F.ArmSpec => ({ L: 12, b, t, H: 1.2, leadDeg: 30, returnDeg: 90 });

  /** One cantilever matching `a`, rooted at height z, whose faces are not also reported as a rib or a thin wall. */
  function expectOneArm(mode: string, r: PartFeatures, a: F.ArmSpec, z: number) {
    const cs = of(r, "cantilever");
    expect(cs, mode).toHaveLength(1);
    expectArm(cs[0], a, false);
    expect(cs[0].rootCenter[2], mode).toBeCloseTo(z, 3);
    const arm = new Set(cs[0].faceIds);
    const twice = [...of(r, "rib"), ...of(r, "thin-wall")].filter((f) => f.faceIds.every((id) => arm.has(id)));
    expect(twice.map((f) => f.type), mode).toEqual([]);
  }

  for (const b of [5, 8, 12])
    it(`width ${b} on bases 1.5 to 6 thick`, async () => {
      for (const base of [1.5, 2, 2.5, 3, 4, 4.8, 5, 6])
        for (const [mode, r] of await both(F.hookedArm(spec(b), base))) expectOneArm(`${mode}, base ${base}`, r, spec(b), base);
    }, 300_000);

  it("on the floor of an open box with 2 mm walls", async () => {
    for (const [mode, r] of await both(F.armInBox(spec(8), 2))) expectOneArm(mode, r, spec(8), 2);
  });

  it("two arms side by side on a 2 mm plate", async () => {
    for (const [mode, r] of await both(F.twoArms(spec(8), 2))) {
      const cs = of(r, "cantilever");
      expect(cs, mode).toHaveLength(2);
      for (const c of cs) {
        expectArm(c, spec(8), false);
        expect(c.rootCenter[2]).toBeCloseTo(2, 3);
      }
      expect(cs.map((c) => Math.round(c.rootCenter[0])).sort((x, y) => x - y)).toEqual([-12, 12]);
    }
  });

  it("rising from the rim of a 2 mm box wall, outer face flush", async () => {
    for (const t of [2, 1.2])
      for (const [mode, r] of await both(F.rimArm(spec(8, t), 2))) expectOneArm(`${mode}, t ${t}`, r, spec(8, t), 20);
  });

  // A plain prism standing on a wall is reported with its form (fix round RC6c): a rib (L/b <= 0.5, or joined on
  // two or more faces), a spring finger (L/b >= 3 and L/t >= 5) or otherwise a plate standing on a wall. With no hook
  // there is no strain verdict: nothing louder than info is said about it as a snap, and the rib is still a rib.
  const quietPlain = (at: string, r: PartFeatures, form?: string) => {
    for (const c of of(r, "cantilever")) {
      expect(c.hook, at).toBeNull();
      if (form) expect(c.form, at).toBe(form);
      const loud = snapFindings(c, getMaterial("abs")!, getProcess("im"), undefined).filter((f) => f.ruleId?.startsWith("snap.") && f.severity !== "info");
      expect(loud.map((f) => f.title), at).toEqual([]);
    }
  };
  it("short ribs with no hook (len from h to 2 h): a plate standing on a wall at most, never a snap verdict", async () => {
    for (const base of [1.5, 2, 3, 5, 8])
      for (const [t, h, len] of [[2, 6, 6], [2, 6, 10], [1.5, 8, 8], [1.5, 8, 14], [1, 10, 10], [1, 10, 15]])
        for (const [mode, r] of await both(F.ribOnPlate(base, t, h, len))) {
          const at = `${mode}, base ${base}, rib ${t} x ${h} high x ${len}`;
          // One reading of the one prism: a rib, or a plate standing on a wall (whose review gives the rib reading too).
          expect(of(r, "cantilever").length + of(r, "rib").length, at).toBe(1);
          quietPlain(at, r, "plate");
        }
  }, 300_000);

  it("a plain finger is an arm with no hook: a spring finger from L/b 3, else a plate standing on a wall", async () => {
    for (const base of [1.5, 2, 3])
      for (const [b, t, L, form] of [[5, 1, 10, "plate"], [5, 1, 15, "spring-finger"], [6, 1.5, 12, "plate"]] as const) {
        for (const [mode, r] of await both(F.ribOnPlate(base, t, L, b))) {
          const at = `${mode}, base ${base}, finger ${b} x ${t} x ${L}`;
          const cs = of(r, "cantilever");
          expect(cs, at).toHaveLength(1);
          quietPlain(at, r, form);
          rel(cs[0].length, L, 0.05);
          rel(cs[0].width, b, 0.05);
          rel(cs[0].thicknessRoot, t, 0.03);
          expect(cs[0].rootCenter[2]).toBeCloseTo(base, 3);
        }
        for (const [mode, r] of await both(F.ribOnPlate(base, 1, 9, 5))) quietPlain(`${mode}, base ${base}`, r, "plate");
      }
  }, 300_000);

  it("a wide short lip with a hook (width 20, length 6) is an arm", async () => {
    for (const base of [1.5, 3, 6])
      for (const t of [0.8, 1.5]) {
        const a: F.ArmSpec = { L: 6, b: 20, t, H: Math.min(1.2, t), leadDeg: 30, returnDeg: 90 };
        for (const [mode, r] of await both(F.hookedArm(a, base))) expectOneArm(`${mode}, base ${base}, t ${t}`, r, a, base);
      }
  }, 180_000);

  it("no cantilever on a rib or a pin on a 2 mm plate", async () => {
    for (const [mode, r] of await both(F.ribOnPlate(2, 1.5, 8, 20))) {
      expect(of(r, "cantilever"), mode).toHaveLength(0);
      expect(of(r, "rib"), mode).toHaveLength(1);
    }
    for (const [mode, r] of await both(F.pinOnPlate(2))) {
      expect(of(r, "cantilever"), mode).toHaveLength(0);
      expect(of(r, "shaft"), mode).toHaveLength(1);
    }
  });
});

// Only a closed, consistently wound shell can enclose a void; an open shell's signed volume means nothing.
describe("voids come only from closed shells", () => {
  type V = [number, number, number];
  /** Faces of the box [lo, hi] as triangles, outward wound (or inward), leaving out the faces named in `open`. */
  function boxTris(lo: V, hi: V, inward = false, open: string[] = []): V[][] {
    const c = (i: number): V => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
    // Quads outward wound (counter-clockwise seen from outside).
    const quads: [string, number[]][] = [
      ["-z", [0, 2, 3, 1]], ["+z", [4, 5, 7, 6]], ["-y", [0, 1, 5, 4]], ["+y", [2, 6, 7, 3]], ["-x", [0, 4, 6, 2]], ["+x", [1, 3, 7, 5]],
    ];
    const out: V[][] = [];
    for (const [name, q] of quads) {
      if (open.includes(name)) continue;
      const [a, b, d, e] = q.map(c);
      for (const t of [[a, b, d], [a, d, e]] as V[][]) out.push(inward ? [t[0], t[2], t[1]] : t);
    }
    return out;
  }
  function soup(tris: V[][]): PartFeatures {
    const pos = new Float32Array(tris.flat(2));
    const idx = new Uint32Array(pos.length / 3).map((_, i) => i);
    return recognize(segmentMesh(pos, idx));
  }
  const body = () => boxTris([-15, -15, 0], [15, 15, 20]);
  const cavity = () => boxTris([-5, -5, 6], [5, 5, 14], true);
  // A cup open at the top, wound inward, beside the body: a stray open shell with negative volume.
  const cap = () => boxTris([30, -5, 0], [40, 5, 10], true, ["+z"]);

  // Since the mesh gate (fix round RC7) a mesh with an open shell is refused as a whole, with the count of open
  // edges, rather than analysed with the open shell left out.
  const refusedOpen = (tris: V[][], edges: number) => {
    let err: unknown = null;
    try {
      soup(tris);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(MeshDefectError);
    expect((err as MeshDefectError).defect).toBe("open");
    expect((err as MeshDefectError).count).toBe(edges);
  };
  it("an open cap wound inward next to a closed body: refused as open, never a void", () => {
    refusedOpen([...body(), ...cap()], 4);
  });

  it("a closed inner shell is still a void", () => {
    const v = of(soup([...body(), ...cavity()]), "void");
    expect(v).toHaveLength(1);
    rel(v[0].volume, 800, 0.001);
    expect(v[0].center).toEqual([0, 0, 10]);
  });

  it("with both: refused as open", () => {
    refusedOpen([...body(), ...cavity(), ...cap()], 4);
  });

  it("lone facets: refused as open", () => {
    const tris = boxTris([0, 0, 0], [10, 10, 10], true);
    refusedOpen(tris.map((t, i) => (i % 2 ? t : t.map((p) => [p[0] + 50 * i, p[1], p[2]] as V))), 30);
  });
});
