// Identifying a hole: from a measured diameter (and whatever else is known) to ranked candidates with
// probabilities and the evidence for each. Bayes' rule over a list of hypotheses; every weight and ratio
// lives in MODEL below.
//
// WHAT TO COUNT. Identification gives two different things. (1) The posterior: probabilities from a guessed prior (V0), for
// display and ranking only. (2) countKey: what the measurement is consistent with, observed and not inferred, with no prior in
// it. A countKey of kind "size" means "a hole modelled at a standard size within tau of the measurement" (tau = max(0.0015 mm,
// 3 sigma)); its roles are a LIST of what that size could be (a drill, a tap drill, a clearance diameter), never a
// probability. Only countKey may be counted; kinds ambiguous, none and off-size are counted as such and never assigned to a size.
//
// STATED LIMITS (not held by this package, so never a role or a candidate): thread-forming (roll-form) tap drills, wire-insert
// (STI, coil insert) tap drills, and drill steps of 0.05 mm (only the listed metric and inch sets are held). A hole of such a
// size is "ambiguous", "none" or "off-size" as the tables say, never one of these.
import { THREADS, Thread } from "./threads";
import { CLEARANCE_ROWS, clearanceCellDisputed } from "./clearance";
import { SOCKET_HEAD_TABLE, FLAT_HEAD_TABLE, HEX_TABLE } from "./heads";
import { PINS_TABLE } from "./pins";
import { NUMBER_DRILLS, LETTER_DRILLS, FRACTIONAL_DRILLS, METRIC_DRILLS, Drill, nearestDrills, drillByName } from "./drills";
import { featureKey, describeKey, CLEARANCE_KEY_SERIES } from "./keys";
import { readThreadNote, describeReading, ThreadNoteResult, UnsupportedKind } from "./notes";
import { inchSpelling, IN } from "./types";
import { DISPUTES } from "./disputes";

export type HoleClass = "tapped" | "clearance" | "dowel" | "drilled" | "plain";
const CLASSES: HoleClass[] = ["tapped", "clearance", "dowel", "drilled", "plain"];
export type ObservationKind = "exact-solid" | "mesh" | "measured-part";

/**
 * Every weight and ratio of the identifier. These are FIRST GUESSES (grade V0): chosen to be sensible, not
 * measured. They are to be replaced by counts from collected parts (package 99). Do not tune them to make
 * a test pass.
 */
export const MODEL = {
  grade: "V0" as const,
  /**
   * How the measurement is explained by a standard size d (all V0 guesses).
   * exact-solid and mesh (a number typed or drawn in CAD): a mixture of "typed at nominal" and "typed near nominal".
   */
  typed: {
    atNominal: 0.7, // guess: 7 in 10 typed diameters are the nominal value itself (Gaussian about d, sd = max(sigma, resolution))
    resolution: 0.0005, // mm; guess: the smallest difference a typed or exported value can be trusted to carry
    near: 0.02, // mm; guess: a rounded or approximate typed value sits within about 0.02 mm of nominal (sd added to sigma)
  },
  /** measured-part: a made hole scatters about its nominal diameter with this sd (mm), added to sigma; a guess. No nominal component. */
  madeSpread: 0.03,
  /** sigma used for an exact-solid when the caller gives none, mm */
  defaultExactSigma: 1e-6,
  /** prior probability of each class of hole before the measurement */
  classWeights: { tapped: 0.40, clearance: 0.30, dowel: 0.05, drilled: 0.15, plain: 0.10 } as Record<HoleClass, number>,
  /** a hole to be tapped is modelled at one of three diameters, with these weights */
  tappedDiameters: { tapDrill: 0.65, major: 0.20, minor: 0.15 },
  /** the plain hole of no standard size: flat density over this range of diameters, mm (support is every positive diameter; outside the range a warning is given) */
  flat: { min: 0.3, max: 50 },
  /**
   * PRIOR HIERARCHY (every number is a guess, V0, to be replaced by counts): class (above), then unit system within
   * the class, then size within the system, then pitch series within a size, then the fit within a clearance size.
   * Each level is normalised, so a size does not weigh more for having more pitches.
   */
  /** unit system share of each class that has both systems: equal, no reason to expect either before the part is seen; unit evidence moves it */
  unitSplit: { inch: 0.5, metric: 0.5 },
  /** the two inch clearance charts (ASME B18.2.8, shop chart) are one class of hole: they share its inch mass equally */
  clearanceChartShare: 0.5,
  /** inch size weight by commonness: the usual screw sizes 1, other sizes up to 1 in 0.3, above 1 in 0.1 (a guess); sizes in inches */
  inchSizes: {
    common: 1, other: 0.3, large: 0.1, largeAbove: 1.0001,
    commonList: [0.086, 0.112, 0.138, 0.164, 0.190, 0.250, 0.3125, 0.375, 0.4375, 0.5, 0.625, 0.75, 0.875, 1.0], // #2 #4 #6 #8 #10 1/4 5/16 3/8 7/16 1/2 5/8 3/4 7/8 1
  },
  /** weight of a thread within its size by pitch series (a guess): metric coarse dominates and each fine pitch is small; UNC dominates, UNF less, UNEF much less */
  pitchSeries: { "metric coarse": 1, "metric fine": 0.1, UNC: 1, UNF: 0.3, UNEF: 0.05 } as Record<string, number>,
  /** metric size weight (ISO 261): first-choice diameters weigh 1, second choice 0.3, third choice (all others) 0.1 (a guess) */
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
  /**
   * A note is evidence of finite weight, never a setter: the noted hypothesis's odds are multiplied by this (a guess:
   * one callout in 50 is wrong or misread). If the measurement is less than 1/noteWeight as likely under the noted
   * hypothesis as under the best hypothesis, the note and the measurement conflict and nothing is settled.
   */
  noteWeight: 50,
  /** the noted hypothesis must hold at least this probability after the factor to be called settled (a guess) */
  settledAt: 0.95,
  /** other factors from a note (guesses) */
  note: {
    clearanceForStatedScrew: 20, // measurement agrees with a clearance diameter for the stated screw size: factor on that size's clearance keys
    screwClearanceNote: 20, // a note that says clearance / CBORE / CSK for a screw size: factor on that size's clearance keys (every series)
  },
  /** floor on sigma by kind of source, mm: a measured part cannot be trusted below 0.05 mm */
  sigmaFloor: { "exact-solid": 0, mesh: 0, "measured-part": 0.05 } as Record<ObservationKind, number>,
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

/** What the unit-system evidence treats as one value, and why. */
export const UNIT_DEDUPE_STATEMENT =
  "Dimensions within 0.004 mm of each other count as one value in the unit-system evidence: 0.004 mm is the tolerance that decides whether a value lies on a round-number grid, so two values closer than that cannot be told apart on the grid, and equal holes of one pattern are one piece of evidence. Values 0.005 mm apart count separately.";

/** Stated with every result: what the probabilities do and do not mean. */
export const CALIBRATION_STATEMENT =
  "Probabilities are computed from a guessed prior (V0). They were checked for calibration only against holes drawn from the model's own assumptions (arithmetic check); real holes scattered by 0.02 mm or cut 0.03 mm oversize are over-confident. A hole made deliberately off-size is reported as a hole of no standard size or as its nearest standard neighbour: a number is never evidence that a hole was made to a standard.";

/** Thrown for input that cannot be ranked: a typed error, never a ranking. */
export class HoleInputError extends Error {
  constructor(public field: string, message: string) { super(message); this.name = "HoleInputError"; }
}

// ----- hypotheses -----
export interface Alt { d: number; w: number; label: string; phrase: string; disputed?: boolean }
export interface HypothesisInfo {
  key: string;
  cls: HoleClass;
  system: "inch" | "metric" | "neutral";
  alts: Alt[];
  /** the hypothesis is a clearance cell on which two lists disagree: one alternative per disputed value */
  disputed: boolean;
  nominal: string | null; // "M6" or "0.250": for matching screws, nuts and mating holes
  weight: number; // default share of its class (sums to 1 over the class): unit system x size x pitch series x fit
  prior: number; // default prior probability (class weight times share of the class)
}
const NONSTANDARD_KEY = "plain-hole/nonstandard/any";

function sizeWeight(system: string, nominal: string | null): number {
  if (nominal === null) return 1;
  if (system === "metric") {
    const D = Number(nominal.slice(1)), P = MODEL.preferred;
    return P.firstChoice.includes(D) ? P.first : P.secondChoice.includes(D) ? P.second : P.third;
  }
  const v = Number(nominal), I = MODEL.inchSizes;
  if (I.commonList.some((c) => Math.abs(c - v) < 0.0006)) return I.common;
  return v >= I.largeAbove ? I.large : I.other;
}

interface Raw extends Omit<HypothesisInfo, "prior" | "weight" | "disputed"> { itemWeight: number; group: string; denom?: number; disputed?: boolean }
/**
 * The weight a size's pitches are divided by: the whole series set of the system, so a series that does not exist at a size
 * hands its share to no one. Inch: UNC + UNF + UNEF. Metric: coarse (always counted) + each fine pitch listed for that size.
 */
function threadDenominator(t: Thread): number {
  const P = MODEL.pitchSeries;
  if (t.system === "unified") return P.UNC + P.UNF + P.UNEF;
  const fines = THREADS.filter((x) => x.system === "metric" && x.nominal === t.nominal && x.series === "metric fine").length;
  return P["metric coarse"] + fines * P["metric fine"];
}

function buildHypotheses(): HypothesisInfo[] {
  const raw: Raw[] = [];
  const w = MODEL.tappedDiameters;
  for (const t of THREADS) {
    // a tap drill another list gives differently is kept: one alternative per value, sharing the tap-drill weight equally (alternatives 3 and up)
    const dis = t.tapDrillDisputes.filter((x) => Math.abs(x.diameter - t.tapDrill.diameter) > 1e-9);
    const tag = dis.length ? " (value disputed between two lists)" : "", share = w.tapDrill / (1 + dis.length);
    raw.push({
      key: t.key, cls: "tapped", system: t.system === "unified" ? "inch" : "metric", nominal: t.nominal, itemWeight: MODEL.pitchSeries[t.series], group: "", denom: threadDenominator(t), disputed: dis.length > 0,
      alts: [
        { d: t.tapDrill.diameter, w: share, disputed: dis.length > 0, label: `tap drill ${t.tapDrill.name}${tag}`, phrase: `a ${t.designation} tap drill${tag}` },
        { d: t.D, w: w.major, label: "major diameter", phrase: `a ${t.designation} hole cut at the major diameter` },
        { d: t.minorDiameter, w: w.minor, label: "basic minor diameter", phrase: `a ${t.designation} hole cut at the basic minor diameter` },
        ...dis.map((x) => ({ d: x.diameter, w: share, disputed: true, label: `tap drill ${x.diameter.toFixed(4)} mm (${x.list})${tag}`, phrase: `a ${t.designation} tap drill${tag}` })),
      ],
    });
  }
  for (const r of CLEARANCE_ROWS) {
    for (const [c, d] of Object.entries(r.fits)) {
      const cell = r.disputes && Object.hasOwn(r.disputes, c) ? r.disputes[c] : null;
      const chart = r.series === "inch-asme" ? " (ASME B18.2.8)" : r.series === "inch-shop" ? " (shop chart)" : "";
      const values = cell ? [d, ...cell.others.map((o) => o.value).filter((v) => Math.abs(v - d) > 1e-9)] : [d];
      const tag = cell ? " (value disputed between two lists)" : "";
      raw.push({
        key: featureKey({ feature: "clearance-hole", series: CLEARANCE_KEY_SERIES[r.series], size: r.nominal, cls: c }), cls: "clearance", system: r.system, nominal: r.nominal, itemWeight: 1,
        group: r.series === "metric" ? "" : r.series, disputed: cell !== null,
        // a disputed cell keeps its weight and shares it equally between the disputed values
        alts: values.map((v) => ({ d: v, w: 1 / values.length, disputed: cell !== null, label: `${c} clearance for ${r.label} (${r.series})${tag}`, phrase: `a ${r.label} ${c}-fit clearance hole${chart}${tag}` })),
      });
    }
  }
  const flat = (key: string, cls: HoleClass, system: "inch" | "metric", d: number, label: string, phrase: string) =>
    raw.push({ key, cls, system, nominal: null, itemWeight: 1, group: "", alts: [{ d, w: 1, label, phrase }] });
  for (const r of PINS_TABLE.rows) flat(featureKey({ feature: "dowel-hole", series: r.system, size: r.size }), "dowel", r.system, r.diameter, `${r.label} dowel pin`, `a hole for a ${r.label} dowel pin`);
  const drill = (series: string, size: string, dr: Drill, system: "inch" | "metric") =>
    flat(featureKey({ feature: "drilled-hole", series, size }), "drilled", system, dr.diameter, `${dr.name} drill`, `a plain hole made with a ${dr.name}${series === "metric" ? " mm" : ""} drill`);
  for (const d of NUMBER_DRILLS) drill("number", d.name.slice(1), d, "inch");
  for (const d of LETTER_DRILLS) drill("letter", d.name, d, "inch");
  for (const d of FRACTIONAL_DRILLS) drill("fraction", inchSpelling(d.inches!), d, "inch");
  for (const d of METRIC_DRILLS) drill("metric", d.name, d, "metric");
  raw.push({ key: NONSTANDARD_KEY, cls: "plain", system: "neutral", nominal: null, itemWeight: 1, group: "", alts: [] });

  // mass of each (class, system, chart) group, as a share of its class
  const masses = new Map<string, number>(); // group id -> share of class
  const gid = (h: Raw) => `${h.cls}|${h.system}|${h.group}`;
  for (const c of CLASSES) {
    const members = raw.filter((h) => h.cls === c);
    const systems = [...new Set(members.map((h) => h.system))];
    for (const sys of systems) {
      const sysShare = systems.length === 1 ? 1 : MODEL.unitSplit[sys as "inch" | "metric"];
      const groups = [...new Set(members.filter((h) => h.system === sys).map(gid))];
      for (const g of groups) masses.set(g, sysShare / groups.length);
    }
  }
  // size weight, summed per group over distinct sizes; item weights summed per size
  const sizeSeen = new Map<string, number>(); // group|nominal -> size weight
  const groupSize = new Map<string, number>(); // group -> sum of distinct size weights
  const itemSum = new Map<string, number>(); // group|nominal -> sum of item weights
  const sizeId = (h: Raw, i: number) => `${gid(h)}|${h.nominal ?? `#${i}`}`;
  raw.forEach((h, i) => {
    const sid = sizeId(h, i);
    if (!sizeSeen.has(sid)) { const sw = sizeWeight(h.system, h.nominal); sizeSeen.set(sid, sw); groupSize.set(gid(h), (groupSize.get(gid(h)) ?? 0) + sw); }
    itemSum.set(sid, (itemSum.get(sid) ?? 0) + h.itemWeight);
  });
  const share = raw.map((h, i) => {
    const sid = sizeId(h, i);
    return masses.get(gid(h))! * (sizeSeen.get(sid)! / groupSize.get(gid(h))!) * (h.itemWeight / (h.denom ?? itemSum.get(sid)!));
  });
  // threads divide by the whole series set, so a size missing a series leaves its share unused: renormalise each group to its mass
  const have = new Map<string, number>();
  raw.forEach((h, i) => have.set(gid(h), (have.get(gid(h)) ?? 0) + share[i]));
  return raw.map((h, i) => {
    const g = share[i] * (masses.get(gid(h))! / have.get(gid(h))!);
    const { itemWeight, group, denom, disputed, ...rest } = h; void itemWeight; void group; void denom;
    return { ...rest, disputed: disputed === true, weight: g, prior: MODEL.classWeights[h.cls] * g };
  });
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
  /** same unit as diameter; standard uncertainty of the measured diameter; 0 means exact. Optional only for an exact-solid (default 1e-6 mm) */
  sigma?: number;
  /** unit of diameter, sigma, depth and companion diameters. REQUIRED, no default: "mm" or "in" (0.75 is a 0.75 mm hole or a 3/4 in hole) */
  unit: "mm" | "in";
  /** where the numbers come from. REQUIRED, no default: sets a floor on sigma (measured part: at least 0.05 mm) */
  kind: ObservationKind;
  /**
   * Mesh only: a bound b on the ABSOLUTE SYSTEMATIC error of the diameter as measured (same unit as diameter), for example twice the chord
   * sag of the facets around the hole. The code that measures the mesh supplies it; nothing here guesses it. Without it a mesh diameter
   * is identified as before (with a warning) but is not counted (count key "none"). With it the measurement spread is
   * sqrt(sigma^2 + b^2/3) (an error anywhere in [-b, b] with equal chance) and the count tolerance is max(0.0015, 3 sigma + b).
   */
  systematic?: number;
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
export interface Candidate { key: string; probability: number; expectedDiameter: number | null; evidence: Evidence[]; /** a clearance cell on which two lists disagree */ disputed?: boolean }
export interface NearbyThread { key: string; probability: number; expectedDiameter: number; distance: number; which: string }
export interface Ambiguity {
  members: { key: string; probability: number; expectedDiameter: number | null; phrase: string }[];
  sameDiameter: boolean;
  /** one sentence: what the leading hypotheses are and that diameter alone cannot separate them */
  text: string;
  /** what would separate them */
  separators: string[];
  /** further groups of likely hypotheses that share one diameter (for instance a clearance hole and the plain drill of the same size) */
  also?: Ambiguity[];
}
export interface NoteStatus {
  note: string;
  result: ThreadNoteResult["kind"];
  /**
   * What the note amounts to once compared with the measured diameter. Only "settled" (the diameter agrees with the
   * stated thread's TAP DRILL) fixes a probability. "major-diameter" and "minor-diameter" are probable, not settled;
   * "clearance" means the hole is probably a clearance hole for that screw, not tapped; "conflict" shows both;
   * "no-thread" is every note that names no single thread (clearance note, two threads, series mismatch, ...).
   */
  verdict: "settled" | "tap-drill" | "major-diameter" | "minor-diameter" | "clearance" | "near" | "conflict" | "no-thread";
  /**
   * "near": the measurement is not at a size the tables give for the noted thread, but within the near-nominal band of one of
   * its diameters (see nearBand). The note's weight applies as for the same category at size; never settled, never a confirmed role.
   */
  nearWhat?: "tap-drill" | "major-diameter" | "minor-diameter" | "clearance";
  /** for "near": the distance (mm) to that diameter */
  distance?: number;
  /** a note that names several features: what each part was read as */
  readings?: string[];
  leftHand?: boolean;
  /** screw-clearance notes: the screw size and whether a recess (counterbore, countersink) is stated */
  screw?: { label: string; nominal: string; recess: boolean };
  /** ambiguous notes: every thread named */
  threads?: string[];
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
  input: { diameter: number; sigma: number; sigmaRaisedFrom: number | null; kind: ObservationKind; /** mesh: the stated bound on the absolute systematic error, mm */ systematic?: number };
  /** what the observation is, observed not inferred: see CountKey. The only field a count of holes may use. */
  countKey: CountKey;
  modelGrade: "V0";
  calibration: string;
}

// ----- input -----
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const COMPANION_KINDS = ["counterbore", "countersink", "hex-pocket", "mating-clearance-hole"];
function validate(obs: HoleObservation, options?: IdentifyOptions): { x: number; sigma: number; sigmaEff: number; systematic: number | null; kind: ObservationKind; sigmaRaisedFrom: number | null; companions: Companion[]; warnings: string[] } {
  const warnings: string[] = [];
  if (obs === null || typeof obs !== "object") throw new HoleInputError("observation", "pass an object: { diameter, sigma, unit: \"mm\" or \"in\", kind: \"exact-solid\", \"mesh\" or \"measured-part\", ... }");
  if (obs.unit === undefined) throw new HoleInputError("unit", "unit is required and has no default: pass unit: \"mm\" or unit: \"in\" (0.75 is a 0.75 mm hole or a 3/4 in hole)");
  const unit = obs.unit;
  if (unit !== "mm" && unit !== "in") throw new HoleInputError("unit", `unit must be "mm" or "in", got ${String(unit)}`);
  if (obs.kind === undefined) throw new HoleInputError("kind", "kind is required and has no default: pass kind: \"exact-solid\" (a CAD solid), \"mesh\" (a scan or mesh) or \"measured-part\" (a physical measurement); it sets a floor on sigma");
  if (typeof obs.kind !== "string" || !Object.hasOwn(MODEL.sigmaFloor, obs.kind)) throw new HoleInputError("kind", `kind must be exact-solid, mesh or measured-part, got ${String(obs.kind)}`);
  const f = unit === "in" ? IN : 1;
  if (!isNum(obs.diameter) || obs.diameter <= 0) throw new HoleInputError("diameter", `diameter must be a finite number greater than 0, got ${String(obs.diameter)}`);
  if (obs.sigma === undefined && obs.kind !== "exact-solid") throw new HoleInputError("sigma", `sigma is required for a ${obs.kind}: pass the standard uncertainty of the diameter (only an exact-solid may omit it)`);
  if (obs.sigma !== undefined && (!isNum(obs.sigma) || obs.sigma < 0)) throw new HoleInputError("sigma", `sigma must be a finite number of at least 0 (0 means exact), got ${String(obs.sigma)}`);
  if (obs.systematic !== undefined && (!isNum(obs.systematic) || obs.systematic < 0)) throw new HoleInputError("systematic", `systematic must be a finite number of at least 0 (a bound on the absolute systematic error of a mesh diameter), got ${String(obs.systematic)}`);
  if (obs.unitEvidence !== undefined && (obs.unitEvidence === null || typeof obs.unitEvidence !== "object" || !isNum(obs.unitEvidence.inch) || obs.unitEvidence.inch < 0 || obs.unitEvidence.inch > 1))
    throw new HoleInputError("unitEvidence", `unitEvidence must be { inch: p } with p in [0, 1], got ${JSON.stringify(obs.unitEvidence)}`);
  if (obs.threadNote !== undefined && typeof obs.threadNote !== "string") throw new HoleInputError("threadNote", `threadNote must be a string, got ${obs.threadNote === null ? "null" : typeof obs.threadNote}`);
  if (obs.through !== undefined && typeof obs.through !== "boolean") throw new HoleInputError("through", `through must be true or false, got ${String(obs.through)}`);
  if (obs.bottom !== undefined && obs.bottom !== "flat" && obs.bottom !== "cone" && obs.bottom !== "unknown") throw new HoleInputError("bottom", `bottom must be "flat", "cone" or "unknown", got ${String(obs.bottom)}`);
  if (obs.depth !== undefined && (!isNum(obs.depth) || obs.depth <= 0)) throw new HoleInputError("depth", `depth must be a finite number greater than 0, got ${String(obs.depth)}`);
  if (obs.companions !== undefined && !Array.isArray(obs.companions)) throw new HoleInputError("companions", "companions must be an array");
  for (const c of obs.companions ?? []) {
    if (c === null || typeof c !== "object") throw new HoleInputError("companions", "each companion must be an object { kind, diameter, ... }");
    if (!COMPANION_KINDS.includes(c.kind as string)) throw new HoleInputError("companions", `companion kind must be one of ${COMPANION_KINDS.join(", ")}, got ${String(c.kind)}`);
    if (!isNum(c.diameter) || c.diameter <= 0) throw new HoleInputError("companions", `companion diameter must be a finite number greater than 0, got ${String(c.diameter)}`);
    if (c.angle !== undefined && (!isNum(c.angle) || c.angle <= 0 || c.angle >= 180)) throw new HoleInputError("companions", `companion angle must be a number of degrees between 0 and 180, got ${String(c.angle)}`);
    if (c.depth !== undefined && (!isNum(c.depth) || c.depth <= 0)) throw new HoleInputError("companions", `companion depth must be a finite number greater than 0, got ${String(c.depth)}`);
  }
  if (options) {
    if (options.maxCandidates !== undefined && (!Number.isInteger(options.maxCandidates) || options.maxCandidates < 1)) throw new HoleInputError("maxCandidates", "maxCandidates must be an integer of at least 1");
    if (options.coverage !== undefined && !(options.coverage > 0 && options.coverage <= 1)) throw new HoleInputError("coverage", "coverage must be in (0, 1]");
    if (options.priors) for (const [k, v] of Object.entries(options.priors)) if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new HoleInputError("priors", `prior weight for ${k} must be finite and at least 0`);
  }
  const x = obs.diameter * f;
  let sigma = (obs.sigma ?? MODEL.defaultExactSigma) * f, raised: number | null = null;
  if (obs.kind) {
    const floor = MODEL.sigmaFloor[obs.kind];
    if (sigma < floor) { raised = sigma; sigma = floor; warnings.push(`sigma raised from ${fmt(raised)} to ${fmt(floor)} mm: the floor for a ${obs.kind}`); }
  }
  if (x < MODEL.flat.min || x > MODEL.flat.max) warnings.push(`diameter ${fmt(x)} mm is outside the 0.3 to 50 mm the tables cover${unit === "mm" && x < MODEL.flat.min ? "; if the number is in inches, pass unit: \"in\"" : ""}`);
  const companions = (obs.companions ?? []).map((c) => ({ ...c, diameter: c.diameter * f }));
  let systematic: number | null = null;
  if (obs.kind === "mesh") {
    if (obs.systematic === undefined) warnings.push("mesh diameter with no stated systematic bound: identified as for an exact reading with this sigma, and not counted (count key none); the code that measures the mesh must supply `systematic`");
    else systematic = obs.systematic * f;
  } else if (obs.systematic !== undefined) warnings.push("systematic is only used for a mesh: ignored");
  const sigmaEff = systematic === null ? sigma : Math.sqrt(sigma * sigma + (systematic * systematic) / 3);
  if (obs.kind === "measured-part") warnings.push("a measured (made) hole is identified only as its nearest standard sizes: the diameter says which standard sizes it is near, not which one it was made to");
  return { x, sigma, sigmaEff, systematic, kind: obs.kind, sigmaRaisedFrom: raised, companions, warnings };
}

// ----- context factors -----
interface Ctx {
  classFactor: Record<HoleClass, number>;
  classEvidence: Record<HoleClass, Evidence[]>;
  clearanceBoost: Map<string, { factor: number; evidence: Evidence[] }>;
  tappedBoost: Map<string, { factor: number; evidence: Evidence[] }>;
  warnings: string[];
}
function buildContext(obs: HoleObservation, companions: Companion[], verdict: NoteVerdict): Ctx {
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
        for (const [cls, d] of Object.entries(r.fits)) {
          if (clearanceCellDisputed(r, cls)) continue;
          if (Math.abs(d - c) <= MODEL.mating.tolerance) {
            boost(tappedBoost, done, r.nominal, { kind: "mating", detail: `the mating part has a ${fmt(c)} mm clearance hole, the ${cls} clearance for ${r.label} (${fmt(d)} mm, ${r.series})`, factor: MODEL.mating.factor });
            break;
          }
        }
      }
    }
  }
  for (const [nominal, b] of verdict.nominalBoost) {
    const cur = clearanceBoost.get(nominal) ?? { factor: 1, evidence: [] };
    cur.factor *= b.factor; cur.evidence.push(b.evidence); clearanceBoost.set(nominal, cur);
  }
  if (verdict.recess) recess = true;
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

const CLASS_NAME: Record<HoleClass, string> = { tapped: "tapped", clearance: "clearance", dowel: "dowel", drilled: "plain standard-drill", plain: "plain no-standard-size" };

// ----- likelihood -----
/** The density of a measurement given that the hole is modelled at a standard diameter d: see MODEL.typed and MODEL.madeSpread. */
interface Lik { c1: number; i1: number; c2: number; i2: number; sd: number }
function makeLik(kind: ObservationKind, sigma: number): Lik {
  if (kind === "measured-part") {
    const vr = sigma * sigma + MODEL.madeSpread * MODEL.madeSpread;
    return { c1: 1 / Math.sqrt(2 * Math.PI * vr), i1: 1 / (2 * vr), c2: 0, i2: 0, sd: Math.sqrt(vr) };
  }
  const T = MODEL.typed, s1 = Math.max(sigma, T.resolution), v2 = sigma * sigma + T.near * T.near;
  return { c1: T.atNominal / (s1 * Math.sqrt(2 * Math.PI)), i1: 1 / (2 * s1 * s1), c2: (1 - T.atNominal) / Math.sqrt(2 * Math.PI * v2), i2: 1 / (2 * v2), sd: s1 };
}
/**
 * The half-width (mm) within which a measurement still counts as "near" a diameter for a note: the near-nominal component alone
 * is at least 1/noteWeight of its own peak, exp(-d^2 / (2 s^2)) >= 1/noteWeight with s = sqrt(sigma^2 + near^2). A measured part has
 * one Gaussian and no near component: 0 (at size or conflict).
 */
export function nearBand(kind: ObservationKind, sigma: number): number {
  const L = makeLik(kind, sigma);
  return L.c2 > 0 ? Math.sqrt(Math.log(MODEL.noteWeight) / L.i2) : 0;
}
const dens = (L: Lik, z: number) => L.c1 * Math.exp(-z * z * L.i1) + (L.c2 > 0 ? L.c2 * Math.exp(-z * z * L.i2) : 0);

// ----- scoring -----
interface Scored { weights: Float64Array; lik: Float64Array; ctx: Ctx; priors: Float64Array; total: number; x: number; sigma: number; L: Lik; kind: ObservationKind }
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

/** What a thread note amounts to for the scoring: factors on single keys, factors on the clearance holes of a screw size, a recess. */
interface NoteVerdict {
  kind: NoteStatus["verdict"];
  nearWhat?: NoteStatus["nearWhat"];
  distance?: number;
  /** the role the diameter has for the thread or screw the note names, and the key of that role (at size only) */
  noted?: { key: string; role: NotedRole["role"] };
  keyBoost: Map<string, { factor: number; evidence: Evidence }>;
  nominalBoost: Map<string, { factor: number; evidence: Evidence }>;
  recess: boolean;
  conflict: NoteStatus["conflict"] | null;
  /** the thread the note is about when it is read as a single thread */
  threadIndex: number | null;
  /** the note reading counts as fitting the hole */
  fits: boolean;
  text: string;
  readings?: string[];
}
const NO_VERDICT: NoteVerdict = { kind: "no-thread", keyBoost: new Map(), nominalBoost: new Map(), recess: false, conflict: null, threadIndex: null, fits: false, text: "" };

function score(obs: HoleObservation, v: { x: number; sigmaEff: number; kind: ObservationKind; companions: Companion[] }, options?: IdentifyOptions, verdict: NoteVerdict = NO_VERDICT): Scored {
  const x = v.x;
  const L = makeLik(v.kind, v.sigmaEff);
  const ctx = buildContext(obs, v.companions, verdict);
  const uf = unitFactors(obs);
  const priors = options?.priors ? priorsFor(options) : DEFAULT_PRIORS;
  const n = HYPS.length;
  const weights = new Float64Array(n), lik = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const h = HYPS[i];
    let l = 0;
    if (h.alts.length === 0) l = FLAT_DENSITY; // support: every positive diameter
    else for (let a = ALT_START[i]; a < ALT_START[i + 1]; a++) l += ALT_W[a] * dens(L, x - ALT_D[a]);
    lik[i] = l;
    let f = ctx.classFactor[h.cls];
    if (uf && h.system !== "neutral") f *= h.system === "inch" ? uf.inch : uf.metric;
    if (h.nominal !== null) {
      if (h.cls === "clearance") f *= ctx.clearanceBoost.get(h.nominal)?.factor ?? 1;
      else if (h.cls === "tapped") f *= ctx.tappedBoost.get(h.nominal)?.factor ?? 1;
    }
    const kb = verdict.keyBoost.get(h.key);
    if (kb) f *= kb.factor;
    const wgt = priors[i] * l * f;
    weights[i] = wgt; total += wgt;
  }
  return { weights, lik, ctx, priors, total, x, sigma: v.sigmaEff, L, kind: v.kind };
}

interface NoteInfo { read: ThreadNoteResult; text: string }
function readNote(obs: HoleObservation): NoteInfo | null {
  if (obs.threadNote === undefined || obs.threadNote.trim() === "") return null;
  return { read: readThreadNote(obs.threadNote), text: obs.threadNote.trim() };
}
const lhText = (lh: boolean) => (lh ? " Left-hand (LH) is noted: the tables hold no left-hand data, and the diameters are those of a right-hand thread." : "");
const desig = (t: Thread, lh: boolean) => `${t.designation}${lh ? " LH" : ""}`;

/**
 * A note is evidence of finite weight, never a setter. Compare the measurement with the stated thread's tap drill, major and
 * minor diameters and with the clearance diameters for that screw (every disputed value included); report exactly one.
 * The noted thread's odds are multiplied by MODEL.noteWeight, unless the measurement is less than 1/noteWeight as likely
 * under it as under the best hypothesis, in which case the note and the diameter conflict and nothing is pinned.
 */
function planReading(r: ThreadNoteResult, noteText: string, sc0: Scored): NoteVerdict {
  const N = MODEL.note;
  const x = sc0.x;
  if (r.kind === "screw-clearance") {
    const keyBoost = new Map<string, { factor: number; evidence: Evidence }>(), nominalBoost = new Map<string, { factor: number; evidence: Evidence }>();
    let text = `a clearance${r.recess ? " / counterbore / countersink" : ""} note for ${r.screw ? `a ${r.screw.label} screw` : "a screw of no stated size"}, not a tapped hole: it never pins or boosts a thread`;
    let fits = false;
    if (r.screw) {
      nominalBoost.set(r.screw.nominal, { factor: N.screwClearanceNote, evidence: { kind: "thread-note", detail: `the file says "${noteText}": a clearance note for a ${r.screw.label} screw, evidence for its clearance holes in every chart`, factor: N.screwClearanceNote } });
      text += `; it is evidence for the ${r.screw.label} clearance holes of every chart (factor ${N.screwClearanceNote})`;
      const best = Math.max(...sc0.lik);
      HYPS.forEach((h, i) => { if (h.cls === "clearance" && h.nominal === r.screw!.nominal && sc0.lik[i] * MODEL.noteWeight >= best) fits = true; });
    }
    if (r.recess) text += "; it implies a coaxial counterbore or countersink, so holes that are not clearance holes are penalised as for a recess";
    return { ...NO_VERDICT, kind: "no-thread", keyBoost, nominalBoost, recess: r.recess, fits, text };
  }
  if (r.kind !== "thread") return NO_VERDICT;
  const t = r.thread, ti = HYP_INDEX.get(t.key)!, h = HYPS[ti];
  const lh = lhText(r.leftHand), name = desig(t, r.leftHand);
  const options: { cat: "tap" | "major" | "minor" | "clearance"; d: number; label: string; ckey?: string; cls?: string }[] = [
    { cat: "tap", d: h.alts[0].d, label: `tap drill ${h.alts[0].d.toFixed(4)} mm` },
    { cat: "major", d: h.alts[1].d, label: `major diameter ${h.alts[1].d.toFixed(4)} mm` },
    { cat: "minor", d: h.alts[2].d, label: `basic minor diameter ${h.alts[2].d.toFixed(4)} mm` },
    ...h.alts.slice(3).map((a): { cat: "tap"; d: number; label: string } => ({ cat: "tap", d: a.d, label: `tap drill ${a.d.toFixed(4)} mm (value disputed between two lists)` })),
  ];
  for (const row of CLEARANCE_ROWS) {
    if (row.nominal !== t.nominal) continue;
    for (const [cls, d] of Object.entries(row.fits)) {
      const cell = row.disputes?.[cls];
      for (const val of cell ? [d, ...cell.others.map((o) => o.value)] : [d]) options.push({ cat: "clearance", d: val, ckey: featureKey({ feature: "clearance-hole", series: CLEARANCE_KEY_SERIES[row.series], size: row.nominal, cls }), cls, label: `${cls} clearance diameter ${val.toFixed(4)} mm for a ${row.label} screw (${row.series})${cell ? " (value disputed between two lists)" : ""}` });
    }
  }
  let best = options[0], bd = Infinity;
  for (const o of options) { const dist = Math.abs(o.d - x); if (dist < bd - 1e-12) { bd = dist; best = o; } }
  const base = `thread note "${noteText}" read as ${name} (${t.series}); the measured ${fmt(x)} mm`;
  const tapD = h.alts[0].d;
  // the nearest diameter must itself agree with the measurement: at least 1/noteWeight as likely as an exact match
  if (dens(sc0.L, bd) * MODEL.noteWeight < dens(sc0.L, 0)) {
    // not at size. NEAR: the near-nominal component alone is within 1/noteWeight of its own peak (exact solid and mesh only).
    if (sc0.L.c2 > 0 && bd * bd * sc0.L.i2 <= Math.log(MODEL.noteWeight)) {
      const W = MODEL.noteWeight;
      const what = best.cat === "tap" ? "tap-drill" : best.cat === "major" ? "major-diameter" : best.cat === "minor" ? "minor-diameter" : "clearance";
      const from = best.cat === "clearance" ? `the ${best.label}` : `its ${best.label}`;
      const text = `${base} is ${fmt(bd)} mm from ${from}: near it, not at a size the tables give for ${best.cat === "clearance" ? "this screw" : "this thread"} (another chart or convention would explain it). Note weight ${W}. Probable, not settled.${lh}`;
      if (best.cat === "clearance") {
        const nominalBoost = new Map([[t.nominal, { factor: N.clearanceForStatedScrew, evidence: { kind: "thread-note" as const, detail: `the file says "${noteText}" and the measurement is near (${fmt(bd)} mm) the ${best.label}: probably a clearance hole for that screw, not tapped`, factor: N.clearanceForStatedScrew } }]]);
        return { ...NO_VERDICT, kind: "near", nearWhat: what, distance: bd, nominalBoost, fits: false, threadIndex: ti, text };
      }
      const keyBoost = new Map([[t.key, { factor: W, evidence: { kind: "thread-note" as const, detail: `the file says "${noteText}" and the measurement is near (${fmt(bd)} mm) its ${best.label}: the note's weight multiplies the odds by ${W}; not at a tabled size, so never settled`, factor: W } }]]);
      return { ...NO_VERDICT, kind: "near", nearWhat: what, distance: bd, keyBoost, fits: false, threadIndex: ti, text };
    }
    return { ...NO_VERDICT, kind: "conflict", threadIndex: ti, conflict: { stated: t.designation, statedNearestDiameter: best.d, distance: bd, diameterFits: "" }, text: "" };
  }
  if (best.cat === "clearance") {
    const nominalBoost = new Map([[t.nominal, { factor: N.clearanceForStatedScrew, evidence: { kind: "thread-note" as const, detail: `the file says "${noteText}" but the measurement agrees with the ${best.label}: probably a clearance hole for that screw, not tapped`, factor: N.clearanceForStatedScrew } }]]);
    return { ...NO_VERDICT, kind: "clearance", nominalBoost, fits: true, threadIndex: ti, noted: { key: best.ckey!, role: `clearance-${best.cls!}` }, text: `${base} agrees with the ${best.label}, not with the thread itself (tap drill ${tapD.toFixed(4)} mm): probably a clearance hole for that screw, not tapped. Not settled.${lh}` };
  }
  const bestLik = Math.max(...sc0.lik);
  if (sc0.lik[ti] * MODEL.noteWeight < bestLik) {
    return { ...NO_VERDICT, kind: "conflict", threadIndex: ti, conflict: { stated: t.designation, statedNearestDiameter: Math.abs(tapD - x) <= Math.abs(h.alts[1].d - x) ? tapD : h.alts[1].d, distance: Math.min(...h.alts.map((a) => Math.abs(a.d - x))), diameterFits: "" }, text: "" };
  }
  const W = MODEL.noteWeight;
  const keyBoost = new Map([[t.key, { factor: W, evidence: { kind: "thread-note" as const, detail: `the file says "${noteText}" and the measurement agrees with its ${best.label}: the note's weight multiplies the odds by ${W} (a guess: one callout in ${W} is wrong or misread)`, factor: W } }]]);
  const kind = best.cat === "tap" ? "tap-drill" : best.cat === "major" ? "major-diameter" : "minor-diameter";
  const which = best.cat === "tap" ? "" : `, not its tap drill ${tapD.toFixed(4)} mm: modelled at the ${best.cat === "major" ? "major" : "basic minor"} diameter`;
  return { ...NO_VERDICT, kind, keyBoost, fits: true, threadIndex: ti, noted: { key: t.key, role: best.cat === "tap" ? "tap-drill" : best.cat === "major" ? "major-diameter" : "minor-diameter" }, text: `${base} agrees with its ${best.label}${which}. Note weight ${W}.${lh}` };
}

/** One verdict for the whole note: a note with several readings pins a thread only when exactly one reading fits the hole. */
function planNote(note: NoteInfo | null, sc0: Scored): NoteVerdict {
  if (!note) return NO_VERDICT;
  const r = note.read;
  if (r.kind !== "multiple") return planReading(r, note.text, sc0);
  const holeReadings = r.readings.filter((x) => x.kind === "thread" || x.kind === "screw-clearance");
  const plans = holeReadings.map((x) => planReading(x, note.text, sc0));
  const fitting = plans.filter((x) => x.fits);
  const names = r.readings.map(describeReading);
  if (fitting.length === 1) return { ...fitting[0], readings: names, text: `the note names ${r.readings.length} features (${names.join("; ")}); exactly one fits the hole: ${fitting[0].text}` };
  return { ...NO_VERDICT, readings: names, text: `the note names ${r.readings.length} features (${names.join("; ")}); ${fitting.length} of them fit the hole, so nothing is pinned` };
}

function probabilities(sc: Scored): Float64Array {
  const n = HYPS.length;
  const p = new Float64Array(n);
  if (sc.total > 0) for (let i = 0; i < n; i++) p[i] = sc.weights[i] / sc.total;
  else for (let i = 0; i < n; i++) p[i] = HYPS[i].prior;
  return p;
}

/** The single most probable hypothesis (first of equals), one pass, for large simulations. Ignores any thread note. */
export function topHypothesis(obs: HoleObservation, options?: IdentifyOptions): { key: string; probability: number } {
  const v = validate(obs, options);
  const p = probabilities(score(obs, v, options));
  let b = 0;
  for (let i = 1; i < p.length; i++) if (p[i] > p[b]) b = i;
  return { key: HYPS[b].key, probability: p[b] };
}

/** Posterior probability of every hypothesis, largest first. Light: no evidence strings. Ignores any thread note. */
export function posteriorAll(obs: HoleObservation, options?: IdentifyOptions): { key: string; probability: number }[] {
  const v = validate(obs, options);
  const p = probabilities(score(obs, v, options));
  return HYPS.map((h, i) => ({ key: h.key, probability: p[i] })).sort((a, b) => b.probability - a.probability || (a.key < b.key ? -1 : 1));
}

function bestAltFor(i: number, x: number, L: Lik): { alt: Alt; d: number } | null {
  const h = HYPS[i];
  if (h.alts.length === 0) return null;
  let bestC = -1, best = h.alts[0];
  for (const a of h.alts) { const c = a.w * dens(L, x - a.d); if (c > bestC) { bestC = c; best = a; } }
  return { alt: best, d: best.d };
}

function evidenceFor(i: number, obs: HoleObservation, sc: Scored, note: NoteInfo | null, verdict: NoteVerdict, settled: boolean): { evidence: Evidence[]; expected: number | null } {
  const h = HYPS[i];
  const ev: Evidence[] = [];
  ev.push({ kind: "prior", detail: `${CLASS_NAME[h.cls]} holes carry ${MODEL.classWeights[h.cls]} of the prior, shared over their keys by a guessed hierarchy (unit system, size, pitch series, fit): this key ${sig2(h.prior)}`, factor: sc.priors[i] });
  let expected: number | null = null;
  if (h.alts.length === 0) {
    ev.push({ kind: "diameter", detail: `measured ${fmt(sc.x)} mm, sigma ${fmt(sc.sigma)}: flat density over ${MODEL.flat.min} to ${MODEL.flat.max} mm`, factor: 1 });
  } else {
    const b = bestAltFor(i, sc.x, sc.L)!;
    expected = b.d;
    const dev = sc.x - b.d;
    ev.push({
      kind: "diameter",
      detail: `measured ${fmt(sc.x)} mm (sigma ${fmt(sc.sigma)}), expected ${fmt(b.d)} mm as ${b.alt.label}: difference ${fmt(dev)} mm, ${fmt(dev / sc.L.sd)} standard deviations (${sc.kind === "measured-part" ? `made-hole spread ${MODEL.madeSpread} mm` : `typed at nominal with weight ${MODEL.typed.atNominal}, or within ${MODEL.typed.near} mm of it`}); factor is the likelihood against a hole of no standard size`,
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
  if (h.disputed) ev.push({ kind: "prior", detail: "this clearance cell is disputed between two lists: each value carries an equal share of the cell's weight", factor: 1 });
  if (note?.read.kind === "thread" || (note && verdict.threadIndex !== null)) {
    const kb = verdict.keyBoost.get(h.key);
    if (kb) ev.push({ ...kb.evidence, detail: settled ? `${kb.evidence.detail}; the noted hypothesis holds at least ${MODEL.settledAt} after the factor: settled` : `${kb.evidence.detail}; it holds less than ${MODEL.settledAt} after the factor: probable, not settled` });
    else if (verdict.threadIndex === i && verdict.kind === "clearance") ev.push({ kind: "thread-note", detail: `the file says "${note!.text}" but the measurement agrees with a clearance diameter for that screw: not settled (factor 1)`, factor: 1 });
    else if (verdict.threadIndex === i) ev.push({ kind: "thread-note", detail: `the file says "${note!.text}" but the diameter does not fit it (likelihood under it is under 1/${MODEL.noteWeight} of the best hypothesis's): not settled (factor 1)`, factor: 1 });
  }
  return { evidence: ev, expected };
}

function joinOr(xs: string[]): string { return xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`; }

function describeGroup(members: Ambiguity["members"], obs: HoleObservation, companions: Companion[]): Ambiguity {
  const ds = members.map((m) => m.expectedDiameter).filter((d): d is number => d !== null);
  const sameDiameter = ds.length === members.length && Math.max(...ds) - Math.min(...ds) <= MODEL.sameDiameterTolerance;
  let what: string;
  if (ds.length < members.length) what = "a hole of no standard size, which any diameter fits, is among them";
  else if (sameDiameter) {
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
  const exactTie = sameDiameter && Math.max(...ds) - Math.min(...ds) < 1e-6;
  const tie = exactTie ? " (an exact tie in diameter: listed in order of prior preference, then by key)" : "";
  return { members, sameDiameter, text: `${joinOr(members.map((m) => m.phrase))}: ${what}${tie}; diameter alone cannot tell`, separators };
}

function buildAmbiguity(order: number[], p: Float64Array, obs: HoleObservation, companions: Companion[], sc: Scored): Ambiguity | null {
  const top = order[0];
  const topAlt = bestAltFor(top, sc.x, sc.L);
  const members: Ambiguity["members"] = [];
  const inMain = new Set<number>();
  const mk = (i: number): Ambiguity["members"][number] => { const a = bestAltFor(i, sc.x, sc.L); return { key: HYPS[i].key, probability: p[i], expectedDiameter: a?.d ?? null, phrase: a ? a.alt.phrase : "a hole of no standard size" }; };
  for (const i of order) {
    const a = bestAltFor(i, sc.x, sc.L);
    const same = a !== null && topAlt !== null && Math.abs(a.d - topAlt.d) <= MODEL.sameDiameterTolerance;
    if (p[i] < p[top] * 0.02) break; // below 2% of the leader a hypothesis is not worth listing, even at the leader's diameter
    if (p[i] >= p[top] / MODEL.ambiguityRatio || same) { members.push(mk(i)); inMain.add(i); }
  }
  // other coincidences among the likely hypotheses: two or more at one diameter that the main group does not hold
  const also: Ambiguity[] = [];
  const rest = order.filter((i) => !inMain.has(i) && p[i] >= p[top] * 0.02 && HYPS[i].alts.length > 0);
  const used = new Set<number>();
  for (const i of rest) {
    if (used.has(i)) continue;
    const d0 = bestAltFor(i, sc.x, sc.L)!.d;
    const g = rest.filter((j) => !used.has(j) && Math.abs(bestAltFor(j, sc.x, sc.L)!.d - d0) <= MODEL.sameDiameterTolerance);
    g.forEach((j) => used.add(j));
    if (g.length >= 2) also.push(describeGroup(g.map(mk), obs, companions));
  }
  const groups = members.length >= 2 ? [describeGroup(members, obs, companions), ...also] : also;
  if (groups.length === 0) return null;
  return { ...groups[0], also: groups.slice(1) };
}

// ----- the count key: what is observed, not what is inferred -----
export interface SizeRole { key: string; label: string; disputed: boolean }
export interface SizeRecord {
  diameter: number; name: string; roles: SizeRole[];
  /** other tabled sizes that land on this diameter when typed rounded (to 0.01 mm, or to 0.001 in and converted back): a count says what diameter was modelled, not what was intended */
  roundsFrom?: { name: string; by: "0.01 mm" | "0.001 in" }[];
}
/** What the note says about the diameter of a size key: the role the diameter has for the thread or screw the note names, and the identification's own settled flag. */
export interface NotedRole { key: string; role: "tap-drill" | "major-diameter" | "minor-diameter" | `clearance-${string}`; settled: boolean }
/**
 * The only field the counts package may count. It records what the measurement is consistent with, and it does not use the
 * prior at all. Let tau = max(0.0015 mm, 3 x sigma + systematic) (systematic: a mesh's stated bound on its absolute systematic
 * error, else 0) and N the distinct nominal diameters (over every hypothesis and every alternative; two nominals are one when
 * they differ by less than 1e-6 mm) within tau of the measured diameter.
 *  - a measured part: none (a made hole); a mesh with no stated systematic bound: none (not counted);
 *  - one nominal: "size": a hole modelled at a standard size within tau; roles is a LIST of what that size could be, not a probability;
 *  - two or three: "ambiguous", one record each, by diameter;
 *  - more than three: none (the measurement cannot separate the standard sizes near it);
 *  - none within tau: "off-size", with the nearest nominal and its distance.
 * Every "size" and "ambiguous" key carries `window` = 2 tau, the width of the diameter range that gives the key: a hole of no
 * standard size falls into some size's window by chance, at a rate of (the total width of the windows) / (the range), see
 * windowWidths. A count says what diameter was modelled, not what was intended: a rounded value can land on another standard size
 * (roundsFrom). `noted` is set only when a consistent (not near) thread note names a role among the roles of a "size" key.
 * The posterior probabilities are for display and ranking only and stay labelled as a guess.
 */
export type CountKey =
  | ({ kind: "size"; window: number; noted?: NotedRole } & SizeRecord)
  | { kind: "ambiguous"; sizes: SizeRecord[]; window: number }
  | { kind: "none"; reason: string }
  | { kind: "off-size"; nearest: { diameter: number; distance: number } };

const NOMINALS: SizeRecord[] = (() => {
  const all: { d: number; role: SizeRole }[] = [];
  for (const h of HYPS) for (const a of h.alts) all.push({ d: a.d, role: { key: h.key, label: a.phrase, disputed: a.disputed === true } });
  // counterbores are roles too: the face of a counterbore for a socket head cap screw, from the diameters the heads table holds
  // (a cell two lists disagree on keeps both values and says so). They are roles of a size, not hypotheses with a prior.
  for (const r of SOCKET_HEAD_TABLE.rows) {
    if (r.cbDiameter === null) continue;
    const dis = DISPUTES.find((x) => !x.resolved && x.id === `second-author-2-ext/metricSocketHeadCapScrew/${r.nominal}/counterboreDiameter`);
    const key = featureKey({ feature: "counterbore", series: "socket-head", size: r.nominal });
    const values = dis ? [r.cbDiameter, dis.other] : [r.cbDiameter];
    for (const v of values) all.push({ d: v, role: { key, label: `a counterbore for ${r.system === "inch" ? "a " : "an "}${r.label} socket head cap screw${dis ? " (value disputed between two lists)" : ""}`, disputed: dis !== undefined } });
  }
  all.sort((p, q) => p.d - q.d);
  const out: SizeRecord[] = [];
  for (const e of all) {
    const last = out[out.length - 1];
    if (last && e.d - last.diameter < 1e-6) { if (!last.roles.some((r) => r.key === e.role.key && r.label === e.role.label)) last.roles.push(e.role); }
    else out.push({ diameter: e.d, name: "", roles: [e.role] });
  }
  for (const r of out) {
    r.roles.sort((p, q) => (p.key < q.key ? -1 : p.key > q.key ? 1 : p.label < q.label ? -1 : 1));
    const inch = r.roles.find((x) => /^drilled-hole\/(number|letter|fraction)\//.test(x.key));
    const dn = inch ? drillByName(inch.label.replace(/^a plain hole made with a /, "").replace(/ drill$/, "")) : undefined;
    r.name = inch ? `${(dn?.name ?? inch.key.split("/")[2])} drill (${fmt(r.diameter)} mm)` : `${fmt(r.diameter)} mm`;
  }
  return out;
})();

/**
 * For each tabled nominal A, the other tabled nominals B that land on A when typed rounded: B rounded to 0.01 mm, or B converted to
 * inches, rounded to 0.001 in and converted back, lies within 0.0015 mm of A. Computed once, from the tables.
 */
export const ROUNDS_FROM: { diameter: number; name: string; from: { name: string; diameter: number; by: "0.01 mm" | "0.001 in" }[] }[] = (() => {
  const out = NOMINALS.map((r) => ({ diameter: r.diameter, name: r.name, from: [] as { name: string; diameter: number; by: "0.01 mm" | "0.001 in" }[] }));
  for (const b of NOMINALS) {
    const mm = Math.round(b.diameter * 100) / 100, inch = (Math.round((b.diameter / IN) * 1000) / 1000) * IN;
    for (const [v, by] of [[mm, "0.01 mm"], [inch, "0.001 in"]] as const) {
      for (let i = 0; i < NOMINALS.length; i++) {
        const a = NOMINALS[i];
        if (Math.abs(a.diameter - b.diameter) < 1e-6 || Math.abs(a.diameter - v) > 0.0015) continue;
        out[i].from.push({ name: b.name, diameter: b.diameter, by });
      }
    }
  }
  NOMINALS.forEach((r, i) => { if (out[i].from.length) r.roundsFrom = out[i].from.map((f) => ({ name: f.name, by: f.by })); });
  return out.filter((x) => x.from.length > 0);
})();

/** The count tolerance for a source: max(0.0015 mm, 3 sigma + systematic). */
export function countTolerance(sigma: number, systematic = 0): number { return Math.max(0.0015, 3 * sigma + systematic); }

/**
 * The total width (mm) of the count windows inside a diameter range [lo, hi], for a source kind, sigma and systematic bound: the chance
 * that a hole of NO standard size, with a flat density over the range, gets a "size" key is size / (hi - lo); likewise ambiguous and none
 * (four or more nominals in reach). `any` is the width where at least one nominal is within tau. A measured part, or a mesh with no
 * stated systematic bound, is never counted: all zero.
 */
export function windowWidths(kind: ObservationKind, sigma: number, systematic: number | null, lo: number, hi: number): { tau: number; window: number; range: number; size: number; ambiguous: number; none: number; any: number } {
  const tau = countTolerance(sigma, systematic ?? 0);
  const r = { tau, window: 2 * tau, range: hi - lo, size: 0, ambiguous: 0, none: 0, any: 0 };
  if (kind === "measured-part" || (kind === "mesh" && systematic === null)) return r;
  const ev: [number, number][] = [];
  for (const n of NOMINALS) { if (n.diameter + tau < lo || n.diameter - tau > hi) continue; ev.push([n.diameter - tau, 1], [n.diameter + tau, -1]); }
  ev.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  let c = 0, prev = lo;
  for (const [pos, dlt] of ev) {
    const at = Math.min(Math.max(pos, lo), hi);
    const w = at - prev;
    if (w > 0 && c > 0) { r.any += w; if (c === 1) r.size += w; else if (c <= 3) r.ambiguous += w; else r.none += w; }
    prev = Math.max(prev, at); c += dlt;
  }
  return r;
}

function countKeyFor(x: number, sigma: number, kind: ObservationKind, noted: NotedRole | null, systematic: number | null): CountKey {
  if (kind === "measured-part") return { kind: "none", reason: "a made hole" };
  if (kind === "mesh" && systematic === null) return { kind: "none", reason: "a mesh diameter without a stated bound on its systematic error is not counted" };
  const tau = countTolerance(sigma, systematic ?? 0), window = 2 * tau;
  let lo = 0, hi = NOMINALS.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (NOMINALS[m].diameter < x - tau) lo = m + 1; else hi = m; }
  const within: SizeRecord[] = [];
  for (let i = lo; i < NOMINALS.length && NOMINALS[i].diameter <= x + tau; i++) within.push(NOMINALS[i]);
  const rec = (r: SizeRecord): SizeRecord => ({ diameter: r.diameter, name: r.name, roles: r.roles.map((q) => ({ ...q })), ...(r.roundsFrom ? { roundsFrom: r.roundsFrom.map((q) => ({ ...q })) } : {}) });
  if (within.length === 0) {
    let best = NOMINALS[0];
    for (const r of NOMINALS) if (Math.abs(r.diameter - x) < Math.abs(best.diameter - x)) best = r;
    return { kind: "off-size", nearest: { diameter: best.diameter, distance: Math.abs(best.diameter - x) } };
  }
  if (within.length === 1) {
    const r = rec(within[0]);
    return { kind: "size", window, ...r, ...(noted && r.roles.some((q) => q.key === noted.key) ? { noted } : {}) };
  }
  if (within.length <= 3) return { kind: "ambiguous", sizes: within.map(rec), window };
  return { kind: "none", reason: "the measurement cannot separate the standard sizes near it" };
}

/** Only the count key of an observation (no ranking, no note): cheap enough for large simulations. */
export function countKeyOf(obs: HoleObservation): CountKey {
  const v = validate(obs);
  return countKeyFor(v.x, v.sigma, v.kind, null, v.systematic);
}

/** Rank the hypotheses for a measured hole. Throws HoleInputError for input that cannot be ranked. */
export function identifyHole(obs: HoleObservation, options?: IdentifyOptions): Identification {
  const v = validate(obs, options);
  const note = readNote(obs);
  // First pass without the note: its likelihoods say whether the note and the diameter conflict.
  let sc = score(obs, v, options);
  const verdict0 = planNote(note, sc);
  let verdict = verdict0;
  if (verdict0.keyBoost.size > 0 || verdict0.nominalBoost.size > 0 || verdict0.recess) sc = score(obs, v, options, verdict0);
  const p = probabilities(sc);
  const warnings = [...v.warnings, ...sc.ctx.warnings];
  // settled: a tap-drill agreement that leaves the noted hypothesis at settledAt or more after the factor
  let settledIdx: number | null = null;
  const secondUnread = note?.read.kind === "thread" && note.read.unreadSecondFeature === true;
  if (verdict.kind === "tap-drill" && !secondUnread && verdict.threadIndex !== null && p[verdict.threadIndex] >= MODEL.settledAt) { verdict = { ...verdict, kind: "settled" }; settledIdx = verdict.threadIndex; }

  // order: probability, then prior preference, then key (an exact tie in probability is listed by prior, then key)
  const order = Array.from(p.keys()).sort((a, b) => p[b] - p[a] || sc.priors[b] - sc.priors[a] || (HYPS[a].key < HYPS[b].key ? -1 : 1));
  let noteStatus: NoteStatus | null = null;
  let noted: NotedRole | null = null;
  if (note) {
    const r = note.read;
    const base = { note: note.text };
    const thread: Thread | null = r.kind === "thread" ? r.thread : verdict.threadIndex !== null ? THREADS.find((t) => t.key === HYPS[verdict.threadIndex!].key) ?? null : null;
    const lh = r.kind === "thread" ? r.leftHand : false;
    if (verdict.kind === "conflict" && thread) {
      const conf = verdict.conflict!;
      const topKey = order[0];
      const diameterFits = HYPS[topKey].key === NONSTANDARD_KEY ? "a hole of no standard size" : (bestAltFor(topKey, sc.x, sc.L)?.alt.phrase ?? HYPS[topKey].key);
      const band = nearBand(obs.kind, sc.sigma);
      const topIsStated = HYPS[topKey].key === thread.key;
      noteStatus = {
        ...base, result: r.kind, verdict: "conflict", leftHand: lh, stated: thread.key, readings: verdict.readings,
        conflict: { ...conf, diameterFits },
        text: `the note says ${desig(thread, lh)} (${thread.series}); the measured ${fmt(sc.x)} mm is ${fmt(conf.distance)} mm from its nearest diameter ${fmt(conf.statedNearestDiameter)} mm, outside what the note can explain${band > 0 ? ` (the near band is ${fmt(band)} mm)` : ""}${topIsStated ? "" : `; the most probable hypothesis without the note is ${HYPS[topKey].alts.length ? `${fmt(bestAltFor(topKey, sc.x, sc.L)!.d)} mm: ` : ""}${diameterFits}`}. Not settled: both are shown.${lhText(lh)}`,
      };
      warnings.push(`thread note conflicts with the diameter: ${noteStatus.text}`);
    } else if (verdict.kind === "near" && thread && (r.kind === "thread" || r.kind === "multiple")) {
      noteStatus = { ...base, result: r.kind, verdict: "near", nearWhat: verdict.nearWhat, distance: verdict.distance, leftHand: lh, stated: thread.key, readings: verdict.readings, text: verdict.text };
      warnings.push(verdict.text);
      // a near verdict names no role of a size
    } else if ((r.kind === "thread" || r.kind === "multiple") && thread && verdict.kind !== "no-thread") {
      const text = verdict.kind === "settled" ? `${verdict.text.replace(/ Note weight \d+\./, "")} The noted thread holds ${fmt(p[verdict.threadIndex!])} after the note's weight of ${MODEL.noteWeight}: settled.${lh ? "" : ""}`
        : verdict.kind === "tap-drill" ? `${verdict.text.replace(/\.( Note weight)/, ";$1")} It holds ${fmt(p[verdict.threadIndex!])}, under ${MODEL.settledAt}: probable, not settled.${secondUnread ? " A second operation in the note was not read, so the note alone does not settle it." : ""}` : verdict.kind === "major-diameter" || verdict.kind === "minor-diameter" ? `${verdict.text} Probable, not settled.` : verdict.text;
      noteStatus = { ...base, result: r.kind, verdict: verdict.kind, leftHand: lh, stated: thread.key, readings: verdict.readings, text };
      if (r.kind === "thread") for (const n of r.notes) warnings.push(`thread note: ${n}`);
      if (verdict.kind !== "settled") warnings.push(text);
      if (verdict.noted) noted = { ...verdict.noted, settled: verdict.kind === "settled" };
    } else if (r.kind === "screw-clearance") {
      noteStatus = { ...base, result: "screw-clearance", verdict: "no-thread", screw: r.screw ? { label: r.screw.label, nominal: r.screw.nominal, recess: r.recess } : undefined, text: `thread note "${note.text}": ${verdict.text}` };
    } else if (r.kind === "multiple") {
      noteStatus = { ...base, result: "multiple", verdict: "no-thread", readings: verdict.readings ?? r.readings.map(describeReading), text: `thread note "${note.text}": ${verdict.text}` };
      warnings.push(noteStatus.text);
    } else if (r.kind === "other-feature") {
      noteStatus = { ...base, result: "other-feature", verdict: "no-thread", text: `thread note "${note.text}" is ${r.detail}${r.what === "hardware" ? ". Nothing is boosted for it" : ""}` };
      warnings.push(noteStatus.text);
    } else if (r.kind === "ambiguous") {
      noteStatus = { ...base, result: "ambiguous", verdict: "no-thread", threads: r.threads.map((t) => t.key), text: `thread note "${note.text}" ${r.detail}: nothing is pinned, both are listed` };
      warnings.push(noteStatus.text);
    } else if (r.kind === "unsupported") {
      noteStatus = { ...base, result: "unsupported", verdict: "no-thread", unsupported: r.what, text: `thread note "${note.text}" is not a plain internal thread: ${r.detail}${r.nominal ? ` (nominal ${r.nominal})` : ""}. Not supported: no thread was pinned` };
      warnings.push(noteStatus.text);
    } else if (r.kind === "external") {
      noteStatus = { ...base, result: "external", verdict: "no-thread", leftHand: r.leftHand, text: `thread note "${note.text}": ${r.detail}.${lhText(r.leftHand)}` };
      warnings.push(noteStatus.text);
    } else if (r.kind === "series-mismatch") {
      noteStatus = { ...base, result: "series-mismatch", verdict: "no-thread", leftHand: r.leftHand, stated: r.thread.key, text: `thread note "${note.text}": ${r.detail}. Not settled.${lhText(r.leftHand)}` };
      warnings.push(noteStatus.text);
    } else if (r.kind === "unlisted") {
      noteStatus = { ...base, result: "unlisted", verdict: "no-thread", text: `thread note "${note.text}": ${r.detail}` };
      warnings.push(noteStatus.text);
    } else {
      noteStatus = { ...base, result: "unreadable", verdict: "no-thread", text: `thread note "${note.text}" could not be read${r.kind === "unreadable" && r.detail ? ` (${r.detail})` : ""} and was ignored` };
      warnings.push(noteStatus.text);
    }
  }
  if (sc.total <= 0) warnings.push("the measured diameter is impossible under every hypothesis; prior shown");

  const coverage = options?.coverage ?? MODEL.coverage, max = options?.maxCandidates ?? MODEL.maxCandidates;
  const picked: number[] = [];
  let cum = 0;
  if (options?.full) picked.push(...order);
  else for (const i of order) { if (picked.length >= max || cum >= coverage) break; picked.push(i); cum += p[i]; }
  if ((verdict.kind === "conflict" || verdict.kind === "near") && verdict.threadIndex !== null) if (!picked.includes(verdict.threadIndex)) picked.push(verdict.threadIndex); // give both
  if (note?.read.kind === "ambiguous") for (const t of note.read.threads) { const si = HYP_INDEX.get(t.key)!; if (!picked.includes(si)) picked.push(si); }
  const settled = settledIdx !== null;
  const candidates: Candidate[] = picked.map((i) => {
    const e = evidenceFor(i, obs, sc, note, verdict, settled);
    return { key: HYPS[i].key, probability: p[i], expectedDiameter: e.expected, evidence: e.evidence, ...(HYPS[i].disputed ? { disputed: true } : {}) };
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
    input: { diameter: sc.x, sigma: sc.sigma, sigmaRaisedFrom: v.sigmaRaisedFrom, kind: obs.kind, ...(v.systematic !== null ? { systematic: v.systematic } : {}) },
    countKey: countKeyFor(sc.x, v.sigma, obs.kind, noted, v.systematic),
    modelGrade: MODEL.grade, calibration: CALIBRATION_STATEMENT,
  };
}

export function formatCountKey(k: CountKey): string {
  const rounds = (x: SizeRecord) => (x.roundsFrom ?? []).map((q) => ` (also where a ${q.name} lands when typed to ${q.by === "0.01 mm" ? "two decimals in mm" : "three decimals in inches"})`).join("");
  const rec = (x: SizeRecord) => `${x.name}: ${x.roles.map((q) => `${q.label}${q.disputed ? " [disputed]" : ""}`).join("; ")}${rounds(x)}`;
  switch (k.kind) {
    case "size": return `size ${rec(k)} [window ${fmt(k.window)} mm]${k.noted ? ` (${notedText(k.noted)})` : ""}`;
    case "ambiguous": return `ambiguous: ${k.sizes.map(rec).join(" | ")} [window ${fmt(k.window)} mm each]`;
    case "none": return `none (${k.reason})`;
    case "off-size": return `off-size (nearest standard ${fmt(k.nearest.diameter)} mm, ${fmt(k.nearest.distance)} mm away)`;
  }
}
function notedText(n: NotedRole): string {
  const t = THREADS.find((x) => x.key === n.key);
  const who = t ? t.designation : `a ${n.key.split("/")[2]} screw`;
  if (n.role === "tap-drill") return `the note names ${who}; this diameter is its tap drill${n.settled ? ", settled" : ""}`;
  if (n.role === "major-diameter") return `the note names ${who}; the hole is modelled at the thread's major diameter, so the drilled size is not shown`;
  if (n.role === "minor-diameter") return `the note names ${who}; the hole is modelled at the thread's basic minor diameter, so the drilled size is not shown`;
  return `the note names ${who}; this diameter is its ${n.role.slice("clearance-".length)} clearance`;
}

/** Plain text for a result: probabilities to two significant figures, the prior marked as guessed. */
export function formatIdentification(r: Identification): string {
  const lines: string[] = [];
  lines.push(`measured ${fmt(r.input.diameter)} mm, sigma ${fmt(r.input.sigma)} mm${r.input.kind ? ` (${r.input.kind})` : ""}; prior: guessed (${r.modelGrade})`);
  for (const c of r.candidates) {
    lines.push(`${sig2(c.probability).padStart(7)}  ${c.key}${c.key === NONSTANDARD ? " (no standard size)" : ` (${describeKey(c.key)})`}${c.disputed ? " [value disputed between two lists]" : ""}${c.expectedDiameter !== null ? `  expects ${c.expectedDiameter.toFixed(4)} mm` : ""}`);
  }
  lines.push(`${sig2(r.other.probability).padStart(7)}  other (${r.other.count} keys)`);
  lines.push(`count key: ${formatCountKey(r.countKey)}`);
  for (const n of r.nearby) lines.push(`  nearby: ${n.key} (${describeKey(n.key)}) p=${sig2(n.probability)}, ${n.which} ${n.expectedDiameter.toFixed(4)} mm, ${n.distance.toFixed(4)} mm away`);
  if (r.ambiguity) for (const g of [r.ambiguity, ...(r.ambiguity.also ?? [])]) lines.push(`CANNOT SEPARATE: ${g.text}. What would separate them: ${g.separators.join("; ")}.`);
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
 * Within [0.02, 0.98]. Dimensions that differ by no more than 0.004 mm (MODEL.unit.tolerance, the same tolerance that
 * decides whether a value lies on a grid) count as one: below that the grid cannot tell two numbers apart, and a bolt
 * pattern of equal holes is one piece of evidence. Values 0.005 mm apart are separate pieces of evidence. See UNIT_DEDUPE_STATEMENT.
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
