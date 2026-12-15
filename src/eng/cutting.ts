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
/** A radial engagement this much (relative) above the diameter is a rounding error of the caller's arithmetic (0.1 x 3 x 20 = 6.000000000000001) and is taken as ae = D. */
const ENGAGEMENT_ROUNDING = 1e-9;
/** ae / D, with the rule that the radial engagement lies in (0, D] (a rounding error above D is taken as D). */
function engagement(ae: number, D: number): number {
  positive(D, "tool diameter D");
  positive(ae, "radial engagement ae");
  if (ae > D * (1 + ENGAGEMENT_ROUNDING)) throw new Error(`radial engagement ae must not exceed the tool diameter D (got ae = ${ae}, D = ${D})`);
  return Math.min(ae / D, 1);
}

/**
 * Largest relative size of the first term the chip formula h = fz sin(phi) neglects that the two chip-thickness functions accept: above it the
 * first-order chip-thinning formula has broken down (the tooth paths are no longer close to circles of the cutter) and the call is refused.
 */
export const CHIP_FORMULA_NEGLECTED_LIMIT = 0.25;

/**
 * Largest feed per revolution, relative to the tool diameter, at which the chip formula is used: q = z fz / D at most this. The tooth path departs
 * from a circle in proportion to q (it is pi times the ratio of feed speed to surface speed); the stated accuracy was taken from exact tooth paths for q up to it.
 */
export const CHIP_FORMULA_FEED_PER_REV_LIMIT = 0.2;
/** The same limit for the functions that do not know the flutes: they take two flutes at most, so fz at most this fraction of D (more flutes: the reader checks z fz). */
export const CHIP_FORMULA_FEED_PER_TOOTH_LIMIT = CHIP_FORMULA_FEED_PER_REV_LIMIT / 2;
/** Flutes (1 to this) over which the stated accuracy of the chip formula was taken. */
export const CHIP_FORMULA_TESTED_FLUTES = 8;
/**
 * How far the exact (trochoidal) largest chip can lie from the formula's, over the whole accepted domain (1 to CHIP_FORMULA_TESTED_FLUTES flutes, q up
 * to the limit, ae/D from the thinnest accepted cut to 1): `larger`, the exact chip exceeds the formula's by at most this fraction; `smaller`, it falls
 * short by at most k x neglected term + y (fractions). Fitted to the worst case of the exact model of tests/cutting.test.ts: the test asserts them at every
 * grid point, and the summaries of the catalog entries print these same numbers.
 */
export const CHIP_FORMULA_ACCURACY = {
  up: { larger: 0.0035, smaller: { k: 1.8, y: 0.03 } },
  climb: { larger: 0.03, smaller: { k: 1.2, y: 0 } },
} as const;
const percent = (f: number): string => `${Math.round(f * 1e4) / 100}%`;
/** The sentence of the summaries on the accuracy of the chip formula, printed from CHIP_FORMULA_ACCURACY. */
export function chipFormulaAccuracyText(): string {
  const a = CHIP_FORMULA_ACCURACY;
  const lower = (m: { k: number; y: number }) => `${m.k} x neglected${m.y > 0 ? ` + ${percent(m.y)}` : ""}`;
  return `Against exact tooth paths (tested: 1 to ${CHIP_FORMULA_TESTED_FLUTES} flutes, z fz up to ${CHIP_FORMULA_FEED_PER_REV_LIMIT} D) the true largest chip is larger by at most ${percent(a.up.larger)} (up milling) or ${percent(a.climb.larger)} (climb), and smaller by at most ${lower(a.up.smaller)} (up) or ${lower(a.climb.smaller)} (climb)`;
}

/**
 * First term neglected by the largest-chip formula h = fz sin(phi), relative to its value, for the cut against one side of the cutter:
 * (fz / D) cos^2(phi) / sin(phi) at the angle of the largest chip, with sin(phi) = 2 sqrt(x (1 - x)), cos(phi) = 1 - 2x, x = ae/D.
 * Zero when ae >= D/2 (the largest chip is then fz at 90 degrees). Returns a number, never refuses for its size.
 */
export function chipThinningNeglectedTerm(fz: number, ae: number, D: number): number {
  positive(fz, "feed per tooth fz");
  return neglectedTerm(fz, engagement(ae, D), D);
}
function neglectedTerm(fz: number, x: number, D: number): number {
  if (x >= 0.5) return 0;
  const sin = 2 * Math.sqrt(x * (1 - x));
  const cos = 1 - 2 * x;
  return ((fz / D) * cos * cos) / sin;
}
/** The chip-thinning factor s of a cut, h = fz s: 1 for ae/D = x >= 1/2, otherwise 2 sqrt(x (1 - x)). */
function thinningFactor(x: number): number {
  return x >= 0.5 ? 1 : 2 * Math.sqrt(x * (1 - x));
}
/** A feed per revolution (z fz, mm) this much (relative) above the limit is a rounding error of the caller's arithmetic and is accepted. */
const FEED_ROUNDING = 1e-9;
function feedPerRevAbove(perRev: number, D: number): boolean {
  return perRev > CHIP_FORMULA_FEED_PER_REV_LIMIT * D * (1 + FEED_ROUNDING);
}
function refuseIfFeedPerRevTooLarge(perRev: number, D: number): void {
  if (feedPerRevAbove(perRev, D))
    throw new Error(
      `the feed per revolution z fz = ${perRev} mm is more than a fifth of the tool diameter D = ${D} mm (z fz / D = ${perRev / D}, limit ${CHIP_FORMULA_FEED_PER_REV_LIMIT}): the tooth path is far from a circle, so the chip formula is not tested there`,
    );
}
function refuseIfFeedPerToothTooLarge(fz: number, D: number): void {
  if (fz > CHIP_FORMULA_FEED_PER_TOOTH_LIMIT * D * (1 + FEED_ROUNDING))
    throw new Error(
      `the feed per tooth fz = ${fz} mm is more than a tenth of the tool diameter D = ${D} mm (fz / D = ${fz / D}): with two flutes the feed per revolution is then more than a fifth of the diameter, the tooth path is far from a circle and the chip formula is not tested there`,
    );
}
function refuseIfBroken(fz: number, x: number, D: number): void {
  const t = neglectedTerm(fz, x, D);
  if (t > CHIP_FORMULA_NEGLECTED_LIMIT)
    throw new Error(
      `the first-order chip-thinning formula has broken down: at feed per tooth fz = ${fz} mm, tool diameter D = ${D} mm and ae/D = ${x} the neglected term is ${t} of the chip thickness, above the limit ${CHIP_FORMULA_NEGLECTED_LIMIT}; the formula overstates the chip there (a force from it would be on the safe side, a check for rubbing would not)`,
    );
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
 * otherwise 2 fz sqrt((ae/D)(1 - ae/D)) (chip thinning). ae is refused above D. The cut lies against one side of the cutter. The call is
 * refused when the first neglected term of the formula (chipThinningNeglectedTerm) exceeds CHIP_FORMULA_NEGLECTED_LIMIT, and when fz is more than
 * CHIP_FORMULA_FEED_PER_TOOTH_LIMIT D (the flutes are not known: two at most, so that z fz stays within CHIP_FORMULA_FEED_PER_REV_LIMIT D; with more flutes the reader checks z fz).
 */
export function maxChipThickness(fz: number, ae: number, D: number): number {
  positive(fz, "feed per tooth fz");
  const x = engagement(ae, D);
  refuseIfBroken(fz, x, D);
  refuseIfFeedPerToothTooLarge(fz, D);
  return fz * thinningFactor(x);
}

/** Feed per tooth that keeps a wanted largest chip thickness h at radial engagement ae: the inverse of maxChipThickness (chip thinning compensation); refused where that feed would break the formula (see CHIP_FORMULA_NEGLECTED_LIMIT) or exceed CHIP_FORMULA_FEED_PER_TOOTH_LIMIT D. */
export function feedPerToothForChipThickness(h: number, ae: number, D: number): number {
  positive(h, "wanted chip thickness h");
  const x = engagement(ae, D);
  const fz = x >= 0.5 ? h : h / (2 * Math.sqrt(x * (1 - x)));
  refuseIfBroken(fz, x, D);
  refuseIfFeedPerToothTooLarge(fz, D);
  return fz;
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
 * P = P_rated n / n_rated. Above the rated speed the model does not hold and the call is refused; so is a speed below the minimum speed, when one is given.
 * With a base speed (below the rated speed): constant torque up to it, P = P_rated n / n_base, and constant power P_rated from the base speed to the rated speed, the top speed.
 */
export function spindlePowerAvailable(ratedPowerKw: number, n: number, ratedSpeedRpm: number, minSpeedRpm?: number, baseSpeedRpm?: number): number {
  positive(ratedPowerKw, "rated power P_rated");
  positive(ratedSpeedRpm, "rated speed n_rated");
  positive(n, "spindle speed n");
  if (baseSpeedRpm !== undefined) {
    positive(baseSpeedRpm, "base speed n_base");
    if (!(baseSpeedRpm < ratedSpeedRpm)) throw new Error(`base speed n_base must be below the rated speed n_rated, the top speed of a spindle with constant power above its base speed (got n_base = ${baseSpeedRpm}, n_rated = ${ratedSpeedRpm})`);
  }
  if (minSpeedRpm !== undefined) {
    positive(minSpeedRpm, "minimum speed n_min");
    if (!(minSpeedRpm < ratedSpeedRpm)) throw new Error(`minimum speed n_min must be below the rated speed n_rated (got n_min = ${minSpeedRpm}, n_rated = ${ratedSpeedRpm})`);
    if (n < minSpeedRpm) throw new Error(`spindle speed n must not be below the spindle's minimum speed n_min: below it the constant-torque model does not hold (cooling and torque fall) (got n = ${n}, n_min = ${minSpeedRpm})`);
  }
  if (n > ratedSpeedRpm) throw new Error(`spindle speed n must not exceed the rated speed n_rated, the largest speed of this model (got n = ${n}, n_rated = ${ratedSpeedRpm})`);
  if (baseSpeedRpm !== undefined) return n <= baseSpeedRpm ? (ratedPowerKw * n) / baseSpeedRpm : ratedPowerKw;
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
 * Tip deflection of the tool as a stepped cantilever with the load at the tip. The fluted length Lf has the core diameter d = coreRatio D
 * (I_f = pi d^4 / 64); the rest, Ls = overhang - Lf + clampAllowance, has the shank diameter (I_s = pi shank^4 / 64). By the unit-load method
 * (M = F (L - x), m = L - x, L = Ls + Lf, deflection = integral of M m / (E I)):
 *   y = F (Ls^3/3 + Lf Ls^2 + Lf^2 Ls) / (E I_s) + F Lf^3 / (3 E I_f).
 * Defaults: the whole overhang fluted (Lf = overhang), no clamp allowance, which is the plain F L^3 / (3 E I_f). F in N, lengths in mm,
 * E in N/mm^2 give mm. clampAllowance is an extra bending length inside the collet (0 = rigid collet).
 */
export function toolDeflection(
  force: number, overhang: number, elasticModulus: number, diameter: number, coreRatio = 0.8, fluteLength?: number, shankDiameter?: number, clampAllowance = 0,
): number {
  positive(force, "force F");
  positive(overhang, "overhang L");
  positive(elasticModulus, "elastic modulus E");
  positive(diameter, "tool diameter D");
  if (!(Number.isFinite(coreRatio) && coreRatio > 0 && coreRatio <= 1)) fail("core ratio", "a finite number above 0 and at most 1", coreRatio);
  const Lf = fluteLength === undefined ? overhang : positive(fluteLength, "flute length Lf");
  if (Lf > overhang) throw new Error(`flute length Lf must not exceed the overhang L (got Lf = ${Lf}, L = ${overhang})`);
  const shank = shankDiameter === undefined ? diameter : positive(shankDiameter, "shank diameter");
  const clamp = atLeast(clampAllowance, "clamp allowance", 0);
  if (clamp > 3 * shank) throw new Error(`clamp allowance must not exceed three times the diameter at the clamp (the shank diameter, or D without one): got ${clamp}, limit ${3 * shank}`);
  const d = coreRatio * diameter;
  const I = (Math.PI * d ** 4) / 64;
  const Ls = overhang - Lf + clamp;
  const Is = (Math.PI * shank ** 4) / 64;
  const shankPart = (force * (Ls ** 3 / 3 + Lf * Ls ** 2 + Lf ** 2 * Ls)) / (elasticModulus * Is);
  return shankPart + (force * Lf ** 3) / (3 * elasticModulus * I);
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
  /** Lowest speed of the constant-torque model (with the rating): a speed below it is refused. */
  minSpeedRpm?: number;
  /** Base speed of a spindle with constant power above it (with the rating; below the rated speed). */
  baseSpeedRpm?: number;
}

/** What was given of kc, kc1 and mc, for the refusal text. */
const givenOf = (a: { kc?: number; kc1?: number; mc?: number }): string => {
  const g = (["kc", "kc1", "mc"] as const).filter((k) => a[k] !== undefined);
  return g.length === 0 ? "neither" : g.length === 1 ? g[0] : `${g.slice(0, -1).join(", ")} and ${g[g.length - 1]}`;
};
/** Exactly one of kc, or kc1 together with mc; returns whether kc was given. */
function checkForceGiven(a: { kc?: number; kc1?: number; mc?: number }): boolean {
  const hasKc = a.kc !== undefined;
  const hasLaw = a.kc1 !== undefined || a.mc !== undefined;
  if (hasKc === hasLaw) throw new Error(`give exactly one of kc, or kc1 together with mc (got ${givenOf(a)})`);
  if (hasLaw && (a.kc1 === undefined || a.mc === undefined)) throw new Error("kc1 and mc must be given together");
  return hasKc;
}

/**
 * One cut, from the functions above (the largest chip is null where the chip formula is not used: neglected term above CHIP_FORMULA_NEGLECTED_LIMIT or z fz above
 * CHIP_FORMULA_FEED_PER_REV_LIMIT D; the rest does not use it). With kc1 and mc the specific cutting force is taken at the mean chip thickness
 * (the usual convention of a force law written in the mean chip thickness). Power available and its ratio to the power
 * needed are null when the spindle rating is not given. Holds no formula of its own.
 */
export function millingCut(a: MillingCutInput): {
  surfaceSpeed: number; feedRate: number; maxChipThickness: number | null; meanChipThickness: number; removalRate: number; specificCuttingForce: number;
  cuttingPower: number; spindlePowerNeeded: number; tangentialForce: number; toolTorque: number; powerAvailable: number | null; availableToNeededRatio: number | null; chipFormulaNeglected: number;
} {
  const hasKc = checkForceGiven(a);
  if ((a.ratedPowerKw === undefined) !== (a.ratedSpeedRpm === undefined)) throw new Error("ratedPowerKw and ratedSpeedRpm must be given together or not at all");
  if (a.minSpeedRpm !== undefined && a.ratedPowerKw === undefined) throw new Error("minSpeedRpm needs the spindle rating (ratedPowerKw and ratedSpeedRpm)");
  if (a.baseSpeedRpm !== undefined && a.ratedPowerKw === undefined) throw new Error("baseSpeedRpm needs the spindle rating (ratedPowerKw and ratedSpeedRpm)");
  const ae = a.ae > a.D && a.ae <= a.D * (1 + ENGAGEMENT_ROUNDING) ? a.D : a.ae;
  const Vc = cuttingSpeed(a.D, a.n);
  const vf = feedRate(a.fz, a.z, a.n);
  // the power, removal rate, mean chip and torque do not use the largest chip: a cut where its formula has broken down still gets them, with a null largest chip
  const neglected = chipThinningNeglectedTerm(a.fz, ae, a.D);
  // the largest chip is null where the formula is not used: the neglected term above its limit, or the feed per revolution above CHIP_FORMULA_FEED_PER_REV_LIMIT D
  const hMax = neglected > CHIP_FORMULA_NEGLECTED_LIMIT || feedPerRevAbove(a.z * a.fz, a.D) ? null : a.fz * thinningFactor(engagement(ae, a.D));
  const hMean = meanChipThickness(a.fz, ae, a.D);
  const Q = removalRate(ae, a.ap, vf);
  const kc = hasKc ? positive(a.kc as number, "specific cutting force kc") : specificCuttingForce(a.kc1 as number, a.mc as number, hMean);
  const Pc = cuttingPower(kc, Q);
  const Pn = spindlePowerNeeded(Pc, a.efficiency);
  const Ft = tangentialForce(Pc, Vc);
  const T = spindleTorque(Pc, a.n);
  const Pa = a.ratedPowerKw === undefined ? null : spindlePowerAvailable(a.ratedPowerKw, a.n, a.ratedSpeedRpm as number, a.minSpeedRpm, a.baseSpeedRpm);
  return {
    surfaceSpeed: Vc, feedRate: vf, maxChipThickness: hMax, meanChipThickness: hMean, removalRate: Q, specificCuttingForce: kc,
    cuttingPower: Pc, spindlePowerNeeded: Pn, tangentialForce: Ft, toolTorque: T, powerAvailable: Pa, availableToNeededRatio: Pa === null ? null : Pa / Pn,
    chipFormulaNeglected: neglected,
  };
}

export interface PeakToothForceInput {
  /** Feed per tooth, mm. */
  fz: number;
  /** Radial engagement, mm (at most D). */
  ae: number;
  /** Tool diameter, mm. */
  D: number;
  /** Axial engagement, mm. */
  ap: number;
  /** Flutes (whole number). */
  z: number;
  /** Specific cutting force, N/mm^2: give this, or kc1 and mc together (then kc is taken at the largest chip thickness). */
  kc?: number;
  kc1?: number;
  mc?: number;
  /** Radial force over tangential force on a tooth, at least 0 (cutting data; no default). */
  forceRatio: number;
  /** Helix angle of the flutes, degrees, 0 <= helix < 90; gives the axial force. */
  helixDeg?: number;
  /**
   * Runout, mm, at least 0: the difference between the largest and the smallest tooth radius, as a dial on the cutting edges shows it. D and ae are those of
   * the least prominent tooth. With one flute, or with teeth all equally proud, there is no such difference and runout has no effect on the chip: the tool
   * then simply cuts oversize, and D is the diameter it really sweeps and ae the depth it really cuts. The most prominent tooth takes min(fz s + runout, z fz s').
   */
  runoutMm?: number;
}

/**
 * Peak force on one tooth: one tooth with a straight cutting edge engaged over the whole axial depth at once (an upper bound for a helical tool,
 * whose edge enters the cut gradually), the cut lying against one side of the cutter. The force on a tooth grows with its chip, so the peak is at
 * the largest chip hMax: tangential = kc(hMax) ap hMax, radial = forceRatio x tangential, resultant = tangential sqrt(1 + forceRatio^2) in the plane
 * across the tool axis. teethInCut = z phi / (2 pi) with phi = 2 asin(sqrt(ae/D)) is the nominal mean number of teeth in the cut, maxTeethInCut the whole
 * number at or above it, and resultantBound = resultant x maxTeethInCut bounds the force on tool and part when several teeth cut at once (they are not
 * all at their peak together and their forces are not parallel). axial = tangential tan(helix), an upper estimate (the chip flowing along the edge lowers
 * the real value), and axialBound = axial x maxTeethInCut are null without the helix angle.
 * Runout e = runoutMm (the difference between the largest and the smallest tooth radius, as a dial on the cutting edges shows it): the nominal diameter D and engagement ae are those of the least prominent tooth;
 * the most prominent tooth stands out by e, so it cuts ae + e deep on the diameter D + 2e. Its chip at angle phi is the smallest of e + fz sin(phi)
 * (against the tooth before it: the radial difference adds in full), z fz sin(phi) (against its own path one revolution earlier) and the stock wall; so
 * hMax = min(fz s + e, z fz s'), s the thinning factor of (ae, D), s' that of (ae + e, D + 2e) (a single flute, or teeth all equally proud, has no difference between teeth and runout has no effect: the tool cuts oversize, and D and ae are what it really sweeps and cuts). maxTeethInCut is taken from the arc
 * of the most prominent tooth; the bounds stay x maxTeethInCut (the other teeth take less). The worst order of teeth is assumed.
 */
export function peakToothForce(a: PeakToothForceInput): {
  tangential: number; radial: number; resultant: number; teethInCut: number; maxTeethInCut: number; resultantBound: number; axial: number | null; axialBound: number | null; chipOfProminentTooth: number;
} {
  const hasKc = checkForceGiven(a);
  positive(a.ap, "axial engagement ap");
  wholeCount(a.z, "flute count z");
  if (a.forceRatio === undefined) throw new Error("forceRatio (radial force over tangential force on a tooth) must be given: it is cutting data and has no default");
  atLeast(a.forceRatio, "force ratio", 0);
  if (a.helixDeg !== undefined && !(Number.isFinite(a.helixDeg) && a.helixDeg >= 0 && a.helixDeg < 90)) fail("helix angle", "a finite number of at least 0 and below 90 degrees", a.helixDeg);
  if (a.runoutMm !== undefined) atLeast(a.runoutMm, "runout", 0);
  positive(a.fz, "feed per tooth fz");
  // with one flute there is no difference between teeth (runout = largest minus smallest tooth radius): no effect
  const e = a.z === 1 ? 0 : (a.runoutMm ?? 0);
  // fz s, s the chip-thinning factor of the cut; the formula is checked at fz (neglected term) and at the feed per revolution z fz (limit; with runout the capped problem is one tooth taking z fz, the same q)
  const xNominal = engagement(a.ae, a.D);
  refuseIfBroken(a.fz, xNominal, a.D);
  refuseIfFeedPerRevTooLarge(a.z * a.fz, a.D);
  const hNominal = a.fz * thinningFactor(xNominal);
  // the most prominent tooth stands out by e: it cuts ae + e deep on the diameter D + 2e
  const xProm = e > 0 ? engagement(a.ae + e, a.D + 2 * e) : engagement(a.ae, a.D);
  let hMax = hNominal;
  if (e > 0) {
    const cap = a.z * a.fz * thinningFactor(xProm);
    hMax = Math.min(hNominal + e, cap);
  }
  const kc = hasKc ? positive(a.kc as number, "specific cutting force kc") : specificCuttingForce(a.kc1 as number, a.mc as number, hMax);
  const tangential = kc * a.ap * hMax;
  const resultant = tangential * Math.sqrt(1 + a.forceRatio ** 2);
  const teethOf = (x: number) => (a.z * 2 * Math.asin(Math.sqrt(x))) / (2 * Math.PI);
  const teethInCut = teethOf(engagement(a.ae, a.D));
  const maxTeethInCut = Math.max(1, Math.ceil(teethOf(xProm) - 1e-9));
  const axial = a.helixDeg === undefined ? null : tangential * Math.tan((a.helixDeg * Math.PI) / 180);
  return {
    tangential, radial: a.forceRatio * tangential, resultant, teethInCut, maxTeethInCut, resultantBound: resultant * maxTeethInCut,
    axial, axialBound: axial === null ? null : axial * maxTeethInCut, chipOfProminentTooth: hMax,
  };
}
