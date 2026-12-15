// Plan 9.6, acceptance test a (format part): every fixture written to STEP in millimetres and in inches, read
// back (the reader converts to millimetres), is found by lookup and confirmed identical to its original only.
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { buildFixture, makeFixtures } from "../src/identity/fixtures";
import { bodyOfSolid } from "../src/identity/solid";
import { ShapeIndex } from "../src/identity/lookup";
import { emptyReport, formatReport, lookupAndConfirm, stepRoundTrip, stepText } from "../src/identity/testkit";
import type { Body } from "../src/identity/body";

const FULL = process.env.IDENTITY_FULL === "1";
const SEED = Number(process.env.IDENTITY_SEED ?? 97);
const COUNT = FULL ? 200 : 40;

describe(`identity: STEP write and read (seed ${SEED})`, () => {
  beforeAll(initKernel);

  it("writes inches into the file when asked (not millimetres relabelled)", async () => {
    const shape = buildFixture(makeFixtures(13, SEED)[9]); // a cube of side a
    const a = makeFixtures(13, SEED)[9].params.a as number;
    const inch = await stepText(shape, "INCH");
    expect(inch).toMatch(/INCH/);
    // A corner coordinate of the cube in inches appears in the file
    const want = (a / 25.4).toFixed(6);
    expect(inch.includes(want.slice(0, want.length - 1))).toBe(true);
    const mm = await stepText(shape, "MM");
    expect(mm).not.toMatch(/INCH/);
  });

  it(`finds and confirms every STEP copy, millimetres and inches (${COUNT} fixtures)`, async () => {
    const fixtures = makeFixtures(COUNT, SEED);
    const index = new ShapeIndex();
    const bodies = new Map<string, Body>();
    for (const f of fixtures) {
      const b = bodyOfSolid(buildFixture(f));
      bodies.set(f.id, b);
      index.add(f.id, b.key);
    }
    const report = emptyReport();
    for (const f of fixtures) {
      const shape = buildFixture(f);
      for (const unit of ["MM", "INCH"] as const) {
        const back = await stepRoundTrip(shape, unit);
        lookupAndConfirm(report, index, bodies, f.id, `${f.id} STEP ${unit}`, () => bodyOfSolid(back));
      }
    }
    console.log(formatReport(`a. STEP round trip (mm and inch), seed ${SEED}`, report));
    expect(report.missedLookup).toEqual([]);
    expect(report.notConfirmed).toEqual([]);
    expect(report.wrongIdentical).toEqual([]);
  }, FULL ? 3_600_000 : 300_000);
});
