// Plan 9.6, assembly key: a pure function of (child key, placement), independent of the order of the children
// and of the pose of the whole assembly, with counts per distinct child. Tested on solids placed by the
// kernel themselves (keys of the placed solids, identity placements) against keys of the unplaced solids
// with their placements.
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { buildFixture, makeFixtures } from "../src/identity/fixtures";
import { shapeKeyOfSolid } from "../src/identity/solid";
import { shapeKeyOfMesh } from "../src/identity/body";
import { assemblyKey, compareAssemblies, sameAssembly, type AssemblyChild, type Placement } from "../src/identity/assembly";
import { axisAngle, apply3, mul3, I3 } from "../src/identity/linalg";
import { moved, randomMotion, stlLike, type Motion } from "../src/identity/testkit";
import { rng } from "../src/identity/hash";
import type { Vec3 } from "../src/review/types";

const SEED = Number(process.env.IDENTITY_SEED ?? 97);

const placementOf = (m: Motion): Placement => {
  const l = Math.hypot(...m.axis);
  return { rotation: axisAngle([m.axis[0] / l, m.axis[1] / l, m.axis[2] / l], (m.angle * Math.PI) / 180), translation: m.translation };
};
/** g after p: world = g(p(x)) */
const compose = (g: Placement, p: Placement): Placement => {
  const t = apply3(g.rotation, p.translation);
  return { rotation: mul3(g.rotation, p.rotation), translation: [t[0] + g.translation[0], t[1] + g.translation[1], t[2] + g.translation[2]] as Vec3 };
};

describe(`identity: assembly key (seed ${SEED})`, () => {
  beforeAll(initKernel);

  it("is independent of child order and assembly pose, counts distinct children, and sees a moved child", () => {
    const fx = makeFixtures(13, SEED);
    const plate = fx.find((f) => f.family === "plate")!, shaft = fx.find((f) => f.family === "shaft")!, boss = fx.find((f) => f.family === "boss")!;
    const r = rng(SEED * 211 + 1);
    // Plate, four identical shafts and a boss, each at its own placement
    const parts = [
      { f: plate, m: randomMotion(r) },
      ...[0, 1, 2, 3].map(() => ({ f: shaft, m: randomMotion(r) })),
      { f: boss, m: randomMotion(r) },
    ];
    const shapes = new Map([plate, shaft, boss].map((f) => [f.id, buildFixture(f)]));
    const keys = new Map([plate, shaft, boss].map((f) => [f.id, shapeKeyOfSolid(shapes.get(f.id)!)]));
    const children: AssemblyChild[] = parts.map((p) => ({ key: keys.get(p.f.id)!, placement: placementOf(p.m) }));
    const k0 = assemblyKey(children);
    expect(k0.count).toBe(6);
    expect(k0.parts.map((p) => p.count).sort()).toEqual([1, 1, 4]);

    // Order
    const order = [3, 0, 5, 1, 4, 2];
    const k1 = assemblyKey(order.map((i) => children[i]));
    expect(k1.hash).toBe(k0.hash);

    // Pose of the whole assembly
    const g = placementOf(randomMotion(r));
    const k2 = assemblyKey(children.map((c) => ({ key: c.key, placement: compose(g, c.placement) })));
    expect(sameAssembly(k0, k2)).toBe(true);

    // Self-placed: the kernel moves each solid, its key is taken in place, placement identity
    const identity: Placement = { rotation: I3(), translation: [0, 0, 0] };
    const placed = parts.map((p) => ({ key: shapeKeyOfSolid(moved(shapes.get(p.f.id)!, p.m)), placement: identity }));
    const k3 = assemblyKey(placed);
    expect(sameAssembly(k0, k3)).toBe(true);
    expect(k3.parts.map((p) => p.count).sort()).toEqual([1, 1, 4]);

    // One shaft moved by 1 mm: a different assembly
    const shifted = children.map((c, i) => (i === 2 ? { key: c.key, placement: { ...c.placement, translation: [c.placement.translation[0] + 1, c.placement.translation[1], c.placement.translation[2]] as Vec3 } } : c));
    const k4 = assemblyKey(shifted);
    expect(sameAssembly(k0, k4)).toBe(false);
    expect(k4.hash).not.toBe(k0.hash);

    // One shaft replaced by the boss: different counts
    const swapped = children.map((c, i) => (i === 2 ? { key: keys.get(boss.id)!, placement: c.placement } : c));
    const k5 = assemblyKey(swapped);
    expect(sameAssembly(k0, k5)).toBe(false);
    console.log(
      `assembly key, seed ${SEED}: order -> same hash ${k1.hash === k0.hash}; moved as a whole -> same ${sameAssembly(k0, k2)}, same hash ${k2.hash === k0.hash}; ` +
        `self-placed -> same ${sameAssembly(k0, k3)}, same hash ${k3.hash === k0.hash}; one child moved 1 mm -> same ${sameAssembly(k0, k4)}`,
    );
  }, 300_000);

  it("R9: placements of mesh children are compared within the children's resolution, and the result says so", () => {
    const fx = makeFixtures(13, SEED);
    const plate = fx.find((f) => f.family === "plate")!, shaft = fx.find((f) => f.family === "shaft")!;
    const r = rng(SEED * 223 + 5);
    const parts = [{ f: plate, m: randomMotion(r) }, { f: shaft, m: randomMotion(r) }, { f: shaft, m: randomMotion(r) }];
    const shapes = new Map([plate, shaft].map((f) => [f.id, buildFixture(f)]));
    const identity: Placement = { rotation: I3(), translation: [0, 0, 0] };
    // Keys from STL meshes at 0.05 mm: unplaced meshes with placements, against meshes of the placed solids
    const unplaced = new Map([plate, shaft].map((f) => [f.id, shapeKeyOfMesh(stlLike(shapes.get(f.id)!, 0.05))]));
    const k0 = assemblyKey(parts.map((p) => ({ key: unplaced.get(p.f.id)!, placement: placementOf(p.m) })));
    const k1 = assemblyKey(parts.map((p) => ({ key: shapeKeyOfMesh(stlLike(moved(shapes.get(p.f.id)!, p.m), 0.05)), placement: identity })));
    const c = compareAssemblies(k0, k1);
    console.log(`R9 mesh children: ${c.same}; ${c.reason}; hashes equal ${k0.hash === k1.hash}`);
    expect(c.same).toBe(true);
    expect(c.lengthTolerance).toBeGreaterThan(1e-3);
    expect(c.reason).toMatch(/children's resolutions/);
    // a child moved by 1 mm is still seen
    const shifted = parts.map((p, i) => ({ key: unplaced.get(p.f.id)!, placement: i === 1 ? { ...placementOf(p.m), translation: placementOf(p.m).translation.map((x, k) => x + (k === 0 ? 1 : 0)) as Vec3 } : placementOf(p.m) }));
    expect(compareAssemblies(k0, assemblyKey(shifted)).same).toBe(false);
  }, 300_000);

  it("R9: the hash finds exact repeats only: a move of 0.8 micrometres across a rounding boundary changes it, the comparison does not", () => {
    const fx = makeFixtures(13, SEED);
    const plate = fx.find((f) => f.family === "plate")!, shaft = fx.find((f) => f.family === "shaft")!;
    const kp = shapeKeyOfSolid(buildFixture(plate)), ks = shapeKeyOfSolid(buildFixture(shaft));
    const identity: Placement = { rotation: I3(), translation: [0, 0, 0] };
    // Place the shaft along x so that the centroid distance lies 0.4 micrometres below a rounding boundary
    const q = 0.01;
    const at = (dx: number): AssemblyChild[] => [
      { key: kp, placement: identity },
      { key: ks, placement: { rotation: I3(), translation: [kp.centroid[0] - ks.centroid[0] + dx, kp.centroid[1] - ks.centroid[1], kp.centroid[2] - ks.centroid[2]] } },
    ];
    const base = 200 + 0.5 * q - 4e-4;
    const a = assemblyKey(at(base)), b = assemblyKey(at(base + 8e-4));
    const c = compareAssemblies(a, b);
    console.log(`R9 hash at a rounding boundary: hashes equal ${a.hash === b.hash}; ${c.same}: ${c.reason}`);
    expect(a.hash).not.toBe(b.hash);
    expect(c.same).toBe(true);
  }, 300_000);
});
