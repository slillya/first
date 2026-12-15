// Fix round, R1: a moved copy is always the same part, also for thin sheets and slender rods, where the
// principal moments leave four sign choices that the coarse distance field cannot separate (its cell is
// thicker than the part). Every sign choice and the pose as given are refined and the surfaces decide.
import { beforeAll, describe, expect, it } from "vitest";
import { makeBox, makeCylinder, type Shape3D } from "replicad";
import { initKernel } from "./fixtures/parts";
import { bodyOfSolid } from "../src/identity/solid";
import { bodyOfMesh } from "../src/identity/body";
import { compare, type Comparison } from "../src/identity/compare";
import { moved, randomMotion, stlLike } from "../src/identity/testkit";
import { rng } from "../src/identity/hash";

const SEED = Number(process.env.IDENTITY_SEED ?? 97);
const TIMEOUT = 300_000;

/** A sheet L x W x T with 1 to 3 through holes, none on a symmetry line of the outline. */
function sheet(L: number, W: number, T: number, holes: number): Shape3D {
  const spots: [number, number, number][] = [
    [0.23, 0.21, 3],
    [0.68, 0.63, 2],
    [0.41, 0.77, 4.5],
  ];
  let s: Shape3D = makeBox([0, 0, 0], [L, W, T]);
  for (const [u, v, r] of spots.slice(0, holes)) s = s.cut(makeCylinder(r, T + 2, [u * L, v * W, -1], [0, 0, 1]));
  return s;
}

const short = (c: Comparison) => `${c.verdict}${c.verdict === "scaled" ? ` s=${c.scale.toPrecision(6)}` : ""} max=${c.maxDistance.toPrecision(3)} tol=${c.tolerance.toPrecision(3)}`;

describe(`identity: thin sheets and slender rods (seed ${SEED})`, () => {
  beforeAll(initKernel);

  it("R1 test 1: sheets x (6 rigid motions, mirror, STL chords, scales): all the same part, or scaled", () => {
    const r = rng(SEED * 13 + 1);
    const rows: string[] = [];
    const wrong: string[] = [];
    for (const [L, W, T] of [[100, 60, 0.5], [100, 60, 1], [100, 60, 2], [200, 100, 1.5]] as const)
      for (let holes = 1; holes <= 3; holes++) {
        const shape = sheet(L, W, T, holes);
        const a = bodyOfSolid(shape);
        const name = `${L}x${W}x${T} ${holes} hole(s)`;
        const cells: string[] = [];
        const check = (what: string, c: Comparison, ok: boolean) => {
          cells.push(`${what}:${ok ? "ok" : short(c)}`);
          if (!ok) wrong.push(`${name} ${what}: ${short(c)} (${c.reason})`);
        };
        for (let k = 0; k < 6; k++) {
          const c = compare(a, bodyOfSolid(moved(shape, randomMotion(r))), { faces: false });
          check(`move${k}`, c, c.verdict === "identical");
        }
        {
          // A flat plate is symmetric about its mid-plane, so its mirror image is a moved copy of itself.
          const c = compare(a, bodyOfSolid(moved(shape.clone().mirror("YZ"), randomMotion(r))), { faces: false });
          check("mirror", c, c.verdict === "identical");
        }
        for (const chord of [0.01, 0.05, 0.2]) {
          const c = compare(a, bodyOfMesh(stlLike(moved(shape, randomMotion(r)), chord)), { faces: false });
          check(`stl${chord}`, c, c.verdict === "same-within-tolerance");
        }
        for (const [label, s] of [["x2", 2], ["x25.4", 25.4], ["x1/25.4", 1 / 25.4]] as const) {
          const c = compare(a, bodyOfSolid(moved(shape.clone().scale(s, [0, 0, 0]), randomMotion(r))), { faces: false });
          const unitOk = s === 2 ? c.unitError === null : c.unitError !== null;
          check(label, c, c.verdict === "scaled" && Math.abs(c.scale / s - 1) < 1e-5 && unitOk);
        }
        rows.push(`${name.padEnd(22)} ${cells.join(" ")}`);
      }
    console.log(`R1 test 1 (sheets):\n${rows.join("\n")}`);
    expect(wrong, wrong.join("\n")).toEqual([]);
  }, TIMEOUT);

  it("R1 test 2: 200 seeded thin plates and long rods (aspect up to 400:1, off-centre features), moved: none changed", () => {
    const r = rng(SEED * 29 + 5);
    const tally: Record<string, number> = {};
    const notSame: string[] = [];
    const rows: string[] = [];
    for (let i = 0; i < 200; i++) {
      const plate = i % 2 === 0;
      const L = 20 + 380 * r();
      // aspect from 10:1 to 400:1, spread evenly in log
      const aspect = Math.exp(Math.log(10) + (Math.log(400) - Math.log(10)) * r());
      let shape: Shape3D;
      let desc: string;
      const features = 1 + Math.floor(3 * r());
      if (plate) {
        const W = L * (0.3 + 0.6 * r());
        const T = L / aspect;
        shape = makeBox([0, 0, 0], [L, W, T]);
        for (let k = 0; k < features; k++) {
          const rad = Math.min(L, W) * (0.02 + 0.06 * r());
          // off-centre: keep away from the mid-lines and the edges
          const u = (r() < 0.5 ? 0.1 + 0.3 * r() : 0.6 + 0.3 * r()), v = (r() < 0.5 ? 0.12 + 0.28 * r() : 0.6 + 0.28 * r());
          shape = shape.cut(makeCylinder(rad, T + 2, [u * L, v * W, -1], [0, 0, 1]));
        }
        desc = `plate ${L.toFixed(1)}x${W.toFixed(1)}x${T.toFixed(3)}`;
      } else {
        const round = r() < 0.5;
        const d = L / aspect;
        if (round) shape = makeCylinder(d / 2, L, [0, 0, 0], [0, 0, 1]);
        else shape = makeBox([-d / 2, -0.35 * d, 0], [d / 2, 0.35 * d, L]);
        for (let k = 0; k < features; k++) {
          // cross holes at off-centre stations along the rod, in random directions across it
          const z = L * (r() < 0.5 ? 0.08 + 0.3 * r() : 0.62 + 0.3 * r());
          const ang = round ? 2 * Math.PI * r() : (r() < 0.5 ? 0 : Math.PI / 2);
          const rad = 0.2 * d * (0.5 + r());
          const dir: [number, number, number] = [Math.cos(ang), Math.sin(ang), 0];
          shape = shape.cut(makeCylinder(rad, 3 * d, [-1.5 * d * dir[0], -1.5 * d * dir[1], z], dir));
        }
        desc = `${round ? "round" : "flat"} rod ${L.toFixed(1)} x ${d.toFixed(3)}`;
      }
      const a = bodyOfSolid(shape);
      const c = compare(a, bodyOfSolid(moved(shape, randomMotion(r))), { faces: false });
      tally[c.verdict] = (tally[c.verdict] ?? 0) + 1;
      if (c.verdict !== "identical") notSame.push(`${i} ${desc} aspect ${aspect.toFixed(0)}:1, ${features} feature(s): ${short(c)} (${c.reason})`);
      if (i < 6) rows.push(`${i} ${desc}: ${short(c)}`);
    }
    console.log(`R1 test 2: verdicts ${JSON.stringify(tally)}\n${rows.join("\n")}${notSame.length ? `\nnot identical:\n${notSame.join("\n")}` : ""}`);
    expect(tally.changed ?? 0).toBe(0);
    expect(notSame, notSame.join("\n")).toEqual([]);
  }, TIMEOUT);
});
