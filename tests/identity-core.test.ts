// Plan 9.6: kernel-free checks of the identity core. Untrusted geometry gives a plain error or "not determined",
// never a deep exception or a wrong "identical"; keys of a mesh do not depend on its pose, vertex order or
// orientation; lookup ranges; determinism.
import { describe, expect, it, vi } from "vitest";
import { bodyOfMesh, shapeKeyOfMesh } from "../src/identity/body";
import { collectionMatchSentence, compare, matchSentence, type Comparison } from "../src/identity/compare";
import { IdentityInputError, MAX_COORD, surfaceFromMesh } from "../src/identity/surface";
import { ShapeIndex } from "../src/identity/lookup";
import { keyRanges, keysAgree } from "../src/identity/key";
import { axisAngle, apply3 } from "../src/identity/linalg";
import { likenessDistance } from "../src/identity/likeness";
import type { Vec3 } from "../src/review/types";

vi.setConfig({ testTimeout: 300_000 });

/** Closed box mesh, each face split into n x n quads (two triangles each), outward normals. */
function boxMesh(sx: number, sy: number, sz: number, n = 2, at: Vec3 = [0, 0, 0]): { positions: number[]; indices: number[] } {
  const positions: number[] = [], indices: number[] = [];
  const faces: { o: Vec3; u: Vec3; v: Vec3 }[] = [
    { o: [0, 0, 0], u: [0, sy, 0], v: [sx, 0, 0] }, // z = 0, normal -z
    { o: [0, 0, sz], u: [sx, 0, 0], v: [0, sy, 0] }, // z = sz, +z
    { o: [0, 0, 0], u: [sx, 0, 0], v: [0, 0, sz] }, // y = 0, -y
    { o: [0, sy, 0], u: [0, 0, sz], v: [sx, 0, 0] }, // y = sy, +y
    { o: [0, 0, 0], u: [0, 0, sz], v: [0, sy, 0] }, // x = 0, -x
    { o: [sx, 0, 0], u: [0, sy, 0], v: [0, 0, sz] }, // x = sx, +x
  ];
  for (const f of faces) {
    const base = positions.length / 3;
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n; j++)
        for (let k = 0; k < 3; k++) positions.push(at[k] + f.o[k] + (f.u[k] * i) / n + (f.v[k] * j) / n);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const a = base + i * (n + 1) + j, b = a + n + 1, c = b + 1, d = a + 1;
        indices.push(a, b, c, a, c, d);
      }
  }
  return { positions, indices };
}

function transformed(m: { positions: number[]; indices: number[] }, axis: Vec3, angle: number, t: Vec3) {
  const l = Math.hypot(...axis);
  const R = axisAngle([axis[0] / l, axis[1] / l, axis[2] / l], angle);
  const positions: number[] = [];
  for (let i = 0; i < m.positions.length; i += 3) {
    const q = apply3(R, [m.positions[i], m.positions[i + 1], m.positions[i + 2]]);
    positions.push(q[0] + t[0], q[1] + t[1], q[2] + t[2]);
  }
  return { positions, indices: [...m.indices] };
}

/** Two meshes as one (their vertices are welded where they coincide). */
function join(a: { positions: number[]; indices: number[] }, b: { positions: number[]; indices: number[] }) {
  return { positions: [...a.positions, ...b.positions], indices: [...a.indices, ...b.indices.map((i) => i + a.positions.length / 3)] };
}

/** The same mesh with every triangle turned around. */
function inverted(m: { positions: number[]; indices: number[] }) {
  return { positions: m.positions, indices: m.indices.map((_, k, x) => x[k - (k % 3) + [0, 2, 1][k % 3]]) };
}

const expectInputError = (f: () => unknown, pattern: RegExp) => {
  let err: unknown = null;
  try {
    f();
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(IdentityInputError);
  expect((err as Error).message).toMatch(pattern);
};

describe("identity core: untrusted geometry", () => {
  it("rejects NaN, infinite and huge coordinates with a plain reason", () => {
    const m = boxMesh(10, 20, 30);
    expectInputError(() => surfaceFromMesh({ positions: m.positions.map((x, i) => (i === 7 ? NaN : x)), indices: m.indices }), /finite|NaN/i);
    expectInputError(() => surfaceFromMesh({ positions: m.positions.map((x, i) => (i === 7 ? Infinity : x)), indices: m.indices }), /finite|NaN/i);
    expectInputError(() => surfaceFromMesh({ positions: m.positions.map((x) => x * 1e6), indices: m.indices }), /reaches .* mm/);
    expect(MAX_COORD).toBe(1e6);
  });

  it("rejects empty, malformed and out-of-range input", () => {
    expectInputError(() => surfaceFromMesh({ positions: [] }), /no vertices/);
    expectInputError(() => surfaceFromMesh({ positions: [0, 0, 0, 1] }), /multiple of 3/);
    const m = boxMesh(10, 20, 30);
    expectInputError(() => surfaceFromMesh({ positions: m.positions, indices: m.indices.map((i, k) => (k === 5 ? 10_000 : i)) }), /index|range/i);
  });

  it("rejects an open mesh, a mesh of degenerate triangles and a flat (zero volume) mesh", () => {
    const m = boxMesh(10, 20, 30);
    expectInputError(() => surfaceFromMesh({ positions: m.positions, indices: m.indices.slice(0, -3) }), /not closed/);
    expectInputError(() => surfaceFromMesh({ positions: [0, 0, 0, 1, 1, 1, 2, 2, 2, 0, 0, 0, 1, 1, 1, 2, 2, 2], indices: [0, 1, 2, 3, 4, 5] }), /triangles|volume|closed/);
    // Two triangles and the same two reversed: closed and consistently oriented, but encloses nothing
    const sheet = { positions: [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0], indices: [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2] };
    expectInputError(() => surfaceFromMesh(sheet), /volume|triangles/);
    // Two boxes sharing vertices along a common face: edges used by four triangles (non-manifold)
    const a = boxMesh(20, 20, 20, 2), b = boxMesh(20, 20, 20, 2, [10, 0, 0]);
    expectInputError(() => surfaceFromMesh({ positions: [...a.positions, ...b.positions], indices: [...a.indices, ...b.indices.map((i) => i + a.positions.length / 3)] }), /not closed/);
  });

  it("turns an inside-out mesh around and gives the same key", () => {
    const m = boxMesh(10, 20, 30, 3);
    const flipped = { positions: m.positions, indices: m.indices.map((_, k, a) => a[k - (k % 3) + [0, 2, 1][k % 3]]) };
    const a = shapeKeyOfMesh(m), b = shapeKeyOfMesh(flipped);
    expect(b.volume).toBeCloseTo(a.volume, 9);
    expect(keysAgree(a, b)).toBe(true);
  });

  it("a self-intersecting mesh (two overlapping boxes in one mesh) is refused as two bodies that cross", () => {
    // offset so that no vertex of one box coincides with a vertex of the other
    const a = boxMesh(20, 20, 20, 2), b = boxMesh(20, 20, 20, 2, [10.3, 0.7, 0.4]);
    expectInputError(() => bodyOfMesh(join(a, b)), /cross each other/);
  });

  it("R8: a body nested inside another facing the same way is refused; a true cavity is accepted", () => {
    const outer = boxMesh(30, 30, 30, 2), inner = boxMesh(10, 10, 10, 2, [10, 10, 10]);
    expectInputError(() => bodyOfMesh(join(outer, inner)), /a body lies inside another body/);
    // the same inner box facing inward is a cavity: the volume is the difference
    const body = bodyOfMesh(join(outer, inverted(inner)));
    expect(body.key.volume).toBeCloseTo(27000 - 1000, 6);
    // and a body inside that cavity (facing outward) is valid again
    const ball = boxMesh(4, 4, 4, 2, [13, 13, 13]);
    expect(bodyOfMesh(join(join(outer, inverted(inner)), ball)).key.volume).toBeCloseTo(27000 - 1000 + 64, 6);
  });

  it("R8: a second shell turned inside out (not a cavity) is refused for that reason, not as flat", () => {
    const a = boxMesh(10, 10, 10, 2), b = inverted(boxMesh(10, 10, 10, 2, [30, 0, 0]));
    expectInputError(() => bodyOfMesh(join(a, b)), /inside out/);
    // the whole mesh inside out is turned around
    expect(bodyOfMesh(inverted(join(a, boxMesh(10, 10, 10, 2, [30, 0, 0])))).key.volume).toBeCloseTo(2000, 6);
  });

  it("R8: bodies that share only a vertex are accepted, with a note in the comparison", () => {
    const a = boxMesh(10, 10, 10, 2), b = boxMesh(10, 10, 10, 2, [10, 10, 10]);
    const body = bodyOfMesh(join(a, b));
    expect(body.key.volume).toBeCloseTo(2000, 6);
    const c = compare(body, body);
    expect(c.notes.join(" ")).toMatch(/share.*only/);
  });

  it("a key with invalid numbers gives not-determined, not an exception", () => {
    const a = bodyOfMesh(boxMesh(10, 20, 30));
    const bad = { ...a, key: { ...a.key, volume: NaN } };
    const c = compare(a, bad);
    expect(c.verdict).toBe("not-determined");
    expect(c.reason).toMatch(/valid volume/);
  });
});

describe("identity core: keys and lookup", () => {
  it("a mesh key does not depend on pose or vertex order; compare finds the motion", () => {
    const m = boxMesh(12, 30, 45, 3);
    const moved = transformed(m, [1, 2, 3], 1.1, [100, -40, 7]);
    const a = bodyOfMesh(m), b = bodyOfMesh(moved);
    expect(keysAgree(a.key, b.key)).toBe(true);
    const c = compare(a, b);
    // A mesh is never "identical": the same within its resolution
    expect(c.verdict).toBe("same-within-tolerance");
    expect(c.maxDistance).toBeLessThanOrEqual(c.tolerance);
    expect(c.resolution).toBeGreaterThanOrEqual(c.maxDistance);
    // R10: the estimate's limit is stated in the result; the registry wording is about shape only
    expect(c.resolutionBasis).toBe("estimated from the mesh");
    expect(c.reason).toMatch(/chordal tessellation/);
    expect(c.reason).toMatch(/state (its|the) accuracy/);
    const said = matchSentence("P-17", c);
    expect(said).toMatch(/^matches part P-17 in the registry \(shape only\)/);
    expect(said).not.toMatch(/yours/i);
    const stated = compare(bodyOfMesh(m, { accuracy: 0.01 }), bodyOfMesh(moved, { accuracy: 0.01 }));
    expect(stated.resolutionBasis).toBe("stated");
    expect(stated.reason).not.toMatch(/chordal tessellation/);
  });

  it("lookup finds the stored key, and per-quantity ranges contain it; a different box is not a candidate", () => {
    const index = new ShapeIndex();
    const sizes: Vec3[] = [[10, 20, 30], [10, 20, 31], [10, 21, 30], [11, 20, 30], [20, 20, 20]];
    sizes.forEach((s, i) => index.add(`box-${i}`, shapeKeyOfMesh(boxMesh(...s))));
    const q = shapeKeyOfMesh(transformed(boxMesh(10, 20, 30, 4), [0, 1, 1], 0.4, [5, 5, 5]));
    expect(index.candidates(q).map((c) => c.id)).toEqual(["box-0"]);
    const k = shapeKeyOfMesh(boxMesh(10, 20, 30));
    const r = keyRanges(q, k.accuracy, k.numeric);
    expect(k.volume).toBeGreaterThanOrEqual(r.volume[0]);
    expect(k.volume).toBeLessThanOrEqual(r.volume[1]);
    expect(k.area).toBeGreaterThanOrEqual(r.area[0]);
    expect(k.area).toBeLessThanOrEqual(r.area[1]);
    // The same shape at twice the size is found only at any scale
    const twice = shapeKeyOfMesh(boxMesh(20, 40, 60));
    expect(index.candidates(twice)).toEqual([]);
    expect(index.candidatesAtAnyScale(twice).map((c) => c.id)).toEqual(["box-0"]);
  });

  it("keys and likeness are deterministic (same input, same numbers and code)", () => {
    const a = shapeKeyOfMesh(boxMesh(10, 20, 30, 3)), b = shapeKeyOfMesh(boxMesh(10, 20, 30, 3));
    expect(b).toEqual(a);
    expect(likenessDistance(a.likeness, b.likeness)).toBe(0);
    expect(a.code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
  });
});

describe("R16: match sentences for the registry and for the collection", () => {
  const cases: [Comparison["verdict"], RegExp, RegExp][] = [
    ["identical", /^matches part P-1 in the registry \(shape only\): why$/, /^the same shape as item C-1 in the collection \(shape only\): why$/],
    ["same-within-tolerance", /^matches part P-1 in the registry \(shape only\)/, /^the same shape as item C-1 in the collection \(shape only\)/],
    ["opposite-hand", /^the mirror image of part P-1 in the registry \(shape only\)/, /^the mirror image of item C-1 in the collection \(shape only\)/],
    ["scaled", /^part P-1 in the registry at another scale \(shape only\)/, /^item C-1 in the collection at another scale \(shape only\)/],
    ["changed", /^a changed form of part P-1 in the registry \(shape only\)/, /^a changed form of item C-1 in the collection \(shape only\)/],
    ["different", /^does not match part P-1 in the registry: why$/, /^does not match item C-1 in the collection: why$/],
    ["not-determined", /^not determined against part P-1 in the registry: why$/, /^not determined against item C-1 in the collection: why$/],
  ];
  for (const [verdict, reg, col] of cases)
    it(`${verdict}`, () => {
      const c = { verdict, reason: "why" } as Comparison;
      expect(matchSentence("P-1", c)).toMatch(reg);
      const s = collectionMatchSentence("C-1", c);
      expect(s).toMatch(col);
      expect(s).not.toMatch(/registry|yours|owner|licen|http/i);
    });
});

