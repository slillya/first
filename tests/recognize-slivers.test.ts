// RC14: a sliver triangle must not change a reading. An exporter closes a T-junction with a triangle of no area
// (a, b and a point m on the edge ab), or of almost none; the mesh is closed, so the gate used to accept it with no
// note and the sliver split a face. Now every triangle thinner than the healing limit is repaired (src/review/mesh/heal.ts,
// repairSlivers) with a note, or the part is refused with a sentence that says why.
//
// On three parts (STL at chord 0.1), a sliver is planted on every interior edge in turn, with m exactly on the edge
// and lifted off it by 0.1, 0.5 and 0.9 of the part's healing limit. Every reading (per arm: form, length,
// thickness, hook height and the snap findings with their severity, which carry the strain verdict; and the
// minimum wall) must equal that of the clean mesh, and the note must be there.
// A second set plants the sliver where m is a corner of three triangles besides it (so the triangle across is split
// at m, the usual T-junction repair). That changes the triangulation, and the minimum wall is sampled at random
// points spread by area, so it is held to the same surface written as a valid mesh (the edge split on both sides,
// no sliver): the repair must give exactly that mesh's readings.
import { beforeAll, describe, expect, it } from "vitest";
import type { Shape3D } from "replicad";
import { MeshDefectError, recognize } from "../src/review/recognize";
import { segmentMesh } from "../src/review/mesh/segment";
import { healLimit } from "../src/review/mesh/heal";
import { snapFindings } from "../src/review/rules";
import { getMaterial, getProcess } from "../src/eng";
import type { CantileverFeature, ReviewMesh } from "../src/review/types";
import { armInBox, initKernel } from "./fixtures/parts";
import { arm, fuse, plate } from "./fixtures/recognize-poses";
import { interiorEdges, plantSliver, shareVertices, soupOf, type Soup } from "./fixtures/slivers";

beforeAll(() => initKernel(), 60_000);

const ABS = getMaterial("abs")!;
const IM = getProcess("im");

const PARTS: [string, () => Shape3D][] = [
  ["plain arm L12 t1.5 H1.2 on a plate", () => fuse(plate(30, 20, 4), arm({ x0: 0, y0: -0.75, z0: 4, L: 12, b: 6, t: 1.5, H: 1.2, lead: 30, ret: 70 }))],
  ["thickness taper 2.2 -> 1.1", () => fuse(plate(30, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 15, b: 7.5, t: 2.2, tCrest: 1.1, H: 1.2, lead: 30, ret: 88 }))],
  ["arm in a box, wall 1.8", () => armInBox({ L: 10.5, b: 5, t: 1.2, H: 0.75, leadDeg: 26, returnDeg: 75 }, 1.8)],
];
const LIFTS = [0, 0.1, 0.5, 0.9];
/** Where m falls along the edge */
const AT = 0.3719;

interface Reading {
  arms: { form: string; L: number; t: number; H: number | null; findings: string[] }[];
  minWall: number;
}
function read(seg: ReviewMesh): Reading {
  const pf = recognize(seg);
  const arms = pf.features
    .filter((f): f is CantileverFeature => f.type === "cantilever")
    .map((c) => ({
      form: `${c.form}/${c.certainty}`,
      L: c.length,
      t: c.thicknessRoot,
      H: c.hook?.height ?? null,
      findings: snapFindings(c, ABS, IM, undefined, undefined).map((f) => `${f.severity} ${f.title}`).sort(),
    }))
    .sort((a, b) => a.L - b.L || a.t - b.t);
  return { arms, minWall: pf.thickness.min };
}
const seg = (s: Soup) => segmentMesh(s.positions, s.indices);

function prepared(make: () => Shape3D) {
  const m = make().mesh({ tolerance: 0.1, angularTolerance: 0.2 });
  const pos = new Float32Array(m.vertices);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let maxAbs = 0;
  for (let i = 0; i < pos.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], pos[i + k]);
      hi[k] = Math.max(hi[k], pos[i + k]);
      maxAbs = Math.max(maxAbs, Math.abs(pos[i + k]));
    }
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  // Corners as the recognizer welds them (its stage-1 weld distance), so the planted edges are edges it sees.
  const { P, T } = shareVertices({ positions: pos, indices: new Uint32Array(m.triangles) }, Math.max(1e-6, 2e-6 * diag));
  return { P, T, limit: healLimit(diag, maxAbs).mm };
}

describe("RC14: a sliver on every edge, exact and lifted, changes no reading", () => {
  const tally = { placements: 0, changed: 0, noted: 0 };
  for (const [name, make] of PARTS)
    it(`${name}: m a point added to close the junction (its halves are joined again)`, () => {
      const { P, T, limit } = prepared(make);
      const clean = read(seg(soupOf(P, T)));
      expect(clean.arms.length, name).toBe(1);
      const edges = interiorEdges(T);
      expect(edges.length).toBeGreaterThan(50);
      const changed: string[] = [];
      for (const [i, e] of edges.entries())
        for (const f of LIFTS) {
          tally.placements++;
          const s = seg(plantSliver(P, T, e, AT, f * limit));
          expect(s.notes?.[0], `edge ${i} lift ${f}`).toMatch(/^1 triangle thinner than the healing limit of [\d.e-]+ mm \(1e-5 of its size\) was repaired \(an exporter leaves such slivers to close T-junctions\)/);
          tally.noted++;
          const r = read(s);
          if (JSON.stringify(r) !== JSON.stringify(clean)) changed.push(`edge ${i} lift ${f}: ${JSON.stringify(r)}`);
        }
      tally.changed += changed.length;
      expect(changed, `${name}: clean ${JSON.stringify(clean)}`).toEqual([]);
    }, 300_000);
  for (const [name, make] of PARTS)
    it(`${name}: m a corner of three triangles (the triangle across is split at m)`, () => {
      const { P, T, limit } = prepared(make);
      const clean = read(seg(soupOf(P, T)));
      const changed: string[] = [];
      for (const [i, e] of interiorEdges(T).entries())
        for (const f of LIFTS) {
          tally.placements++;
          const s = seg(plantSliver(P, T, e, AT, f * limit, { fan3: true }));
          expect(s.notes?.[0], `edge ${i} lift ${f}`).toMatch(/^1 triangle thinner than the healing limit of [\d.e-]+ mm \(1e-5 of its size\) was repaired/);
          tally.noted++;
          const r = read(s);
          const valid = read(seg(plantSliver(P, T, e, AT, f * limit, { fan3: true, resolved: true })));
          if (JSON.stringify(r) !== JSON.stringify(valid)) changed.push(`edge ${i} lift ${f}: ${JSON.stringify(r)} against ${JSON.stringify(valid)}`);
          // The verdicts are the clean mesh's too; dimensions move only by the lift.
          expect(r.arms.map((a) => [a.form, a.findings]), `edge ${i} lift ${f}`).toEqual(clean.arms.map((a) => [a.form, a.findings]));
          for (const [k, a] of r.arms.entries())
            for (const key of ["L", "t", "H"] as const) expect(Math.abs((a[key] ?? 0) - (clean.arms[k][key] ?? 0)), `edge ${i} lift ${f} ${key}`).toBeLessThanOrEqual(limit);
        }
      tally.changed += changed.length;
      expect(changed, name).toEqual([]);
    }, 300_000);
  it("tally", () => {
    process.stdout.write(`RC14 slivers: ${tally.placements} placements, ${tally.noted} noted, ${tally.changed} changed a reading\n`);
    expect(tally.noted).toBe(tally.placements);
  });
});

describe("RC14: what cannot be repaired is refused, never accepted", () => {
  it("two slivers back to back on one edge, each against the other across its longest edge: refused as slivers", () => {
    const { P, T, limit } = prepared(PARTS[0][1]);
    const e = interiorEdges(T)[17];
    // The first on t's side, then the second on u's side (u runs b -> a), both with m a corner of three triangles.
    const one = plantSliver(P, T, e, AT, 0.3 * limit, { fan3: true });
    const shared = shareVertices(one, 1e-9);
    const same = (v: number, w: number) => [0, 1, 2].every((k) => shared.P[3 * v + k] === P[3 * w + k]);
    const va = Array.from({ length: shared.P.length / 3 }, (_, v) => v).find((v) => same(v, e[0]))!;
    const vb = Array.from({ length: shared.P.length / 3 }, (_, v) => v).find((v) => same(v, e[1]))!;
    // ab is now used by u (b -> a) and the first sliver (a -> b): plant the second sliver on u's side of it.
    const runs = (t: number, v: number, w: number) => [0, 1, 2].some((k) => shared.T[3 * t + k] === v && shared.T[3 * t + ((k + 1) % 3)] === w);
    const tris = Array.from({ length: shared.T.length / 3 }, (_, t) => t);
    const u = tris.filter((t) => runs(t, vb, va)), first = tris.filter((t) => runs(t, va, vb));
    expect([u.length, first.length]).toEqual([1, 1]);
    const two = plantSliver(shared.P, shared.T, [vb, va, u[0], first[0]], 0.6281, 0.4 * limit, { fan3: true });
    let err: unknown = null;
    try {
      segmentMesh(two.positions, two.indices);
    } catch (e2) {
      err = e2;
    }
    expect(err).toBeInstanceOf(MeshDefectError);
    expect((err as MeshDefectError).defect).toBe("sliver");
    expect((err as MeshDefectError).message).toMatch(/^2 triangles thinner than [\d.e-]+ mm \(1e-5 of its size\) could not be repaired: the triangle across the longest edge of each is as thin, or would be left as thin by splitting it at the tip, and each turns more than 20 degrees from it/);
  });
});
