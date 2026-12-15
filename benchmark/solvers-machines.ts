// Solvers for machine elements and systems (gears, drives, pneumatics,
// vibration, statics and friction). Merged into SOLVERS by solvers.ts.
// Every solver declares the unit of each numeric argument and result field. Composite solvers only
// chain functions from src/eng; they do no arithmetic of their own.
import type { ArgValues, SolverDef } from "./solver-types";
import { positional } from "./solver-types";
import * as gears from "../src/eng/gears";
import * as drives from "../src/eng/drives";
import * as motors from "../src/eng/motors";
import * as mech from "../src/eng/mechanisms";
import * as pneu from "../src/eng/pneumatics";
import * as vib from "../src/eng/vibration";

/** Read a required numeric argument. */
const num = (a: ArgValues, k: string): number => {
  const v = a[k];
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`missing or non-numeric argument "${k}"`);
  return v;
};
const opt = (a: ArgValues, k: string): number | undefined => (typeof a[k] === "number" ? (a[k] as number) : undefined);

export const MACHINES_SOLVERS: Record<string, SolverDef> = {
  // ---- gears.ts
  spurGearCentreDistance: { run: positional(gears.spurGearCentreDistance, ["pitchDiameter1", "pitchDiameter2"]), args: { pitchDiameter1: "mm", pitchDiameter2: "mm" }, result: { "*": "mm" } },
  spurGearTangentialForce: { run: positional(gears.spurGearTangentialForce, ["torque", "pitchDiameter"]), args: { torque: "N.mm", pitchDiameter: "mm" }, result: { "*": "N" } },
  spurGearSeparatingForce: { run: positional(gears.spurGearSeparatingForce, ["tangentialForce", "pressureAngleDeg"]), args: { tangentialForce: "N", pressureAngleDeg: "deg" }, result: { "*": "N" } },
  spurGearOutputTorque: { run: positional(gears.spurGearOutputTorque, ["inputTorque", "teethDriver", "teethDriven"]), args: { inputTorque: "N.mm", teethDriver: "1", teethDriven: "1" }, result: { "*": "N.mm" } },
  // Composite: a spur pair driven through gear 1 (the pinion); tooth counts optional (output torque only when both given).
  spurGearPairAnalysis: {
    run: (a) => {
      const d1 = num(a, "pitchDiameter1");
      const n1 = opt(a, "teethDriver");
      const n2 = opt(a, "teethDriven");
      // the second diameter is given, or derived from the tooth counts at equal pitch
      const d2 = opt(a, "pitchDiameter2") ?? gears.spurGearMatingPitchDiameter(d1, num(a, "teethDriver"), num(a, "teethDriven"));
      const wt = gears.spurGearTangentialForce(num(a, "torque"), d1);
      return {
        centreDistance: gears.spurGearCentreDistance(d1, d2),
        tangentialForce: wt,
        separatingForce: gears.spurGearSeparatingForce(wt, num(a, "pressureAngleDeg")),
        outputTorque: n1 !== undefined && n2 !== undefined ? gears.spurGearOutputTorque(num(a, "torque"), n1, n2) : undefined,
      };
    },
    args: { pitchDiameter1: "mm", pitchDiameter2: "mm", torque: "N.mm", pressureAngleDeg: "deg", teethDriver: "1", teethDriven: "1" },
    result: { centreDistance: "mm", tangentialForce: "N", separatingForce: "N", outputTorque: "N.mm" },
  },

  // ---- drives.ts (+ weight component from mechanisms.ts)
  // Bicycle on a slope, rear-wheel drive, no rolling resistance: wheel rim force = W sin(slope); chain tension = force * (R / r_sprocket).
  slopeDriveChainTension: {
    run: (a) => ({ chainTension: drives.chainTightSideTension(mech.weightComponentAlongSlope(num(a, "weight"), num(a, "slopeDeg")), num(a, "wheelToSprocketDiameterRatio")) }),
    args: { weight: "N", slopeDeg: "deg", wheelToSprocketDiameterRatio: "1" },
    result: { chainTension: "N" },
  },
  powerFromTorqueAndSpeed: { run: positional(drives.powerFromTorqueAndSpeed, ["torque", "angularSpeed"]), args: { torque: "N.m", angularSpeed: "rad/s" }, result: { "*": "W" } },
  capstanTensionRatio: { run: positional(drives.capstanTensionRatio, ["mu", "wrapAngleRad"]), args: { mu: "1", wrapAngleRad: "rad" }, result: { "*": "1" } },

  // ---- motors.ts: ratios when one design change is made
  dcMotorArmatureRadiusScaling: {
    run: (a) => motors.dcMotorScalingRatios(motors.torqueConstantRatioForArmatureRadius(num(a, "radiusRatio"))),
    args: { radiusRatio: "1" },
    result: { "*": "1" },
  },
  dcMotorWindingScaling: {
    run: (a) => motors.dcMotorScalingRatios(motors.torqueConstantRatioForWindings(num(a, "windingRatio")), num(a, "resistanceRatio")),
    args: { windingRatio: "1", resistanceRatio: "1" },
    result: { "*": "1" },
  },

  // ---- mechanisms.ts
  // Servo-driven vehicle on a ramp: steady speed and steepest creeping ramp.
  servoVehicleRamp: {
    run: (a) => {
      const w = num(a, "weight");
      const r = num(a, "wheelRadius");
      const n = num(a, "servoCount");
      const ts = num(a, "stallTorque");
      const climb = mech.servoVehicleClimb(w, num(a, "rampDeg"), r, n, ts, num(a, "noLoadSpeed"));
      return { ...climb, maxRampAngle: mech.servoVehicleMaxRampAngle(w, r, n, ts) };
    },
    args: { weight: "N", rampDeg: "deg", wheelRadius: "m", servoCount: "1", stallTorque: "N.m", noLoadSpeed: "rad/s" },
    result: { torquePerServo: "N.m", shaftSpeed: "rad/s", vehicleSpeed: "m/s", maxRampAngle: "deg" },
  },
  // Wheel normal forces and smallest friction coefficients for a vehicle on a ramp (front uphill, front wheels free for rear drive).
  vehicleRampTraction: {
    run: (a) => {
      const loads = mech.vehicleRampWheelLoads(num(a, "weight"), num(a, "wheelbase"), num(a, "cgFractionFromRear"), num(a, "cgHeight"), num(a, "rampDeg"));
      return {
        ...loads,
        muRearDrive: mech.minimumFrictionCoefficient(loads.tangential, loads.rearNormal),
        muFrontDrive: mech.minimumFrictionCoefficient(loads.tangential, loads.frontNormal),
      };
    },
    args: { weight: "N", wheelbase: "mm", cgFractionFromRear: "1", cgHeight: "mm", rampDeg: "deg" },
    result: { frontNormal: "N", rearNormal: "N", tangential: "N", muRearDrive: "1", muFrontDrive: "1" },
  },

  // ---- pneumatics.ts
  pneumaticPistonForce: { run: positional(pneu.pneumaticPistonForce, ["pressure", "bore"]), args: { pressure: "MPa", bore: "mm" }, result: { "*": "N" } },
  // Gas in a reservoir expanding into a larger total volume: gauge pressure afterwards, isothermal and adiabatic.
  pneumaticExpansionToVolume: {
    run: (a) => {
      const patm = num(a, "atmosphericPressure");
      const p1 = pneu.gaugeToAbsolutePressure(num(a, "gaugePressure"), patm);
      const v1 = num(a, "initialVolume");
      const v2 = num(a, "finalVolume");
      return {
        isothermalGauge: pneu.absoluteToGaugePressure(pneu.isothermalPressureAfterVolumeChange(p1, v1, v2), patm),
        adiabaticGauge: pneu.absoluteToGaugePressure(pneu.adiabaticPressureAfterVolumeChange(p1, v1, v2, num(a, "gamma")), patm),
      };
    },
    args: { gaugePressure: "MPa", atmosphericPressure: "MPa", initialVolume: "mm3", finalVolume: "mm3", gamma: "1" },
    result: { "*": "MPa" },
  },
  // Filling a tank slowly and quickly, piston force at tank pressure, and quick release.
  pneumaticTankFillAndRelease: {
    run: (a) => {
      const patm = num(a, "ambientPressure");
      const pAbs = pneu.gaugeToAbsolutePressure(num(a, "gaugePressure"), patm);
      const v = num(a, "tankVolume");
      const gamma = num(a, "gamma");
      return {
        isothermalFillEnergy: pneu.isothermalFillNetEnergy(pAbs, v, patm),
        adiabaticFillTemperature: pneu.adiabaticFillTemperature(num(a, "ambientTemperature"), pAbs, patm, gamma),
        pistonForce: pneu.pneumaticPistonForce(num(a, "gaugePressure"), num(a, "pistonBore")),
        adiabaticReleaseEnergy: pneu.adiabaticReleaseNetEnergy(pAbs, v, patm, gamma),
      };
    },
    args: { tankVolume: "mm3", gaugePressure: "MPa", ambientPressure: "MPa", ambientTemperature: "degC", pistonBore: "mm", gamma: "1" },
    result: { isothermalFillEnergy: "MPa.mm3", adiabaticFillTemperature: "degC", pistonForce: "N", adiabaticReleaseEnergy: "MPa.mm3" },
  },

  // ---- vibration.ts
  // Mass on spring and damper with a sinusoidally moving support.
  baseMotionIsolation: {
    run: positional(vib.baseMotionIsolation, ["driveFrequency", "naturalFrequency", "dampingRatio"]),
    args: { driveFrequency: "Hz", naturalFrequency: "Hz", dampingRatio: "1" },
    result: { frequencyRatio: "1", transmissibility: "1", responseFrequency: "Hz" },
  },
  // Isolator sized for a decibel attenuation (undamped), then the transmissibility with damping at a stated frequency ratio.
  isolationTableDesign: {
    run: (a) => {
      const design = vib.undampedIsolatorFrequency(num(a, "driveFrequencyHz"), num(a, "attenuationDb"));
      return {
      ...design,
      dampedTransmissibility: vib.transmissibility(design.frequencyRatio, num(a, "dampingRatio")),
      };
    },
    args: { driveFrequencyHz: "Hz", attenuationDb: "1", dampingRatio: "1" },
    result: { naturalFrequencyHz: "Hz", naturalAngularFrequency: "rad/s", frequencyRatio: "1", dampedTransmissibility: "1" },
  },
  // Two decoupled modes: natural frequencies and the first modal damping ratio.
  modalFrequenciesAndDamping: {
    run: (a) => {
      const m1 = vib.modalFrequencyAndDamping(num(a, "M1"), num(a, "K1"), num(a, "C1"));
      const m2 = vib.modalFrequencyAndDamping(num(a, "M2"), num(a, "K2"), opt(a, "C2") ?? 0);
      return { omega1: m1.naturalFrequency, omega2: m2.naturalFrequency, zeta1: m1.dampingRatio };
    },
    args: { M1: "kg", M2: "kg", K1: "N/m", K2: "N/m", C1: "N.s/m", C2: "N.s/m" },
    result: { omega1: "rad/s", omega2: "rad/s", zeta1: "1" },
  },
  // Torsional oscillator under a harmonic torque. The torsional damping ct (N.m.s/rad) has no unit in the table and is carried as a bare number.
  torsionalForcedResponse: {
    run: (a) => {
      const wn = vib.sdofNaturalFrequency(num(a, "kt"), num(a, "Izz"));
      const zeta = vib.sdofDampingRatio(num(a, "ct"), num(a, "kt"), num(a, "Izz"));
      const r = vib.vibrationFrequencyRatio(num(a, "driveFrequency"), wn);
      const f = vib.sdofForcedResponse(num(a, "staticRotation"), zeta, r);
      return { naturalFrequency: wn, dampingRatio: zeta, amplitude: f.amplitude, phaseLag: f.phaseLag };
    },
    args: { Izz: "kg.m2", kt: "N.m/rad", ct: "1", driveFrequency: "rad/s", staticRotation: "rad" },
    result: { naturalFrequency: "rad/s", dampingRatio: "1", amplitude: "rad", phaseLag: "rad" },
  },
  // Forced response at three frequency ratios (a, b, c): amplitude from F0/k, phase lag.
  sdofForcedResponseAtRatios: {
    run: (a) => {
      const xst = vib.staticDeflection(num(a, "forceAmplitude"), num(a, "stiffness"));
      const z = num(a, "dampingRatio");
      return { a: vib.sdofForcedResponse(xst, z, num(a, "ratioA")), b: vib.sdofForcedResponse(xst, z, num(a, "ratioB")), c: vib.sdofForcedResponse(xst, z, num(a, "ratioC")) };
    },
    args: { forceAmplitude: "N", stiffness: "N/m", dampingRatio: "1", ratioA: "1", ratioB: "1", ratioC: "1" },
    result: { "a.amplitude": "m", "b.amplitude": "m", "c.amplitude": "m", "a.phaseLag": "rad", "b.phaseLag": "rad", "c.phaseLag": "rad", "a.magnification": "1", "b.magnification": "1", "c.magnification": "1" },
  },
  // Free response from initial conditions, plus the damped-to-undamped frequency ratio at three damping ratios (dampingRatio, zetaB, zetaC).
  sdofFreeResponseAndFrequencyRatios: {
    run: (a) => {
      const z = num(a, "dampingRatio");
      const f = vib.sdofFreeResponseFromInitialConditions(num(a, "mass"), num(a, "stiffness"), z, num(a, "x0"), num(a, "v0"));
      return {
        naturalFrequency: f.naturalFrequency,
        dampedFrequency: f.dampedFrequency,
        amplitude: f.amplitude,
        phase: f.phase,
        ratioA: vib.dampedToUndampedFrequencyRatio(z),
        ratioB: vib.dampedToUndampedFrequencyRatio(num(a, "zetaB")),
        ratioC: vib.dampedToUndampedFrequencyRatio(num(a, "zetaC")),
      };
    },
    args: { mass: "kg", stiffness: "N/m", dampingRatio: "1", x0: "m", v0: "m/s", zetaB: "1", zetaC: "1" },
    result: { naturalFrequency: "rad/s", dampedFrequency: "rad/s", amplitude: "m", phase: "rad", ratioA: "1", ratioB: "1", ratioC: "1" },
  },
  // Tower driven at resonance to an acceleration stated in multiples of g.
  resonantDriveForAccelerationInG: {
    run: (a) =>
      vib.resonantDriveForAcceleration(num(a, "mass"), vib.hertzToRadPerSec(num(a, "naturalFrequencyHz")), num(a, "dampingRatio"), vib.accelerationFromGMultiple(num(a, "accelerationG"))),
    args: { mass: "kg", naturalFrequencyHz: "Hz", dampingRatio: "1", accelerationG: "1" },
    result: { displacement: "m", force: "N" },
  },
  slipLimitedResonantDrive: {
    run: positional(vib.slipLimitedResonantDrive, ["upperMass", "lowerMass", "stiffness", "dampingRatio", "frictionCoefficient", "gravity"]),
    args: { upperMass: "kg", lowerMass: "kg", stiffness: "N/m", dampingRatio: "1", frictionCoefficient: "1", gravity: "m/s2" },
    result: { maxAccelerationInG: "1", accelerationAmplitude: "m/s2", forceAmplitude: "N" },
  },
  cartWithHingedRodModes: {
    run: positional(vib.cartWithHingedRodModes, ["cartMass", "rodMass", "rodLength", "springStiffness", "gravity"]),
    args: { cartMass: "kg", rodMass: "kg", rodLength: "m", springStiffness: "N/m", gravity: "m/s2" },
    // shape ratios are rod angle in rad per metre of cart travel; the bank carries them as bare numbers
    result: { omega1: "rad/s", omega2: "rad/s", shapeRatio1: "1", shapeRatio2: "1" },
  },
  // Static test then natural frequency: torsional stiffness and inertia about the pivot.
  hingedBodyProperties: {
    run: (a) => {
      const kt = vib.torsionalStiffnessFromStaticLoad(num(a, "force"), num(a, "arm"), num(a, "staticRotation"));
      return { torsionalStiffness: kt, inertia: vib.inertiaFromNaturalFrequency(kt, vib.hertzToRadPerSec(num(a, "naturalFrequencyHz"))) };
    },
    args: { force: "N", arm: "m", staticRotation: "rad", naturalFrequencyHz: "Hz" },
    result: { torsionalStiffness: "N.m/rad", inertia: "kg.m2" },
  },
  // Rail car and mortar: suspension frequency and damping ratio, recoil from momentum, peak decay over `cycles` periods.
  recoilingCarOnSuspension: {
    run: (a) => {
      const m = num(a, "carMass");
      const z = vib.sdofDampingRatio(num(a, "damping"), num(a, "stiffness"), m);
      return {
        naturalFrequency: vib.sdofNaturalFrequency(num(a, "stiffness"), m),
        dampingRatio: z,
        recoilSpeed: vib.recoilSpeed(num(a, "shellMass"), num(a, "shellSpeed"), m),
        peakRatio: vib.peakRatioAfterCycles(z, num(a, "cycles")),
      };
    },
    args: { carMass: "kg", stiffness: "N/m", damping: "N.s/m", shellMass: "kg", shellSpeed: "m/s", cycles: "1" },
    result: { naturalFrequency: "rad/s", dampingRatio: "1", recoilSpeed: "m/s", peakRatio: "1" },
  },
};

/**
 * Functions in src/eng with no keyed benchmark problem: checked only by hand-derived values in
 * tests/eng-machines.test.ts, not against a published answer.
 */
export const NOT_EXTERNALLY_VERIFIED: string[] = [
  "bearingL10Life", "bearingL10Hours", "beltTightTension", "powerScrewRaiseTorque", "powerScrewLowerTorque", "powerScrewEfficiency",
  "shaftCriticalSpeedRayleigh", "shaftCriticalSpeedSingleMass", "keyShearStress", "keyBearingStress", "wahlFactor", "helicalSpringRate", "helicalSpringWahlStress",
  "vehicleRampWheelLoads", "minimumFrictionCoefficient", "radPerSecToHertz", "capstanTensionRatio", "beltDriveTorque", "powerFromTorqueAndSpeed", "torqueFromPowerAndSpeed",
  "spurGearNormalToothForce", "spurGearPitchDiameterFromModule", "dcMotorStallTorque", "dcMotorNoLoadSpeed", "dcMotorMaximumPower", "dcMotorTorqueConstantFromGeometry",
  "linearServoSpeedAtTorque", "dampingRatioFromLogarithmicDecrement", "resonantAmplitude",
];
