// Fix round, R2 and R5: the verdict words. "identical" only for two exact solids whose exact keys agree (a true
// difference of 0); "same-within-tolerance" with a resolution that is never smaller than the true difference;
// "changed" against "different" by their definitions. The pairs below have known true differences; the old
// failing case (an STL sphere of radius 22.8 confirmed identical to one of 22.7) is one of them.
import { beforeAll, describe, expect, it } from "vitest";
import { drawCircle, drawPolysides, makeBox, makeCylinder, makeSphere, type Shape3D } from "replicad";
import { initKernel } from "./fixtures/parts";
import { bodyOfSolid } from "../src/identity/solid";
import { bodyOfMesh, type Body } from "../src/identity/body";
import { compare, samePart, type Comparison } from "../src/identity/compare";
import { moved, randomMotion, stlLike } from "../src/identity/testkit";
import { rng } from "../src/identity/hash";

const SEED = Number(process.env.IDENTITY_SEED ?? 97);
const TIMEOUT = 300_000;

/* eslint-disable @typescript-eslint/no-explicit-any */
const torus = (tube: number): Shape3D => (drawCircle(tube).translate(30, 0).sketchOnPlane("XZ") as any).revolve([0, 0, 1]) as Shape3D;
const prism = (n: number): Shape3D => (drawPolysides(20, n).sketchOnPlane("XY") as any).extrude(10) as Shape3D;
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Hausdorff distance between two regular polygons centred at the origin (circumradii ra, rb; na, nb sides),
 * minimised over the rotation of b (the true difference between two prisms of equal height: the caps coincide,
 * so the side walls decide): a scan in steps of 0.05 degrees, then 0.001 degrees around the best. Boundary points
 * every 0.005 mm, so the value is within about 0.003 mm of the exact one.
 */
function polygonHausdorff(na: number, ra: number, nb: number, rb: number): number {
  const corners = (n: number, r: number, phi: number) => Array.from({ length: n }, (_, i) => [r * Math.cos(phi + (2 * Math.PI * i) / n), r * Math.sin(phi + (2 * Math.PI * i) / n)]);
  const sample = (c: number[][]) => {
    const out: number[][] = [];
    for (let i = 0; i < c.length; i++) {
      const [p, q] = [c[i], c[(i + 1) % c.length]];
      const m = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.005);
      for (let k = 0; k < m; k++) out.push([p[0] + ((q[0] - p[0]) * k) / m, p[1] + ((q[1] - p[1]) * k) / m]);
    }
    return out;
  };
  const segDist = (x: number[], c: number[][]) => {
    let best = Infinity;
    for (let i = 0; i < c.length; i++) {
      const [p, q] = [c[i], c[(i + 1) % c.length]];
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const t = Math.max(0, Math.min(1, ((x[0] - p[0]) * dx + (x[1] - p[1]) * dy) / (dx * dx + dy * dy)));
      best = Math.min(best, Math.hypot(x[0] - p[0] - t * dx, x[1] - p[1] - t * dy));
    }
    return best;
  };
  const A = corners(na, ra, 0), sa = sample(A);
  const at = (phi: number, bound: number) => {
    const B = corners(nb, rb, phi);
    let h = 0;
    for (const x of sa) if ((h = Math.max(h, segDist(x, B))) >= bound) return h;
    for (const x of sample(B)) if ((h = Math.max(h, segDist(x, A))) >= bound) return h;
    return h;
  };
  const deg = Math.PI / 180;
  let best = Infinity, bestPhi = 0;
  for (let phi = 0; phi < (2 * Math.PI) / nb; phi += 0.05 * deg) {
    const h = at(phi, best);
    if (h < best) [best, bestPhi] = [h, phi];
  }
  for (let phi = bestPhi - 0.05 * deg; phi <= bestPhi + 0.05 * deg; phi += 0.001 * deg) best = Math.min(best, at(phi, best));
  return best;
}

interface Case {
  name: string;
  a: () => Body;
  b: () => Body;
  truth: number;
}

describe(`identity: soundness of the verdict words (seed ${SEED})`, () => {
  beforeAll(initKernel);

  it("R2: same-within-tolerance only with a resolution at least the true difference; identical only for a true difference of 0", () => {
    const r = rng(SEED * 53 + 1);
    const mv = (s: Shape3D) => moved(s, randomMotion(r));
    const cases: Case[] = [];
    for (const chord of [0.2, 0.5]) {
      cases.push({ name: `STL spheres r22.8 / r22.7, chord ${chord}`, a: () => bodyOfMesh(stlLike(makeSphere(22.8), chord)), b: () => bodyOfMesh(stlLike(mv(makeSphere(22.7)), chord)), truth: 0.1 });
      cases.push({ name: `exact sphere r22.8 / STL r22.7, chord ${chord}`, a: () => bodyOfSolid(makeSphere(22.8)), b: () => bodyOfMesh(stlLike(mv(makeSphere(22.7)), chord)), truth: 0.1 });
    }
    cases.push({ name: "STL spheres r22.8 / r22.7, chord 0.5, stated accuracy 0.5", a: () => bodyOfMesh(stlLike(makeSphere(22.8), 0.5), { accuracy: 0.5 }), b: () => bodyOfMesh(stlLike(mv(makeSphere(22.7)), 0.5), { accuracy: 0.5 }), truth: 0.1 });
    for (const chord of [0.05, 0.2]) {
      cases.push({ name: `STL tori tube 5 / 5.1, chord ${chord}`, a: () => bodyOfMesh(stlLike(torus(5), chord)), b: () => bodyOfMesh(stlLike(mv(torus(5.1)), chord)), truth: 0.1 });
      cases.push({ name: `exact torus tube 5 / STL 5.1, chord ${chord}`, a: () => bodyOfSolid(torus(5)), b: () => bodyOfMesh(stlLike(mv(torus(5.1)), chord)), truth: 0.1 });
    }
    cases.push({ name: "exact tori tube 5 / 5.1", a: () => bodyOfSolid(torus(5)), b: () => bodyOfSolid(mv(torus(5.1))), truth: 0.1 });
    for (const [n, m] of [[11, 12], [12, 13], [11, 13]] as const)
      cases.push({ name: `STL prisms ${n} / ${m} sides, chord 0.05, accuracy not stated`, a: () => bodyOfMesh(stlLike(prism(n), 0.05)), b: () => bodyOfMesh(stlLike(mv(prism(m)), 0.05)), truth: polygonHausdorff(n, 20, m, 20) });
    // circle r 19.5 against the 12-gon of circumradius 20: 0.5 at the corners, 19.5 - 20 cos 15deg inside
    cases.push({ name: "exact cylinder r19.5 / STL 12-sided prism", a: () => bodyOfSolid(makeCylinder(19.5, 10)), b: () => bodyOfMesh(stlLike(mv(prism(12)), 0.05)), truth: Math.max(0.5, 19.5 - 20 * Math.cos(Math.PI / 12)) });
    // true copies (difference 0): may be identical (exact) or the same within any resolution
    cases.push({ name: "exact sphere r22.8 moved", a: () => bodyOfSolid(makeSphere(22.8)), b: () => bodyOfSolid(mv(makeSphere(22.8))), truth: 0 });
    cases.push({ name: "exact torus tube 5 moved", a: () => bodyOfSolid(torus(5)), b: () => bodyOfSolid(mv(torus(5))), truth: 0 });

    const rows: string[] = [];
    const unsound: string[] = [];
    for (const k of cases) {
      const c = compare(k.a(), k.b(), { faces: false });
      const res = c.resolution != null ? ` resolution ${c.resolution.toPrecision(3)} (${c.resolutionBasis})` : "";
      rows.push(`${k.name.padEnd(56)} true ${k.truth.toPrecision(3)} -> ${c.verdict}${res}; max ${c.maxDistance.toPrecision(3)}, tol ${c.tolerance.toPrecision(3)}`);
      if (c.verdict === "identical" && k.truth > 0) unsound.push(`${k.name}: identical, true difference ${k.truth}`);
      if (c.verdict === "same-within-tolerance" && !(c.resolution! >= k.truth)) unsound.push(`${k.name}: resolution ${c.resolution} below the true difference ${k.truth}`);
      if (k.truth === 0 && !["identical", "same-within-tolerance"].includes(c.verdict)) unsound.push(`${k.name}: a true copy called ${c.verdict}`);
    }
    console.log(`R2 soundness:\n${rows.join("\n")}`);
    expect(unsound, unsound.join("\n")).toEqual([]);
  }, TIMEOUT);

  it("R2: samePart accepts identical, and same-within-tolerance up to the caller's resolution", () => {
    const base = { verdict: "same-within-tolerance", resolution: 0.04 } as Comparison;
    expect(samePart(base, { maxResolution: 0.05 })).toBe(true);
    expect(samePart(base, { maxResolution: 0.03 })).toBe(false);
    expect(samePart({ ...base, verdict: "identical", resolution: null }, { maxResolution: 0 })).toBe(true);
    expect(samePart({ ...base, verdict: "changed" }, { maxResolution: 1 })).toBe(false);
  });

  it("R2: exact solids that fit within the tolerance but whose keys differ are changed, below the tolerance", () => {
    // a hole moved by a quarter of the tolerance (about 1 micrometre)
    const plate = (dx: number) => makeBox([0, 0, 0], [60, 40, 8]).cut(makeCylinder(4, 20, [17 + dx, 13, -5], [0, 0, 1]));
    const a = bodyOfSolid(plate(0));
    const tol = 2 * a.surface.accuracy;
    const c = compare(a, bodyOfSolid(moved(plate(tol / 4), randomMotion(rng(SEED)))), { faces: false });
    console.log(`below tolerance: ${c.verdict}; ${c.reason}`);
    expect(c.verdict).toBe("changed");
    expect(c.belowTolerance).toBe(true);
    expect(c.keyDifferences.length).toBeGreaterThan(0);
    expect(c.reason).toMatch(/less than the comparison tolerance/);
  }, TIMEOUT);

  it("R5: changed means related, different means unrelated; both numbers are in the result", () => {
    const r = rng(SEED * 59 + 2);
    const plate = (t: number) => makeBox([0, 0, 0], [80, 50, t]).cut(makeCylinder(5, 40, [22, 14, -10], [0, 0, 1]));
    const rows: string[] = [];
    const wrong: string[] = [];
    const check = (name: string, c: Comparison, want: string) => {
      rows.push(`${name.padEnd(36)} ${c.verdict}: ${Math.floor(100 * c.alignedShare)}% coincides, largest ${c.maxDistance.toPrecision(3)} mm = ${(100 * c.relativeDifference).toPrecision(2)}% of ${c.diameter.toPrecision(4)} mm`);
      if (c.verdict !== want) wrong.push(`${name}: ${c.verdict} (${c.reason})`);
      if (!Number.isFinite(c.alignedShare) || !Number.isFinite(c.relativeDifference)) wrong.push(`${name}: share or relative difference missing`);
    };
    const a = bodyOfSolid(plate(2));
    for (const dt of [0.01, 0.02, 0.1, 0.5]) check(`plate 2 mm thicker by ${dt}`, compare(a, bodyOfSolid(moved(plate(2 + dt), randomMotion(r))), { faces: false }), "changed");
    // a box offset outward by 0.05 mm on every side: no point coincides, yet plainly related
    const box = bodyOfSolid(makeBox([0, 0, 0], [40, 30, 20]));
    check("box offset by 0.05 mm", compare(box, bodyOfSolid(moved(makeBox([-0.05, -0.05, -0.05], [40.05, 30.05, 20.05]), randomMotion(r))), { faces: false }), "changed");
    check("sphere against cube", compare(bodyOfSolid(makeSphere(20)), bodyOfSolid(makeBox([0, 0, 0], [33, 33, 33])), { faces: false }), "different");
    console.log(`R5 changed / different:\n${rows.join("\n")}`);
    expect(wrong, wrong.join("\n")).toEqual([]);
  }, TIMEOUT);
});
