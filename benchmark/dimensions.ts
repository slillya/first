// Dimensions of the named quantities of benchmark/units.ts as exponents of base quantities.
//
// Used by the dimensional scaling check (benchmark/properties.ts, check P2): if every length is multiplied by sL,
// every force by sF and so on, a quantity of dimension L^a F^b T^c ... is multiplied by sL^a sF^b sT^c ...
//
// The table is written out by hand once; benchmark tests check it against an independent route: every unit string
// of units.ts (and every canonical unit) is parsed into base quantities and an SI factor from a small table of atoms,
// and must give the exponents of its dimension and the factor units.ts converts with (tests/properties.test.ts).
//
// Mass is force x time^2 / length, so no separate mass base is needed. An angle is a ratio of lengths and has no
// exponents: it is not scaled.
import type { Dimension } from "./units";

export const BASES = ["L", "F", "T", "Th", "I", "N"] as const;
export type Base = (typeof BASES)[number];
export const BASE_NAMES: Record<Base, string> = {
  L: "length", F: "force", T: "time", Th: "temperature difference", I: "electric current", N: "amount of substance",
};
export type Exponents = Record<Base, number>;
export type ScaleFactors = Record<Base, number>;

const e = (x: Partial<Exponents>): Exponents => ({ L: 0, F: 0, T: 0, Th: 0, I: 0, N: 0, ...x });

export const DIMENSION_EXPONENTS: Record<Dimension, Exponents> = {
  length: e({ L: 1 }),
  area: e({ L: 2 }),
  volume: e({ L: 3 }),
  inertia4: e({ L: 4 }),
  force: e({ F: 1 }),
  stress: e({ F: 1, L: -2 }),
  moment: e({ F: 1, L: 1 }),
  power: e({ F: 1, L: 1, T: -1 }),
  angle: e({}),
  angularSpeed: e({ T: -1 }),
  temperature: e({ Th: 1 }),
  temperatureDifference: e({ Th: 1 }),
  mass: e({ F: 1, T: 2, L: -1 }),
  time: e({ T: 1 }),
  dimensionless: e({}),
  count: e({}),
  stiffness: e({ F: 1, L: -1 }),
  torsionalStiffness: e({ F: 1, L: 1 }),
  density: e({ F: 1, T: 2, L: -4 }),
  frequency: e({ T: -1 }),
  velocity: e({ L: 1, T: -1 }),
  acceleration: e({ L: 1, T: -2 }),
  energy: e({ F: 1, L: 1 }),
  cte: e({ Th: -1 }),
  wearRate: e({ L: 2, F: -1 }),
  massInertia: e({ F: 1, T: 2, L: 1 }),
  damping: e({ F: 1, T: 1, L: -1 }),
  toughness: e({ F: 1, L: -1.5 }),
  voltage: e({ F: 1, L: 1, T: -1, I: -1 }),
  resistance: e({ F: 1, L: 1, T: -1, I: -2 }),
  fluxDensity: e({ F: 1, L: -1, I: -1 }),
  motorConstant: e({ F: 1, L: 1, I: -1 }),
  pressureVelocity: e({ F: 1, L: -1, T: -1 }),
  molarMass: e({ F: 1, T: 2, L: -1, N: -1 }),
  perMole: e({ N: -1 }),
  bendingRigidity: e({ F: 1, L: 2 }),
  volumeFlow: e({ L: 3, T: -1 }),
};

/** The factor a quantity of this dimension is multiplied by when the base quantities are scaled. */
export function scaleFactor(dim: Dimension, s: ScaleFactors): number {
  const x = DIMENSION_EXPONENTS[dim];
  let f = 1;
  for (const b of BASES) if (x[b] !== 0) f *= s[b] ** x[b];
  return f;
}

// ---------------------------------------------------------------------------------------------------------------
// Unit strings parsed into base quantities, for the consistency test.

interface Atom {
  exp: Exponents;
  /** Size of one such unit in SI (metre, newton, second, kelvin, ampere, mole; angles in radian). */
  si: number;
}
const LBF = 4.4482216152605;
const PSI = 6894.757293168361;
const atom = (si: number, x: Partial<Exponents>): Atom => ({ si, exp: e(x) });
const ATOMS: Record<string, Atom> = {};
const put = (names: string[], a: Atom) => names.forEach((n) => (ATOMS[n] = a));
put(["1", "-", "strain", "ratio", "rad", "count"], atom(1, {}));
put(["%"], atom(0.01, {}));
put(["deg"], atom(Math.PI / 180, {}));
put(["rev"], atom(2 * Math.PI, {}));
put(["mm"], atom(1e-3, { L: 1 })); put(["um", "micron"], atom(1e-6, { L: 1 })); put(["cm"], atom(1e-2, { L: 1 })); put(["m"], atom(1, { L: 1 }));
put(["km"], atom(1e3, { L: 1 })); put(["in"], atom(0.0254, { L: 1 })); put(["ft"], atom(0.3048, { L: 1 })); put(["mil"], atom(2.54e-5, { L: 1 }));
put(["L"], atom(1e-3, { L: 3 }));
put(["N"], atom(1, { F: 1 })); put(["kN"], atom(1e3, { F: 1 })); put(["MN"], atom(1e6, { F: 1 }));
put(["lbf"], atom(LBF, { F: 1 })); put(["kip", "kips"], atom(1000 * LBF, { F: 1 }));
put(["Pa"], atom(1, { F: 1, L: -2 })); put(["kPa"], atom(1e3, { F: 1, L: -2 })); put(["MPa"], atom(1e6, { F: 1, L: -2 })); put(["GPa"], atom(1e9, { F: 1, L: -2 }));
put(["psi"], atom(PSI, { F: 1, L: -2 })); put(["ksi"], atom(PSI * 1e3, { F: 1, L: -2 })); put(["Msi"], atom(PSI * 1e6, { F: 1, L: -2 }));
put(["J"], atom(1, { F: 1, L: 1 }));
put(["W"], atom(1, { F: 1, L: 1, T: -1 })); put(["kW"], atom(1e3, { F: 1, L: 1, T: -1 })); put(["hp"], atom(745.69987158227022, { F: 1, L: 1, T: -1 }));
put(["Hz"], atom(1, { T: -1 })); put(["rpm"], atom((2 * Math.PI) / 60, { T: -1 }));
put(["s"], atom(1, { T: 1 })); put(["ms"], atom(1e-3, { T: 1 })); put(["min"], atom(60, { T: 1 })); put(["hr", "h"], atom(3600, { T: 1 }));
put(["K", "degC", "C", "delta_degC", "delta_K"], atom(1, { Th: 1 })); put(["degF", "F", "delta_degF"], atom(5 / 9, { Th: 1 }));
const MASS = { F: 1, T: 2, L: -1 };
put(["kg"], atom(1, MASS)); put(["g"], atom(1e-3, MASS)); put(["tonne"], atom(1e3, MASS)); put(["lbm"], atom(0.45359237, MASS)); put(["slug"], atom(14.593902937206, MASS));
put(["V"], atom(1, { F: 1, L: 1, T: -1, I: -1 })); put(["ohm"], atom(1, { F: 1, L: 1, T: -1, I: -2 }));
put(["T"], atom(1, { F: 1, L: -1, I: -1 })); put(["A"], atom(1, { I: 1 })); put(["mol"], atom(1, { N: 1 }));

export interface ParsedUnit {
  exp: Exponents;
  si: number;
}

const zero = (): ParsedUnit => ({ exp: e({}), si: 1 });
const mul = (a: ParsedUnit, b: ParsedUnit, p = 1): ParsedUnit => {
  const exp = e({});
  for (const k of BASES) exp[k] = a.exp[k] + p * b.exp[k];
  return { exp, si: a.si * b.si ** p };
};

/** Split at a separator that is not inside parentheses. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function parseProduct(s: string): ParsedUnit {
  let acc = zero();
  for (const term of splitTop(s, ".")) acc = mul(acc, parseTerm(term));
  return acc;
}

function parseTerm(t: string): ParsedUnit {
  if (t.startsWith("sqrt(") && t.endsWith(")")) return mul(zero(), parseProduct(t.slice(5, -1)), 0.5);
  if (t.startsWith("(") && t.endsWith(")")) return parseProduct(t.slice(1, -1));
  if (ATOMS[t]) return ATOMS[t];
  const m = /^([A-Za-z_]+)(\d)$/.exec(t);
  if (m && ATOMS[m[1]]) return mul(zero(), ATOMS[m[1]], Number(m[2]));
  throw new Error(`dimensions: cannot read unit "${t}"`);
}

/** A unit string of benchmark/units.ts as exponents of the base quantities and its size in SI. A single "/" divides by everything after it. */
export function parseUnit(unit: string): ParsedUnit {
  const parts = splitTop(unit, "/");
  if (parts.length > 2) throw new Error(`dimensions: more than one "/" in "${unit}"`);
  const num = parseProduct(parts[0]);
  return parts.length === 1 ? num : mul(num, parseProduct(parts[1]), -1);
}

export const exponentsEqual = (a: Exponents, b: Exponents): boolean => BASES.every((k) => Math.abs(a[k] - b[k]) < 1e-12);
