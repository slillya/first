// Fix round, R3 and R4: the reported difference of a changed copy is right (or given only as a bound), and the
// edge of the tolerance is "not determined", not "changed".
// R3: 300 seeded local changes (a hole moved or enlarged, a boss or a pad added; thin and thick plates; sizes
// from 2.5 tolerances to 5 mm) on moved exact copies: the reported largest difference must lie within 10% plus
// the tolerance of the value worked out from the construction, on the changed feature, in at least 95% of cases.
// R4: 300 true copies and 300 changes of 1.5 tolerances, all as STL meshes: the share landing in each zone.
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { bodyOfSolid } from "../src/identity/solid";
import { bodyOfMesh } from "../src/identity/body";
import { compare, type Comparison } from "../src/identity/compare";
import { LOCAL_CHANGES, plantedPlate } from "../src/identity/fixtures";
import { moved, randomMotion, stlLike } from "../src/identity/testkit";
import { rng } from "../src/identity/hash";

const SEED = Number(process.env.IDENTITY_SEED ?? 97);
/** These two run 300 and 600 comparisons each, so they get more than the 300 s of the others. */
const TIMEOUT = 1_200_000;

const zone = (c: Comparison) =>
  c.verdict === "identical" || c.verdict === "same-within-tolerance" ? "same" : c.verdict === "not-determined" && /edge of what/.test(c.reason) ? "edge" : c.verdict;

describe(`identity: planted changes and the edge of tolerance (seed ${SEED})`, () => {
  beforeAll(initKernel);

  it("R3: 300 planted local changes: the largest difference within 10% + tolerance of the analytic value, on the feature, in >= 95%", () => {
    const r = rng(SEED * 61 + 9);
    const misses: string[] = [];
    const tally: Record<string, { n: number; hit: number }> = {};
    let hits = 0;
    const N = 300;
    for (let i = 0; i < N; i++) {
      const kind = LOCAL_CHANGES[i % LOCAL_CHANGES.length];
      const thin = Math.floor(i / LOCAL_CHANGES.length) % 2 === 0;
      // the size is drawn after the base, whose tolerance sets its lower end: 2.5 tolerances to 5 mm, log-uniform
      const probe = plantedPlate(rng(SEED * 1000 + i), kind, 1, thin);
      const tol0 = 2 * bodyOfSolid(probe.base).surface.accuracy;
      const lo = 2.5 * tol0, hi = 5;
      const size = Math.exp(Math.log(lo) + (Math.log(hi) - Math.log(lo)) * r());
      const p = plantedPlate(rng(SEED * 1000 + i), kind, size, thin);
      const a = bodyOfSolid(p.base);
      const c = compare(a, bodyOfSolid(moved(p.changed, randomMotion(r))), { faces: false });
      const key = `${kind} ${thin ? "thin" : "thick"}`;
      tally[key] ??= { n: 0, hit: 0 };
      tally[key].n++;
      const reported = c.difference && c.difference.bound === "measured" ? c.difference.value : NaN;
      const valueOk = Math.abs(reported - p.analytic) <= 0.1 * p.analytic + c.tolerance;
      const w = c.where?.a;
      const off = w ? Math.hypot(w[0] - p.region.x, w[1] - p.region.y) - p.region.r : Infinity;
      const placeOk = off <= 2 * c.tolerance + 0.05 * p.analytic;
      if (c.verdict === "changed" && valueOk && placeOk) {
        hits++;
        tally[key].hit++;
      } else
        misses.push(
          `${i} ${p.describe}: ${c.verdict}, reported ${c.difference ? `${c.difference.bound} ${c.difference.value.toPrecision(4)}` : "none"} (max ${c.maxDistance.toPrecision(4)}), analytic ${p.analytic.toPrecision(4)}, tol ${c.tolerance.toPrecision(3)}, ${placeOk ? "on the feature" : `${off.toFixed(2)} mm off the feature`}, share ${(100 * c.alignedShare).toFixed(1)}%`,
        );
    }
    const table = Object.entries(tally).map(([k, v]) => `  ${k.padEnd(20)} ${v.hit}/${v.n}`).join("\n");
    console.log(`R3 planted local changes, seed ${SEED}: ${hits}/${N} within 10% + tolerance and on the feature\n${table}${misses.length ? `\nmisses:\n  ${misses.join("\n  ")}` : ""}`);
    expect(hits / N).toBeGreaterThanOrEqual(0.95);
  }, TIMEOUT);

  it("R4: 600 STL cases (300 true copies, 300 changes of 1.5 tolerances): share in each zone", () => {
    const r = rng(SEED * 67 + 3);
    const chords = [0.01, 0.02, 0.05, 0.1, 0.2];
    const zones: Record<string, Record<string, number>> = { copy: {}, "1.5 tol change": {} };
    const otherNd: Record<string, { n: number; example: string }> = {};
    const wrong: string[] = [];
    const N = 300;
    for (let i = 0; i < N; i++) {
      const kind = i % 2 === 0 ? "hole-enlarged" : "boss";
      const thin = i % 4 < 2;
      const chord = chords[i % chords.length];
      const p0 = plantedPlate(rng(SEED * 2000 + i), kind, 1, thin);
      const a = bodyOfSolid(p0.base);
      const motion = randomMotion(r);
      const copy = bodyOfMesh(stlLike(moved(p0.base, motion), chord));
      const cc = compare(a, copy, { faces: false });
      zones.copy[zone(cc)] = (zones.copy[zone(cc)] ?? 0) + 1;
      if (cc.verdict === "different" || cc.verdict === "changed") wrong.push(`${i} copy at chord ${chord} called ${cc.verdict} (${cc.reason})`);
      // the change is 1.5 times the tolerance of the copy's comparison (the same chord gives about the same accuracy)
      const size = 1.5 * cc.tolerance;
      const p = plantedPlate(rng(SEED * 2000 + i), kind, size, thin);
      const ch = compare(a, bodyOfMesh(stlLike(moved(p.changed, motion), chord)), { faces: false });
      const z = zone(ch);
      zones["1.5 tol change"][z] = (zones["1.5 tol change"][z] ?? 0) + 1;
      if (z === "not-determined") {
        // R15: the reason, by its kind, with the first example of each
        const kind = /hand is not decided/.test(ch.reason) ? "hand not decided (nearly mirror-symmetric)" : /keys agree but no alignment/.test(ch.reason) ? "keys agree, no alignment" : /comparison failed/.test(ch.reason) ? "comparison failed" : ch.reason.slice(0, 60);
        const e = (otherNd[kind] ??= { n: 0, example: `${i} ${p.describe}, chord ${chord}, change ${size.toPrecision(3)}: ${ch.reason}` });
        e.n++;
      }
      if (ch.verdict === "identical") wrong.push(`${i} change called identical`);
      if (ch.verdict === "same-within-tolerance" && !(ch.resolution! >= size)) wrong.push(`${i} change of ${size} called the same within ${ch.resolution}`);
    }
    const line = (k: string) => `  ${k.padEnd(15)} ` + ["same", "edge", "changed", "different", "scaled", "opposite-hand", "not-determined"].map((z) => `${z} ${(((zones[k][z] ?? 0) / N) * 100).toFixed(1)}%`).join(", ");
    console.log(`R4 zones over ${2 * N} STL cases, seed ${SEED}:\n${line("copy")}\n${line("1.5 tol change")}\n  not determined, other than the edge zone, by reason:\n${Object.entries(otherNd).map(([k, v]) => `    ${k}: ${v.n} (${((100 * v.n) / N).toFixed(1)}%), e.g. ${v.example}`).join("\n")}${wrong.length ? `\nwrong:\n  ${wrong.join("\n  ")}` : ""}`);
    expect(wrong, wrong.join("\n")).toEqual([]);
  }, TIMEOUT);
});
