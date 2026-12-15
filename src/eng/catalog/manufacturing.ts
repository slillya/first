// Catalog entries for the cutting model of a CNC router (src/eng/cutting.ts). Units: mm, rev/min (rpm), mm/min, m/min,
// mm^3/min, N, N/mm^2, kW, N.m, kPa. No material or shop values are held here: every one is an argument.
// Grade of everything in this file: V1 (self-consistent), checked against hand-derived values only.
import {
  cuttingPower, feedPerToothForChipThickness, feedRate, maxChipThickness, meanChipThickness, millingCut, removalRate, specificCuttingForce, speedForSurfaceSpeed,
  spindlePowerAvailable, spindlePowerNeeded, spindleTorque, cuttingSpeed, tangentialForce, toolDeflection, vacuumLiftingHoldDown, vacuumSlidingHoldDown,
} from "../cutting";
import { num, options, record, res, scalar, type CalcDef } from "./types";

const PLAN = "plan section 8.2 test vector, derived by hand from the stated formulas";
const HAND = (what: string) => `derived by hand: ${what}`;

export const MANUFACTURING_CALCS: CalcDef[] = [
  {
    id: "cutting.cuttingSpeed",
    title: "Surface speed of a milling cutter",
    summary: "Vc = pi D n / 1000: the speed of the cutting edge at the tool diameter, in m/min, from the diameter in mm and the spindle speed in rev/min.",
    domain: "cutting",
    args: { D: num("mm", "Tool diameter"), n: num("rpm", "Spindle speed") },
    results: { value: res("m/min", "Surface speed") },
    run: scalar(cuttingSpeed, ["D", "n"]),
    // pi x 6 x 18000 / 1000 = 108 pi = 339.2920 m/min
    example: { args: { D: 6, n: 18000 }, expect: { value: 339.2920065877 }, tolerance: 1e-9, origin: `${PLAN} (aluminium slot, Vc 339.29 m/min): 108 pi` },
    properties: [
      { kind: "power", arg: "D", exponent: 1, statement: "surface speed is proportional to the tool diameter" },
      { kind: "power", arg: "n", exponent: 1, statement: "surface speed is proportional to the spindle speed" },
    ],
    keyed: "none",
  },
  {
    id: "cutting.speedForSurfaceSpeed",
    title: "Spindle speed for a wanted surface speed",
    summary: "n = 1000 Vc / (pi D): the spindle speed in rev/min that gives a wanted surface speed in m/min on a tool of diameter D; the inverse of the surface speed.",
    domain: "cutting",
    args: { Vc: num("m/min", "Wanted surface speed"), D: num("mm", "Tool diameter") },
    results: { value: res("rpm", "Spindle speed") },
    run: scalar(speedForSurfaceSpeed, ["Vc", "D"]),
    // 1000 x 280 / (pi x 12) = 70000 / (3 pi) = 7427.2307 rev/min
    example: { args: { Vc: 280, D: 12 }, expect: { value: 7427.230677621783 }, tolerance: 1e-9, origin: HAND("280000 / (12 pi) = 7427.2307 rev/min") },
    properties: [
      { kind: "power", arg: "Vc", exponent: 1, statement: "speed is proportional to the wanted surface speed" },
      { kind: "power", arg: "D", exponent: -1, statement: "speed is inversely proportional to the tool diameter" },
    ],
    keyed: "none",
  },
  {
    id: "cutting.feedRate",
    title: "Feed rate from feed per tooth",
    summary: "vf = fz z n: the table feed rate in mm/min from the feed per tooth in mm, the number of flutes and the spindle speed in rev/min.",
    domain: "cutting",
    args: { fz: num("mm", "Feed per tooth"), z: num("count", "Number of flutes"), n: num("rpm", "Spindle speed") },
    results: { value: res("mm/min", "Feed rate") },
    run: scalar(feedRate, ["fz", "z", "n"]),
    example: { args: { fz: 0.03, z: 2, n: 18000 }, expect: { value: 1080 }, tolerance: 1e-9, origin: `${PLAN} (aluminium slot, vf 1080 mm/min): 0.03 x 2 x 18000` },
    properties: [
      { kind: "power", arg: "fz", exponent: 1, statement: "feed rate is proportional to the feed per tooth" },
      { kind: "power", arg: "z", exponent: 1, statement: "feed rate is proportional to the number of flutes" },
      { kind: "power", arg: "n", exponent: 1, statement: "feed rate is proportional to the spindle speed" },
    ],
    keyed: "none",
  },
  {
    id: "cutting.maxChipThickness",
    title: "Largest chip thickness (chip thinning)",
    summary: "h = fz when the radial engagement ae is at least half the diameter D, otherwise h = 2 fz sqrt((ae/D)(1 - ae/D)): a narrow cut makes thinner chips than the feed per tooth. ae above D is refused.",
    domain: "cutting",
    args: { fz: num("mm", "Feed per tooth"), ae: num("mm", "Radial engagement (width of cut)"), D: num("mm", "Tool diameter") },
    results: { value: res("mm", "Largest chip thickness") },
    run: scalar(maxChipThickness, ["fz", "ae", "D"]),
    // ae/D = 3/16: 2 x 0.1 x sqrt(3/16 x 13/16) = 0.2 sqrt(39) / 16 = 0.0125 sqrt(39) = 0.078062 mm
    example: { args: { fz: 0.1, ae: 1.5, D: 8 }, expect: { value: 0.07806247497998 }, tolerance: 1e-9, origin: HAND("2 x 0.1 x sqrt((3/16)(13/16)) = 0.0125 sqrt(39) = 0.078062 mm") },
    properties: [{ kind: "power", arg: "fz", exponent: 1, statement: "chip thickness is proportional to the feed per tooth" }],
    keyed: "none",
  },
  {
    id: "cutting.feedPerToothForChipThickness",
    title: "Feed per tooth that keeps a wanted chip thickness (chip thinning compensation)",
    summary: "fz = h when ae >= D/2, otherwise fz = h / (2 sqrt((ae/D)(1 - ae/D))): the feed per tooth that gives the wanted largest chip thickness h at radial engagement ae; the inverse of the largest chip thickness.",
    domain: "cutting",
    args: { h: num("mm", "Wanted largest chip thickness"), ae: num("mm", "Radial engagement (width of cut)"), D: num("mm", "Tool diameter") },
    results: { value: res("mm", "Feed per tooth") },
    run: scalar(feedPerToothForChipThickness, ["h", "ae", "D"]),
    // 0.05 / (2 sqrt(39/256)) = 0.05 x 16 / (2 sqrt 39) = 0.4 / sqrt(39) = 0.064051 mm
    example: { args: { h: 0.05, ae: 1.5, D: 8 }, expect: { value: 0.06405126152203 }, tolerance: 1e-9, origin: HAND("0.05 / (2 sqrt(39/256)) = 0.4 / sqrt(39) = 0.064051 mm") },
    properties: [{ kind: "power", arg: "h", exponent: 1, statement: "feed per tooth is proportional to the wanted chip thickness" }],
    keyed: "none",
  },
  {
    id: "cutting.meanChipThickness",
    title: "Mean chip thickness over the engagement arc",
    summary: "h_m = fz (1 - cos phi) / phi with cos phi = 1 - 2 ae/D and phi in radians; a full slot (ae = D) gives 2 fz / pi. ae above D is refused.",
    domain: "cutting",
    args: { fz: num("mm", "Feed per tooth"), ae: num("mm", "Radial engagement (width of cut)"), D: num("mm", "Tool diameter") },
    results: { value: res("mm", "Mean chip thickness") },
    run: scalar(meanChipThickness, ["fz", "ae", "D"]),
    // ae/D = 3/8: cos phi = 1 - 3/4 = 1/4, 1 - cos phi = 3/4, phi = acos(1/4) = 1.318116; h_m = 0.1 x 0.75 / 1.318116 = 0.056899 mm
    example: { args: { fz: 0.1, ae: 3, D: 8 }, expect: { value: 0.05689938967663 }, tolerance: 1e-9, origin: HAND("cos phi = 1/4, phi = acos(1/4) = 1.318116: 0.1 x 0.75 / 1.318116 = 0.056899 mm") },
    properties: [{ kind: "power", arg: "fz", exponent: 1, statement: "mean chip thickness is proportional to the feed per tooth" }],
    keyed: "none",
  },
  {
    id: "cutting.removalRate",
    title: "Material removal rate",
    summary: "Q = ae ap vf: radial engagement times axial engagement times feed rate, in mm^3/min.",
    domain: "cutting",
    args: { ae: num("mm", "Radial engagement (width of cut)"), ap: num("mm", "Axial engagement (depth of cut)"), vf: num("mm/min", "Feed rate") },
    results: { value: res("mm3/min", "Removal rate") },
    run: scalar(removalRate, ["ae", "ap", "vf"]),
    example: { args: { ae: 6, ap: 2, vf: 1080 }, expect: { value: 12960 }, tolerance: 1e-9, origin: `${PLAN} (aluminium slot, Q 12,960 mm^3/min): 6 x 2 x 1080` },
    properties: [
      { kind: "power", arg: "ae", exponent: 1, statement: "removal rate is proportional to the radial engagement" },
      { kind: "power", arg: "ap", exponent: 1, statement: "removal rate is proportional to the axial engagement" },
      { kind: "power", arg: "vf", exponent: 1, statement: "removal rate is proportional to the feed rate" },
    ],
    keyed: "none",
  },
  {
    id: "cutting.specificCuttingForce",
    title: "Specific cutting force from the chip thickness",
    summary: "kc = kc1 h^(-mc): the specific cutting force rises as the chip gets thinner; kc1 is its value at h = 1 mm and mc the exponent (0 to 1). The chip thickness is taken in mm. Both are material data supplied by the caller.",
    domain: "cutting",
    args: { kc1: num("N/mm2", "Specific cutting force at a chip thickness of 1 mm"), mc: num("1", "Chip-thickness exponent"), h: num("mm", "Chip thickness") },
    results: { value: res("N/mm2", "Specific cutting force kc") },
    run: scalar(specificCuttingForce, ["kc1", "mc", "h"]),
    // h = 1/16 mm: (1/16)^(-1/4) = 16^(1/4) = 2, so kc = 2 x 2000 = 4000 N/mm^2
    example: { args: { kc1: 2000, mc: 0.25, h: 0.0625 }, expect: { value: 4000 }, tolerance: 1e-9, origin: HAND("(1/16)^(-1/4) = 2, so 2000 x 2 = 4000 N/mm^2") },
    properties: [
      { kind: "power", arg: "kc1", exponent: 1, statement: "kc is proportional to kc1" },
      { kind: "decreasing", arg: "h", statement: "for a positive exponent kc falls as the chip thickness grows" },
    ],
    scaling: { kind: "exempt", why: "empirical", reason: "kc1 is the value at a chip thickness of 1 mm, so h enters as h/(1 mm) raised to a fractional power: the law is not homogeneous in the length scale" },
    keyed: "none",
  },
  {
    id: "cutting.cuttingPower",
    title: "Cutting power from the removal rate",
    summary: "Pc = kc Q / 60e6: the power in kW taken by the cut, from the specific cutting force in N/mm^2 and the removal rate in mm^3/min.",
    domain: "cutting",
    args: { kc: num("N/mm2", "Specific cutting force"), Q: num("mm3/min", "Removal rate") },
    results: { value: res("kW", "Cutting power") },
    run: scalar(cuttingPower, ["kc", "Q"]),
    example: { args: { kc: 1000, Q: 12960 }, expect: { value: 0.216 }, tolerance: 1e-9, origin: `${PLAN} (aluminium slot, Pc 0.216 kW): 1000 x 12960 / 60e6` },
    properties: [
      { kind: "power", arg: "kc", exponent: 1, statement: "cutting power is proportional to the specific cutting force" },
      { kind: "power", arg: "Q", exponent: 1, statement: "cutting power is proportional to the removal rate" },
    ],
    keyed: "none",
  },
  {
    id: "cutting.spindlePowerNeeded",
    title: "Spindle power needed for a cut",
    summary: "Pc / efficiency, with 0 < efficiency <= 1: the power the spindle has to deliver so that the cut receives the cutting power.",
    domain: "cutting",
    args: { cuttingPowerKw: num("kW", "Cutting power"), efficiency: num("1", "Efficiency of the spindle and drive") },
    results: { value: res("kW", "Spindle power needed") },
    run: scalar(spindlePowerNeeded, ["cuttingPowerKw", "efficiency"]),
    example: { args: { cuttingPowerKw: 0.216, efficiency: 0.8 }, expect: { value: 0.27 }, tolerance: 1e-9, origin: HAND("0.216 / 0.8 = 0.27 kW") },
    properties: [
      { kind: "power", arg: "cuttingPowerKw", exponent: 1, statement: "spindle power needed is proportional to the cutting power" },
      { kind: "power", arg: "efficiency", exponent: -1, statement: "spindle power needed is inversely proportional to the efficiency", over: [0.5, 1.2] },
    ],
    keyed: "none",
  },
  {
    id: "cutting.spindlePowerAvailable",
    title: "Spindle power available at a speed (constant torque below rated speed)",
    summary: "P = P_rated n / n_rated for an inverter-driven spindle that holds constant torque up to its rated speed. A speed above the rated speed is refused: the model stops there.",
    domain: "cutting",
    args: { ratedPowerKw: num("kW", "Rated power"), n: num("rpm", "Spindle speed, at most the rated speed"), ratedSpeedRpm: num("rpm", "Rated speed (the largest speed of this model)") },
    results: { value: res("kW", "Power available at n") },
    run: scalar(spindlePowerAvailable, ["ratedPowerKw", "n", "ratedSpeedRpm"]),
    example: { args: { ratedPowerKw: 2.2, n: 18000, ratedSpeedRpm: 24000 }, expect: { value: 1.65 }, tolerance: 1e-9, origin: `${PLAN} (1.65 kW available at 18,000 rev/min): 2.2 x 18000 / 24000` },
    properties: [
      { kind: "power", arg: "ratedPowerKw", exponent: 1, statement: "power available is proportional to the rated power" },
      { kind: "power", arg: "n", exponent: 1, statement: "power available is proportional to the speed", over: [0.5, 1.3] },
    ],
    keyed: "none",
  },
  {
    id: "cutting.spindleTorque",
    title: "Torque from power and speed",
    summary: "T = 30000 P / (pi n): torque in N.m from a power in kW and a speed in rev/min; the handbook constant 9549 is this value rounded.",
    domain: "cutting",
    args: { powerKw: num("kW", "Power"), n: num("rpm", "Spindle speed") },
    results: { value: res("N.m", "Torque") },
    run: scalar(spindleTorque, ["powerKw", "n"]),
    // 30000 x 2.2 / (pi x 24000) = 2.75 / pi = 0.8753521870 N.m (the plan's 0.8753 used the rounded constant 9549)
    example: { args: { powerKw: 2.2, n: 24000 }, expect: { value: 0.8753521870054244 }, tolerance: 1e-9, origin: `${PLAN} (rated torque of the 2.2 kW, 24,000 rev/min spindle, 0.875 N.m): 30000 x 2.2 / (pi x 24000)` },
    properties: [
      { kind: "power", arg: "powerKw", exponent: 1, statement: "torque is proportional to the power" },
      { kind: "power", arg: "n", exponent: -1, statement: "torque is inversely proportional to the speed" },
    ],
    keyed: "none",
  },
  {
    id: "cutting.tangentialForce",
    title: "Tangential cutting force",
    summary: "Ft = 60000 Pc / Vc: the force at the cutting edge in N from the cutting power in kW and the surface speed in m/min.",
    domain: "cutting",
    args: { cuttingPowerKw: num("kW", "Cutting power"), Vc: num("m/min", "Surface speed") },
    results: { value: res("N", "Tangential force") },
    run: scalar(tangentialForce, ["cuttingPowerKw", "Vc"]),
    // 60000 x 0.216 / 339.2920066 = 38.1972 N
    example: { args: { cuttingPowerKw: 0.216, Vc: 339.29200658769764 }, expect: { value: 38.1971863421 }, tolerance: 1e-9, origin: `${PLAN} (aluminium slot, Ft 38.20 N): 60000 x 0.216 / 339.292` },
    properties: [
      { kind: "power", arg: "cuttingPowerKw", exponent: 1, statement: "force is proportional to the cutting power" },
      { kind: "power", arg: "Vc", exponent: -1, statement: "force is inversely proportional to the surface speed" },
    ],
    keyed: "none",
  },
  {
    id: "cutting.toolDeflection",
    title: "Tool deflection as an end-loaded cantilever",
    summary: "F L^3 / (3 E I) with I = pi d^4 / 64 and d = coreRatio x D (default 0.8: the fluted part is thinner than the nominal diameter). F in N, lengths in mm, E in N/mm^2 give mm; the load is taken at the tip and the shank as rigid at the collet.",
    domain: "cutting",
    args: {
      force: num("N", "Force at the tip"), overhang: num("mm", "Overhang from the collet to the tip"), elasticModulus: num("N/mm2", "Elastic modulus of the tool"),
      diameter: num("mm", "Nominal tool diameter D"), coreRatio: num("1", "Core diameter over nominal diameter, default 0.8", { optional: true }),
    },
    results: { value: res("mm", "Tip deflection") },
    run: scalar(toolDeflection, ["force", "overhang", "elasticModulus", "diameter", "coreRatio"]),
    // d = 4.8 mm, I = pi 4.8^4 / 64 = 26.0576 mm^4; 38.19719 x 25^3 / (3 x 600000 x 26.0576) = 0.012725 mm
    example: {
      args: { force: 38.1971863421, overhang: 25, elasticModulus: 600000, diameter: 6, coreRatio: 0.8 }, expect: { value: 0.0127245973 }, tolerance: 1e-6,
      origin: `${PLAN} (aluminium slot, deflection 0.01272 mm at L 25 mm, E 600,000 N/mm^2, core ratio 0.8)`,
    },
    properties: [
      { kind: "power", arg: "force", exponent: 1, statement: "deflection is proportional to the force" },
      { kind: "power", arg: "overhang", exponent: 3, statement: "deflection is proportional to the cube of the overhang" },
      { kind: "power", arg: "elasticModulus", exponent: -1, statement: "deflection is inversely proportional to the elastic modulus" },
      { kind: "power", arg: "diameter", exponent: -4, statement: "deflection is proportional to the diameter to the power -4 (at a fixed core ratio)" },
    ],
    keyed: "none",
  },
  {
    id: "cutting.vacuumSlidingHoldDown",
    title: "Vacuum hold-down against sliding",
    summary: "capacity = friction x effective vacuum x sealed area / safety factor, in N (kPa x mm^2 = 1e-3 N), and its ratio to the lateral cutting force; the part holds while the ratio is at least 1. The effective vacuum is a measured value, not the pump rating.",
    domain: "cutting",
    args: {
      friction: num("1", "Friction coefficient between part and table"), effectiveVacuumKpa: num("kPa", "Effective vacuum under the part (below atmosphere)"),
      sealedAreaMm2: num("mm2", "Sealed area under the part"), safetyFactor: num("1", "Safety factor, at least 1"), lateralForce: num("N", "Lateral cutting force"),
    },
    results: { capacity: res("N", "Holding capacity against sliding"), ratio: res("1", "Capacity over lateral force") },
    run: record(vacuumSlidingHoldDown, ["friction", "effectiveVacuumKpa", "sealedAreaMm2", "safetyFactor", "lateralForce"]),
    // 0.35 x 60 kPa x 90000 mm^2 x 1e-3 N per (kPa mm^2) / 1.6 = 1890 / 1.6 = 1181.25 N; 1181.25 / 85 = 13.8970588
    example: {
      args: { friction: 0.35, effectiveVacuumKpa: 60, sealedAreaMm2: 90000, safetyFactor: 1.6, lateralForce: 85 }, expect: { capacity: 1181.25, ratio: 13.897058823529411 }, tolerance: 1e-9,
      origin: HAND("0.35 x 60 x 90000 x 1e-3 / 1.6 = 1181.25 N; 1181.25 / 85 = 13.897059"),
    },
    properties: [
      { kind: "power", arg: "friction", result: "capacity", exponent: 1, statement: "capacity is proportional to the friction coefficient" },
      { kind: "power", arg: "effectiveVacuumKpa", result: "capacity", exponent: 1, statement: "capacity is proportional to the effective vacuum" },
      { kind: "power", arg: "sealedAreaMm2", result: "capacity", exponent: 1, statement: "capacity is proportional to the sealed area" },
      { kind: "power", arg: "safetyFactor", result: "capacity", exponent: -1, statement: "capacity is inversely proportional to the safety factor", over: [1, 2] },
      { kind: "power", arg: "lateralForce", result: "ratio", exponent: -1, statement: "the ratio is inversely proportional to the lateral force" },
    ],
    keyed: "none",
  },
  {
    id: "cutting.vacuumLiftingHoldDown",
    title: "Vacuum hold-down against lifting",
    summary: "capacity = effective vacuum x sealed area / safety factor, in N (kPa x mm^2 = 1e-3 N), and its ratio to the axial pull of an up-cut tool; the part stays down while the ratio is at least 1.",
    domain: "cutting",
    args: {
      effectiveVacuumKpa: num("kPa", "Effective vacuum under the part (below atmosphere)"), sealedAreaMm2: num("mm2", "Sealed area under the part"),
      safetyFactor: num("1", "Safety factor, at least 1"), axialPull: num("N", "Axial pull of the tool on the part"),
    },
    results: { capacity: res("N", "Holding capacity against lifting"), ratio: res("1", "Capacity over axial pull") },
    run: record(vacuumLiftingHoldDown, ["effectiveVacuumKpa", "sealedAreaMm2", "safetyFactor", "axialPull"]),
    // 60 x 90000 x 1e-3 / 1.6 = 5400 / 1.6 = 3375 N; 3375 / 45 = 75
    example: { args: { effectiveVacuumKpa: 60, sealedAreaMm2: 90000, safetyFactor: 1.6, axialPull: 45 }, expect: { capacity: 3375, ratio: 75 }, tolerance: 1e-9, origin: HAND("60 x 90000 x 1e-3 / 1.6 = 3375 N; 3375 / 45 = 75") },
    properties: [
      { kind: "power", arg: "effectiveVacuumKpa", result: "capacity", exponent: 1, statement: "capacity is proportional to the effective vacuum" },
      { kind: "power", arg: "sealedAreaMm2", result: "capacity", exponent: 1, statement: "capacity is proportional to the sealed area" },
      { kind: "power", arg: "axialPull", result: "ratio", exponent: -1, statement: "the ratio is inversely proportional to the axial pull" },
    ],
    keyed: "none",
  },
  {
    id: "cutting.millingCut",
    title: "One milling cut: speed, feed, chip, power, force, torque and spindle margin",
    summary:
      "Combines the cutting functions: surface speed, feed rate, largest and mean chip thickness, removal rate, cutting power, spindle power needed, tangential force and torque for one cut. Give kc, or kc1 with mc (then kc is taken at the mean chip thickness). With the spindle rating (rated power and speed) it also gives the power available at the speed and its ratio to the power needed. Spindle power, feed and tool deflection checks are separate entries.",
    domain: "cutting",
    args: {
      D: num("mm", "Tool diameter"), z: num("count", "Number of flutes"), n: num("rpm", "Spindle speed"), fz: num("mm", "Feed per tooth"),
      ae: num("mm", "Radial engagement (width of cut), at most D"), ap: num("mm", "Axial engagement (depth of cut)"),
      kc: num("N/mm2", "Specific cutting force; give this or kc1 with mc", { optional: true }),
      kc1: num("N/mm2", "Specific cutting force at a chip thickness of 1 mm (with mc)", { optional: true }),
      mc: num("1", "Chip-thickness exponent (with kc1)", { optional: true }),
      efficiency: num("1", "Efficiency of the spindle and drive"),
      ratedPowerKw: num("kW", "Spindle rated power (with ratedSpeedRpm)", { optional: true }),
      ratedSpeedRpm: num("rpm", "Spindle rated speed, the largest speed of the constant-torque model (with ratedPowerKw)", { optional: true }),
    },
    results: {
      surfaceSpeed: res("m/min", "Surface speed"), feedRate: res("mm/min", "Feed rate"), maxChipThickness: res("mm", "Largest chip thickness"), meanChipThickness: res("mm", "Mean chip thickness"),
      removalRate: res("mm3/min", "Removal rate"), specificCuttingForce: res("N/mm2", "Specific cutting force used"), cuttingPower: res("kW", "Cutting power"),
      spindlePowerNeeded: res("kW", "Spindle power needed"), tangentialForce: res("N", "Tangential force"), toolTorque: res("N.m", "Torque at the tool (cutting power over speed)"),
      powerAvailable: res("kW", "Power available at the speed (null without the spindle rating)"), availableToNeededRatio: res("1", "Power available over power needed (null without the spindle rating)"),
    },
    run: options(millingCut),
    // the aluminium slot of plan section 8.2 with efficiency 0.8 (hand: 0.216 / 0.8 = 0.27 kW; 1.65 / 0.27 = 6.1111; torque 30000 x 0.216 / (pi x 18000) = 0.36 / pi = 0.114592 N.m;
    // mean chip thickness 2 x 0.03 / pi = 0.019099 mm)
    example: {
      args: { D: 6, z: 2, n: 18000, fz: 0.03, ae: 6, ap: 2, kc: 1000, efficiency: 0.8, ratedPowerKw: 2.2, ratedSpeedRpm: 24000 },
      expect: {
        surfaceSpeed: 339.2920065877, feedRate: 1080, maxChipThickness: 0.03, meanChipThickness: 0.0190985931710, removalRate: 12960, specificCuttingForce: 1000, cuttingPower: 0.216,
        spindlePowerNeeded: 0.27, tangentialForce: 38.1971863421, toolTorque: 0.11459155902616464, powerAvailable: 1.65, availableToNeededRatio: 6.1111111111,
      },
      tolerance: 1e-9, origin: `${PLAN} (aluminium slot; Vc, vf, Q, Pc, Ft) with efficiency 0.8 and the example spindle (2.2 kW at 24,000 rev/min)`,
    },
    properties: [
      { kind: "power", arg: "ap", result: "removalRate", exponent: 1, statement: "removal rate is proportional to the axial engagement" },
      { kind: "power", arg: "kc", result: "cuttingPower", exponent: 1, statement: "cutting power is proportional to the specific cutting force" },
      { kind: "power", arg: "efficiency", result: "spindlePowerNeeded", exponent: -1, statement: "spindle power needed is inversely proportional to the efficiency", over: [0.5, 1.2] },
    ],
    keyed: "none",
  },
];
