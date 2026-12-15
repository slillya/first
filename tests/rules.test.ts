import { beforeAll, describe, expect, it } from "vitest";
import { recognize } from "../src/review/recognize";
import { strainAtRoot } from "../src/eng";
import { reviewPart, roundDown, roundUp } from "../src/review/rules";
import type { CantileverFeature, Feature, Finding, PartFeatures, Vec3 } from "../src/review/types";
import { SEED_RULES } from "../knowledge/seed-search";
import * as F from "./fixtures/parts";

beforeAll(() => F.initKernel(), 60_000);

const C = 2 / 3;
const strain = (t: number, y: number, L: number) => (t * y) / (C * L * L);
const lmin = (t: number, y: number, eps: number) => Math.sqrt((t * y) / (C * eps));
const byRule = (fs: Finding[], id: string) => fs.filter((f) => f.ruleId === id);
const features = (shape: Parameters<typeof F.meshOfShape>[0]): PartFeatures => recognize(F.meshOfShape(shape));

describe("snap-fit review on recognised fixtures", () => {
  // The plan's acceptance case: a 1.5 mm thick ABS tab, 8 mm long, with a 1.2 mm hook.
  const tab = { L: 8, b: 6, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 };

  it("1.5 mm x 8 mm ABS tab with 1.2 mm permanent hook: over-strained, with the correct minimum length", () => {
    const fs = reviewPart(features(F.hookedArm(tab)), { material: "abs", process: "im" });
    const [s] = byRule(fs, "snap.strain");
    expect(s.severity).toBe("error");
    expect(s.title).toBe("Snap tab over-strained");
    // 90 deg return: permanent, single-use strain 1.8% for ABS.
    expect(s.values.permissibleStrain).toBe(0.018);
    expect(s.values.strain).toBeCloseTo(strain(1.5, 1.2, 8), 4);
    expect(s.values.strainRatio).toBeCloseTo(strain(1.5, 1.2, 8) / 0.018, 3);
    expect(s.values.minLength).toBeCloseTo(lmin(1.5, 1.2, 0.018), 3); // 12.25 mm
    expect(s.fix).toContain(">= 12.3 mm"); // rounded up: 12.2 would still fail (ratio 1.008)
    expect(s.source).toBe("bayer-snapfit");
    expect(fs[0].severity).toBe("error"); // errors sort first
  });

  it("every bound printed in the fix, when applied, passes the check it came from", () => {
    const fs = reviewPart(features(F.hookedArm(tab)), { material: "abs", process: "im" });
    const [s] = byRule(fs, "snap.strain");
    const { length: L, thickness: t, deflection: y, permissibleStrain: eps } = s.values;
    const num = (re: RegExp) => Number(s.fix.match(re)![1]);
    const longer = num(/Lengthen to >= ([\d.]+) mm/);
    const thinner = num(/root to <= ([\d.]+) mm/);
    const lower = num(/hook to <= ([\d.]+) mm/);
    expect(strainAtRoot(t, y, longer)).toBeLessThanOrEqual(eps * (1 + 1e-9));
    expect(strainAtRoot(thinner, y, L)).toBeLessThanOrEqual(eps * (1 + 1e-9));
    expect(strainAtRoot(t, lower, L)).toBeLessThanOrEqual(eps * (1 + 1e-9));
    // And the bounds are tight: one step (0.1 mm for length, 0.01 for the others) the other way fails.
    expect(strainAtRoot(t, y, longer - 0.1)).toBeGreaterThan(eps);
    expect(strainAtRoot(thinner + 0.01, y, L)).toBeGreaterThan(eps);
    expect(strainAtRoot(t, lower + 0.01, L)).toBeGreaterThan(eps);
  });

  it("bounds in the pin, rib and corner fixes pass when applied", () => {
    const pf = {
      bbox: { min: [0, 0, 0], max: [40, 40, 20] },
      thickness: { min: 2, minAt: [0, 0, 0], median: 2 },
      features: [
        { type: "coaxial-pair", id: "cp", holeDiameter: 6.013, shaftDiameter: 5.9, clearance: 0.113, overlap: 4, axis: [0, 0, 1], center: [0, 0, 0], shaftId: "s", holeId: "h", faceIds: [] },
        { type: "rib", id: "rb", thickness: 2, height: 9.7, length: 20, wallThickness: 2.7, spacing: 4.9, normal: [0, 0, 1], center: [0, 0, 0], faceIds: [] },
        { type: "inside-corner", id: "ic", radius: 0.1, wallThickness: 2.333, length: 10, center: [0, 0, 0], faceIds: [] },
      ],
    } as unknown as PartFeatures;
    const num = (text: string, re: RegExp) => Number(text.match(re)![1]);
    const pin = byRule(reviewPart(pf, { material: "abs", process: "fdm" }), "print.clearance")[0];
    const free = pin.values.free;
    expect(num(pin.fix, /hole to >= ([\d.]+) mm/) - 5.9).toBeGreaterThanOrEqual(free - 1e-9);
    expect(6.013 - num(pin.fix, /pin to <= ([\d.]+) mm/)).toBeGreaterThanOrEqual(free - 1e-9);
    const rib = byRule(reviewPart(pf, { material: "abs", process: "im" }), "im.rib")[0];
    const w = 2.7;
    expect(num(rib.fix, /to <= ([\d.]+) mm/)).toBeLessThanOrEqual(3 * w);
    expect(num(rib.fix, /ribs >= ([\d.]+) mm/)).toBeGreaterThanOrEqual(2 * w);
    const corner = byRule(reviewPart(pf, { material: "abs", process: "im" }), "im.corner")[0];
    expect(num(corner.fix, /wall \(([\d.]+) mm/)).toBeGreaterThanOrEqual(0.5 * 2.333);
  });

  it("roundUp and roundDown keep a bound on the safe side and leave exact values alone", () => {
    expect(roundUp(12.247, 1)).toBe(12.3);
    expect(roundDown(12.247, 1)).toBe(12.2);
    expect(roundUp(0.75, 2)).toBe(0.75);
    expect(roundDown(0.75, 2)).toBe(0.75);
    expect(roundUp(0.1 + 0.2, 1)).toBe(0.3);
    expect(roundDown(3 - 4e-16, 3)).toBe(3);
  });

  it("the same tab at 16 mm passes", () => {
    const fs = reviewPart(features(F.hookedArm({ ...tab, L: 16 })), { material: "abs", process: "im" });
    const [s] = byRule(fs, "snap.strain");
    expect(s.severity).toBe("info");
    expect(s.values.strainRatio).toBeCloseTo(strain(1.5, 1.2, 16) / 0.018, 3); // 0.59
    expect(fs.some((f) => f.severity === "error")).toBe(false);
  });

  it("releasable hook (45 deg return) uses the repeated strain: 16 mm is marginal, minimum 15.7 mm", () => {
    const short = reviewPart(features(F.hookedArm({ ...tab, returnDeg: 45 })), { material: "abs", process: "im" });
    const [s8] = byRule(short, "snap.strain");
    expect(s8.severity).toBe("error");
    expect(s8.values.permissibleStrain).toBe(0.011);
    expect(s8.values.minLength).toBeCloseTo(lmin(1.5, 1.2, 0.011), 3); // 15.67 mm
    const long = reviewPart(features(F.hookedArm({ ...tab, L: 16, returnDeg: 45 })), { material: "abs", process: "im" });
    const [s16] = byRule(long, "snap.strain");
    expect(s16.severity).toBe("warn"); // ratio 0.96: not over-strained, but within 20% of the limit
    expect(s16.values.strainRatio).toBeCloseTo(strain(1.5, 1.2, 16) / 0.011, 3);
    expect(byRule(long, "snap.return-angle")[0].title).toBe("Releasable snap");
  });

  it("forces, angles, root, process and advice", () => {
    const fs = reviewPart(features(F.hookedArm({ ...tab, leadDeg: 50 })), { material: "abs", process: "fdm" });
    const [s] = byRule(fs, "snap.strain");
    // Deflection force P = b t^2/6 * E eps / L; mating force with ABS on ABS mu 0.69.
    const eps = strain(1.5, 1.2, 8);
    const P = ((6 * 1.5 ** 2) / 6) * ((2300 * eps) / 8);
    expect(s.values.deflectionForce).toBeCloseTo(P, 2);
    const ta = Math.tan((50 * Math.PI) / 180);
    expect(s.values.matingForce).toBeCloseTo((P * (0.69 + ta)) / (1 - 0.69 * ta), 1);
    expect(byRule(fs, "snap.lead-angle")[0].severity).toBe("warn");
    expect(byRule(fs, "snap.root-radius")[0].title).toBe("Sharp root");
    expect(byRule(fs, "snap.fdm-orientation")).toHaveLength(1);
    expect(byRule(fs, "snap.lengthen-first")).toHaveLength(1);
    expect(byRule(fs, "snap.taper")[0].values.taperedStrain).toBeCloseTo((1.5 * 1.2) / (1.09 * 64), 4);
    expect(byRule(fs, "snap.return-angle")[0].title).toBe("Permanent snap");
    expect(byRule(fs, "snap.im-undercut")).toHaveLength(0);

    const filleted = reviewPart(features(F.hookedArm({ ...tab, L: 16, rootFillet: 0.75 })), { material: "abs", process: "im" });
    expect(byRule(filleted, "snap.root-radius")).toHaveLength(0); // r/t = 0.5
    expect(byRule(filleted, "snap.im-undercut")).toHaveLength(1);
  });

  it("U-slot tab: no root-fillet warning (no thickness step), PC strain", () => {
    const a = { L: 14, b: 8, t: 2, H: 1.2, leadDeg: 30, returnDeg: 45 };
    const fs = reviewPart(features(F.uSlotTab(a)), { material: "pc", process: "im" });
    expect(byRule(fs, "snap.root-radius")).toHaveLength(0);
    const [s] = byRule(fs, "snap.strain");
    expect(s.values.strain).toBeCloseTo(strain(2, 1.2, 14), 4);
    expect(s.values.permissibleStrain).toBe(0.024);
  });

  it("tapered to half: the measured profile's strain, within 0.2% of the designed arm (C = 4(4 ln 2 - 2.5))", async () => {
    const pf = features(F.taperedArm({ L: 12, b: 8, t: 2, H: 1.2, leadDeg: 30, returnDeg: 90 }, 1));
    const c = pf.features.find((f) => f.type === "cantilever") as CantileverFeature;
    const [s] = byRule(reviewPart(pf, { material: "pom", process: "im" }), "snap.strain");
    // (a) The designed arm, 2 -> 1 mm over 12 mm with a 1.2 mm hook: exact strain t y / (C L^2), C = 4(4 ln 2 - 2.5).
    // The recogniser reads the root as 1.9983 for a designed 2, so the rule (which integrates the measured profile) is
    // held to the design within 0.2%.
    const designed = (2 * 1.2) / (4 * (4 * Math.LN2 - 2.5) * 12 ** 2);
    expect(Math.abs((s.values.strain as number) / designed - 1)).toBeLessThan(0.002);
    // (b) Wiring: the rule's strain is the catalog's snapfit.strainForProfile on the feature's own profile.
    const { runCalc } = await import("../src/eng/catalog");
    const r = runCalc("snapfit.strainForProfile", { stations: c.profile!.map((p) => ({ s: p.s, t: p.thickness, b: p.width })), y: c.hook!.height });
    expect(Math.abs((s.values.strain as number) - (r.results.strainMax.value as number))).toBeLessThan(1e-12);
  });

  it("metal arm uses yield strain", () => {
    const [s] = byRule(reviewPart(features(F.hookedArm(tab)), { material: "steel-1018", process: "cnc" }), "snap.strain");
    expect(s.values.permissibleStrain).toBeCloseTo(370 / 205000, 9);
  });
});

describe("walls and holes", () => {
  it("thin box: process minimum and recommended", () => {
    const pf = features(F.box(0.6));
    const fdm = reviewPart(pf, { material: "pla", process: "fdm" });
    expect(byRule(fdm, "wall.min").length).toBe(5); // 0.6 < 0.8
    const sla = reviewPart(pf, { material: "pla", process: "sla" });
    expect(byRule(sla, "wall.min")).toHaveLength(0);
    expect(byRule(sla, "wall.recommended").length).toBe(5); // 0.6 < 1.0
    const im = reviewPart(features(F.box(1.2)), { material: "abs", process: "im" });
    expect(byRule(im, "wall.recommended").length).toBe(5); // 1.2 < 2.0
    expect(byRule(im, "im.wall-range")).toHaveLength(0); // 1.14-3.56 for ABS
    const thin = reviewPart(features(F.box(1.0)), { material: "abs", process: "im" });
    expect(byRule(thin, "im.wall-range")[0].values).toMatchObject({ min: 1.14, max: 3.56 });
  });

  it("uniform wall: a rib is judged as a rib, not as a non-uniform wall; plain walls still are", () => {
    // Before ribs were recognised, the rib plate's 1.5 mm rib was flagged against its 3 mm base by im.uniform-wall.
    const fs = reviewPart(features(F.ribPlate()), { material: "abs", process: "im" });
    expect(byRule(fs, "im.uniform-wall")).toHaveLength(0);
    expect(byRule(fs, "im.rib")).toHaveLength(1);
    const wall = (id: string, thickness: number, area: number) => ({ type: "thin-wall" as const, id, thickness, area, center: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3, faceIds: [] });
    const pf: PartFeatures = { bbox: { min: [0, 0, 0], max: [1, 1, 1] }, thickness: { min: 1, minAt: [0, 0, 0], median: 2 }, features: [wall("w1", 2, 1000), wall("w2", 3.2, 100)] };
    const u = byRule(reviewPart(pf, { material: "abs", process: "im" }), "im.uniform-wall");
    expect(u).toHaveLength(1);
    expect(u[0].featureId).toBe("w2");
    expect(u[0].values.nominal).toBe(2);
  });

  it("holes: printed minimum, clearance series, nylon moisture", () => {
    const pf = features(F.plateWithHoles());
    const fdm = reviewPart(pf, { material: "pa12", process: "sls" });
    expect(byRule(fdm, "fit.moisture")).toHaveLength(1);
    // d 6 through hole is not an ISO 273 clearance size: no screw finding.
    expect(byRule(fdm, "fit.screw-clearance")).toHaveLength(0);
  });

  it("every finding names a seed rule and its source", () => {
    const ids = new Set(SEED_RULES.map((r) => r.id));
    const fs = [
      ...reviewPart(features(F.hookedArm({ L: 8, b: 6, t: 1.5, H: 1.2, leadDeg: 50, returnDeg: 90 })), { material: "abs", process: "fdm" }),
      ...reviewPart(features(F.box(0.6)), { material: "pla", process: "fdm" }),
    ];
    for (const f of fs) {
      expect(ids.has(f.ruleId!)).toBe(true);
      expect(f.source).toBeTruthy();
      expect(f.fix.length).toBeGreaterThan(3);
    }
  });

  it("rejects an unknown material", () => {
    expect(() => reviewPart({ bbox: { min: [0, 0, 0], max: [1, 1, 1] }, thickness: { min: 1, minAt: [0, 0, 0], median: 1 }, features: [] }, { material: "cheese", process: "fdm" })).toThrow(/unknown material/);
  });
});

describe("package 25 rules: bosses, printed joints, ribs, corners, draft, undercuts, overhangs, voids", () => {
  const blank = (features: Feature[], extra: Partial<PartFeatures> = {}): PartFeatures => ({
    bbox: { min: [0, 0, 0], max: [50, 50, 20] },
    thickness: { min: 2, minAt: [0, 0, 0], median: 2 },
    features,
    ...extra,
  });
  const arm = { L: 16, b: 8, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90, rootFillet: 0.75 };

  it("im.boss: boss wall over 60% of the nominal wall; screw boss OD check", () => {
    const fs = reviewPart(features(F.bossPlate()), { material: "abs", process: "im" });
    const [b] = byRule(fs, "im.boss");
    expect(b.severity).toBe("warn");
    expect(b.values.wall).toBeCloseTo(2.5, 3);
    expect(b.values.nominalWall).toBeCloseTo(4, 2); // the 4 mm base
    expect(b.values.maxWall).toBeCloseTo(2.4, 2);
    expect(b.source).toBe("bayer-partmold");
    expect(byRule(reviewPart(features(F.bossPlate()), { material: "abs", process: "fdm" }), "im.boss")).toHaveLength(0);
    // M3 tap drill 2.5 mm in a 10 mm boss: OD 3.33 x d, oversized.
    const boss = { type: "boss" as const, id: "boss-1", outerDiameter: 10, holeDiameter: 2.5, wall: 3.75, height: 10, holeDepth: 8, axis: [0, 0, 1] as Vec3, center: [0, 0, 5] as Vec3, shaftId: "s", holeId: "h", faceIds: [] };
    const od = byRule(reviewPart(blank([boss], { thickness: { min: 2, minAt: [0, 0, 0], median: 8 } }), { material: "abs", process: "im" }), "im.boss");
    expect(od).toHaveLength(1);
    expect(od[0].title).toBe("Screw boss oversized");
    expect(od[0].values.ratio).toBeCloseTo(10 / 3, 3);
  });

  it("print.clearance: same-part pin and hole against the process clearances", () => {
    // 0.5 mm clearance: free for FDM (0.5) and SLS (0.3).
    for (const process of ["fdm", "sls"]) expect(byRule(reviewPart(features(F.pinInHole()), { material: "pla", process }), "print.clearance"), process).toHaveLength(0);
    const pair = (clearance: number) => ({ type: "coaxial-pair" as const, id: "pair-1", holeDiameter: 6 + clearance, shaftDiameter: 6, clearance, overlap: 6, axis: [0, 0, 1] as Vec3, center: [0, 0, 3] as Vec3, shaftId: "s", holeId: "h", faceIds: [] });
    const bind = byRule(reviewPart(blank([pair(0.3)]), { material: "pla", process: "fdm" }), "print.clearance");
    expect(bind[0].severity).toBe("warn");
    expect(bind[0].fix).toContain(">= 6.5 mm");
    const fuse = byRule(reviewPart(blank([pair(0.1)]), { material: "pla", process: "fdm" }), "print.clearance");
    expect(fuse[0].severity).toBe("error");
    expect(byRule(reviewPart(blank([pair(0.1)]), { material: "abs", process: "im" }), "print.clearance")).toHaveLength(0);
  });

  it("im.rib: proportions against the wall it stands on", () => {
    const [r] = byRule(reviewPart(features(F.twoRibPlate()), { material: "abs", process: "im" }), "im.rib");
    // 1.5 mm on a 3 mm wall is 50%: fine; 10 mm tall is over 3 x 3 mm; 8 mm spacing is over 2 x 3 mm.
    expect(r.detail).toContain("height 10 mm is over 3 x the wall");
    expect(r.detail).not.toContain("spacing");
    expect(r.detail).not.toContain("thickness");
    const rib = (thickness: number, spacing: number | null) => ({ type: "rib" as const, id: "rib-1", thickness, height: 5, length: 30, wallThickness: 2, spacing, normal: [0, 1, 0] as Vec3, center: [0, 0, 0] as Vec3, faceIds: [] });
    const thick = byRule(reviewPart(blank([rib(1.6, 3)]), { material: "abs", process: "im" }), "im.rib")[0];
    expect(thick.detail).toContain("over 60%");
    expect(thick.detail).toContain("spacing 3 mm");
    expect(byRule(reviewPart(blank([rib(1, 6)]), { material: "abs", process: "im" }), "im.rib")).toHaveLength(0);
  });

  it("im.corner: sharp and small inside radii, one finding at the worst corner", () => {
    const sharp = byRule(reviewPart(features(F.lBracket()), { material: "abs", process: "im" }), "im.corner");
    expect(sharp).toHaveLength(1);
    expect(sharp[0].values).toMatchObject({ corners: 1, sharp: 1, radius: 0 });
    expect(sharp[0].values.required).toBeCloseTo(1, 2);
    // r 1 on a 2 mm wall is exactly half: passes.
    expect(byRule(reviewPart(features(F.filletedBracket(1)), { material: "abs", process: "im" }), "im.corner")).toHaveLength(0);
    expect(byRule(reviewPart(features(F.filletedBracket(0.5)), { material: "abs", process: "im" }), "im.corner")[0].title).toBe("Small inside radii");
    expect(byRule(reviewPart(features(F.lBracket()), { material: "abs", process: "fdm" }), "im.corner")).toHaveLength(0);
  });

  it("im.draft: square walls fail, a 1.5 degree drafted block passes, and the pull direction is checked", () => {
    const box = byRule(reviewPart(features(F.box(1.2)), { material: "abs", process: "im" }), "im.draft");
    expect(box).toHaveLength(1);
    expect(box[0].severity).toBe("warn");
    expect(box[0].values).toMatchObject({ faces: 8, minDraftDeg: 0, requiredDeg: 0.5, recommendedDeg: 1.5 });
    expect(byRule(reviewPart(features(F.draftedBlock(1.5)), { material: "abs", process: "im" }), "im.draft")).toHaveLength(0);
    const one = byRule(reviewPart(features(F.draftedBlock(1)), { material: "abs", process: "im" }), "im.draft");
    expect(one.map((f) => f.severity)).toEqual(["info"]);
    // Analysed along +Z: a context asking for X is reported, not silently checked; -Z is the same line.
    const pf = features(F.box(1.2));
    const other = reviewPart(pf, { material: "abs", process: "im", pullDirection: [1, 0, 0] });
    expect(byRule(other, "im.draft")).toHaveLength(0);
    expect(other.some((f) => f.ruleId === null && f.title === "Draft and undercuts not checked")).toBe(true);
    expect(byRule(reviewPart(pf, { material: "abs", process: "im", pullDirection: [0, 0, -1] }), "im.draft")).toHaveLength(1);
    expect(byRule(reviewPart(pf, { material: "abs", process: "im", pullDirection: null }), "im.draft")).toHaveLength(0);
  });

  it("snap.im-undercut follows the geometry: a hook over its base is flagged, one over a window is not", () => {
    const trapped = byRule(reviewPart(features(F.hookedArm(arm)), { material: "abs", process: "im" }), "snap.im-undercut");
    expect(trapped).toHaveLength(1);
    expect(trapped[0].values.undercutArea).toBeGreaterThan(9);
    expect(byRule(reviewPart(features(F.hookedArmWindow(arm)), { material: "abs", process: "im" }), "snap.im-undercut")).toHaveLength(0);
    // Without an analysis, every moulded hook is flagged as the seed rule states.
    const blanket = recognize(F.meshOfShape(F.hookedArmWindow(arm)), { pullDirection: null });
    expect(byRule(reviewPart(blanket, { material: "abs", process: "im" }), "snap.im-undercut")).toHaveLength(1);
  });

  it("fdm.overhang: a wide ledge needs support, a short bridge does not, a supported part has none", () => {
    const ledge = byRule(reviewPart(features(F.ledge()), { material: "pla", process: "fdm" }), "fdm.overhang");
    expect(ledge).toHaveLength(1);
    expect(ledge[0].severity).toBe("warn");
    expect(ledge[0].values).toMatchObject({ angleDeg: 90, maxOverhangDeg: 45, maxBridge: 10 });
    expect(ledge[0].values.span).toBeCloseTo(16, 3);
    const bridge = byRule(reviewPart(features(F.bridge()), { material: "pla", process: "fdm" }), "fdm.overhang");
    expect(bridge.map((f) => [f.severity, f.title])).toEqual([["info", "Bridge"]]);
    for (const shape of [F.pinPlate(), F.plateWithHoles(), F.box(1.2)])
      expect(byRule(reviewPart(features(shape), { material: "pla", process: "fdm" }), "fdm.overhang")).toHaveLength(0);
    expect(byRule(reviewPart(features(F.ledge()), { material: "pa12", process: "sls" }), "fdm.overhang")).toHaveLength(0);
  });

  it("print.escape: an enclosed void in powder and resin processes", () => {
    const pf = features(F.voidBlock());
    const sls = byRule(reviewPart(pf, { material: "pa12", process: "sls" }), "print.escape");
    expect(sls).toHaveLength(1);
    expect(sls[0].values).toMatchObject({ volume: 800, escapeHole: 5 });
    expect(byRule(reviewPart(pf, { material: "pla", process: "sla" }), "print.escape")[0].values.escapeHole).toBe(4);
    expect(byRule(reviewPart(pf, { material: "pla", process: "fdm" }), "print.escape")).toHaveLength(0);
  });

  it("new findings name a seed rule and its source, and ids are unique within a part", () => {
    const ids = new Set(SEED_RULES.map((r) => r.id));
    const parts = [
      reviewPart(features(F.bossPlate()), { material: "abs", process: "im" }),
      reviewPart(features(F.twoRibPlate()), { material: "abs", process: "im" }),
      reviewPart(features(F.hookedArm(arm)), { material: "abs", process: "im" }),
      reviewPart(features(F.ledge()), { material: "pla", process: "fdm" }),
      reviewPart(features(F.bridge()), { material: "pla", process: "fdm" }),
      reviewPart(features(F.voidBlock()), { material: "pa12", process: "sls" }),
    ];
    for (const fs of parts) {
      for (const f of fs) {
        expect(ids.has(f.ruleId!), f.id).toBe(true);
        expect(f.source, f.id).toBeTruthy();
      }
      expect(new Set(fs.map((f) => f.id)).size).toBe(fs.length);
    }
  });

  it("an undercut on no snap arm is reported under im.undercut", () => {
    // Holes across the pull: the plate with holes, pulled along X.
    const pf = recognize(F.meshOfShape(F.plateWithHoles()), { pullDirection: [1, 0, 0] });
    const fs = reviewPart(pf, { material: "abs", process: "im", pullDirection: [1, 0, 0] });
    const u = fs.filter((f) => f.title === "Undercut");
    expect(u).toHaveLength(1);
    expect(u[0].ruleId).toBe("im.undercut");
    expect(u[0].source).toBe("bayer-partmold");
    expect(u[0].title).toBe("Undercut"); // the seed rule's own title is "Undercut needs a side action"
  });
});
