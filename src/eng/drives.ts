// Chain and belt drives, power and torque relations. Units: mm, N, N.mm, W, rad/s,
// unless a doc comment says otherwise.

/** Power from torque and angular speed: P = T * w. Torque in N.m and speed in rad/s give W. */
export function powerFromTorqueAndSpeed(torque: number, angularSpeed: number): number {
  return torque * angularSpeed;
}

/** Torque from power and angular speed: T = P / w. Power in W and speed in rad/s give N.m. */
export function torqueFromPowerAndSpeed(power: number, angularSpeed: number): number {
  return power / angularSpeed;
}

/**
 * Chain tension on the driving (tight) side of a final drive that turns a wheel:
 * the wheel needs drive force F at its rim, so the wheel torque is F * R_wheel;
 * the sprocket on the same shaft has radius r_s and the chain pulls with T = F * R_wheel / r_s.
 * Takes the wheel-to-sprocket diameter ratio R/r_s. Assumes a lossless chain, the slack side carries no load. Result in the unit of the force.
 */
export function chainTightSideTension(driveForceAtWheelRim: number, wheelToSprocketDiameterRatio: number): number {
  return driveForceAtWheelRim * wheelToSprocketDiameterRatio;
}

/**
 * Capstan (flat belt friction) equation: T_tight / T_slack = exp(mu * wrap), wrap in radians
 * (belt friction coefficient mu). Valid for a belt about to slip on a fixed or steadily turning drum
 * with centrifugal tension neglected. Dimensionless ratio.
 */
export function capstanTensionRatio(mu: number, wrapAngleRad: number): number {
  return Math.exp(mu * wrapAngleRad);
}

/**
 * Net torque transmitted by a belt drive on a pulley of radius r: T = (T_tight - T_slack) * r.
 * Tensions in N and radius in mm give N.mm.
 */
export function beltDriveTorque(tightTension: number, slackTension: number, pulleyRadius: number): number {
  return (tightTension - slackTension) * pulleyRadius;
}
