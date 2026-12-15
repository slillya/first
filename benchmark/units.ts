// Unit conversion for the benchmark bank. Every given and answer carries an
// explicit unit; solvers receive the canonical unit of its dimension. The
// canonical system is the one src/eng already uses: mm, N, MPa, N.mm, degrees,
// force per length (spring rate, distributed load) is "stiffness". Also W, rad/s, degC, kg, s.

export type Dimension =
  | "length" | "area" | "volume" | "inertia4" | "force" | "stress" | "moment" | "power" | "angle"
  | "angularSpeed" | "temperature" | "temperatureDifference" | "mass" | "time" | "dimensionless" | "count" | "stiffness" | "torsionalStiffness"
  | "density" | "frequency" | "velocity" | "acceleration" | "energy" | "cte" | "wearRate" | "massInertia" | "damping" | "toughness"
  | "volumeFlow" | "voltage" | "resistance" | "fluxDensity" | "motorConstant" | "pressureVelocity" | "molarMass" | "perMole" | "bendingRigidity";

interface UnitDef {
  dim: Dimension;
  /** canonical = value * factor + offset */
  factor: number;
  offset?: number;
}

export const CANONICAL: Record<Dimension, string> = {
  length: "mm", area: "mm2", volume: "mm3", inertia4: "mm4", force: "N", stress: "MPa", moment: "N.mm",
  power: "W", angle: "deg", angularSpeed: "rad/s", temperature: "degC", temperatureDifference: "delta_K", mass: "kg", time: "s",
  dimensionless: "1", count: "count", stiffness: "N/mm", torsionalStiffness: "N.mm/rad", density: "kg/m3", frequency: "Hz",
  velocity: "mm/s", acceleration: "mm/s2", energy: "N.mm", cte: "1/K", wearRate: "mm3/N.m", massInertia: "kg.m2", damping: "N.s/m", toughness: "MPa.sqrt(m)",
  voltage: "V", resistance: "ohm", fluxDensity: "T", motorConstant: "N.m/A", pressureVelocity: "MPa.m/s", molarMass: "kg/mol", perMole: "1/mol", bendingRigidity: "N.mm2", volumeFlow: "mm3/s",
};

const IN = 25.4, FT = 304.8, LBF = 4.4482216152605, KIP = 1000 * LBF, PSI = 0.0068947572931683613;
const HP = 745.69987158227022; // mechanical horsepower, W
const LBM = 0.45359237;

const U: Record<string, UnitDef> = {};
const add = (names: string[], dim: Dimension, factor: number, offset = 0) => {
  for (const n of names) U[n] = { dim, factor, offset };
};

add(["mm"], "length", 1);
add(["um", "micron"], "length", 1e-3);
add(["cm"], "length", 10);
add(["m"], "length", 1000);
add(["km"], "length", 1e6);
add(["in"], "length", IN);
add(["ft"], "length", FT);
add(["mil"], "length", IN / 1000);

add(["mm2"], "area", 1);
add(["cm2"], "area", 100);
add(["m2"], "area", 1e6);
add(["in2"], "area", IN * IN);
add(["ft2"], "area", FT * FT);
add(["mm3"], "volume", 1);
add(["cm3"], "volume", 1000);
add(["m3"], "volume", 1e9);
add(["in3"], "volume", IN ** 3);
add(["L"], "volume", 1e6); // litre
add(["mm4"], "inertia4", 1);
add(["cm4"], "inertia4", 1e4);
add(["m4"], "inertia4", 1e12);
add(["in4"], "inertia4", IN ** 4);

add(["N"], "force", 1);
add(["kN"], "force", 1e3);
add(["MN"], "force", 1e6);
add(["lbf"], "force", LBF);
add(["kip", "kips"], "force", KIP);

add(["Pa"], "stress", 1e-6);
add(["kPa"], "stress", 1e-3);
add(["MPa", "N/mm2"], "stress", 1);
add(["GPa"], "stress", 1e3);
add(["psi"], "stress", PSI);
add(["ksi"], "stress", PSI * 1000);
add(["Msi"], "stress", PSI * 1e6);

add(["N.mm"], "moment", 1);
add(["N.m"], "moment", 1e3);
add(["kN.m"], "moment", 1e6);
add(["kN.mm"], "moment", 1e3);
add(["lbf.in"], "moment", LBF * IN);
add(["lbf.ft"], "moment", LBF * FT);
add(["kip.in"], "moment", KIP * IN);
add(["kip.ft"], "moment", KIP * FT);
add(["N.mm/rad"], "torsionalStiffness", 1);
add(["N.m/rad"], "torsionalStiffness", 1e3);
add(["lbf.in/rad"], "torsionalStiffness", LBF * IN);

add(["J"], "energy", 1e3);
add(["MPa.mm3"], "energy", 1); // pressure times volume, equals N.mm of energy
add(["ft.lbf"], "energy", LBF * FT);

add(["W"], "power", 1);
add(["kW"], "power", 1e3);
add(["hp"], "power", HP);

add(["deg"], "angle", 1);
add(["rad"], "angle", 180 / Math.PI);
add(["rev"], "angle", 360);

add(["rad/s"], "angularSpeed", 1);
add(["rpm"], "angularSpeed", (2 * Math.PI) / 60);

add(["degC", "C"], "temperature", 1);
add(["K"], "temperature", 1, -273.15);
add(["degF", "F"], "temperature", 5 / 9, -32 * (5 / 9));
// A temperature difference is not a temperature: it has no offset, so it is its own dimension and an
// absolute scale (degC, K, degF) is never converted into it, nor the other way round (see convert).
add(["delta_degC", "delta_K"], "temperatureDifference", 1);
add(["delta_degF"], "temperatureDifference", 5 / 9);

add(["kg"], "mass", 1);
add(["g"], "mass", 1e-3);
add(["tonne"], "mass", 1000);
add(["lbm"], "mass", LBM);
add(["slug"], "mass", 14.593902937206);

add(["s"], "time", 1);
add(["ms"], "time", 1e-3);
add(["min"], "time", 60);
add(["hr", "h"], "time", 3600);

add(["1", "-", "strain", "ratio"], "dimensionless", 1);
add(["%"], "dimensionless", 0.01);
// A count (teeth, coils, servos, cycles) is a number of things, not a ratio: it has its own dimension, so "%" and
// "strain" are refused for it. Only "1" (a plain number) is taken as a count, see convert.
add(["count"], "count", 1);

add(["N/mm"], "stiffness", 1);
add(["N/m"], "stiffness", 1e-3);
add(["kN/m"], "stiffness", 1);
add(["lbf/in"], "stiffness", LBF / IN);
add(["kip/in"], "stiffness", KIP / IN);
add(["lbf/ft"], "stiffness", LBF / FT);
add(["kip/ft"], "stiffness", KIP / FT);

add(["kg/m3"], "density", 1);
add(["g/cm3"], "density", 1000);
add(["lbm/in3"], "density", LBM / (0.0254 ** 3));
add(["lbm/ft3"], "density", LBM / (0.3048 ** 3));

add(["Hz"], "frequency", 1);
add(["mm/s"], "velocity", 1);
add(["m/s"], "velocity", 1000);
add(["in/s"], "velocity", IN);
add(["ft/s"], "velocity", FT);
add(["ft/min"], "velocity", FT / 60);
add(["in/min"], "velocity", IN / 60);
add(["mm/min"], "velocity", 1 / 60);
add(["m/min"], "velocity", 1000 / 60);
add(["mm/s2"], "acceleration", 1);
add(["m/s2"], "acceleration", 1000);
add(["in/s2"], "acceleration", IN);
add(["ft/s2"], "acceleration", FT);

add(["mm3/N.m"], "wearRate", 1);
add(["kg.m2"], "massInertia", 1);
add(["kg.mm2"], "massInertia", 1e-6);
add(["N.s/m"], "damping", 1);
add(["N.s/mm"], "damping", 1000);
// fracture toughness (stress intensity factor): canonical MPa.sqrt(m)
add(["MPa.sqrt(m)"], "toughness", 1);
add(["ksi.sqrt(in)"], "toughness", PSI * 1000 * Math.sqrt(0.0254));
add(["1/K"], "cte", 1);
add(["1/degC"], "cte", 1);
add(["1/degF"], "cte", 9 / 5);
add(["um/(m.K)"], "cte", 1e-6); // micrometre per metre per kelvin, 1e-6 per K
// electromechanical
add(["V"], "voltage", 1);
add(["ohm"], "resistance", 1);
add(["T"], "fluxDensity", 1);
add(["N.m/A", "V.s/rad"], "motorConstant", 1); // torque per current equals back-emf per speed
add(["MPa.m/s"], "pressureVelocity", 1); // bearing pressure-velocity product
add(["kg/mol"], "molarMass", 1);
add(["g/mol"], "molarMass", 1e-3);
add(["1/mol"], "perMole", 1);
add(["N.mm2"], "bendingRigidity", 1); // force times length squared, e.g. EI
add(["N.m2"], "bendingRigidity", 1e6);
// volume per time (removal rate of a cutter)
add(["mm3/s"], "volumeFlow", 1);
add(["mm3/min"], "volumeFlow", 1 / 60);
add(["cm3/min"], "volumeFlow", 1000 / 60);
add(["in3/min"], "volumeFlow", IN ** 3 / 60);

export function unitDimension(unit: string): Dimension {
  const u = U[unit];
  if (!u) throw new Error(`unknown unit "${unit}"`);
  return u.dim;
}

export function knownUnits(): string[] {
  return Object.keys(U);
}

/** Convert a value in `unit` to the canonical unit of its dimension (mm, N, MPa, N.mm, W, rad/s, degC, ...). */
export function toCanonical(value: number, unit: string): number {
  const u = U[unit];
  if (!u) throw new Error(`unknown unit "${unit}"`);
  return value * u.factor + (u.offset ?? 0);
}

/** Convert a canonical-unit value back to `unit`. */
export function fromCanonical(value: number, unit: string): number {
  const u = U[unit];
  if (!u) throw new Error(`unknown unit "${unit}"`);
  return (value - (u.offset ?? 0)) / u.factor;
}

/** Convert between two units of the same dimension. */
export function convert(value: number, from: string, to: string): number {
  const df = unitDimension(from);
  const dt = unitDimension(to);
  if (df !== dt) {
    if ((from === "1" && to === "count") || (from === "count" && to === "1")) return value;
    if (df === "temperature" && dt === "temperatureDifference" && from === "K") return fromCanonical(value, to); // a value in kelvin for a difference is a difference in kelvin
    if (df === "temperature" && dt === "temperatureDifference")
      throw new Error(`cannot convert ${from} to ${to}: a temperature difference is not an absolute temperature; give delta_K, delta_degC or delta_degF (only K is taken as a difference in kelvin)`);
    if (df === "temperatureDifference" && dt === "temperature")
      throw new Error(`cannot convert ${from} to ${to}: an absolute temperature is not a temperature difference; give degC, K or degF`);
    throw new Error(`cannot convert ${from} to ${to}: different dimensions`);
  }
  return fromCanonical(toCanonical(value, from), to);
}
