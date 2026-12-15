// The domain of every numeric argument of the calculation catalog: what values the physics allows, declared once
// here and applied to the entries at load (applyDomains). An argument outside its domain is refused by runCalc
// before the function runs, with its name, value and allowed range; benchmark/properties.ts (P4) checks that no
// size-like argument is left open without a stated reason.
//
// Rules used throughout: lengths, areas, volumes, moduli, densities, masses, stiffnesses, times and speeds are
// strictly positive; friction, damping ratio and similar are >= 0; Poisson's ratio lies in (-1, 0.5]; fractions in
// [0, 1]; counts are >= 1 (whole numbers where a fraction is meaningless); empirical correlations keep the range
// they were fitted over. Forces, moments, stresses, strains, temperature differences and coordinates stay free
// because their sign is meaningful; each such argument says why (looseBecause), as does every size-like argument
// that is allowed to be zero.
// A limit the function itself already throws on (the ISO 286 size limit of 500 mm, the Marin size range, the number of
// rosette gauges, a spring index above 1, a ramp of exactly 90 degrees, which is an unbounded force) is left to the function,
// whose own message the caller then gets; the argument description states the range.
import type { CalcArg, CalcDef, Domain } from "./types";

type Dom = Domain & Pick<CalcArg, "minItems" | "fieldDomains" | "looseBecause">;

const P: Dom = { exclusiveMin: 0 }; // strictly positive
const N: Dom = { min: 0 }; // zero or more
const POISSON: Dom = { exclusiveMin: -1, max: 0.5 };
const FRACTION: Dom = { min: 0, max: 1 };
const ANGLE90: Dom = { min: 0, exclusiveMax: 90 }; // a ramp or wedge angle, degrees: the formula has a pole at 90
const COUNT: Dom = { min: 1, integer: true };
const free = (why: string): Dom => ({ looseBecause: why });
const withZero = (why: string): Dom => ({ min: 0, looseBecause: why });

const FORCE = free("a force or load may act either way");
const MOMENT = free("a moment or torque may act either way");
const STRESS = free("a stress may be tension or compression");
const STRAIN = free("a strain may be tension or compression");
const DT = free("a temperature change may be a rise or a fall");
const COORD = free("a coordinate or position may lie on either side of the origin");
const CTE = free("an expansion coefficient may be negative (some composites, invar-type alloys at low temperature)");
const GAUGE = free("a gauge pressure is negative below atmospheric (vacuum)");
const ANYANGLE = free("any rotation angle is meaningful (the formula is periodic)");

/** Domain of every numeric argument, by "<entry id>" then argument name. Arguments of text, flags and choices are not listed. */
const DOMAINS: Record<string, Record<string, Dom>> = {
  // snap-fit
  "snapfit.strainAtRoot": { t: P, y: P, L: P, Q: P },
  "snapfit.thicknessForStrain": { eps: P, y: P, L: P, Q: P },
  "snapfit.minLengthForStrain": { eps: P, t: P, y: P },
  "snapfit.deflectionForce": { b: P, t: P, E: P, eps: P, L: P },
  "snapfit.axialForce": { P: FORCE, mu: N, angleDeg: { min: 0, max: 90 } },
  "snapfit.rootCompliance": { t: P, L: P },
  "snapfit.rootKt": { r: P, t: P },
  "snapfit.analyzeSnap": { L: P, b: P, t: P, y: P, E: P, mu: N, leadAngleDeg: { min: 0, max: 90 }, returnAngleDeg: { min: 0, max: 90 }, rootRadius: P, permissible: { fieldDomains: { single: P, repeated: P } } },
  // fits and tolerances: the ISO 286 tables cover IT4 to IT16 and sizes above 0 up to 500 mm
  "fits.IT": { grade: { min: 4, max: 16, integer: true }, size: P },
  "fits.shaftDeviations": { grade: { min: 4, max: 16, integer: true }, size: P },
  "fits.holeDeviations": { grade: { min: 4, max: 16, integer: true }, size: P },
  "fits.fit": { size: P },
  "fits.fitFromString": { size: P },
  "fits.nearestPreferredFit": { size: P, wantedClearanceUm: free("a wanted clearance is negative for an interference fit") },
  "fits.gradeForTolerance": { size: P, toleranceUm: P },
  "pressfit.pressFit": { d: P, dOuter: P, dInner: withZero("zero is a solid shaft"), delta: free("diametral interference is negative for a clearance fit"), Eo: P, vo: POISSON, Ei: P, vi: POISSON, L: P, mu: N },
  // wear
  "wear.checkPV": { p: N, v: P },
  "wear.thermalClearanceChange": { D: P, cteHole: CTE, cteShaft: CTE, dT: DT },
  "wear.archardDepth": { k: P, p: N, s: P },
  "wear.bearingPressure": { load: N, d: P, L: P },
  "wear.surfaceSpeed": { d: P, rpm: P },
  "processes.processTolerance": { dim: P },
  // manufacturing: cutting model of a CNC router
  "cutting.cuttingSpeed": { D: P, n: P },
  "cutting.speedForSurfaceSpeed": { Vc: P, D: P },
  "cutting.feedRate": { fz: P, z: COUNT, n: P },
  "cutting.maxChipThickness": { fz: P, ae: P, D: P },
  "cutting.feedPerToothForChipThickness": { h: P, ae: P, D: P },
  "cutting.meanChipThickness": { fz: P, ae: P, D: P },
  "cutting.removalRate": { ae: P, ap: P, vf: P },
  "cutting.specificCuttingForce": { kc1: P, mc: { min: 0, max: 1 }, h: P },
  "cutting.cuttingPower": { kc: P, Q: P },
  "cutting.spindlePowerNeeded": { cuttingPowerKw: P, efficiency: { exclusiveMin: 0, max: 1 } },
  "cutting.spindlePowerAvailable": { ratedPowerKw: P, n: P, ratedSpeedRpm: P, minSpeedRpm: P, baseSpeedRpm: P },
  "cutting.spindleTorque": { powerKw: P, n: P },
  "cutting.tangentialForce": { cuttingPowerKw: P, Vc: P },
  "cutting.toolDeflection": {
    force: P, overhang: P, elasticModulus: { min: 50000, max: 1200000 }, diameter: P, coreRatio: { exclusiveMin: 0, max: 1 }, fluteLength: P, shankDiameter: P,
    clampAllowance: withZero("zero is a rigid collet"),
  },
  "cutting.vacuumSlidingHoldDown": { friction: { min: 0, max: 2 }, effectiveVacuumKpa: { exclusiveMin: 0, max: 101.325 }, sealedAreaMm2: P, safetyFactor: { min: 1 }, lateralForce: P },
  "cutting.vacuumLiftingHoldDown": { effectiveVacuumKpa: { exclusiveMin: 0, max: 101.325 }, sealedAreaMm2: P, safetyFactor: { min: 1 }, axialPull: P },
  "cutting.peakToothForce": { fz: P, ae: P, D: P, ap: P, z: COUNT, kc: P, kc1: P, mc: { min: 0, max: 1 }, forceRatio: N, helixDeg: { min: 0, max: 60 }, runoutMm: withZero("zero is no runout") },
  "cutting.millingCut": { D: P, z: COUNT, n: P, fz: P, ae: P, ap: P, kc: P, kc1: P, mc: { min: 0, max: 1 }, efficiency: { exclusiveMin: 0, max: 1 }, ratedPowerKw: P, ratedSpeedRpm: P, minSpeedRpm: P, baseSpeedRpm: P },
  "processes.iso2768": { dim: { min: 0.5, max: 2000 } },
  // basic
  "basic.latticeDensityCubic": { atomsPerCell: COUNT, molarMassKgPerMol: P, edgeMm: P, avogadro: P },
  "basic.partMassFromVolume": { volume: P, density: P },
  // statics and sections
  "statics.inclineHorizontalForceRatio": { mu: N, angleDeg: ANGLE90 },
  "statics.rigidBeamPinnedOnSprings": { load: FORCE, loadPos: COORD, springs: { minItems: 1, fieldDomains: { k: P }, looseBecause: "spring positions are coordinates and may lie either side of the pin" } },
  "statics.rigidBeamPinnedOnSpringsAtFractions": { load: FORCE, L: P, loadFraction: FRACTION, springs: { minItems: 1, fieldDomains: { k: P, fraction: FRACTION } } },
  "sections.rectangleSection": { b: P, h: P },
  "sections.iSectionProperties": { flangeWidth: P, flangeThickness: P, webThickness: P, depth: P },
  "sections.iSectionFirstMoments": { flangeWidth: P, flangeThickness: P, webThickness: P, depth: P },
  "sections.weightPerLength": { area: P, densityKgPerM3: P },
  "sections.polygonSection": { vertices: { minItems: 3, looseBecause: "vertices are coordinates" } },
  "sections.squareBendingShapeFactors": { h: P },
  // stress and strain
  "stress.planeStressTransform": { sx: STRESS, sy: STRESS, txy: STRESS, thetaDeg: ANYANGLE },
  "stress.principalStressesPlane": { sx: STRESS, sy: STRESS, txy: STRESS },
  "stress.vonMisesStressPlane": { sx: STRESS, sy: STRESS, txy: STRESS },
  "stress.vonMisesStressPrincipal": { s1: STRESS, s2: STRESS, s3: STRESS },
  "stress.trescaStressPrincipal": { s1: STRESS, s2: STRESS, s3: STRESS },
  "stress.trescaStressPlane": { sx: STRESS, sy: STRESS, txy: STRESS },
  "stress.thinCylinderStresses": { p: free("an external pressure is negative"), t: P, radius: P, diameter: P, axialForce: FORCE, torque: MOMENT },
  "stress.pressureToReachVonMisesYield": { yield: P, t: P, radius: P, diameter: P, axialForce: FORCE, torque: MOMENT },
  "stress.thinTubeAxialForceFromStrain": { E: P, radius: P, t: P, eps: STRAIN },
  "stress.planeStressNormalStrains": { sx: STRESS, sy: STRESS, E: P, nu: POISSON },
  "stress.strainAlongDirection": { ex: STRAIN, ey: STRAIN, gxy: STRAIN, thetaDeg: ANYANGLE },
  "stress.rosetteStrains": { anglesDeg: { looseBecause: "gauge directions are angles; any direction is meaningful" }, readings: { looseBecause: "gauge readings are strains" } },
  // torsion
  "torsion.noncircularTorsionalStiffness": { G: P, k1: P, side: P },
  "torsion.shearModulusFromYoungs": { E: P, nu: POISSON },
  "torsion.solidShaftPolarMoment": { d: P },
  "torsion.hollowShaftPolarMoment": { dOuter: P, dInner: withZero("zero is a solid shaft") },
  "torsion.shaftShearStress": { T: MOMENT, r: P, J: P },
  "torsion.shaftTwistAngle": { T: MOMENT, L: P, G: P, J: P },
  "torsion.solidShaftYieldTorque": { R: P, tauY: P },
  "torsion.solidShaftFullyPlasticTorque": { R: P, tauY: P },
  "torsion.rectangleTorsion": { a: P, b: P },
  "torsion.noncircularMaxShear": { T: MOMENT, k2: P, side: P },
  "torsion.squareVersusCircleShaft": { R: P, k1: P, k2: P, side: P, diagonal: P },
  "torsion.solidShaftMaxShearStress": { T: MOMENT, d: P },
  "torsion.solidShaftLimitToYieldTorqueRatio": { R: P, tauY: P },
  // beams
  "beams.bendingStress": { M: MOMENT, I: P, c: P },
  "beams.bendingStressSymmetric": { M: MOMENT, I: P, depth: P },
  "beams.bendingStressRatioSameMoment": { I1: P, c1: P, I2: P, c2: P },
  "beams.bendingStressFromCurvature": { E: P, c: P, radiusOfCurvature: P },
  "beams.wireOnDrumStress": { E: P, wireRadius: P, drumRadius: P },
  "beams.transverseShearStress": { V: FORCE, Q: withZero("the first moment of area is zero at the extreme fibre"), I: P, t: P },
  "beams.simplySupportedUniformMaxMoment": { w: free("a distributed load may act either way"), L: P },
  "beams.simplySupportedUniformMaxShear": { w: free("a distributed load may act either way"), L: P },
  "beams.cantileverTipDeflection": { P: FORCE, L: P, E: P, I: P },
  "beams.cantileverUniformTipDeflection": { w: free("a distributed load may act either way"), L: P, E: P, I: P },
  "beams.simplySupportedCentreLoadDeflection": { P: FORCE, L: P, E: P, I: P },
  "beams.simplySupportedUniformDeflection": { w: free("a distributed load may act either way"), L: P, E: P, I: P },
  "beams.fixedFixedCentreLoadDeflection": { P: FORCE, L: P, E: P, I: P },
  "beams.cantileverTipStiffness": { E: P, I: P, L: P },
  "beams.rectangularCantileverTipStiffness": { E: P, w: P, t: P, L: P },
  "beams.cantileverSurfaceStrain": { P: FORCE, x: withZero("x = 0 is the fixed end"), L: P, E: P, b: P, h: P },
  "beams.cantileverLoadFromTwoGauges": { E: P, b: P, h: P, L: P, spacing: P, eps1: STRAIN, eps2: STRAIN },
  "beams.microcantileverResonance": { E: P, density: P, L: P, b: P, h: P, effectiveMassFactor: P, addedMass: withZero("zero added mass is the bare beam") },
  // buckling
  "buckling.radiusOfGyration": { I: P, A: P },
  "buckling.slendernessRatio": { L: P, r: P, K: P },
  "buckling.eulerCriticalLoad": { E: P, I: P, L: P, K: P },
  "buckling.eulerCriticalStress": { E: P, slenderness: P },
  "buckling.johnsonTransitionSlenderness": { E: P, Sy: P },
  "buckling.johnsonCriticalStress": { Sy: P, E: P, slenderness: N },
  "buckling.columnCriticalLoad": { E: P, Sy: P, A: P, I: P, L: P, K: P },
  // thermal stress
  "thermalstress.constrainedBarThermalStress": { E: P, alpha: CTE, dT: DT },
  "thermalstress.biaxiallyConstrainedThermalStress": { E: P, nu: POISSON, alpha: CTE, dT: DT },
  "thermalstress.thermalGradientCantileverTipHeld": { E: P, alpha: CTE, dTFace: DT, L: P, b: P, h: P },
  "thermalstress.maxGradientForYieldTipHeld": { E: P, alpha: CTE, yield: P, L: P, b: P, h: P },
  "thermalstress.laminateUniformHeating": { layers: { minItems: 1, fieldDomains: { t: P, E: P, nu: POISSON }, looseBecause: "the expansion coefficient of a layer may be negative" }, dT: DT },
  "thermalstress.thermoelasticStress": { E: P, nu: { exclusiveMin: -1, exclusiveMax: 0.5 }, alpha: CTE, dT: DT, e11: STRAIN, e22: STRAIN, e33: STRAIN, e12: STRAIN, e13: STRAIN, e23: STRAIN },
  // plasticity
  "plasticity.elasticTensionCapacity": { sigmaY: P, area: P },
  "plasticity.rectangularBarElasticCapacity": { sigmaY: P, t: P, w: P },
  "plasticity.planeStrainRollingEquivalentStrain": { t0: P, t: P },
  "plasticity.powerLawFlowStrength": { sigmaY: P, e: N, c: P, n: N },
  "plasticity.linearHardeningFlowStrength": { sigma0: P, H: N, e: N },
  "plasticity.maxRolledThicknessForLoad": { t0: P, w: P, sigmaY: P, c: P, n: N, load: N },
  "plasticity.maxCompressionSpecimenDiameter": { sigma0: P, H: N, finalHeightRatio: { exclusiveMin: 0, max: 1 }, loadLimit: P },
  // fracture and fatigue
  "fracture.stressIntensityFactor": { sigma: N, a: withZero("a crack of zero length is an uncracked body (K = 0)"), Q: P },
  "fracture.fractureStress": { Kc: P, a: P, Q: P },
  "fracture.criticalCrackLength": { Kc: P, sigma: P, Q: P },
  "fracture.plasticZoneSize": { K: P, sigmaY: P },
  "fracture.minSpecimenDimension": { K: P, sigmaY: P, factor: P },
  "fracture.criticalCrackLengthAtFractionOfYield": { Kc: P, sigmaY: P, fraction: { exclusiveMin: 0, max: 1 }, Q: P },
  "fatigue.parisCoefficientFromReference": { da0: P, dK0: P, m: P },
  "fatigue.parisConstantsFromTwoPoints": { dK1: P, rate1: P, dK2: P, rate2: P },
  "fatigue.fitParisLaw": { dK: { ...P, minItems: 2 }, rate: { ...P, minItems: 2 } },
  "fatigue.cyclesToGrowCrack": { a0: P, af: P, deltaSigma: P, Q: P, C: P, m: P },
  "fatigue.crackLengthAfterCycles": { a0: P, N: N, deltaSigma: P, Q: P, C: P, m: P },
  "fatigue.fatigueLifeToFracture": { a0: P, sigmaMax: P, Q: P, C: P, m: P, Kc: P },
  "fatigue.maxStressForLife": { a0: P, Q: P, C: P, m: P, Kc: P, life: P },
  "fatigue.stressRangeFromLifeScaling": { range1: P, N1: P, N2: P, m: P },
  // endurance (Shigley's Marin factors): the correlations hold for steels, ultimate strength up to 2500 MPa
  "endurance.unmodifiedEnduranceLimit": { Sut: P },
  "endurance.surfaceFactor": { Sut: { exclusiveMin: 0, max: 2500 } },
  "endurance.sizeFactor": { d: P },
  "endurance.reliabilityFactor": { percent: { min: 50, max: 99.999 } },
  "endurance.marinEnduranceLimit": { SePrime: P, ka: P, kb: P, kc: P, kd: P, ke: P, kf: P },
  "endurance.goodmanSafetyFactor": { sa: N, sm: free("a mean stress may be compressive"), Se: P, Sut: P },
  "endurance.soderbergSafetyFactor": { sa: N, sm: free("a mean stress may be compressive"), Se: P, Sy: P },
  "endurance.gerberSafetyFactor": { sa: N, sm: free("a mean stress may be compressive"), Se: P, Sut: P },
  "endurance.minerDamage": { cycles: { ...N, minItems: 1 }, lives: { ...P, minItems: 1 } },
  // gears and drives
  "gears.spurGearCentreDistance": { pitchDiameter1: P, pitchDiameter2: P },
  "gears.spurGearRatio": { teethDriver: COUNT, teethDriven: COUNT },
  "gears.spurGearOutputTorque": { inputTorque: MOMENT, teethDriver: COUNT, teethDriven: COUNT, efficiency: { exclusiveMin: 0, max: 1 } },
  "gears.spurGearMatingPitchDiameter": { pitchDiameter1: P, teeth1: COUNT, teeth2: COUNT },
  "gears.spurGearPitchDiameterFromModule": { module: P, teeth: COUNT },
  "gears.spurGearTangentialForce": { torque: MOMENT, pitchDiameter: P },
  "gears.spurGearSeparatingForce": { tangentialForce: FORCE, pressureAngleDeg: { exclusiveMin: 0, exclusiveMax: 90 } },
  "gears.spurGearNormalToothForce": { tangentialForce: FORCE, pressureAngleDeg: { exclusiveMin: 0, exclusiveMax: 90 } },
  "drives.powerFromTorqueAndSpeed": { torque: MOMENT, angularSpeed: P },
  "drives.torqueFromPowerAndSpeed": { power: free("power may flow either way"), angularSpeed: P },
  "drives.chainTightSideTension": { driveForceAtWheelRim: FORCE, wheelToSprocketDiameterRatio: P },
  "drives.capstanTensionRatio": { mu: N, wrapAngleRad: N },
  "drives.beltDriveTorque": { tightTension: N, slackTension: N, pulleyRadius: P },
  // motors and mechanisms
  "motors.dcMotorStallTorque": { voltage: free("a supply voltage may be reversed"), resistance: P, torqueConstant: P },
  "motors.dcMotorNoLoadSpeed": { voltage: free("a supply voltage may be reversed"), torqueConstant: P },
  "motors.dcMotorTorqueConstantFromGeometry": { turns: COUNT, stackLength: P, armatureRadius: P, fluxDensity: N },
  "motors.dcMotorMaximumPower": { stallTorque: N, noLoadSpeed: N },
  "motors.dcMotorScalingRatios": { torqueConstantRatio: P, resistanceRatio: P, voltageRatio: P },
  "motors.torqueConstantRatioForArmatureRadius": { radiusRatio: P },
  "motors.torqueConstantRatioForWindings": { windingRatio: P },
  "motors.linearServoSpeedAtTorque": { noLoadSpeed: N, stallTorque: P, loadTorque: N },
  "mechanisms.weightComponentAlongSlope": { weight: N, slopeDeg: { min: 0, max: 90 } },
  "mechanisms.vehicleRampWheelLoads": { weight: P, wheelbase: P, cgFractionFromRear: FRACTION, cgHeight: withZero("a centre of gravity on the ramp surface"), rampDeg: ANGLE90 },
  "mechanisms.minimumFrictionCoefficient": { tractionForce: N, drivenWheelNormalForce: P },
  "mechanisms.servoVehicleClimb": { weight: P, rampDeg: ANGLE90, wheelRadius: P, servoCount: COUNT, stallTorque: P, noLoadSpeed: P },
  "mechanisms.servoVehicleMaxRampAngle": { weight: P, wheelRadius: P, servoCount: COUNT, stallTorque: P },
  // machine elements
  "machineelements.bearingL10Life": { dynamicRating: P, equivalentLoad: P },
  "machineelements.bearingL10Hours": { l10MillionRev: P, rpm: P },
  "machineelements.beltTightTension": { slackTension: N, mu: N, wrapDeg: N },
  "machineelements.powerScrewRaiseTorque": { load: N, meanDiameter: P, lead: P, mu: N },
  "machineelements.powerScrewLowerTorque": { load: N, meanDiameter: P, lead: P, mu: N },
  "machineelements.powerScrewEfficiency": { load: P, meanDiameter: P, lead: P, mu: N },
  "machineelements.shaftCriticalSpeedRayleigh": { masses: { ...P, minItems: 1 }, deflections: { ...P, minItems: 1 }, gravity: P },
  "machineelements.shaftCriticalSpeedSingleMass": { stiffness: P, mass: P },
  "machineelements.keyShearStress": { torque: MOMENT, shaftDiameter: P, keyWidth: P, keyLength: P },
  "machineelements.keyBearingStress": { torque: MOMENT, shaftDiameter: P, keyHeight: P, keyLength: P },
  "machineelements.wahlFactor": { springIndex: P },
  "machineelements.helicalSpringRate": { shearModulus: P, wireDiameter: P, meanCoilDiameter: P, activeCoils: { min: 1 } },
  "machineelements.helicalSpringWahlStress": { force: FORCE, wireDiameter: P, meanCoilDiameter: P },
  // pneumatics: an ideal gas has 1 < gamma <= 5/3
  "pneumatics.gaugeToAbsolutePressure": { gaugePressure: GAUGE, atmosphericPressure: P },
  "pneumatics.absoluteToGaugePressure": { absolutePressure: P, atmosphericPressure: P },
  "pneumatics.pneumaticPistonForce": { pressure: GAUGE, bore: P },
  "pneumatics.isothermalPressureAfterVolumeChange": { p1Absolute: P, v1: P, v2: P },
  "pneumatics.adiabaticPressureAfterVolumeChange": { p1Absolute: P, v1: P, v2: P, gamma: { exclusiveMin: 1, max: 1.7 } },
  "pneumatics.isothermalFillNetEnergy": { pAbsolute: P, tankVolume: P, pAtmosphere: P },
  "pneumatics.adiabaticFillTemperature": { ambientTemperatureC: { exclusiveMin: -273.15 }, pAbsolute: P, pAtmosphere: P, gamma: { exclusiveMin: 1, max: 1.7 } },
  "pneumatics.adiabaticReleaseNetEnergy": { pAbsolute: P, tankVolume: P, pAtmosphere: P, gamma: { exclusiveMin: 1, max: 1.7 } },
  // vibration
  "vibration.twoDofUndampedModes": { m11: P, m12: free("the off-diagonal mass term is a coupling and may be negative"), m22: P, k11: P, k12: free("the off-diagonal stiffness term is a coupling and may be negative"), k22: P },
  "vibration.hertzToRadPerSec": { frequencyHz: P },
  "vibration.radPerSecToHertz": { omega: P },
  "vibration.accelerationFromGMultiple": { multiple: free("an acceleration may act either way") },
  "vibration.vibrationFrequencyRatio": { driveFrequency: P, naturalFrequency: P },
  "vibration.sdofNaturalFrequency": { stiffness: P, mass: P },
  "vibration.sdofDampingRatio": { damping: withZero("zero is an undamped system"), stiffness: P, mass: P },
  "vibration.sdofDampedFrequency": { naturalFrequency: P, dampingRatio: { min: 0, exclusiveMax: 1 } },
  "vibration.dampedToUndampedFrequencyRatio": { dampingRatio: { min: 0, exclusiveMax: 1 } },
  "vibration.staticDeflection": { load: FORCE, stiffness: P },
  "vibration.stiffnessForNaturalFrequency": { mass: P, naturalFrequency: P },
  "vibration.sdofFreeResponseFromInitialConditions": { mass: P, stiffness: P, dampingRatio: { min: 0, exclusiveMax: 1 }, x0: COORD, v0: free("an initial velocity may be either way") },
  "vibration.dynamicMagnification": { frequencyRatio: N, dampingRatio: N },
  "vibration.forcedResponsePhaseLag": { frequencyRatio: N, dampingRatio: N },
  "vibration.sdofForcedResponse": { staticDeflectionAmount: free("a force amplitude (and so its static deflection) may be given either sign"), dampingRatio: N, frequencyRatio: N },
  "vibration.transmissibility": { frequencyRatio: N, dampingRatio: N },
  "vibration.baseMotionIsolation": { driveFrequency: P, naturalFrequency: P, dampingRatio: N },
  "vibration.undampedIsolatorFrequency": { driveFrequencyHz: P, attenuationDb: P },
  "vibration.resonantAmplitude": { forceAmplitude: FORCE, stiffness: P, dampingRatio: P },
  "vibration.resonantDriveForAcceleration": { mass: P, naturalFrequency: P, dampingRatio: N, accelerationAmplitude: free("an acceleration amplitude may be given either sign") },
  "vibration.maxAccelerationBeforeSlip": { frictionCoefficient: N, gravity: P },
  "vibration.slipLimitedResonantDrive": { upperMass: P, lowerMass: P, stiffness: P, dampingRatio: N, frictionCoefficient: N, gravity: P },
  "vibration.logarithmicDecrementFromDampingRatio": { dampingRatio: N },
  "vibration.dampingRatioFromLogarithmicDecrement": { delta: N },
  "vibration.peakRatioAfterCycles": { dampingRatio: { min: 0, exclusiveMax: 1 }, cycles: P },
  "vibration.recoilSpeed": { ejectedMass: P, ejectedSpeed: free("an ejection speed has a direction"), bodyMass: P },
  "vibration.torsionalStiffnessFromStaticLoad": { force: FORCE, arm: P, rotation: free("a rotation may be either way") },
  "vibration.inertiaFromNaturalFrequency": { stiffness: P, naturalFrequency: P },
  "vibration.modalFrequencyAndDamping": { modalMass: P, modalStiffness: P, modalDamping: N },
  "vibration.cartWithHingedRodModes": { cartMass: P, rodMass: P, rodLength: P, springStiffness: P, gravity: P },
};

/** Results that cannot be negative (a size, a mass, a frequency, a factor, a life): P4 fails an answer below zero. */
const NON_NEGATIVE_RESULTS: Record<string, string[]> = {
  "basic.latticeDensityCubic": ["value"],
  "basic.partMassFromVolume": ["value"],
  "sections.weightPerLength": ["value"],
  "sections.rectangleSection": ["area", "I", "c", "S", "Z"],
  "torsion.solidShaftPolarMoment": ["value"],
  "torsion.hollowShaftPolarMoment": ["value"],
  "buckling.radiusOfGyration": ["value"],
  "buckling.slendernessRatio": ["value"],
  "buckling.eulerCriticalLoad": ["value"],
  "buckling.eulerCriticalStress": ["value"],
  "buckling.columnCriticalLoad": ["load", "stress"],
  "beams.cantileverTipStiffness": ["value"],
  "beams.rectangularCantileverTipStiffness": ["value"],
  "beams.microcantileverResonance": ["stiffness", "mass", "omega"],
  "vibration.sdofNaturalFrequency": ["value"],
  "vibration.hertzToRadPerSec": ["value"],
  "vibration.radPerSecToHertz": ["value"],
  "vibration.stiffnessForNaturalFrequency": ["value"],
  "vibration.inertiaFromNaturalFrequency": ["value"],
  "vibration.sdofDampingRatio": ["value"],
  "vibration.dynamicMagnification": ["value"],
  "vibration.transmissibility": ["value"],
  "machineelements.shaftCriticalSpeedSingleMass": ["value"],
  "machineelements.bearingL10Life": ["value"],
  "machineelements.bearingL10Hours": ["value"],
  "gears.spurGearCentreDistance": ["value"],
  "gears.spurGearPitchDiameterFromModule": ["value"],
  "gears.spurGearMatingPitchDiameter": ["value"],
  "fits.IT": ["value"],
  "endurance.sizeFactor": ["value"],
  "endurance.surfaceFactor": ["value"],
  "endurance.minerDamage": ["value"],
  "fracture.plasticZoneSize": ["value"],
  "fracture.minSpecimenDimension": ["value"],
  "fracture.criticalCrackLength": ["value"],
  "fatigue.cyclesToGrowCrack": ["value"],
  "fatigue.fatigueLifeToFracture": ["value"],
  "wear.bearingPressure": ["value"],
  "wear.surfaceSpeed": ["value"],
  "wear.archardDepth": ["value"],
};

const OVERFLOW = "the answer exceeds the range of a double (about 1.8e308) for an argument of 1e30: the formula raises it to a power, exponentiates it or multiplies it by other large factors";

/** Inputs inside the declared domain for which the answer is genuinely not a finite number, by entry and argument, with the reason. */
const NON_FINITE: Record<string, Record<string, string>> = {
  "snapfit.axialForce": {
    mu: "mu tan(a) reaches 1 for a friction coefficient this large: the ramp is self-locking and the force is unbounded",
    angleDeg: "a ramp of exactly 90 degrees needs an unbounded force",
  },
  "stress.pressureToReachVonMisesYield": { yield: OVERFLOW, t: OVERFLOW },
  "thermalstress.maxGradientForYieldTipHeld": { alpha: "a material with zero expansion coefficient never reaches yield from a temperature gradient: the limit is unbounded" },
  "plasticity.powerLawFlowStrength": { n: OVERFLOW },
  "plasticity.maxRolledThicknessForLoad": { load: "no thickness can carry a load this large: there is no such thickness" },
  "fatigue.fitParisLaw": { dK: OVERFLOW },
  "fatigue.cyclesToGrowCrack": { m: OVERFLOW },
  "fatigue.fatigueLifeToFracture": { m: OVERFLOW },
  "endurance.gerberSafetyFactor": { sa: "zero alternating stress gives an unbounded safety factor" },
  "drives.capstanTensionRatio": { mu: OVERFLOW, wrapAngleRad: OVERFLOW },
  "machineelements.beltTightTension": { mu: OVERFLOW, wrapDeg: OVERFLOW },
  "vibration.twoDofUndampedModes": { k12: "with no coupling stiffness a mode moves one coordinate only and the shape ratio u2/u1 is unbounded" },
  "vibration.dynamicMagnification": { dampingRatio: "an undamped system driven at its natural frequency (the ratio of the example is 1) has an unbounded magnification" },
  "vibration.undampedIsolatorFrequency": { attenuationDb: "an attenuation this large makes the transmissibility 10^(-dB/20) underflow to zero, whose reciprocal is unbounded" },
  "vibration.torsionalStiffnessFromStaticLoad": { rotation: "a stiffness from a test with no measured rotation is unbounded" },
};

const same = (v: unknown): v is unknown[] => Array.isArray(v);

/** Conditions between arguments that no single-argument domain states. Each returns the reason, or nothing when the arguments are acceptable. */
const CHECKS: Record<string, (a: Record<string, unknown>) => string | undefined> = {
  "torsion.hollowShaftPolarMoment": (a) => ((a.dOuter as number) > (a.dInner as number) ? undefined : `outer diameter dOuter = ${a.dOuter} must be larger than the bore dInner = ${a.dInner}`),
  "pressfit.pressFit": (a) => {
    if (!((a.dOuter as number) > (a.d as number))) return `hub outer diameter dOuter = ${a.dOuter} must exceed the interface diameter d = ${a.d}`;
    if (a.dInner !== undefined && !((a.dInner as number) < (a.d as number))) return `shaft bore dInner = ${a.dInner} must be smaller than the interface diameter d = ${a.d}`;
    return undefined;
  },
  "endurance.minerDamage": (a) => (same(a.cycles) && same(a.lives) && a.cycles.length === a.lives.length ? undefined : "cycles and lives need the same number of entries"),
  "fatigue.fitParisLaw": (a) => (same(a.dK) && same(a.rate) && a.dK.length === a.rate.length ? undefined : "dK and rate need the same number of entries"),
  "machineelements.shaftCriticalSpeedRayleigh": (a) => (same(a.masses) && same(a.deflections) && a.masses.length === a.deflections.length ? undefined : "masses and deflections need the same number of entries"),
  "sections.iSectionProperties": (a) => iSection(a),
  "sections.iSectionFirstMoments": (a) => iSection(a),
  "beams.cantileverSurfaceStrain": (a) => ((a.x as number) <= (a.L as number) ? undefined : `position x = ${a.x} lies beyond the free end L = ${a.L}`),
  "beams.cantileverLoadFromTwoGauges": (a) => ((a.spacing as number) < (a.L as number) ? undefined : `gauge spacing = ${a.spacing} must be less than the length L = ${a.L}`),
  "plasticity.planeStrainRollingEquivalentStrain": (a) => ((a.t as number) <= (a.t0 as number) ? undefined : `final thickness t = ${a.t} cannot exceed the starting thickness t0 = ${a.t0} (rolling does not thicken)`),
  "fatigue.cyclesToGrowCrack": (a) => ((a.a0 as number) < (a.af as number) ? undefined : `final crack length af = ${a.af} must exceed the initial length a0 = ${a.a0}`),
  "drives.beltDriveTorque": (a) => ((a.tightTension as number) >= (a.slackTension as number) ? undefined : `tight-side tension = ${a.tightTension} must not be less than the slack-side tension = ${a.slackTension}`),
  "motors.linearServoSpeedAtTorque": (a) => ((a.loadTorque as number) <= (a.stallTorque as number) ? undefined : `load torque = ${a.loadTorque} exceeds the stall torque = ${a.stallTorque}`),
  "vibration.twoDofUndampedModes": (a) => {
    const m = (a.m11 as number) * (a.m22 as number) - (a.m12 as number) ** 2;
    const k = (a.k11 as number) * (a.k22 as number) - (a.k12 as number) ** 2;
    if (!(m > 0)) return "the mass matrix must be positive definite: m11 m22 - m12^2 must be greater than 0";
    if (!(k > 0)) return "the stiffness matrix must be positive definite: k11 k22 - k12^2 must be greater than 0";
    return undefined;
  },
  "machineelements.helicalSpringWahlStress": (a) => ((a.meanCoilDiameter as number) > (a.wireDiameter as number) ? undefined : `mean coil diameter = ${a.meanCoilDiameter} must exceed the wire diameter = ${a.wireDiameter} (spring index above 1)`),
  "pneumatics.isothermalFillNetEnergy": (a) => ((a.pAbsolute as number) >= (a.pAtmosphere as number) ? undefined : `absolute tank pressure = ${a.pAbsolute} must not be below the atmospheric pressure = ${a.pAtmosphere}`),
  "pneumatics.adiabaticFillTemperature": (a) => ((a.pAbsolute as number) >= (a.pAtmosphere as number) ? undefined : `absolute tank pressure = ${a.pAbsolute} must not be below the atmospheric pressure = ${a.pAtmosphere}`),
  "pneumatics.adiabaticReleaseNetEnergy": (a) => ((a.pAbsolute as number) >= (a.pAtmosphere as number) ? undefined : `absolute tank pressure = ${a.pAbsolute} must not be below the atmospheric pressure = ${a.pAtmosphere}`),
};

function iSection(a: Record<string, unknown>): string | undefined {
  const { flangeWidth: b, flangeThickness: tf, webThickness: tw, depth: d } = a as Record<string, number>;
  if (!(d > 2 * tf)) return `depth = ${d} must exceed twice the flange thickness (2 x ${tf})`;
  if (!(tw <= b)) return `web thickness = ${tw} cannot exceed the flange width = ${b}`;
  return undefined;
}

/** Copy the declared domains, non-negative results and cross-argument checks onto the entries. A name that matches no entry or argument is an error. */
export function applyDomains(calcs: CalcDef[]): void {
  const byId = new Map(calcs.map((c) => [c.id, c]));
  for (const [id, args] of Object.entries(DOMAINS)) {
    const c = byId.get(id);
    if (!c) throw new Error(`catalog domains: no entry "${id}"`);
    for (const [name, dom] of Object.entries(args)) {
      if (!Object.hasOwn(c.args, name)) throw new Error(`catalog domains: ${id} has no argument "${name}"`);
      Object.assign(c.args[name], dom);
    }
  }
  for (const [id, results] of Object.entries(NON_NEGATIVE_RESULTS)) {
    const c = byId.get(id);
    if (!c) throw new Error(`catalog domains: no entry "${id}" (non-negative results)`);
    for (const r of results) {
      if (!Object.hasOwn(c.results, r)) throw new Error(`catalog domains: ${id} has no result "${r}"`);
      c.results[r].nonNegative = true;
    }
  }
  for (const [id, args] of Object.entries(NON_FINITE)) {
    const c = byId.get(id);
    if (!c) throw new Error(`catalog domains: no entry "${id}" (non-finite)`);
    for (const k of Object.keys(args)) if (!Object.hasOwn(c.args, k)) throw new Error(`catalog domains: ${id} has no argument "${k}" (non-finite)`);
    c.nonFinite = args;
  }
  for (const [id, fn] of Object.entries(CHECKS)) {
    const c = byId.get(id);
    if (!c) throw new Error(`catalog domains: no entry "${id}" (check)`);
    c.check = fn;
  }
}
