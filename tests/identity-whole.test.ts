// Follow-up round, R12 to R14: a change over the whole surface (a thickness or a diameter that changed) is reported
// as a bracket: at least L from the placement-free widths (true for every placement), at most U with all of the
// surface fitted, one number where they meet; and the sentence names the placement-free quantities that changed.
import { beforeAll, describe, expect, it } from "vitest";
import { makeBox, makeCylinder, type Shape3D } from "replicad";
import { initKernel } from "./fixtures/parts";
import { bodyOfSolid } from "../src/identity/solid";
import { compare, placementFree, widthsOf, type Comparison } from "../src/identity/compare";
import { buildFixture, makeFixtures, sizeVariant } from "../src/identity/fixtures";
import { widths } from "../src/identity/hull";
import { moved, randomMotion } from "../src/identity/testkit";
import { rng } from "../src/identity/hash";

const SEED = Number(process.env.IDENTITY_SEED ?? 97);
/** The rigour check runs 200 comparisons, most of them changed or different (the costliest kind). */
const TIMEOUT = 1_200_000;

const cylZ = (r: number, h: number, x: number, y: number, z0: number) => makeCylinder(r, h, [x, y, z0], [0, 0, 1]);
/** Plate 40 x 30 of thickness t grown downward from the top face at z = 6, two through holes and a blind hole 3 deep from the top. */
const plate = (t: number): Shape3D =>
  makeBox([0, 0, 6 - t], [40, 30, 6])
    .cut(cylZ(3, t + 2, 9, 8, 5 - t))
    .cut(cylZ(2, t + 2, 31, 21, 5 - t))
    .cut(cylZ(2.5, 4, 22, 11, 3));
const sheet = (t: number): Shape3D => makeBox([0, 0, 0], [300, 200, t]).cut(cylZ(6, t + 2, 70, 45, -1));
const rod = (d: number, l: number): Shape3D => makeCylinder(d / 2, l, [0, 0, 0], [0, 0, 1]);

const row = (name: string, c: Comparison) => {
  const d = c.difference;
  const L = d?.lower ?? NaN, U = d?.upper ?? NaN;
  return `${name.padEnd(34)} ${c.verdict.padEnd(9)} L ${Number.isFinite(L) ? L.toFixed(4) : "-"}  U ${U != null && Number.isFinite(U) ? U.toFixed(4) : "-"}  tol ${c.tolerance.toFixed(4)}  [${d?.bound} ${d?.value.toFixed(4)}]\n    ${c.reason}`;
};

describe(`identity: changes over the whole surface (seed ${SEED})`, () => {
  beforeAll(initKernel);

  it("hull widths are exact: box, prism, and a tetrahedron whose smallest width lies between two edges", () => {
    const box = new Float64Array([0, 0, 0, 4, 0, 0, 0, 3, 0, 4, 3, 0, 0, 0, 2, 4, 0, 2, 0, 3, 2, 4, 3, 2, 1, 1, 1]);
    const wb = widths(box, 1e-12);
    expect(wb.minWidth).toBeCloseTo(2, 12);
    expect(wb.diameter.lo).toBeCloseTo(Math.hypot(4, 3, 2), 12);
    // regular tetrahedron with edge 2 sqrt 2: smallest width between opposite edges, 2 (its faces give 8/sqrt 6 = 3.27)
    const tet = new Float64Array([1, 1, 1, 1, -1, -1, -1, 1, -1, -1, -1, 1]);
    const wt = widths(tet, 1e-12);
    expect(wt.minWidth).toBeCloseTo(2, 12);
    expect(wt.hullVertices).toBe(4);
  });

  it("R12 to R14: plate thicker, sheet thicker, rod thicker and longer, and a case where no bound informs", () => {
    const r = rng(SEED * 71 + 1);
    const mv = (s: Shape3D) => moved(s, randomMotion(r));
    const rows: string[] = [];
    const wrong: string[] = [];
    const bracket = (name: string, a: Shape3D, b: Shape3D, hand: number) => {
      const c = compare(bodyOfSolid(a), bodyOfSolid(mv(b)), { faces: false });
      rows.push(row(name, c));
      const d = c.difference!;
      if (c.verdict !== "changed") wrong.push(`${name}: ${c.verdict}`);
      if (!(d.lower! <= hand + 1e-9)) wrong.push(`${name}: lower bound ${d.lower} above the hand value ${hand}`);
      // L has the two accuracies subtracted, so it sits up to a tolerance (plus the meshes' own shortfall of width)
      // below the hand value; the one number reported must be within the tolerance of it
      if (d.bound !== "between" || d.upper == null) wrong.push(`${name}: not a bracket (${d.bound})`);
      if (Math.abs(d.value - hand) > c.tolerance) wrong.push(`${name}: reported ${d.bound} ${d.value}, hand value ${hand}`);
      return c;
    };
    const p65 = bracket("plate 6 -> 6.5 thick", plate(6), plate(6.5), 0.25);
    expect(p65.reason).toMatch(/smallest width 6\.000 → 6\.500 mm/);
    bracket("plate 6 -> 6.05 thick", plate(6), plate(6.05), 0.025);
    bracket("sheet 1 -> 1.1 thick", sheet(1), sheet(1.1), 0.05);
    bracket("rod d3 -> d3.1 (200 long)", rod(3, 200), rod(3.1, 200), 0.05);
    // Longer rod: the change is at one end, and the majority settles the alignment. The sentence gives the measured
    // 0.3 at the end face; the bound from the diameters, 0.15, is also true (the minimax over all placements).
    const long = compare(bodyOfSolid(rod(3, 200)), bodyOfSolid(mv(rod(3, 200.3))), { faces: false });
    rows.push(row("rod 200 -> 200.3 long", long));
    expect(long.difference!.bound).toBe("measured");
    expect(long.difference!.value).toBeCloseTo(0.3, 2);
    const handLong = (Math.hypot(200.3, 3) - Math.hypot(200, 3)) / 2; // half the change of the diameter, 0.14998
    expect(long.difference!.lower!).toBeGreaterThanOrEqual(handLong - long.tolerance - 1e-9);
    expect(long.difference!.lower!).toBeLessThanOrEqual(handLong + 1e-9);
    // A pocket 1 mm deep over most of the top: widths, diameter unchanged, a third of the surface off: no lower
    // bound above the tolerance, so the size is not determined, with U as "at most".
    const pocket = compare(bodyOfSolid(plate(6)), bodyOfSolid(mv(plate(6).cut(makeBox([2, 2, 5], [38, 28, 7])))), { faces: false });
    rows.push(row("plate with a wide pocket", pocket));
    if (pocket.difference!.bound !== "at most" || !/not determined/.test(pocket.reason)) wrong.push(`pocket: ${pocket.difference!.bound}: ${pocket.reason}`);
    console.log(`R12-R14 cases:\n${rows.join("\n")}`);
    const w = widthsOf(bodyOfSolid(plate(6)));
    console.log(`hull of the plate: ${w.hullVertices} vertices, ${w.hullEdges} edges, ${w.ms.toFixed(1)} ms`);
    expect(wrong, wrong.join("\n")).toEqual([]);
  }, TIMEOUT);

  it("R12 rigour: on 200 pairs the lower bound is never above the largest distance at any placement tried", () => {
    const r = rng(SEED * 73 + 2);
    const fx = makeFixtures(26, SEED);
    const bodies = fx.map((f) => bodyOfSolid(buildFixture(f)));
    const variants = fx.map((f, i) => bodyOfSolid(buildFixture(sizeVariant(f, SEED + i))));
    // the cost of the hull step on every fixture's confirmation surface: report the largest
    const hulls = [...bodies, ...variants].map((b, n) => ({ n, w: widthsOf(b), vertices: b.surface.P.length / 3 }));
    const big = hulls.reduce((m, h) => (h.vertices > m.vertices ? h : m));
    const slow = hulls.reduce((m, h) => (h.w.ms > m.w.ms ? h : m));
    const say = (h: (typeof hulls)[number]) => `${fx[h.n % fx.length].id}: ${h.vertices} surface vertices, ${h.w.hullVertices} hull vertices, ${h.w.hullEdges} hull edges, ${h.w.ms.toFixed(0)} ms${h.w.skipped ? ` (skipped: ${h.w.skipped})` : ""}`;
    console.log(`hull cost: largest surface ${say(big)}; slowest ${say(slow)}`);
    const bad: string[] = [];
    let informative = 0;
    for (let k = 0; k < 200; k++) {
      const i = Math.floor(r() * fx.length);
      // half the pairs a part against its own size variant (bounds that bite), half against another part
      const j = k % 2 === 0 ? i : Math.floor(r() * fx.length);
      const a = bodies[i], b = k % 2 === 0 ? variants[i] : bodies[j];
      const c = compare(a, b, { faces: false });
      const L = placementFree(a, b).lower;
      if (L > c.tolerance) informative++;
      // distances at rigid placements (a scaled verdict measures at another scale, not a placement)
      const tried = c.verdict === "scaled" ? [c.difference?.upper ?? Infinity] : [c.maxDistance, c.difference?.upper ?? Infinity];
      for (const t of tried) if (Number.isFinite(t) && L > t + 1e-12) bad.push(`${fx[i].id} / ${k % 2 === 0 ? "variant" : fx[j].id}: L ${L} above ${t} (${c.verdict})`);
    }
    console.log(`R12 rigour: 200 pairs, L above the tolerance in ${informative}, L above a measured distance in ${bad.length}${bad.length ? "\n" + bad.join("\n") : ""}`);
    expect(bad).toEqual([]);
  }, TIMEOUT);
});
