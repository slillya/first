// P2 of package 99 part B (specification 2.2): how exact are the hole diameters the recogniser reads from a STEP file?
// 200 blind and through holes of tabled nominal sizes from 1 to 30 mm, in plates and in cylinders, are written to STEP by
// the kernel, read back through the ingestion path (analyzeBytes) and recognised. The count tolerance assumes an exact
// solid (0.0015 mm), so the largest |recognised - true| diameter must be at most 0.0005 mm. Nothing here is rounded,
// skipped or widened: if the recogniser fits radii to the tessellation, this test fails and says by how much.
import { beforeAll, describe, expect, it } from "vitest";
import { exportSTEP, makeBox, makeCylinder } from "replicad";
import type { Shape3D } from "replicad";
import { importAsset } from "../src/kernel/importer";
import { reviewMeshOf } from "../src/review/brep";
import { analyzeBytes } from "../pipeline/ingest/analysis";
import { HYPOTHESES } from "../src/standards";
import { initKernel } from "./fixtures/parts";

const N_HOLES = 200;
const LIMIT = 0.0005;

/** The distinct tabled nominal diameters from 1 to 30 mm (the hypotheses' alternatives), 1e-6 apart or more. */
function nominals(): number[] {
  const all = HYPOTHESES.flatMap((h) => h.alts.map((a) => a.d)).filter((d) => d >= 1 && d <= 30).sort((a, b) => a - b);
  const out: number[] = [];
  for (const d of all) if (!out.length || d - out[out.length - 1] >= 1e-6) out.push(d);
  return out;
}

interface Case { id: number; d: number; body: "plate" | "cylinder"; through: boolean }

/** 200 cases spread evenly over the nominals, the four combinations of body and hole cycled so that every size meets each as far as the count allows. */
function cases(): Case[] {
  const nom = nominals();
  const out: Case[] = [];
  for (let i = 0; i < N_HOLES; i++) {
    const d = nom[Math.min(nom.length - 1, Math.floor((i * nom.length) / N_HOLES))];
    out.push({ id: i, d, body: i % 2 === 0 ? "plate" : "cylinder", through: (i >> 1) % 2 === 0 });
  }
  return out;
}

function part(c: Case): Shape3D {
  const D = c.d + 16, T = 14, depth = c.through ? T : 6;
  const body = c.body === "plate" ? makeBox([-D, -D * 0.7, 0], [D, D * 0.7, T]) : makeCylinder(D, T, [0, 0, 0], [0, 0, 1]);
  const tool = makeCylinder(c.d / 2, depth + 2, [0, 0, T - depth], [0, 0, 1]); // from the bottom of the hole, 2 mm above the top face
  // the blind hole is cut from the top face: its tool starts at T - depth and runs out through the top
  return body.cut(tool);
}

describe("P2: the diameters the recogniser reads from STEP", () => {
  beforeAll(initKernel, 60_000);

  it(`largest |recognised - true| over ${N_HOLES} planted holes is at most ${LIMIT} mm`, async () => {
    const loader = async () => async (data: ArrayBuffer) => reviewMeshOf(await importAsset("step", data));
    const errors: { c: Case; got: number | null; err: number }[] = [];
    for (const c of cases()) {
      const blob = exportSTEP([{ shape: part(c), name: "part" }], { unit: "MM", modelUnit: "MM" });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const r = await analyzeBytes({ format: "step", bytes, maxTriangles: 2_000_000 }, loader);
      if (!r.ok) { errors.push({ c, got: null, err: Infinity }); continue; }
      const holes = r.part.features.filter((f) => f.type === "hole");
      // the plate or cylinder carries exactly one hole: take the recognised hole nearest in diameter, so a missed hole shows as a large error
      const got = holes.length ? holes.map((h) => (h as { diameter: number }).diameter).sort((a, b) => Math.abs(a - c.d) - Math.abs(b - c.d))[0] : null;
      errors.push({ c, got, err: got === null ? Infinity : Math.abs(got - c.d) });
    }
    errors.sort((a, b) => b.err - a.err);
    const worst = errors.slice(0, 3).map((e) => `d ${e.c.d} (${e.c.body}, ${e.c.through ? "through" : "blind"}): recognised ${e.got}, error ${e.err}`);
    console.log(`P2: largest error ${errors[0].err} mm; worst three: ${worst.join(" | ")}`);
    expect(errors.length).toBe(N_HOLES);
    expect(errors[0].err, worst.join("\n")).toBeLessThanOrEqual(LIMIT);
  }, 600_000);
});
