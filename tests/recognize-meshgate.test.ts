// RC12: the mesh gate heals cracks before it refuses (src/review/mesh/heal.ts). Welding of open-boundary vertices
// within epsW = 1e-5 of the diagonal, T-junctions split; refused only when open edges remain, with a description.
import { beforeAll, describe, expect, it } from "vitest";
import { MeshDefectError, recognize } from "../src/review/recognize";
import { segmentMesh } from "../src/review/mesh/segment";
import { buildModel } from "../src/review/mesh/model";
import type { CantileverFeature, Feature, HoleFeature, PartFeatures, ReviewMesh } from "../src/review/types";
import { initKernel, meshOfShape } from "./fixtures/parts";
import { mechanicalPart, mechanicalSoup } from "./fixtures/recognize-golden/models";

beforeAll(() => initKernel(), 60_000);

type V = [number, number, number];
type Tri = [V, V, V];
/** Outward-wound faces of the box [lo, hi] as triangles, each face a quad split in two. */
function box(lo: V, hi: V): Tri[] {
  const c = (i: number): V => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  return quads.flatMap(([a, b, d, e]) => [[c(a), c(b), c(d)], [c(a), c(d), c(e)]] as Tri[]);
}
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
const diagOf = (tris: Tri[]) => {
  const p = tris.flat();
  const lo = [0, 1, 2].map((k) => Math.min(...p.map((q) => q[k]))), hi = [0, 1, 2].map((k) => Math.max(...p.map((q) => q[k])));
  return Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
};
/** A 10 mm cube whose top face is lifted by g: a crack of width g all round the top. */
const crackedCube = (g: number): Tri[] => box([0, 0, 0], [10, 10, 10]).map((t) => (t.every((p) => p[2] === 10) ? (t.map((p) => [p[0], p[1], 10 + g]) as Tri) : t));
/** Connected bodies of a mesh (triangles joined through shared vertices). */
const bodies = (m: ReviewMesh) => {
  const up = new Map<number, number>();
  const key = (i: number) => `${m.positions[3 * i]},${m.positions[3 * i + 1]},${m.positions[3 * i + 2]}`;
  const ids = new Map<string, number>();
  const id = (i: number) => ids.get(key(i)) ?? (ids.set(key(i), ids.size), ids.size - 1);
  const find = (x: number): number => {
    while ((up.get(x) ?? x) !== x) x = up.get(x)!;
    return x;
  };
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => find(id(m.indices[t + k])));
    up.set(b, a);
    up.set(find(c), a);
  }
  return new Set([...ids.values()].map(find)).size;
};

describe("welding within epsW = 1e-5 of the diagonal", () => {
  it("a crack just below epsW is healed, with a note; just above, refused with what is open", () => {
    const below = crackedCube(0.9e-5 * diagOf(crackedCube(0)));
    const m = modelOf(below);
    expect(m.notes[0]).toMatch(/^The mesh had cracks: 8 open edges closed by welding 4 vertices and splitting edges at 0 T-junctions; the largest gap closed was 1\.5\de-4 mm \(healing closes gaps up to 1\.73e-4 mm on this part/);
    expect(m.P.length / 3).toBe(8);
    const above = crackedCube(1.1e-5 * diagOf(crackedCube(0)));
    const e = refusal(() => modelOf(above));
    expect(e.defect).toBe("open");
    expect(e.count).toBe(8);
    expect(e.message).toMatch(/8 edges are used by only one triangle .*, in 2 open loops, the longest 40 mm round; the largest gap is 1\.9\de-4 mm, and cracks are closed only up to 1\.73e-4 mm on this part/);
  });

  it("two walls 5 epsW apart, each with its own crack, stay two walls", () => {
    const d = diagOf([...box([0, 0, 0], [10, 10, 1]), ...box([0, 0, 1.0009], [10, 10, 2.0009])]);
    const w = 1e-5 * d;
    const lift = (tris: Tri[], z: number, g: number) => tris.map((t) => (t.every((p) => Math.abs(p[2] - z) < 1e-9) ? (t.map((p) => [p[0], p[1], z + g]) as Tri) : t));
    const lower = lift(box([0, 0, 0], [10, 10, 1]), 1, 0.5 * w);
    const upper = lift(box([0, 0, 1 + 0.5 * w + 5 * w], [10, 10, 2.0009]), 2.0009, 0.5 * w);
    const s = soupOf([...lower, ...upper]);
    const seg = segmentMesh(s.positions, s.indices);
    expect(seg.notes?.[0]).toMatch(/16 open edges closed by welding 8 vertices/);
    expect(bodies(seg)).toBe(2);
    const pf = recognize(seg);
    expect(pf.features.filter((f) => f.type === "void")).toEqual([]);
  });

  it("does not depend on the order of the triangles or of their corners", () => {
    const tris = crackedCube(0.5e-5 * diagOf(crackedCube(0)));
    const shuffled = tris.map((t, i) => [t[i % 3], t[(i + 1) % 3], t[(i + 2) % 3]] as Tri).reverse();
    const canon = (tris2: Tri[]) => {
      const m = modelOf(tris2);
      const out: string[] = [];
      for (let t = 0; t < m.T.length; t += 3) {
        const c = [0, 1, 2].map((k) => [...m.P.subarray(3 * m.T[t + k], 3 * m.T[t + k] + 3)].join(","));
        const r = c.indexOf([...c].sort()[0]);
        out.push([c[r], c[(r + 1) % 3], c[(r + 2) % 3]].join(" "));
      }
      return out.sort();
    };
    expect(canon(shuffled)).toEqual(canon(tris));
  });
});

describe("T-junctions", () => {
  it("a side face meshed with a vertex in the middle of its top edge: the top triangle is split, and the cube is closed", () => {
    const tris = box([0, 0, 0], [10, 10, 10]);
    // The -y face is quads [0,1,5,4]: (0,0,0) (10,0,0) (10,0,10) (0,0,10); remesh it with (5,0,10) on its top edge.
    const minusY = tris.filter((t) => t.every((p) => p[1] === 0));
    const rest = tris.filter((t) => !minusY.includes(t));
    const m5: V = [5, 0, 10];
    const fan: Tri[] = [[[0, 0, 0], [10, 0, 0], m5], [[10, 0, 0], [10, 0, 10], m5], [[0, 0, 0], m5, [0, 0, 10]]];
    const m = modelOf([...rest, ...fan]);
    expect(m.notes[0]).toMatch(/3 open edges closed by welding 0 vertices and splitting edges at 1 T-junction; the largest gap closed was 0 mm/);
    const s = soupOf([...rest, ...fan]);
    const pf = recognize(segmentMesh(s.positions, s.indices));
    expect(pf.notes?.[0]).toMatch(/The mesh had cracks/);
  });
});

describe("still refused, with what is open", () => {
  it("one triangle removed", () => {
    const e = refusal(() => modelOf(box([0, 0, 0], [10, 10, 10]).slice(1)));
    expect(e.count).toBe(3);
    expect(e.message).toMatch(/3 edges are used by only one triangle .*, in 1 open loop, the longest 34\.1 mm round; the largest gap is 10 mm/);
  });
  it("a 0.5 mm slit across the top", () => {
    const tris = box([0, 0, 0], [10, 10, 10]).filter((t) => !t.every((p) => p[2] === 10));
    const top = (x0: number, x1: number): Tri[] => [[[x0, 0, 10], [x1, 0, 10], [x1, 10, 10]], [[x0, 0, 10], [x1, 10, 10], [x0, 10, 10]]];
    const e = refusal(() => modelOf([...tris, ...top(0, 4.75), ...top(5.25, 10)]));
    expect(e.message).toMatch(/in 1 open loop, the longest 21 mm round; the largest gap is 0\.5 mm/);
  });
  it("two bodies touching along an edge: refused as not a manifold (an edge shared by four triangles), not healed", () => {
    const e = refusal(() => modelOf([...box([0, 0, 0], [10, 10, 10]), ...box([10, 10, 0], [20, 20, 10])]));
    expect(e.defect).toBe("non-manifold");
    expect(e.message).toMatch(/shared by more than two triangles \(bodies touching along an edge or face/);
  });
});

// ---------------------------------------------------------------------------
// The golden mechanical part: healing changes nothing for meshes that were closed, and cracks of an export do not
// change the reading.

const counts = (pf: PartFeatures) => {
  const c: Record<string, number> = {};
  for (const f of pf.features) c[f.type] = (c[f.type] ?? 0) + 1;
  return c;
};
const of = <T extends Feature["type"]>(pf: PartFeatures, t: T) => pf.features.filter((f) => f.type === t) as Extract<Feature, { type: T }>[];
/** Same features, and their sizes within 1% (holes) and 2% (the snap arm): the tolerances of the pose tests. */
function agree(a: PartFeatures, b: PartFeatures, at: string) {
  expect(counts(a), at).toEqual(counts(b));
  const d = (pf: PartFeatures) => of(pf, "hole").map((h: HoleFeature) => h.diameter).sort((x, y) => x - y);
  d(a).forEach((x, i) => expect(Math.abs(x / d(b)[i] - 1), `${at} hole ${i}`).toBeLessThan(0.01));
  const [ca, cb] = [of(a, "cantilever")[0], of(b, "cantilever")[0]] as CantileverFeature[];
  for (const k of ["length", "width", "thicknessRoot"] as const) expect(Math.abs(ca[k] / cb[k] - 1), `${at} arm ${k}`).toBeLessThan(0.02);
  expect(Math.abs(ca.hook!.height / cb.hook!.height - 1), `${at} hook`).toBeLessThan(0.02);
}

describe("the golden mechanical part", () => {
  const brep = () => recognize(meshOfShape(mechanicalPart(8), 0.01));
  it("the golden chords pass without healing (so their pinned readings stand); the finest chord passes and agrees with the B-rep", async () => {
    const ref = brep();
    for (const tol of [0.05, 0.02, 0.01, 0.005, 0.0002]) {
      const s = (await mechanicalSoup(tol)) as { positions: Float32Array; indices: Uint32Array };
      const seg = segmentMesh(s.positions, s.indices);
      // RC14: every triangle thinner than the healing limit is repaired or, where a repair would only leave another
      // as thin and it lies in the surface, kept; either is said. The finest chord leaves needles 0.04 mm wide and
      // 14 mm long on the cylinders (height under 0.002 mm, the limit): it now carries those two notes.
      if (tol === 0.0002)
        expect(seg.notes ?? [], `chord ${tol}`).toEqual([
          expect.stringMatching(/^\d+ triangles thinner than the healing limit of 1\.99e-3 mm \(1e-5 of its size\) were repaired/),
          expect.stringMatching(/^\d+ triangles are thinner than the healing limit of 1\.99e-3 mm but lie within 20 degrees of the triangle across their longest edge/),
        ]);
      else expect(seg.notes ?? [], `chord ${tol}`).toEqual([]);
      agree(recognize(seg), ref, `chord ${tol}`);
    }
  }, 300_000);
  it("an export with cracks (every corner moved by up to 0.3 epsW, independently) heals and reads the same", async () => {
    for (const tol of [0.05, 0.01]) {
      const s = (await mechanicalSoup(tol)) as { positions: Float32Array; indices: Uint32Array };
      let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < s.positions.length; i += 3)
        for (let k = 0; k < 3; k++) {
          mn[k] = Math.min(mn[k], s.positions[i + k]);
          mx[k] = Math.max(mx[k], s.positions[i + k]);
        }
      const w = 1e-5 * Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
      // A soup: one copy of a corner per triangle, so each copy moves on its own. Deterministic noise.
      const pos = new Float32Array(s.indices.length * 3);
      for (let i = 0; i < s.indices.length; i++)
        for (let k = 0; k < 3; k++) pos[3 * i + k] = s.positions[3 * s.indices[i] + k] + ((0.3 * w) / Math.sqrt(3)) * Math.sin(12.9898 * i + 78.233 * k);
      const idx = Uint32Array.from({ length: s.indices.length }, (_, i) => i);
      const seg = segmentMesh(pos, idx);
      // RC14: corners moved apart also leave triangles thinner than the limit; their repair is noted first.
      expect(seg.notes, `chord ${tol}`).toContainEqual(expect.stringMatching(/^The mesh had cracks: \d+ open edges closed by welding \d+ vertices/));
      agree(recognize(seg), recognize(segmentMesh(s.positions, s.indices)), `cracked chord ${tol}`);
    }
  }, 300_000);
});

describe("nesting: bounding boxes, then one ray per shell", () => {
  it("a cube in a cube wound the same way is a body inside a body; wound against it, a void", () => {
    const inv = (t: Tri[]) => t.map((x) => [x[0], x[2], x[1]] as Tri);
    expect(refusal(() => modelOf([...box([0, 0, 0], [30, 30, 30]), ...box([10, 10, 10], [15, 15, 15])])).defect).toBe("nested-body");
    const s = soupOf([...box([0, 0, 0], [30, 30, 30]), ...inv(box([10, 10, 10], [15, 15, 15]))]);
    expect(recognize(segmentMesh(s.positions, s.indices)).features.filter((f) => f.type === "void")).toHaveLength(1);
  });
  it("100 nested shells of 10,000 triangles each, alternately wound (bodies in voids in bodies): accepted, the whole model under 10 s", () => {
    const tris: Tri[] = [];
    for (let k = 0; k < 100; k++) {
      const r = 10 + k, nu = 100, nv = 51;
      const p = (i: number, j: number): V => {
        const u = (2 * Math.PI * i) / nu, v = (Math.PI * j) / nv;
        return [r * Math.sin(v) * Math.cos(u), r * Math.sin(v) * Math.sin(u), r * Math.cos(v)];
      };
      for (let i = 0; i < nu; i++)
        for (let j = 0; j < nv; j++) {
          const q: Tri[] = [];
          if (j > 0) q.push([p(i, j), p(i + 1, j + 1), p(i + 1, j)]);
          if (j < nv - 1) q.push([p(i, j), p(i, j + 1), p(i + 1, j + 1)]);
          // Outermost (k = 99) outward; each one in, the other way.
          for (const t of q) tris.push((99 - k) % 2 ? [t[0], t[2], t[1]] : [t[0], t[1], t[2]]);
        }
    }
    const t0 = performance.now();
    const m = modelOf(tris);
    const ms = performance.now() - t0;
    process.stdout.write(`100 nested shells, ${m.T.length / 3} triangles: model with the gate in ${ms.toFixed(0)} ms\n`);
    expect(m.notes).toEqual([]);
    expect(ms).toBeLessThan(10_000);
  }, 120_000);
});
