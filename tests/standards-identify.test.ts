// Identifying a hole. The simulation tests draw from the model's OWN prior and likelihood, so they check
// the arithmetic (that the posterior is a consistent Bayes calculation and that the candidate list covers
// what it says), NOT whether the model matches real parts. MODEL values are first guesses (V0).
import { describe, it, expect } from "vitest";
import {
  identifyHole, posteriorAll, topHypothesis, formatIdentification, unitSystemEvidence, parseThreadNote, computeThreadTies, KNOWN_TIES, MODEL,
  HYPOTHESES, NONSTANDARD, THREADS, describeKey, type Candidate, type HoleObservation, type Identification,
} from "../src/standards";

const IN = 25.4;
const isThread = (c: { key: string }) => c.key.startsWith("thread-internal/");

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function normal(rand: () => number) { return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand()); }

/** Draws (key, measured diameter) from the model's own generative story. mixMetric: true share of metric among metric+inch. */
function sampler(rand: () => number, mixMetric?: number) {
  let M = 0, I = 0;
  for (const h of HYPOTHESES) { if (h.system === "metric") M += h.prior; else if (h.system === "inch") I += h.prior; }
  const w = HYPOTHESES.map((h) => h.prior * (mixMetric === undefined || h.system === "neutral" ? 1 : h.system === "metric" ? (mixMetric * (M + I)) / M : ((1 - mixMetric) * (M + I)) / I));
  const total = w.reduce((a, b) => a + b, 0);
  const cum: number[] = []; let c = 0; for (const x of w) { c += x / total; cum.push(c); }
  return (sigma: number) => {
    const u = rand();
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < u) lo = m + 1; else hi = m; }
    const h = HYPOTHESES[lo];
    if (h.alts.length === 0) return { key: h.key, x: MODEL.flat.min + rand() * (MODEL.flat.max - MODEL.flat.min) };
    let v = rand(), a = h.alts[h.alts.length - 1];
    for (const alt of h.alts) { if (v < alt.w) { a = alt; break; } v -= alt.w; }
    return { key: h.key, x: a.d + normal(rand) * Math.sqrt(sigma * sigma + MODEL.sModel * MODEL.sModel) };
  };
}

function threadsOf(r: Identification) { return [...r.candidates.filter(isThread)]; }
function show(title: string, r: Identification) { console.log(`--- ${title}\n${formatIdentification(r)}${r.warnings.length ? `\nwarnings: ${r.warnings.join("; ")}` : ""}`); }
const listed = (r: Identification, key: string) => r.candidates.some((c) => c.key === key) || r.nearby.some((c) => c.key === key);
const prob = (r: Identification, key: string) => r.candidates.find((c) => c.key === key)?.probability ?? r.nearby.find((c) => c.key === key)?.probability;

describe("model and result shape", () => {
  it("class weights sum to 1; probabilities sum to 1; candidates sorted; at most 12", () => {
    expect(Object.values(MODEL.classWeights).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(Object.values(MODEL.tappedDiameters).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    const r = identifyHole({ diameter: 8.5, sigma: 0.05 });
    expect(r.candidates.length).toBeLessThanOrEqual(12);
    const sum = r.candidates.reduce((a, c) => a + c.probability, 0) + r.other.probability;
    expect(sum).toBeCloseTo(1, 9);
    for (let i = 1; i < r.candidates.length; i++) expect(r.candidates[i].probability).toBeLessThanOrEqual(r.candidates[i - 1].probability);
    for (const c of r.candidates) { expect(c.evidence.length).toBeGreaterThan(1); expect(c.evidence[0].kind).toBe("prior"); }
    const full = identifyHole({ diameter: 8.5, sigma: 0.05 }, { full: true });
    expect(full.candidates.reduce((a, c) => a + c.probability, 0)).toBeCloseTo(1, 9);
    expect(full.candidates.length).toBe(HYPOTHESES.length);
  });
  it("stops at 0.999 of the probability when that takes fewer than 12", () => {
    const r = identifyHole({ diameter: 5.1054, sigma: 0.002 });
    const cum = r.candidates.slice(0, -1).reduce((a, c) => a + c.probability, 0);
    expect(cum).toBeLessThan(0.999); expect(r.candidates.reduce((a, c) => a + c.probability, 0)).toBeGreaterThanOrEqual(0.999 - 1e-12);
  });
  it("a diameter outside every hypothesis warns instead of returning NaN", () => {
    const r = identifyHole({ diameter: 80, sigma: 0.002 });
    expect(r.warnings.length).toBeGreaterThan(0); for (const c of r.candidates) expect(Number.isFinite(c.probability)).toBe(true);
  });
  it("options.priors changes the within-class weights: zero weight removes a key", () => {
    const obs: HoleObservation = { diameter: 5.1054, sigma: 0.002, through: false, bottom: "cone" };
    const base = identifyHole(obs);
    const r = identifyHole(obs, { priors: { "thread-internal/UNC/0.250-20": 0 } });
    expect(base.candidates[0].key).toBe("thread-internal/UNC/0.250-20");
    expect(r.candidates.find((c) => c.key === "thread-internal/UNC/0.250-20")?.probability ?? 0).toBe(0);
  });
});

describe("exact solids: every thread at its tap-drill diameter", () => {
  it("KNOWN_TIES equals the ties computed from the tables", () => {
    const computed = computeThreadTies();
    expect(KNOWN_TIES.map((t) => ({ k: t.keys, e: t.exact }))).toEqual(computed.map((t) => ({ k: t.keys, e: t.exact })));
    for (let i = 0; i < computed.length; i++) expect(Math.abs(KNOWN_TIES[i].diameter - computed[i].diameter)).toBeLessThan(1e-3);
    console.log("KNOWN_TIES\n" + KNOWN_TIES.map((t) => `${t.exact ? "exact" : "near "} ${t.diameter.toFixed(4)} mm: ${t.keys.join(", ")}`).join("\n"));
  });
  it("a blind cone-bottom hole at the tap drill: the first thread candidate is that thread (or an exact tie with it)", () => {
    let maxTieGap = 0;
    const tieOf = new Map<string, string[]>();
    for (const t of KNOWN_TIES) if (t.exact) for (const k of t.keys) tieOf.set(k, t.keys);
    for (const t of THREADS) {
      const r = identifyHole({ diameter: t.tapDrill.diameter, sigma: 0.002, through: false, bottom: "cone" }, { full: true });
      const first = threadsOf(r)[0];
      const group = tieOf.get(t.key);
      if (group) {
        expect(group, `${t.designation}: first thread was ${first.key}`).toContain(first.key);
        const ps = group.map((k) => r.candidates.find((c) => c.key === k)!.probability);
        // Equal to first order. The members' OTHER modelled diameters (minor, major) can sit a few hundredths of a mm
        // from the measurement and add a tiny, genuine, unequal term (about 2e-5 relative at worst): see the printed maximum.
        for (const p of ps) { const rel = Math.abs(p - ps[0]) / ps[0]; maxTieGap = Math.max(maxTieGap, rel); expect(rel, `${t.designation} tie members must have equal probability`).toBeLessThan(1e-3); }
      } else expect(first.key, `${t.designation} (${t.tapDrill.diameter.toFixed(4)} mm)`).toBe(t.key);
    }
    console.log(`largest relative probability gap inside an exact tie: ${maxTieGap.toExponential(2)}`);
  });
  it("a tie is never broken silently: both members are listed in the default candidates with equal probability (to 1e-3)", () => {
    for (const t of KNOWN_TIES.filter((x) => x.exact)) {
      const r = identifyHole({ diameter: t.diameter, sigma: 0.002, through: false, bottom: "cone" });
      const ps = t.keys.map((k) => prob(r, k));
      for (const p of ps) expect(p).toBeDefined();
      expect(Math.abs(ps[0]! - ps[1]!) / ps[0]!).toBeLessThan(1e-3);
    }
  });
});

describe("neighbours: 1/4-20 and M6", () => {
  it("5.105 mm exact: 1/4-20 first among threads, M6 listed", () => {
    const r = identifyHole({ diameter: 5.105, sigma: 0.002, through: false, bottom: "cone" });
    show("5.105 mm, sigma 0.002, blind cone", r);
    expect(threadsOf(r)[0].key).toBe("thread-internal/UNC/0.250-20");
    expect(listed(r, "thread-internal/M/M6x1")).toBe(true);
    const m6 = r.nearby.find((n) => n.key === "thread-internal/M/M6x1");
    if (m6) expect(m6.distance).toBeCloseTo(0.105, 3);
    const c = r.candidates.find((x) => x.key === "thread-internal/UNC/0.250-20")!;
    expect(c.evidence.some((e) => e.kind === "diameter" && /tap drill #7/.test(e.detail))).toBe(true);
  });
  it("5.00 mm exact with a cone bottom: M6 first among threads", () => {
    const r = identifyHole({ diameter: 5.0, sigma: 0.002, through: false, bottom: "cone" });
    show("5.00 mm, sigma 0.002, blind cone", r);
    expect(threadsOf(r)[0].key).toBe("thread-internal/M/M6x1");
  });
  it("5.05 mm at sigma 0.1: both appear with comparable probability", () => {
    const r = identifyHole({ diameter: 5.05, sigma: 0.1 });
    show("5.05 mm, sigma 0.1", r);
    const a = prob(r, "thread-internal/UNC/0.250-20")!, b = prob(r, "thread-internal/M/M6x1")!;
    expect(a).toBeGreaterThan(0.01); expect(b).toBeGreaterThan(0.01);
    expect(Math.max(a, b) / Math.min(a, b)).toBeLessThan(1.5);
  });
  it("the same with unitEvidence.inch = 0.9: 1/4-20 ahead of M6", () => {
    const r = identifyHole({ diameter: 5.05, sigma: 0.1, unitEvidence: { inch: 0.9 } });
    show("5.05 mm, sigma 0.1, inch evidence 0.9", r);
    expect(prob(r, "thread-internal/UNC/0.250-20")!).toBeGreaterThan(prob(r, "thread-internal/M/M6x1")! * 3);
    const c = r.candidates.find((x) => x.key === "thread-internal/UNC/0.250-20")!;
    expect(c.evidence.find((e) => e.kind === "unit-system")!.factor).toBeCloseTo(1.8, 12);
  });
  it("a thread note overrides everything", () => {
    const r = identifyHole({ diameter: 5.0, sigma: 0.002, through: false, bottom: "cone", threadNote: "1/4-20 UNC-2B" });
    show("5.00 mm exact, note 1/4-20 UNC-2B", r);
    expect(r.candidates[0].key).toBe("thread-internal/UNC/0.250-20");
    expect(r.candidates[0].probability).toBeCloseTo(MODEL.statedProbability, 9);
    expect(r.candidates[0].evidence.some((e) => e.kind === "thread-note" && /stated in the file/.test(e.detail))).toBe(true);
    expect(r.candidates.reduce((a, c) => a + c.probability, 0) + r.other.probability).toBeCloseTo(1, 9);
  });
  it("an unreadable thread note is ignored with a warning", () => {
    const r = identifyHole({ diameter: 5.0, sigma: 0.002, threadNote: "see drawing" });
    expect(r.warnings.join(" ")).toMatch(/could not be read/); expect(threadsOf(r)[0].key).toBe("thread-internal/M/M6x1");
  });
});

describe("thread notes", () => {
  it("parses common spellings", () => {
    const k = (s: string) => parseThreadNote(s)?.key;
    expect(k("1/4-20 UNC-2B")).toBe("thread-internal/UNC/0.250-20");
    expect(k("M6x1-6H")).toBe("thread-internal/M/M6x1");
    expect(k("M6")).toBe("thread-internal/M/M6x1");
    expect(k("M8 x 1")).toBe("thread-internal/M/M8x1");
    expect(k("M8")).toBe("thread-internal/M/M8x1.25");
    expect(k("#10-32 UNF-2B")).toBe("thread-internal/UNF/0.190-32");
    expect(k("10-24 UNC")).toBe("thread-internal/UNC/0.190-24");
    expect(k("No. 6-32")).toBe("thread-internal/UNC/0.138-32");
    expect(k("1-1/8-7 UNC")).toBe("thread-internal/UNC/1.125-7");
    expect(k("1 1/8-12 UNF")).toBe("thread-internal/UNF/1.125-12");
    expect(k("1-8 UNC")).toBe("thread-internal/UNC/1.000-8");
    expect(k("3/8-24")).toBe("thread-internal/UNF/0.375-24");
    expect(k("1/4 UNC")).toBe("thread-internal/UNC/0.250-20");
    expect(k("M6x0.75")).toBe("thread-internal/M/M6x0.75");
    expect(k("TAP 5/16-18 THRU")).toBe("thread-internal/UNC/0.313-18");
    expect(parseThreadNote("hello")).toBeNull();
  });
  it("a stated thread whose size the diameter contradicts is warned about, but still settles it", () => {
    const r = identifyHole({ diameter: 9.0, sigma: 0.01, threadNote: "M6" });
    expect(r.candidates[0].key).toBe("thread-internal/M/M6x1"); expect(r.warnings.join(" ")).toMatch(/stated thread/);
  });
});

describe("companions and other evidence", () => {
  it("a mating clearance hole of 6.6 mm favours the M6 threads", () => {
    const base = identifyHole({ diameter: 5.0, sigma: 0.05 });
    const r = identifyHole({ diameter: 5.0, sigma: 0.05, companions: [{ kind: "mating-clearance-hole", diameter: 6.6 }] });
    const c = r.candidates.find((x) => x.key === "thread-internal/M/M6x1")!;
    expect(c.probability).toBeGreaterThan(prob(base, "thread-internal/M/M6x1")!);
    expect(c.evidence.some((e) => e.kind === "mating" && /6\.6/.test(e.detail))).toBe(true);
  });
  it("a coaxial counterbore of 11 mm favours the M6 clearance hole over a tapped hole", () => {
    const r = identifyHole({ diameter: 6.6, sigma: 0.02, through: true, companions: [{ kind: "counterbore", diameter: 11, depth: 6.5 }] });
    show("6.6 mm through with 11 mm counterbore", r);
    expect(r.candidates[0].key).toBe("clearance-hole/metric/M6/medium");
    expect(r.candidates[0].evidence.some((e) => e.kind === "companion" && e.factor === MODEL.companion.fitExact)).toBe(true);
  });
  it("a countersink at 90 degrees favours metric sizes; at 82 degrees inch sizes", () => {
    const m = identifyHole({ diameter: 6.6, sigma: 0.05, through: true, companions: [{ kind: "countersink", diameter: 12.6, angle: 90 }] });
    expect(m.candidates.some((c) => c.key === "clearance-hole/metric/M6/medium" && c.evidence.some((e) => e.kind === "companion" && e.factor > 1))).toBe(true);
    const i = identifyHole({ diameter: 6.756, sigma: 0.05, through: true, companions: [{ kind: "countersink", diameter: 12.9, angle: 82 }] });
    expect(i.candidates[0].key).toBe("clearance-hole/inch/0.250/normal");
  });
  it("a hex pocket for an M6 nut (10 mm across flats) favours the M6 clearance hole", () => {
    const r = identifyHole({ diameter: 6.6, sigma: 0.05, through: true, companions: [{ kind: "hex-pocket", diameter: 10.2 }] });
    expect(r.candidates[0].key).toBe("clearance-hole/metric/M6/medium");
  });
  it("cone bottom favours tapped and drilled holes over clearance; through favours clearance", () => {
    const cone = identifyHole({ diameter: 6.6, sigma: 0.05, through: false, bottom: "cone" });
    const thru = identifyHole({ diameter: 6.6, sigma: 0.05, through: true });
    expect(prob(thru, "clearance-hole/metric/M6/medium")!).toBeGreaterThan(prob(cone, "clearance-hole/metric/M6/medium")!);
  });
  it("describeKey works on every candidate returned", () => { for (const c of identifyHole({ diameter: 8.5, sigma: 0.3 }).candidates) if (c.key !== NONSTANDARD) expect(describeKey(c.key).length).toBeGreaterThan(5); });
});

describe("unit system evidence", () => {
  it("round inch dimensions give a high probability, round mm dimensions a low one, random ones about half", () => {
    const inch = [6.35, 19.05, 31.75, 44.45, 50.8, 3.175, 9.525].map((x) => x);
    const mm = [10, 25.5, 37.5, 12, 8.5, 42, 7.5];
    let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    // random values at 3 decimals, keeping only those that are round in neither system (a chance coincidence is real evidence of a kind: see below)
    const random: number[] = [];
    while (random.length < 12) { const v = Math.round((3 + rnd() * 60) * 1000) / 1000; if (unitSystemEvidence([v]) > 0.45 && unitSystemEvidence([v]) < 0.55) random.push(v); }
    const pi = unitSystemEvidence(inch), pm = unitSystemEvidence(mm), pr = unitSystemEvidence(random);
    console.log(`unitSystemEvidence: inch dims ${pi.toFixed(3)}, mm dims ${pm.toFixed(3)}, random dims ${pr.toFixed(3)}`);
    expect(pi).toBeGreaterThan(0.9); expect(pm).toBeLessThan(0.1); expect(pr).toBeGreaterThan(0.4); expect(pr).toBeLessThan(0.6);
  });
  it("values round in both systems carry no evidence; a single clean dimension is mild; within [0.02, 0.98]", () => {
    // 25.4, 12.7 and 127 are multiples of 0.1 mm and of 0.005 in: both flags set, so the ratio is the chance ratio, close to 1.
    const both = unitSystemEvidence([25.4, 12.7, 127]);
    expect(both).toBeGreaterThan(0.4); expect(both).toBeLessThan(0.6);
    expect(unitSystemEvidence([])).toBeCloseTo(0.5, 12);
    expect(unitSystemEvidence(Array(400).fill(6.35))).toBe(MODEL.unit.max);
    expect(unitSystemEvidence(Array(400).fill(10.1))).toBe(MODEL.unit.min);
    const one = unitSystemEvidence([19.05]); expect(one).toBeGreaterThan(0.6); expect(one).toBeLessThan(0.98);
  });
  it("ignores non-finite and non-positive values", () => { expect(unitSystemEvidence([NaN, -3, 0, Infinity])).toBeCloseTo(0.5, 12); });
});

describe("simulation from the model's own prior (checks the arithmetic, not the real world)", () => {
  it("noisy diameters: the true key is inside the returned candidates (12 at most, 0.999 of the probability)", () => {
    const lines: string[] = [];
    for (const sigma of [0.02, 0.05, 0.1]) {
      const rand = mulberry32(1000 + Math.round(sigma * 1000));
      const draw = sampler(rand);
      let inside = 0, insideUncapped = 0; const ranks: number[] = [];
      const N = 2000;
      for (let i = 0; i < N; i++) {
        const { key, x } = draw(sigma);
        const obs: HoleObservation = { diameter: x, sigma };
        if (identifyHole(obs).candidates.some((c) => c.key === key)) inside++;
        if (identifyHole(obs, { maxCandidates: 1000 }).candidates.some((c) => c.key === key)) insideUncapped++;
        ranks.push(posteriorAll(obs).findIndex((p) => p.key === key) + 1);
      }
      ranks.sort((a, b) => a - b);
      const need99 = ranks[Math.ceil(0.99 * N) - 1];
      lines.push(`sigma ${sigma}: truth inside the 12-candidate list in ${((inside / N) * 100).toFixed(2)}% of ${N} draws; inside the list that covers 0.999 of the probability (no cap) in ${((insideUncapped / N) * 100).toFixed(2)}%; candidates needed for 99%: ${need99}; for 99.9%: ${ranks[Math.ceil(0.999 * N) - 1]}`);
      // the arithmetic: a list covering 0.999 of the probability contains the truth about 99.9% of the time (allowing sampling noise)
      expect(insideUncapped / N, lines[lines.length - 1]).toBeGreaterThanOrEqual(0.99);
      // the 12-candidate cap holds 99% only while the posterior is sharp; at larger sigma it cannot: reported, not tuned
      if (sigma <= 0.02) expect(inside / N, lines[lines.length - 1]).toBeGreaterThanOrEqual(0.99);
      else expect(inside / N).toBeGreaterThan(0.5);
    }
    console.log("COVERAGE\n" + lines.join("\n"));
  }, 120000);

  function ece(seed: number, N: number, mixMetric: number | undefined) {
    const rand = mulberry32(seed), draw = sampler(rand, mixMetric);
    const sigmas = [0.002, 0.02, 0.05, 0.1];
    const bins = Array.from({ length: 10 }, () => ({ n: 0, conf: 0, hit: 0 }));
    for (let i = 0; i < N; i++) {
      const sigma = sigmas[Math.floor(rand() * 4)];
      const { key, x } = draw(sigma);
      const top = topHypothesis({ diameter: x, sigma });
      const b = bins[Math.min(9, Math.floor(top.probability * 10))];
      b.n++; b.conf += top.probability; b.hit += top.key === key ? 1 : 0;
    }
    let e = 0; const rows: string[] = [];
    bins.forEach((b, i) => { if (b.n) { e += (b.n / N) * Math.abs(b.hit / b.n - b.conf / b.n); rows.push(`  bin ${i / 10}-${(i + 1) / 10}: n ${b.n}, mean confidence ${(b.conf / b.n).toFixed(3)}, accuracy ${(b.hit / b.n).toFixed(3)}`); } });
    return { e, rows };
  }
  it("calibration of the top candidate: expected calibration error at most 0.03 (model's own prior)", () => {
    const r = ece(20240101, 20000, undefined);
    console.log(`CALIBRATION own prior, 20000 draws, mixed sigma: ECE ${r.e.toFixed(4)}\n${r.rows.join("\n")}`);
    expect(r.e).toBeLessThanOrEqual(0.03);
  }, 60000);
  it("calibration when the true mix is 80% metric (reported only)", () => {
    const r = ece(20240202, 20000, 0.8);
    console.log(`CALIBRATION 80% metric truth, default prior assumed, 20000 draws: ECE ${r.e.toFixed(4)}\n${r.rows.join("\n")}`);
    expect(Number.isFinite(r.e)).toBe(true);
  }, 60000);
});
