// Fix round, R6 and R7: valid curved solids are keyed at any size (a revolved torus, a loft and three others at
// scales 0.001 to 1000, each moved copy identical), and a small uniform scale is "scaled" whenever it explains
// the difference, never "changed".
import { beforeAll, describe, expect, it } from "vitest";
import { draw, drawCircle, makeBox, makeCylinder, makeEllipsoid, type Shape3D } from "replicad";
import { initKernel } from "./fixtures/parts";
import { bodyOfSolid } from "../src/identity/solid";
import { compare } from "../src/identity/compare";
import { buildFixture, makeFixtures } from "../src/identity/fixtures";
import { moved, randomMotion, type Motion } from "../src/identity/testkit";
import { rng } from "../src/identity/hash";

const SEED = Number(process.env.IDENTITY_SEED ?? 97);
const TIMEOUT = 300_000;

/* eslint-disable @typescript-eslint/no-explicit-any */
const CURVED: { name: string; build: () => Shape3D }[] = [
  // a ring revolved from a circle (tube radius 6, centre radius 25) about the z axis
  { name: "revolved torus", build: () => (drawCircle(6).translate(25, 0).sketchOnPlane("XZ") as any).revolve([0, 0, 1]) as Shape3D },
  {
    // a rectangle 24 x 16 lofted to a circle of radius 7 at 30 mm, with an off-axis hole
    name: "loft",
    build: () => {
      const base = draw([-12, -8]).lineTo([12, -8]).lineTo([12, 8]).lineTo([-12, 8]).close().sketchOnPlane("XY", 0) as any;
      const top = drawCircle(7).sketchOnPlane("XY", 30) as any;
      return (base.loftWith(top) as Shape3D).cut(makeCylinder(1.5, 50, [4, 2, -10], [0, 0, 1]));
    },
  },
  {
    // a cone frustum with a bore, revolved from its profile
    name: "revolved cone",
    build: () => (draw([3, 0]).lineTo([18, 0]).lineTo([7, 26]).lineTo([3, 26]).close().sketchOnPlane("XZ") as any).revolve([0, 0, 1]) as Shape3D,
  },
  { name: "ellipsoid with hole", build: () => makeEllipsoid(22, 13, 9).cut(makeCylinder(2.5, 40, [5, 0, -20], [0, 0, 1])) },
  { name: "filleted box", build: () => makeBox([0, 0, 0], [30, 20, 12]).fillet(3).cut(makeCylinder(3, 20, [8, 6, -4], [0, 0, 1])) },
];
/* eslint-enable @typescript-eslint/no-explicit-any */

const SCALES: [string, number][] = [["0.001", 0.001], ["1/25.4", 1 / 25.4], ["1", 1], ["25.4", 25.4], ["1000", 1000]];

/** A motion whose translation is scaled with the part (a part read in the wrong unit is placed in it too). */
const scaledMotion = (m: Motion, s: number): Motion => ({ ...m, translation: m.translation.map((x) => x * s) as Motion["translation"] });

describe(`identity: sizes and small scales (seed ${SEED})`, () => {
  beforeAll(initKernel);

  it("R6: torus, loft and three other curved solids at scales 0.001 to 1000 are keyed, and each moved copy is identical", () => {
    const r = rng(SEED * 41 + 3);
    const rows: string[] = [];
    const wrong: string[] = [];
    for (const part of CURVED)
      for (const [label, s] of SCALES) {
        const shape = s === 1 ? part.build() : part.build().scale(s, [0, 0, 0]);
        let cell: string;
        try {
          const a = bodyOfSolid(shape);
          const c = compare(a, bodyOfSolid(moved(shape, scaledMotion(randomMotion(r), s))), { faces: false });
          cell = `${c.verdict} (max ${c.maxDistance.toPrecision(2)}, tol ${c.tolerance.toPrecision(2)})`;
          if (c.verdict !== "identical") wrong.push(`${part.name} x${label}: ${c.verdict} (${c.reason})`);
        } catch (e) {
          cell = `refused: ${e instanceof Error ? e.message : String(e)}`;
          wrong.push(`${part.name} x${label}: ${cell}`);
        }
        rows.push(`${part.name.padEnd(20)} x${label.padEnd(7)} ${cell}`);
      }
    console.log(`R6 (curved solids at five sizes):\n${rows.join("\n")}`);
    expect(wrong, wrong.join("\n")).toEqual([]);
  }, TIMEOUT);

  // Exact keys see a scale the surfaces cannot: below the tolerance an exact copy at s = 1.00002 is "scaled" too (its
  // keys differ as the scale predicts), never "changed"; without a visible scale "identical" is also accepted.
  it("R7: exact solids at s = 1.0005, 1.001, 1.005, 1.02, 0.999 (and 1.00002) are scaled (s within 1e-5) where |s-1| rmax exceeds the tolerance, never changed", () => {
    const r = rng(SEED * 43 + 7);
    const rows: string[] = [];
    const wrong: string[] = [];
    const fixtures = makeFixtures(10, SEED);
    for (const f of fixtures) {
      const shape = buildFixture(f);
      const a = bodyOfSolid(shape);
      for (const s of [1.0005, 1.001, 1.005, 1.02, 0.999, 1.00002]) {
        const c = compare(a, bodyOfSolid(moved(shape.clone().scale(s, [0, 0, 0]), randomMotion(r))), { faces: false });
        const visible = Math.abs(s - 1) * a.key.rmax > c.tolerance;
        const ok = c.verdict === "scaled" ? Math.abs(c.scale - s) <= 1e-5 : !visible && c.verdict === "identical";
        rows.push(`${f.id.padEnd(16)} s=${s} |s-1|rmax=${(Math.abs(s - 1) * a.key.rmax).toPrecision(3)} tol=${c.tolerance.toPrecision(3)} -> ${c.verdict}${c.verdict === "scaled" ? ` ${c.scale.toPrecision(8)}` : ""}${ok ? "" : "  WRONG"}`);
        if (!ok) wrong.push(`${f.id} s=${s}: ${c.verdict} (${c.reason})`);
      }
    }
    console.log(`R7 (small uniform scales):\n${rows.join("\n")}`);
    expect(wrong, wrong.join("\n")).toEqual([]);
  }, TIMEOUT);
});
