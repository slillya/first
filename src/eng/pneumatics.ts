// Gas storage, filling, release and piston force for air systems (ideal gas, constant gamma).
// Units follow src/eng: pressure MPa (absolute unless named gauge), volume mm3, energy N.mm (MPa * mm3),
// temperature degC (converted to kelvin inside), bore mm, force N.

const KELVIN = 273.15;

/** Absolute pressure from gauge pressure: p_abs = p_gauge + p_atm. MPa, any one unit. */
export function gaugeToAbsolutePressure(gaugePressure: number, atmosphericPressure: number): number {
  return gaugePressure + atmosphericPressure;
}

/** Gauge pressure from absolute: p_gauge = p_abs - p_atm. */
export function absoluteToGaugePressure(absolutePressure: number, atmosphericPressure: number): number {
  return absolutePressure - atmosphericPressure;
}

/** Force of a gas at pressure p on a piston of bore d: F = p * pi * d^2 / 4. MPa and mm give N. Use gauge pressure when the other face sees the atmosphere. */
export function pneumaticPistonForce(pressure: number, bore: number): number {
  return (pressure * Math.PI * bore * bore) / 4;
}

/** Absolute pressure after an isothermal change of volume (Boyle): p2 = p1 * V1 / V2. */
export function isothermalPressureAfterVolumeChange(p1Absolute: number, v1: number, v2: number): number {
  return (p1Absolute * v1) / v2;
}

/** Absolute pressure after a reversible adiabatic change of volume: p2 = p1 * (V1 / V2)^gamma. */
export function adiabaticPressureAfterVolumeChange(p1Absolute: number, v1: number, v2: number, gamma: number): number {
  return p1Absolute * Math.pow(v1 / v2, gamma);
}

/**
 * Net work to fill a tank of volume V to absolute pressure p slowly (isothermal) from ambient air at p0,
 * counting the work the atmosphere does pushing the ambient air in. The ambient air that ends up in the tank
 * occupies V0 = p V / p0. Work on the gas W = p V ln(p / p0); atmosphere does p0 (V0 - V) = V (p - p0).
 * Net = p V ln(p / p0) - (p - p0) V. MPa and mm3 give N.mm.
 */
export function isothermalFillNetEnergy(pAbsolute: number, tankVolume: number, pAtmosphere: number): number {
  return pAbsolute * tankVolume * Math.log(pAbsolute / pAtmosphere) - (pAbsolute - pAtmosphere) * tankVolume;
}

/** Gas temperature (degC) after filling so fast that no heat escapes (pV^gamma constant, ideal gas): T = T0 * (p / p0)^((gamma - 1) / gamma), kelvin inside. */
export function adiabaticFillTemperature(ambientTemperatureC: number, pAbsolute: number, pAtmosphere: number, gamma: number): number {
  return (ambientTemperatureC + KELVIN) * Math.pow(pAbsolute / pAtmosphere, (gamma - 1) / gamma) - KELVIN;
}

/**
 * Net useful energy when a full tank (volume V, absolute pressure p) expands quickly (pV^gamma constant) to ambient pressure p0,
 * net of the work done pushing the atmosphere back. Final volume V1 = V (p / p0)^(1/gamma);
 * gas work = (p V - p0 V1) / (gamma - 1); atmosphere takes p0 (V1 - V). MPa and mm3 give N.mm.
 */
export function adiabaticReleaseNetEnergy(pAbsolute: number, tankVolume: number, pAtmosphere: number, gamma: number): number {
  const v1 = tankVolume * Math.pow(pAbsolute / pAtmosphere, 1 / gamma);
  return (pAbsolute * tankVolume - pAtmosphere * v1) / (gamma - 1) - pAtmosphere * (v1 - tankVolume);
}
