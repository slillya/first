// Vehicles on ramps, traction and servo sizing. SI base units here (m, N, N.m, rad/s, degrees for angles),
// stated per function. Frictionless free wheels, no rolling resistance, steady speed.

import { linearServoSpeedAtTorque } from "./motors";

const mechRad = (deg: number) => (deg * Math.PI) / 180;

/** Force along the slope needed to hold a weight at steady speed: F = W sin(theta). Same unit as W. */
export function weightComponentAlongSlope(weight: number, slopeDeg: number): number {
  return weight * Math.sin(mechRad(slopeDeg));
}

export interface RampWheelLoads {
  /** normal force on the front (uphill) wheel */
  frontNormal: number;
  /** normal force on the rear (downhill) wheel */
  rearNormal: number;
  /** total traction along the slope the driven wheel(s) must supply: W sin(theta) */
  tangential: number;
}

/**
 * Wheel loads of a two-axle vehicle climbing a ramp at steady speed, front uphill.
 * Moments about the rear contact point, x along the ramp and n normal to it:
 * Nf * L = W * (a * cos(theta) - h * sin(theta)), with a = f L the centre of gravity distance from the rear axle
 * measured along the ramp (f = 0.5 for a centre midway between the axles), h its height above the surface, L the wheelbase.
 * Nr = W cos(theta) - Nf. Wheelbase and height in any one length unit, weight in N, angle in degrees; forces returned in the unit of the weight.
 * A free (undriven) wheel carries no friction force, so all traction acts at the driven axle.
 */
export function vehicleRampWheelLoads(weight: number, wheelbase: number, cgFractionFromRear: number, cgHeight: number, rampDeg: number): RampWheelLoads {
  const th = mechRad(rampDeg);
  const frontNormal = (weight * (cgFractionFromRear * wheelbase * Math.cos(th) - cgHeight * Math.sin(th))) / wheelbase;
  return { frontNormal, rearNormal: weight * Math.cos(th) - frontNormal, tangential: weight * Math.sin(th) };
}

/** Smallest friction coefficient that stops a driven wheel slipping: mu = F_traction / N_driven. Dimensionless. */
export function minimumFrictionCoefficient(tractionForce: number, drivenWheelNormalForce: number): number {
  return tractionForce / drivenWheelNormalForce;
}

export interface ServoVehicleOnRamp {
  /** torque each driving servo supplies, N.m */
  torquePerServo: number;
  /** shaft (wheel) speed, rad/s */
  shaftSpeed: number;
  /** vehicle speed along the ramp, m/s (no slip) */
  vehicleSpeed: number;
}

/**
 * Steady climb of a servo-driven vehicle. Each of n servos drives a wheel of radius r directly and shares the
 * slope load equally: T = W sin(theta) r / n; the servo line gives w = w0 (1 - T / T_stall); v = w r.
 * Weight N, radius m, stall torque N.m, no-load speed rad/s, angle degrees.
 */
export function servoVehicleClimb(weight: number, rampDeg: number, wheelRadius: number, servoCount: number, stallTorque: number, noLoadSpeed: number): ServoVehicleOnRamp {
  const torquePerServo = (weightComponentAlongSlope(weight, rampDeg) * wheelRadius) / servoCount;
  if (torquePerServo > stallTorque) throw new Error("slope load exceeds the stall torque of the servos");
  const shaftSpeed = linearServoSpeedAtTorque(noLoadSpeed, stallTorque, torquePerServo);
  return { torquePerServo, shaftSpeed, vehicleSpeed: shaftSpeed * wheelRadius };
}

/**
 * Steepest ramp a servo-driven vehicle can creep up without stalling: n * T_stall / r = W sin(theta), so
 * theta = asin(n T_stall / (W r)), degrees. Weight N, radius m, stall torque N.m. Returns 90 degrees when n T_stall = W r exactly
 * (the servos can just hold a vertical slope); throws when n T_stall > W r (they can hold any slope, no stall angle).
 */
export function servoVehicleMaxRampAngle(weight: number, wheelRadius: number, servoCount: number, stallTorque: number): number {
  const s = (servoCount * stallTorque) / (weight * wheelRadius);
  if (s > 1) throw new Error("servos can climb a vertical slope: no stall angle");
  return (Math.asin(s) * 180) / Math.PI;
}
