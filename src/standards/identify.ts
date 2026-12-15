// Identifying a hole: from a measured diameter (and whatever else is known) to ranked candidates with
// probabilities and the evidence for each. Bayes' rule over a list of hypotheses; every weight and ratio
// lives in MODEL below.
import { THREADS, Thread } from "./threads";
import { CLEARANCE_ROWS } from "./clearance";
import { SOCKET_HEAD_TABLE, FLAT_HEAD_TABLE, HEX_TABLE } from "./heads";
import { PINS_TABLE } from "./pins";
import { NUMBER_DRILLS, LETTER_DRILLS, FRACTIONAL_DRILLS, METRIC_DRILLS, Drill, nearestDrills } from "./drills";
import { featureKey, describeKey, CLEARANCE_KEY_SERIES } from "./keys";
import { readThreadNote, ThreadNoteResult, UnsupportedKind } from "./notes";
import { inchSpelling, IN } from "./types";

export type HoleClass = "tapped" | "clearance" | "dowel" | "drilled" | "plain";
export type ObservationKind = "exact-solid" | "mesh" | "measured-part";

/**
 * Every weight and ratio of the identifier. These are FIRST GUESSES (grade V0): chosen to be sensible, not
 * measured. They are to be replaced by counts from collected parts (package 99). Do not tune them to make
 * a test pass.
 */
export const MODEL = {
  grade: "V0" as const,
  /** standard uncertainty of the model itself: how far a real hole sits from its nominal value, mm */
  sModel: 0.005,
  /** prior probability of each class of hole before the measurement */
  classWeights: { tapped: 0.40, clearance: 0.30, dowel: 0.05, drilled: 0.15, plain: 0.10 } as Record<HoleClass, number>,
  /** a hole to be tapped is modelled at one of three diameters, with these weights */
  tappedDiameters: { tapDrill: 0.65, major: 0.20, minor: 0.15 },
  /** the plain hole of no standard size: flat density over this range of diameters, mm (support is every positive diameter; outside the range a warning is given) */
  flat: { min: 0.3, max: 50 },
  /**
   * Within-class weights of metric threads and metric clearance holes by preferred size (ISO 261). A GUESS, to be
   * replaced by counts: first-choice diameters weigh 1, second choice 0.3, third choice (all others) 0.1.
   * Inch sizes and every other class are uniform (weight 1).
   */
  preferred: {
    first: 1, second: 0.3, third: 0.1,
    firstChoice: [1, 1.2, 1.6, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 30, 36, 42, 48, 56, 64],
    secondChoice: [1.4, 1.8, 2.2, 3.5, 14, 18, 22, 27, 33, 39, 45, 52, 60],
  },
  /** likelihood ratios for bottom shape, by class (applied to a blind hole) */
  bottom: {
    cone: { tapped: 2.0, clearance: 0.5, dowel: 0.7, drilled: 1.5, plain: 1.0 },
    flat: { tapped: 0.8, clearance: 1.2, dowel: 1.0, drilled: 0.8, plain: 1.0 },
  } as Record<"cone" | "flat", Record<HoleClass, number>>,
  /** likelihood ratios for through against blind, by class */
  through: {
    through: { tapped: 0.9, clearance: 1.8, dowel: 0.8, drilled: 1.0, plain: 1.0 },
    blind: { tapped: 1.2, clearance: 0.4, dowel: 1.3, drilled: 1.0, plain: 1.0 },
  } as Record<"through" | "blind", Record<HoleClass, number>>,
  companion: {
    /** a head or nut recess coaxial with the hole: factor on every class that is not a clearance hole */
    otherClasses: { tapped: 0.4, dowel: 0.3, drilled: 0.5, plain: 0.5 } as Partial<Record<HoleClass, number>>,
    /** the recess matches a head of size S as listed in the table (within matchTolerance mm): factor on clearance holes for S */
    fitExact: 8,
    /** the recess is larger than the head of S by a plausible margin: factor on clearance holes for S */
    fitRange: 3,
    matchTolerance: 0.3,
    rangeRelative: 0.4, rangeAbsolute: 0.5,
    /** a stated angle that agrees with the screw's countersink angle (within angleTolerance degrees) */
    angleTolerance: 3,
    /** a hex pocket must be at least the nut's across-flats and at most this much more, mm */
    hexMargin: 1.0,
  },
  /** a clearance hole of size S in the mating part: factor on every tapped hole of nominal size S */
  mating: { factor: 8, tolerance: 0.06 },
  /** a thread note that parses: probability given to that thread whatever the diameter says, unless the diameter conflicts */
  statedProbability: 0.99,
  /** a note whose nearest modelled diameter is further than this many standard deviations from the measurement is reported as a conflict, not settled */
  noteConflictSigmas: 4,
  /** floor on sigma by kind of source, mm: a measured part cannot be trusted below 0.05 mm */
  sigmaFloor: { "exact-solid": 0, mesh: 0.02, "measured-part": 0.05 } as Record<ObservationKind, number>,
  /** the leading hypotheses are reported as inseparable when within this posterior ratio, or at the same diameter */
  ambiguityRatio: 3,
  sameDiameterTolerance: 0.001,
  /** unit system prior is 0.5; unitEvidence.inch = p multiplies inch keys by 2p and metric keys by 2(1 - p) */
  unit: {
    prior: 0.5,
    roundGivenDesign: 0.7, // chance a dimension is round in the unit the designer used
    tolerance: 0.004, // mm: how close to the grid counts as round
    inchGrids: [0.005 * IN, IN / 64], // mm
    mmGrids: [0.1], // multiples of 0.1 mm include 0.5 mm
    dependence: 0.5, // exponent on the summed log ratio: dimensions of one part are not independent
    min: 0.02, max: 0.98,
  },
  coverage: 0.999,
  maxCandidates: 12,
  nearbyThreads: 3,
};

/** Stated with every result: what the probabilities do and do not mean. */
export const CALIBRATION_STATEMENT =
  "Probabilities are computed from a guessed prior (V0). They were checked for calibration only against holes drawn from the model's own assumptions (arithmetic check); real holes scattered by 0.02 mm or cut 0.03 mm oversize are over-confident.";

/** Thrown for input that cannot be ranked: a typed error, never a ranking. */
export class HoleInputError extends Error {
  constructor(public field: string, message: string) { super(message); this.name = "HoleInputError"; }
}

// ----- hypotheses -----
export interface Alt { d: number; w: number; label: string; phrase: string }
export interface HypothesisInfo {
  key: string;
  cls: HoleClass;
  system: "inch" | "metric" | "neutral";
  alts: Alt[];
  nominal: string | null; // "M6" or "0.250": for matching screws, nuts and mating holes
  weight: number; // default within-class weight (preferred-size guess)
  prior: number; // default prior probability (class weight times share of the class)
}
const NONSTANDARD_KEY = "plain-hole/nonstandard/any";

function preferenceWeight(system: string, nominal: string | null): number {
  if (system !== "metric" || nominal === null) return 1;
  const D = Number(nominal.slice(1)), P = MODEL.preferred;
  return P.firstChoice.includes(D) ? P.first : P.secondChoice.includes(D) ? P.second : P.third;
}

function buildHypotheses(): HypothesisInfo[] {
  const raw: Omit<HypothesisInfo, "prior" | "weight">[] = [];
  const w = MODEL.tappedDiameters;
  for (const t of THREADS) {
    raw.push({
      key: t.key, cls: "tapped", system: t.system === "unified" ? "inch" : "metric", nominal: t.nominal,
      alts: [
        { d: t.tapDrill.diameter, w: w.tapDrill, label: `tap drill ${t.tapDrill.name}`, phrase: `a ${t.designation} tap drill` },
        { d: t.D, w: w.major, label: "major diameter", phrase: `a ${t.designation} hole cut at the major diameter` },
        { d: t.minorDiameter, w: w.minor, label: "basic minor diameter", phrase: `a ${t.designation} hole cut at the basic minor diameter` },
      ],
    });
  }
  for (const r of CLEARANCE_ROWS) {
    if (r.status === "disputed") continue; // left out of identification until settled
    for (const [c, d] of Object.entries(r.fits)) {
      raw.push({
        key: featureKey({ feature: "clearance-hole", series: CLEARANCE_KEY_SERIES[r.series], size: r.nominal, cls: c }), cls: "clearance", system: r.system, nominal: r.nominal,
        alts: [{ d, w: 1, label: `${c} clearance for ${r.label} (${r.series})`, phrase: `a ${r.label} ${c}-fit clearance hole${r.series === "inch-asme" ? " (ASME B18.2.8)" : r.series === "inch-shop" ? " (shop chart)" : ""}` }],
      });
    }
  }
  for (const r of PINS_TABLE.rows) raw.push({ key: featureKey({ feature: "dowel-hole", series: r.system, size: r.size }), cls: "dowel", system: r.system, nominal: null, alts: [{ d: r.diameter, w: 1, label: `${r.label} dowel pin`, phrase: `a hole for a ${r.label} dowel pin` }] });
  const drill = (series: string, size: string, dr: Drill, system: "inch" | "metric") =>
    raw.push({ key: featureKey({ feature: "drilled-hole", series, size }), cls: "drilled", system, nominal: null, alts: [{ d: dr.diameter, w: 1, label: `${dr.name} drill`, phrase: `a plain hole made with a ${dr.name}${series === "metric" ? " mm" : ""} drill` }] });
  for (const d of NUMBER_DRILLS) drill("number", d.name.slice(1), d, "inch");
  for (const d of LETTER_DRILLS) drill("letter", d.name, d, "inch");
  for (const d of FRACTIONAL_DRILLS) drill("fraction", inchSpelling(d.inches!), d, "inch");
  for (const d of METRIC_DRILLS) drill("metric", d.name, d, "metric");
  raw.push({ key: NONSTANDARD_KEY, cls: "plain", system: "neutral", nominal: null, alts: [] });

  const wt = raw.map((h) => (h.cls === "tapped" || h.cls === "clearance" ? preferenceWeight(h.system, h.nominal) : 1));
  const sum: Record<string, number> = {};
  raw.forEach((h, i) => { sum[h.cls] = (sum[h.cls] ?? 0) + wt[i]; });
  return raw.map((h, i) => ({ ...h, weight: wt[i], prior: (MODEL.classWeights[h.cls] * wt[i]) / sum[h.cls] }));
}
const HYPS: HypothesisInfo[] = buildHypotheses();
export const HYPOTHESES: readonly HypothesisInfo[] = HYPS;
export const NONSTANDARD = NONSTANDARD_KEY;

const FLAT_DENSITY = 1 / (MODEL.flat.max - MODEL.flat.min);

// Flattened alternatives for the hot loop.
const ALT_D = new Float64Array(HYPS.reduce((n, h) => n + h.alts.length, 0));
const ALT_W = new Float64Array(ALT_D.length);
const ALT_START = new Int32Array(HYPS.length + 1);
{
  let p = 0;
  HYPS.forEach((h, i) => { ALT_START[i] = p; for (const a of h.alts) { ALT_D[p] = a.d; ALT_W[p] = a.w; p++; } });
  ALT_START[HYPS.length] = p;
}
const HYP_INDEX = new Map(HYPS.map((h, i) => [h.key, i]));

// ----- ties between threads -----
/** Threads whose tap drills coincide (exact) or lie within 0.005 mm of each other (near). Frozen here; a test recomputes it. */
export interface ThreadTie { diameter: number; keys: string[]; exact: boolean }
export function computeThreadTies(): ThreadTie[] {
  const sorted = [...THREADS].sort((a, b) => a.tapDrill.diameter - b.tapDrill.diameter);
  const groups: Thread[][] = [];
  for (const t of sorted) {
    const g = groups[groups.length - 1];
    if (g && t.tapDrill.diameter - g[g.length - 1].tapDrill.diameter <= 0.005) g.push(t); else groups.push([t]);
  }
  return groups.filter((g) => g.length > 1).map((g) => ({
    diameter: g[0].tapDrill.diameter, keys: g.map((t) => t.key).sort(),
    exact: g[g.length - 1].tapDrill.diameter - g[0].tapDrill.diameter < 1e-6,
  }));
}

/**
 * Threads whose tap drills coincide (exact) or lie within 0.005 mm of each other (near). Typed here so that
 * a change to the tables cannot create or remove a tie unnoticed: a test compares it with computeThreadTies().
 * Exact ties get exactly equal probability from identifyHole: the tie is shown, never broken.
 */
export const KNOWN_TIES: ThreadTie[] = [
  { diameter: 1.5113, keys: ["thread-internal/UNC/0.073-64", "thread-internal/UNF/0.073-72"], exact: true },
  { diameter: 1.7780, keys: ["thread-internal/UNC/0.086-56", "thread-internal/UNF/0.086-64"], exact: true },
  { diameter: 3.4544, keys: ["thread-internal/UNC/0.164-32", "thread-internal/UNF/0.164-36"], exact: true },
  { diameter: 4.4958, keys: ["thread-internal/M/M5x0.5", "thread-internal/UNC/0.216-24"], exact: false },
  { diameter: 13.0969, keys: ["thread-internal/UNEF/0.563-24", "thread-internal/UNF/0.563-18"], exact: true },
  { diameter: 14.6844, keys: ["thread-internal/UNEF/0.625-24", "thread-internal/UNF/0.625-18"], exact: true },
  { diameter: 19.4469, keys: ["thread-internal/UNC/0.875-9", "thread-internal/UNEF/0.813-20"], exact: true },
  { diameter: 25.0, keys: ["thread-internal/M/M27x2", "thread-internal/UNC/1.125-7"], exact: false },
];

// ----- observation, options, result -----
export interface Companion { kind: "counterbore" | "countersink" | "hex-pocket" | "mating-clearance-hole"; diameter: number; depth?: number; angle?: number }
export interface HoleObservation {
  diameter: number; // mm, or inches when unit is "in"
  sigma: number; // same unit as diameter; standard uncertainty of the measured diameter; 0 means exact
  /** unit of diameter, sigma, depth and companion diameters; default "mm". Say "in" for inches. */
  unit?: "mm" | "in";
  /** where the numbers come from; sets a floor on sigma (measured part: at least 0.05 mm) */
  kind?: ObservationKind;
  depth?: number;
  through?: boolean;
  bottom?: "flat" | "cone" | "unknown";
  unitEvidence?: { inch: number };
  companions?: Companion[];
  threadNote?: string;
}
export interface IdentifyOptions {
  /** weight per key (replaces the default weight of that key; a key not listed keeps its default); a later package supplies these from counts */
  priors?: Record<string, number>;
  coverage?: number;
  maxCandidates?: number;
  /** return every hypothesis as a candidate (slow: for tests) */
  full?: boolean;
}
export interface Evidence { kind: "prior" | "diameter" | "unit-system" | "bottom" | "through" | "companion" | "mating" | "thread-note"; detail: string; factor: number }
export interface Candidate { key: string; probability: number; expectedDiameter: number | null; evidence: Evidence[] }
export interface NearbyThread { key: string; probability: number; expectedDiameter: number; distance: number; which: string }
export interface Ambiguity {
  members: { key: string; probability: number; expectedDiameter: number | null; phrase: string }[];
  sameDiameter: boolean;
  /** one sentence: what the leading hypotheses are and that diameter alone cannot separate them */
  text: string;
  /** what would separate them */
  separators: string[];
}
export interface NoteStatus {
  note: string;
  result: ThreadNoteResult["kind"];
  /** set for a note that settled a thread, or that conflicts with the diameter */
  stated?: string;
  unsupported?: UnsupportedKind;
  conflict?: { stated: string; statedNearestDiameter: number; distance: number; diameterFits: string };
  text: string;
}
export interface Identification {
  candidates: Candidate[];
  other: { probability: number; count: number };
  /** the threads whose tap drill is closest to the measurement but which are not in `candidates` */
  nearby: NearbyThread[];
  warnings: string[];
  /** set when the leading hypotheses cannot be separated by the diameter */
  ambiguity: Ambiguity | null;
  noteStatus: NoteStatus | null;
  /** the inputs as used, in mm */
  input: { diameter: number; sigma: number; sigmaRaisedFrom: number | null; kind: ObservationKind | null };
  modelGrade: "V0";
  calibration: string;
}

// ----- input -----
function validate(obs: HoleObservation, options?: IdentifyOptions): { x: number; sigma: number; sigmaRaisedFrom: number | null; companions: Companion[]; warnings: string[] } {
  const warnings: string[] = [];
  const unit = obs.unit ?? "mm";
  if (unit !== "mm" && unit !== "in") throw new HoleInputError("unit", `unit must be "mm" or "in", got ${String(unit)}`);
  const f = unit === "in" ? IN : 1;
  if (typeof obs.diameter !== "number" || !Number.isFinite(obs.diameter) || obs.diameter <= 0) throw new HoleInputError("diameter", `diameter must be a finite number greater than 0, got ${String(obs.diameter)}`);
  if (typeof obs.sigma !== "number" || !Number.isFinite(obs.sigma) || obs.sigma < 0) throw new HoleInputError("sigma", `sigma must be a finite number of at least 0 (0 means exact), got ${String(obs.sigma)}`);
  if (obs.unitEvidence !== undefined && (typeof obs.unitEvidence.inch !== "number" || !Number.isFinite(obs.unitEvidence.inch) || obs.unitEvidence.inch < 0 || obs.unitEvidence.inch > 1))
    throw new HoleInputError("unitEvidence", `unitEvidence.inch must be in [0, 1], got ${String(obs.unitEvidence.inch)}`);
  if (obs.kind !== undefined && !Object.hasOwn(MODEL.sigmaFloor, obs.kind)) throw new HoleInputError("kind", `kind must be exact-solid, mesh or measured-part, got ${String(obs.kind)}`);
  for (const c of obs.companions ?? []) if (typeof c.diameter !== "number" || !Number.isFinite(c.diameter) || c.diameter <= 0) throw new HoleInputError("companions", `companion diameter must be a finite number greater than 0, got ${String(c.diameter)}`);
  if (options) {
    if (options.maxCandidates !== undefined && (!Number.isInteger(options.maxCandidates) || options.maxCandidates < 1)) throw new HoleInputError("maxCandidates", "maxCandidates must be an integer of at least 1");
    if (options.coverage !== undefined && !(options.coverage > 0 && options.coverage <= 1)) throw new HoleInputError("coverage", "coverage must be in (0, 1]");
    if (options.priors) for (const [k, v] of Object.entries(options.priors)) if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new HoleInputError("priors", `prior weight for ${k} must be finite and at least 0`);
  }
  const x = obs.diameter * f;
  let sigma = obs.sigma * f, raised: number | null = null;
  if (obs.kind) {
    const floor = MODEL.sigmaFloor[obs.kind];
    if (sigma < floor) { raised = sigma; sigma = floor; warnings.push(`sigma raised from ${fmt(raised)} to ${fmt(floor)} mm: the floor for a ${obs.kind}`); }
  }
  if (x < MODEL.flat.min || x > MODEL.flat.max) warnings.push(`diameter ${fmt(x)} mm is outside the 0.3 to 50 mm the tables cover${unit === "mm" && x < MODEL.flat.min ? "; if the number is in inches, pass unit: \"in\"" : ""}`);
  const companions = (obs.companions ?? []).map((c) => ({ ...c, diameter: c.diameter * f }));
  return { x, sigma, sigmaRaisedFrom: raised, companions, warnings };
}

// ----- context factors -----
interface Ctx {
  classFactor: Record<HoleClass, number>;
  classEvidence: Record<HoleClass, Evidence[]>;
  clearanceBoost: Map<string, { factor: number; evidence: Evidence[] }>;
  tappedBoost: Map<string, { factor: number; evidence: Evidence[] }>;
  warnings: string[];
}
const CLASSES: HoleClass[] = ["tapped", "clearance", "dowel", "drilled", "plain"];
const CLASS_NAME: Record<HoleClass, string> = { tapped: "tapped", clearance: "clearance", dowel: "dowel", drilled: "plain standard-drill", plain: "plain no-standard-size" };

function buildContext(obs: HoleObservation, companions: Companion[]): Ctx {
  const classFactor = {} as Record<HoleClass, number>;
  const classEvidence = {} as Record<HoleClass, Evidence[]>;
  for (const c of CLASSES) { classFactor[c] = 1; classEvidence[c] = []; }
  const warnings: string[] = [];
  const add = (c: HoleClass, e: Evidence) => { classFactor[c] *= e.factor; classEvidence[c].push(e); };

  const blind = obs.through === false || (obs.through === undefined && (obs.bottom === "cone" || obs.bottom === "flat"));
  if (obs.through === true) {
    if (obs.bottom && obs.bottom !== "unknown") warnings.push("bottom shape ignored: the hole is through");
    for (const c of CLASSES) add(c, { kind: "through", detail: "through hole", factor: MODEL.through.through[c] });
  } else if (blind) {
    for (const c of CLASSES) add(c, { kind: "through", detail: "blind hole", factor: MODEL.through.blind[c] });
    if (obs.bottom === "cone" || obs.bottom === "flat") {
      for (const c of CLASSES) add(c, { kind: "bottom", detail: `${obs.bottom} bottom`, factor: MODEL.bottom[obs.bottom][c] });
    }
  }

  const clearanceBoost = new Map<string, { factor: number; evidence: Evidence[] }>();
  const tappedBoost = new Map<string, { factor: number; evidence: Evidence[] }>();
  const boost = (m: Map<string, { factor: number; evidence: Evidence[] }>, done: Set<string>, nominal: string, e: Evidence) => {
    if (done.has(nominal)) return; // one boost per screw size per companion, whatever the number of charts that list it
    done.add(nominal);
    const cur = m.get(nominal) ?? { factor: 1, evidence: [] };
    cur.factor *= e.factor; cur.evidence.push(e); m.set(nominal, cur);
  };
  const C = MODEL.companion;
  let recess = false;
  for (const comp of companions) {
    const c = comp.diameter;
    const done = new Set<string>();
    if (comp.kind === "counterbore") {
      recess = true;
      for (const r of SOCKET_HEAD_TABLE.rows) {
        const dk = r.headDiameter;
        if (r.cbDiameter !== null && Math.abs(c - r.cbDiameter) <= C.matchTolerance) {
          boost(clearanceBoost, done, r.nominal, { kind: "companion", detail: `coaxial counterbore ${fmt(c)} mm matches the counterbore for an ${r.label} socket head cap screw (${fmt(r.cbDiameter)} mm)`, factor: C.fitExact });
        } else if (c >= dk && c <= dk * (1 + C.rangeRelative) + C.rangeAbsolute) {
          boost(clearanceBoost, done, r.nominal, { kind: "companion", detail: `coaxial counterbore ${fmt(c)} mm can seat an ${r.label} socket head (head ${fmt(dk)} mm)`, factor: C.fitRange });
        }
      }
    } else if (comp.kind === "countersink") {
      recess = true;
      for (const r of FLAT_HEAD_TABLE.rows) {
        if (comp.angle !== undefined && Math.abs(comp.angle - r.angle) > C.angleTolerance) continue;
        const lo = (r.actualMin ?? r.theoreticalMax * 0.93) * 0.97, hi = r.theoreticalMax * 1.1 + 0.3;
        if (c >= lo && c <= hi) {
          const angleNote = comp.angle !== undefined ? ` at ${comp.angle} degrees` : "";
          boost(clearanceBoost, done, r.nominal, { kind: "companion", detail: `coaxial countersink ${fmt(c)} mm${angleNote} fits an ${r.label} flat head screw (${r.series}, sharp-edge head ${fmt(r.theoreticalMax)} mm, ${r.angle} degrees)`, factor: C.fitExact });
        }
      }
    } else if (comp.kind === "hex-pocket") {
      recess = true;
      for (const r of HEX_TABLE.rows) {
        for (const af of [r.nutAcrossFlats, r.boltAcrossFlats]) {
          if (af !== null && c >= af && c <= af + C.hexMargin) {
            boost(clearanceBoost, done, r.nominal, { kind: "companion", detail: `coaxial hex pocket ${fmt(c)} mm across flats holds a ${r.label} nut or bolt head (${fmt(af)} mm)`, factor: C.fitRange });
            break;
          }
        }
      }
    } else if (comp.kind === "mating-clearance-hole") {
      for (const r of CLEARANCE_ROWS) {
        if (r.status === "disputed") continue;
        for (const [cls, d] of Object.entries(r.fits)) {
          if (Math.abs(d - c) <= MODEL.mating.tolerance) {
            boost(tappedBoost, done, r.nominal, { kind: "mating", detail: `the mating part has a ${fmt(c)} mm clearance hole, the ${cls} clearance for ${r.label} (${fmt(d)} mm, ${r.series})`, factor: MODEL.mating.factor });
            break;
          }
        }
      }
    }
  }
  if (recess) {
    for (const c of CLASSES) {
      const f = C.otherClasses[c];
      if (f !== undefined) add(c, { kind: "companion", detail: "a head, nut or screw recess is coaxial with the hole: such holes are mostly clearance holes", factor: f });
    }
  }
  return { classFactor, classEvidence, clearanceBoost, tappedBoost, warnings };
}
const fmt = (x: number) => String(Math.round(x * 10000) / 10000);
const sig2 = (p: number) => (p === 0 ? "0" : String(Number(p.toPrecision(2))));

function unitFactors(obs: HoleObservation): { inch: number; metric: number } | null {
  if (!obs.unitEvidence) return null;
  const p = obs.unitEvidence.inch;
  return { inch: 2 * p, metric: 2 * (1 - p) };
}

// ----- scoring -----
interface Scored { weights: Float64Array; lik: Float64Array; ctx: Ctx; priors: Float64Array; total: number; x: number; sigma: number }
function priorsFor(options?: IdentifyOptions): Float64Array {
  const p = new Float64Array(HYPS.length);
  if (!options?.priors) { HYPS.forEach((h, i) => { p[i] = h.prior; }); return p; }
  const sum: Record<string, number> = {};
  const wt = HYPS.map((h) => (Object.hasOwn(options.priors!, h.key) ? options.priors![h.key] : h.weight));
  HYPS.forEach((h, i) => { sum[h.cls] = (sum[h.cls] ?? 0) + wt[i]; });
  HYPS.forEach((h, i) => { p[i] = sum[h.cls] > 0 ? (MODEL.classWeights[h.cls] * wt[i]) / sum[h.cls] : 0; });
  return p;
}
const DEFAULT_PRIORS = priorsFor();

function score(obs: HoleObservation, v: { x: number; sigma: number; companions: Companion[] }, options?: IdentifyOptions): Scored {
  const x = v.x, vr = v.sigma * v.sigma + MODEL.sModel * MODEL.sModel;
  const norm = 1 / Math.sqrt(2 * Math.PI * vr), inv = 1 / (2 * vr);
  const ctx = buildContext(obs, v.companions);
  const uf = unitFactors(obs);
  const priors = options?.priors ? priorsFor(options) : DEFAULT_PRIORS;
  const n = HYPS.length;
  const weights = new Float64Array(n), lik = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const h = HYPS[i];
    let L = 0;
    if (h.alts.length === 0) L = FLAT_DENSITY; // support: every positive diameter
    else for (let a = ALT_START[i]; a < ALT_START[i + 1]; a++) { const z = x - ALT_D[a]; L += ALT_W[a] * norm * Math.exp(-z * z * inv); }
    lik[i] = L;
    let f = ctx.classFactor[h.cls];
    if (uf && h.system !== "neutral") f *= h.system === "inch" ? uf.inch : uf.metric;
    if (h.nominal !== null) {
      if (h.cls === "clearance") f *= ctx.clearanceBoost.get(h.nominal)?.factor ?? 1;
      else if (h.cls === "tapped") f *= ctx.tappedBoost.get(h.nominal)?.factor ?? 1;
    }
    const wgt = priors[i] * L * f;
    weights[i] = wgt; total += wgt;
  }
  return { weights, lik, ctx, priors, total, x, sigma: v.sigma };
}

interface NoteInfo { read: ThreadNoteResult; text: string }
function readNote(obs: HoleObservation): NoteInfo | null {
  if (obs.threadNote === undefined || obs.threadNote.trim() === "") return null;
  return { read: readThreadNote(obs.threadNote), text: obs.threadNote.trim() };
}
function nearestAltDistance(h: HypothesisInfo, x: number): { alt: Alt; distance: number } | null {
  let best: Alt | null = null, bd = Infinity;
  for (const a of h.alts) { const d = Math.abs(a.d - x); if (d < bd) { bd = d; best = a; } }
  return best ? { alt: best, distance: bd } : null;
}
/** Does the note settle a thread (probability fixed), conflict with the diameter, or do nothing? */
function noteDecision(note: NoteInfo | null, sc: Scored): { settle: number | null; conflict: NoteStatus["conflict"] | null } {
  if (!note || note.read.kind !== "thread") return { settle: null, conflict: null };
  const si = HYP_INDEX.get(note.read.thread.key)!;
  const near = nearestAltDistance(HYPS[si], sc.x)!;
  const sd = Math.sqrt(sc.sigma * sc.sigma + MODEL.sModel * MODEL.sModel);
  if (near.distance > MODEL.noteConflictSigmas * sd) return { settle: null, conflict: { stated: note.read.thread.designation, statedNearestDiameter: near.alt.d, distance: near.distance, diameterFits: "" } };
  return { settle: si, conflict: null };
}

function probabilities(sc: Scored, settle: number | null): Float64Array {
  const n = HYPS.length;
  const p = new Float64Array(n);
  if (sc.total > 0) for (let i = 0; i < n; i++) p[i] = sc.weights[i] / sc.total;
  else for (let i = 0; i < n; i++) p[i] = HYPS[i].prior;
  if (settle !== null) {
    const rest = 1 - p[settle], ps = MODEL.statedProbability;
    for (let i = 0; i < n; i++) p[i] = i === settle ? ps : rest > 0 ? (p[i] * (1 - ps)) / rest : (1 - ps) / (n - 1);
  }
  return p;
}

/** The single most probable hypothesis (first of equals), one pass, for large simulations. Ignores any thread note. */
export function topHypothesis(obs: HoleObservation, options?: IdentifyOptions): { key: string; probability: number } {
  const v = validate(obs, options);
  const p = probabilities(score(obs, v, options), null);
  let b = 0;
  for (let i = 1; i < p.length; i++) if (p[i] > p[b]) b = i;
  return { key: HYPS[b].key, probability: p[b] };
}

/** Posterior probability of every hypothesis, largest first. Light: no evidence strings. Ignores any thread note. */
export function posteriorAll(obs: HoleObservation, options?: IdentifyOptions): { key: string; probability: number }[] {
  const v = validate(obs, options);
  const p = probabilities(score(obs, v, options), null);
  return HYPS.map((h, i) => ({ key: h.key, probability: p[i] })).sort((a, b) => b.probability - a.probability || (a.key < b.key ? -1 : 1));
}

function evidenceFor(i: number, obs: HoleObservation, sc: Scored, note: NoteInfo | null, settled: boolean): { evidence: Evidence[]; expected: number | null } {
  const h = HYPS[i];
  const ev: Evidence[] = [];
  ev.push({ kind: "prior", detail: `${CLASS_NAME[h.cls]} holes carry ${MODEL.classWeights[h.cls]} of the prior, shared over their keys by a guessed preferred-size weight: this key ${sig2(h.prior)}`, factor: sc.priors[i] });
  let expected: number | null = null;
  if (h.alts.length === 0) {
    ev.push({ kind: "diameter", detail: `measured ${fmt(sc.x)} mm, sigma ${fmt(sc.sigma)}: flat density over ${MODEL.flat.min} to ${MODEL.flat.max} mm`, factor: 1 });
  } else {
    const v = sc.sigma * sc.sigma + MODEL.sModel * MODEL.sModel;
    let bestC = -1, bestAlt = h.alts[0];
    for (const a of h.alts) { const c = a.w * Math.exp(-((sc.x - a.d) ** 2) / (2 * v)); if (c > bestC) { bestC = c; bestAlt = a; } }
    expected = bestAlt.d;
    const dev = sc.x - bestAlt.d;
    ev.push({
      kind: "diameter",
      detail: `measured ${fmt(sc.x)} mm (sigma ${fmt(sc.sigma)}), expected ${fmt(bestAlt.d)} mm as ${bestAlt.label}: difference ${fmt(dev)} mm, ${fmt(dev / Math.sqrt(v))} standard deviations (with model spread ${MODEL.sModel} mm); factor is the likelihood against a hole of no standard size`,
      factor: sc.lik[i] / FLAT_DENSITY,
    });
  }
  const uf = unitFactors(obs);
  if (uf && h.system !== "neutral") ev.push({ kind: "unit-system", detail: `probability the part was designed in inches ${obs.unitEvidence!.inch}; this is an ${h.system} size`, factor: h.system === "inch" ? uf.inch : uf.metric });
  for (const e of sc.ctx.classEvidence[h.cls]) ev.push(e);
  if (h.nominal !== null) {
    const b = h.cls === "clearance" ? sc.ctx.clearanceBoost.get(h.nominal) : h.cls === "tapped" ? sc.ctx.tappedBoost.get(h.nominal) : undefined;
    if (b) for (const e of b.evidence) ev.push(e);
  }
  if (note?.read.kind === "thread" && note.read.thread.key === h.key) {
    if (settled) ev.push({ kind: "thread-note", detail: `stated in the file: "${note.text}" (settles it: probability fixed at ${MODEL.statedProbability} whatever the diameter says)`, factor: MODEL.statedProbability / (1 - MODEL.statedProbability) });
    else ev.push({ kind: "thread-note", detail: `the file says "${note.text}" but the diameter does not fit it: not settled (factor 1)`, factor: 1 });
  }
  return { evidence: ev, expected };
}

function bestAltFor(i: number, x: number, sigma: number): { alt: Alt; d: number } | null {
  const h = HYPS[i];
  if (h.alts.length === 0) return null;
  const v = sigma * sigma + MODEL.sModel * MODEL.sModel;
  let bestC = -1, best = h.alts[0];
  for (const a of h.alts) { const c = a.w * Math.exp(-((x - a.d) ** 2) / (2 * v)); if (c > bestC) { bestC = c; best = a; } }
  return { alt: best, d: best.d };
}

function joinOr(xs: string[]): string { return xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`; }

function buildAmbiguity(order: number[], p: Float64Array, obs: HoleObservation, companions: Companion[], sc: Scored): Ambiguity | null {
  const top = order[0];
  const topAlt = bestAltFor(top, sc.x, sc.sigma);
  const members: Ambiguity["members"] = [];
  for (const i of order) {
    if (p[i] < p[top] * 0.02) break;
    const a = bestAltFor(i, sc.x, sc.sigma);
    const same = a !== null && topAlt !== null && Math.abs(a.d - topAlt.d) <= MODEL.sameDiameterTolerance;
    if (p[i] >= p[top] / MODEL.ambiguityRatio || same) members.push({ key: HYPS[i].key, probability: p[i], expectedDiameter: a?.d ?? null, phrase: a ? a.alt.phrase : "a hole of no standard size" });
  }
  if (members.length < 2) return null;
  const ds = members.map((m) => m.expectedDiameter).filter((d): d is number => d !== null);
  const sameDiameter = ds.length === members.length && Math.max(...ds) - Math.min(...ds) <= MODEL.sameDiameterTolerance;
  let what: string;
  if (sameDiameter) {
    const dr = nearestDrills(ds[0], 1)[0];
    what = Math.abs(dr.delta) < 0.002 ? `the same drill (${dr.drill.series === "metric" ? `${dr.drill.name} mm` : dr.drill.name})` : `the same diameter (${fmt(ds[0])} mm)`;
  } else what = `diameters within ${fmt(Math.max(...ds) - Math.min(...ds))} mm of each other, which the measurement cannot resolve`;
  const classes = new Set(members.map((m) => HYPS[HYP_INDEX.get(m.key)!].cls));
  const separators: string[] = [];
  if (classes.has("tapped")) { separators.push("a thread note in the file"); separators.push("the mating part: a clearance hole of the screw size"); }
  if (classes.has("tapped") && (classes.has("drilled") || classes.has("clearance") || classes.has("plain")) && (obs.bottom === undefined || obs.bottom === "unknown")) separators.push("a blind hole with a drill point (favours a tapped or plain drilled hole)");
  if ((classes.has("clearance") || classes.has("tapped")) && companions.length === 0) separators.push("a counterbore or countersink coaxial with the hole (favours a clearance hole)");
  if (classes.has("clearance") && obs.through === undefined) separators.push("whether the hole is through");
  if (separators.length === 0) separators.push("a more exact measurement, or the part's other dimensions");
  return { members, sameDiameter, text: `${joinOr(members.map((m) => m.phrase))}: ${what}; diameter alone cannot tell`, separators };
}

/** Rank the hypotheses for a measured hole. Throws HoleInputError for input that cannot be ranked. */
export function identifyHole(obs: HoleObservation, options?: IdentifyOptions): Identification {
  const v = validate(obs, options);
  const sc = score(obs, v, options);
  const note = readNote(obs);
  const dec = noteDecision(note, sc);
  const p = probabilities(sc, dec.settle);
  const warnings = [...v.warnings, ...sc.ctx.warnings];

  const order = Array.from(p.keys()).sort((a, b) => p[b] - p[a] || (HYPS[a].key < HYPS[b].key ? -1 : 1));
  let noteStatus: NoteStatus | null = null;
  if (note) {
    const r = note.read;
    if (r.kind === "thread") {
      if (dec.conflict) {
        const topKey = order[0];
        const diameterFits = HYPS[topKey].key === NONSTANDARD_KEY ? "a hole of no standard size" : (bestAltFor(topKey, sc.x, sc.sigma)?.alt.phrase ?? HYPS[topKey].key);
        noteStatus = {
          note: note.text, result: "thread", stated: r.thread.key,
          conflict: { ...dec.conflict, diameterFits },
          text: `the note says ${r.thread.designation} (${r.thread.series}), nearest modelled diameter ${fmt(dec.conflict.statedNearestDiameter)} mm; the measured ${fmt(sc.x)} mm is ${fmt(dec.conflict.distance)} mm away and fits ${diameterFits}. Not settled: both are shown`,
        };
        warnings.push(`thread note conflicts with the diameter: ${noteStatus.text}`);
      } else {
        noteStatus = { note: note.text, result: "thread", stated: r.thread.key, text: `thread note read as ${r.thread.designation} (${r.thread.series}): settled` };
        for (const n of r.notes) warnings.push(`thread note: ${n}`);
      }
    } else if (r.kind === "unsupported") {
      noteStatus = { note: note.text, result: "unsupported", unsupported: r.what, text: `thread note "${note.text}" is not a plain internal thread: ${r.detail}. Not supported: no thread was pinned` };
      warnings.push(noteStatus.text);
    } else if (r.kind === "external") {
      noteStatus = { note: note.text, result: "external", text: `thread note "${note.text}": ${r.detail}` };
      warnings.push(noteStatus.text);
    } else if (r.kind === "series-mismatch") {
      noteStatus = { note: note.text, result: "series-mismatch", text: `thread note "${note.text}": ${r.detail}. Not settled` };
      warnings.push(noteStatus.text);
    } else if (r.kind === "unlisted") {
      noteStatus = { note: note.text, result: "unlisted", text: `thread note "${note.text}": ${r.detail}` };
      warnings.push(noteStatus.text);
    } else {
      noteStatus = { note: note.text, result: "unreadable", text: `thread note "${note.text}" could not be read and was ignored` };
      warnings.push(noteStatus.text);
    }
  }
  if (sc.total <= 0) warnings.push("the measured diameter is impossible under every hypothesis; prior shown");

  const coverage = options?.coverage ?? MODEL.coverage, max = options?.maxCandidates ?? MODEL.maxCandidates;
  const picked: number[] = [];
  let cum = 0;
  if (options?.full) picked.push(...order);
  else for (const i of order) { if (picked.length >= max || cum >= coverage) break; picked.push(i); cum += p[i]; }
  if (dec.conflict && note?.read.kind === "thread") { // give both: the stated thread is always listed
    const si = HYP_INDEX.get(note.read.thread.key)!;
    if (!picked.includes(si)) picked.push(si);
  }
  const settled = dec.settle !== null;
  const candidates: Candidate[] = picked.map((i) => {
    const e = evidenceFor(i, obs, sc, note, settled);
    return { key: HYPS[i].key, probability: p[i], expectedDiameter: e.expected, evidence: e.evidence };
  });
  const shown = new Set(picked);
  let rest = 0;
  for (const i of order) if (!shown.has(i)) rest += p[i];
  const nearby: NearbyThread[] = [];
  if (!options?.full) {
    // nearest by the tap drill (the first-choice diameter of a thread), so "M6 (tap drill 5.0 mm, 0.105 mm away)" is what is listed
    const near: { i: number; distance: number; alt: Alt }[] = [];
    HYPS.forEach((h, i) => {
      if (h.cls !== "tapped" || shown.has(i)) return;
      near.push({ i, distance: Math.abs(h.alts[0].d - sc.x), alt: h.alts[0] });
    });
    near.sort((a, b) => a.distance - b.distance || (HYPS[a.i].key < HYPS[b.i].key ? -1 : 1));
    for (const n of near.slice(0, MODEL.nearbyThreads)) nearby.push({ key: HYPS[n.i].key, probability: p[n.i], expectedDiameter: n.alt.d, distance: n.distance, which: n.alt.label });
  }
  const ambiguity = settled ? null : buildAmbiguity(order, p, obs, v.companions, sc);
  return {
    candidates, other: { probability: Math.max(0, rest), count: HYPS.length - picked.length }, nearby, warnings, ambiguity, noteStatus,
    input: { diameter: sc.x, sigma: sc.sigma, sigmaRaisedFrom: v.sigmaRaisedFrom, kind: obs.kind ?? null },
    modelGrade: MODEL.grade, calibration: CALIBRATION_STATEMENT,
  };
}

/** Plain text for a result: probabilities to two significant figures, the prior marked as guessed. */
export function formatIdentification(r: Identification): string {
  const lines: string[] = [];
  lines.push(`measured ${fmt(r.input.diameter)} mm, sigma ${fmt(r.input.sigma)} mm${r.input.kind ? ` (${r.input.kind})` : ""}; prior: guessed (${r.modelGrade})`);
  for (const c of r.candidates) {
    lines.push(`${sig2(c.probability).padStart(7)}  ${c.key}${c.key === NONSTANDARD ? " (no standard size)" : ` (${describeKey(c.key)})`}${c.expectedDiameter !== null ? `  expects ${c.expectedDiameter.toFixed(4)} mm` : ""}`);
  }
  lines.push(`${sig2(r.other.probability).padStart(7)}  other (${r.other.count} keys)`);
  for (const n of r.nearby) lines.push(`  nearby: ${n.key} (${describeKey(n.key)}) p=${sig2(n.probability)}, ${n.which} ${n.expectedDiameter.toFixed(4)} mm, ${n.distance.toFixed(4)} mm away`);
  if (r.ambiguity) lines.push(`CANNOT SEPARATE: ${r.ambiguity.text}. What would separate them: ${r.ambiguity.separators.join("; ")}.`);
  if (r.noteStatus) lines.push(`thread note: ${r.noteStatus.text}`);
  for (const w of r.warnings) if (!r.noteStatus || !w.includes(r.noteStatus.text)) lines.push(`warning: ${w}`);
  lines.push(`calibration: ${r.calibration}`);
  return lines.join("\n");
}

// ----- unit system from a part's dimensions -----
/**
 * Probability the part was designed in inches, from how many of its dimensions (mm) are round in inches
 * (multiples of 1/64 in or of 0.005 in) against round in millimetres (multiples of 0.1 mm, which includes
 * 0.5 mm). A value can be round in both: chance coincidences are allowed for from the grid spacing.
 * Within [0.02, 0.98].
 */
export function unitSystemEvidence(dimensions: number[]): number {
  const U = MODEL.unit;
  const t = U.tolerance;
  const onGrid = (v: number, grids: number[]) => grids.some((g) => { const r = v / g; return Math.abs(r - Math.round(r)) * g <= t; });
  // chance that an arbitrary value lands within t of a grid point (union of grids, overlap ignored)
  const chance = (grids: number[]) => Math.min(0.95, grids.reduce((s, g) => s + (2 * t) / g, 0));
  const ci = chance(U.inchGrids), cm = chance(U.mmGrids), a = U.roundGivenDesign;
  // repeats count once: a bolt pattern of six equal holes is one piece of evidence
  const sorted = dimensions.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const distinct: number[] = [];
  for (const v of sorted) if (distinct.length === 0 || v - distinct[distinct.length - 1] > t) distinct.push(v);
  let logLR = 0;
  for (const v of distinct) {
    const ri = onGrid(v, U.inchGrids), rm = onGrid(v, U.mmGrids);
    const pInch = (ri ? a : 1 - a) * (rm ? cm : 1 - cm); // P(flags | designed in inches)
    const pMm = (ri ? ci : 1 - ci) * (rm ? a : 1 - a); // P(flags | designed in mm)
    logLR += Math.log(pInch / pMm);
  }
  logLR *= U.dependence;
  const prior = U.prior;
  const odds = (prior / (1 - prior)) * Math.exp(logLR);
  const p = odds / (1 + odds);
  return Math.min(U.max, Math.max(U.min, p));
}
