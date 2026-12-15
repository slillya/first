// Plan 9.6, acceptance test a (second half): every fixture after random rigid motions applied in the kernel
// (tessellated afresh) is found by lookup and confirmed identical to its original and to nothing else.
// Fixtures with an odd index here, even ones in identity-motions-a.test.ts (the halves run in parallel).
// IDENTITY_FULL=1: 200 fixtures, 20 motions each; default 40 fixtures, 5 motions. IDENTITY_SEED picks the set.
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { buildFixture, makeFixtures } from "../src/identity/fixtures";
import { bodyOfSolid } from "../src/identity/solid";
import { ShapeIndex } from "../src/identity/lookup";
import { rng } from "../src/identity/hash";
import { emptyReport, formatReport, lookupAndConfirm, moved, randomMotion } from "../src/identity/testkit";
import type { Body } from "../src/identity/body";

const PART = 1;
const FULL = process.env.IDENTITY_FULL === "1";
const SEED = Number(process.env.IDENTITY_SEED ?? 97);
const COUNT = FULL ? 200 : 40, MOTIONS = FULL ? 20 : 5;

describe(`identity: rigid motions (${PART ? "odd" : "even"} fixtures, seed ${SEED})`, () => {
  beforeAll(initKernel);

  it(`finds and confirms every moved copy (${COUNT} fixtures, ${MOTIONS} motions)`, () => {
    const fixtures = makeFixtures(COUNT, SEED);
    const index = new ShapeIndex();
    const bodies = new Map<string, Body>();
    for (const f of fixtures) {
      const b = bodyOfSolid(buildFixture(f));
      bodies.set(f.id, b);
      index.add(f.id, b.key);
    }
    const report = emptyReport();
    fixtures.forEach((f, i) => {
      if (i % 2 !== PART) return;
      const shape = buildFixture(f);
      const r = rng(SEED * 1000 + i);
      for (let m = 0; m < MOTIONS; m++) {
        const motion = randomMotion(r);
        lookupAndConfirm(report, index, bodies, f.id, `${f.id} motion ${m}`, () => bodyOfSolid(moved(shape, motion)));
      }
    });
    console.log(formatReport(`a. rigid motions, ${PART ? "odd" : "even"} fixtures, seed ${SEED}`, report));
    expect(report.missedLookup).toEqual([]);
    expect(report.notConfirmed).toEqual([]);
    expect(report.wrongIdentical).toEqual([]);
  }, FULL ? 3_600_000 : 120_000);
});
