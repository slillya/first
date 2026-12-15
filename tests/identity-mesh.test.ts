// Plan 9.6, acceptance tests g and j: STL-like meshes of known solids at three chord tolerances, and review
// meshes, are found by lookup among exact keys and confirmed the same within their resolution (a mesh is never
// "identical"), with their measured deviation; timings of
// a key from a review mesh, a lookup among 100,000 keys and one confirmation.
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel, meshOfShape } from "./fixtures/parts";
import { buildFixture, makeFixtures, FAMILIES } from "../src/identity/fixtures";
import { bodyOfSolid } from "../src/identity/solid";
import { bodyOfMesh, shapeKeyOfMesh } from "../src/identity/body";
import { compare } from "../src/identity/compare";
import { ShapeIndex } from "../src/identity/lookup";
import { keyRanges, inRange, type ShapeKey } from "../src/identity/key";
import { maxOf, median, moved, randomMotion, stlLike } from "../src/identity/testkit";
import { rng } from "../src/identity/hash";
import type { Body } from "../src/identity/body";

const FULL = process.env.IDENTITY_FULL === "1";
const SEED = Number(process.env.IDENTITY_SEED ?? 97);
const COUNT = FULL ? 200 : FAMILIES.length;
const CHORDS = [0.01, 0.05, 0.2];
/**
 * The kernel's tessellator does not keep to the requested chord on spheres: measured up to 2.07 times
 * (solid.ts). A mesh is allowed 2.5 times its chord, plus the accuracy of the exact solid's own confirmation
 * surface against which it is measured.
 */
const CHORD_FACTOR = 2.5;

/** The same key at another size (for a crowded synthetic index). */
function scaledKey(k: ShapeKey, s: number): ShapeKey {
  return {
    ...k,
    volume: k.volume * s ** 3,
    area: k.area * s ** 2,
    centroid: k.centroid.map((x) => x * s) as ShapeKey["centroid"],
    volumeMoments: k.volumeMoments.map((x) => x * s ** 5) as ShapeKey["volumeMoments"],
    surfaceMoments: k.surfaceMoments.map((x) => x * s ** 4) as ShapeKey["surfaceMoments"],
    surfaceTrace: k.surfaceTrace * s ** 4,
    curvature: k.curvature * s,
    rmax: k.rmax * s,
    centroidOffset: k.centroidOffset * s,
  };
}

describe(`identity: meshes of known solids (seed ${SEED})`, () => {
  beforeAll(initKernel);
  const fixtures = makeFixtures(COUNT, SEED);
  const bodies = new Map<string, Body>();
  const index = new ShapeIndex();
  beforeAll(() => {
    for (const f of fixtures) {
      const b = bodyOfSolid(buildFixture(f));
      bodies.set(f.id, b);
      index.add(f.id, b.key);
    }
  }, FULL ? 1_800_000 : 300_000);

  it(`g. STL-like meshes at chords ${CHORDS.join(", ")} mm are found and confirmed (${COUNT} fixtures)`, () => {
    const wrong: string[] = [];
    const ratio: Record<number, number[]> = {};
    const sameWithin: string[] = [];
    const r = rng(SEED * 3 + 11);
    for (const f of fixtures) {
      const shape = buildFixture(f);
      const a = bodies.get(f.id)!;
      for (const chord of CHORDS) {
        const b = bodyOfMesh(stlLike(moved(shape, randomMotion(r)), chord));
        const cands = index.candidates(b.key);
        if (!cands.some((c) => c.id === f.id)) wrong.push(`${f.id} chord ${chord}: not found by lookup`);
        for (const c of cands) {
          if (c.id === f.id) continue;
          const o = compare(bodies.get(c.id)!, b, { faces: false });
          if (o.verdict === "identical") wrong.push(`${f.id} chord ${chord}: identical to ${c.id}`);
          else if (o.verdict === "same-within-tolerance") {
            // Soundness (fix round R2): the same within a resolution is allowed for a distinct fixture only if the
            // resolution is at least their true difference, measured here between the two exact solids.
            const truth = compare(bodies.get(c.id)!, a, { faces: false });
            const note = `${f.id} chord ${chord} ~ ${c.id}: same within ${o.resolution!.toPrecision(3)} mm, exact difference ${truth.maxDistance.toPrecision(3)} mm (${truth.verdict})`;
            if (!(o.resolution! >= truth.maxDistance)) wrong.push(`unsound: ${note}`);
            else sameWithin.push(note);
          }
        }
        const c = compare(a, b, { faces: false });
        (ratio[chord] ??= []).push(c.maxDistance / chord);
        if (c.verdict !== "same-within-tolerance") wrong.push(`${f.id} chord ${chord}: ${c.verdict} (${c.reason})`);
        else if (c.maxDistance > CHORD_FACTOR * chord + a.surface.accuracy)
          wrong.push(`${f.id} chord ${chord}: deviation ${c.maxDistance} above ${CHORD_FACTOR} x chord + ${a.surface.accuracy}`);
      }
    }
    console.log(
      `g. STL-like meshes, seed ${SEED}: ${fixtures.length * CHORDS.length} meshes; wrong ${wrong.length}; measured deviation / chord: ` +
        CHORDS.map((c) => `${c} mm median ${median(ratio[c]).toFixed(2)} max ${maxOf(ratio[c]).toFixed(2)}`).join("; ") +
        (sameWithin.length ? "\n  sound (distinct fixtures within the mesh's resolution):\n  " + sameWithin.join("\n  ") : "") +
        (wrong.length ? "\n  " + wrong.join("\n  ") : ""),
    );
    expect(wrong).toEqual([]);
  }, FULL ? 3_600_000 : 300_000);

  it("review meshes are found among exact keys and confirmed; per-quantity ranges hold the stored key", () => {
    const wrong: string[] = [];
    for (const f of fixtures) {
      const b = bodyOfMesh(meshOfShape(buildFixture(f)));
      if (!index.candidates(b.key).some((c) => c.id === f.id)) wrong.push(`${f.id}: review mesh not found`);
      const c = compare(bodies.get(f.id)!, b, { faces: false });
      if (c.verdict !== "same-within-tolerance") wrong.push(`${f.id}: review mesh ${c.verdict} (${c.reason})`);
      // The ranges a database query would use contain the stored key
      const k = bodies.get(f.id)!.key;
      const rg = keyRanges(b.key, k.accuracy, k.numeric);
      if (!inRange(k.volume, rg.volume) || !inRange(k.area, rg.area)) wrong.push(`${f.id}: stored key outside the query ranges`);
    }
    expect(wrong).toEqual([]);
  }, FULL ? 1_800_000 : 300_000);

  it("j. timings: key from a review mesh, lookup among 100,000 keys, one confirmation", () => {
    const keyMs: number[] = [], confirmMs: number[] = [], lookupMs: number[] = [];
    const big = new ShapeIndex();
    const r = rng(SEED * 5 + 2);
    const base = fixtures.map((f) => bodies.get(f.id)!.key);
    for (let i = 0; big.size < 100_000; i++) {
      const s = Math.exp(Math.log(0.2) + Math.log(25) * r());
      big.add(`synthetic-${i}`, scaledKey(base[i % base.length], s));
    }
    fixtures.forEach((f, i) => big.add(f.id, base[i]));
    let missed = 0;
    big.candidates(base[0]); // build the sorted lists once
    for (const f of fixtures.slice(0, FULL ? 40 : 13)) {
      const mesh = meshOfShape(buildFixture(f));
      let t = performance.now();
      const key = shapeKeyOfMesh(mesh);
      keyMs.push(performance.now() - t);
      t = performance.now();
      const cands = big.candidates(key);
      lookupMs.push(performance.now() - t);
      if (!cands.some((c) => c.id === f.id)) missed++;
      const b = bodyOfMesh(mesh);
      t = performance.now();
      compare(bodies.get(f.id)!, b, { faces: false });
      confirmMs.push(performance.now() - t);
    }
    const fmt = (xs: number[]) => `median ${median(xs).toFixed(1)} ms, max ${maxOf(xs).toFixed(1)} ms`;
    console.log(`j. timings, seed ${SEED}: key from review mesh ${fmt(keyMs)}; lookup among ${big.size} keys ${fmt(lookupMs)}; confirmation (review mesh against exact solid) ${fmt(confirmMs)}; missed ${missed}`);
    expect(missed).toBe(0);
  }, FULL ? 1_800_000 : 300_000);
});
