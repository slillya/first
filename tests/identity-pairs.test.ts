// Plan 9.6, acceptance tests b and i: no two distinct fixtures are confirmed identical (through lookup, and
// directly for each fixture's nearest neighbour by Likeness), size variants share their Family hash, and
// Family collisions between different fixture families are counted and listed.
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { buildFixture, makeFixtures, sizeVariant, type Fixture } from "../src/identity/fixtures";
import { bodyOfSolid } from "../src/identity/solid";
import { ShapeIndex } from "../src/identity/lookup";
import { compare } from "../src/identity/compare";
import { likenessDistance } from "../src/identity/likeness";
import type { Body } from "../src/identity/body";

const FULL = process.env.IDENTITY_FULL === "1";
const SEED = Number(process.env.IDENTITY_SEED ?? 97);
const COUNT = FULL ? 200 : 40;

/** Fixtures are distinct by construction when their families or rounded parameters differ. */
const signature = (f: Fixture) => `${f.family}:${JSON.stringify(f.params)}`;

describe(`identity: distinct fixtures and Family (seed ${SEED})`, () => {
  beforeAll(initKernel);
  let fixtures: Fixture[] = [];
  const bodies = new Map<string, Body>();

  beforeAll(() => {
    fixtures = makeFixtures(COUNT, SEED);
    for (const f of fixtures) bodies.set(f.id, bodyOfSolid(buildFixture(f)));
  }, FULL ? 1_800_000 : 300_000);

  it("fixtures are distinct by their parameters", () => {
    expect(new Set(fixtures.map(signature)).size).toBe(fixtures.length);
  });

  it(`b. no pair of distinct fixtures is identical (${COUNT} fixtures)`, () => {
    const index = new ShapeIndex();
    for (const f of fixtures) index.add(f.id, bodies.get(f.id)!.key);
    let candidatePairs = 0, compared = 0;
    const identical: string[] = [];
    const verdicts: Record<string, number> = {};
    const seen = new Set<string>();
    const check = (x: string, y: string) => {
      const pair = x < y ? `${x}|${y}` : `${y}|${x}`;
      if (x === y || seen.has(pair)) return;
      seen.add(pair);
      compared++;
      const r = compare(bodies.get(x)!, bodies.get(y)!, { faces: false });
      verdicts[r.verdict] = (verdicts[r.verdict] ?? 0) + 1;
      if (r.verdict === "identical") identical.push(`${pair}: ${r.reason}`);
    };
    // Through lookup: every candidate of every fixture
    for (const f of fixtures)
      for (const c of index.candidates(bodies.get(f.id)!.key))
        if (c.id !== f.id) {
          candidatePairs++;
          check(f.id, c.id);
        }
    // Directly: each fixture against its nearest other fixture by Likeness (the hardest pair for the lookup to
    // have let through)
    for (const f of fixtures) {
      let best = "", bd = Infinity;
      for (const g of fixtures) {
        if (g.id === f.id) continue;
        const d = likenessDistance(bodies.get(f.id)!.key.likeness, bodies.get(g.id)!.key.likeness);
        if (d < bd) [best, bd] = [g.id, d];
      }
      check(f.id, best);
    }
    const pairs = (fixtures.length * (fixtures.length - 1)) / 2;
    console.log(`b. distinct pairs, seed ${SEED}: ${pairs} pairs; ${candidatePairs} candidate hits from lookup; ${compared} confirmations; identical ${identical.length}; verdicts ${JSON.stringify(verdicts)}`);
    expect(identical).toEqual([]);
  }, FULL ? 1_800_000 : 300_000);

  it("i. size variants share the Family hash; collisions between fixture families are listed", () => {
    const missing: string[] = [];
    let variants = 0;
    for (const f of fixtures) {
      const v = sizeVariant(f, SEED * 7919 + variants);
      variants++;
      const fam = bodies.get(f.id)!.key.family;
      const famV = bodyOfSolid(buildFixture(v)).key.family;
      if (fam !== famV) missing.push(`${f.id} ${JSON.stringify(f.params)} vs ${JSON.stringify(v.params)}`);
    }
    // Collisions: one hash shared by fixtures of different families
    const byHash = new Map<string, Set<string>>();
    for (const f of fixtures) {
      const h = bodies.get(f.id)!.key.family!;
      if (!byHash.has(h)) byHash.set(h, new Set());
      byHash.get(h)!.add(f.family);
    }
    const collisions = [...byHash.entries()].filter(([, s]) => s.size > 1).map(([h, s]) => `${h}: ${[...s].sort().join(" + ")}`);
    let collidingPairs = 0;
    for (let i = 0; i < fixtures.length; i++)
      for (let j = i + 1; j < fixtures.length; j++)
        if (fixtures[i].family !== fixtures[j].family && bodies.get(fixtures[i].id)!.key.family === bodies.get(fixtures[j].id)!.key.family) collidingPairs++;
    console.log(
      `i. Family, seed ${SEED}: size variants sharing their Family ${variants - missing.length}/${variants}; ${byHash.size} distinct hashes; ` +
        `${collisions.length} hashes shared across fixture families (${collidingPairs} pairs)${collisions.length ? ":\n  " + collisions.join("\n  ") : ""}`,
    );
    expect(missing).toEqual([]);
  }, FULL ? 1_800_000 : 300_000);
});
