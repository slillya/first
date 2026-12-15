// Solvers for mechanics of materials (stress and strain, torsion, beams, thermal
// stress, fracture, fatigue, plasticity). Merged into SOLVERS by solvers.ts.
// Each entry declares the unit of every numeric argument and of every result
// field; composite solvers only chain src/eng functions.
import type { SolverDef } from "./solver-types";
import { objectArg, positional } from "./solver-types";
import { inclineHorizontalForceRatio, rigidBeamPinnedOnSpringsAtFractions } from "../src/eng/statics";
import {
  planeStressTransform, principalStressesPlane, thinCylinderStresses, pressureToReachVonMisesYield,
  thinTubeAxialForceFromStrain, planeStressNormalStrains, rosetteStrains, strainAlongDirection,
} from "../src/eng/stress";
import {
  shearModulusFromYoungs, solidShaftPolarMoment, shaftTwistAngle, solidShaftMaxShearStress,
  solidShaftLimitToYieldTorqueRatio, squareVersusCircleShaft,
} from "../src/eng/torsion";
import { iSectionProperties, iSectionFirstMoments, weightPerLength, rectangleSection, squareBendingShapeFactors } from "../src/eng/sections";
import {
  bendingStress, bendingStressSymmetric, wireOnDrumStress, bendingStressRatioSameMoment, transverseShearStress,
  simplySupportedUniformMaxMoment, simplySupportedUniformMaxShear, rectangularCantileverTipStiffness,
  cantileverLoadFromTwoGauges, microcantileverResonance,
} from "../src/eng/beams";
import { maxGradientForYieldTipHeld, laminateUniformHeating, thermoelasticStress } from "../src/eng/thermalstress";
import {
  stressIntensityFactor, fractureStress, plasticZoneSize, minSpecimenDimension, criticalCrackLengthAtFractionOfYield,
} from "../src/eng/fracture";
import {
  parisCoefficientFromReference, fitParisLaw, cyclesToGrowCrack, maxStressForLife, crackLengthAfterCycles, stressRangeFromLifeScaling,
} from "../src/eng/fatigue";
import { maxRolledThicknessForLoad, maxCompressionSpecimenDiameter, rectangularBarElasticCapacity } from "../src/eng/plasticity";
import { latticeDensityCubic, partMassFromVolume } from "../src/eng/basic";

type A = Record<string, unknown>;
const n = (a: A, k: string): number => {
  const v = a[k];
  if (typeof v !== "number") throw new Error(`missing numeric argument "${k}"`);
  return v;
};

const K = "MPa.sqrt(m)";

export const MECHANICS_SOLVERS: Record<string, SolverDef> = {
  // src/eng/statics.ts
  inclineHorizontalForceRatio: {
    run: positional(inclineHorizontalForceRatio, ["mu", "angleDeg"]),
    args: { mu: "1", angleDeg: "deg" },
    result: { "*": "1" },
  },
  rigidBeamTwoSprings: {
    // load P at loadFraction*L, springs of stiffness k at spring1Fraction*L and spring2Fraction*L, pinned at 0
    run: (a) => {
      const r = rigidBeamPinnedOnSpringsAtFractions(n(a, "P"), n(a, "L"), n(a, "loadFraction"), [
        { fraction: n(a, "spring1Fraction"), k: n(a, "k") },
        { fraction: n(a, "spring2Fraction"), k: n(a, "k") },
      ]);
      return r;
    },
    // dimensionless problem: P, L and k are in one consistent set of units; results are ratios
    args: { P: "1", L: "1", k: "1", loadFraction: "1", spring1Fraction: "1", spring2Fraction: "1" },
    result: { "*": "1" },
  },

  // src/eng/stress.ts
  planeStressRotatedAndPrincipal: {
    run: (a) => {
      const rotated = planeStressTransform(n(a, "sx"), n(a, "sy"), n(a, "txy"), n(a, "thetaDeg"));
      const principal = principalStressesPlane(n(a, "sx"), n(a, "sy"), n(a, "txy"));
      return { rotated, principal };
    },
    args: { sx: "MPa", sy: "MPa", txy: "MPa", thetaDeg: "deg" },
    result: { "*": "MPa", "principal.angle1": "deg", "principal.angle2": "deg" },
  },
  thinCylinderStresses: {
    run: objectArg(thinCylinderStresses),
    args: { p: "MPa", t: "mm", radius: "mm", diameter: "mm", axialForce: "N", torque: "N.mm" },
    result: { "*": "MPa" },
  },
  thinCylinderPrincipal: {
    run: (a) => {
      const s = thinCylinderStresses({ p: n(a, "p"), t: n(a, "t"), radius: n(a, "radius"), torque: n(a, "torque") });
      // x along the axis, y round the hoop, shear from the applied torque
      return { ...s, principal: principalStressesPlane(s.axial, s.hoop, s.shear) };
    },
    args: { p: "MPa", t: "mm", radius: "mm", torque: "N.mm" },
    result: { "*": "MPa", "principal.angle1": "deg", "principal.angle2": "deg" },
  },
  rosetteReduction: {
    // three normal-strain gauges, then the strain along one more direction
    run: (a) => {
      const s = rosetteStrains([n(a, "angle1"), n(a, "angle2"), n(a, "angle3")], [n(a, "e1"), n(a, "e2"), n(a, "e3")]);
      return { ...s, alongQuery: strainAlongDirection(s.ex, s.ey, s.gxy, n(a, "queryAngle")) };
    },
    args: { angle1: "deg", angle2: "deg", angle3: "deg", e1: "1", e2: "1", e3: "1", queryAngle: "deg" },
    result: { "*": "1" },
  },
  thinTubeAxialLoadThenPressure: {
    // axial pull read by a gauge with no pressure, then pressure raised to von Mises yield at the same pull
    run: (a) => {
      const axialForce = thinTubeAxialForceFromStrain(n(a, "E"), n(a, "R"), n(a, "t"), n(a, "strain0"));
      const pressure = pressureToReachVonMisesYield({ radius: n(a, "R"), t: n(a, "t"), axialForce, yield: n(a, "sigmaY") });
      const s = thinCylinderStresses({ p: pressure, radius: n(a, "R"), t: n(a, "t"), axialForce });
      const { ex } = planeStressNormalStrains(s.axial, s.hoop, n(a, "E"), n(a, "nu"));
      return { axialForce, pressure, axialStrain: ex };
    },
    args: { E: "MPa", R: "mm", t: "mm", nu: "1", sigmaY: "MPa", strain0: "1" },
    result: { axialForce: "N", pressure: "MPa", axialStrain: "1" },
  },

  // src/eng/torsion.ts
  solidShaftTwistAndShear: {
    run: (a) => {
      const G = shearModulusFromYoungs(n(a, "E"), n(a, "nu"));
      return {
        twist: shaftTwistAngle(n(a, "T"), n(a, "L"), G, solidShaftPolarMoment(n(a, "d"))),
        maxShear: solidShaftMaxShearStress(n(a, "T"), n(a, "d")),
      };
    },
    args: { T: "N.mm", L: "mm", d: "mm", E: "MPa", nu: "1" },
    result: { twist: "rad", maxShear: "MPa" },
  },
  solidShaftLimitToYieldTorqueRatio: {
    run: positional(solidShaftLimitToYieldTorqueRatio, ["R", "tauY"]),
    args: { R: "mm", tauY: "MPa" },
    result: { "*": "1" },
  },
  squareVersusCircleShaft: {
    run: objectArg(squareVersusCircleShaft),
    args: { R: "mm", k1: "1", k2: "1", side: "mm", diagonal: "mm" },
    result: { "*": "1" },
  },

  // src/eng/sections.ts
  iSectionPropertiesAndWeight: {
    run: (a) => {
      const sec = iSectionProperties({ flangeWidth: n(a, "flangeWidth"), flangeThickness: n(a, "flangeThickness"), webThickness: n(a, "webThickness"), depth: n(a, "depth") });
      return { ...sec, weightPerLength: weightPerLength(sec.area, n(a, "density")) };
    },
    args: { flangeWidth: "mm", flangeThickness: "mm", webThickness: "mm", depth: "mm", density: "kg/m3" },
    result: { area: "mm2", Ixx: "mm4", Iyy: "mm4", weightPerLength: "N/mm" },
  },
  squareBendingShapeFactors: {
    run: positional(squareBendingShapeFactors, ["h"]),
    args: { h: "mm" },
    result: { "*": "1" },
  },

  // src/eng/beams.ts
  wireOnDrumBendingStress: {
    // wire of radius c on drums of two surface radii (curvature radius = drum radius + c)
    run: (a) => ({
      drumA: wireOnDrumStress(n(a, "E"), n(a, "c"), n(a, "radiusA")),
      drumB: wireOnDrumStress(n(a, "E"), n(a, "c"), n(a, "radiusB")),
    }),
    args: { E: "MPa", c: "mm", radiusA: "mm", radiusB: "mm" },
    result: { "*": "MPa" },
  },
  simplySupportedUniformBendingStress: {
    run: (a) => {
      const M = simplySupportedUniformMaxMoment(n(a, "w"), n(a, "L"));
      return { M, sigma: bendingStressSymmetric(M, n(a, "I"), n(a, "depth")) };
    },
    args: { w: "N/mm", L: "mm", I: "mm4", depth: "mm" },
    result: { M: "N.mm", sigma: "MPa" },
  },
  simplySupportedUniformIBeamShear: {
    // shear stress at the support of a uniformly loaded I beam, at the neutral axis and at the web-flange junction
    run: (a) => {
      const sec = { flangeWidth: n(a, "flangeWidth"), flangeThickness: n(a, "flangeThickness"), webThickness: n(a, "webThickness"), depth: n(a, "depth") };
      const V = simplySupportedUniformMaxShear(n(a, "w"), n(a, "L"));
      const Q = iSectionFirstMoments(sec);
      return {
        V,
        neutralAxis: transverseShearStress(V, Q.neutralAxis, n(a, "I"), sec.webThickness),
        webFlangeJunction: transverseShearStress(V, Q.webFlangeJunction, n(a, "I"), sec.webThickness),
      };
    },
    args: { w: "N/mm", L: "mm", I: "mm4", flangeWidth: "mm", flangeThickness: "mm", webThickness: "mm", depth: "mm" },
    result: { V: "N", "*": "MPa" },
  },
  iBeamVersusRectanglesStressRatio: {
    // peak bending stress of an I section over that of two rectangles (given width, same depth), same moment
    run: (a) => {
      const ratio = (w: number) => {
        const r = rectangleSection(w, n(a, "rectDepth"));
        return bendingStressRatioSameMoment(n(a, "I"), n(a, "c"), r.I, r.c);
      };
      return { versusA: ratio(n(a, "widthA")), versusB: ratio(n(a, "widthB")) };
    },
    args: { I: "mm4", c: "mm", rectDepth: "mm", widthA: "mm", widthB: "mm" },
    result: { "*": "1" },
  },
  rectangularCantileverTipStiffness: {
    run: positional(rectangularCantileverTipStiffness, ["E", "w", "t", "L"]),
    args: { E: "MPa", w: "mm", t: "mm", L: "mm" },
    result: { "*": "N/mm" },
  },
  microcantileverResonance: {
    run: objectArg(microcantileverResonance),
    args: { E: "MPa", density: "kg/m3", L: "mm", b: "mm", h: "mm", effectiveMassFactor: "1", addedMass: "kg" },
    result: { stiffness: "N/mm", mass: "kg", omega: "rad/s", deltaOmega: "rad/s" },
  },
  cantileverLoadFromTwoGauges: {
    run: objectArg(cantileverLoadFromTwoGauges),
    args: { E: "MPa", b: "mm", h: "mm", L: "mm", spacing: "mm", eps1: "1", eps2: "1" },
    result: { P: "N", x1: "mm", x2: "mm" },
  },

  // src/eng/basic.ts
  latticeDensityCubic: {
    // molar mass in kg/mol: a given of 55.847 g/mol is read as 0.055847 kg/mol
    run: positional(latticeDensityCubic, ["atomsPerCell", "molarMass", "edge"]),
    args: { atomsPerCell: "1", molarMass: "kg/mol", edge: "mm" },
    result: { "*": "kg/m3" },
  },
  partMassFromVolume: {
    run: positional(partMassFromVolume, ["volume", "density"]),
    args: { volume: "mm3", density: "kg/m3" },
    result: { "*": "kg" },
  },

  // src/eng/thermalstress.ts
  maxGradientForYieldTipHeld: {
    run: objectArg(maxGradientForYieldTipHeld),
    args: { E: "MPa", alpha: "1/K", yield: "MPa", L: "mm", b: "mm", h: "mm" },
    result: { "*": "delta_K" },
  },
  thermoelasticStress: {
    run: objectArg(thermoelasticStress),
    args: { E: "MPa", nu: "1", alpha: "1/K", dT: "delta_K", e11: "1", e22: "1", e33: "1", e12: "1", e13: "1", e23: "1" },
    result: { "*": "MPa" },
  },
  laminateSkinCoreHeating: {
    // two identical skins of material 1 round a core of material 2, uniform heating, no load
    run: (a) => {
      const skin = { t: n(a, "skinThickness"), E: n(a, "skinE"), nu: n(a, "skinNu"), alpha: n(a, "skinAlpha") };
      const core = { t: n(a, "coreThickness"), E: n(a, "coreE"), nu: n(a, "coreNu"), alpha: n(a, "coreAlpha") };
      const r = laminateUniformHeating([skin, core, skin], n(a, "dT"));
      return { strain: r.strain, skinStress: r.stresses[0], coreStress: r.stresses[1], thicknessChange: r.thicknessChange };
    },
    args: { skinThickness: "mm", skinE: "MPa", skinNu: "1", skinAlpha: "1/K", coreThickness: "mm", coreE: "MPa", coreNu: "1", coreAlpha: "1/K", dT: "delta_K" },
    result: { strain: "1", skinStress: "MPa", coreStress: "MPa", thicknessChange: "mm" },
  },

  // src/eng/fracture.ts
  stressIntensityFactor: {
    run: positional(stressIntensityFactor, ["sigma", "a", "Q"]),
    args: { sigma: "MPa", a: "mm", Q: "1" },
    result: { "*": K },
  },
  fractureStress: {
    run: positional(fractureStress, ["Kc", "a", "Q"]),
    args: { Kc: K, a: "mm", Q: "1" },
    result: { "*": "MPa" },
  },
  plasticZoneAndMinSpecimenSize: {
    run: (a) => ({
      zone: plasticZoneSize(n(a, "K"), n(a, "sigmaY")),
      minDimension: minSpecimenDimension(n(a, "K"), n(a, "sigmaY"), n(a, "factor")),
    }),
    args: { K, sigmaY: "MPa", factor: "1" },
    result: { "*": "mm" },
  },
  edgeCrackBendingFracture: {
    // bar bent in the direction of its `depth`, edge crack of length a on the tension face
    run: (a) => {
      const sec = rectangleSection(n(a, "width"), n(a, "depth"));
      const sigma = bendingStress(n(a, "M"), sec.I, sec.c);
      const Kf = stressIntensityFactor(sigma, n(a, "a"), n(a, "Q"));
      return { sigma, K: Kf, plasticZone: plasticZoneSize(Kf, n(a, "sigmaY")) };
    },
    args: { width: "mm", depth: "mm", M: "N.mm", a: "mm", Q: "1", sigmaY: "MPa" },
    result: { sigma: "MPa", K, plasticZone: "mm" },
  },
  criticalCrackLengthsFourSteels: {
    // design stress = fraction of minimum yield; critical edge-crack length for four steels
    run: (a) => {
      const L = (i: number) => criticalCrackLengthAtFractionOfYield(n(a, `Kc${i}`), n(a, `sy${i}`), n(a, "fraction"), n(a, "Q"));
      return { s1: L(1), s2: L(2), s3: L(3), s4: L(4) };
    },
    args: { Kc1: K, Kc2: K, Kc3: K, Kc4: K, sy1: "MPa", sy2: "MPa", sy3: "MPa", sy4: "MPa", fraction: "1", Q: "1" },
    result: { "*": "mm" },
  },

  // src/eng/fatigue.ts
  fatigueLifeDesignStress: {
    // da/dN = da0 (dK/dK0)^m (mm/cycle); largest zero-to-peak stress for a target life, then the state after `checkCycles`
    run: (a) => {
      const C = parisCoefficientFromReference(n(a, "da0"), n(a, "dK0"), n(a, "m"));
      const sigmaMax = maxStressForLife({ a0: n(a, "a0"), Q: n(a, "Q"), C, m: n(a, "m"), Kc: n(a, "Kc"), life: n(a, "life") });
      const aCheck = crackLengthAfterCycles(n(a, "a0"), n(a, "checkCycles"), { deltaSigma: sigmaMax, Q: n(a, "Q"), C, m: n(a, "m") });
      return { sigmaMax, aCheck, KCheck: stressIntensityFactor(sigmaMax, aCheck, n(a, "Q")) };
    },
    // da0 is a growth rate: mm per cycle, declared as a length "mm" so conversion stays on
    args: { a0: "mm", Q: "1", da0: "mm", dK0: K, m: "1", Kc: K, life: "1", checkCycles: "1" },
    result: { sigmaMax: "MPa", aCheck: "mm", KCheck: K },
  },
  parisFitFourPoints: {
    run: (a) => fitParisLaw([n(a, "dK1"), n(a, "dK2"), n(a, "dK3"), n(a, "dK4")], [n(a, "r1"), n(a, "r2"), n(a, "r3"), n(a, "r4")]),
    // growth rates are a length per cycle, declared "m" so C comes out in m/cycle per (MPa.sqrt(m))^m
    args: { dK1: K, dK2: K, dK3: K, dK4: K, r1: "m", r2: "m", r3: "m", r4: "m" },
    result: { m: "1", C: "1" },
  },
  fatigueLifeAndInferredRange: {
    run: (a) => {
      const m = n(a, "m");
      const C = parisCoefficientFromReference(n(a, "da0"), n(a, "dK0"), m);
      const predicted = cyclesToGrowCrack(n(a, "a0"), n(a, "af"), { deltaSigma: n(a, "deltaSigma"), Q: n(a, "Q"), C, m });
      return { predicted, inferredRange: stressRangeFromLifeScaling(n(a, "deltaSigma"), predicted, n(a, "actualCycles"), m) };
    },
    args: { a0: "mm", af: "mm", deltaSigma: "MPa", Q: "1", m: "1", dK0: K, da0: "mm" /* length per cycle */, actualCycles: "1" },
    result: { predicted: "1", inferredRange: "MPa" },
  },

  // src/eng/plasticity.ts
  coldRolledBarCapacity: {
    run: (a) => ({
      elasticCapacity: rectangularBarElasticCapacity(n(a, "sigmaY"), n(a, "t0"), n(a, "w")),
      maxThickness: maxRolledThicknessForLoad({ t0: n(a, "t0"), w: n(a, "w"), sigmaY: n(a, "sigmaY"), c: n(a, "c"), n: n(a, "n"), load: n(a, "load") }),
    }),
    args: { t0: "mm", w: "mm", sigmaY: "MPa", c: "1", n: "1", load: "N" },
    result: { elasticCapacity: "N", maxThickness: "mm" },
  },
  maxCompressionSpecimenDiameter: {
    run: objectArg(maxCompressionSpecimenDiameter),
    args: { sigma0: "MPa", H: "MPa", finalHeightRatio: "1", loadLimit: "N" },
    result: { "*": "mm" },
  },
};

/**
 * Functions in the mechanics modules that no externally keyed problem exercises yet. They carry
 * hand-derived tests in tests/eng-mechanics.test.ts but have not been checked against a published key.
 */
export const NOT_EXTERNALLY_VERIFIED: string[] = [
  // stress.ts
  "vonMisesStressPrincipal", "trescaStressPrincipal", "trescaStressPlane",
  // torsion.ts
  "hollowShaftPolarMoment", "rectangleTorsion",
  // beams.ts
  "cantileverTipDeflection", "cantileverUniformTipDeflection", "simplySupportedCentreLoadDeflection", "simplySupportedUniformDeflection",
  "fixedFixedCentreLoadDeflection", "cantileverSurfaceStrain",
  // thermalstress.ts
  "constrainedBarThermalStress", "biaxiallyConstrainedThermalStress",
  // fatigue.ts
  "parisConstantsFromTwoPoints", "laminateUniformHeating",
  // plasticity.ts
  "elasticTensionCapacity",
  // buckling.ts
  "radiusOfGyration", "slendernessRatio", "eulerCriticalLoad", "eulerCriticalStress", "johnsonTransitionSlenderness", "johnsonCriticalStress", "columnCriticalLoad",
  // endurance.ts
  "unmodifiedEnduranceLimit", "surfaceFactor", "sizeFactor", "loadFactor", "reliabilityFactor", "marinEnduranceLimit",
  "goodmanSafetyFactor", "soderbergSafetyFactor", "gerberSafetyFactor", "minerDamage",
];

/** Functions exercised by a key only in part: what is keyed and what is not. */
export const PARTLY_VERIFIED: Record<string, string> = {
  solidShaftYieldTorque: "Only the ratio Tp/Ty = 4/3 is keyed; the absolute torque is not.",
  solidShaftFullyPlasticTorque: "Only the ratio Tp/Ty = 4/3 is keyed; the absolute torque is not.",
  polygonSection: "Only the shape factor Z/S and one S ratio (square on its corner against flat) are keyed.",
  thermalGradientCantileverTipHeld: "Only rootStress is keyed; tipForce and freeTipDeflection are not.",
};
