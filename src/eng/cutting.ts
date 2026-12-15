// Cutting model of a CNC router: surface speed, feed, chip thickness, removal rate, cutting power and force, spindle
// power and torque, tool deflection and vacuum hold-down. Pure functions; no material or shop values: every number a
// material or a machine supplies (kc, kc1, mc, the spindle rating, friction, vacuum) is an argument.
// Units: mm, rev/min, mm/min, mm^3/min, N, N/mm^2, kW, N.m, kPa, m/min (surface speed), mm^2 (areas).
// Grade V1 (self-consistent): the formulas are the textbook ones, checked against hand-derived values only.

const fail = (name: string, rule: string, got: number): never => {
  throw new Error(`${name} must be ${rule} (got ${got})`);
};
/** A finite number greater than zero. */
const positive = (x: number, name: string): number => (Number.isFinite(x) && x > 0 ? x : fail(name, "a finite number greater than 0", x));
/** A finite number, at least `min`. */
const atLeast = (x: number, name: string, min: number): number => (Number.isFinite(x) && x >= min ? x : fail(name, `a finite number of at least ${min}`, x));
/** A whole number of at least one (a count of flutes). */
const wholeCount = (x: number, name: string): number => (Number.isInteger(x) && x >= 1 ? x : fail(name, "a whole number of at least 1", x));
const efficiencyOf = (x: number): number => (Number.isFinite(x) && x > 0 && x <= 1 ? x : fail("efficiency", "a finite number above 0 and at most 1", x));
/** ae / D, with the rule that the radial engagement lies in (0, D]. */
function engagement(ae: number, D: number): number {
  positive(D, "tool diameter D");
  positive(ae, "radial engagement ae");
  if (ae > D) throw new Error(`radial engagement ae must not exceed the tool diameter D (got ae = ${ae}, D = ${D})`);
  return ae / D;
}

/** Surface (cutting) speed Vc = pi D n / 1000. D in mm and n in rev/min give m/min. */
export function cuttingSpeed(D: number, n: number): number {
  return (Math.PI * positive(D, "tool diameter D") * positive(n, "spindle speed n")) / 1000;
}

/** Spindle speed in rev/min that gives a wanted surface speed (m/min) on a tool of diameter D (mm): n = 1000 Vc / (pi D). */
export function speedForSurfaceSpeed(Vc: number, D: number): number {
  return (1000 * positive(Vc, "surface speed Vc")) / (Math.PI * positive(D, "tool diameter D"));
}

/** Feed rate vf = fz z n. Feed per tooth in mm, flutes z (whole number), speed in rev/min give mm/min. */
export function feedRate(fz: number, z: number, n: number): number {
  return positive(fz, "feed per tooth fz") * wholeCount(z, "flute count z") * positive(n, "spindle speed n");
}

/**
 * Largest chip thickness of a milling cutter: fz when the radial engagement is at least half the diameter,
 * otherwise 2 fz sqrt((ae/D)(1 - ae/D)) (chip thinning). ae is refused above D.
 */
export function maxChipThickness(fz: number, ae: number, D: number): number {
  positive(fz, "feed per tooth fz");
  const x = engagement(ae, D);
  return x >= 0.5 ? fz : 2 * fz * Math.sqrt(x * (1 - x));
}

/** Feed per tooth that keeps a wanted largest chip thickness h at radial engagement ae: the inverse of maxChipThickness (chip thinning compensation). */
export function feedPerToothForChipThickness(h: number, ae: number, D: number): number {
  positive(h, "wanted chip thickness h");
  const x = engagement(ae, D);
  return x >= 0.5 ? h : h / (2 * Math.sqrt(x * (1 - x)));
}

/**
 * Mean chip thickness over the engagement arc: fz (1 - cos phi) / phi, with cos phi = 1 - 2 ae/D and phi in radians.
 * 1 - cos phi = 2 ae/D and phi = 2 asin(sqrt(ae/D)); a full slot (ae = D, phi = pi) gives 2 fz / pi. ae is refused above D.
 */
export function meanChipThickness(fz: number, ae: number, D: number): number {
  positive(fz, "feed per tooth fz");
  const x = engagement(ae, D);
  const phi = 2 * Math.asin(Math.sqrt(x));
  return (fz * 2 * x) / phi;
}

/** Removal rate Q = ae ap vf. Engagements in mm and feed rate in mm/min give mm^3/min. */
export function removalRate(ae: number, ap: number, vf: number): number {
  return positive(ae, "radial engagement ae") * positive(ap, "axial engagement ap") * positive(vf, "feed rate vf");
}

/** Specific cutting force kc = kc1 h^(-mc), with the chip thickness h in mm (kc1 is the value at h = 1 mm). N/mm^2. */
export function specificCuttingForce(kc1: number, mc: number, h: number): number {
  return positive(kc1, "specific cutting force at 1 mm kc1") * positive(h, "chip thickness h") ** -atLeast(mc, "chip-thickness exponent mc", 0);
}

/** Cutting power Pc = kc Q / 60e6. kc in N/mm^2 and Q in mm^3/min give kW. */
export function cuttingPower(kc: number, Q: number): number {
  return (positive(kc, "specific cutting force kc") * positive(Q, "removal rate Q")) / 60e6;
}

/** Spindle power needed = cutting power / efficiency, 0 < efficiency <= 1. kW. */
export function spindlePowerNeeded(cuttingPowerKw: number, efficiency: number): number {
  return positive(cuttingPowerKw, "cutting power") / efficiencyOf(efficiency);
}

/**
 * Power available at speed n from an inverter-driven spindle with constant torque up to its rated speed:
 * P = P_rated n / n_rated. Above the rated speed the model does not hold and the call is refused.
 */
export function spindlePowerAvailable(ratedPowerKw: number, n: number, ratedSpeedRpm: number): number {
  positive(ratedPowerKw, "rated power P_rated");
  positive(ratedSpeedRpm, "rated speed n_rated");
  positive(n, "spindle speed n");
  if (n > ratedSpeedRpm) throw new Error(`spindle speed n must not exceed the rated speed n_rated, the largest speed of this constant-torque model (got n = ${n}, n_rated = ${ratedSpeedRpm})`);
  return (ratedPowerKw * n) / ratedSpeedRpm;
}

/** Torque T = 60000 P / (2 pi n) = 30000 P / (pi n). P in kW and n in rev/min give N.m. (The handbook constant 9549 is 60000 / (2 pi) = 9549.2966 rounded.) */
export function spindleTorque(powerKw: number, n: number): number {
  return (30000 * positive(powerKw, "power P")) / (Math.PI * positive(n, "spindle speed n"));
}

/** Tangential cutting force Ft = 60000 Pc / Vc. Pc in kW and Vc in m/min give N. */
export function tangentialForce(cuttingPowerKw: number, Vc: number): number {
  return (60000 * positive(cuttingPowerKw, "cutting power Pc")) / positive(Vc, "surface speed Vc");
}

/**
 * Tip deflection of the tool as an end-loaded cantilever: F L^3 / (3 E I), I = pi d^4 / 64, d = coreRatio D
 * (the fluted part is thinner than the nominal diameter). F in N, L and D in mm, E in N/mm^2 give mm.
 */
export function toolDeflection(force: number, overhang: number, elasticModulus: number, diameter: number, coreRatio = 0.8): number {
  positive(force, "force F");
  positive(overhang, "overhang L");
  positive(elasticModulus, "elastic modulus E");
  positive(diameter, "tool diameter D");
  if (!(Number.isFinite(coreRatio) && coreRatio > 0 && coreRatio <= 1)) fail("core ratio", "a finite number above 0 and at most 1", coreRatio);
  const d = coreRatio * diameter;
  const I = (Math.PI * d ** 4) / 64;
  return (force * overhang ** 3) / (3 * elasticModulus * I);
}

/**
 * Hold-down against sliding: capacity = friction x effective vacuum x sealed area / safety factor, and its ratio to the lateral cutting force.
 * Unit: kPa x mm^2 = 1e3 N/m^2 x 1e-6 m^2 = 1e-3 N, so the product is multiplied by 1e-3 to give N.
 */
export function vacuumSlidingHoldDown(friction: number, effectiveVacuumKpa: number, sealedAreaMm2: number, safetyFactor: number, lateralForce: number): { capacity: number; ratio: number } {
  atLeast(friction, "friction coefficient", 0);
  positive(effectiveVacuumKpa, "effective vacuum");
  positive(sealedAreaMm2, "sealed area");
  atLeast(safetyFactor, "safety factor", 1);
  positive(lateralForce, "lateral force");
  const capacity = (friction * effectiveVacuumKpa * sealedAreaMm2 * 1e-3) / safetyFactor;
  return { capacity, ratio: capacity / lateralForce };
}

/**
 * Hold-down against lifting: capacity = effective vacuum x sealed area / safety factor, and its ratio to the axial pull of an up-cut tool.
 * kPa x mm^2 = 1e-3 N (see vacuumSlidingHoldDown), so the product is multiplied by 1e-3 to give N.
 */
export function vacuumLiftingHoldDown(effectiveVacuumKpa: number, sealedAreaMm2: number, safetyFactor: number, axialPull: number): { capacity: number; ratio: number } {
  positive(effectiveVacuumKpa, "effective vacuum");
  positive(sealedAreaMm2, "sealed area");
  atLeast(safetyFactor, "safety factor", 1);
  positive(axialPull, "axial pull");
  const capacity = (effectiveVacuumKpa * sealedAreaMm2 * 1e-3) / safetyFactor;
  return { capacity, ratio: capacity / axialPull };
}

export interface MillingCutInput {
  /** Tool diameter, mm. */
  D: number;
  /** Flutes. */
  z: number;
  /** Spindle speed, rev/min. */
  n: number;
  /** Feed per tooth, mm. */
  fz: number;
  /** Radial engagement, mm. */
  ae: number;
  /** Axial engagement, mm. */
  ap: number;
  /** Specific cutting force, N/mm^2: give this, or kc1 and mc together. */
  kc?: number;
  kc1?: number;
  mc?: number;
  /** Spindle efficiency, 0 < efficiency <= 1. */
  efficiency: number;
  /** Spindle rating (kW and rev/min): give both or neither. */
  ratedPowerKw?: number;
  ratedSpeedRpm?: number;
}

/**
 * One cut, from the functions above. With kc1 and mc the specific cutting force is taken at the mean chip thickness
 * (the usual convention of a force law written in the mean chip thickness). Power available and its ratio to the power
 * needed are null when the spindle rating is not given. Holds no formula of its own.
 */
export function millingCut(a: MillingCutInput): {
  surfaceSpeed: number; feedRate: number; maxChipThickness: number; meanChipThickness: number; removalRate: number; specificCuttingForce: number;
  cuttingPower: number; spindlePowerNeeded: number; tangentialForce: number; toolTorque: number; powerAvailable: number | null; availableToNeededRatio: number | null;
} {
  const hasKc = a.kc !== undefined;
  const hasLaw = a.kc1 !== undefined || a.mc !== undefined;
  if (hasKc === hasLaw) throw new Error("give exactly one of kc, or kc1 together with mc (got " + (hasKc ? "both kc and kc1/mc" : "neither") + ")");
  if (hasLaw && (a.kc1 === undefined || a.mc === undefined)) throw new Error("kc1 and mc must be given together");
  if ((a.ratedPowerKw === undefined) !== (a.ratedSpeedRpm === undefined)) throw new Error("ratedPowerKw and ratedSpeedRpm must be given together or not at all");
  const Vc = cuttingSpeed(a.D, a.n);
  const vf = feedRate(a.fz, a.z, a.n);
  const hMax = maxChipThickness(a.fz, a.ae, a.D);
  const hMean = meanChipThickness(a.fz, a.ae, a.D);
  const Q = removalRate(a.ae, a.ap, vf);
  const kc = hasKc ? positive(a.kc as number, "specific cutting force kc") : specificCuttingForce(a.kc1 as number, a.mc as number, hMean);
  const Pc = cuttingPower(kc, Q);
  const Pn = spindlePowerNeeded(Pc, a.efficiency);
  const Ft = tangentialForce(Pc, Vc);
  const T = spindleTorque(Pc, a.n);
  const Pa = a.ratedPowerKw === undefined ? null : spindlePowerAvailable(a.ratedPowerKw, a.n, a.ratedSpeedRpm as number);
  return {
    surfaceSpeed: Vc, feedRate: vf, maxChipThickness: hMax, meanChipThickness: hMean, removalRate: Q, specificCuttingForce: kc,
    cuttingPower: Pc, spindlePowerNeeded: Pn, tangentialForce: Ft, toolTorque: T, powerAvailable: Pa, availableToNeededRatio: Pa === null ? null : Pa / Pn,
  };
}
