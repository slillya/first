// Catalog entries for the design-screening modules: snap-fit, ISO 286 fits, press fit, wear, process
// limits and basic properties. Units are those the functions' own doc comments state (snapfit.ts: mm, N,
// MPa, degrees), written as the unit strings of benchmark/units.ts.
import { analyzeSnap, axialForce, deflectionForce, minLengthForStrain, rootCompliance, rootKt, strainAtRoot, strainForProfile, thicknessForStrain, type Section } from "../snapfit";
import { fit, fitFromString, gradeForTolerance, gradeRequiredForTolerance, holeDeviations, IT, nearestPreferredFit, processITGrades, shaftDeviations } from "../fits";
import { pressFit } from "../pressfit";
import { archardDepth, bearingPressure, checkPV, pvLimit, surfaceSpeed, thermalClearanceChange } from "../wear";
import { iso2768, processTolerance, requireProcess } from "../processes";
import { permissibleStrain, requireMaterial } from "../materials";
import { latticeDensityCubic, partMassFromVolume } from "../basic";
import { bool, finiteOrNull, num, numericRecords, obj, options, res, scalar, str, type Args, type CalcDef } from "./types";

const SECTIONS = ["constant", "taper-thickness", "taper-width"];
const sectionArg = str("Cross-section: constant (C = 2/3), taper-thickness (thickness tapered to half at the tip, C = 4(4 ln 2 - 2.5) = 1.0904) or taper-width (width tapered to a quarter, C = (8/27)(1.5 + ln 4) = 0.8552). The Bayer guide rounds these to 1.09 and 0.86. Default constant.", SECTIONS, { optional: true });
const QArg = num("1", "Root-compliance magnification Q; 1 for a rigid root (conservative for strain). Default 1.", { optional: true });

const BAYER = "Bayer, Snap-Fit Joints for Plastics, worked example reproduced in docs/design-reviewer-plan.md and tests/eng.test.ts (PC, taper to half, L 19, b 9.5, y 2.4, eps 2%, Es 1815 MPa, mu 0.6, lead 30 deg: t 3.28 mm, P 32.5 N, W 58.5 N, within 1%)";

const flattenFit = (r: ReturnType<typeof fit>): Record<string, unknown> => ({
  holeUpper: r.hole.upper, holeLower: r.hole.lower, shaftUpper: r.shaft.upper, shaftLower: r.shaft.lower,
  minClearance: r.minClearance, maxClearance: r.maxClearance, kind: r.kind, maxInterference: r.maxInterference, minInterference: r.minInterference,
});

const FIT_RESULTS = {
  holeUpper: res("um", "Hole upper deviation ES"),
  holeLower: res("um", "Hole lower deviation EI"),
  shaftUpper: res("um", "Shaft upper deviation es"),
  shaftLower: res("um", "Shaft lower deviation ei"),
  minClearance: res("um", "Smallest clearance (negative is interference)"),
  maxClearance: res("um", "Largest clearance (negative is interference)"),
  kind: res("-", "clearance, transition or interference (text)"),
  maxInterference: res("um", "Largest interference, 0 for a clearance fit"),
  minInterference: res("um", "Smallest interference (meaningful for interference fits)"),
};

export const DESIGN_CALCS: CalcDef[] = [
  // ---- snapfit.ts
  {
    id: "snapfit.strainAtRoot",
    title: "Snap-fit root strain",
    summary: "Outer-fibre strain at the root of a cantilever snap-fit for tip deflection y: eps = t*y / (C*Q*L^2), C by section. Rectangular section, linear elastic.",
    domain: "snap-fit",
    args: { t: num("mm", "Root thickness"), y: num("mm", "Tip deflection during assembly (hook height)"), L: num("mm", "Arm length from root to hook contact line"), section: sectionArg, Q: QArg },
    results: { value: res("1", "Root strain (fraction, 0.01 = 1%)") },
    run: scalar(strainAtRoot as (...a: never[]) => number, ["t", "y", "L", "section", "Q"]),
    example: {
      // 1.5 mm x 8 mm ABS tab, 1.2 mm hook, constant section: eps = 1.5*1.2/((2/3)*64) = 1.8/42.6667 = 0.0421875 (4.219%).
      args: { t: 1.5, y: 1.2, L: 8 }, expect: { value: 0.0421875 }, tolerance: 1e-9,
      origin: "docs/design-reviewer-plan.md package 4 (1.5 mm x 8 mm ABS tab, 1.2 mm hook, 4.2% strain) and tests/eng.test.ts 'verdict thresholds': (1.5*1.2)/((2/3)*64)",
    },
    properties: [
      { kind: "power", arg: "t", exponent: 1, statement: "strain is proportional to the thickness" },
      { kind: "power", arg: "y", exponent: 1, statement: "strain is proportional to the deflection" },
      { kind: "power", arg: "L", exponent: -2, statement: "strain falls with the square of the length" },
    ],
    keyed: "plan-reference",
  },
  {
    id: "snapfit.thicknessForStrain",
    title: "Snap-fit root thickness for a strain limit",
    summary: "Thickness that gives strain eps at deflection y: t = eps*C*Q*L^2 / y (root thickness for tapered sections).",
    domain: "snap-fit",
    args: { eps: num("1", "Allowed strain (fraction)"), y: num("mm", "Tip deflection"), L: num("mm", "Arm length"), section: sectionArg, Q: QArg },
    results: { value: res("mm", "Root thickness") },
    run: scalar(thicknessForStrain as (...a: never[]) => number, ["eps", "y", "L", "section", "Q"]),
    example: { args: { eps: 0.02, y: 2.4, L: 19, section: "taper-thickness" }, expect: { value: 3.28 }, tolerance: 0.01, origin: BAYER },
    properties: [
      { kind: "power", arg: "L", exponent: 2, statement: "the thickness for a strain grows with the square of the length" },
      { kind: "power", arg: "y", exponent: -1, statement: "the thickness for a strain falls as the deflection grows" },
    ],
    keyed: "plan-reference",
  },
  {
    id: "snapfit.minLengthForStrain",
    title: "Shortest snap-fit arm for a strain limit",
    summary: "Shortest arm that keeps strain at or below eps: L = sqrt(t*y / (C*eps)). Rigid root, Q = 1, which is conservative.",
    domain: "snap-fit",
    args: { eps: num("1", "Allowed strain (fraction)"), t: num("mm", "Root thickness"), y: num("mm", "Tip deflection"), section: sectionArg },
    results: { value: res("mm", "Minimum arm length") },
    run: scalar(minLengthForStrain as (...a: never[]) => number, ["eps", "t", "y", "section"]),
    example: {
      // sqrt(1.5*1.2 / ((2/3)*0.011)) = sqrt(1.8/0.0073333) = sqrt(245.4545) = 15.667
      args: { eps: 0.011, t: 1.5, y: 1.2 }, expect: { value: 15.667 }, tolerance: 1e-4,
      origin: "tests/eng.test.ts 'verdict thresholds' (minLength = sqrt((1.5*1.2)/((2/3)*0.011))); plan package 4 (1.5 mm ABS tab, 1.2 mm hook, 1.1% repeated-use strain)",
    },
    properties: [
      { kind: "power", arg: "eps", exponent: -0.5, statement: "the shortest arm falls with the square root of the strain limit" },
      { kind: "power", arg: "t", exponent: 0.5, statement: "the shortest arm grows with the square root of the thickness" },
    ],
    keyed: "plan-reference",
  },
  {
    id: "snapfit.deflectionForce",
    title: "Snap-fit tip deflection force",
    summary: "Force at the tip for strain eps: P = (b*t^2/6) * E*eps / L.",
    domain: "snap-fit",
    args: { b: num("mm", "Width at the root"), t: num("mm", "Thickness at the root"), E: num("MPa", "Modulus (secant at the design strain where known)"), eps: num("1", "Strain (fraction)"), L: num("mm", "Arm length") },
    results: { value: res("N", "Deflection force at the tip") },
    run: scalar(deflectionForce, ["b", "t", "E", "eps", "L"]),
    example: { args: { b: 9.5, t: 3.28, E: 1815, eps: 0.02, L: 19 }, expect: { value: 32.5 }, tolerance: 0.01, origin: BAYER },
    properties: [
      { kind: "power", arg: "b", exponent: 1, statement: "force is proportional to the width" },
      { kind: "power", arg: "t", exponent: 2, statement: "force grows with the square of the thickness" },
      { kind: "power", arg: "L", exponent: -1, statement: "force is inversely proportional to the length" },
    ],
    keyed: "plan-reference",
  },
  {
    id: "snapfit.axialForce",
    title: "Snap-fit push-on or pull-off force",
    summary: "Axial force to push a hook over a ramp of the given angle with friction mu: W = P*(mu + tan a)/(1 - mu*tan a). Not finite (an error here) when mu*tan a >= 1 (self-locking) or the angle is 90 degrees.",
    domain: "snap-fit",
    args: { P: num("N", "Deflection force"), mu: num("1", "Friction coefficient"), angleDeg: num("deg", "Ramp angle (lead angle for mating force, return angle for retention)") },
    results: { value: res("N", "Axial force") },
    run: scalar(axialForce, ["P", "mu", "angleDeg"]),
    example: { args: { P: 32.5, mu: 0.6, angleDeg: 30 }, expect: { value: 58.5 }, tolerance: 0.01, origin: BAYER },
    keyed: "plan-reference",
  },
  {
    id: "snapfit.rootCompliance",
    title: "Snap-fit root-compliance magnification",
    summary: "Q = 1 + 1.33*(t/L), elastic-foundation estimate after O'Donnell (1960); approximate.",
    domain: "snap-fit",
    args: { t: num("mm", "Root thickness"), L: num("mm", "Arm length") },
    results: { value: res("1", "Magnification Q") },
    run: scalar(rootCompliance, ["t", "L"]),
    example: { args: { t: 2, L: 20 }, expect: { value: 1.133 }, tolerance: 1e-9, origin: "tests/eng.test.ts 'root compliance and Kt' (1 + 1.33 * 0.1 = 1.133, derived by hand)" },
    keyed: "none",
  },
  {
    id: "snapfit.rootKt",
    title: "Snap-fit root stress concentration",
    summary: "Kt = 0.9072*(r/t)^(-1/3), Peterson stepped flat bar in bending with D/d = 3, clamped to >= 1. Advisory and approximate for a tab on a wall. Not finite (an error here) for a zero radius.",
    domain: "snap-fit",
    args: { r: num("mm", "Root fillet radius"), t: num("mm", "Root thickness") },
    results: { value: res("1", "Stress concentration factor Kt") },
    run: scalar(rootKt, ["r", "t"]),
    example: {
      // r/t = 0.5: 0.5^(-1/3) = 2^(1/3) = 1.259921; 0.9072 * 1.259921 = 1.1430003
      args: { r: 0.5, t: 1 }, expect: { value: 1.1430003 }, tolerance: 1e-6,
      origin: "tests/eng.test.ts 'root compliance and Kt' (formula 0.9072*0.5^(-1/3)); value worked by hand beside the entry",
    },
    keyed: "none",
  },
  {
    id: "snapfit.analyzeSnap",
    title: "Cantilever snap-fit analysis",
    summary: "Strain, forces, retention, verdict and limits for a rectangular cantilever snap-fit (Bayer). Use the repeated-use strain when the hook is releasable (return angle below 80 degrees or unknown), single-use otherwise. A null force means unbounded (self-locking or 90 degrees).",
    domain: "snap-fit",
    args: {
      L: num("mm", "Arm length from root to hook contact line"),
      b: num("mm", "Width at the root"),
      t: num("mm", "Thickness at the root"),
      y: num("mm", "Tip deflection during assembly (hook height)"),
      E: num("MPa", "Modulus (secant at the design strain where known)"),
      mu: num("1", "Friction coefficient"),
      section: sectionArg,
      leadAngleDeg: num("deg", "Lead (mating) angle; omit for none", { optional: true }),
      returnAngleDeg: num("deg", "Return (retention) angle; omit for none", { optional: true }),
      permissible: obj("1", "Permissible strain as {single, repeated}, fractions", { optional: true }),
      rootCompliance: bool("Apply the approximate root-compliance factor Q = 1 + 1.33 t/L (default false)", { optional: true }),
      rootRadius: num("mm", "Root fillet radius; omit or 0 for sharp", { optional: true }),
    },
    results: {
      section: res("-", "Section used (text)"),
      C: res("1", "Geometry factor C"),
      Q: res("1", "Root-compliance magnification used"),
      strain: res("1", "Root strain (fraction)"),
      P: res("N", "Deflection force at the tip"),
      W: res("N", "Mating (push-on) force; null with no lead angle or when unbounded"),
      retention: res("N", "Retention (pull-off) force; null with no return angle or when unbounded"),
      selfLocking: res("-", "True when the return angle self-locks (flag)"),
      use: res("-", "single or repeated (text)"),
      permissibleStrain: res("1", "Permissible strain for that use; null when not given"),
      strainRatio: res("1", "strain / permissible; null when not given"),
      verdict: res("-", "over-strained when strain/permissible is above 1, marginal from 0.8 up to and including 1, ok below 0.8 (text); null when not given"),
      minLength: res("mm", "Shortest arm meeting the permissible strain (Q = 1); null when not given"),
      maxThickness: res("mm", "Thickest root meeting the permissible strain (Q = 1); null when not given"),
      Kt: res("1", "Root stress concentration (advisory); null without a radius"),
      shortBeam: res("-", "True when L/t < 5: beam theory is approximate (flag)"),
    },
    run: (a: Args) => {
      const r = options(analyzeSnap)(a);
      return { ...r, W: finiteOrNull(r.W as number | null), retention: finiteOrNull(r.retention as number | null) };
    },
    example: {
      // The 1.5 x 8 mm ABS tab of the plan with a 45 degree return angle (releasable, so repeated 1.1% applies):
      // strain 0.0421875, minLength sqrt(1.8/((2/3)*0.011)) = 15.667.
      args: { L: 8, b: 5, t: 1.5, y: 1.2, E: 2300, mu: 0.5, returnAngleDeg: 45, permissible: { single: 0.018, repeated: 0.011 } },
      expect: { strain: 0.0421875, minLength: 15.667, permissibleStrain: 0.011 }, tolerance: 1e-4,
      origin: "docs/design-reviewer-plan.md package 4 and tests/eng.test.ts 'verdict thresholds' (strain (1.5*1.2)/((2/3)*64); minLength sqrt((1.5*1.2)/((2/3)*0.011)))",
    },
    keyed: "plan-reference",
  },
  {
    id: "snapfit.strainForProfile",
    title: "Snap-fit strain along a measured profile",
    summary: "Outer-fibre strain along a rectangular cantilever whose thickness and width vary linearly between measured stations, for a tip deflection y at the last station: y = F int (L-x)^2/(E I) dx with I = b t^3/12, eps(x) = F (L-x) t/(2 E I); E cancels. Integrated exactly for the piecewise-linear profile. Returns the largest strain and where it is (not always the root), the root strain, and C = y t_root/(eps_root L^2). Rigid root, linear elastic.",
    domain: "snap-fit",
    args: {
      stations: obj("-", "Stations from the root (s = 0) to the load point [{s: mm from the root, t: thickness mm, b: width mm}, ...], s strictly increasing", { fields: { s: "mm", t: "mm", b: "mm" }, minItems: 2 }),
      y: num("mm", "Tip deflection during assembly (hook height)", { exclusiveMin: 0 }),
    },
    results: {
      strainMax: { ...res("1", "Largest outer-fibre strain along the arm (fraction)"), nonNegative: true },
      sMax: { ...res("mm", "Where the largest strain is, from the root"), nonNegative: true },
      strainRoot: { ...res("1", "Strain at the root (fraction)"), nonNegative: true },
      C: { ...res("1", "Geometry factor C = y t_root / (eps_root L^2): 2/3 for a constant section"), nonNegative: true },
      L: { ...res("mm", "Arm length (the last station)"), nonNegative: true },
    },
    run: (a: Args) => ({ ...strainForProfile(numericRecords<{ s: number; t: number; b: number }>(a.stations, "stations", ["s", "t", "b"], 2), a.y as number) }),
    example: {
      // Thickness tapered to half (2.4 -> 1.2 mm) over L 13 mm, width 6.3 mm constant, y 1.3 mm. By hand: with
      // t = t0 (1 - x/(2L)) and u = x/L, y = (12 F L^3/(E b t0^3)) J with J = int_0^1 (1-u)^2/(1-u/2)^3 du
      // = 16 ln 2 - 10.5 (substitute v = 1 - u/2); eps_root = 6 F L/(E b t0^2), so C = y t0/(eps_root L^2) = 2 J
      // = 4(4 ln 2 - 2.5) = 1.090355, and eps_root = t0 y/(C L^2) = 2.4 * 1.3/(1.090355 * 169) = 0.0169317. Along
      // the arm eps ~ (1-u)/(1-u/2)^2, whose log-derivative -1/(1-u) + 1/(1-u/2) is negative on [0, 1): the largest
      // strain is at the root, sMax = 0. Width cancels.
      args: { stations: [{ s: 0, t: 2.4, b: 6.3 }, { s: 13, t: 1.2, b: 6.3 }], y: 1.3 },
      expect: { C: 4 * (4 * Math.LN2 - 2.5), strainRoot: 0.0169317, strainMax: 0.0169317, sMax: 0 }, tolerance: 1e-5,
      origin: "Bayer's C for a thickness taper to half, 4(4 ln 2 - 2.5), derived in closed form; the strain from eps = t y/(C L^2); tests/recognize-strain-profile.test.ts checks it against numerical integration",
    },
    keyed: "none",
    properties: [{ kind: "power", arg: "y", result: "strainRoot", exponent: 1, statement: "Strain is proportional to the deflection (linear elastic)." }],
  },
  {
    id: "materials.permissibleStrain",
    title: "Permissible snap-fit strain of a material",
    summary: "Permissible outer-fibre strain from the reviewed material table: tabulated for plastics; for metals the yield strain yield/E, with 60% of it for repeated use. Design-screening value; a supplier datasheet overrides it.",
    domain: "snap-fit",
    args: { material: str("Material id, name or alias, for example abs, pc, pom (see material_list)"), use: str("single for a permanent hook, repeated for a releasable one", ["single", "repeated"]) },
    results: { value: res("1", "Permissible strain (fraction)") },
    run: (a: Args) => ({ value: permissibleStrain(requireMaterial(a.material as string), a.use as "single" | "repeated") }),
    example: { args: { material: "abs", use: "single" }, expect: { value: 0.018 }, tolerance: 1e-9, origin: "tests/eng.test.ts 'permissible strain: tabulated for plastics' (ABS single 0.018)" },
    keyed: "none",
  },

  // ---- fits.ts (deviations and clearances in um, sizes in mm)
  {
    id: "fits.IT",
    title: "ISO 286 standard tolerance IT",
    summary: "Standard tolerance for IT grades 4 to 16 at a nominal size up to 500 mm, from the ISO 286 table (range: over the previous bound, up to and including this one).",
    domain: "fits",
    args: { grade: num("1", "IT grade, 4 to 16"), size: num("mm", "Nominal size, above 0 up to 500") },
    results: { value: res("um", "Tolerance width") },
    run: scalar(IT, ["grade", "size"]),
    example: { args: { grade: 7, size: 25 }, expect: { value: 21 }, tolerance: 1e-9, origin: "tests/eng.test.ts 'IT table lookup' (IT7 at 25 mm = 21 um, the ISO 286-1 value for 18 to 30 mm)" },
    scaling: { kind: "exempt", why: "table", reason: "ISO 286-1 table of fundamental deviations and tolerance grades, in micrometres by size band: a look-up with fixed units, not a formula" },
    keyed: "plan-reference",
  },
  {
    id: "fits.shaftDeviations",
    title: "ISO 286 shaft deviations",
    summary: "Shaft deviations (upper es, lower ei) for a letter c d e f g h js k m n p r s u and an IT grade at a nominal size.",
    domain: "fits",
    args: { letter: str("Shaft letter: c d e f g h js k m n p r s u"), grade: num("1", "IT grade, 4 to 16"), size: num("mm", "Nominal size, above 0 up to 500") },
    results: { upper: res("um", "Upper deviation es"), lower: res("um", "Lower deviation ei") },
    run: (a: Args) => ({ ...shaftDeviations(a.letter as string, a.grade as number, a.size as number) }),
    example: { args: { letter: "u", grade: 6, size: 25 }, expect: { upper: 61, lower: 48 }, tolerance: 1e-9, origin: "docs/design-reviewer-plan.md (25 H7/u6 shaft +48/+61 um) and tests/eng.test.ts" },
    scaling: { kind: "exempt", why: "table", reason: "ISO 286-1 table of fundamental deviations and tolerance grades, in micrometres by size band: a look-up with fixed units, not a formula" },
    keyed: "plan-reference",
  },
  {
    id: "fits.holeDeviations",
    title: "ISO 286 hole deviations",
    summary: "Hole deviations (upper ES, lower EI) for letters A to H and JS (hole basis); holes A to H take EI = -es of the same-letter shaft.",
    domain: "fits",
    args: { letter: str("Hole letter: A to H or JS"), grade: num("1", "IT grade, 4 to 16"), size: num("mm", "Nominal size, above 0 up to 500") },
    results: { upper: res("um", "Upper deviation ES"), lower: res("um", "Lower deviation EI") },
    run: (a: Args) => ({ ...holeDeviations(a.letter as string, a.grade as number, a.size as number) }),
    example: { args: { letter: "H", grade: 7, size: 25 }, expect: { upper: 21, lower: 0 }, tolerance: 1e-9, origin: "tests/eng.test.ts 'k outside grades 4-7...' (H7 at 25 mm: +21/0 um, the ISO 286-2 value)" },
    scaling: { kind: "exempt", why: "table", reason: "ISO 286-1 table of fundamental deviations and tolerance grades, in micrometres by size band: a look-up with fixed units, not a formula" },
    keyed: "plan-reference",
  },
  {
    id: "fits.fit",
    title: "ISO 286 fit between a hole and a shaft class",
    summary: "Limits of clearance or interference for a hole class and a shaft class at a nominal size, hole basis (for example 25 H7/g6). Negative clearance is interference.",
    domain: "fits",
    args: { size: num("mm", "Nominal size, above 0 up to 500"), holeCls: str("Hole class, for example H7"), shaftCls: str("Shaft class, for example g6") },
    results: FIT_RESULTS,
    run: (a: Args) => flattenFit(fit(a.size as number, a.holeCls as string, a.shaftCls as string)),
    example: { args: { size: 25, holeCls: "H7", shaftCls: "g6" }, expect: { minClearance: 7, maxClearance: 41 }, tolerance: 1e-9, origin: "docs/design-reviewer-plan.md ISO 286 fits (25 H7/g6 clearance 7 to 41 um)" },
    scaling: { kind: "exempt", why: "table", reason: "ISO 286-1 table of fundamental deviations and tolerance grades, in micrometres by size band: a look-up with fixed units, not a formula" },
    keyed: "plan-reference",
  },
  {
    id: "fits.fitFromString",
    title: "ISO 286 fit from a written fit",
    summary: "Same as fits.fit for a written fit such as \"25 H7/g6\"; the size may come from the text or from the size argument.",
    domain: "fits",
    args: { spec: str("Fit text, for example 25 H7/g6 (size optional if given separately)"), size: num("mm", "Nominal size when the text has none", { optional: true }) },
    results: FIT_RESULTS,
    run: (a: Args) => flattenFit(fitFromString(a.spec as string, a.size as number | undefined)),
    example: { args: { spec: "25 H7/p6" }, expect: { minInterference: 1, maxInterference: 35 }, tolerance: 1e-9, origin: "docs/design-reviewer-plan.md ISO 286 fits (25 H7/p6 interference 1 to 35 um)" },
    scaling: { kind: "exempt", why: "table", reason: "ISO 286-1 table of fundamental deviations and tolerance grades, in micrometres by size band: a look-up with fixed units, not a formula" },
    keyed: "plan-reference",
  },
  {
    id: "fits.nearestPreferredFit",
    title: "Nearest preferred hole-basis fit",
    summary: "The preferred hole-basis fit whose clearance band centre is closest to a wanted diametral clearance (negative for interference).",
    domain: "fits",
    args: { size: num("mm", "Nominal size, above 0 up to 500"), wantedClearanceUm: num("um", "Wanted diametral clearance, negative for interference") },
    results: {
      name: res("-", "Name of the preferred fit (text)"),
      use: res("-", "Typical use (text)"),
      holeClass: res("-", "Hole class (text)"),
      shaftClass: res("-", "Shaft class (text)"),
      minClearance: res("um", "Smallest clearance (negative is interference)"),
      maxClearance: res("um", "Largest clearance (negative is interference)"),
    },
    run: (a: Args) => {
      const f = nearestPreferredFit(a.size as number, a.wantedClearanceUm as number);
      return { name: f.name, use: f.use, holeClass: f.hole.cls, shaftClass: f.shaft.cls, minClearance: f.minClearance, maxClearance: f.maxClearance };
    },
    example: {
      args: { size: 25, wantedClearanceUm: 24 }, expect: { minClearance: 7, maxClearance: 41 }, tolerance: 1e-9,
      origin: "tests/eng.test.ts 'nearest preferred fit' (25 mm, 24 um gives the sliding fit H7/g6, centre 24 um); H7/g6 limits 7 to 41 um from the plan",
    },
    scaling: { kind: "exempt", why: "table", reason: "ISO 286-1 table of fundamental deviations and tolerance grades, in micrometres by size band: a look-up with fixed units, not a formula" },
    keyed: "none",
  },
  {
    id: "fits.processITGrades",
    title: "IT grades a process normally achieves",
    summary: "Best and routine IT grade of a manufacturing process from the reviewed table; null when the process is not tabulated.",
    domain: "fits",
    args: { process: str("Process id, for example fdm, im, cnc-mill") },
    results: { best: res("1", "Best achievable IT grade"), routine: res("1", "Routine IT grade") },
    run: (a: Args) => {
      const g = processITGrades(a.process as string);
      return { best: g ? g[0] : null, routine: g ? g[1] : null };
    },
    example: { args: { process: "fdm" }, expect: { best: 13, routine: 15 }, tolerance: 1e-9, origin: "tests/eng.test.ts 'nearest preferred fit and process grades' (fdm [13, 15])" },
    keyed: "none",
  },
  {
    id: "fits.gradeForTolerance",
    title: "IT grade for a tolerance band: the grade a process must hold, and the grade the band falls in",
    summary: "Two different questions about a tolerance band of a given width at a nominal size. `required` is the coarsest IT grade (4 to 16) whose tolerance is at most the band: the grade a process must achieve to stay inside the band (an error when even IT4 is wider than the band). `containing` is the finest IT grade whose tolerance is at least the band: the grade the band falls in when rounded up, null if even IT16 is tighter; its tolerance is wider than the band unless the band equals a table value. Example: 40 mm with a 30 um band: required IT7 (25 um), containing IT8 (39 um, wider than the band). A band equal to a table value gives the same grade in both (25 um at 40 mm: 7 and 7).",
    domain: "fits",
    args: { size: num("mm", "Nominal size, above 0 up to 500"), toleranceUm: num("um", "Tolerance width available (the band)") },
    results: { required: res("1", "IT grade a process must hold to stay within the band (coarsest grade with IT at most the band)"), containing: res("1", "IT grade the band falls in (finest grade with IT at least the band); null when none qualifies") },
    run: (a: Args) => ({ required: gradeRequiredForTolerance(a.size as number, a.toleranceUm as number), containing: gradeForTolerance(a.size as number, a.toleranceUm as number) }),
    example: {
      // 21 um is the IT7 value at 25 mm: a wanted tolerance exactly on the table value belongs to IT7 in both readings (the functions compare with a 1e-9 relative margin),
      // so the unit invariance check exercises the boundary in every length unit.
      args: { size: 25, toleranceUm: 21 }, expect: { required: 7, containing: 7 }, tolerance: 1e-9,
      origin: "derived by hand from the ISO 286-1 table (IT7 = 21 um, IT8 = 33 um for 18 to 30 mm); IT7 = 21 um is also asserted in tests/eng.test.ts",
    },
    scaling: { kind: "exempt", why: "table", reason: "ISO 286-1 table of fundamental deviations and tolerance grades, in micrometres by size band: a look-up with fixed units, not a formula" },
    keyed: "none",
  },

  // ---- pressfit.ts
  {
    id: "pressfit.pressFit",
    title: "Press fit (Lame thick-walled cylinder)",
    summary: "Interface pressure of an interference fit between a hub and a shaft by thick-walled cylinder theory, with hub bore stresses and the axial push force. Diametral interference; plane-stress von Mises at the hub bore.",
    domain: "fits",
    args: {
      d: num("mm", "Nominal interface diameter"),
      dOuter: num("mm", "Hub outer diameter"),
      dInner: num("mm", "Shaft bore diameter; omit or 0 for a solid shaft", { optional: true }),
      delta: num("mm", "Diametral interference"),
      Eo: num("MPa", "Hub (outer member) modulus"),
      vo: num("1", "Hub Poisson's ratio"),
      Ei: num("MPa", "Shaft (inner member) modulus"),
      vi: num("1", "Shaft Poisson's ratio"),
      L: num("mm", "Engagement length, for the push force", { optional: true }),
      mu: num("1", "Friction coefficient, for the push force", { optional: true }),
    },
    results: {
      p: res("MPa", "Interface pressure"),
      hubHoop: res("MPa", "Hub bore hoop stress (tensile)"),
      hubRadial: res("MPa", "Hub bore radial stress (= -p)"),
      hubVonMises: res("MPa", "Von Mises stress at the hub bore"),
      pushForce: res("N", "Axial push force; null without L and mu"),
    },
    run: options(pressFit),
    example: { args: { d: 50, dOuter: 100, delta: 0.05, Eo: 207000, vo: 0.3, Ei: 207000, vi: 0.3 }, expect: { p: 77.6 }, tolerance: 0.002, origin: "docs/design-reviewer-plan.md press fit (steel in steel, d 50, do 100, solid shaft, delta 0.05, E 207000: p = 77.6 MPa)" },
    properties: [
      { kind: "power", arg: "delta", exponent: 1, result: "p", statement: "interface pressure is proportional to the diametral interference (linear elasticity)" },
    ],
    keyed: "plan-reference",
  },

  // ---- wear.ts
  {
    id: "wear.checkPV",
    title: "Pressure-velocity check of a dry plain bearing",
    summary: "PV = p v compared with the limiting PV of the bearing material (dry running). limit, ratio and ok are null when the material has no tabulated limit. Materials with a limit: pom, pa6, ptfe, uhmwpe, bronze-oilite.",
    domain: "wear",
    args: { p: num("MPa", "Projected bearing pressure"), v: num("m/s", "Sliding speed"), material: str("Bearing material id with a tabulated PV limit", ["pom", "pa6", "ptfe", "uhmwpe", "bronze-oilite"]) },
    results: { pv: res("MPa.m/s", "Pressure-velocity product"), limit: res("MPa.m/s", "Limiting PV of the material"), ratio: res("1", "PV over the limit"), ok: res("-", "True when PV is within the limit") },
    run: (a: Args) => ({ ...checkPV(a.p as number, a.v as number, a.material as string) }),
    // by hand: pom limit 0.105 MPa.m/s (data table); p 0.5 MPa x v 0.1 m/s = 0.05; 0.05 / 0.105 = 0.47619
    example: { args: { p: 0.5, v: 0.1, material: "pom" }, expect: { pv: 0.05, limit: 0.105, ratio: 0.476190476 }, tolerance: 1e-6, origin: "derived by hand: 0.5 x 0.1 = 0.05; 0.05 / 0.105 = 0.47619" },
    scaling: { kind: "exempt", why: "table", reason: "the limit is read from the reviewed material table, fixed in MPa.m/s" },
    keyed: "none",
  },
  {
    id: "wear.pvLimit",
    title: "Limiting PV of a dry plain-bearing material",
    summary: "Typical limiting pressure-velocity product from the reviewed table; null when the material is not tabulated. Materials: pom, pa6, ptfe, uhmwpe, bronze-oilite.",
    domain: "wear",
    args: { material: str("Bearing material id", ["pom", "pa6", "ptfe", "uhmwpe", "bronze-oilite"]) },
    results: { value: res("MPa.m/s", "Limiting PV") },
    run: (a: Args) => ({ value: pvLimit(a.material as string) }),
    example: { args: { material: "ptfe" }, expect: { value: 0.04 }, tolerance: 1e-9, origin: "the tabulated value in src/eng/data/processes.json pvLimits (ptfe 0.04 MPa.m/s)" },
    scaling: { kind: "exempt", why: "table", reason: "PV limit read from the reviewed material table, fixed in MPa.m/s" },
    keyed: "none",
  },
  {
    id: "wear.thermalClearanceChange",
    title: "Change of diametral clearance with temperature",
    summary: "dC = D (alphaHole - alphaShaft) dT. Positive when the hole grows more than the shaft.",
    domain: "wear",
    args: { D: num("mm", "Nominal diameter"), cteHole: num("um/(m.K)", "Expansion coefficient of the hole material"), cteShaft: num("um/(m.K)", "Expansion coefficient of the shaft material"), dT: num("delta_K", "Temperature change") },
    results: { value: res("mm", "Change in diametral clearance") },
    run: scalar(thermalClearanceChange, ["D", "cteHole", "cteShaft", "dT"]),
    // by hand: 50 mm x (23 - 12) x 1e-6 x 80 K = 0.044 mm
    example: { args: { D: 50, cteHole: 23, cteShaft: 12, dT: 80 }, expect: { value: 0.044 }, tolerance: 1e-9, origin: "derived by hand: 50 x 11e-6 x 80 = 0.044 mm" },
    keyed: "none",
  },
  {
    id: "wear.archardDepth",
    title: "Archard wear depth",
    summary: "Wear depth h = k * p * s for specific wear rate k, contact pressure p and sliding distance s (sliding distance in metres).",
    domain: "wear",
    args: { k: num("mm3/N.m", "Specific wear rate"), p: num("MPa", "Contact pressure"), s: num("m", "Sliding distance") },
    results: { value: res("mm", "Wear depth") },
    run: scalar(archardDepth, ["k", "p", "s"]),
    example: { args: { k: 1e-6, p: 2, s: 1000 }, expect: { value: 0.002 }, tolerance: 1e-9, origin: "tests/eng.test.ts 'Archard depth and PV' (1e-6 x 2 x 1000 = 0.002 mm, by hand)" },
    properties: [
      { kind: "power", arg: "p", exponent: 1, statement: "wear depth is proportional to the contact pressure" },
      { kind: "power", arg: "s", exponent: 1, statement: "wear depth is proportional to the sliding distance" },
      { kind: "power", arg: "k", exponent: 1, statement: "wear depth is proportional to the wear rate" },
    ],
    keyed: "none",
  },
  {
    id: "wear.bearingPressure",
    title: "Projected bearing pressure of a journal",
    summary: "Load over the projected area: p = load / (d * L).",
    domain: "wear",
    args: { load: num("N", "Radial load"), d: num("mm", "Journal diameter"), L: num("mm", "Bearing length") },
    results: { value: res("MPa", "Projected bearing pressure") },
    run: scalar(bearingPressure, ["load", "d", "L"]),
    // 1000 N over 10 mm x 20 mm = 200 mm2 -> 5 MPa, worked by hand (no existing test value).
    example: { args: { load: 1000, d: 10, L: 20 }, expect: { value: 5 }, tolerance: 1e-9, origin: "derived by hand beside the entry: 1000 N / (10 mm x 20 mm) = 5 MPa" },
    properties: [
      { kind: "power", arg: "d", exponent: -1, statement: "bearing pressure is inversely proportional to the diameter" },
      { kind: "power", arg: "load", exponent: 1, statement: "bearing pressure is proportional to the load" },
    ],
    keyed: "none",
  },
  {
    id: "wear.surfaceSpeed",
    title: "Journal surface speed",
    summary: "Surface speed of a journal of diameter d at a rotational speed: v = pi*d*rpm/60000, in m/s for d in mm.",
    domain: "wear",
    args: { d: num("mm", "Journal diameter"), rpm: num("rpm", "Rotational speed") },
    results: { value: res("m/s", "Surface speed") },
    run: scalar(surfaceSpeed, ["d", "rpm"]),
    // d = 100 mm = 0.1 m at 600 rpm = 10 rev/s: v = pi * 0.1 * 10 = pi m/s, worked by hand.
    example: { args: { d: 100, rpm: 600 }, expect: { value: Math.PI }, tolerance: 1e-9, origin: "derived by hand beside the entry: pi x 0.1 m x 10 rev/s = pi m/s" },
    properties: [
      { kind: "power", arg: "d", exponent: 1, statement: "surface speed is proportional to the diameter" },
      { kind: "power", arg: "rpm", exponent: 1, statement: "surface speed is proportional to the rotational speed" },
    ],
    keyed: "none",
  },

  // ---- processes.ts
  {
    id: "processes.processTolerance",
    title: "Typical tolerance of a process",
    summary: "Typical plus-or-minus tolerance of a dimension made by a process: max(minimum, percent of the dimension), from the reviewed process table.",
    domain: "processes",
    args: { process: str("Process id, for example fdm, im, cnc-mill (see process_search)"), dim: num("mm", "Dimension") },
    results: { value: res("mm", "Plus-or-minus tolerance") },
    run: (a: Args) => ({ value: processTolerance(requireProcess(a.process as string), a.dim as number) }),
    example: { args: { process: "fdm", dim: 10 }, expect: { value: 0.2 }, tolerance: 1e-9, origin: "tests/eng.test.ts 'limits, tolerance and ISO 2768' (fdm, 10 mm: 0.2 mm)" },
    scaling: { kind: "exempt", why: "table", reason: "tolerance read from the reviewed process table, fixed in mm" },
    keyed: "none",
  },
  {
    id: "processes.iso2768",
    title: "ISO 2768-1 general tolerance",
    summary: "General tolerance, plus-or-minus, for a dimension from 0.5 mm to 2000 mm in class f, m, c or v; null where the class does not define one.",
    domain: "processes",
    args: { dim: num("mm", "Dimension, 0.5 to 2000"), cls: str("Tolerance class", ["f", "m", "c", "v"], { optional: true }) },
    results: { value: res("mm", "Plus-or-minus tolerance; null where undefined") },
    run: (a: Args) => ({ value: iso2768(a.dim as number, a.cls as "f" | "m" | "c" | "v" | undefined) }),
    example: { args: { dim: 25, cls: "m" }, expect: { value: 0.2 }, tolerance: 1e-9, origin: "tests/eng.test.ts 'limits, tolerance and ISO 2768' (25 mm class m: 0.2 mm; ISO 2768-1 medium class for 6 to 30 mm)" },
    scaling: { kind: "exempt", why: "table", reason: "ISO 2768 general-tolerance table, fixed in mm by size band" },
    keyed: "none",
  },

  // ---- basic.ts
  {
    id: "basic.latticeDensityCubic",
    title: "Density of a cubic crystal from its unit cell",
    summary: "rho = n M / (N_A a^3) for n atoms per cell, molar mass M, cube edge a. Perfect lattice, no vacancies.",
    domain: "basic",
    args: { atomsPerCell: num("count", "Atoms per cell, net"), molarMassKgPerMol: num("kg/mol", "Molar mass"), edgeMm: num("mm", "Cube edge"), avogadro: num("1/mol", "Avogadro constant; default 6.02214076e23", { optional: true }) },
    results: { value: res("kg/m3", "Density") },
    run: scalar(latticeDensityCubic, ["atomsPerCell", "molarMassKgPerMol", "edgeMm", "avogadro"]),
    // by hand, FCC copper: a = 3.615e-10 m, a^3 = 4.72416e-29 m3; N_A a^3 = 6.02214076e23 x 4.72416e-29 = 2.84496e-5; 4 x 0.063546 / 2.84496e-5 = 8934.5 kg/m3
    example: { args: { atomsPerCell: 4, molarMassKgPerMol: 0.063546, edgeMm: 3.615e-7 }, expect: { value: 8934.5 }, tolerance: 1e-3, origin: "derived by hand for face-centred cubic copper (4 atoms per cell, M = 63.546 g/mol, a = 0.3615 nm): rho = 4 x 0.063546 / (6.02214076e23 x (3.615e-10)^3) = 0.254184 / 2.84496e-5 = 8934.5 kg/m3" },
    scaling: { kind: "fixed-base", base: "N", reason: "the Avogadro constant (per mole) is built in as the default; the check keeps the scale of amount of substance at 1" },
    keyed: "published",
  },
  {
    id: "basic.partMassFromVolume",
    title: "Mass of a part from its volume",
    summary: "m = density * volume, for volume in mm3 and density in kg/m3.",
    domain: "properties",
    args: { volume: num("mm3", "Volume"), density: num("kg/m3", "Density") },
    results: { value: res("kg", "Mass") },
    run: scalar(partMassFromVolume, ["volume", "density"]),
    example: { args: { volume: 1e6, density: 7850 }, expect: { value: 7.85 }, tolerance: 1e-9, origin: "tests/eng-mechanics.test.ts 'mass of 1e6 mm^3 of steel at 7850 kg/m3 is 7.85 kg' (derived by hand)" },
    properties: [
      { kind: "power", arg: "volume", exponent: 1, statement: "mass is proportional to the volume" },
      { kind: "power", arg: "density", exponent: 1, statement: "mass is proportional to the density" },
    ],
    keyed: "published",
  },
];
