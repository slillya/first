// Mechanics of materials functions. Each "derived here" value is worked by hand
// in the comment above it (not copied from an answer key); the other tests check
// behaviour that needs no key: linearity, invariance under rotation and units.
import { describe, it, expect } from "vitest";
import { convert } from "../benchmark/units";
import { inclineHorizontalForceRatio, rigidBeamPinnedOnSprings, rigidBeamPinnedOnSpringsAtFractions } from "../src/eng/statics";
import { AVOGADRO, latticeDensityCubic, partMassFromVolume } from "../src/eng/basic";
import {
  planeStressTransform, principalStressesPlane, vonMisesStressPlane, vonMisesStressPrincipal, trescaStressPlane, trescaStressPrincipal,
  thinCylinderStresses, pressureToReachVonMisesYield, thinTubeAxialForceFromStrain, planeStressNormalStrains, strainAlongDirection, rosetteStrains,
} from "../src/eng/stress";
import {
  shearModulusFromYoungs, solidShaftPolarMoment, hollowShaftPolarMoment, shaftShearStress, shaftTwistAngle, solidShaftYieldTorque,
  solidShaftFullyPlasticTorque, rectangleTorsion, squareVersusCircleShaft, solidShaftMaxShearStress, solidShaftLimitToYieldTorqueRatio,
} from "../src/eng/torsion";
import { rectangleSection, iSectionProperties, iSectionFirstMoments, weightPerLength, polygonSection, squareVertices, squareBendingShapeFactors } from "../src/eng/sections";
import {
  bendingStress, bendingStressSymmetric, bendingStressFromCurvature, wireOnDrumStress, bendingStressRatioSameMoment, transverseShearStress,
  simplySupportedUniformMaxMoment, simplySupportedUniformMaxShear, cantileverTipDeflection, cantileverUniformTipDeflection,
  simplySupportedCentreLoadDeflection, simplySupportedUniformDeflection, fixedFixedCentreLoadDeflection, cantileverTipStiffness,
  rectangularCantileverTipStiffness, cantileverSurfaceStrain, cantileverLoadFromTwoGauges, microcantileverResonance,
} from "../src/eng/beams";
import {
  constrainedBarThermalStress, biaxiallyConstrainedThermalStress, thermalGradientCantileverTipHeld, maxGradientForYieldTipHeld,
  laminateUniformHeating, thermoelasticStress,
} from "../src/eng/thermalstress";
import { stressIntensityFactor, fractureStress, criticalCrackLength, plasticZoneSize, minSpecimenDimension, criticalCrackLengthAtFractionOfYield } from "../src/eng/fracture";
import {
  parisCoefficientFromReference, parisConstantsFromTwoPoints, fitParisLaw, cyclesToGrowCrack, crackLengthAfterCycles, fatigueLifeToFracture,
  maxStressForLife, stressRangeFromLifeScaling,
} from "../src/eng/fatigue";
import {
  elasticTensionCapacity, rectangularBarElasticCapacity, planeStrainRollingEquivalentStrain, powerLawFlowStrength, linearHardeningFlowStrength,
  maxRolledThicknessForLoad, maxCompressionSpecimenDiameter,
} from "../src/eng/plasticity";
import {
  radiusOfGyration, slendernessRatio, eulerCriticalLoad, eulerCriticalStress, johnsonTransitionSlenderness, johnsonCriticalStress, columnCriticalLoad,
} from "../src/eng/buckling";
import {
  unmodifiedEnduranceLimit, surfaceFactor, sizeFactor, loadFactor, reliabilityFactor, marinEnduranceLimit, goodmanSafetyFactor,
  soderbergSafetyFactor, gerberSafetyFactor, minerDamage,
} from "../src/eng/endurance";
import { NOT_EXTERNALLY_VERIFIED, PARTLY_VERIFIED } from "../benchmark/solvers-mechanics";

const near = (a: number, b: number, rel = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(Math.abs(b), 1e-300));

describe("statics", () => {
  it("block on an incline without friction needs F = W tan(theta) (derived here)", () => {
    // mu = 0: F cos t = W sin t both ways, so F/W = tan 45 = 1.
    const r = inclineHorizontalForceRatio(0, 45);
    near(r.startUp, 1);
    near(r.holdDown, 1);
  });
  it("level plane, mu = 0.5: pushing from rest needs 0.5 W; holding needs nothing (derived here)", () => {
    // theta = 0: up: F = mu W / 1 = 0.5; down: (0 - mu)/(1 + 0) = -0.5, a negative force means none is needed.
    const r = inclineHorizontalForceRatio(0.5, 0);
    near(r.startUp, 0.5);
    near(r.holdDown, -0.5);
  });
  it("self-locks when mu tan(theta) >= 1", () => {
    expect(inclineHorizontalForceRatio(1, 45).startUp).toBe(Infinity);
  });
  it("rigid beam, load directly over a spring at the end: the spring takes it all (derived here)", () => {
    // theta = P L / (k L^2) = P/(kL); spring force k theta L = P; pin reaction 0; moment 0 everywhere.
    const r = rigidBeamPinnedOnSprings(10, 4, [{ pos: 4, k: 5 }]);
    near(r.rotation, 10 / (5 * 4));
    near(r.springForces[0], 10);
    expect(Math.abs(r.pinReaction)).toBeLessThan(1e-12);
    expect(r.maxMoment).toBeLessThan(1e-12);
  });
  it("rigid beam, load at mid-span and one spring at the end (derived here)", () => {
    // moments about the pin: P L/2 = F L so F = P/2; pin reaction P/2; M max = (P/2)(L/2) = P L / 4 at the load.
    const r = rigidBeamPinnedOnSprings(8, 3, [{ pos: 6, k: 2 }]);
    near(r.springForces[0], 4);
    near(r.pinReaction, 4);
    near(r.maxMoment, 8 * 6 / 4);
  });
  it("is linear in the load, and a consistent change of length unit leaves forces and rotation unchanged", () => {
    const a = rigidBeamPinnedOnSprings(10, 3, [{ pos: 3, k: 2 }, { pos: 6, k: 4 }]);
    const b = rigidBeamPinnedOnSprings(20, 3, [{ pos: 3, k: 2 }, { pos: 6, k: 4 }]);
    near(b.springForces[1], 2 * a.springForces[1]);
    near(b.rotation, 2 * a.rotation);
    const s = 25.4; // lengths x s, stiffness / s
    const c = rigidBeamPinnedOnSprings(10, 3 * s, [{ pos: 3 * s, k: 2 / s }, { pos: 6 * s, k: 4 / s }]);
    near(c.rotation, a.rotation);
    near(c.pinReaction, a.pinReaction);
    near(c.maxMoment, a.maxMoment * s);
  });
  it("fraction placement equals absolute placement", () => {
    const a = rigidBeamPinnedOnSpringsAtFractions(5, 10, 0.5, [{ fraction: 1, k: 3 }]);
    const b = rigidBeamPinnedOnSprings(5, 5, [{ pos: 10, k: 3 }]);
    near(a.rotation, b.rotation);
  });
});

describe("basic", () => {
  it("copper FCC density (derived here)", () => {
    // 4 atoms x 63.546 g/mol / (6.022e23 /mol x (3.615e-8 cm)^3) = 8.93 g/cm3
    near(latticeDensityCubic(4, 0.063546, 3.615e-7), 8934.5, 2e-4);
  });
  it("density is proportional to atoms per cell and inverse to the cube of the edge", () => {
    const r = latticeDensityCubic(2, 0.05, 3e-7);
    near(latticeDensityCubic(4, 0.05, 3e-7), 2 * r);
    near(latticeDensityCubic(2, 0.05, 6e-7), r / 8);
    expect(AVOGADRO).toBeGreaterThan(6.02e23);
  });
  it("mass of 1e6 mm^3 of steel at 7850 kg/m3 is 7.85 kg (derived here: 1e6 mm^3 = 1e-3 m^3)", () => {
    near(partMassFromVolume(1e6, 7850), 7.85);
  });
});

describe("stress", () => {
  it("uniaxial 100 at 45 degrees (derived here)", () => {
    // sx' = 50 + 50 cos90 = 50; sy' = 50; txy' = -50 sin90 = -50
    const r = planeStressTransform(100, 0, 0, 45);
    near(r.sx, 50);
    near(r.sy, 50);
    near(r.txy, -50);
  });
  it("pure shear 40 has principal stresses +-40 at 45 degrees (derived here)", () => {
    const p = principalStressesPlane(0, 0, 40);
    near(p.s1, 40);
    near(p.s2, -40);
    near(p.angle1, 45);
    near(p.angle2, -45);
    near(p.tauMaxInPlane, 40);
  });
  it("principal stresses and invariants do not change when the axes are rotated", () => {
    const base = principalStressesPlane(60, -20, 30);
    for (const th of [10, 33, 77, 120, -50]) {
      const r = planeStressTransform(60, -20, 30, th);
      const p = principalStressesPlane(r.sx, r.sy, r.txy);
      near(p.s1, base.s1);
      near(p.s2, base.s2);
      near(r.sx + r.sy, 40);
      near(vonMisesStressPlane(r.sx, r.sy, r.txy), vonMisesStressPlane(60, -20, 30));
    }
  });
  it("the shear stress is zero on the principal axes", () => {
    const p = principalStressesPlane(60, -20, 30);
    const r = planeStressTransform(60, -20, 30, p.angle1);
    near(r.sx, p.s1);
    expect(Math.abs(r.txy)).toBeLessThan(1e-9);
  });
  it("von Mises and Tresca for uniaxial tension and pure shear (derived here)", () => {
    // uniaxial s: both equal s. Pure shear t: von Mises sqrt(3) t, Tresca 2 t.
    near(vonMisesStressPlane(100, 0, 0), 100);
    near(trescaStressPlane(100, 0, 0), 100);
    near(vonMisesStressPlane(0, 0, 40), 40 * Math.sqrt(3));
    near(trescaStressPlane(0, 0, 40), 80);
    near(vonMisesStressPrincipal(100, 100, 100), 0, 1);
    near(trescaStressPrincipal(100, 50, 0), 100);
  });
  it("is linear: doubling the load doubles the equivalent stress", () => {
    near(vonMisesStressPlane(120, -40, 60), 2 * vonMisesStressPlane(60, -20, 30));
  });
  it("thin cylinder (derived here)", () => {
    // p = 2 MPa, R = 50, t = 1: axial pR/2t = 50, hoop pR/t = 100.
    // Add F = 2 pi R t * 5 -> +5 axial; T = 2 pi R^2 t * 10 -> shear 10.
    const t = 1;
    const R = 50;
    const s = thinCylinderStresses({ p: 2, radius: R, t, axialForce: 2 * Math.PI * R * t * 5, torque: 2 * Math.PI * R * R * t * 10 });
    near(s.axial, 55);
    near(s.hoop, 100);
    near(s.shear, 10);
    near(thinCylinderStresses({ p: 2, diameter: 100, t: 1 }).hoop, 100);
  });
  it("von Mises yield pressure of a closed cylinder under pressure alone (derived here)", () => {
    // axial a = pR/2t, hoop 2a: sqrt(a^2 - 2a^2 + 4a^2) = sqrt(3) a = Y, so p = 2 t Y / (sqrt3 R) = 600/(1.7320508 x 50) = 6.9282
    near(pressureToReachVonMisesYield({ radius: 50, t: 1, yield: 300 }), 6.9282032, 1e-6);
    expect(pressureToReachVonMisesYield({ radius: 50, t: 1, yield: 300, axialForce: 1e9 })).toBeNaN();
  });
  it("cylinder stress is linear in pressure and unchanged by a consistent change to psi and inches", () => {
    const a = thinCylinderStresses({ p: 3, radius: 40, t: 2 });
    const b = thinCylinderStresses({ p: 6, radius: 40, t: 2 });
    near(b.hoop, 2 * a.hoop);
    const psi = thinCylinderStresses({ p: convert(3, "MPa", "psi"), radius: convert(40, "mm", "in"), t: convert(2, "mm", "in") });
    near(convert(psi.hoop, "psi", "MPa"), a.hoop);
    near(convert(psi.axial, "psi", "MPa"), a.axial);
  });
  it("axial force in a thin tube from a gauge reading (derived here)", () => {
    // sigma = E eps = 200000 x 1e-3 = 200 MPa; A = 2 pi x 50 x 5 = 1570.796 mm2; F = 314159.3 N
    near(thinTubeAxialForceFromStrain(200000, 50, 5, 1e-3), 314159.265, 1e-6);
  });
  it("plane-stress strains follow Hooke's law (derived here)", () => {
    // sx = 100, sy = 50, E = 1000, nu = 0.3: ex = (100 - 15)/1000 = 0.085, ey = (50 - 30)/1000 = 0.02
    const e = planeStressNormalStrains(100, 50, 1000, 0.3);
    near(e.ex, 0.085);
    near(e.ey, 0.02);
  });
  it("rosette 0/45/90 returns the strain state (derived here)", () => {
    // ex = 300e-6, ey = -100e-6, gamma = 200e-6: e45 = (ex + ey + gamma)/2 = 200e-6
    const r = rosetteStrains([0, 45, 90], [300e-6, 200e-6, -100e-6]);
    near(r.ex, 300e-6);
    near(r.ey, -100e-6);
    near(r.gxy, 200e-6);
  });
  it("rosette reduction inverts the strain transformation for any gauge angles", () => {
    const st = { ex: 4e-4, ey: -1.5e-4, gxy: 3e-4 };
    const angles: [number, number, number] = [10, 70, 150];
    const reads = angles.map((a) => strainAlongDirection(st.ex, st.ey, st.gxy, a)) as [number, number, number];
    const r = rosetteStrains(angles, reads);
    near(r.ex, st.ex);
    near(r.ey, st.ey);
    near(r.gxy, st.gxy);
    // sum of two perpendicular normal strains is invariant
    near(strainAlongDirection(r.ex, r.ey, r.gxy, 33) + strainAlongDirection(r.ex, r.ey, r.gxy, 123), r.ex + r.ey);
    expect(() => rosetteStrains([0, 180, 90], [1, 1, 1])).toThrow();
  });
});

describe("torsion", () => {
  it("shear modulus (derived here): E = 200, nu = 0.25 gives 200/2.5 = 80", () => {
    near(shearModulusFromYoungs(200, 0.25), 80);
  });
  it("solid and hollow polar moments (derived here)", () => {
    // d = 10: pi x 10^4 / 32 = 981.748; hollow 20/10: pi (160000 - 10000)/32 = 14726.2
    near(solidShaftPolarMoment(10), 981.7477, 1e-6);
    near(hollowShaftPolarMoment(20, 10), 14726.215, 1e-6);
  });
  it("twist and surface stress of a 20 mm steel shaft (derived here)", () => {
    // J = pi 20^4 / 32 = 15707.96; phi = 1e4 x 500 / (80000 x 15707.96) = 3.9789e-3 rad; tau = 16e4 / (pi 8000) = 6.3662 MPa
    near(shaftTwistAngle(1e4, 500, 80000, solidShaftPolarMoment(20)), 3.97887e-3, 1e-5);
    near(solidShaftMaxShearStress(1e4, 20), 6.36620, 1e-5);
    near(shaftShearStress(1e4, 10, solidShaftPolarMoment(20)), 6.36620, 1e-5);
  });
  it("twist is linear in torque and length, and the angle is the same in other units", () => {
    const base = shaftTwistAngle(1e4, 500, 80000, solidShaftPolarMoment(20));
    near(shaftTwistAngle(2e4, 500, 80000, solidShaftPolarMoment(20)), 2 * base);
    near(shaftTwistAngle(1e4, 1000, 80000, solidShaftPolarMoment(20)), 2 * base);
    const inch = shaftTwistAngle(convert(1e4, "N.mm", "lbf.in"), convert(500, "mm", "in"), convert(80000, "MPa", "psi"), solidShaftPolarMoment(convert(20, "mm", "in")));
    near(inch, base, 1e-9);
  });
  it("fully plastic over yield torque is 4/3 (derived here)", () => {
    // T_p = 2 pi R^3 tau/3 = 209439.5 and T_y = pi R^3 tau/2 = 157079.6 for R = 10, tau = 100
    near(solidShaftFullyPlasticTorque(10, 100), 209439.51, 1e-6);
    near(solidShaftYieldTorque(10, 100), 157079.63, 1e-6);
    near(solidShaftLimitToYieldTorqueRatio(3, 7), 4 / 3);
  });
  it("square section torsion constants (derived here by the series)", () => {
    // square of side 1: J = (1/3)(1 - 0.6274 x 0.92158) = 0.1406, tau_max = T/(0.208 s^3)
    const sq = rectangleTorsion(1, 1);
    near(sq.J, 0.1406, 2e-3);
    near(1 / sq.tauPerTorque, 0.2083, 3e-3);
  });
  it("a thin rectangle tends to J = a b^3 / 3 (1 - 0.63 b/a) (derived here)", () => {
    // a = 100, b = 1: 33.333 x (1 - 0.0063) = 33.12 (Roark's thin-strip approximation)
    near(rectangleTorsion(100, 1).J, 33.12, 2e-3);
    near(rectangleTorsion(1, 100).J, rectangleTorsion(100, 1).J);
  });
  it("square shaft against a circle of the same material (derived here)", () => {
    // side s = 2R, k1 = 0.14, k2 = 0.2: K ratio = 0.14 (2R)^4 / (pi R^4 / 2) = 0.14 x 32 / pi = 1.4260;
    // stress ratio = [1/(0.2 x 8 R^3)] / [2/(pi R^3)] = pi/(3.2) x ... = 0.625 x pi/2 = 0.98175
    const r = squareVersusCircleShaft({ R: 1, k1: 0.14, k2: 0.2, side: 2 });
    near(r.stiffnessRatio, (0.14 * 32) / Math.PI);
    near(r.stressRatio, (Math.PI / 2) * (1 / 1.6));
    const d = squareVersusCircleShaft({ R: 3, k1: 0.14, k2: 0.2, diagonal: 6 });
    const s = squareVersusCircleShaft({ R: 3, k1: 0.14, k2: 0.2, side: 6 / Math.SQRT2 });
    near(d.stiffnessRatio, s.stiffnessRatio);
    expect(() => squareVersusCircleShaft({ R: 1, k1: 0.14, k2: 0.2 })).toThrow();
  });
  it("ratios are independent of the size of the shaft", () => {
    const a = squareVersusCircleShaft({ R: 1, k1: 0.1406, k2: 0.208, side: 2 });
    const b = squareVersusCircleShaft({ R: 25.4, k1: 0.1406, k2: 0.208, side: 50.8 });
    near(a.stiffnessRatio, b.stiffnessRatio);
    near(a.stressRatio, b.stressRatio);
  });
});

describe("sections", () => {
  it("rectangle 20 x 30 (derived here)", () => {
    // I = 20 x 27000 / 12 = 45000; c = 15; S = 3000; Z = 20 x 900 / 4 = 4500
    const r = rectangleSection(20, 30);
    near(r.I, 45000);
    near(r.S, 3000);
    near(r.Z, 4500);
    near(r.c, 15);
  });
  it("I section 100 x 10 flanges, 8 mm web, 200 deep (derived here)", () => {
    // A = 2000 + 8 x 180 = 3440. Ixx = (100 x 200^3 - 92 x 180^3)/12 = (8e8 - 5.36544e8)/12 = 21954667
    // Iyy = 2 x 10 x 100^3/12 + 180 x 8^3/12 = 1666667 + 7680 = 1674347
    const s = iSectionProperties({ flangeWidth: 100, flangeThickness: 10, webThickness: 8, depth: 200 });
    near(s.area, 3440);
    near(s.Ixx, 21954667, 1e-7);
    near(s.Iyy, 1674346.7, 1e-7);
    // Q at the junction = 100 x 10 x 95 = 95000; at the neutral axis add 8 x 90 x 45 = 32400
    const q = iSectionFirstMoments({ flangeWidth: 100, flangeThickness: 10, webThickness: 8, depth: 200 });
    near(q.webFlangeJunction, 95000);
    near(q.neutralAxis, 127400);
  });
  it("weight per length (derived here): 1000 mm2 of 7850 kg/m3 is 7.85 kg/m = 76.98 N/m = 0.07698 N/mm", () => {
    near(weightPerLength(1000, 7850), 0.0769822, 1e-6);
  });
  it("polygon rectangle gives shape factor 1.5 and matches the closed form", () => {
    const r = polygonSection([[0, 0], [20, 0], [20, 30], [0, 30]]);
    near(r.I, 45000);
    near(r.S, 3000);
    near(r.Z, 4500, 1e-9);
    near(r.shapeFactor, 1.5, 1e-9);
  });
  it("isosceles triangle shape factor (derived here)", () => {
    // S = b h^2/24; equal-area axis at h/sqrt2 from the apex gives Z = 0.09763 b h^2; Z/S = 2.343
    const t = polygonSection([[0, 0], [10, 0], [5, 12]]);
    near(t.shapeFactor, 2.3431, 1e-3);
  });
  it("square on its corner against flat (derived here)", () => {
    // Flat: Z/S = (h^3/4)/(h^3/6) = 1.5. Diamond: S = sqrt2 h^3/12, Z = sqrt2 h^3/6, Z/S = 2; S ratio = sqrt2/2.
    const q = squareBendingShapeFactors(7);
    near(q.shapeFactorUsual, 1.5, 1e-9);
    near(q.shapeFactorDiamond, 2, 1e-9);
    near(q.firstYieldMomentRatio, Math.SQRT1_2, 1e-9);
  });
  it("polygon properties do not depend on orientation of the listing, a shift along y, or the scale unit", () => {
    const a = polygonSection(squareVertices(10, 45));
    const b = polygonSection([...squareVertices(10, 45)].reverse().map(([x, y]) => [x, y + 100] as [number, number]));
    near(a.S, b.S);
    near(a.Z, b.Z);
    const c = polygonSection(squareVertices(100, 45));
    near(c.shapeFactor, a.shapeFactor);
    near(c.Z, a.Z * 1000);
  });
});

describe("beams", () => {
  it("bending stress of the 20 x 30 rectangle under 1e6 N.mm (derived here)", () => {
    // M / S = 1e6 / 3000 = 333.33 MPa
    near(bendingStress(1e6, 45000, 15), 333.3333, 1e-6);
    near(bendingStressSymmetric(1e6, 45000, 30), 333.3333, 1e-6);
  });
  it("bending stress is linear in the moment and the same after a change of units", () => {
    const s = bendingStress(1e6, 45000, 15);
    near(bendingStress(2e6, 45000, 15), 2 * s);
    const psi = bendingStress(convert(1e6, "N.mm", "lbf.in"), convert(45000, "mm4", "in4"), convert(15, "mm", "in"));
    near(convert(psi, "psi", "MPa"), s, 1e-9);
  });
  it("stress from wrapping on a radius (derived here): E = 200000, c = 1, R = 500 gives 400 MPa", () => {
    near(bendingStressFromCurvature(200000, 1, 500), 400);
  });
  it("stress ratio under the same moment (derived here)", () => {
    // I = 100, c = 5 against I = 50, c = 5: (5/100)/(5/50) = 0.5
    near(bendingStressRatioSameMoment(100, 5, 50, 5), 0.5);
  });
  it("uniform load on simple supports (derived here): w = 10, L = 1000 -> M = 10 x 1e6/8 = 1.25e6, V = 5000", () => {
    near(simplySupportedUniformMaxMoment(10, 1000), 1.25e6);
    near(simplySupportedUniformMaxShear(10, 1000), 5000);
  });
  it("transverse shear of a rectangle is 1.5 V/A at the neutral axis (derived here)", () => {
    // V = 1000, 20 x 30: Q = 20 x 15 x 7.5 = 2250; tau = 1000 x 2250 / (45000 x 20) = 2.5 = 1.5 x 1000/600
    near(transverseShearStress(1000, 2250, 45000, 20), 2.5);
  });
  it("standard deflections for P = 100 (w = 1), L = 500, E = 200000, I = 45000 (derived here)", () => {
    // EI = 9e9. P L^3 = 1.25e10; w L^4 = 6.25e10
    // cantilever: 1.25e10/(3 x 9e9) = 0.46296; with uniform load 6.25e10/(8 x 9e9) = 0.86806
    // simply supported, centre load: 1.25e10/(48 x 9e9) = 0.028935; uniform 5 x 6.25e10/(384 x 9e9) = 0.090422
    // fixed-fixed centre load: 1.25e10/(192 x 9e9) = 0.0072338
    near(cantileverTipDeflection(100, 500, 200000, 45000), 0.462963, 1e-6);
    near(cantileverUniformTipDeflection(1, 500, 200000, 45000), 0.868056, 1e-6);
    near(simplySupportedCentreLoadDeflection(100, 500, 200000, 45000), 0.0289352, 1e-6);
    near(simplySupportedUniformDeflection(1, 500, 200000, 45000), 0.0904225, 1e-6);
    near(fixedFixedCentreLoadDeflection(100, 500, 200000, 45000), 0.00723380, 1e-6);
  });
  it("deflection relations: simply supported centre = cantilever / 16, fixed-fixed = / 64, stiffness = P / tip deflection", () => {
    const d = cantileverTipDeflection(100, 500, 200000, 45000);
    near(simplySupportedCentreLoadDeflection(100, 500, 200000, 45000), d / 16);
    near(fixedFixedCentreLoadDeflection(100, 500, 200000, 45000), d / 64);
    near(cantileverTipStiffness(200000, 45000, 500), 100 / d);
    near(cantileverTipDeflection(200, 500, 200000, 45000), 2 * d);
  });
  it("rectangular cantilever stiffness (derived here): E = 1e5, w = 10, t = 1, L = 100 -> 1e5 x 10 / (4 x 1e6) = 0.25 N/mm", () => {
    near(rectangularCantileverTipStiffness(1e5, 10, 1, 100), 0.25);
  });
  it("cantilever strain gauges (derived here)", () => {
    // P = 10 N, b = 10, h = 2, E = 2e5, L = 100: E b h^2 = 8e6. At x = 20: 6 x 10 x 80 / 8e6 = 6e-4; at x = 60: 3e-4
    near(cantileverSurfaceStrain(10, 20, 100, 2e5, 10, 2), 6e-4);
    near(cantileverSurfaceStrain(10, 60, 100, 2e5, 10, 2), 3e-4);
    const r = cantileverLoadFromTwoGauges({ E: 2e5, b: 10, h: 2, L: 100, spacing: 40, eps1: 6e-4, eps2: 3e-4 });
    near(r.P, 10);
    near(r.x1, 20);
    near(r.x2, 60);
  });
  it("microcantilever resonance (derived here)", () => {
    // E = 1e5 MPa, L = 1, b = 0.1, h = 0.01 mm: I = 8.333e-9, k = 3 E I/L^3 = 2.5e-3 N/mm = 2.5 N/m
    // m = 2000 x 1e-12 m^3 = 2e-9 kg, effective 0.25 m = 5e-10, omega = sqrt(2.5/5e-10) = 70710.7 rad/s
    // added 2e-11 kg (1% of m): d omega = -omega/2 x 0.01 = -353.55 rad/s
    const r = microcantileverResonance({ E: 1e5, density: 2000, L: 1, b: 0.1, h: 0.01, effectiveMassFactor: 0.25, addedMass: 2e-11 });
    near(r.stiffness, 2.5e-3, 1e-9);
    near(r.mass, 2e-9, 1e-9);
    near(r.omega, 70710.68, 1e-6);
    near(r.deltaOmega, -353.55339, 1e-6);
  });
  it("resonant frequency scales with thickness and with 1/L^2", () => {
    const a = microcantileverResonance({ E: 1e5, density: 2000, L: 1, b: 0.1, h: 0.01, effectiveMassFactor: 0.25, addedMass: 0 });
    const b = microcantileverResonance({ E: 1e5, density: 2000, L: 1, b: 0.1, h: 0.02, effectiveMassFactor: 0.25, addedMass: 0 });
    const c = microcantileverResonance({ E: 1e5, density: 2000, L: 2, b: 0.1, h: 0.01, effectiveMassFactor: 0.25, addedMass: 0 });
    near(b.omega, 2 * a.omega);
    near(c.omega, a.omega / 4);
  });
});

describe("thermal stress", () => {
  it("constrained bar (derived here): E = 200 GPa, alpha = 12e-6, dT = 50 -> -200000 x 12e-6 x 50 = -120 MPa; biaxial /(1-0.3) = -171.43", () => {
    near(constrainedBarThermalStress(200000, 12e-6, 50), -120);
    near(biaxiallyConstrainedThermalStress(200000, 0.3, 12e-6, 50), -171.4286, 1e-6);
  });
  it("tip-held thermal gradient cantilever (derived here)", () => {
    // E = 2e5, alpha = 1e-5, dTFace = 50, L = 100, b = 10, h = 2: I = 6.667; kappa = 1e-5 x 100/2 = 5e-4;
    // free tip deflection kappa L^2/2 = 2.5 mm; P = 3 E I d / L^3 = 3 x 2e5 x 6.667 x 2.5 / 1e6 = 10 N; M = 1000;
    // sigma = M c / I = 1000 x 1 / 6.667 = 150 MPa
    const r = thermalGradientCantileverTipHeld({ E: 2e5, alpha: 1e-5, dTFace: 50, L: 100, b: 10, h: 2 });
    near(r.freeCurvature, 5e-4);
    near(r.freeTipDeflection, 2.5);
    near(r.tipForce, 10, 1e-9);
    near(r.rootStress, 150, 1e-9);
    const half = thermalGradientCantileverTipHeld({ E: 2e5, alpha: 1e-5, dTFace: 25, L: 300, b: 40, h: 5 });
    near(half.rootStress, 75, 1e-9); // linear in dT, independent of L, b, h
  });
  it("largest gradient for yield inverts the stress", () => {
    const g = maxGradientForYieldTipHeld({ E: 2e5, alpha: 1e-5, yield: 150, L: 100, b: 10, h: 2 });
    near(g.dTFace, 50, 1e-9);
    near(g.dTFaceToFace, 100, 1e-9);
  });
  it("laminate with equal materials stays stress-free and expands freely (derived here)", () => {
    const l = { t: 1, E: 100, nu: 0.3, alpha: 1e-5 };
    const r = laminateUniformHeating([l, { ...l, t: 3 }], 100);
    near(r.strain, 1e-3);
    expect(Math.abs(r.stresses[0])).toBeLessThan(1e-9);
    near(r.thicknessChange, 4 * 1e-3, 1e-9);
  });
  it("two-layer laminate with nu = 0 (derived here)", () => {
    // t = 1 each, E = 100 and 50, alpha = 10e-6 and 20e-6, dT = 100:
    // eps = 100 (100 x 10e-6 + 50 x 20e-6)/(150) = 100 x 2e-3/150 = 1.3333e-3
    // s1 = 100 (1.3333e-3 - 1e-3) = 0.03333, s2 = 50 (1.3333e-3 - 2e-3) = -0.03333; thickness change = (1e-3 + 2e-3) = 3e-3
    const r = laminateUniformHeating([{ t: 1, E: 100, nu: 0, alpha: 10e-6 }, { t: 1, E: 50, nu: 0, alpha: 20e-6 }], 100);
    near(r.strain, 1.33333e-3, 1e-5);
    near(r.stresses[0], 0.033333, 1e-4);
    near(r.stresses[1], -0.033333, 1e-4);
    near(r.thicknessChange, 3e-3, 1e-9);
  });
  it("laminate force balance: the stress resultant is zero, and the strain lies between the free thermal strains", () => {
    const layers = [{ t: 0.3, E: 7e4, nu: 0.3, alpha: 2.3e-5 }, { t: 4, E: 2500, nu: 0.4, alpha: 6.5e-5 }, { t: 0.3, E: 7e4, nu: 0.3, alpha: 2.3e-5 }];
    const r = laminateUniformHeating(layers, 40);
    near(layers.reduce((a, l, i) => a + l.t * r.stresses[i], 0) + 1, 1, 1e-9);
    expect(r.strain).toBeGreaterThan(2.3e-5 * 40);
    expect(r.strain).toBeLessThan(6.5e-5 * 40);
  });
  it("thermoelastic stress (derived here)", () => {
    // Free thermal strain, no stress: eps_ii = alpha dT -> sigma = 0.
    const free = thermoelasticStress({ E: 2e5, nu: 0.3, alpha: 1e-5, dT: 100, e11: 1e-3, e22: 1e-3, e33: 1e-3, e12: 0, e13: 0, e23: 0 });
    expect(Math.abs(free.s11) + Math.abs(free.s22) + Math.abs(free.s33)).toBeLessThan(1e-9);
    // Fully held (all strains 0): sigma = -E alpha dT / (1 - 2 nu) = -2e5 x 1e-3 / 0.4 = -500 in each direction
    const held = thermoelasticStress({ E: 2e5, nu: 0.3, alpha: 1e-5, dT: 100, e11: 0, e22: 0, e33: 0, e12: 0, e13: 0, e23: 0 });
    near(held.s11, -500);
    near(held.s33, -500);
    // pure shear strain 1e-3 (tensor): sigma12 = 2 G e12 = (2e5/1.3) x 1e-3 = 153.85
    const sh = thermoelasticStress({ E: 2e5, nu: 0.3, alpha: 1e-5, dT: 0, e11: 0, e22: 0, e33: 0, e12: 1e-3, e13: 0, e23: 0 });
    near(sh.s12, 153.846, 1e-5);
  });
});

describe("fracture", () => {
  it("stress intensity (derived here): sigma = 100 MPa, a = 10 mm, Q = 1 -> 100 sqrt(pi x 0.01) = 17.7245 MPa sqrt(m)", () => {
    near(stressIntensityFactor(100, 10, 1), 17.724539, 1e-6);
    near(fractureStress(17.724539, 10, 1), 100, 1e-6);
  });
  it("critical crack length (derived here): Kc = 50, sigma = 100, Q = 1 -> (0.5)^2/pi m = 79.577 mm", () => {
    near(criticalCrackLength(50, 100, 1), 79.5775, 1e-6);
    near(criticalCrackLengthAtFractionOfYield(50, 200, 0.5, 1), 79.5775, 1e-6);
  });
  it("plastic zone (derived here): K = 50, yield 500 -> 0.1^2/(2 pi) m = 1.5915 mm; 15 times is 23.87 mm", () => {
    near(plasticZoneSize(50, 500), 1.591549, 1e-6);
    near(minSpecimenDimension(50, 500, 15), 23.87324, 1e-6);
  });
  it("K is linear in stress and goes with the square root of the crack length; critical length goes with 1/stress^2", () => {
    near(stressIntensityFactor(200, 10, 1), 2 * stressIntensityFactor(100, 10, 1));
    near(stressIntensityFactor(100, 40, 1), 2 * stressIntensityFactor(100, 10, 1));
    near(criticalCrackLength(50, 200, 1), criticalCrackLength(50, 100, 1) / 4);
    // the critical length is the length at which K reaches the toughness
    near(stressIntensityFactor(130, criticalCrackLength(60, 130, 1.12), 1.12), 60);
  });
  it("the critical length agrees with the same formula worked in ksi and inches", () => {
    // a = (1/pi)(K/(Q sigma))^2 holds in any consistent system: K = 60 ksi sqrt(in), sigma = 21.6 ksi, Q = 1.12
    const mm = criticalCrackLength(convert(60, "ksi.sqrt(in)", "MPa.sqrt(m)"), convert(21.6, "ksi", "MPa"), 1.12);
    const inch = (60 / (1.12 * 21.6)) ** 2 / Math.PI;
    near(convert(mm, "mm", "in"), inch, 1e-9);
    near(convert(1, "ksi.sqrt(in)", "MPa.sqrt(m)"), 1.09884, 1e-4);
  });
});

describe("fatigue crack growth", () => {
  it("Paris constants through two points (derived here)", () => {
    // (10, 1e-6) and (20, 1.6e-5): m = ln 16 / ln 2 = 4; C = 1e-6/10^4 = 1e-10
    const p = parisConstantsFromTwoPoints(10, 1e-6, 20, 1.6e-5);
    near(p.m, 4);
    near(p.C, 1e-10);
    near(parisCoefficientFromReference(1e-5, 20, 4), 1e-5 / 160000);
  });
  it("least-squares fit recovers an exact power law, and matches two points for two points", () => {
    const dK = [5, 8, 12, 20];
    const rate = dK.map((k) => 3e-9 * k ** 2.7);
    const f = fitParisLaw(dK, rate);
    near(f.m, 2.7);
    near(f.C, 3e-9);
    const two = fitParisLaw([10, 20], [1e-6, 1.6e-5]);
    near(two.m, 4);
    expect(() => fitParisLaw([1], [1])).toThrow();
  });
  it("fit with scatter: slope of ln-ln line through three points (derived here)", () => {
    // x = ln dK at dK = 1, e, e^2 -> 0, 1, 2; y = ln rate = 0, 2, 3: slope = Sxy/Sxx = ((-1)(-5/3) + 0 + (1)(4/3))/2 = 1.5
    const f = fitParisLaw([1, Math.E, Math.E ** 2], [1, Math.E ** 2, Math.E ** 3]);
    near(f.m, 1.5);
  });
  it("closed-form life (derived here)", () => {
    // m = 4, a0 = 1, af = 10 mm, range 100, Q = 1, C = 1e-9: k = C (Q dS)^4 (pi/1000)^2 = 1e-9 x 1e8 x 9.8696e-6 = 9.8696e-7;
    // N = (1/a0 - 1/af)/k = 0.9/9.8696e-7 = 911891
    near(cyclesToGrowCrack(1, 10, { deltaSigma: 100, Q: 1, C: 1e-9, m: 4 }), 911890.65, 1e-6);
    // m = 2: da/dN = k a with k = C (Q dS)^2 pi/1000 = 1e-6 x 1e4 x 3.1416e-3 = 3.1416e-5; growth by factor e takes 1/k = 31831 cycles
    near(cyclesToGrowCrack(1, Math.E, { deltaSigma: 100, Q: 1, C: 1e-6, m: 2 }), 31830.99, 1e-6);
  });
  it("crack length after N cycles inverts the life integral, for m = 4, m = 2 and m = 3", () => {
    for (const m of [4, 2, 3]) {
      const g = { deltaSigma: 120, Q: 1.12, C: 2e-9, m };
      const N = cyclesToGrowCrack(2, 25, g);
      near(crackLengthAfterCycles(2, N, g), 25, 1e-9);
    }
  });
  it("life scales as range^-m and doubling the range cuts the life by 2^m", () => {
    const g = (s: number) => ({ deltaSigma: s, Q: 1, C: 1e-9, m: 4 });
    near(cyclesToGrowCrack(1, 10, g(200)), cyclesToGrowCrack(1, 10, g(100)) / 16, 1e-9);
    near(stressRangeFromLifeScaling(100, 1600, 100, 4), 200);
  });
  it("life to fracture, and the stress that gives a target life", () => {
    const base = { a0: 2, Q: 1.12, C: 1e-9, m: 4, Kc: 80 };
    const s = maxStressForLife({ ...base, life: 1e5 });
    near(fatigueLifeToFracture({ ...base, sigmaMax: s }), 1e5, 1e-6);
    expect(fatigueLifeToFracture({ ...base, sigmaMax: s * 1.2 })).toBeLessThan(1e5);
    // initial crack already critical: zero life
    expect(fatigueLifeToFracture({ ...base, sigmaMax: 1e4 })).toBe(0);
  });
});

describe("plasticity", () => {
  it("capacity and flow-strength laws (derived here)", () => {
    near(elasticTensionCapacity(300, 100), 30000);
    near(rectangularBarElasticCapacity(300, 5, 20), 30000);
    // plane-strain rolling by a factor e: (2/sqrt3) x 1
    near(planeStrainRollingEquivalentStrain(Math.E, 1), 2 / Math.sqrt(3));
    // sigma_y (1 + e/c)^n with e = 3c, n = 1/2: sqrt(4) = 2 -> 2 sigma_y
    near(powerLawFlowStrength(300, 0.03, 0.01, 0.5), 600);
    near(linearHardeningFlowStrength(500, 2000, 0.5), 1500);
  });
  it("maximum rolled thickness: round trip from a thickness near the start (derived here)", () => {
    // sigma_y = 350, c = 0.01, n = 0.14, t0 = 25, w = 100: at t = 24: e = 1.1547 ln(25/24) = 0.047138;
    // (1 + 4.7138)^0.14 = e^(0.14 x 1.74277) = 1.27634; capacity = 350 x 1.27634 x 24 x 100 = 1.07213e6 N
    const base = { t0: 25, w: 100, sigmaY: 350, c: 0.01, n: 0.14 };
    near(maxRolledThicknessForLoad({ ...base, load: 1.0721312e6 }), 24, 1e-5);
    // a load within the starting capacity is met at the start thickness
    near(maxRolledThicknessForLoad({ ...base, load: 8e5 }), 25);
    // more than any thickness can carry
    expect(maxRolledThicknessForLoad({ ...base, load: 1e12 })).toBeNaN();
  });
  it("without hardening no rolling increases the capacity (n = 0)", () => {
    expect(maxRolledThicknessForLoad({ t0: 25, w: 100, sigmaY: 350, c: 0.01, n: 0, load: 1e6 })).toBeNaN();
  });
  it("compression specimen (derived here)", () => {
    // sigma_0 = 100, no hardening, halved height: F = 100 x (pi d0^2/4) x 2 = 15707.96 N for d0 = 10
    near(maxCompressionSpecimenDiameter({ sigma0: 100, H: 0, finalHeightRatio: 0.5, loadLimit: 15707.963 }), 10, 1e-6);
    // load grows with d0^2, so doubling the load limit raises the diameter by sqrt 2
    near(maxCompressionSpecimenDiameter({ sigma0: 100, H: 0, finalHeightRatio: 0.5, loadLimit: 31415.926 }), 10 * Math.SQRT2, 1e-6);
  });
});

describe("buckling", () => {
  it("Euler load (derived here)", () => {
    // pi^2 x 200000 x 1e4 / 1000^2 = 19739.2 N pinned-pinned; fixed-free (K = 2) is a quarter of it
    near(eulerCriticalLoad(200000, 1e4, 1000), 19739.2088, 1e-6);
    near(eulerCriticalLoad(200000, 1e4, 1000, 2), 19739.2088 / 4, 1e-6);
    near(eulerCriticalLoad(200000, 1e4, 1000, 0.5), 19739.2088 * 4, 1e-6);
  });
  it("slenderness and Euler stress are consistent with the Euler load (derived here)", () => {
    // I = 1e4, A = 100 -> r = 10; lambda = 1000/10 = 100; sigma = pi^2 x 200000/1e4 = 197.39 = P/A
    near(radiusOfGyration(1e4, 100), 10);
    near(slendernessRatio(1000, 10), 100);
    near(eulerCriticalStress(200000, 100), 197.392088, 1e-6);
    near(eulerCriticalStress(200000, 100) * 100, eulerCriticalLoad(200000, 1e4, 1000), 1e-9);
  });
  it("Johnson parabola (derived here)", () => {
    // Sy = 250, E = 200000: lambda_c = sqrt(2 pi^2 x 2e5/250) = 125.66; at lambda = 60: 250 - (62500/7.8957e6) x 3600 = 221.50
    near(johnsonTransitionSlenderness(200000, 250), 125.6637, 1e-6);
    near(johnsonCriticalStress(250, 200000, 60), 221.5034, 1e-6);
  });
  it("Euler and Johnson meet at Sy/2 at the transition, and the governing law switches there", () => {
    const lc = johnsonTransitionSlenderness(200000, 250);
    near(eulerCriticalStress(200000, lc), 125, 1e-9);
    near(johnsonCriticalStress(250, 200000, lc), 125, 1e-9);
    const stubby = columnCriticalLoad({ E: 200000, Sy: 250, A: 100, I: 1e4, L: 600 });
    const slender = columnCriticalLoad({ E: 200000, Sy: 250, A: 100, I: 1e4, L: 1500 });
    expect(stubby.law).toBe("johnson");
    expect(slender.law).toBe("euler");
    near(slender.load, eulerCriticalLoad(200000, 1e4, 1500), 1e-9);
  });
  it("critical load falls as 1/L^2 in the Euler range and is unchanged in other units", () => {
    near(eulerCriticalLoad(200000, 1e4, 2000), eulerCriticalLoad(200000, 1e4, 1000) / 4);
    const us = eulerCriticalLoad(convert(200000, "MPa", "psi"), convert(1e4, "mm4", "in4"), convert(1000, "mm", "in"));
    near(convert(us, "lbf", "N"), eulerCriticalLoad(200000, 1e4, 1000), 1e-9);
  });
});

describe("endurance and fatigue failure", () => {
  it("Marin factors (derived here)", () => {
    // Sut = 600: Se' = 300; machined ka = 4.51 x 600^-0.265 = 0.8279; d = 20: kb = 1.24 x 20^-0.107 = 0.8999; 95 percent: 0.868
    near(unmodifiedEnduranceLimit(600), 300);
    near(unmodifiedEnduranceLimit(1800), 700);
    near(surfaceFactor(600, "machined"), 0.82788, 1e-4);
    near(sizeFactor(20), 0.89994, 1e-4);
    near(sizeFactor(100), 1.51 * 100 ** -0.157, 1e-12);
    near(loadFactor("axial"), 0.85);
    near(reliabilityFactor(95), 0.868);
    near(marinEnduranceLimit(300, { ka: surfaceFactor(600, "machined"), kb: sizeFactor(20), ke: reliabilityFactor(95) }), 194.008, 1e-4);
    expect(() => reliabilityFactor(97)).toThrow();
    expect(() => sizeFactor(300)).toThrow();
  });
  it("Goodman, Soderberg and Gerber (derived here)", () => {
    // sa = sm = 100, Se = 200, Sut = 600, Sy = 400.
    // Goodman: 1/n = 0.5 + 0.16667 -> n = 1.5. Soderberg: 1/n = 0.5 + 0.25 -> n = 1.3333.
    // Gerber: 0.5 n + (n/6)^2 = 1 -> n = (-0.5 + sqrt(0.25 + 4/36))/(2/36) = 0.100925 x 18 = 1.81665
    near(goodmanSafetyFactor(100, 100, 200, 600), 1.5);
    near(soderbergSafetyFactor(100, 100, 200, 400), 4 / 3);
    near(gerberSafetyFactor(100, 100, 200, 600), 1.81665, 1e-5);
  });
  it("all three reduce to Se/sa without a mean stress, and Soderberg <= Goodman <= Gerber", () => {
    near(goodmanSafetyFactor(80, 0, 200, 600), 2.5);
    near(soderbergSafetyFactor(80, 0, 200, 400), 2.5);
    near(gerberSafetyFactor(80, 0, 200, 600), 2.5);
    const so = soderbergSafetyFactor(100, 100, 200, 400);
    const go = goodmanSafetyFactor(100, 100, 200, 600);
    const ge = gerberSafetyFactor(100, 100, 200, 600);
    expect(so).toBeLessThan(go);
    expect(go).toBeLessThan(ge);
  });
  it("safety factor halves when the stresses double, and does not depend on the stress unit", () => {
    near(goodmanSafetyFactor(200, 200, 200, 600), goodmanSafetyFactor(100, 100, 200, 600) / 2);
    const psi = (x: number) => convert(x, "MPa", "psi");
    near(gerberSafetyFactor(psi(100), psi(100), psi(200), psi(600)), gerberSafetyFactor(100, 100, 200, 600), 1e-9);
  });
  it("Miner damage (derived here)", () => {
    // 1e4/1e5 + 5e4/2e5 = 0.1 + 0.25 = 0.35
    near(minerDamage([1e4, 5e4], [1e5, 2e5]), 0.35);
    expect(() => minerDamage([1], [1, 2])).toThrow();
  });
});

describe("keys", () => {
  it("every name on the verification lists is a function exported by src/eng", async () => {
    const mods = await Promise.all(
      ["statics", "stress", "torsion", "sections", "beams", "thermalstress", "fracture", "fatigue", "plasticity", "basic", "buckling", "endurance"].map((m) => import(`../src/eng/${m}`)),
    );
    const all: Record<string, unknown> = Object.assign({}, ...mods);
    expect(new Set(NOT_EXTERNALLY_VERIFIED).size).toBe(NOT_EXTERNALLY_VERIFIED.length);
    for (const n of [...NOT_EXTERNALLY_VERIFIED, ...Object.keys(PARTLY_VERIFIED)]) expect(typeof all[n], n).toBe("function");
    for (const n of Object.keys(PARTLY_VERIFIED)) expect(NOT_EXTERNALLY_VERIFIED).not.toContain(n);
  });
});

describe("compressive mean stress and range guards", () => {
  it("a compressive mean stress gives Se/sa in all three criteria, continuous at sm = 0", () => {
    near(goodmanSafetyFactor(100, -300, 200, 400), 2);
    near(soderbergSafetyFactor(100, -300, 200, 400), 2);
    near(gerberSafetyFactor(100, -100, 200, 400), 2);
    near(goodmanSafetyFactor(100, -1e-9, 200, 400), goodmanSafetyFactor(100, 0, 200, 400), 1e-6);
    near(soderbergSafetyFactor(100, -1e-9, 200, 300), soderbergSafetyFactor(100, 0, 200, 300), 1e-6);
    near(gerberSafetyFactor(100, 1e-9, 200, 400), gerberSafetyFactor(100, 0, 200, 400), 1e-6);
  });
  it("guards throw with the argument and valid range", () => {
    expect(() => johnsonCriticalStress(250, 2e5, 300)).toThrow(/slenderness.*between 0 and/);
    expect(() => cyclesToGrowCrack(10, 3, { deltaSigma: 100, Q: 1, C: 1e-9, m: 4 })).toThrow(/0 < a0 < af/);
    expect(() => cyclesToGrowCrack(0, 3, { deltaSigma: 100, Q: 1, C: 1e-9, m: 4 })).toThrow(/0 < a0 < af/);
    expect(() => stressIntensityFactor(100, -1, 1)).toThrow(/crack length a/);
    expect(() => criticalCrackLength(50, 0, 1)).toThrow(/sigma must be > 0/);
    expect(() => rectangleTorsion(0, 1)).toThrow(/both sides must be > 0/);
    expect(() => sizeFactor(2)).toThrow(/2.79 to 254/);
    expect(() => sizeFactor(300)).toThrow(/2.79 to 254/);
  });
  it("wire on a drum uses the neutral-axis radius R + c (derived here)", () => {
    // E = 200000, c = 1, R = 99: 200000 x 1/100 = 2000 MPa
    near(wireOnDrumStress(200000, 1, 99), 2000);
  });
});
