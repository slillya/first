import { beforeAll, describe, expect, it } from "vitest";
import { recognize } from "../src/review/recognize";
import { reviewPart } from "../src/review/rules";
import type { CantileverFeature, Finding, PartFeatures } from "../src/review/types";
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
    expect(s.fix).toContain(">= 12.2 mm");
    expect(s.source).toBe("bayer-snapfit");
    expect(fs[0].severity).toBe("error"); // errors sort first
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

  it("tapered to half uses C = 1.09", () => {
    const pf = features(F.taperedArm({ L: 12, b: 8, t: 2, H: 1.2, leadDeg: 30, returnDeg: 90 }, 1));
    const c = pf.features.find((f) => f.type === "cantilever") as CantileverFeature;
    const [s] = byRule(reviewPart(pf, { material: "pom", process: "im" }), "snap.strain");
    expect(s.values.strain).toBeCloseTo((c.thicknessRoot * 1.2) / (1.09 * c.length ** 2), 6);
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

  it("uniform wall: the thick base of a rib plate differs from the rib", () => {
    const fs = reviewPart(features(F.ribPlate()), { material: "abs", process: "im" });
    expect(byRule(fs, "im.uniform-wall").length).toBeGreaterThan(0);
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
