// Spur gear geometry and tooth forces. Units: mm, N, N.mm, degrees. Every
// function is unit-agnostic in length and force as long as inputs agree (the
// doc comment of each says which quantity must match which).

const spurRad = (deg: number) => (deg * Math.PI) / 180;

/** Centre distance of two external spur gears in mesh: C = (d1 + d2) / 2. Both pitch diameters in the same length unit; result in that unit. */
export function spurGearCentreDistance(pitchDiameter1: number, pitchDiameter2: number): number {
  return (pitchDiameter1 + pitchDiameter2) / 2;
}

/** Speed ratio of a pair as driven teeth over driver teeth: i = N_driven / N_driver (dimensionless; above 1 reduces speed and multiplies torque). */
export function spurGearRatio(teethDriver: number, teethDriven: number): number {
  return teethDriven / teethDriver;
}

/**
 * Torque on the driven gear of a pair: T_out = T_in * (N_driven / N_driver) * efficiency.
 * Torque in any one unit (result in that unit); efficiency 1 = lossless.
 */
export function spurGearOutputTorque(inputTorque: number, teethDriver: number, teethDriven: number, efficiency = 1): number {
  return inputTorque * spurGearRatio(teethDriver, teethDriven) * efficiency;
}

/** Pitch diameter from module: d = m * z (mm, module in mm per tooth). */
export function spurGearPitchDiameterFromModule(module: number, teeth: number): number {
  return module * teeth;
}

/**
 * Tangential (transmitted) tooth force at the pitch circle: Wt = 2 T / d = T / (d/2).
 * Torque in N.mm and pitch diameter in mm give N; any consistent pair works (lbf.in and in give lbf).
 */
export function spurGearTangentialForce(torque: number, pitchDiameter: number): number {
  return (2 * torque) / pitchDiameter;
}

/**
 * Separating (radial) tooth force: Wr = Wt * tan(phi), phi the pressure angle in degrees.
 * Assumes frictionless involute contact, so the total tooth force is Wt / cos(phi). Same unit as Wt.
 */
export function spurGearSeparatingForce(tangentialForce: number, pressureAngleDeg: number): number {
  return tangentialForce * Math.tan(spurRad(pressureAngleDeg));
}

/** Total (normal) tooth force along the line of action: Wn = Wt / cos(phi). Same unit as Wt. */
export function spurGearNormalToothForce(tangentialForce: number, pressureAngleDeg: number): number {
  return tangentialForce / Math.cos(spurRad(pressureAngleDeg));
}

/** Pitch diameter of a mating gear of the same pitch or module: d2 = d1 * N2 / N1. Same length unit as d1. */
export function spurGearMatingPitchDiameter(pitchDiameter1: number, teeth1: number, teeth2: number): number {
  return (pitchDiameter1 * teeth2) / teeth1;
}
