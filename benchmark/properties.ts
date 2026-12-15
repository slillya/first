// Property checks that need no answer key (master plan section 12.1, board 11). Each is a function over the catalog
// (src/eng/catalog), so the test file and the scoreboard call the same code.
//
//   P1 unit invariance      the example run with plain numbers and with numeric arguments given in another unit of the same
//                           dimension through {value, unit} at the tool boundary (calc_run) agree to 1e-9 relative. It checks the
//                           unit conversion at the tool boundary, not the formula or the label: a wrong label of the right dimension
//                           (m for mm) converts consistently and passes.
//   P2 dimensional scaling  multiply every argument by the factor its dimension implies for random base scale factors (benchmark/
//                           dimensions.ts); every result must be the original times the factor of its own declared dimension.
//                           This fails a label of the wrong dimension (a length declared as a force). It cannot see a label of the
//                           right dimension with the wrong prefix (m for mm, N/m for N/mm): both scale the same way. Entries declare
//                           an exemption (empirical formula, table, built-in constant) or an adjustment (standard gravity: time
//                           scale = sqrt of the length scale) in the catalog.
//   P3 declared properties  monotonic, proportional and symmetric statements declared on catalog entries, tested over a range. It cannot
//                           catch a wrong coefficient that keeps the declared shape.
//   P4 tool boundary        runCalc never returns NaN or Infinity as a number; each numeric argument set in turn to 0, a negative
//                           value, 1e30 and the closed ends of its domain gives a clear error (CalcError) or finite results. A
//                           not-finite answer inside the declared domain fails unless the entry declares that argument with a reason
//                           (nonFinite), and a declaration no probe produces fails too.
// None of P1 to P4 can catch a wrong coefficient or a prefix error within one dimension; the unit labels are confirmed only where an
// independent declaration exists (benchmark/unitlabels.ts).
import { CALCS, CalcError, describeDomain, runCalc, runCalcDef, type CalcArg, type CalcDef, type CalcProperty } from "../src/eng/catalog";
import { callTool, createTools, defaultEnv } from "../server/mcp/tools";
import { BASES, scaleFactor, type ScaleFactors } from "./dimensions";
import { convert, knownUnits, toCanonical, fromCanonical, unitDimension } from "./units";

export const REL_TOL = 1e-9;

export interface Failure {
  id: string;
  message: string;
}
export interface CheckResult {
  tested: number;
  /** Entries not run, by reason. */
  exempt: Record<string, string[]>;
  failures: Failure[];
}

const near = (a: number, b: number, tol = REL_TOL): boolean => a === b || Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));

/** Compare two result values: numbers to a relative tolerance (also inside lists and objects), everything else exactly. */
export function sameValue(a: unknown, b: unknown, tol = REL_TOL): boolean {
  if (typeof a === "number" && typeof b === "number") return near(a, b, tol);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i], tol));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => k in b && sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], tol));
  }
  return a === b;
}

const resultsOf = (id: string, args: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(runCalc(id, args).results).map(([k, v]) => [k, v.value]));

// ---------------------------------------------------------------------------------------------------------------------
// P1

/** Other units of the same dimension an argument can be given in (a temperature difference only in another difference unit). */
function alternatives(unit: string): string[] {
  if (unit === "-") return [];
  if (unit === "count") return ["1"]; // the only other label a count may carry
  const dim = unitDimension(unit);
  return knownUnits().filter((u) => u !== unit && unitDimension(u) === dim && u !== "-");
}

export async function checkUnitInvariance(calcs: CalcDef[] = CALCS, passes = 2): Promise<CheckResult & { noConvertibleArgument: string[] }> {
  const tools = createTools(defaultEnv());
  const failures: Failure[] = [];
  const noConvertibleArgument: string[] = [];
  let tested = 0;
  for (const c of calcs) {
    const numeric = Object.entries(c.example.args).filter(([k, v]) => typeof v === "number" && (c.args[k].kind ?? "number") === "number" && alternatives(c.args[k].unit).length > 0);
    if (numeric.length === 0) {
      noConvertibleArgument.push(c.id);
      continue;
    }
    tested++;
    const plain = resultsOf(c.id, c.example.args);
    for (let pass = 0; pass < passes; pass++) {
      const args: Record<string, unknown> = { ...c.example.args };
      const given: string[] = [];
      for (const [k, v] of numeric) {
        const alts = alternatives(c.args[k].unit);
        const unit = alts[(pass * 7 + k.length) % alts.length];
        args[k] = { value: convert(v as number, c.args[k].unit, unit), unit };
        given.push(`${k} in ${unit}`);
      }
      const r = await callTool(tools, "calc_run", { id: c.id, args });
      const body = JSON.parse(r.text) as { error?: string; results?: Record<string, { value: unknown }> };
      if (r.isError || !body.results) {
        failures.push({ id: c.id, message: `P1: the tool refused the call with ${given.join(", ")}: ${body.error ?? r.text}`.slice(0, 400) });
        continue;
      }
      for (const [name, want] of Object.entries(plain)) {
        const got = body.results[name]?.value;
        if (!sameValue(want, got)) failures.push({ id: c.id, message: `P1: result ${name} is ${JSON.stringify(want)} with plain numbers and ${JSON.stringify(got)} with ${given.join(", ")}` });
      }
    }
  }
  return { tested, exempt: {}, failures, noConvertibleArgument };
}

// ---------------------------------------------------------------------------------------------------------------------
// P2

/** Small seeded generator: the check is deterministic. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string): number => [...s].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 7);

/** Random base scale factors, log-uniform between 0.6 and 3; with gravity the time scale is the square root of the length scale. */
export function randomScales(seed: number, gravity: boolean): ScaleFactors {
  const r = rng(seed);
  const s = {} as ScaleFactors;
  for (const b of BASES) s[b] = Math.exp(Math.log(0.6) + r() * (Math.log(3) - Math.log(0.6)));
  if (gravity) s.T = Math.sqrt(s.L);
  return s;
}

/** An absolute temperature scales as the thermodynamic temperature (kelvin) and is returned on its own scale; differences scale directly. */
function scaleNumber(x: number, unit: string, s: ScaleFactors): number {
  if (unit === "-") return x;
  const dim = unitDimension(unit);
  if (dim === "temperature") {
    const kelvin = toCanonical(x, unit) + 273.15;
    return fromCanonical(kelvin * s.Th - 273.15, unit);
  }
  return x * scaleFactor(dim, s);
}

function scaleDeep(v: unknown, unit: string, fields: Record<string, string> | undefined, s: ScaleFactors): unknown {
  if (typeof v === "number") return scaleNumber(v, unit, s);
  if (Array.isArray(v)) return v.map((x) => scaleDeep(x, unit, fields, s));
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fields ? (k in fields ? scaleDeep(x, fields[k], undefined, s) : x) : scaleDeep(x, unit, undefined, s)]));
  return v;
}

const outsideDomain = (x: number, d: { min?: number; max?: number; exclusiveMin?: number; exclusiveMax?: number }): boolean =>
  (d.exclusiveMin !== undefined && !(x > d.exclusiveMin)) || (d.min !== undefined && !(x >= d.min)) || (d.exclusiveMax !== undefined && !(x < d.exclusiveMax)) || (d.max !== undefined && !(x <= d.max));

/** The first scaled argument that a declared range excludes (a number, or a field of an object or list), or undefined. A whole-number limit is not a range and is left to the call. */
function leavesRange(c: CalcDef, args: Record<string, unknown>): string | undefined {
  for (const [k, v] of Object.entries(args)) {
    const a = c.args[k];
    if (!a) continue;
    if (typeof v === "number" && outsideDomain(v, a)) return `${k} = ${v.toPrecision(5)} (declared ${describeDomain(a)})`;
    const items = Array.isArray(v) ? v : [v];
    for (const it of items)
      if (it && typeof it === "object" && a.fieldDomains)
        for (const [f, d] of Object.entries(a.fieldDomains)) {
          const x = (it as Record<string, unknown>)[f];
          if (typeof x === "number" && outsideDomain(x, d)) return `${k}.${f} = ${x.toPrecision(5)} (declared ${describeDomain(d)})`;
        }
  }
  return undefined;
}

/** Scale-factor sets tried for one trial: the first is the seeded one; a set that takes a scaled argument out of its declared range is replaced by the next of this sequence. */
export const SCALE_SETS = 20;

export function checkDimensionalScaling(calcs: CalcDef[] = CALCS, trials = 3): CheckResult & { adjusted: Record<string, string[]>; replaced: number; replacedEntries: string[] } {
  let replaced = 0;
  const replacedEntries = new Set<string>();
  const failures: Failure[] = [];
  const adjusted: Record<string, string[]> = {};
  const exempt: Record<string, string[]> = {};
  let tested = 0;
  for (const c of calcs) {
    if (c.scaling?.kind === "exempt") {
      (exempt[c.scaling.why] ??= []).push(c.id);
      continue;
    }
    tested++;
    if (c.scaling) (adjusted[c.scaling.kind] ??= []).push(c.id);
    let plain: Record<string, unknown>;
    try {
      plain = resultsOf(c.id, c.example.args);
    } catch (e) {
      failures.push({ id: c.id, message: `P2: the example does not run: ${(e as Error).message.split("\n")[0]}` });
      continue;
    }
    for (let t = 0; t < trials; t++) {
      let s!: ScaleFactors;
      let factorOf!: (name: string) => number;
      let args: Record<string, unknown> = {};
      let out: string | undefined;
      for (let attempt = 0; attempt < SCALE_SETS; attempt++) {
        s = randomScales(hash(c.id) + t * 101 + attempt * 1000003, c.scaling?.kind === "gravity");
        if (c.scaling?.kind === "fixed-base") s[c.scaling.base] = 1;
        const extra = c.scaling?.kind === "variable-dimension" ? c.scaling : undefined;
        const sNow = s;
        factorOf = (name: string) => (extra && extra.quantities.includes(name) ? extra.factor(sNow, { ...c.example.args, ...plain }) : 1);
        args = {};
        for (const [k, v] of Object.entries(c.example.args)) {
          const scaled = scaleDeep(v, c.args[k].unit, c.args[k].fields, s);
          args[k] = typeof scaled === "number" ? scaled * factorOf(k) : scaled;
        }
        out = leavesRange(c, args);
        if (!out) break;
        replaced++;
        replacedEntries.add(c.id);
      }
      if (out) {
        failures.push({ id: c.id, message: `P2: none of ${SCALE_SETS} scale-factor sets keeps every scaled argument inside its declared range: ${out}` });
        continue;
      }
      const label = BASES.map((b) => `${b}=${s[b].toPrecision(4)}`).join(" ");
      let got: Record<string, unknown>;
      try {
        got = resultsOf(c.id, args);
      } catch (e) {
        failures.push({ id: c.id, message: `P2: with scales ${label} the call fails: ${(e as Error).message.split("\n")[0]}` });
        continue;
      }
      for (const [name, spec] of Object.entries(c.results)) {
        const want = spec.unit === "-" ? (typeof plain[name] === "number" ? (plain[name] as number) * factorOf(name) : plain[name]) : scaleDeep(plain[name], spec.unit, undefined, s);
        if (!sameValue(want, got[name]))
          failures.push({ id: c.id, message: `P2: result ${name} [${spec.unit}] is ${JSON.stringify(got[name])}, expected ${JSON.stringify(want)} (original ${JSON.stringify(plain[name])}) with scales ${label}` });
      }
    }
  }
  return { tested, exempt, failures, adjusted, replaced, replacedEntries: [...replacedEntries].sort() };
}

// ---------------------------------------------------------------------------------------------------------------------
// P3

const geometric = (lo: number, hi: number, n: number): number[] => Array.from({ length: n }, (_, i) => lo * (hi / lo) ** (i / (n - 1)));

function resultNumber(r: Record<string, unknown>, name: string): number {
  const v = r[name];
  if (typeof v !== "number") throw new Error(`result ${name} is not a number (${JSON.stringify(v)})`);
  return v;
}

export function checkProperty(c: CalcDef, p: CalcProperty): string | null {
  try {
    const base = c.example.args;
    const resultName = (p as { result?: string }).result ?? Object.keys(c.results)[0];
    if (p.kind === "symmetric") {
      const [a, b] = p.args;
      let va = base[a] as number;
      let vb = base[b] as number;
      if (typeof va !== "number" || typeof vb !== "number") return `arguments ${a} and ${b} must be numbers in the example`;
      // a swap of two equal values proves nothing: take two different nonzero values
      if (va === vb) [va, vb] = [va || 1, (vb || 1) * 1.3];
      const r1 = resultsOf(c.id, { ...base, [a]: va, [b]: vb });
      const r2 = resultsOf(c.id, { ...base, [a]: vb, [b]: va });
      const names = (p as { result?: string }).result ? [resultName] : Object.keys(c.results);
      for (const n of names) if (!sameValue(r1[n], r2[n])) return `${n}: ${JSON.stringify(r1[n])} with (${a}=${va}, ${b}=${vb}) but ${JSON.stringify(r2[n])} swapped`;
      return null;
    }
    const x0 = base[p.arg];
    if (typeof x0 !== "number" || x0 === 0) return `argument ${p.arg} must be a nonzero number in the example`;
    const [lo, hi] = p.over ?? [0.5, 2];
    let ms = geometric(lo, hi, 9);
    // a whole-number argument (teeth) takes whole-number values: the factors are those of the nearest whole numbers
    if (c.args[p.arg]?.integer) ms = [...new Set(ms.map((m) => Math.max(1, Math.round(x0 * m))))].sort((a, b) => a - b).map((v) => v / x0);
    const rs = ms.map((m) => resultNumber(resultsOf(c.id, { ...base, [p.arg]: x0 * m }), resultName));
    if (p.kind === "power") {
      const r0 = resultNumber(resultsOf(c.id, base), resultName);
      for (let i = 0; i < ms.length; i++) if (!near(rs[i], r0 * ms[i] ** p.exponent)) return `${resultName} at ${p.arg} x ${ms[i].toPrecision(4)} is ${rs[i]}, expected ${r0 * ms[i] ** p.exponent} for exponent ${p.exponent}`;
      return null;
    }
    for (let i = 1; i < rs.length; i++) {
      const up = p.kind === "increasing";
      if (up ? !(rs[i] > rs[i - 1]) : !(rs[i] < rs[i - 1])) return `${resultName} is ${rs[i - 1]} at ${p.arg} x ${ms[i - 1].toPrecision(4)} and ${rs[i]} at x ${ms[i].toPrecision(4)}: not ${p.kind}`;
    }
    return null;
  } catch (e) {
    return `the check could not run: ${(e as Error).message.split("\n")[0]}`;
  }
}

export interface PropertyCheck extends CheckResult {
  entries: number;
  statements: number;
  byKind: Record<string, number>;
}

export function checkDeclaredProperties(calcs: CalcDef[] = CALCS): PropertyCheck {
  const failures: Failure[] = [];
  let statements = 0;
  let entries = 0;
  const byKind: Record<string, number> = {};
  for (const c of calcs) {
    if (!c.properties?.length) continue;
    entries++;
    for (const p of c.properties) {
      statements++;
      byKind[p.kind] = (byKind[p.kind] ?? 0) + 1;
      const bad = checkProperty(c, p);
      if (bad) failures.push({ id: c.id, message: `P3: "${p.statement}": ${bad}` });
    }
  }
  return { tested: entries, entries, statements, byKind, exempt: {}, failures };
}

// ---------------------------------------------------------------------------------------------------------------------
// P4

const isFiniteDeep = (v: unknown): boolean =>
  typeof v === "number" ? Number.isFinite(v) : Array.isArray(v) ? v.every(isFiniteDeep) : v && typeof v === "object" ? Object.values(v).every(isFiniteDeep) : true;

/** Dimensions of a quantity that cannot be zero or negative in a physical situation. */
const POSITIVE_ONLY = new Set(["length", "area", "volume", "inertia4", "mass", "density", "time", "massInertia", "bendingRigidity", "stiffness", "torsionalStiffness"]);

export interface Probe {
  id: string;
  arg: string;
  probe: "zero" | "negative" | "huge" | "min" | "max";
  value: number;
  outcome: "error" | "finite";
}
export interface BoundaryCheck extends CheckResult {
  probes: number;
  errors: number;
  finite: number;
  /**
   * A length, area, mass, stiffness or similar given as 0 or a negative number that the entry accepted and answered with finite numbers:
   * only arguments whose domain says why (looseBecause: a coordinate, a load that may act either way, zero for "none added").
   * Any other one is a failure.
   */
  acceptedNonPositive: (Probe & { reason: string })[];
  /** A negative number in a result the catalog declares non-negative (a size, a mass, a frequency, a life), from any probe. Each is also a failure. */
  negativeResults: { id: string; call: string; result: string; value: number }[];
  /** Numeric arguments with no declared domain and no stated reason for having none. Each is also a failure. */
  undeclared: string[];
  /** Arguments whose not-finite answers an entry declares with a reason. */
  notFiniteDeclared: number;
}

/** Whether an argument has any declared limit, or a reason for having none. */
export const hasDomain = (a: CalcArg): boolean =>
  [a.min, a.max, a.exclusiveMin, a.exclusiveMax].some((x) => x !== undefined) || a.integer === true || a.minItems !== undefined || a.fieldDomains !== undefined || a.looseBecause !== undefined;

/** How the numeric arguments of the catalog are limited, counted once per argument (an argument counts under every kind that applies, bounded and integer separately). */
export function domainSummary(calcs: CalcDef[] = CALCS): Record<string, number> {
  const n: Record<string, number> = { arguments: 0, positive: 0, nonNegative: 0, bounded: 0, integer: 0, listLimits: 0, openWithReason: 0, undeclared: 0, crossArgumentChecks: 0 };
  for (const c of calcs) {
    if (c.check) n.crossArgumentChecks++;
    for (const a of Object.values(c.args)) {
      if (!["number", "number[]", "object"].includes(a.kind ?? "number")) continue;
      n.arguments++;
      if (!hasDomain(a)) n.undeclared++;
      if ((a.exclusiveMin ?? -1) >= 0 || (a.min ?? 0) > 0) n.positive++;
      else if (a.min === 0 && a.max === undefined && a.exclusiveMax === undefined && !a.looseBecause) n.nonNegative++;
      if (a.max !== undefined || a.exclusiveMax !== undefined || (a.min !== undefined && a.min !== 0) || (a.exclusiveMin !== undefined && a.exclusiveMin !== 0)) n.bounded++;
      if (a.integer) n.integer++;
      if (a.minItems !== undefined || a.fieldDomains) n.listLimits++;
      if (a.looseBecause) n.openWithReason++;
    }
  }
  return n;
}

export function checkToolBoundary(calcs: CalcDef[] = CALCS, run: (c: CalcDef, args: Record<string, unknown>) => ReturnType<typeof runCalcDef> = runCalcDef): BoundaryCheck {
  const failures: Failure[] = [];
  const acceptedNonPositive: BoundaryCheck["acceptedNonPositive"] = [];
  const negativeResults: BoundaryCheck["negativeResults"] = [];
  const undeclared: string[] = [];
  const nonFiniteSeen = new Set<string>();
  let probes = 0;
  let errors = 0;
  let finite = 0;
  for (const c of calcs) {
    for (const [k, spec] of Object.entries(c.args)) {
      if (["number", "number[]", "object"].includes(spec.kind ?? "number") && !hasDomain(spec)) {
        undeclared.push(`${c.id}.${k}`);
        failures.push({ id: c.id, message: `P4: argument "${k}" declares no domain (give its limits, or looseBecause with the reason it has none)` });
      }
      const v = c.example.args[k];
      const isList = Array.isArray(v) && v.every((x) => typeof x === "number");
      if (!(typeof v === "number" || isList) || (spec.kind ?? "number") === "object") continue;
      const base = typeof v === "number" ? v : (v as number[])[0];
      const cases: [Probe["probe"], number][] = [["zero", 0], ["negative", base === 0 ? -1 : -Math.abs(base)], ["huge", 1e30]];
      // the closed ends of the declared domain are inside it: an answer that is not finite there needs a stated reason too
      if (!isList) for (const [probe, value] of [["min", spec.min], ["max", spec.max]] as const) if (typeof value === "number" && !cases.some(([, x]) => x === value)) cases.push([probe, value]);
      for (const [probe, value] of cases) {
        probes++;
        const args = { ...c.example.args, [k]: isList ? (v as number[]).map(() => value) : value };
        const call = `${probe} ${k}=${value}`;
        try {
          const out = run(c, args);
          for (const [rn, r] of Object.entries(out.results)) {
            if (!isFiniteDeep(r.value)) failures.push({ id: c.id, message: `P4: ${call} returned a non-finite number in result ${rn}` });
            if (c.results[rn].nonNegative && typeof r.value === "number" && r.value < 0) {
              negativeResults.push({ id: c.id, call, result: rn, value: r.value });
              failures.push({ id: c.id, message: `P4: ${call} gave ${rn} = ${r.value}, but the result is declared non-negative` });
            }
          }
          finite++;
          if ((probe === "zero" || probe === "negative") && value <= 0 && spec.unit !== "-" && POSITIVE_ONLY.has(unitDimension(spec.unit))) {
            acceptedNonPositive.push({ id: c.id, arg: k, probe, value, outcome: "finite", reason: spec.looseBecause ?? "" });
            if (!spec.looseBecause) failures.push({ id: c.id, message: `P4: ${call} was accepted and answered, but ${k} is a size-like quantity with no stated reason to allow it` });
          }
        } catch (e) {
          if (e instanceof CalcError) {
            errors++;
            if (e.code === "not-finite") {
              nonFiniteSeen.add(`${c.id}.${k}`);
              if (!c.nonFinite?.[k]) failures.push({ id: c.id, message: `P4: ${call} is inside the declared domain but the answer is not a finite number, and the entry gives no reason (nonFinite.${k})` });
            }
          } else failures.push({ id: c.id, message: `P4: ${call} threw something other than a CalcError: ${(e as Error).message.split("\n")[0]}` });
        }
      }
    }
  }
  for (const c of calcs) for (const k of Object.keys(c.nonFinite ?? {})) if (!nonFiniteSeen.has(`${c.id}.${k}`)) failures.push({ id: c.id, message: `P4: nonFinite.${k} declares a not-finite answer that no probe produces; remove it` });
  const declared = calcs.reduce((n, c) => n + Object.keys(c.nonFinite ?? {}).length, 0);
  return { tested: calcs.length, exempt: {}, failures, probes, errors, finite, acceptedNonPositive, negativeResults, undeclared, notFiniteDeclared: declared };
}
