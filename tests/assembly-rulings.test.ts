// Package 36, round 2: the review rulings RA1 to RA6, RA8, RA9 and RA12 on hand cases built with the kernel
// (tests/fixtures/assembly-cases.ts). Every expected number is derived by hand in the comment beside it.
// Contact tolerance: the default 1e-4 mm unless stated, so size on size is |c| <= 2e-4 mm.
import { beforeAll, describe, expect, it } from "vitest";
import type { Shape3D } from "replicad";
import { initKernel } from "./fixtures/parts";
import { analyzeAssembly, FASTENED_READING_ASSUMPTIONS, JOINT_READING_ASSUMPTIONS, type AssemblyPart, type AssemblyReport, type PairReport } from "../src/assembly/analysis";
import { box, boltPattern, bush, clevis, compoundPart, coneSeat, cyl, facePart, gasket, keyed, oRing, ORING, rings, screwInBlock, slider, snapArm, socket } from "./fixtures/assembly-cases";
import { gapBoxes, hinge } from "./fixtures/assemblies";

const T = 300_000;
const name = (r: AssemblyReport, i: number) => r.parts[i].name;
const pair = (r: AssemblyReport, a: string, b: string): PairReport => r.pairs.find((p) => [name(r, p.a), name(r, p.b)].sort().join("|") === [a, b].sort().join("|"))!;
const run = (parts: AssemblyPart[], opts = {}) => analyzeAssembly(parts, { identify: false, ...opts });
const rel = (x: number, y: number) => Math.abs(x - y) / Math.abs(y);

/** Area of a circular segment of depth h cut from a circle of radius r, and the distance of its centroid from the centre. */
function segment(r: number, h: number) {
  const A = r * r * Math.acos((r - h) / r) - (r - h) * Math.sqrt(2 * r * h - h * h);
  const chord = 2 * Math.sqrt(2 * r * h - h * h);
  return { A, d: chord ** 3 / (12 * A) };
}
/** Area common to two discs of radii r and R whose centres are e apart (two circular segments). */
function lensArea(r: number, R: number, e: number) {
  const a = Math.acos((e * e + r * r - R * R) / (2 * e * r)), b = Math.acos((e * e + R * R - r * r) / (2 * e * R));
  return r * r * (a - Math.sin(2 * a) / 2) + R * R * (b - Math.sin(2 * b) / 2);
}
/** No motion and its opposite are both listed as one-way (ruling RA3). */
function noOppositePairs(r: AssemblyReport) {
  for (const f of [...r.pairs.map((p) => p.freedom), ...r.kinematics.joints.map((j) => j.freedom)])
    for (const a of f.oneSided) for (const b of f.oneSided) if (a.kind === b.kind) expect(a.direction.reduce((s, x, i) => s + x * b.direction[i], 0), f.text).toBeGreaterThan(-1 + 1e-6);
}

describe("RA1: overlap on the raw shapes; a missing answer is never no overlap", () => {
  beforeAll(initKernel);
  it("a ring of round section drawn free in its groove: both overlaps, by Pappus", () => {
    const r = run(oRing());
    const O = ORING;
    // the section circle (r 1.4 about R 10.85) crosses the bore r 12.1 by h = 10.85 + 1.4 - 12.1 = 0.15 and the groove
    // bottom r 9.6 by h = 9.6 - (10.85 - 1.4) = 0.15. Each overlap is a segment of depth 0.15 swept round the axis:
    // V = 2 pi A (R +- d), A and d of the segment; 9.742547 and 7.643006 mm3.
    const s = segment(O.r, 0.15);
    const vHousing = 2 * Math.PI * s.A * (O.R + s.d), vRod = 2 * Math.PI * s.A * (O.R - s.d);
    const h = pair(r, "housing", "o-ring"), d = pair(r, "rod", "o-ring");
    expect(h.status).toBe("interference");
    expect(rel(h.interference!.volume, vHousing)).toBeLessThan(1e-6);
    expect(rel(d.interference!.volume, vRod)).toBeLessThan(1e-6);
    // RA12: the reading names the squeeze as a share of the 2.8 mm section: 0.15 / 2.8 = 5.35714 percent from each side
    for (const p of [h, d]) {
      expect(p.interference!.readings.map((x) => x.reading)).toEqual(["ring of round section"]);
      expect(p.interference!.readings[0].text).toMatch(/presses 0\.15 mm into it, 0\.15 mm of its 2\.8 mm section from this part \(5\.35714 percent\)/);
      // not explained by a mate: the pair's freedom is not determined, never "fixed"
      expect(p.freedom.kind).toBe("undetermined");
    }
    // the rod in the housing: 24.2 over 24, c = 0.2 mm, within H11/c11 at 24 (370 um): cylindrical
    expect(pair(r, "housing", "rod").freedom.kind).toBe("cylindrical");
  }, T);
});

describe("RA2: size on size is undecided; threads, press fits and hints decide", () => {
  beforeAll(initKernel);
  it("an M10 screw drawn at 10 in its 8.5 tap-drill hole: thread drawn plain, fixed, volume kept", () => {
    const r = run(screwInBlock(10, 8.5, 12));
    const p = pair(r, "block", "screw");
    // overlap: the annulus between d 8.5 and d 10 over the 12 mm shank: pi / 4 (100 - 72.25) 12 = 261.5376 mm3
    expect(rel(p.interference!.volume, (Math.PI / 4) * (100 - 72.25) * 12)).toBeLessThan(1e-6);
    // depth: half the negative diametral clearance, (10 - 8.5) / 2
    expect(p.interference!.depth).toBeCloseTo(0.75, 9);
    expect(p.fits[0].decided!.text).toBe("thread drawn plain (M10 x 1.5: shank 10, hole 8.5)");
    expect(p.interference!.readings.map((x) => x.reading)).toEqual(["thread drawn plain"]);
    expect(p.freedom.kind).toBe("fixed");
    expect(r.kinematics.rigidGroups.map((g) => g.parts)).toEqual([[0, 1]]);
    expect(r.kinematics.undecided).toEqual([]);
  }, T);
  it("an M1.6 screw in its 1.25 hole is read the same way (no share of the radius decides)", () => {
    const r = run(screwInBlock(1.6, 1.25, 4));
    const p = pair(r, "block", "screw");
    // pi / 4 (1.6^2 - 1.25^2) 4 = pi / 4 0.9975 4 = 3.13374 mm3
    expect(rel(p.interference!.volume, (Math.PI / 4) * (2.56 - 1.5625) * 4)).toBeLessThan(1e-6);
    expect(p.fits[0].decided!.text).toBe("thread drawn plain (M1.6 x 0.35: shank 1.6, hole 1.25)");
    expect(p.freedom.kind).toBe("fixed");
  }, T);
  it("a bush 20.03 in a bore 20: press fit as modelled, fixed at the pair level", () => {
    const r = run(bush(20.03));
    const p = pair(r, "housing", "bush");
    // 30 um interference; H7/u6 over 18 up to 24 mm: u6 from +41 to +54 um, H7 from 0: largest interference 54 um
    expect(p.fits[0].pressLimitUm).toBe(54);
    expect(p.fits[0].decided!.by).toBe("press fit as modelled");
    expect(p.freedom.kind).toBe("fixed");
    // pi / 4 (20.03^2 - 20^2) 20 = pi / 4 1.2009 20 = 18.8637 mm3
    expect(rel(p.interference!.volume, (Math.PI / 4) * (20.03 ** 2 - 400) * 20)).toBeLessThan(1e-6);
    expect(p.interference!.depth).toBeCloseTo(0.015, 9);
  }, T);
  it("a screw drawn at 10 in a hole of 10: undecided; the joint reading turns it, the fastened reading holds it", () => {
    const r = run(screwInBlock(10, 10, 12));
    const k = r.kinematics;
    expect(k.reading).toBe("joint");
    expect(k.undecided).toHaveLength(1);
    expect(k.undecided[0].diameter).toBe(10);
    expect(k.undecided[0].text).toMatch(/size on size at 10 mm: a running fit, a press fit or a thread/);
    expect(k.undecided[0].text).toMatch(/10 mm is also the major diameter of M10 x 0\.75, M10 x 1, M10 x 1\.25, M10 x 1\.5/);
    // the head rests on the block: revolute, and it can be pulled out upward only
    expect(pair(r, "block", "screw").freedom.kind).toBe("revolute");
    expect(k.rigidGroups).toHaveLength(2);
    expect(k.otherReading!.reading).toBe("fastened");
    expect(k.otherReading!.rigidGroups).toEqual([[0, 1]]);
    // "preload" and "clamped" only in the fastened reading, as assumptions
    expect(JSON.stringify({ ...k, otherReading: null })).not.toMatch(/preload|clamped/);
    expect(JOINT_READING_ASSUMPTIONS.join(" ")).not.toMatch(/preload|clamped/);
    expect(FASTENED_READING_ASSUMPTIONS.join(" ")).toMatch(/preload/);
  }, T);
  it("the caller's hint decides it; sizeOnSize fastened reads it fixed with the assumption named", () => {
    const h = run(screwInBlock(10, 10, 12), { hints: [{ part: 1, role: "threaded-fastener" }] });
    expect(pair(h, "block", "screw").fits[0].decided!.by).toBe("caller's hint");
    expect(h.kinematics.undecided).toEqual([]);
    expect(h.kinematics.rigidGroups).toHaveLength(1);
    const f = run(clevis({ bore: 8, pin: 8 }), { sizeOnSize: "fastened" });
    expect(f.kinematics.reading).toBe("fastened");
    expect(f.kinematics.rigidGroups.map((g) => g.parts)).toEqual([[0, 1, 2]]);
    expect(f.kinematics.rigidGroups[0].basis.join(" ")).toMatch(/assumption of the fastened reading/);
    expect(f.kinematics.otherReading!.reading).toBe("joint");
  }, T);
});

describe("RA3: one-way motion is kept; a wide clearance does not locate", () => {
  beforeAll(initKernel);
  it("a tongue resting on the lower lug: a joint with lift one way, not part of a rigid group", () => {
    const r = run(clevis({ zt: [8, 17.6] }));
    noOppositePairs(r);
    expect(r.kinematics.rigidGroups).toHaveLength(3);
    const j = r.kinematics.joints.find((x) => x.groupA === 0 && x.groupB === 1)!;
    // the tongue turns on the pin with the fork and can lift 0.4 mm off the lug: one way +z
    expect(j.freedom.kind).toBe("revolute");
    expect(j.freedom.oneSided.map((o) => o.direction.map((x) => Math.round(x * 1e9) / 1e9 + 0))).toEqual([[0, 0, 1]]);
  }, T);
  it("bolts in 11 mm holes: 1 mm play passes through, named a listed clearance hole", () => {
    const r = run(boltPattern(0.3));
    const f = pair(r, "plate A", "bolt 2").fits[0];
    // nominal sizes 11 (over 10 up to 18) and 10 (over 6 up to 10): H11/c11 largest clearance 110 + 205 = 315 um and
    // 90 + 170 = 260 um; the larger, 315 um, is the limit; 1000 um is above it
    expect(f.guideLimitUm).toBe(315);
    expect(f.role).toBe("pass-through");
    expect(f.notes.join(" ")).toMatch(/not located within \+\/- 0\.5 mm/);
    expect(f.notes.join(" ")).toMatch(/11 mm is a listed clearance-hole size: M10 medium-fit clearance hole/);
    // the bolt hole of plate B off by 0.3: offset 0.3 < radial play 0.5, smallest gap 0.2
    const g = pair(r, "plate B", "bolt 1").fits[0];
    expect(g.eccentricity).toBeCloseTo(0.3, 9);
    expect(g.smallestGap).toBeCloseTo(0.2, 9);
    expect(pair(r, "plate B", "bolt 1").distance!.value).toBeCloseTo(0.2, 9);
    noOppositePairs(r);
  }, T);
});

describe("RA4: fits survive misalignment; touching parts are never free", () => {
  beforeAll(initKernel);
  it("rings off centre by 0.05, 0.1 and 0.15 against a radial play of 0.1", () => {
    // bore d 16.2 over ring d 16: c = 0.2 mm, radial play 0.1; H11/c11 at 16 (over 10 up to 18): 315 um: guides
    const a = pair(run(rings(0.05)), "outer", "inner");
    expect(a.fits[0].eccentricity).toBeCloseTo(0.05, 9);
    expect(a.fits[0].smallestGap).toBeCloseTo(0.05, 9);
    expect(a.distance!.value).toBeCloseTo(0.05, 9);
    expect(a.freedom.kind).toBe("cylindrical");
    const b = pair(run(rings(0.1)), "outer", "inner");
    expect(b.fits[0].smallestGap).toBeCloseTo(0, 9);
    expect(b.fits[0].notes.join(" ")).toMatch(/it rests on the wall/);
    expect(b.freedom.kind).toBe("cylindrical");
    const c = run(rings(0.15));
    const p = pair(c, "outer", "inner");
    // drawn off axis: the ring overlaps the wall by 0.15 - 0.1 = 0.05 on one side: an interference of that depth
    expect(p.status).toBe("interference");
    expect(p.interference!.depth).toBeCloseTo(0.05, 9);
    expect(p.fits[0].notes.join(" ")).toMatch(/drawn off axis: the shaft overlaps the wall by 0\.05 mm on one side/);
    // volume: the ring's section outside the bore, (pi 8^2 - lens(8, 8.1, 0.15)) over its 8 mm length (its own bore
    // r 4 lies inside the outer bore)
    expect(rel(p.interference!.volume, (Math.PI * 64 - lensArea(8, 8.1, 0.15)) * 8)).toBeLessThan(1e-6);
  }, T);
  it("a shaft tilted 0.01 degrees in its hole is still the fit, with its tilt", () => {
    const block = box([-10, -10, 0], [10, 10, 20]).cut(cyl(5, -1, 22));
    const shaft = cyl(4.99, -5, 30).rotate(0.01, [0, 0, 10], [1, 0, 0]);
    const p = pair(run([{ shape: block, name: "block" }, { shape: shaft, name: "shaft" }]), "block", "shaft");
    expect(p.fits).toHaveLength(1);
    expect(p.fits[0].tilt * (180 / Math.PI)).toBeCloseTo(0.01, 9);
    // the axis swings 10 tan(0.01 deg) = 0.001745 mm at the hole's ends, below the radial play 0.01
    expect(p.fits[0].eccentricity).toBeCloseTo(10 * Math.tan((0.01 * Math.PI) / 180), 9);
    expect(p.freedom.kind).toBe("cylindrical");
  }, T);
  it("a snap arm drawn over its catch: no mate, the freedom is not determined", () => {
    const r = run(snapArm());
    const p = pair(r, "catch", "snap arm");
    // overlap 2 x 12 x 1.5 = 36 mm3
    expect(rel(p.interference!.volume, 36)).toBeLessThan(1e-9);
    expect(p.interference!.readings.map((x) => x.reading)).toEqual(["no reading"]);
    expect(p.freedom.kind).toBe("undetermined");
    expect(p.freedom.dof).toBeNull();
    expect(r.kinematics.joints[0].freedom.kind).toBe("undetermined");
  }, T);
});

describe("RA5: contact within the tolerance; interference by depth; the tolerance is an option", () => {
  beforeAll(initKernel);
  for (const g of [-5e-5, 5e-5, 9e-5])
    it(`faces ${g} mm apart are in planar contact over the whole face`, () => {
      const p = run(gapBoxes(g).parts).pairs[0];
      expect(p.status).toBe("contact");
      expect(p.interference).toBeNull();
      expect(p.distance).toBeNull();
      // 10 x 12 face (round 1 fixture)
      expect(rel(p.contacts[0].area, 120)).toBeLessThan(1e-9);
      // within a factor 3 of the tolerance: listed as borderline
      expect(p.borderline.length).toBeGreaterThan(0);
    }, T);
  it("faces 0.002 mm into each other: an interference, depth 2 V / A", () => {
    const p = run(gapBoxes(-0.002).parts).pairs[0];
    expect(p.status).toBe("interference");
    // slab 10 x 12 x 0.002: V = 0.24, A = 2 120 + 44 0.002 = 240.088: depth 0.48 / 240.088
    expect(p.interference!.depth).toBeCloseTo(0.48 / 240.088, 12);
  }, T);
  it("contactTol 1e-5 mm: faces 5e-5 mm apart are a clearance", () => {
    const r = run(gapBoxes(5e-5).parts, { contactTol: 1e-5 });
    expect(r.tolerances.contact).toBe(1e-5);
    expect(r.tolerances.sizeOnSize).toBe(2e-5);
    expect(r.pairs[0].status).toBe("clearance");
    expect(r.pairs[0].distance!.value).toBeCloseTo(5e-5, 12);
  }, T);
  it("a hinge at scale 0.002 warns; with the tolerance scaled it reads as a hinge again", () => {
    const s = (p: AssemblyPart[]) => p.map((x) => ({ ...x, shape: (x.shape as Shape3D).scale(0.002, [0, 0, 0]) }));
    // pin d 6 becomes 0.012 mm, below 1000 x 1e-4 = 0.1 mm: the warning; play 0.1 becomes 0.0002 = size on size
    const small = run(s(hinge(0.1).parts));
    expect(small.limits.join(" ")).toMatch(/small against the contact tolerance[\s\S]*check the file's units, or pass a smaller contactTol/);
    expect(pair(small, "leaf A", "pin").fits[0].kind).toBe("size-on-size");
    // contactTol 1e-4 x 0.002 = 2e-7: size on size within 4e-7, play 0.0002 a clearance again; no warning
    const scaled = run(s(hinge(0.1).parts), { contactTol: 2e-7 });
    expect(scaled.limits.join(" ")).not.toMatch(/small against the contact tolerance/);
    expect(pair(scaled, "leaf A", "pin").fits[0].kind).toBe("clearance");
    expect(pair(scaled, "leaf A", "pin").freedom.kind).toBe("revolute");
  }, T);
});

describe("RA6: ball in a socket, cone in a seat", () => {
  beforeAll(initKernel);
  it("a ball r 8 held past its centre: spherical, contact over the zone", () => {
    const r = run(socket(4));
    const p = pair(r, "socket", "ball");
    // zone from z -8 to z 4: 2 pi R h = 2 pi 8 12 = 603.186 mm2
    expect(rel(p.contacts[0].area, 2 * Math.PI * 8 * 12)).toBeLessThan(1e-6);
    expect(p.freedom.kind).toBe("spherical");
    expect(p.freedom.oneSided).toEqual([]);
    // the set: the three turns move nothing but the ball (a sphere): idle, and the joint says so
    expect(r.kinematics.sets[0].mobility).toBe(0);
    expect(r.kinematics.sets[0].idle).toHaveLength(3);
    expect(r.kinematics.joints[0].freedom.text).toMatch(/ball is round about 3 axes of its own/);
  }, T);
  it("a ball in a socket open at its centre: spherical, and it lifts out one way", () => {
    const p = pair(run(socket(0)), "socket", "ball");
    // half sphere: 2 pi 8 8 = 402.124 mm2
    expect(rel(p.contacts[0].area, 2 * Math.PI * 64)).toBeLessThan(1e-6);
    expect(p.freedom.kind).toBe("spherical");
    expect(p.freedom.oneSided.map((o) => o.direction.map((x) => Math.round(x * 1e9) / 1e9 + 0))).toEqual([[0, 0, 1]]);
  }, T);
  it("a cone in its seat: turns about the axis, leaves one way", () => {
    const p = pair(run(coneSeat()), "seat", "cone");
    // frustum r 9 to r 4 over 12: slant s = sqrt(5^2 + 12^2) = 13; lateral area pi (9 + 4) 13 = 530.929 mm2
    expect(rel(p.contacts[0].area, Math.PI * 13 * 13)).toBeLessThan(1e-6);
    expect(p.freedom.kind).toBe("revolute");
    // the cone narrows upward, so it leaves downward
    expect(p.freedom.oneSided.filter((o) => o.kind === "translation").map((o) => o.direction.map((x) => Math.round(x * 1e9) / 1e9 + 0))).toEqual([[0, 0, -1]]);
  }, T);
});

describe("RA8: a tab in a slot with play guides", () => {
  beforeAll(initKernel);
  it("a slider 11.8 wide in a 12 slot: width fit, prismatic, lifts one way", () => {
    const r = run(slider(11.8));
    const p = pair(r, "base", "slider");
    expect(p.widthFits).toHaveLength(1);
    const w = p.widthFits[0];
    expect(w.clearance).toBeCloseTo(0.2, 9);
    // H11/c11 over 10 up to 18 mm: 315 um; 200 um is within: it guides
    expect(w.guideLimitUm).toBe(315);
    expect(w.role).toBe("guide");
    expect(w.fit.statement).toMatch(/^modelled width clearance 0\.2 mm \(slot 12 mm, tab 11\.8 mm\)/);
    expect(p.freedom.kind).toBe("prismatic");
    expect(p.freedom.text).toMatch(/slides along \(1, 0, 0\); one way only: can move along \(0, 0, 1\)/);
  }, T);
  it("a slider 11.4 wide (0.6 play, above 315 um) passes through: planar on the floor", () => {
    const p = pair(run(slider(11.4)), "base", "slider");
    expect(p.widthFits[0].role).toBe("pass-through");
    expect(p.freedom.kind).toBe("planar");
  }, T);
  it("a key in a shaft and a hub: the hub slides along the shaft", () => {
    const r = run(keyed());
    // hub bore 24.06 on the shaft 24: c = 0.06, guides (315 um at 24 is 370 um)
    expect(pair(r, "shaft", "hub").fits[0].role).toBe("guide");
    const j = r.kinematics.joints.find((x) => [x.groupA, x.groupB].sort().join() === "0,2")!;
    expect(j.freedom.kind).toBe("prismatic");
    expect(j.freedom.text).toMatch(/slides along \(0, 0, 1\)/);
  }, T);
});

describe("RA9: per-pair time limit", () => {
  beforeAll(initKernel);
  it("a time limit of 0 ms leaves every step undone: not determined, with the reason", () => {
    const r = run(bush(20.03), { pairTimeLimitMs: 0 });
    const p = r.pairs[0];
    expect(p.status).toBe("not-determined");
    expect(p.incomplete).toContain("common");
    expect(p.reason).toMatch(/steps? not run in full within the time limit of 0 ms/);
    expect(p.freedom.kind).toBe("undetermined");
  }, T);
});

describe("RA12: readings and limits", () => {
  beforeAll(initKernel);
  it("a gasket drawn at free thickness: no reading, its depth 2 V / A", () => {
    const p = pair(run(gasket()), "flange 2", "gasket");
    // flange 2 from z 9.5, gasket to z 10.5: a ring d 36..60, 1 thick: V = pi (30^2 - 18^2) 1 = 1809.56 mm3,
    // A = 2 pi (900 - 324) + 2 pi (30 + 18) 1 = 3920.71 mm2: depth 2 V / A = 0.923077
    const V = Math.PI * (900 - 324), A = 2 * Math.PI * (900 - 324) + 2 * Math.PI * 48;
    expect(rel(p.interference!.volume, V)).toBeLessThan(1e-9);
    expect(p.interference!.depth).toBeCloseTo((2 * V) / A, 9);
    expect(p.interference!.readings.map((x) => x.reading)).toEqual(["no reading"]);
    // the flange's outer cylinder against the gasket's bore is not a fit: as one it would overlap far more
    expect(p.fits).toEqual([]);
    expect(p.notes.join(" ")).toMatch(/not read as a fit/);
  }, T);
  it("limits name a face given as a part, a compound of two solids, and two coinciding parts", () => {
    const r = run([{ shape: box([0, 0, 0], [10, 10, 10]), name: "block" }, facePart(), compoundPart()]);
    const text = r.limits.join("\n");
    expect(text).toMatch(/a face is a single face, not one solid: it has no volume/);
    expect(text).toMatch(/two solids is a compound of 2 solids, not one solid: its solids are taken together as one part/);
    const twice = run([{ shape: box([0, 0, 0], [10, 10, 10]), name: "a" }, { shape: box([0, 0, 0], [10, 10, 10]), name: "b" }]);
    expect(twice.limits.join("\n")).toMatch(/a and b coincide: the same solid placed twice in the same place/);
    expect(twice.kinematics.joints[0].freedom.kind).toBe("undetermined");
  }, T);
});
