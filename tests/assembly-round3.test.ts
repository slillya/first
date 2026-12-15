// Package 36, round 3: the lead's rulings A1 to A13 on hand cases built with the kernel. Every expected number is
// derived by hand in the comment beside it. Default contact tolerance 1e-4 mm (size on size: |c| <= 2e-4 mm).
// The longer cases (the 400-pin plate) run only with ASSEMBLY_LONG=1.
import { beforeAll, describe, expect, it } from "vitest";
import type { Shape3D } from "replicad";
import { initKernel } from "./fixtures/parts";
import { runCalc } from "../src/eng/catalog";
import { analyzeAssembly, analyzeSystem, guideLimitUm, partsFromStep, pressLimitUm, type AssemblyPart, type AssemblyReport, type Frame, type KinMate, type PairReport } from "../src/assembly/analysis";
import { box, bush, clevis, cyl, fourBarAt, oRing, pinPlate, pinwheel, ring, screwInBlock, sliderCrankAt, socket, toggleClamp, triangle } from "./fixtures/assembly-cases";
import { boltedFlange, gearPair, planted, stepOf } from "./fixtures/assemblies";

const T = 600_000;
const LONG = process.env.ASSEMBLY_LONG === "1";
const name = (r: AssemblyReport, i: number) => r.parts[i].name;
const pair = (r: AssemblyReport, a: string, b: string): PairReport => r.pairs.find((p) => [name(r, p.a), name(r, p.b)].sort().join("|") === [a, b].sort().join("|"))!;
const run = (parts: AssemblyPart[], opts = {}) => analyzeAssembly(parts, { identify: false, ...opts });
const rel = (x: number, y: number) => Math.abs(x - y) / Math.abs(y);
const part = (shape: Shape3D, n: string): AssemblyPart => ({ shape, name: n });
const groupNames = (r: AssemblyReport) => r.kinematics.rigidGroups.map((g) => g.parts.map((i) => name(r, i)).sort().join("+")).sort();

/** Ruling A7: a set with an open pair carries no single mobility, redundancy or nearby mobility; only the range. */
function noSingleNumberWhereOpen(r: AssemblyReport) {
  for (const s of r.kinematics.sets)
    if (s.notDetermined.length) {
      expect(s.mobility, s.text).toBeNull();
      expect(s.redundant, s.text).toBeNull();
      expect(s.mobilityNearby, s.text).toBeNull();
      expect(s.mobilityRange, s.text).not.toBeNull();
      expect(s.text).toMatch(/mobility not determined: between \d+ \(if the \d+ open pairs? holds? rigidly\) and \d+|mobility \d+ whether the \d+ open pair/);
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// A1: a time limit never leaves a definite statement on work not done

describe("A1: the ladder of time limits", () => {
  beforeAll(initKernel);
  it("bolted flange n=3 under limits from 1 ms up: every statement equals the unlimited one or is not determined", () => {
    // 8 parts: flanges A and B, bolts 1-3, nuts 1-3. A hint on bolt 1 (part 2) as a threaded fastener: its clearance
    // hole (11 against 10) is not a thread; its nut (bore 10 on the shank 10, size on size) is: applied.
    const f = boltedFlange(3);
    const opts = { hints: [{ part: 2, role: "threaded-fastener" as const }], nearby: false };
    const t0 = performance.now();
    const full = run(f.parts, { ...opts, pairTimeLimitMs: 1e9 });
    const fullMs = performance.now() - t0;
    for (const p of full.pairs) expect(p.status, `${p.a}-${p.b}`).not.toBe("not-determined");
    expect(full.hints[0].status).toBe("applied");
    const key = (p: PairReport) => `${p.status} ${p.mates.map((m) => m.type + (m.fit ?? "")).sort().join(",")} ${p.freedom.kind} ${p.interference ? p.interference.volume.toFixed(4) : "-"} ${p.fits.map((x) => x.kind + (x.decided?.holds ?? "")).join(",")}`;
    const fullPairs = new Map(full.pairs.map((p) => [`${p.a}-${p.b}`, key(p)]));
    const fullSets = new Map(full.kinematics.sets.map((s) => [s.parts.join(","), s]));
    const fullGroups = full.kinematics.rigidGroups.map((g) => g.parts);
    const rows: string[] = ["| limit (ms) | pairs determined | pairs not determined | steps overran | mobility of the set | hint | wall time (ms) |", "|---|---|---|---|---|---|---|"];
    for (const limit of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000]) {
      const t1 = performance.now();
      const r = run(f.parts, { ...opts, pairTimeLimitMs: limit });
      const ms = performance.now() - t1;
      // the same candidate pairs (the pair search is not limited)
      expect(r.pairs.map((p) => `${p.a}-${p.b}`)).toEqual(full.pairs.map((p) => `${p.a}-${p.b}`));
      let cut = 0, over = 0;
      for (const p of r.pairs) {
        if (p.status === "not-determined") {
          cut++;
          expect(p.incomplete.length, `${p.a}-${p.b}`).toBeGreaterThan(0);
          expect(p.reason).toMatch(new RegExp(`not determined: steps? not run in full within the time limit of ${limit} ms: `));
          expect(p.interference).toBeNull();
          expect(p.freedom.kind).toBe("undetermined");
          expect(p.freedom.dof).toBeNull();
        } else expect(key(p), `${limit} ms, pair ${p.a}-${p.b}`).toBe(fullPairs.get(`${p.a}-${p.b}`));
        for (const o of p.overran) {
          over++;
          expect(o).toMatch(/: (stopped at the limit after [\d.]+ (ms|s)|a kernel operation that cannot be interrupted took [\d.]+ (ms|s), ending [\d.]+ (ms|s) past the limit)$/);
        }
      }
      // sets: the same parts; the same mobility, or none with a range that holds the unlimited one
      const mob: string[] = [];
      for (const s of r.kinematics.sets) {
        const u = fullSets.get(s.parts.join(","))!;
        expect(u, `${limit} ms: set ${s.parts}`).toBeTruthy();
        if (s.mobility !== null) {
          expect(s.notDetermined).toEqual([]);
          expect(s.mobility).toBe(u.mobility);
          mob.push(String(s.mobility));
        } else {
          expect(s.notDetermined.length).toBeGreaterThan(0);
          expect(s.mobilityRange![0]).toBeLessThanOrEqual(u.mobility!);
          expect(s.mobilityRange![1]).toBeGreaterThanOrEqual(u.mobility!);
          mob.push(`not determined, ${s.mobilityRange![0]} to ${s.mobilityRange![1]}`);
        }
      }
      noSingleNumberWhereOpen(r);
      // groups: the same, or (with open pairs) finer: each unlimited group a union of limited groups
      const groups = r.kinematics.rigidGroups.map((g) => g.parts);
      if (JSON.stringify(groups) !== JSON.stringify(fullGroups)) {
        expect(cut).toBeGreaterThan(0);
        for (const g of groups) expect(fullGroups.some((u) => g.every((x) => u.includes(x))), `${limit} ms: group ${g}`).toBe(true);
      }
      // joints between groups that are the same in both runs: the same freedom, or not determined
      const gi = (rep: AssemblyReport, i: number) => rep.kinematics.rigidGroups[i].parts.join("+");
      const fullJoints = new Map(full.kinematics.joints.map((j) => [`${gi(full, j.groupA)}|${gi(full, j.groupB)}`, j.freedom]));
      for (const j of r.kinematics.joints) {
        const u = fullJoints.get(`${gi(r, j.groupA)}|${gi(r, j.groupB)}`);
        if (j.freedom.kind === "undetermined") {
          expect(j.freedom.dof).toBeNull();
          expect(j.freedom.text).toMatch(/^not determined/);
        } else if (u) expect(`${j.freedom.kind} ${j.freedom.dof}`, `${limit} ms joint ${gi(r, j.groupA)}|${gi(r, j.groupB)}`).toBe(`${u.kind} ${u.dof}`);
        else expect(cut, `${limit} ms: a joint between groups the full run does not have`).toBeGreaterThan(0);
      }
      // the hint: applied as in the full run, or not determined (a pair of bolt 1 cut short)
      expect(["applied", "not-determined"]).toContain(r.hints[0].status);
      if (limit === 1) console.log(`[assembly] A1 at 1 ms, pair ${r.pairs[0].a}-${r.pairs[0].b}: ${r.pairs[0].reason}`);
      rows.push(`| ${limit} | ${r.pairs.length - cut} | ${cut} | ${over} | ${mob.join("; ")} | ${r.hints[0].status} | ${ms.toFixed(0)} |`);
    }
    rows.push(`| unlimited | ${full.pairs.length} | 0 | 0 | ${full.kinematics.sets.map((s) => s.mobility).join("; ")} | ${full.hints[0].status} | ${fullMs.toFixed(0)} |`);
    console.log(`[assembly] A1 ladder, bolted flange n=3 (${full.pairs.length} candidate pairs):\n${rows.join("\n")}`);
  }, T);
});

// ---------------------------------------------------------------------------------------------------------------------
// A2: dead centres

describe("A2: a mechanism at a dead centre is not reported rigid", () => {
  beforeAll(initKernel);
  const Z: [number, number, number] = [0, 0, 1];
  const F: Frame = { c: [24, 20, 0], L: 60 };
  /** A revolute joint about the z axis through (x, y): coaxial over z 0..4 and an axial stop (no lift). */
  const pinJoint = (a: number, b: number, p: [number, number], label: string): KinMate => {
    const axis = { point: [p[0], p[1], 0] as [number, number, number], direction: Z };
    return { a, b, kind: "coaxial", geoms: [{ type: "coaxial", axis, range: [0, 4] }, { type: "axial", axis }], label };
  };
  /** Planar four-bar of revolute joints: ground 0, crank 1 (O-A), rocker 2 (C-B), coupler 3 (A-B). */
  const fourBar = (A: [number, number], B: [number, number]) => analyzeSystem(F, 4, [pinJoint(0, 1, [0, 0], "O"), pinJoint(0, 2, [47.3, 0], "C"), pinJoint(1, 3, A, "A"), pinJoint(2, 3, B, "B")], { names: ["ground", "crank", "rocker", "coupler"] });

  it("revolute four-bar at its dead centre: the rocker is not joined to the ground; the pose is named singular", () => {
    // O (0, 0), C (47.3, 0); crank 17.5 and coupler 35.5 in line along (0.6, 0.8): A = 17.5 (0.6, 0.8) = (10.5, 14),
    // B = 53 (0.6, 0.8) = (31.8, 42.4). The velocity of B is normal to OB (the coupler's component along the line equals
    // A's, which is 0) and normal to CB = (-15.5, 42.4), which is not along OB: so B, and the rocker, stand still at
    // this instant although the crank turns. Before ruling A2 the rocker was joined to the ground.
    const r = fourBar([10.5, 14], [31.8, 42.4]);
    expect(r.rigidGroups.map((g) => g.parts).sort((x, y) => x[0] - y[0])).toEqual([[0], [1], [2], [3]]);
    const s = r.sets[0];
    // a planar four-bar: 3 x 3 - 4 x 2 = 1 in the plane; the four parallel pins constrain the out-of-plane motions
    // (z, tilt x, tilt y) of the 3 moving links 4 x 3 = 12 times for 3 x 3 = 9: redundant 3
    expect(s.mobility).toBe(1);
    expect(s.redundant).toBe(3);
    expect(s.singular.join(" ")).toMatch(/rocker/);
    expect(s.text).toMatch(/singular/);
    const rocker = r.joints.find((j) => r.rigidGroups[j.groupB].parts.includes(2) && r.rigidGroups[j.groupA].parts.includes(0))!;
    expect(rocker.freedom.kind).toBe("revolute");
    expect(rocker.freedom.axis!.point[0]).toBeCloseTo(47.3, 6);
    expect(rocker.freedom.text).toMatch(/at a pose nearby; at the pose drawn the relative motion vanishes.*singular pose/);
  });

  it("the same four-bar 5 degrees off the dead centre: four groups, nothing singular", () => {
    // crank at 53.13 - 5 = 48.13 deg: A = 17.5 (cos, sin); B on circles |AB| = 35.5 and |CB| = hypot(15.5, 42.4)
    const th = Math.atan2(0.8, 0.6) - (5 * Math.PI) / 180;
    const A: [number, number] = [17.5 * Math.cos(th), 17.5 * Math.sin(th)];
    const B = meet(A, 35.5, [47.3, 0], Math.hypot(15.5, 42.4), [31.8, 42.4]);
    const r = fourBar(A, B);
    expect(r.rigidGroups).toHaveLength(4);
    expect(r.sets[0].mobility).toBe(1);
    expect(r.sets[0].singular).toEqual([]);
  });

  it("a revolute triangle (ground and two links pinned at an apex) stays one rigid group", () => {
    // ground pins O (0, 0) and C (47.3, 0), apex (20.7, 31.3): 2 links x 3 - 3 pins x 2 = 0 in the plane
    const r = analyzeSystem(F, 3, [pinJoint(0, 1, [0, 0], "O"), pinJoint(0, 2, [47.3, 0], "C"), pinJoint(1, 2, [20.7, 31.3], "apex")], { names: ["ground", "left", "right"] });
    expect(r.rigidGroups.map((g) => g.parts)).toEqual([[0, 1, 2]]);
    expect(r.sets[0].mobility).toBe(0);
    expect(r.sets[0].singular).toEqual([]);
  });

  // the built linkages lie on each other: links can lift (one way), so no two links form a rigid group in any pose; the
  // dead centre shows as a singular joint (the relative motion of the joint vanishes at the pose drawn)
  for (const off of [0, 0.5, 5])
    it(`built four-bar ${off} degrees off the dead centre`, () => {
      const r = run(fourBarAt(off));
      const s = r.kinematics.sets[0];
      expect(s.mobility).toBe(1);
      expect(groupNames(r)).toEqual(["coupler", "crank", "ground", "rocker"]);
      const j = r.kinematics.joints.find((x) => [x.groupA, x.groupB].map((g) => r.kinematics.rigidGroups[g].parts.map((i) => name(r, i)).join()).sort().join("|") === "ground|rocker")!;
      if (off === 0) {
        expect(s.singular.join(" ")).toMatch(/rocker/);
        expect(j.freedom.kind).toBe("revolute");
        expect(j.freedom.text).toMatch(/singular pose/);
      } else {
        expect(s.singular).toEqual([]);
        expect(j.freedom.text).not.toMatch(/singular/);
      }
      noSingleNumberWhereOpen(r);
    }, T);

  for (const off of [0, 0.5, 5])
    it(`built slider-crank ${off} degrees off the dead centre`, () => {
      // at 0 the crank lies along +x: A = (17.5, 0), B = (69.8, 0); the slider's velocity is the crank's tangential
      // velocity projected on x, which is 0 there: the slider stands still while the crank turns
      const r = run(sliderCrankAt(off));
      const s = r.kinematics.sets[0];
      expect(s.mobility).toBe(1);
      const j = r.kinematics.joints.find((x) => [x.groupA, x.groupB].map((g) => r.kinematics.rigidGroups[g].parts.map((i) => name(r, i)).join()).sort().join("|") === "ground|slider")!;
      expect(j.freedom.kind).toBe("prismatic");
      expect(Math.abs(j.freedom.directions![0][0])).toBeCloseTo(1, 6);
      if (off === 0) {
        expect(s.singular.join(" ")).toMatch(/slider/);
        expect(j.freedom.text).toMatch(/singular pose/);
      } else expect(s.singular).toEqual([]);
    }, T);

  it("toggle clamp held 2.3 degrees over centre against its stop: rests, with no motion both ways", () => {
    const r = run(toggleClamp());
    const s = r.kinematics.sets[0];
    expect(s.mobility).toBe(0);
    expect(s.singular).toEqual([]);
    // every link is its own group: each can still turn one way (back over the centre, opening the clamp)
    expect(groupNames(r)).toEqual(["arm", "ground", "handle", "link"]);
    for (const j of r.kinematics.joints) expect(j.freedom.dof, j.freedom.text).toBe(0);
    expect(r.kinematics.joints.some((j) => j.freedom.oneSided.some((o) => o.kind === "rotation"))).toBe(true);
  }, T);

  it("built triangle: mobility 0, nothing singular", () => {
    const r = run(triangle([20.7, 31.3]));
    expect(r.kinematics.sets[0].mobility).toBe(0);
    expect(r.kinematics.sets[0].singular).toEqual([]);
    for (const j of r.kinematics.joints) expect(j.freedom.dof, j.freedom.text).toBe(0);
  }, T);
});

/** The meeting point of circles (A, a) and (C, c) nearer to `near`. */
function meet(A: [number, number], a: number, C: [number, number], c: number, near: [number, number]): [number, number] {
  const dx = C[0] - A[0], dy = C[1] - A[1], d = Math.hypot(dx, dy);
  const x = (a * a - c * c + d * d) / (2 * d), h = Math.sqrt(a * a - x * x);
  const P = [A[0] + (x * dx) / d, A[1] + (x * dy) / d];
  const s1: [number, number] = [P[0] - (h * dy) / d, P[1] + (h * dx) / d], s2: [number, number] = [P[0] + (h * dy) / d, P[1] - (h * dx) / d];
  return Math.hypot(s1[0] - near[0], s1[1] - near[1]) < Math.hypot(s2[0] - near[0], s2[1] - near[1]) ? s1 : s2;
}

// ---------------------------------------------------------------------------------------------------------------------
// A3: every hint is answered

describe("A3: hints applied, overruled or unused, with the measured reason", () => {
  beforeAll(initKernel);
  it("a pin hint on a shank 1.5 mm over its hole (an M10 drawn plain in its 8.5 tap drill): overruled", () => {
    const r = run(screwInBlock(10, 8.5, 12), { hints: [{ part: 1, role: "pin" }] });
    // interference 10 - 8.5 = 1.5 mm on the diameter
    expect(r.hints[0].status).toBe("overruled");
    expect(r.hints[0].text.join(" ")).toMatch(/the pin is 1\.5 mm larger than its hole: it cannot turn in it/);
    expect(pair(r, "block", "screw").fits[0].decided!.by).toBe("thread drawn plain");
    expect(r.limits.join(" ")).toMatch(/hint pin on part 1: overruled/);
  }, T);
  it("a pin hint on a bush 0.03 mm over its bore: overruled, the press fit holds (planted fault: pin hint allowed on an interference fit)", () => {
    const r = run(bush(20.03), { hints: [{ part: 1, role: "pin" }] });
    // 20.03 - 20 = 0.03 mm = 30 um, within 54 um (largest preferred interference at 18-24 mm, H7/u6: 54 - 0)
    expect(r.hints[0].status).toBe("overruled");
    expect(r.hints[0].text.join(" ")).toMatch(/the pin is 0\.03 mm larger than its hole/);
    const p = pair(r, "housing", "bush");
    expect(p.fits[0].decided).toMatchObject({ by: "press fit as modelled", holds: "fixed" });
    expect(p.freedom.kind).toBe("fixed");
  }, T);
  it("a press-fit hint on a clevis pin with 0.1 mm clearance: overruled", () => {
    const parts = clevis();
    const pin = parts.findIndex((p) => p.name === "pin");
    const r = run(parts, { hints: [{ part: pin, role: "press-fit" }] });
    // bore 8.1, pin 8: the shaft is 0.1 mm smaller than its hole
    expect(r.hints[0].status).toBe("overruled");
    expect(r.hints[0].text.join(" ")).toMatch(/a press fit needs interference: the shaft is 0\.1 mm smaller than its hole/);
  }, T);
  it("a hint on a part that does not exist: unused, saying so", () => {
    const r = run(bush(20), { hints: [{ part: 7, role: "pin" }] });
    expect(r.hints[0]).toMatchObject({ status: "unused", text: ["no part 7: the assembly has parts 0 to 1"] });
    expect(r.limits.join(" ")).toMatch(/hint pin on part 7: unused/);
  }, T);
  it("a hint on a part with no fit: unused", () => {
    const r = run([part(box([0, 0, 0], [10, 10, 10]), "lower"), part(box([0, 0, 10], [10, 10, 17.3]), "upper")], { hints: [{ part: 1, role: "press-fit" }] });
    expect(r.hints[0].status).toBe("unused");
    expect(r.hints[0].text[0]).toMatch(/no shaft-in-hole fit involves upper/);
  }, T);
  it("a hint on the hole's part decides the fit (planted fault: a hint on the hole part ignored)", () => {
    // M10 shank in a 10 hole, size on size: undecided by geometry; the hint is on the block (part 0)
    const r = run(screwInBlock(10, 10, 12), { hints: [{ part: 0, role: "threaded-fastener" }] });
    expect(r.hints[0].status).toBe("applied");
    expect(pair(r, "block", "screw").fits[0].decided).toMatchObject({ by: "caller's hint", holds: "fixed" });
  }, T);
  it("pin reads as a joint, press fit as fixed, on the same size-on-size bush (planted fault: the two roles swapped)", () => {
    const pin = run(bush(20), { hints: [{ part: 1, role: "pin" }] });
    expect(pin.hints[0].status).toBe("applied");
    expect(pair(pin, "housing", "bush").fits[0].decided).toMatchObject({ by: "caller's hint", holds: "joint" });
    const press = run(bush(20), { hints: [{ part: 1, role: "press-fit" }] });
    expect(press.hints[0].status).toBe("applied");
    expect(pair(press, "housing", "bush").fits[0].decided).toMatchObject({ by: "caller's hint", holds: "fixed" });
    expect(pair(press, "housing", "bush").freedom.kind).toBe("fixed");
  }, T);
});

// ---------------------------------------------------------------------------------------------------------------------
// A4: a ring wholly inside a wall

describe("A4: a ring buried in a wall is not a seal under squeeze", () => {
  beforeAll(initKernel);
  it("torus R 20, r 2 wholly inside a wall from r 12 to r 30", () => {
    const wall = cyl(30, 0, 40).cut(cyl(12, -1, 42));
    const r = run([part(wall, "housing"), part(ring(20, 2, 20), "o-ring")]);
    const ov = pair(r, "housing", "o-ring").interference!;
    // the section r 2 about R 20 spans r 18 to 22 and z 18 to 22: inside the wall; volume by Pappus 2 pi R pi r^2
    // = 2 pi^2 20 4 = 1579.137
    expect(rel(ov.volume, 2 * Math.PI ** 2 * 20 * 4)).toBeLessThan(1e-3);
    const kinds = ov.readings.map((x) => x.reading);
    expect(kinds).toContain("ring wholly inside");
    expect(kinds).not.toContain("ring of round section");
    expect(ov.readings.map((x) => x.text).join(" ")).not.toMatch(/squeeze \d/);
  }, T);
  it("the true o-ring still reads as a ring of round section under squeeze", () => {
    const r = run(oRing());
    const kinds = r.pairs.flatMap((p) => p.interference?.readings.map((x) => x.reading) ?? []);
    expect(kinds).toContain("ring of round section");
    expect(kinds).not.toContain("ring wholly inside");
  }, T);
});

// ---------------------------------------------------------------------------------------------------------------------
// A5: a one-way turn in the plane of the contact

describe("A5: an in-plane one-way turn is named with its sense and axis", () => {
  beforeAll(initKernel);
  it("pinwheel: anticlockwise seen from +z, apart from tipping", () => {
    // the peg on the edge x = 20 sits at y = 11.3: an anticlockwise turn w about z moves that edge point (20, 11.3)
    // with x velocity -11.3 w < 0, away from the peg; a clockwise turn drives it into the peg
    const r = run(pinwheel());
    const t = pair(r, "base", "plate").freedom.text;
    expect(t).toMatch(/turns one way only in the plane of the contact: anticlockwise seen from \(0, 0, 1\), about the axis through \(0, 0, 0\) along \(0, 0, 1\)/);
    expect(t).toMatch(/tip/);
  }, T);
  it("the mirrored pinwheel: clockwise", () => {
    const h = 20, a = 11.3;
    const pegs = [box([h, -a - 2, 0], [h + 4, -a + 2, 10]), box([-a - 2, -h - 4, 0], [-a + 2, -h, 10]), box([-h - 4, a - 2, 0], [-h, a + 2, 10]), box([a - 2, h, 0], [a + 2, h + 4, 10])];
    const base = pegs.reduce((s, p) => s.fuse(p), box([-30, -30, -4], [30, 30, 4]));
    const r = run([part(base, "base"), part(box([-h, -h, 4], [h, h, 10]), "plate")]);
    const t = pair(r, "base", "plate").freedom.text;
    expect(t).toMatch(/in the plane of the contact: clockwise seen from \(0, 0, 1\)/);
    expect(t).not.toMatch(/anticlockwise/);
  }, T);
});

// ---------------------------------------------------------------------------------------------------------------------
// A6: far from the origin

describe("A6: the report 1e6 mm out equals the report at the origin", () => {
  beforeAll(initKernel);
  const build = (o: [number, number, number]): AssemblyPart[] => {
    // a bush pressed 0.01 mm (10 um, a press fit within 54 um) and a pin 0.003 mm off the centre of a hole 0.004 larger
    const b = bush(20.01).map((p) => ({ name: p.name, shape: p.shape.translate(o) }));
    const plate = box([40, -15, 0], [70, 15, 10]).cut(cyl(3.002, -1, 12, [55, 0, 0])).translate(o);
    const pin = cyl(3, -3, 16, [55.003, 0, 0]).translate(o);
    return [...b, part(plate, "plate"), part(pin, "pin")];
  };
  const dir = [0.6, -0.48, 0.64]; // a unit direction: 0.36 + 0.2304 + 0.4096 = 1
  let base: AssemblyReport;
  for (const d of [0, 1e4, 1e5, 1e6])
    it(`at ${d} mm`, () => {
      const o: [number, number, number] = [dir[0] * d, dir[1] * d, dir[2] * d];
      const r = run(build(o));
      if (d === 0) base = r;
      const press = pair(r, "housing", "bush");
      // press fit: 2 pi 10 x 0.005 x 20 = 6.2832 mm3 (thin ring: pi ((10.005)^2 - 10^2) 20 = 6.2847)
      expect(rel(press.interference!.volume, Math.PI * (10.005 ** 2 - 100) * 20)).toBeLessThan(1e-4);
      expect(press.fits[0].decided?.by).toBe("press fit as modelled");
      const pf = pair(r, "plate", "pin").fits[0];
      // hole d 6.004, pin d 6: clearance 0.004 mm; axis offset 0.003 mm (pin axis at x 55.003)
      expect(pf.diametralClearance).toBeCloseTo(0.004, 7);
      expect(pf.eccentricity).toBeCloseTo(0.003, 7);
      // axis points in the file's coordinates
      expect(Math.hypot(pf.axis.point[0] - o[0] - 55, pf.axis.point[1] - o[1])).toBeLessThan(0.003 + 1e-6);
      if (d >= 1e4) expect(r.units.text).toMatch(/relative to the centre of the assembly's box/);
      else expect(r.units.text).not.toMatch(/relative to the centre/);
      const key = (x: AssemblyReport) => x.pairs.map((p) => `${p.a}-${p.b} ${p.status} ${p.mates.map((m) => m.type + (m.fit ?? "")).sort()} ${p.freedom.kind} ${p.fits.map((f) => `${f.kind} ${f.role} ${f.diametralClearance.toFixed(7)} ${f.eccentricity.toFixed(7)}`)} ${p.interference ? p.interference.volume.toFixed(5) : "-"}`);
      expect(key(r)).toEqual(key(base));
      expect(groupNames(r)).toEqual(groupNames(base));
      expect(r.kinematics.sets.map((s) => s.mobility)).toEqual(base.kinematics.sets.map((s) => s.mobility));
    }, T);
});

// ---------------------------------------------------------------------------------------------------------------------
// A8: units

describe("A8: units, the contact tolerance and the size warnings", () => {
  beforeAll(initKernel);
  const cubes = (s: number) => [part(box([0, 0, 0], [s, s, s]), "lower"), part(box([0, 0, s], [s, s, 2 * s]), "upper")];
  it("the report states the unit and the contact tolerance", () => {
    const r = run(cubes(2));
    expect(r.units).toMatchObject({ length: "mm", contactTol: 1e-4 });
    expect(r.units.text).toMatch(/millimetres.*contact tolerance 0\.0001 mm/);
  }, T);
  // two touching cubes of side s: no fits, so the typical feature is the median of the two diagonals, s sqrt 3; the
  // small-model limit is 1000 x 1e-4 = 0.1 mm, the units check fires up to 3 mm (the first ISO 286 band)
  for (const [s, small, units] of [[0.05, true, true], [0.0625, false, true], [1.5, false, true], [2, false, false]] as const)
    it(`cubes of side ${s}: typical ${(s * Math.sqrt(3)).toFixed(4)} mm, small-model ${small}, units check ${units}`, () => {
      // 0.05 sqrt 3 = 0.0866 < 0.1; 0.0625 sqrt 3 = 0.1083 > 0.1; 1.5 sqrt 3 = 2.598 <= 3; 2 sqrt 3 = 3.464 > 3
      const r = run(cubes(s));
      const L = r.limits.join(" ");
      expect(/the model is small against the contact tolerance/.test(L)).toBe(small);
      expect(/check the units: the typical feature size/.test(L)).toBe(units);
    }, T);
  it("a STEP file in inches is read in millimetres (the importer converts the unit)", async () => {
    const f = { name: "box", parts: [part(box([0, 0, 0], [1, 2, 3]), "box")] };
    const text = await stepOf(f).text();
    // the kernel writes millimetres: ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) ). Turn that unit into an
    // inch defined as 25.4 mm, as an inch file declares it.
    const m = /#(\d+)\s*=\s*\(\s*LENGTH_UNIT\(\)\s*NAMED_UNIT\(\*\)\s*SI_UNIT\(\.MILLI\.,\.METRE\.\)\s*\);/.exec(text);
    expect(m, "the kernel's length unit line").not.toBeNull();
    const ids = [...text.matchAll(/#(\d+)\s*=/g)].map((x) => Number(x[1]));
    const n = Math.max(...ids);
    const inch = `#${m![1]} = ( CONVERSION_BASED_UNIT('INCH',#${n + 1}) LENGTH_UNIT() NAMED_UNIT(#${n + 2}) );\n#${n + 1} = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#${n + 3});\n#${n + 2} = DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.);\n#${n + 3} = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );`;
    const edited = text.replace(m![0], inch);
    const parts = await partsFromStep(new Blob([edited]));
    const r = run(parts);
    // a box 1 x 2 x 3 inches: 6 in3 = 6 x 25.4^3 = 98322.384 mm3
    expect(rel(r.parts[0].volume, 6 * 25.4 ** 3)).toBeLessThan(1e-6);
    console.log(`[assembly] A8 inch STEP: box 1 x 2 x 3 in the file's unit (inch) read as ${r.parts[0].volume.toFixed(3)} mm3 (6 x 25.4^3 = ${(6 * 25.4 ** 3).toFixed(3)})`);
  }, T);
});

// ---------------------------------------------------------------------------------------------------------------------
// A9: which depth

describe("A9: the depth reported, against closed forms", () => {
  beforeAll(initKernel);
  it("a flat overlap: 2V/A of the overlap box", () => {
    // the planted box 10 x 12 sunk d = 2 into the block: V = 240, A = 2 (120) + 2 (2)(10 + 12) = 328; 2V/A = 1.46341
    const r = run(planted("box", 2).fixture.parts);
    const ov = pair(r, "block", "box").interference!;
    expect(ov.depthKind).toBe("2V/A");
    expect(ov.depth).toBeCloseTo(480 / 328, 4);
    expect(ov.depthBasis).toMatch(/2 V \/ A of the common solid/);
  }, T);
  it("a cylinder in a hole: radial, half the diametral interference", () => {
    // bush d 20.03 in a bore d 20: 0.03 on the diameter, 0.015 radial
    const ov = pair(run(bush(20.03)), "housing", "bush").interference!;
    expect(ov.depthKind).toBe("radial (fit)");
    expect(ov.depth).toBeCloseTo(0.015, 6);
    expect(ov.depthBasis).toMatch(/radial/);
  }, T);
  it("a ball in its socket: radial, ball radius less socket radius", () => {
    // ball r 8.05 in a cavity r 8, the block's top at z 10 above the ball: the overlap is the whole shell, depth 0.05,
    // volume 4/3 pi (8.05^3 - 8^3) = 4/3 pi 9.660125 = 40.4644
    const ov = pair(run(socket(10, 8.05)), "socket", "ball").interference!;
    expect(ov.depthKind).toBe("radial (ball in socket)");
    expect(ov.depth).toBeCloseTo(0.05, 6);
    expect(rel(ov.volume, (4 / 3) * Math.PI * (8.05 ** 3 - 512))).toBeLessThan(1e-4);
  }, T);
});

// ---------------------------------------------------------------------------------------------------------------------
// A10: repeated parts by the identity package's keys

describe("A10: grouping repeated parts by keys first", () => {
  beforeAll(initKernel);
  it("plate and comb of 3 x 3 pins: different volumes, so nothing is meshed", () => {
    const r = analyzeAssembly(pinPlate(3), { kinematics: false });
    // plate 30 x 30 x 10 less nine holes, comb 30 x 30 x 5 plus nine pins: different volumes
    expect(r.identityWork).toEqual({ meshed: 0, compared: 0, byTranslation: 0 });
    expect(r.instances.map((g) => g.parts)).toEqual([[0], [1]]);
  }, T);
  it("bolted flange n=6: flanges, bolts and nuts confirmed as translates on the exact faces", () => {
    const r = analyzeAssembly(boltedFlange(6).parts, { kinematics: false });
    // 2 + 6 + 6 parts meshed (each has a partner of equal volume); members confirmed: 1 + 5 + 5 = 11, no comparison
    expect(r.identityWork).toEqual({ meshed: 14, compared: 0, byTranslation: 11 });
    for (const g of r.instances) for (const c of g.confirmedBy) expect(c.by).toBe("translation of the exact faces");
  }, T);
  it("two gears turned half a tooth apart: confirmed by the identity comparison", () => {
    const r = analyzeAssembly(gearPair(0).parts, { kinematics: false });
    const g = r.instances.find((x) => x.parts.includes(3))!;
    expect(g.parts).toEqual([3, 4]);
    expect(g.confirmedBy).toEqual([{ part: 4, by: "identity comparison" }]);
    // gear 2 is gear 1 turned pi/10 about z and moved to (44.5, 0): its placement carries gear 1's centroid (0, 0, 4)
    // to gear 2's (44.5, 0, 4), within the counting resolution max(0.05, 0.002 x 68.5) = 0.137 mm
    const P = r.parts[4].placement, c = r.parts[3].centroid;
    const q = [0, 1, 2].map((i) => P.rotation[3 * i] * c[0] + P.rotation[3 * i + 1] * c[1] + P.rotation[3 * i + 2] * c[2] + P.translation[i]);
    expect(Math.hypot(q[0] - r.parts[4].centroid[0], q[1] - r.parts[4].centroid[1], q[2] - r.parts[4].centroid[2])).toBeLessThan(0.137);
  }, T);
  it.runIf(LONG)("the 20 x 20 pin plate: the cost of grouping", () => {
    const r = analyzeAssembly(pinPlate(20), { kinematics: false });
    expect(r.identityWork!.meshed).toBe(0);
    // the same plate twice, side by side: both are meshed and confirmed as translates
    const plate = pinPlate(20)[0].shape;
    const two = analyzeAssembly([part(plate, "plate 1"), part(plate.clone().translate([200, 0, 0]), "plate 2")], { kinematics: false });
    expect(two.identityWork).toEqual({ meshed: 2, compared: 0, byTranslation: 1 });
    console.log(`[assembly] A10 400 pins: plate and comb identity ${r.timings.identity.toFixed(0)} ms (part geometry ${r.timings.partGeometry.toFixed(0)} ms); two equal plates identity ${two.timings.identity.toFixed(0)} ms`);
  }, T);
});

// ---------------------------------------------------------------------------------------------------------------------
// A11, A12: one table of fits, and the planted faults

describe("A11/A12: limits from the calculation catalog; tests for the planted faults", () => {
  beforeAll(initKernel);
  it("the guide and press limits are the catalog's", () => {
    // H11/c11 at 60 mm (band 50-65): ES 190, ei = -140 - 190 = -330: largest clearance 190 + 330 = 520 um
    expect(guideLimitUm(60, 59.9)).toBe(520);
    expect(guideLimitUm(60, 59.9)).toBe(runCalc("fits.fit", { size: 60, holeCls: "H11", shaftCls: "c11" }).results.maxClearance.value);
    // largest interference of the preferred fits at 20 mm (band 18-24): H7/u6, es 54 against EI 0: 54 um
    expect(pressLimitUm(20, 20.1)).toBe(54);
  });
  it("a bush 0.1 mm over its bore is beyond a press fit (planted fault: the press limit ten times too large)", () => {
    // 100 um > 54 um: no press fit as modelled, nothing decides the fit
    const p = pair(run(bush(20.1)), "housing", "bush");
    expect(p.fits[0].kind).toBe("interference");
    expect(p.fits[0].pressLimitUm).toBe(54);
    expect(p.fits[0].decided).toBeNull();
    expect(p.fits[0].notes.join(" ")).toMatch(/interference 100 um exceeds the largest interference of the preferred fits at this size \(54 um\)/);
  }, T);
  it("a shaft 59.9 in a hole 60 guides (planted fault: the ISO tables cut off at 50 mm)", () => {
    // 100 um <= 520 um: a guide
    const housing = box([-40, -40, 0], [40, 40, 30]).cut(cyl(30, -1, 32));
    const p = pair(run([part(housing, "housing"), part(cyl(29.95, -5, 40), "shaft")]), "housing", "shaft");
    expect(p.fits[0].kind).toBe("clearance");
    expect(p.fits[0].role).toBe("guide");
    expect(p.fits[0].guideLimitUm).toBe(520);
  }, T);
  it("a bar in a blind pocket open towards -x: two groups, the bar leaves one way only (planted fault: rigid groups tested in + directions only)", () => {
    // pocket y 5..15, z 5..15, from x = 0 (open) to x = 30 (floor); the bar fills it and stands out to x = -20. The
    // bar touches the pocket's four walls and its floor: it can move only along -x, and only one way.
    const block = box([0, 0, 0], [40, 20, 20]).cut(box([-1, 5, 5], [30, 15, 15]));
    const r = run([part(block, "block"), part(box([-20, 5, 5], [30, 15, 15]), "bar")]);
    expect(groupNames(r)).toEqual(["bar", "block"]);
    const j = r.kinematics.joints[0];
    const flip = r.kinematics.rigidGroups[j.groupA].parts.includes(0) ? 1 : -1;
    const ways = j.freedom.oneSided.filter((o) => o.kind === "translation");
    expect(ways).toHaveLength(1);
    expect(ways[0].direction[0] * flip).toBeCloseTo(-1, 6);
    expect(j.freedom.dof).toBe(0);
  }, T);
});
