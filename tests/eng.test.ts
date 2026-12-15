import { describe, expect, it } from "vitest";
import {
  analyzeSnap,
  archardDepth,
  axialForce,
  checkPV,
  deflectionForce,
  fit,
  fitFromString,
  friction,
  getMaterial,
  getProcess,
  holeDeviations,
  isSelfLocking,
  iso2768,
  IT,
  MATERIALS,
  matchClearanceHole,
  minLengthForStrain,
  nearestPreferredFit,
  permissibleStrain,
  pressFit,
  processITGrades,
  processTolerance,
  requireMaterial,
  rootCompliance,
  rootKt,
  shaftDeviations,
  strainAtRoot,
  strainVerdict,
  thermalClearanceChange,
  thicknessForStrain,
} from "../src/eng";

const within = (actual: number, expected: number, rel: number) => expect(Math.abs(actual - expected) / Math.abs(expected)).toBeLessThanOrEqual(rel);

describe("materials", () => {
  it("loads all 20 materials and finds by id, name and alias", () => {
    expect(MATERIALS).toHaveLength(20);
    expect(getMaterial("abs")!.E).toBe(2300);
    expect(getMaterial("Polycarbonate")!.id).toBe("pc");
    expect(getMaterial("Lexan")!.id).toBe("pc");
    expect(getMaterial("unobtainium")).toBeUndefined();
  });

  it("permissible strain: tabulated for plastics, yield/E for metals with 60% for repeated", () => {
    expect(permissibleStrain(requireMaterial("abs"), "single")).toBe(0.018);
    expect(permissibleStrain(requireMaterial("abs"), "repeated")).toBe(0.011);
    const al = requireMaterial("al-6061-t6");
    expect(permissibleStrain(al, "single")).toBeCloseTo(276 / 68900, 10);
    expect(permissibleStrain(al, "repeated")).toBeCloseTo((0.6 * 276) / 68900, 10);
  });

  it("friction pairs", () => {
    const pom = requireMaterial("pom");
    expect(friction(pom)).toBe(0.41);
    expect(friction(pom, "steel")).toBe(0.28);
    expect(friction(pom, requireMaterial("steel-1018"))).toBe(0.28);
  });
});

describe("snap-fit (Bayer)", () => {
  // Bayer worked example: PC, thickness tapered to half, L 19, b 9.5, y 2.4, eps 2%, Es 1815 MPa, mu 0.6, lead 30 deg.
  const L = 19, b = 9.5, y = 2.4, eps = 0.02, Es = 1815, mu = 0.6;

  it("reproduces the worked example: t = 3.28 mm, P = 32.5 N, W = 58.5 N", () => {
    const t = thicknessForStrain(eps, y, L, "taper-thickness");
    within(t, 3.28, 0.01);
    const P = deflectionForce(b, t, Es, eps, L);
    within(P, 32.5, 0.01);
    const W = axialForce(P, mu, 30);
    within(W, 58.5, 0.01);
    // Same through the combined analysis.
    const r = analyzeSnap({ L, b, t, y, E: Es, mu, section: "taper-thickness", leadAngleDeg: 30 });
    within(r.strain, eps, 1e-9);
    within(r.P, 32.5, 0.01);
    within(r.W!, 58.5, 0.01);
  });

  it("constant-section force equals E*b*t^3*y/(4*L^3)", () => {
    const t = 2, E = 2300;
    const e = strainAtRoot(t, y, L, "constant");
    expect(deflectionForce(b, t, E, e, L)).toBeCloseTo((E * b * t ** 3 * y) / (4 * L ** 3), 9);
  });

  it("geometry factors and taper benefit", () => {
    // Taper to half allows 1.09/(2/3) = 1.635x the deflection at the same strain (about 63% more).
    const yConst = (eps * (2 / 3) * L * L) / 2;
    const yTaper = (eps * 4 * (4 * Math.LN2 - 2.5) * L * L) / 2; // the exact 4(4 ln 2 - 2.5) = 1.090355; the Bayer guide rounds it to 1.09
    within(yTaper / yConst - 1, 0.635, 0.001);
    expect(strainAtRoot(2, 1, 10, "taper-width")).toBeCloseTo((2 * 1) / ((8 / 27) * (1.5 + Math.log(4)) * 100), 12); // exact 0.855198; the Bayer guide rounds it to 0.86
  });

  it("minimum length is consistent with the strain formula", () => {
    const Lmin = minLengthForStrain(0.011, 1.5, 1.2);
    expect(strainAtRoot(1.5, 1.2, Lmin)).toBeCloseTo(0.011, 12);
  });

  it("retention, self-locking and 90 degree hooks", () => {
    expect(axialForce(10, 0.5, 90)).toBe(Infinity);
    expect(isSelfLocking(0.5, 90)).toBe(true);
    // tan(63.43 deg) = 2 = 1/mu for mu 0.5
    expect(isSelfLocking(0.5, 64)).toBe(true);
    expect(isSelfLocking(0.5, 60)).toBe(false);
    expect(axialForce(10, 0.5, 64)).toBe(Infinity);
    expect(axialForce(10, 0, 45)).toBeCloseTo(10, 9);
  });

  it("root compliance and Kt", () => {
    expect(rootCompliance(2, 20)).toBeCloseTo(1.133, 9);
    expect(rootKt(0.5, 1)).toBeCloseTo(0.9072 * Math.pow(0.5, -1 / 3), 9);
    expect(rootKt(2, 1)).toBe(1); // clamped
    const withQ = analyzeSnap({ L: 20, b: 5, t: 2, y: 1, E: 2300, mu: 0.6, rootCompliance: true });
    const rigid = analyzeSnap({ L: 20, b: 5, t: 2, y: 1, E: 2300, mu: 0.6 });
    expect(withQ.strain).toBeLessThan(rigid.strain);
    expect(rigid.Q).toBe(1);
  });

  it("verdict thresholds and use selection", () => {
    expect(strainVerdict(1.01)).toBe("over-strained");
    expect(strainVerdict(1)).toBe("marginal");
    expect(strainVerdict(0.8)).toBe("marginal");
    expect(strainVerdict(0.79)).toBe("ok");
    const abs = requireMaterial("abs");
    const permissible = abs.snapStrain!;
    const releasable = analyzeSnap({ L: 8, b: 5, t: 1.5, y: 1.2, E: abs.E, mu: abs.friction.self, returnAngleDeg: 45, permissible });
    expect(releasable.use).toBe("repeated");
    expect(releasable.permissibleStrain).toBe(0.011);
    const unknown = analyzeSnap({ L: 8, b: 5, t: 1.5, y: 1.2, E: abs.E, mu: abs.friction.self, permissible });
    expect(unknown.use).toBe("repeated");
    const permanent = analyzeSnap({ L: 8, b: 5, t: 1.5, y: 1.2, E: abs.E, mu: abs.friction.self, returnAngleDeg: 90, permissible });
    expect(permanent.use).toBe("single");
    expect(permanent.retention).toBe(Infinity);
    expect(permanent.selfLocking).toBe(true);
    // 1.5 x 8 mm ABS tab, 1.2 mm hook: eps = 1.5*1.2/((2/3)*64) = 4.2%, far over 1.1%.
    expect(releasable.strain).toBeCloseTo((1.5 * 1.2) / ((2 / 3) * 64), 12);
    expect(releasable.verdict).toBe("over-strained");
    expect(releasable.minLength).toBeCloseTo(Math.sqrt((1.5 * 1.2) / ((2 / 3) * 0.011)), 9);
    expect(releasable.shortBeam).toBe(false);
  });
});

describe("ISO 286 fits", () => {
  it("IT table lookup by range (over previous, up to and including)", () => {
    expect(IT(7, 25)).toBe(21);
    expect(IT(7, 30)).toBe(21);
    expect(IT(7, 30.01)).toBe(25);
    expect(IT(6, 3)).toBe(6);
    expect(() => IT(3, 10)).toThrow();
    expect(() => IT(7, 600)).toThrow();
  });

  const cases: [string, string, number, number][] = [
    ["25 H7/g6", "clearance", 7, 41],
    ["10 H8/f7", "clearance", 13, 50],
    ["50 H11/c11", "clearance", 130, 450],
  ];
  for (const [spec, kind, lo, hi] of cases)
    it(`${spec}: ${kind} ${lo} to ${hi} um`, () => {
      const f = fitFromString(spec);
      expect(f.kind).toBe(kind);
      expect(f.minClearance).toBe(lo);
      expect(f.maxClearance).toBe(hi);
    });

  it("25 H7/p6: interference 1 to 35 um", () => {
    const f = fit(25, "H7", "p6");
    expect(f.kind).toBe("interference");
    expect(f.minInterference).toBe(1);
    expect(f.maxInterference).toBe(35);
  });

  it("40 H7/s6: interference 18 to 59 um", () => {
    const f = fit(40, "H7", "s6");
    expect(f.kind).toBe("interference");
    expect(f.minInterference).toBe(18);
    expect(f.maxInterference).toBe(59);
  });

  it("25 u6 shaft is +48/+61 um", () => {
    expect(shaftDeviations("u", 6, 25)).toEqual({ upper: 61, lower: 48 });
  });

  it("25 H7/k6 is a transition fit with the shaft at +2/+15", () => {
    const f = fit(25, "H7", "k6");
    expect(f.shaft.upper).toBe(15);
    expect(f.shaft.lower).toBe(2);
    expect(f.kind).toBe("transition");
  });

  it("k outside grades 4-7 has ei = 0; js is symmetric; holes from same-letter shafts", () => {
    expect(shaftDeviations("k", 8, 25).lower).toBe(0);
    expect(shaftDeviations("js", 6, 25)).toEqual({ upper: 6.5, lower: -6.5 });
    expect(holeDeviations("H", 7, 25)).toEqual({ upper: 21, lower: 0 });
    expect(holeDeviations("F", 8, 10)).toEqual({ upper: 35, lower: 13 });
    expect(() => holeDeviations("K", 7, 25)).toThrow();
  });

  it("nearest preferred fit and process grades", () => {
    expect(nearestPreferredFit(25, 24).name).toBe("Sliding"); // H7/g6 centre 24 um
    expect(nearestPreferredFit(25, -18).shaft.cls).toBe("p6");
    expect(processITGrades("fdm")).toEqual([13, 15]);
    expect(processITGrades("_note")).toBeNull();
  });
});

describe("press fit (Lame)", () => {
  it("steel in steel, d 50, do 100, solid shaft, delta 0.05: p = 77.6 MPa", () => {
    const r = pressFit({ d: 50, dOuter: 100, delta: 0.05, Eo: 207000, vo: 0.3, Ei: 207000, vi: 0.3, L: 40, mu: 0.15 });
    within(r.p, 77.6, 0.002);
    expect(r.hubHoop).toBeCloseTo((r.p * (100 ** 2 + 50 ** 2)) / (100 ** 2 - 50 ** 2), 9);
    expect(r.hubRadial).toBeCloseTo(-r.p, 12);
    const s = r.hubHoop, q = r.hubRadial;
    expect(r.hubVonMises).toBeCloseTo(Math.sqrt(s * s - s * q + q * q), 9);
    expect(r.pushForce).toBeCloseTo(0.15 * r.p * Math.PI * 50 * 40, 6);
  });
});

describe("wear and thermal", () => {
  it("Archard depth and PV", () => {
    expect(archardDepth(1e-6, 2, 1000)).toBeCloseTo(0.002, 12);
    const pv = checkPV(1, 0.1, "pom");
    expect(pv.pv).toBeCloseTo(0.1, 12);
    expect(pv.limit).toBe(0.105);
    expect(pv.ok).toBe(true);
    expect(checkPV(1, 0.2, "pom").ok).toBe(false);
    expect(checkPV(1, 0.2, "nothing").ok).toBeNull();
  });

  it("thermal clearance change", () => {
    // 20 mm aluminium-ish hole (23) on steel shaft (12) heated 50 K opens by 20*11e-6*50 = 0.011 mm.
    expect(thermalClearanceChange(20, 23, 12, 50)).toBeCloseTo(0.011, 12);
  });
});

describe("processes", () => {
  it("limits, tolerance and ISO 2768", () => {
    const fdm = getProcess("fdm")!;
    expect(fdm.minWall).toBe(0.8);
    expect(processTolerance(fdm, 10)).toBe(0.2);
    expect(processTolerance(fdm, 100)).toBeCloseTo(0.5, 12);
    expect(iso2768(25, "m")).toBe(0.2);
    expect(iso2768(2, "v")).toBeNull();
    expect(getProcess("im")!.wallRange!.abs).toEqual([1.14, 3.56]);
  });

  it("matches screw clearance holes", () => {
    expect(matchClearanceHole(3.4)).toMatchObject({ screw: { size: "M3" }, series: "medium" });
    expect(matchClearanceHole(5.8)).toMatchObject({ screw: { size: "M5" }, series: "coarse" });
    expect(matchClearanceHole(7.5)).toBeNull();
  });
});
