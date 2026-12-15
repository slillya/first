// Plan 9.6, acceptance tests c and h: planted changes (a hole moved 0.1 mm, a fillet grown 0.2 mm, a hole
// added, a length grown 0.5%) are reported as changed, with the largest difference within 10% of its analytic
// value plus the stated accuracy, and the original is the nearest neighbour of the changed copy by Likeness.
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { buildFixture, buildParams, CHANGE_FAMILY, makeFixtures, plantChange, type Change, type Fixture } from "../src/identity/fixtures";
import { bodyOfSolid } from "../src/identity/solid";
import { ShapeIndex } from "../src/identity/lookup";
import { compare } from "../src/identity/compare";
import { likenessDistance } from "../src/identity/likeness";
import { moved, randomMotion } from "../src/identity/testkit";
import { rng } from "../src/identity/hash";
import type { Body } from "../src/identity/body";

const FULL = process.env.IDENTITY_FULL === "1";
const SEED = Number(process.env.IDENTITY_SEED ?? 97);
const COUNT = FULL ? 200 : 40;
const CHANGES: Change[] = ["move-hole", "grow-fillet", "add-hole", "lengthen"];

describe(`identity: planted changes (seed ${SEED})`, () => {
  beforeAll(initKernel);

  it(`c, h. changed copies are changed, measured to within 10% + accuracy, and nearest by Likeness`, () => {
    const fixtures = makeFixtures(COUNT, SEED);
    const bodies = new Map<string, Body>();
    for (const f of fixtures) bodies.set(f.id, bodyOfSolid(buildFixture(f)));
    const index = new ShapeIndex();
    for (const f of fixtures) index.add(f.id, bodies.get(f.id)!.key);
    const failures: string[] = [];
    const rows: string[] = [];
    let copies = 0, nearest = 0, foundIdentical = 0;
    const worst: Record<string, number> = {};
    const r = rng(SEED * 31 + 5);
    for (const change of CHANGES) {
      for (const f of fixtures.filter((x: Fixture) => x.family === CHANGE_FAMILY[change])) {
        const { params, analytic } = plantChange(f, change);
        // The changed copy is also moved, so nothing is found by coordinates alone.
        const copy = bodyOfSolid(moved(buildParams(f.family, params), randomMotion(r)));
        copies++;
        const a = bodies.get(f.id)!;
        const c = compare(a, copy);
        // Stated accuracy of the measurement: the tolerance of the comparison (sum of both surfaces' accuracy).
        const allowed = 0.1 * analytic + c.tolerance;
        const err = Math.abs(c.maxDistance - analytic);
        worst[change] = Math.max(worst[change] ?? 0, err / analytic);
        rows.push(`${f.id} ${change}: ${c.verdict} ${c.maxDistance.toFixed(4)} mm vs analytic ${analytic.toFixed(4)} (allowed +-${allowed.toFixed(4)}), faces +${c.faces?.added.length ?? 0} -${c.faces?.removed.length ?? 0} moved ${c.faces?.moved.length ?? 0} modified ${c.faces?.modified.length ?? 0}`);
        if (c.verdict !== "changed") failures.push(`${f.id} ${change}: ${c.verdict} (${c.reason})`);
        else if (err > allowed) failures.push(`${f.id} ${change}: largest difference ${c.maxDistance} vs analytic ${analytic}, allowed ${allowed}`);
        // No candidate from the lookup may be confirmed identical to a changed copy.
        for (const cand of index.candidates(copy.key))
          if (compare(bodies.get(cand.id)!, copy, { faces: false }).verdict === "identical") {
            foundIdentical++;
            failures.push(`${f.id} ${change}: confirmed identical to ${cand.id}`);
          }
        // h. Likeness: the original is the nearest of all fixtures
        let best = "", bd = Infinity;
        for (const g of fixtures) {
          const d = likenessDistance(copy.key.likeness, bodies.get(g.id)!.key.likeness);
          if (d < bd) [best, bd] = [g.id, d];
        }
        if (best === f.id) nearest++;
        else rows.push(`  nearest by Likeness: ${best} (original ${f.id})`);
      }
    }
    console.log(
      `c. planted changes, seed ${SEED}: ${copies} copies; failures ${failures.length}; identical among candidates ${foundIdentical}; ` +
        `largest relative error of the largest difference per change ${JSON.stringify(Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, +v.toFixed(4)])))}\n  ` +
        rows.join("\n  "),
    );
    console.log(`h. Likeness, seed ${SEED}: original nearest for ${nearest}/${copies} = ${((100 * nearest) / copies).toFixed(1)}%`);
    expect(failures).toEqual([]);
    expect(nearest / copies).toBeGreaterThanOrEqual(0.95);
  }, FULL ? 1_800_000 : 300_000);
});
