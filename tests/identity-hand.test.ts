// Plan 9.6, acceptance tests d, e and f: mirror images (opposite hand for chiral fixtures, identical for those
// with a mirror plane), scaled copies (unit errors 25.4 and 1/25.4 labelled, 1.37 not) and solids built with
// their faces split (identical, same Family hash).
import { beforeAll, describe, expect, it } from "vitest";
import { draw, makeBox, makeCylinder, type Shape3D } from "replicad";
import { initKernel } from "./fixtures/parts";
import { buildFixture, makeFixtures, FAMILIES } from "../src/identity/fixtures";
import { bodyOfSolid } from "../src/identity/solid";
import { compare } from "../src/identity/compare";
import { ShapeIndex } from "../src/identity/lookup";
import { moved, randomMotion } from "../src/identity/testkit";
import { rng } from "../src/identity/hash";

const FULL = process.env.IDENTITY_FULL === "1";
const SEED = Number(process.env.IDENTITY_SEED ?? 97);
const COUNT = FULL ? 200 : 40;

describe(`identity: hand, scale and split faces (seed ${SEED})`, () => {
  beforeAll(initKernel);

  it(`d. mirror images: opposite hand when chiral, identical with a mirror plane (${COUNT} fixtures)`, () => {
    const r = rng(SEED * 17 + 3);
    const planes = ["XY", "YZ", "XZ"] as const;
    const wrong: string[] = [];
    const tally: Record<string, number> = {};
    makeFixtures(COUNT, SEED).forEach((f, i) => {
      const shape = buildFixture(f);
      const a = bodyOfSolid(shape);
      const b = bodyOfSolid(moved(shape.clone().mirror(planes[i % 3]), randomMotion(r)));
      const c = compare(a, b, { faces: false });
      const want = f.chiral ? "opposite-hand" : "identical";
      tally[`${f.chiral ? "chiral" : "symmetric"} -> ${c.verdict}`] = (tally[`${f.chiral ? "chiral" : "symmetric"} -> ${c.verdict}`] ?? 0) + 1;
      if (c.verdict !== want) wrong.push(`${f.id}: ${c.verdict}, expected ${want} (${c.reason})`);
    });
    console.log(`d. mirror, seed ${SEED}: ${JSON.stringify(tally)}${wrong.length ? "\n  " + wrong.join("\n  ") : ""}`);
    expect(wrong).toEqual([]);
  }, FULL ? 1_800_000 : 120_000);

  it("e. scaled copies: 25.4 and 1/25.4 labelled as unit errors, 1.37 scaled without a label", () => {
    // Default: one fixture per family; full: every fixture.
    const fixtures = makeFixtures(FULL ? COUNT : FAMILIES.length, SEED);
    const r = rng(SEED * 13 + 1);
    const wrong: string[] = [];
    let n = 0, worstScale = 0;
    const index = new ShapeIndex();
    const bodies = fixtures.map((f) => bodyOfSolid(buildFixture(f)));
    fixtures.forEach((f, i) => index.add(f.id, bodies[i].key));
    fixtures.forEach((f, i) => {
      const shape = buildFixture(f);
      for (const s of [25.4, 1 / 25.4, 1.37]) {
        const b = bodyOfSolid(moved(shape.clone().scale(s, [0, 0, 0]), randomMotion(r)));
        n++;
        // The scaled copy is found by its scale-free invariants
        if (!index.candidatesAtAnyScale(b.key).some((c) => c.id === f.id)) wrong.push(`${f.id} x${s.toFixed(4)}: not found at any scale`);
        if (index.candidates(b.key).some((c) => c.id === f.id)) wrong.push(`${f.id} x${s.toFixed(4)}: found at the same size`);
        const c = compare(bodies[i], b, { faces: false });
        worstScale = Math.max(worstScale, Math.abs(c.scale / s - 1));
        const label = s === 1.37 ? null : s > 1 ? "x25.4" : "x1/25.4";
        if (c.verdict !== "scaled") wrong.push(`${f.id} x${s.toFixed(4)}: ${c.verdict} (${c.reason})`);
        else if (label === null ? c.unitError !== null : !c.unitError?.startsWith(label + ":")) wrong.push(`${f.id} x${s.toFixed(4)}: unit label ${c.unitError}`);
      }
    });
    console.log(`e. scale, seed ${SEED}: ${n} scaled copies; wrong ${wrong.length}; largest relative error of the scale ${worstScale.toExponential(2)}${wrong.length ? "\n  " + wrong.join("\n  ") : ""}`);
    expect(wrong).toEqual([]);
  }, FULL ? 1_800_000 : 120_000);

  it("f. split faces: one revolve vs two fused halves, one box vs two fused boxes", () => {
    const r = rng(SEED * 101 + 7);
    const u = (a: number, b: number) => Math.round((a + (b - a) * r()) * 10) / 10;
    const wrong: string[] = [];
    let n = 0;
    const check = (name: string, whole: Shape3D, split: Shape3D) => {
      n++;
      if (split.faces.length <= whole.faces.length) wrong.push(`${name}: the split solid has no extra faces (${split.faces.length} vs ${whole.faces.length})`);
      const a = bodyOfSolid(whole), b = bodyOfSolid(moved(split, randomMotion(r)));
      const c = compare(a, b, { faces: false });
      if (c.verdict !== "identical") wrong.push(`${name}: ${c.verdict} (${c.reason})`);
      if (a.key.family !== b.key.family) wrong.push(`${name}: Family ${a.key.family} vs ${b.key.family}`);
    };
    for (let k = 0; k < (FULL ? 20 : 5); k++) {
      const R = u(5, 40), H = u(10, 80);
      const profile = () => draw([0, 0]).hLine(R).vLine(H).hLine(-R).close().sketchOnPlane("XZ");
      const whole = profile().revolve([0, 0, 1]) as Shape3D;
      const half1 = profile().revolve([0, 0, 1], { angle: 180 }) as Shape3D;
      const half2 = (profile().revolve([0, 0, 1], { angle: 180 }) as Shape3D).rotate(180, [0, 0, 0], [0, 0, 1]);
      check(`cylinder R${R} H${H}`, whole, half1.fuse(half2, { simplify: false }));
      const L = u(40, 120), W = u(20, 60), T = u(3, 12), cut = u(0.3, 0.7) * L;
      const plate = makeBox([0, 0, 0], [L, W, T]);
      const split = makeBox([0, 0, 0], [cut, W, T]).fuse(makeBox([cut, 0, 0], [L, W, T]), { simplify: false });
      check(`plate ${L}x${W}x${T} split at ${cut.toFixed(1)}`, plate, split);
      // A plate with a hole whose cylinder is split as well
      const d = u(3, 8), hx = u(0.2, 0.8) * L;
      check(`plate with hole`, plate.clone().cut(makeCylinder(d / 2, T + 2, [hx, W / 2, -1])), split.clone().cut(makeCylinder(d / 2, T + 2, [hx, W / 2, -1]), { simplify: false }));
    }
    console.log(`f. split faces, seed ${SEED}: ${n} pairs; wrong ${wrong.length}${wrong.length ? "\n  " + wrong.join("\n  ") : ""}`);
    expect(wrong).toEqual([]);
  }, FULL ? 1_800_000 : 120_000);
});
