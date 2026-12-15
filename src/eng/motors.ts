// Permanent-magnet DC motor and linear torque-speed servo relations.
// SI units unless stated: V, ohm, N.m per A (torque constant = back-emf constant), N.m, rad/s, W.
// Model: V = R*i + Kt*w and T = Kt*i, so the torque-speed line is straight.

/** Stall torque of a DC motor: T_stall = Kt * V / R (w = 0, so i = V/R). V in volts, R in ohm, Kt in N.m/A: result N.m. */
export function dcMotorStallTorque(voltage: number, resistance: number, torqueConstant: number): number {
  return (torqueConstant * voltage) / resistance;
}

/** No-load speed of a DC motor: w0 = V / Kt (i = 0). Result rad/s for Kt in V.s/rad = N.m/A. */
export function dcMotorNoLoadSpeed(voltage: number, torqueConstant: number): number {
  return voltage / torqueConstant;
}

/** Peak mechanical output of the linear torque-speed line, reached at half stall torque and half no-load speed: P = T_stall * w0 / 4. N.m * rad/s = W. */
export function dcMotorMaximumPower(stallTorque: number, noLoadSpeed: number): number {
  return (stallTorque * noLoadSpeed) / 4;
}

/** Torque constant of a PM armature winding, Kt = 2 n L r B (n conductors-turns, L stack length, r armature radius, B flux density; SI in, N.m/A out). */
export function dcMotorTorqueConstantFromGeometry(turns: number, stackLength: number, armatureRadius: number, fluxDensity: number): number {
  return 2 * turns * stackLength * armatureRadius * fluxDensity;
}

export interface DcMotorScaling {
  stallTorqueRatio: number;
  noLoadSpeedRatio: number;
  maxPowerRatio: number;
}

/**
 * How stall torque, no-load speed and maximum power change when the torque constant, the
 * winding resistance and the supply voltage are each multiplied by a ratio (new / old).
 * From T_stall = Kt V / R, w0 = V / Kt, P_max = T_stall w0 / 4 = V^2 / (4 R). All ratios dimensionless.
 */
export function dcMotorScalingRatios(torqueConstantRatio: number, resistanceRatio = 1, voltageRatio = 1): DcMotorScaling {
  return {
    stallTorqueRatio: (torqueConstantRatio * voltageRatio) / resistanceRatio,
    noLoadSpeedRatio: voltageRatio / torqueConstantRatio,
    maxPowerRatio: (voltageRatio * voltageRatio) / resistanceRatio,
  };
}

/**
 * Torque constant ratio when only the armature radius changes: Kt = 2 n L r B is linear in r
 * (turns, stack length and field fixed), so Kt_new / Kt_old = r_new / r_old.
 */
export function torqueConstantRatioForArmatureRadius(radiusRatio: number): number {
  return radiusRatio;
}

/** Torque constant ratio when only the number of windings changes: Kt is proportional to n, so the ratio equals the winding ratio. */
export function torqueConstantRatioForWindings(windingRatio: number): number {
  return windingRatio;
}

/**
 * Shaft speed of a servo with a straight torque-speed line at a given load torque:
 * w = w0 * (1 - T / T_stall). Any consistent speed unit; torque and stall torque in one unit.
 * Throws when the load exceeds stall torque (the servo stalls).
 */
export function linearServoSpeedAtTorque(noLoadSpeed: number, stallTorque: number, loadTorque: number): number {
  if (loadTorque > stallTorque) throw new Error("load torque exceeds stall torque");
  return noLoadSpeed * (1 - loadTorque / stallTorque);
}
