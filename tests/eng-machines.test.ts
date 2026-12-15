// Machines, pneumatics and vibration. Every "derived here" value is worked out by hand (and checked
// with a separate scratch calculation) from the stated formula; none is copied from a benchmark answer key.
import { describe, expect, it } from "vitest";
import {
  spurGearCentreDistance, spurGearMatingPitchDiameter, spurGearNormalToothForce, spurGearOutputTorque, spurGearPitchDiameterFromModule, spurGearRatio,
  spurGearSeparatingForce, spurGearTangentialForce,
} from "../src/eng/gears";
import { beltDriveTorque, capstanTensionRatio, chainTightSideTension, powerFromTorqueAndSpeed, torqueFromPowerAndSpeed } from "../src/eng/drives";
import {
  dcMotorMaximumPower, dcMotorNoLoadSpeed, dcMotorScalingRatios, dcMotorStallTorque, dcMotorTorqueConstantFromGeometry,
  linearServoSpeedAtTorque, torqueConstantRatioForArmatureRadius, torqueConstantRatioForWindings,
} from "../src/eng/motors";
import {
  minimumFrictionCoefficient, servoVehicleClimb, servoVehicleMaxRampAngle, vehicleRampWheelLoads, weightComponentAlongSlope,
} from "../src/eng/mechanisms";
import {
  absoluteToGaugePressure, adiabaticFillTemperature, adiabaticPressureAfterVolumeChange, adiabaticReleaseNetEnergy, gaugeToAbsolutePressure,
  isothermalFillNetEnergy, isothermalPressureAfterVolumeChange, pneumaticPistonForce,
} from "../src/eng/pneumatics";
import * as vib from "../src/eng/vibration";
import * as el from "../src/eng/machineelements";
import * as gearsMod from "../src/eng/gears";
import * as drivesMod from "../src/eng/drives";
import * as motorsMod from "../src/eng/motors";
import * as mechMod from "../src/eng/mechanisms";
import { MACHINES_SOLVERS, NOT_EXTERNALLY_VERIFIED } from "../benchmark/solvers-machines";

const near = (a: number, b: number, rel = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

describe("gears", () => {
  it("centre distance and ratio (derived here: (30+90)/2 = 60; 40/20 = 2)", () => {
    expect(spurGearCentreDistance(30, 90)).toBe(60);
    expect(spurGearRatio(20, 40)).toBe(2);
    expect(spurGearPitchDiameterFromModule(2, 25)).toBe(50);
  });
  it("mating diameter (derived here: 0.5 in on 12 teeth, mate of 48 teeth at the same pitch: 0.5*48/12 = 2.0 in)", () => {
    near(spurGearMatingPitchDiameter(0.5, 12, 48), 2);
  });
  it("tooth forces (derived here: d = 50 mm, T = 10 N.m = 10000 N.mm: Wt = 2*10000/50 = 400 N; Wr = 400 tan20 = 145.588 N; Wn = 400/cos20 = 425.671 N)", () => {
    const wt = spurGearTangentialForce(10000, 50);
    expect(wt).toBe(400);
    near(spurGearSeparatingForce(wt, 20), 145.588094, 1e-7);
    near(spurGearNormalToothForce(wt, 20), 425.671109, 1e-7);
  });
  it("output torque (derived here: 10 N.m through 20 to 40 teeth = 20 N.m; 95 percent efficient = 19 N.m)", () => {
    expect(spurGearOutputTorque(10, 20, 40)).toBe(20);
    near(spurGearOutputTorque(10, 20, 40, 0.95), 19);
  });
  it("forces scale linearly with torque; separating over tangential is tan(pressure angle); normal^2 = Wt^2 + Wr^2", () => {
    const wt1 = spurGearTangentialForce(1000, 40);
    const wt2 = spurGearTangentialForce(3000, 40);
    near(wt2, 3 * wt1);
    near(spurGearSeparatingForce(wt2, 25), 3 * spurGearSeparatingForce(wt1, 25));
    near(spurGearSeparatingForce(wt1, 25) / wt1, Math.tan((25 * Math.PI) / 180));
    near(spurGearNormalToothForce(wt1, 25) ** 2, wt1 ** 2 + spurGearSeparatingForce(wt1, 25) ** 2);
    expect(spurGearSeparatingForce(wt1, 0)).toBe(0);
  });
});

describe("drives", () => {
  it("chain tension (derived here: rim force 50 N, wheel 4 times the sprocket diameter: 200 N)", () => {
    expect(chainTightSideTension(50, 4)).toBe(200);
  });
  it("slope force (derived here: 100 N at 30 degrees: 100 sin30 = 50 N)", () => {
    near(weightComponentAlongSlope(100, 30), 50);
  });
  it("power and torque (derived here: 5 N.m at 100 rad/s = 500 W)", () => {
    expect(powerFromTorqueAndSpeed(5, 100)).toBe(500);
    expect(torqueFromPowerAndSpeed(500, 100)).toBe(5);
  });
  it("capstan ratio (derived here: mu 0.3, half turn: exp(0.3 pi) = 2.566332) and belt torque ((300 - 100) N * 50 mm = 10000 N.mm)", () => {
    near(capstanTensionRatio(0.3, Math.PI), 2.566332395, 1e-9);
    expect(capstanTensionRatio(0.3, 0)).toBe(1);
    expect(beltDriveTorque(300, 100, 50)).toBe(10000);
  });
});

describe("motors", () => {
  it("line (derived here: V 12, R 2, Kt 0.05: stall 0.05*12/2 = 0.3 N.m; no-load 12/0.05 = 240 rad/s; max power 0.3*240/4 = 18 W = V^2/(4R))", () => {
    const ts = dcMotorStallTorque(12, 2, 0.05);
    const w0 = dcMotorNoLoadSpeed(12, 0.05);
    near(ts, 0.3);
    near(w0, 240);
    near(dcMotorMaximumPower(ts, w0), 18);
    near(dcMotorMaximumPower(ts, w0), 12 ** 2 / (4 * 2));
  });
  it("servo line (derived here: w0 100, stall 2, load 0.5: 100 (1 - 0.25) = 75)", () => {
    expect(linearServoSpeedAtTorque(100, 2, 0.5)).toBe(75);
    expect(linearServoSpeedAtTorque(100, 2, 0)).toBe(100);
    expect(linearServoSpeedAtTorque(100, 2, 2)).toBe(0);
    expect(() => linearServoSpeedAtTorque(100, 2, 2.1)).toThrow();
  });
  it("scaling (derived here: Kt x2 at fixed R and V: stall x2, no-load x0.5, power x1; R x2 at fixed Kt: stall x0.5, power x0.5, no-load x1)", () => {
    expect(dcMotorScalingRatios(2)).toEqual({ stallTorqueRatio: 2, noLoadSpeedRatio: 0.5, maxPowerRatio: 1 });
    expect(dcMotorScalingRatios(1, 2)).toEqual({ stallTorqueRatio: 0.5, noLoadSpeedRatio: 1, maxPowerRatio: 0.5 });
  });
  it("scaling agrees with recomputing the motor, and Kt follows armature radius and windings", () => {
    const kt0 = dcMotorTorqueConstantFromGeometry(100, 0.05, 0.02, 0.5);
    near(kt0, 0.1); // 2*100*0.05*0.02*0.5
    const kt1 = dcMotorTorqueConstantFromGeometry(100, 0.05, 0.03, 0.5);
    near(kt1 / kt0, torqueConstantRatioForArmatureRadius(1.5));
    near(dcMotorTorqueConstantFromGeometry(200, 0.05, 0.02, 0.5) / kt0, torqueConstantRatioForWindings(2));
    const s = dcMotorScalingRatios(kt1 / kt0, 1.3, 1.1);
    near(dcMotorStallTorque(13.2, 2.6, kt1) / dcMotorStallTorque(12, 2, kt0), s.stallTorqueRatio);
    near(dcMotorNoLoadSpeed(13.2, kt1) / dcMotorNoLoadSpeed(12, kt0), s.noLoadSpeedRatio);
    near(dcMotorMaximumPower(dcMotorStallTorque(13.2, 2.6, kt1), dcMotorNoLoadSpeed(13.2, kt1)) / dcMotorMaximumPower(dcMotorStallTorque(12, 2, kt0), dcMotorNoLoadSpeed(12, kt0)), s.maxPowerRatio);
  });
});

describe("mechanisms", () => {
  it("wheel loads on the flat (derived here: W 10, CG midway, any height, no slope: Nf = Nr = 5, no traction)", () => {
    const l = vehicleRampWheelLoads(10, 100, 0.5, 30, 0);
    near(l.frontNormal, 5);
    near(l.rearNormal, 5);
    expect(l.tangential).toBe(0);
  });
  it("wheel loads on 30 degrees with the CG on the surface (derived here: Nf = Nr = 10 cos30 / 2 = 4.330127; traction 10 sin30 = 5; mu = 5/4.330127 = 1.154701)", () => {
    const l = vehicleRampWheelLoads(10, 100, 0.5, 0, 30);
    near(l.frontNormal, 4.330127, 1e-6);
    near(l.rearNormal, 4.330127, 1e-6);
    near(l.tangential, 5);
    near(minimumFrictionCoefficient(l.tangential, l.rearNormal), 1.154700538, 1e-8);
  });
  it("a raised centre of gravity unloads the uphill wheel; normal loads always sum to W cos(theta)", () => {
    const low = vehicleRampWheelLoads(10, 100, 0.5, 10, 20);
    const high = vehicleRampWheelLoads(10, 100, 0.5, 40, 20);
    expect(high.frontNormal).toBeLessThan(low.frontNormal);
    near(low.frontNormal + low.rearNormal, 10 * Math.cos((20 * Math.PI) / 180));
    near(high.frontNormal + high.rearNormal, 10 * Math.cos((20 * Math.PI) / 180));
  });
  it("servo climb (derived here: one servo, W 10 N, 30 degrees, wheel 0.1 m, stall 1 N.m, no-load 10 rad/s: T = 10*0.5*0.1 = 0.5; w = 5 rad/s; v = 0.5 m/s)", () => {
    const c = servoVehicleClimb(10, 30, 0.1, 1, 1, 10);
    near(c.torquePerServo, 0.5);
    near(c.shaftSpeed, 5);
    near(c.vehicleSpeed, 0.5);
    expect(() => servoVehicleClimb(10, 80, 0.1, 1, 0.5, 10)).toThrow();
  });
  it("steepest ramp (derived here: stall 0.5 N.m, W 10 N, wheel 0.1 m, one servo: sin(theta) = 0.5/1 so 30 degrees; two servos reach 90 and throw)", () => {
    near(servoVehicleMaxRampAngle(10, 0.1, 1, 0.5), 30, 1e-9);
    expect(servoVehicleMaxRampAngle(10, 0.1, 1, 1)).toBeCloseTo(90, 9);
    expect(() => servoVehicleMaxRampAngle(10, 0.1, 2, 1)).toThrow();
  });
});

describe("pneumatics", () => {
  it("piston force (derived here: 1 MPa on 10 mm bore: pi/4 * 100 = 78.5398 N)", () => {
    near(pneumaticPistonForce(1, 10), 78.5398163, 1e-8);
  });
  it("gauge and absolute convert both ways", () => {
    near(absoluteToGaugePressure(gaugeToAbsolutePressure(0.4, 0.1013), 0.1013), 0.4);
  });
  it("expansion (derived here: 0.5 MPa abs, volume doubles: isothermal 0.25; adiabatic gamma 1.4: 0.5 * 2^-1.4 = 0.189465)", () => {
    near(isothermalPressureAfterVolumeChange(0.5, 1, 2), 0.25);
    near(adiabaticPressureAfterVolumeChange(0.5, 1, 2, 1.4), 0.189464571, 1e-8);
    near(adiabaticPressureAfterVolumeChange(0.5, 1, 1, 1.4), 0.5);
  });
  it("isothermal fill (derived here: p0 0.1, p 0.4 MPa, V 1000 mm3: 400 ln4 - 0.3*1000 = 254.5177 N.mm)", () => {
    near(isothermalFillNetEnergy(0.4, 1000, 0.1), 254.517744, 1e-8);
    expect(isothermalFillNetEnergy(0.1, 1000, 0.1)).toBeCloseTo(0, 12);
  });
  it("adiabatic fill temperature (derived here: 20 C, pressure ratio 4, gamma 1.4: 293.15 * 4^(0.4/1.4) - 273.15 = 162.469 C)", () => {
    near(adiabaticFillTemperature(20, 0.4, 0.1, 1.4), 162.469226, 1e-7);
    near(adiabaticFillTemperature(20, 0.1, 0.1, 1.4), 20);
  });
  it("adiabatic release (derived here: V1 = 1000 * 4^(1/1.4) = 2691.80 mm3; gas work (400 - 269.18)/0.4 = 327.05; atmosphere 0.1*1691.80 = 169.18; net 157.870 N.mm)", () => {
    near(adiabaticReleaseNetEnergy(0.4, 1000, 0.1, 1.4), 157.869865, 1e-7);
    expect(adiabaticReleaseNetEnergy(0.1, 1000, 0.1, 1.4)).toBeCloseTo(0, 12);
  });
  it("net energies are below the gross gas work and positive above ambient", () => {
    expect(isothermalFillNetEnergy(0.6, 2000, 0.1)).toBeGreaterThan(0);
    expect(isothermalFillNetEnergy(0.6, 2000, 0.1)).toBeLessThan(0.6 * 2000 * Math.log(6));
    expect(adiabaticReleaseNetEnergy(0.6, 2000, 0.1, 1.4)).toBeGreaterThan(0);
  });
});

describe("vibration: SDOF", () => {
  it("frequency and damping (derived here: k 400, m 4: wn = 10; c 8: zeta = 8/(2*40) = 0.1; wd = 10 sqrt(0.99) = 9.949874)", () => {
    near(vib.sdofNaturalFrequency(400, 4), 10);
    near(vib.sdofDampingRatio(8, 400, 4), 0.1);
    near(vib.sdofDampedFrequency(10, 0.1), 9.9498744, 1e-7);
    near(vib.dampedToUndampedFrequencyRatio(0.6), 0.8);
    expect(() => vib.sdofDampedFrequency(10, 1)).toThrow();
  });
  it("Hz and rad/s convert both ways; g multiple", () => {
    near(vib.radPerSecToHertz(vib.hertzToRadPerSec(7.3)), 7.3);
    near(vib.hertzToRadPerSec(1), 2 * Math.PI);
    near(vib.accelerationFromGMultiple(2), 19.6133);
  });
  it("free response (derived here: wn 10, no damping, x0 0.1, v0 1: s = 1/10 so A = 0.141421 and phase pi/4)", () => {
    const f = vib.sdofFreeResponseFromInitialConditions(1, 100, 0, 0.1, 1);
    near(f.amplitude, 0.1414213562, 1e-9);
    near(f.phase, Math.PI / 4, 1e-9);
    const g = vib.sdofFreeResponseFromInitialConditions(1, 100, 0, 0.1, 0);
    near(g.amplitude, 0.1);
    expect(g.phase).toBe(0);
  });
  it("free response reproduces the initial displacement and velocity of the damped solution", () => {
    const m = 0.8, k = 5000, z = 0.12, x0 = -0.02, v0 = 3;
    const f = vib.sdofFreeResponseFromInitialConditions(m, k, z, x0, v0);
    const x = (t: number) => f.amplitude * Math.exp(-z * f.naturalFrequency * t) * Math.cos(f.dampedFrequency * t - f.phase);
    near(x(0), x0, 1e-9);
    const h = 1e-6;
    near((x(h) - x(-h)) / (2 * h), v0, 1e-5);
  });
  it("forced response (derived here: static 1, zeta 0.1, r 0.5: 1/sqrt(0.75^2 + 0.1^2) = 1.321637, lag atan(0.1/0.75) = 0.132552; at r = 1: 1/(2 zeta) = 5, lag pi/2)", () => {
    const f = vib.sdofForcedResponse(1, 0.1, 0.5);
    near(f.amplitude, 1.3216372, 1e-7);
    near(f.phaseLag, 0.1325515, 1e-6);
    const g = vib.sdofForcedResponse(1, 0.1, 1);
    near(g.amplitude, 5);
    near(g.phaseLag, Math.PI / 2);
  });
  it("forced response limits: static at r = 0, phase tends to pi well above resonance, amplitude scales with the static deflection", () => {
    near(vib.sdofForcedResponse(2, 0.3, 0).amplitude, 2);
    expect(vib.sdofForcedResponse(1, 0.05, 50).phaseLag).toBeGreaterThan(3.1);
    near(vib.sdofForcedResponse(6, 0.2, 1.7).amplitude, 3 * vib.sdofForcedResponse(2, 0.2, 1.7).amplitude);
  });
  it("resonant amplitude (derived here: 10 N on 1000 N/m at zeta 0.05: 10/(2*0.05*1000) = 0.1 m) matches the magnification at r = 1", () => {
    near(vib.resonantAmplitude(10, 1000, 0.05), 0.1);
    near(vib.resonantAmplitude(10, 1000, 0.05), (10 / 1000) * vib.dynamicMagnification(1, 0.05));
  });
  it("transmissibility is 1 at zero frequency and at r = sqrt(2) for any damping", () => {
    for (const z of [0, 0.05, 0.3, 0.9, 2]) {
      near(vib.transmissibility(0, z), 1);
      near(vib.transmissibility(Math.SQRT2, z), 1, 1e-12);
    }
  });
  it("transmissibility (derived here: undamped r = 3: 1/(9 - 1) = 0.125) and isolation above sqrt(2) only", () => {
    near(vib.transmissibility(3, 0), 0.125);
    expect(vib.transmissibility(2, 0.5)).toBeLessThan(1);
    expect(vib.transmissibility(1, 0.1)).toBeGreaterThan(1);
    // more damping hurts isolation above sqrt(2)
    expect(vib.transmissibility(4, 0.4)).toBeGreaterThan(vib.transmissibility(4, 0.1));
  });
  it("base motion isolation reports the drive frequency and r (derived here: 30 Hz on a 10 Hz system: r = 3)", () => {
    const r = vib.baseMotionIsolation(30, 10, 0);
    near(r.frequencyRatio, 3);
    near(r.transmissibility, 0.125);
    expect(r.responseFrequency).toBe(30);
  });
  it("isolator sizing (derived here: 20 dB at 30 Hz: Tr = 0.1, r = sqrt(11) = 3.316625, fn = 9.045340 Hz) and it reproduces the attenuation", () => {
    const s = vib.undampedIsolatorFrequency(30, 20);
    near(s.frequencyRatio, 3.3166248, 1e-7);
    near(s.naturalFrequencyHz, 9.0453403, 1e-7);
    near(s.naturalAngularFrequency, 2 * Math.PI * 9.0453403, 1e-7);
    near(vib.transmissibility(s.frequencyRatio, 0), 0.1, 1e-9);
  });
  it("log decrement and damping ratio convert both ways (derived here: zeta 0.05: 2 pi 0.05 / sqrt(0.9975) = 0.314553)", () => {
    near(vib.logarithmicDecrementFromDampingRatio(0.05), 0.3145527, 1e-6);
    for (const z of [0.001, 0.05, 0.3, 0.7, 0.95]) near(vib.dampingRatioFromLogarithmicDecrement(vib.logarithmicDecrementFromDampingRatio(z)), z, 1e-12);
    for (const d of [0.01, 0.5, 2, 6]) near(vib.logarithmicDecrementFromDampingRatio(vib.dampingRatioFromLogarithmicDecrement(d)), d, 1e-12);
  });
  it("log decrement rejects damping ratios outside 0 <= zeta < 1", () => {
    expect(() => vib.logarithmicDecrementFromDampingRatio(1)).toThrow(/dampingRatio/);
    expect(() => vib.logarithmicDecrementFromDampingRatio(-0.1)).toThrow(/dampingRatio/);
    expect(vib.logarithmicDecrementFromDampingRatio(0)).toBe(0);
  });
  it("peak ratio (derived here: zeta 0.05 over 2 periods: exp(-2*0.3145527) = 0.533068); consecutive peaks multiply", () => {
    near(vib.peakRatioAfterCycles(0.05, 2), 0.5330685, 1e-6);
    near(vib.peakRatioAfterCycles(0.05, 5), vib.peakRatioAfterCycles(0.05, 2) * vib.peakRatioAfterCycles(0.05, 3), 1e-12);
    expect(vib.peakRatioAfterCycles(0, 4)).toBe(1);
  });
  it("recoil, torsional stiffness and inertia (derived here: 2 kg at 100 m/s off 1000 kg: 0.2 m/s; 20 N at 0.5 m turning 0.01 rad: 1000 N.m/rad; wn 10: J = 10 kg.m2)", () => {
    near(vib.recoilSpeed(2, 100, 1000), 0.2);
    near(vib.torsionalStiffnessFromStaticLoad(20, 0.5, 0.01), 1000);
    near(vib.inertiaFromNaturalFrequency(1000, 10), 10);
  });
  it("resonant drive for an acceleration (derived here: m 100, wn 10, zeta 0.02, a 0.5 m/s2: X = 0.005 m, F = 2*0.02*100*0.5 = 2 N)", () => {
    const d = vib.resonantDriveForAcceleration(100, 10, 0.02, 0.5);
    near(d.displacement, 0.005);
    near(d.force, 2);
  });
  it("slip-limited drive (derived here: mu 0.4, g 10: a = 4 m/s2 = 0.4 g; m+M = 5 kg, k 125: wn = 5, X = 4/25 = 0.16, F = 2*0.1*125*0.16 = 4 N)", () => {
    const s = vib.slipLimitedResonantDrive(1, 4, 125, 0.1, 0.4, 10);
    near(s.maxAccelerationInG, 0.4);
    near(s.accelerationAmplitude, 4);
    near(s.forceAmplitude, 4);
  });
});

describe("vibration: modes", () => {
  it("modal frequency and damping (derived here: M 4, K 100, C 4: wn 5, zeta 4/(2*20) = 0.1)", () => {
    const m = vib.modalFrequencyAndDamping(4, 100, 4);
    near(m.naturalFrequency, 5);
    near(m.dampingRatio, 0.1);
  });
  it("two-DOF chain (derived here: M = I, K = [[2,-1],[-1,2]]: lambda = 1 and 3, shapes (1, 1) and (1, -1))", () => {
    const m = vib.twoDofUndampedModes(1, 0, 1, 2, -1, 2);
    near(m.omega1, 1);
    near(m.omega2, Math.sqrt(3));
    near(m.shapeRatio1, 1);
    near(m.shapeRatio2, -1);
  });
  it("two-DOF modes satisfy (K - w^2 M) u = 0 and the product of frequencies squared is det K / det M", () => {
    const [m11, m12, m22, k11, k12, k22] = [3, 0.7, 1.2, 40, -9, 25];
    const r = vib.twoDofUndampedModes(m11, m12, m22, k11, k12, k22);
    for (const [w, s] of [[r.omega1, r.shapeRatio1], [r.omega2, r.shapeRatio2]]) {
      near(k11 * 1 + k12 * s - w * w * (m11 + m12 * s), 0, 1e-9);
      near(k12 * 1 + k22 * s - w * w * (m12 + m22 * s), 0, 1e-9);
    }
    near((r.omega1 * r.omega2) ** 2, (k11 * k22 - k12 ** 2) / (m11 * m22 - m12 ** 2), 1e-9);
    expect(r.omega1).toBeLessThan(r.omega2);
  });
  it("uncoupled system returns the two single-DOF frequencies", () => {
    const r = vib.twoDofUndampedModes(2, 0, 5, 200, 0, 20);
    near(r.omega1, 2);
    near(r.omega2, 10);
  });
  it("rejects a singular mass matrix", () => {
    expect(() => vib.twoDofUndampedModes(1, 1, 1, 2, 0, 2)).toThrow();
  });
  it("cart with hinged rod (derived here: M 1, m 0.5, L 2, k 10, g 9.81: detM = 1.5*0.6667 - 0.25 = 0.75, detK = 10*4.905 = 49.05, so w1*w2 = sqrt(65.4) = 8.08703)", () => {
    const r = vib.cartWithHingedRodModes(1, 0.5, 2, 10, 9.81);
    near(r.omega1 * r.omega2, Math.sqrt(65.4), 1e-9);
    expect(r.shapeRatio1).toBeGreaterThan(0);
    expect(r.shapeRatio2).toBeLessThan(0);
  });
  it("cart with hinged rod: a very light rod leaves the cart on its spring and the rod at its pendulum frequency", () => {
    const r = vib.cartWithHingedRodModes(2, 1e-6, 1, 50, 9.81);
    near(r.omega2 > r.omega1 ? r.omega2 : r.omega1, Math.sqrt(50 / 2), 1e-4);
    near(r.omega1, Math.sqrt((3 * 9.81) / 2), 1e-4); // rod alone: sqrt(3 g / 2L)
  });
});

describe("machine elements (hand values only, no published key)", () => {
  it("L10 life (derived here: C/P = 2: ball 2^3 = 8; roller 2^(10/3) = 10.0794; 8 million rev at 1000 rpm = 8e6/60000 = 133.33 h)", () => {
    near(el.bearingL10Life(20000, 10000), 8);
    near(el.bearingL10Life(20000, 10000, "roller"), 10.0793684, 1e-7);
    near(el.bearingL10Hours(8, 1000), 133.3333333, 1e-9);
  });
  it("belt friction (derived here: slack 100 N, mu 0.3, 180 degrees: 100 exp(0.3 pi) = 256.633 N)", () => {
    near(el.beltTightTension(100, 0.3, 180), 256.6332395, 1e-8);
  });
  it("power screw (derived here: W 1000 N, dm 20 mm, lead 4 mm, mu 0.1: raise 10000 (4 + 6.28319)/(62.8319 - 0.4) = 1647.106 N.mm; lower 10000 (6.28319 - 4)/(62.8319 + 0.4) = 361.082 N.mm; efficiency 4000/(2 pi 1647.106) = 0.386508)", () => {
    near(el.powerScrewRaiseTorque(1000, 20, 4, 0.1), 1647.1056, 1e-7);
    near(el.powerScrewLowerTorque(1000, 20, 4, 0.1), 361.0815, 1e-6);
    near(el.powerScrewEfficiency(1000, 20, 4, 0.1), 0.3865082, 1e-6);
    near(el.powerScrewEfficiency(1000, 20, 4, 0), 1, 1e-12);
    expect(el.powerScrewLowerTorque(1000, 20, 4, 0.02)).toBeLessThan(0); // 0.02 < 4/(20 pi): overhauls
  });
  it("critical speed (derived here: k 1e6 N/m, 4 kg: 500 rad/s; one mass deflecting 1 mm: sqrt(9806.65 mm/s2 / 1 mm) = 99.0285 rad/s)", () => {
    near(el.shaftCriticalSpeedSingleMass(1e6, 4), 500);
    near(el.shaftCriticalSpeedRayleigh([5], [1]), 99.0285312, 1e-7);
    expect(() => el.shaftCriticalSpeedRayleigh([1, 2], [1])).toThrow();
  });
  it("key stresses (derived here: T 100000 N.mm on 40 mm shaft: F = 5000 N; 10 x 8 x 30 key: shear 5000/300 = 16.667 MPa; bearing 5000/(4*30) = 41.667 MPa)", () => {
    near(el.keyShearStress(100000, 40, 10, 30), 16.6666667, 1e-8);
    near(el.keyBearingStress(100000, 40, 8, 30), 41.6666667, 1e-8);
  });
  it("helical spring (derived here: C = 8: Kw = 31/28 + 0.615/8 = 1.184018; G 79000, d 2, D 16, Na 10: k = 79000*16/(8*4096*10) = 3.857422 N/mm; F 50 N: 1.184018*8*50*16/(pi*8) = 301.508 MPa)", () => {
    near(el.wahlFactor(8), 1.1840179, 1e-7);
    near(el.helicalSpringRate(79000, 2, 16, 10), 3.857421875, 1e-9);
    near(el.helicalSpringWahlStress(50, 2, 16), 301.50767, 1e-7);
  });
  it("Wahl factor rejects a spring index of 1 or less", () => {
    expect(() => el.wahlFactor(1)).toThrow(/springIndex/);
    expect(() => el.wahlFactor(0.5)).toThrow(/springIndex/);
  });
  it("Wahl factor decreases towards 1 as the spring index grows", () => {
    expect(el.wahlFactor(4)).toBeGreaterThan(el.wahlFactor(10));
    expect(el.wahlFactor(30)).toBeGreaterThan(1);
  });
});

describe("solver registry", () => {
  it("declares units for every numeric argument of every solver, and lists unverified functions that exist", () => {
    for (const [name, s] of Object.entries(MACHINES_SOLVERS)) {
      if (s.args === undefined) continue; // a solver on the boundary takes its units from the catalog entry
      expect(Object.keys(s.args).length, name).toBeGreaterThan(0);
      expect(Object.keys(s.result ?? {}).length, name).toBeGreaterThan(0);
    }
    const all: Record<string, unknown> = { ...el, ...vib, ...gearsMod, ...drivesMod, ...motorsMod, ...mechMod };
    const seen = new Set(NOT_EXTERNALLY_VERIFIED);
    expect(seen.size).toBe(NOT_EXTERNALLY_VERIFIED.length);
    for (const n of NOT_EXTERNALLY_VERIFIED) expect(typeof all[n], n).toBe("function");
  });
});
