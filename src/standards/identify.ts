// Identifying a hole: from a measured diameter (and whatever else is known) to ranked candidates with
// probabilities and the evidence for each. Bayes' rule over a list of hypotheses; every weight and ratio
// lives in MODEL below.
import { THREADS, Thread } from "./threads";
import { CLEARANCE_ROWS } from "./clearance";
import { SOCKET_HEAD_TABLE, FLAT_HEAD_TABLE, HEX_TABLE } from "./heads";
import { PINS_TABLE } from "./pins";
import { NUMBER_DRILLS, LETTER_DRILLS, FRACTIONAL_DRILLS, METRIC_DRILLS, Drill } from "./drills";
import { featureKey, describeKey } from "./keys";
import { inchSpelling, IN } from "./types";

export type HoleClass = "tapped" | "clearance" | "dowel" | "drilled" | "plain";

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
  /** the plain hole of no standard size: flat density over this range of diameters, mm */
  flat: { min: 0.3, max: 50 },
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
  /** a thread note that parses: probability given to that thread whatever the diameter says */
  statedProbability: 0.99,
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

// ----- hypotheses -----
export interface Alt { d: number; w: number; label: string }
export interface HypothesisInfo {
  key: string;
  cls: HoleClass;
  system: "inch" | "metric" | "neutral";
  alts: Alt[];
  nominal: string | null; // "M6" or "0.250": for matching screws, nuts and mating holes
  prior: number; // default prior probability (class weight, uniform within class)
}
const NONSTANDARD_KEY = "plain-hole/nonstandard/any";

function buildHypotheses(): HypothesisInfo[] {
  const raw: Omit<HypothesisInfo, "prior">[] = [];
  const w = MODEL.tappedDiameters;
  for (const t of THREADS) {
    raw.push({
      key: t.key, cls: "tapped", system: t.system === "unified" ? "inch" : "metric", nominal: t.nominal,
      alts: [
        { d: t.tapDrill.diameter, w: w.tapDrill, label: `tap drill ${t.tapDrill.name}` },
        { d: t.D, w: w.major, label: "major diameter" },
        { d: t.minorDiameter, w: w.minor, label: "basic minor diameter" },
      ],
    });
  }
  for (const r of CLEARANCE_ROWS) for (const [c, d] of Object.entries(r.fits)) {
    raw.push({ key: featureKey({ feature: "clearance-hole", series: r.system, size: r.nominal, cls: c }), cls: "clearance", system: r.system, nominal: r.nominal, alts: [{ d, w: 1, label: `${c} clearance for ${r.label}` }] });
  }
  for (const r of PINS_TABLE.rows) raw.push({ key: featureKey({ feature: "dowel-hole", series: r.system, size: r.size }), cls: "dowel", system: r.system, nominal: null, alts: [{ d: r.diameter, w: 1, label: `${r.label} dowel pin` }] });
  const drill = (series: string, size: string, dr: Drill, system: "inch" | "metric") =>
    raw.push({ key: featureKey({ feature: "drilled-hole", series, size }), cls: "drilled", system, nominal: null, alts: [{ d: dr.diameter, w: 1, label: `${dr.name} drill` }] });
  for (const d of NUMBER_DRILLS) drill("number", d.name.slice(1), d, "inch");
  for (const d of LETTER_DRILLS) drill("letter", d.name, d, "inch");
  for (const d of FRACTIONAL_DRILLS) drill("fraction", inchSpelling(d.inches!), d, "inch");
  for (const d of METRIC_DRILLS) drill("metric", d.name, d, "metric");
  raw.push({ key: NONSTANDARD_KEY, cls: "plain", system: "neutral", nominal: null, alts: [] });

  const count: Record<string, number> = {};
  for (const h of raw) count[h.cls] = (count[h.cls] ?? 0) + 1;
  return raw.map((h) => ({ ...h, prior: MODEL.classWeights[h.cls] / count[h.cls] }));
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
  diameter: number; // mm
  sigma: number; // mm, standard uncertainty of the measured diameter
  depth?: number;
  through?: boolean;
  bottom?: "flat" | "cone" | "unknown";
  unitEvidence?: { inch: number };
  companions?: Companion[];
  threadNote?: string;
}
export interface IdentifyOptions {
  /** weight per key (default 1 for a key not listed); a later package supplies these from counts */
  priors?: Record<string, number>;
  coverage?: number;
  maxCandidates?: number;
  /** return every hypothesis as a candidate (slow: for tests) */
  full?: boolean;
}
export interface Evidence { kind: "prior" | "diameter" | "unit-system" | "bottom" | "through" | "companion" | "mating" | "thread-note"; detail: string; factor: number }
export interface Candidate { key: string; probability: number; expectedDiameter: number | null; evidence: Evidence[] }
export interface NearbyThread { key: string; probability: number; expectedDiameter: number; distance: number; which: string }
export interface Identification {
  candidates: Candidate[];
  other: { probability: number; count: number };
  /** the threads whose nearest modelled diameter is closest to the measurement but which are not in `candidates` */
  nearby: NearbyThread[];
  warnings: string[];
}

// ----- thread notes -----
export function parseThreadNote(note: string): Thread | null {
  const s = note.toUpperCase().replace(/NO\.?\s*(?=\d)/g, "#").replace(/(\d)\s+(\d+\/\d+)/g, "$1-$2").replace(/\s+/g, " ").trim();
  const compact = s.replace(/\s/g, "");
  const m = /(?:^|[^A-Z0-9.])M(\d+(?:\.\d+)?)(?:[X×](\d+(?:\.\d+)?))?/.exec(compact);
  if (m) {
    const D = Number(m[1]);
    const P = m[2] !== undefined ? Number(m[2]) : undefined;
    const hit = THREADS.find((t) => t.system === "metric" && Math.abs(t.D - D) < 1e-9 && (P === undefined ? t.series === "metric coarse" : Math.abs(t.P - P) < 1e-9));
    if (hit) return hit;
  }
  const u = /(#?\d+(?:-\d+\/\d+|\/\d+)?)-(\d+)(?!\d|\/)/.exec(s);
  if (u) {
    const size = u[1], tpi = u[2];
    const cands = [`${size}-${tpi}`, ...(!size.startsWith("#") && /^\d+$/.test(size) ? [`#${size}-${tpi}`] : [])];
    if (!size.startsWith("#") && /^\d+$/.test(size)) cands.reverse(); // "10-32" means #10-32 before 10 in
    for (const c of cands) { const hit = THREADS.find((t) => t.designation === c); if (hit) return hit; }
  }
  const v = /(#?\d+(?:-\d+\/\d+|\/\d+)?)\s*(UNC|UNF|UNEF)/.exec(s);
  if (v) {
    const size = v[1];
    const names = !size.startsWith("#") && /^\d+$/.test(size) ? [`#${size}`, size] : [size];
    for (const n of names) {
      const hit = THREADS.find((t) => t.series === v[2] && t.designation.startsWith(`${n}-`) && (t.designation.slice(n.length + 1).match(/^\d+$/) !== null));
      if (hit) return hit;
    }
  }
  return null;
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

function buildContext(obs: HoleObservation): Ctx {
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
  const boost = (m: Map<string, { factor: number; evidence: Evidence[] }>, nominal: string, e: Evidence) => {
    const cur = m.get(nominal) ?? { factor: 1, evidence: [] };
    cur.factor *= e.factor; cur.evidence.push(e); m.set(nominal, cur);
  };
  const C = MODEL.companion;
  let recess = false;
  for (const comp of obs.companions ?? []) {
    const c = comp.diameter;
    if (comp.kind === "counterbore") {
      recess = true;
      for (const r of SOCKET_HEAD_TABLE.rows) {
        const dk = r.headDiameter;
        if (r.cbDiameter !== null && Math.abs(c - r.cbDiameter) <= C.matchTolerance) {
          boost(clearanceBoost, r.nominal, { kind: "companion", detail: `coaxial counterbore ${fmt(c)} mm matches the counterbore for an ${r.label} socket head cap screw (${fmt(r.cbDiameter)} mm)`, factor: C.fitExact });
        } else if (c >= dk && c <= dk * (1 + C.rangeRelative) + C.rangeAbsolute) {
          boost(clearanceBoost, r.nominal, { kind: "companion", detail: `coaxial counterbore ${fmt(c)} mm can seat an ${r.label} socket head (head ${fmt(dk)} mm)`, factor: C.fitRange });
        }
      }
    } else if (comp.kind === "countersink") {
      recess = true;
      for (const r of FLAT_HEAD_TABLE.rows) {
        if (comp.angle !== undefined && Math.abs(comp.angle - r.angle) > C.angleTolerance) continue;
        const hi = (r.theoreticalDiameter ?? r.headDiameter) * 1.1 + 0.3, lo = r.headDiameter * 0.97;
        if (c >= lo && c <= hi) {
          const angleNote = comp.angle !== undefined ? ` at ${comp.angle} degrees` : "";
          boost(clearanceBoost, r.nominal, { kind: "companion", detail: `coaxial countersink ${fmt(c)} mm${angleNote} fits an ${r.label} flat head screw (head ${fmt(r.headDiameter)} mm, ${r.angle} degrees)`, factor: C.fitExact });
        }
      }
    } else if (comp.kind === "hex-pocket") {
      recess = true;
      for (const r of HEX_TABLE.rows) {
        for (const af of [r.nutAcrossFlats, r.boltAcrossFlats]) {
          if (af !== null && c >= af && c <= af + C.hexMargin) {
            boost(clearanceBoost, r.nominal, { kind: "companion", detail: `coaxial hex pocket ${fmt(c)} mm across flats holds a ${r.label} nut or bolt head (${fmt(af)} mm)`, factor: C.fitRange });
            break;
          }
        }
      }
    } else if (comp.kind === "mating-clearance-hole") {
      for (const r of CLEARANCE_ROWS) {
        for (const [cls, d] of Object.entries(r.fits)) {
          if (Math.abs(d - c) <= MODEL.mating.tolerance) {
            boost(tappedBoost, r.nominal, { kind: "mating", detail: `the mating part has a ${fmt(c)} mm clearance hole, the ${cls} clearance for ${r.label} (${fmt(d)} mm)`, factor: MODEL.mating.factor });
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

function unitFactors(obs: HoleObservation): { inch: number; metric: number } | null {
  if (!obs.unitEvidence) return null;
  const p = Math.min(1, Math.max(0, obs.unitEvidence.inch));
  return { inch: 2 * p, metric: 2 * (1 - p) };
}

// ----- scoring -----
interface Scored { weights: Float64Array; lik: Float64Array; ctx: Ctx; priors: Float64Array; total: number }
function priorsFor(options?: IdentifyOptions): Float64Array {
  const p = new Float64Array(HYPS.length);
  if (!options?.priors) { HYPS.forEach((h, i) => { p[i] = h.prior; }); return p; }
  const sum: Record<string, number> = {};
  const wt = HYPS.map((h) => options.priors![h.key] ?? 1);
  HYPS.forEach((h, i) => { sum[h.cls] = (sum[h.cls] ?? 0) + wt[i]; });
  HYPS.forEach((h, i) => { p[i] = sum[h.cls] > 0 ? (MODEL.classWeights[h.cls] * wt[i]) / sum[h.cls] : 0; });
  return p;
}
const DEFAULT_PRIORS = priorsFor();

function score(obs: HoleObservation, options?: IdentifyOptions): Scored {
  const x = obs.diameter, v = obs.sigma * obs.sigma + MODEL.sModel * MODEL.sModel;
  const norm = 1 / Math.sqrt(2 * Math.PI * v), inv = 1 / (2 * v);
  const ctx = buildContext(obs);
  const uf = unitFactors(obs);
  const priors = options?.priors ? priorsFor(options) : DEFAULT_PRIORS;
  const n = HYPS.length;
  const weights = new Float64Array(n), lik = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const h = HYPS[i];
    let L = 0;
    if (h.alts.length === 0) L = x >= MODEL.flat.min && x <= MODEL.flat.max ? FLAT_DENSITY : 0;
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
  return { weights, lik, ctx, priors, total };
}

function stated(obs: HoleObservation): { thread: Thread | null; note: string } | null {
  if (!obs.threadNote || obs.threadNote.trim() === "") return null;
  return { thread: parseThreadNote(obs.threadNote), note: obs.threadNote.trim() };
}

function probabilities(obs: HoleObservation, sc: Scored): Float64Array {
  const n = HYPS.length;
  const p = new Float64Array(n);
  if (sc.total > 0) for (let i = 0; i < n; i++) p[i] = sc.weights[i] / sc.total;
  else for (let i = 0; i < n; i++) p[i] = HYPS[i].prior; // measurement impossible under every hypothesis
  const st = stated(obs);
  if (st?.thread) {
    const si = HYPS_INDEX(st.thread.key);
    const rest = 1 - p[si];
    const ps = MODEL.statedProbability;
    for (let i = 0; i < n; i++) p[i] = i === si ? ps : rest > 0 ? (p[i] * (1 - ps)) / rest : (1 - ps) / (n - 1);
  }
  return p;
}
const HYPS_INDEX = (key: string) => HYP_INDEX.get(key)!;

/** The single most probable hypothesis (first of equals), one pass, for large simulations. */
export function topHypothesis(obs: HoleObservation, options?: IdentifyOptions): { key: string; probability: number } {
  const p = probabilities(obs, score(obs, options));
  let b = 0;
  for (let i = 1; i < p.length; i++) if (p[i] > p[b]) b = i;
  return { key: HYPS[b].key, probability: p[b] };
}

/** Posterior probability of every hypothesis, largest first. Light: no evidence strings. */
export function posteriorAll(obs: HoleObservation, options?: IdentifyOptions): { key: string; probability: number }[] {
  const sc = score(obs, options);
  const p = probabilities(obs, sc);
  return HYPS.map((h, i) => ({ key: h.key, probability: p[i] })).sort((a, b) => b.probability - a.probability || (a.key < b.key ? -1 : 1));
}

function nearestAlt(h: HypothesisInfo, x: number): { alt: Alt; distance: number } | null {
  let best: Alt | null = null, bd = Infinity;
  for (const a of h.alts) { const d = Math.abs(a.d - x); if (d < bd) { bd = d; best = a; } }
  return best ? { alt: best, distance: bd } : null;
}

function evidenceFor(i: number, obs: HoleObservation, sc: Scored, prob: number, st: ReturnType<typeof stated>): { evidence: Evidence[]; expected: number | null } {
  const h = HYPS[i];
  const ev: Evidence[] = [];
  const share = h.prior;
  ev.push({ kind: "prior", detail: `${CLASS_NAME[h.cls]} holes carry ${MODEL.classWeights[h.cls]} of the prior, shared over their keys: this key ${fmt(share)}`, factor: sc.priors[i] });
  let expected: number | null = null;
  if (h.alts.length === 0) {
    ev.push({ kind: "diameter", detail: `measured ${fmt(obs.diameter)} mm, sigma ${fmt(obs.sigma)}: flat density over ${MODEL.flat.min} to ${MODEL.flat.max} mm`, factor: 1 });
  } else {
    const v = obs.sigma * obs.sigma + MODEL.sModel * MODEL.sModel;
    let bestC = -1, bestAlt = h.alts[0];
    for (const a of h.alts) { const c = a.w * Math.exp(-((obs.diameter - a.d) ** 2) / (2 * v)); if (c > bestC) { bestC = c; bestAlt = a; } }
    expected = bestAlt.d;
    const dev = obs.diameter - bestAlt.d;
    const z = dev / Math.sqrt(v);
    ev.push({
      kind: "diameter",
      detail: `measured ${fmt(obs.diameter)} mm (sigma ${fmt(obs.sigma)}), expected ${fmt(bestAlt.d)} mm as ${bestAlt.label}: difference ${fmt(dev)} mm, ${fmt(z)} standard deviations (with model spread ${MODEL.sModel} mm); factor is the likelihood against a hole of no standard size`,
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
  if (st?.thread && st.thread.key === h.key) {
    ev.push({ kind: "thread-note", detail: `stated in the file: "${st.note}" (settles it: probability fixed at ${MODEL.statedProbability} whatever the diameter says)`, factor: MODEL.statedProbability / (1 - MODEL.statedProbability) });
  }
  void prob;
  return { evidence: ev, expected };
}

/** Rank the hypotheses for a measured hole. */
export function identifyHole(obs: HoleObservation, options?: IdentifyOptions): Identification {
  const sc = score(obs, options);
  const p = probabilities(obs, sc);
  const st = stated(obs);
  const warnings = [...sc.ctx.warnings];
  if (st && !st.thread) warnings.push(`thread note "${st.note}" could not be read and was ignored`);
  if (sc.total <= 0) warnings.push("the measured diameter is impossible under every hypothesis (outside 0.3 to 50 mm?); prior shown");
  if (st?.thread) {
    const near = nearestAlt(HYPS[HYPS_INDEX(st.thread.key)], obs.diameter);
    if (near && near.distance > 0.3 + 3 * obs.sigma) warnings.push(`the stated thread ${st.thread.designation} expects ${fmt(near.alt.d)} mm at the nearest, ${fmt(near.distance)} mm from the measurement`);
  }
  const order = Array.from(p.keys()).sort((a, b) => p[b] - p[a] || (HYPS[a].key < HYPS[b].key ? -1 : 1));
  const coverage = options?.coverage ?? MODEL.coverage, max = options?.maxCandidates ?? MODEL.maxCandidates;
  const picked: number[] = [];
  let cum = 0;
  if (options?.full) picked.push(...order);
  else for (const i of order) { if (picked.length >= max || cum >= coverage) break; picked.push(i); cum += p[i]; }
  const candidates: Candidate[] = picked.map((i) => {
    const e = evidenceFor(i, obs, sc, p[i], st);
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
      near.push({ i, distance: Math.abs(h.alts[0].d - obs.diameter), alt: h.alts[0] });
    });
    near.sort((a, b) => a.distance - b.distance || (HYPS[a.i].key < HYPS[b.i].key ? -1 : 1));
    for (const n of near.slice(0, MODEL.nearbyThreads)) nearby.push({ key: HYPS[n.i].key, probability: p[n.i], expectedDiameter: n.alt.d, distance: n.distance, which: n.alt.label });
  }
  return { candidates, other: { probability: Math.max(0, rest), count: HYPS.length - picked.length }, nearby, warnings };
}

/** One line per candidate for printing. */
export function formatIdentification(r: Identification): string {
  const lines = r.candidates.map((c) => `${c.probability.toFixed(4)}  ${c.key}${c.key === NONSTANDARD_KEY ? " (no standard size)" : ` (${describeKey(c.key)})`}${c.expectedDiameter !== null ? `  expects ${c.expectedDiameter.toFixed(4)} mm` : ""}`);
  lines.push(`${r.other.probability.toFixed(4)}  other (${r.other.count} keys)`);
  for (const n of r.nearby) lines.push(`  nearby: ${n.key} (${describeKey(n.key)}) p=${n.probability.toExponential(2)}, ${n.which} ${n.expectedDiameter.toFixed(4)} mm, ${n.distance.toFixed(4)} mm away`);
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
  let logLR = 0;
  for (const v of dimensions) {
    if (!Number.isFinite(v) || v <= 0) continue;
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
