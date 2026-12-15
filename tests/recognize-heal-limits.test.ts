// RC15, RC16, RC20: what healing may join, the healing limit far from the origin, and shells that touch, overlap or
// stand apart (src/review/mesh/heal.ts, gate.ts).
import { describe, expect, it } from "vitest";
import { MeshDefectError, recognize } from "../src/review/recognize";
import { segmentMesh } from "../src/review/mesh/segment";
import { buildModel } from "../src/review/mesh/model";
import { float32Step, healLimit, HEAL_STEPS } from "../src/review/mesh/heal";

type V = [number, number, number];
type Tri = [V, V, V];
/** Outward-wound faces of the box [lo, hi], each face a quad split in two. */
function box(lo: V, hi: V): Tri[] {
  const c = (i: number): V => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  return quads.flatMap(([a, b, d, e]) => [[c(a), c(b), c(d)], [c(a), c(d), c(e)]] as Tri[]);
}
const inv = (t: Tri[]) => t.map((x) => [x[0], x[2], x[1]] as Tri);
const soupOf = (tris: Tri[]) => {
  const positions = new Float32Array(tris.flat(2));
  return { positions, indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) };
};
const modelOf = (tris: Tri[]) => {
  const s = soupOf(tris);
  return buildModel({ positions: s.positions, indices: s.indices, faceGroups: [{ start: 0, count: s.indices.length, faceId: 0 }] });
};
const refusal = (f: () => unknown): MeshDefectError => {
  try {
    f();
  } catch (e) {
    if (e instanceof MeshDefectError) return e;
    throw e;
  }
  throw new Error("not refused");
};
/** The limit for these triangles as the model computes it (from the single-precision positions). */
const limitOf = (tris: Tri[]) => {
  const p = soupOf(tris).positions;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  let maxAbs = 0;
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[i + k]);
      hi[k] = Math.max(hi[k], p[i + k]);
      maxAbs = Math.max(maxAbs, Math.abs(p[i + k]));
    }
  return healLimit(Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), maxAbs);
};
const num = (re: RegExp, s: string) => Number(re.exec(s)?.[1]);

// ---------------------------------------------------------------------------
// RC15: healing never joins two walls.

/**
 * A plate [0, L] x [0, W] x [z0, z1] whose face at z = zc (its top or its bottom) is two quads split at x = xc, the
 * second shifted along x by `shift`: a crack of that width across the face (the long sides then carry T-junctions).
 */
function crackedPlate(L: number, W: number, z0: number, z1: number, top: boolean, xc: number, shift: number): Tri[] {
  const zc = top ? z1 : z0;
  const rest = box([0, 0, z0], [L, W, z1]).filter((t) => !t.every((p) => p[2] === zc));
  const quad = (x0: number, x1: number): Tri[] => {
    const q: Tri[] = [[[x0, 0, zc], [x1, 0, zc], [x1, W, zc]], [[x0, 0, zc], [x1, W, zc], [x0, W, zc]]];
    return top ? q : inv(q);
  };
  return [...rest, ...quad(0, xc), ...quad(xc + shift, L)];
}

describe("RC15: two plates whose facing faces each have a crack of half the limit at the same place", () => {
  const L = 1987.3, W = 311.7, t = 3.1, xc = 993.17;
  const lim = limitOf(box([0, 0, 0], [L, W, 2 * t]));
  const pair = (gapLimits: number) => {
    const g = gapLimits * lim.mm;
    return [...crackedPlate(L, W, 0, t, true, xc, 0.5 * lim.mm), ...crackedPlate(L, W, t + g, 2 * t + g, false, xc, 0.5 * lim.mm)];
  };
  it(`the limit on this 2 m part is 1e-5 of its size (${lim.mm.toExponential(3)} mm)`, () => {
    expect(lim.why).toBe("1e-5 of its size");
  });
  for (const k of [0.4, 0.9])
    it(`walls ${k} limits apart: refused, saying the cracks or walls lie closer than the limit (nothing joined)`, () => {
      const e = refusal(() => modelOf(pair(k)));
      expect(e.defect).toBe("open");
      expect(e.message).toMatch(/^the mesh is not closed: \d+ edges are used by only one triangle, and cracks or walls lie closer together than the healing limit \([\d.e-]+ mm on this part, 1e-5 of its size\), so it cannot be told which edges belong together: closing them would join \d+ edges of different cracks\. Nothing was healed; it does not enclose a solid$/);
    });
  for (const k of [1.5, 5])
    it(`walls ${k} limits apart: each crack closed with its own edges, two bodies, noted`, () => {
      const s = soupOf(pair(k));
      const seg = segmentMesh(s.positions, s.indices);
      expect(seg.notes?.[0]).toMatch(/^The mesh had cracks: \d+ open edges closed by welding 4 vertices and splitting edges at \d+ T-junctions?; the largest gap closed was [\d.e-]+ mm/);
      expect(seg.notes).toContain("The mesh holds 2 separate bodies (closed shells, none inside another); they are analysed together as one part.");
      const m = modelOf(pair(k));
      // Every corner stays on its own plate: none moved across the gap.
      for (let v = 0; v < m.P.length / 3; v++) {
        const z = m.P[3 * v + 2];
        expect(Math.min(Math.abs(z), Math.abs(z - t), Math.abs(z - t - k * lim.mm), Math.abs(z - 2 * t - k * lim.mm)), `corner ${v} z ${z}`).toBeLessThan(1e-3 * lim.mm + float32Step(2 * t));
      }
      const pf = recognize(seg);
      expect(pf.thickness.min).toBeCloseTo(t, 3);
    });
});

// ---------------------------------------------------------------------------
// RC16: the limit is the larger of 1e-5 of the size and HEAL_STEPS single-precision steps at the largest coordinate.

/** A 3 mm cube at x = X whose +x face is moved out by g along x: a crack of g all round that face. */
const offsetCube = (X: number, g: number): Tri[] =>
  box([X, 0, 0], [X + 3.07, 3.07, 3.07]).map((t) => (t.every((p) => p[0] === X + 3.07) ? (t.map((p) => [X + 3.07 + g, p[1], p[2]]) as Tri) : t));

describe("RC16: the healing limit far from the origin", () => {
  for (const X of [0, 100, 1000, 10000])
    it(`a 3 mm cube at x = ${X} mm`, () => {
      const lim = limitOf(offsetCube(X, 0));
      const step = float32Step(X + 3.07);
      expect(Math.abs(lim.mm / Math.max(1e-5 * Math.hypot(3.07, 3.07, 3.07), HEAL_STEPS * step) - 1)).toBeLessThan(1e-6);
      expect(lim.mm).toBeGreaterThanOrEqual(HEAL_STEPS * step);
      expect(lim.why).toBe(1e-5 * Math.hypot(3.07, 3.07, 3.07) >= HEAL_STEPS * step ? "1e-5 of its size" : `four single-precision steps at ${Number((X + 3.07).toPrecision(3))} mm from the origin`);
      // A crack of one single-precision step (the least the file can write) and one of 0.9 limits are healed.
      for (const g of [step, 0.9 * lim.mm]) {
        const m = modelOf(offsetCube(X, g));
        // A gap below the weld of the first stage closes there, with no note.
        if (m.notes.length) expect(m.notes[0], `X ${X} g ${g}`).toMatch(new RegExp(`healing closes gaps up to [\\d.e-]+ mm on this part, ${lim.why}\\)`));
      }
      // 1.5 and 3.3 limits: refused, naming the gap as the file holds it.
      for (const g of [1.5 * lim.mm, 3.3 * lim.mm]) {
        const e = refusal(() => modelOf(offsetCube(X, g)));
        const held = Math.fround(X + 3.07 + g) - Math.fround(X + 3.07);
        const named = num(/the largest gap is ([\d.e-]+) mm/, e.message);
        expect(Math.abs(named - held), `X ${X} g ${g}: ${e.message}`).toBeLessThanOrEqual(0.006 * held);
        expect(e.message).toContain(`cracks are closed only up to ${lim.mm >= 0.01 ? Number(lim.mm.toPrecision(3)) : lim.mm.toExponential(2)} mm on this part (${lim.why})`);
      }
    });

  it("the gap a refusal names is the true largest gap, also where rounding closed part of a crack (turned cubes, 0.5 to 3 limits)", () => {
    // A 3 mm cube meshed n x n per face, its +x face moved out by g, turned about z and x by odd angles and moved
    // to x = X: single-precision rounding then closes some corners of the crack and not others. The old measure
    // named the distance to the nearest open edge not touching a corner, which where a crack had closed to a point
    // lay one triangle away (0.6 or 0.75 mm, where the gap was 7e-5 mm).
    const grid = (n: number, g: number): Tri[] => {
      const out: Tri[] = [];
      const s = 3 / n;
      const at = (f: number, i: number, j: number): V => {
        const u = i * s, v = j * s;
        return f === 0 ? [3 + g, u, v] : f === 1 ? [0, v, u] : f === 2 ? [v, 3, u] : f === 3 ? [u, 0, v] : f === 4 ? [u, v, 3] : [v, u, 0];
      };
      for (let f = 0; f < 6; f++)
        for (let i = 0; i < n; i++)
          for (let j = 0; j < n; j++) out.push([at(f, i, j), at(f, i + 1, j), at(f, i + 1, j + 1)], [at(f, i, j), at(f, i + 1, j + 1), at(f, i, j + 1)]);
      return out;
    };
    const turn = (p: V, X: number): V => {
      const a = (23.7 * Math.PI) / 180, b = (11.3 * Math.PI) / 180;
      let [x, y, z] = p;
      [x, y] = [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
      [y, z] = [y * Math.cos(b) - z * Math.sin(b), y * Math.sin(b) + z * Math.cos(b)];
      return [x + X, y, z];
    };
    let refused = 0, healed = 0;
    for (const X of [0, 100, 1000, 10000])
      for (const n of [4, 5]) {
        const lim = limitOf(grid(n, 0).map((t) => t.map((p) => turn(p, X)) as Tri));
        for (let i = 0; i <= 20; i++) {
          const g = (0.5 + (2.5 * i) / 20) * lim.mm;
          const tris = grid(n, g).map((t) => t.map((p) => turn(p, X)) as Tri);
          // The true gaps: each corner of the moved face against the same corner unmoved, as the file holds them.
          const f32 = (p: V) => p.map((x) => Math.fround(x));
          let trueMax = 0;
          for (let a = 0; a <= n; a++)
            for (let b = 0; b <= n; b++) {
              if (a > 0 && a < n && b > 0 && b < n) continue;
              const p = f32(turn([3 + g, (3 * a) / n, (3 * b) / n], X)), q = f32(turn([3, (3 * a) / n, (3 * b) / n], X));
              trueMax = Math.max(trueMax, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
            }
          try {
            const m = modelOf(tris);
            healed++;
            const closed = num(/the largest gap closed was ([\d.e-]+) mm/, m.notes[0] ?? "the largest gap closed was 0 mm");
            expect(closed, `X ${X} n ${n} g ${g}`).toBeLessThanOrEqual(lim.mm * 1.005);
          } catch (e) {
            if (!(e instanceof MeshDefectError)) throw e;
            refused++;
            const named = num(/the largest gap is ([\d.e-]+) mm/, e.message);
            expect(named, `X ${X} n ${n} g ${g}: ${e.message}`).toBeLessThanOrEqual(trueMax * 1.005);
            expect(named, `X ${X} n ${n} g ${g}: ${e.message}`).toBeGreaterThan(lim.mm * 0.995);
          }
        }
      }
    process.stdout.write(`RC16 turned cubes: ${healed} healed, ${refused} refused, every named gap within the true largest gap\n`);
    expect(refused).toBeGreaterThan(20);
    expect(healed).toBeGreaterThan(20);
  });
});

// ---------------------------------------------------------------------------
// RC20: shells that touch, overlap or stand apart.

describe("RC20: touching, overlapping and separate shells", () => {
  it("two cubes touching at a corner, in each of the eight corners: refused as touching, whatever way a ray would go", () => {
    const a = 7.31;
    for (let c = 0; c < 8; c++) {
      const s: V = [c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1];
      const corner = s.map((x) => (x > 0 ? a : 0)) as V;
      const far = corner.map((x, k) => x + s[k] * 4.13) as V;
      const lo = corner.map((x, k) => Math.min(x, far[k])) as V, hi = corner.map((x, k) => Math.max(x, far[k])) as V;
      const e = refusal(() => modelOf([...box([0, 0, 0], [a, a, a]), ...box(lo, hi)]));
      expect(e.defect, `corner ${c}`).toBe("touching");
      expect(e.message).toBe("two closed shells touch: 1 corner belongs to both (two bodies, or a body and a void, meet at a point or along an edge with no wall between them); the part cannot be analysed as one solid");
    }
  });
  it("a void touching the outer skin over a face: refused, the wall there being 0", () => {
    const e = refusal(() => modelOf([...box([0, 0, 0], [31.3, 27.1, 23.9]), ...inv(box([11.2, 9.7, 8.1], [31.3, 17.4, 15.6]))]));
    expect(e.defect).toBe("touching");
    expect(e.message).toMatch(/^two closed shells touch over a face: a corner of one lies on the surface of the other \(within [\d.e-]+ mm\), so two bodies, or a void and the surface around it, meet with no wall between them \(a wall of 0 mm\); the part cannot be analysed as one solid$/);
  });
  it("a void 1.5 limits from the skin is a void, with its wall", () => {
    const lim = limitOf(box([0, 0, 0], [31.3, 27.1, 23.9])).mm;
    const pf = recognize(segmentMesh(...(Object.values(soupOf([...box([0, 0, 0], [31.3, 27.1, 23.9]), ...inv(box([11.2, 9.7, 8.1], [31.3 - 1.5 * lim, 17.4, 15.6]))])) as [Float32Array, Uint32Array])));
    expect(pf.features.filter((f) => f.type === "void")).toHaveLength(1);
  });
  it("two cubes that overlap: refused as overlapping, not as one inside the other", () => {
    const e = refusal(() => modelOf([...box([0, 0, 0], [10.3, 10.3, 10.3]), ...box([5.1, 4.7, 3.9], [15.4, 15, 14.2])]));
    expect(e.defect).toBe("nested-body");
    expect(e.message).toMatch(/^two closed shells overlap: of 11 rays from points on one, \d+ start inside the other, so their surfaces cross; the part cannot be analysed as one solid$/);
  });
  it("a body inside a body is still refused as such, and a void inside a body is a void", () => {
    expect(refusal(() => modelOf([...box([0, 0, 0], [30.7, 30.7, 30.7]), ...box([10.3, 10.3, 10.3], [15.9, 15.9, 15.9])])).message).toBe(
      "a body lies inside another body: a closed shell inside another is wound the same way, so it is not a void; the part cannot be analysed as one solid",
    );
    expect(modelOf([...box([0, 0, 0], [30.7, 30.7, 30.7]), ...inv(box([10.3, 10.3, 10.3], [15.9, 15.9, 15.9]))]).notes).toEqual([]);
  });
  it("two separate bodies: accepted with a note", () => {
    const m = modelOf([...box([0, 0, 0], [10.3, 10.3, 10.3]), ...box([13.1, 0, 0], [21.7, 6.2, 4.4])]);
    expect(m.notes).toEqual(["The mesh holds 2 separate bodies (closed shells, none inside another); they are analysed together as one part."]);
  });
});
