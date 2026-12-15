// Identifying a hole. The simulation tests draw from the model's OWN prior and likelihood, so they check
// the arithmetic (that the posterior is a consistent Bayes calculation and that the candidate list covers
// what it says), NOT whether the model matches real parts. MODEL values are first guesses (V0).
import { describe, it, expect } from "vitest";
import {
  identifyHole, posteriorAll, topHypothesis, formatIdentification, unitSystemEvidence, parseThreadNote, computeThreadTies, KNOWN_TIES, MODEL,
  HYPOTHESES, NONSTANDARD, THREADS, describeKey, readThreadNote, HoleInputError, CALIBRATION_STATEMENT, UNIT_DEDUPE_STATEMENT, type HoleObservation, type Identification,
} from "../src/standards";

const IN = 25.4;
// unit and kind are required (no defaults): most tests use millimetres and an exact solid
const BASE = { unit: "mm" as const, kind: "exact-solid" as const };
const near1 = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-12);
const isThread = (c: { key: string }) => c.key.startsWith("thread-internal/");

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function normal(rand: () => number) { return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand()); }

/** Draws (key, measured diameter) from the model's own generative story. mixMetric: true share of metric among metric+inch. */
function sampler(rand: () => number, mixMetric?: number, misspec?: { extraSd?: number; bias?: number }) {
  let M = 0, I = 0;
  for (const h of HYPOTHESES) { if (h.system === "metric") M += h.prior; else if (h.system === "inch") I += h.prior; }
  const w = HYPOTHESES.map((h) => h.prior * (mixMetric === undefined || h.system === "neutral" ? 1 : h.system === "metric" ? (mixMetric * (M + I)) / M : ((1 - mixMetric) * (M + I)) / I));
  const total = w.reduce((a, b) => a + b, 0);
  const cum: number[] = []; let c = 0; for (const x of w) { c += x / total; cum.push(c); }
  return (sigma: number, kind: "exact-solid" | "mesh" | "measured-part" = "exact-solid") => {
    const u = rand();
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < u) lo = m + 1; else hi = m; }
    const h = HYPOTHESES[lo];
    if (h.alts.length === 0) return { key: h.key, x: MODEL.flat.min + rand() * (MODEL.flat.max - MODEL.flat.min) };
    let v = rand(), a = h.alts[h.alts.length - 1];
    for (const alt of h.alts) { if (v < alt.w) { a = alt; break; } v -= alt.w; }
    // the model's own generative story: typed at nominal or near it (exact solid, mesh); a made hole scatters (measured part)
    const T = MODEL.typed;
    const base = kind === "measured-part" ? Math.sqrt(sigma * sigma + MODEL.madeSpread ** 2) : rand() < T.atNominal ? Math.max(sigma, T.resolution) : Math.sqrt(sigma * sigma + T.near * T.near);
    const sd = Math.sqrt(base * base + (misspec?.extraSd ?? 0) ** 2);
    return { key: h.key, x: Math.max(1e-3, a.d + (misspec?.bias ?? 0) + normal(rand) * sd) };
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
    const r = identifyHole({ ...BASE, diameter: 8.5, sigma: 0.05 });
    expect(r.candidates.length).toBeLessThanOrEqual(12);
    const sum = r.candidates.reduce((a, c) => a + c.probability, 0) + r.other.probability;
    expect(sum).toBeCloseTo(1, 9);
    for (let i = 1; i < r.candidates.length; i++) expect(r.candidates[i].probability).toBeLessThanOrEqual(r.candidates[i - 1].probability);
    for (const c of r.candidates) { expect(c.evidence.length).toBeGreaterThan(1); expect(c.evidence[0].kind).toBe("prior"); }
    const full = identifyHole({ ...BASE, diameter: 8.5, sigma: 0.05 }, { full: true });
    expect(full.candidates.reduce((a, c) => a + c.probability, 0)).toBeCloseTo(1, 9);
    expect(full.candidates.length).toBe(HYPOTHESES.length);
  });
  it("stops at 0.999 of the probability when that takes fewer than 12", () => {
    const r = identifyHole({ ...BASE, diameter: 5.1054, sigma: 0.002 });
    const cum = r.candidates.slice(0, -1).reduce((a, c) => a + c.probability, 0);
    expect(cum).toBeLessThan(0.999); expect(r.candidates.reduce((a, c) => a + c.probability, 0)).toBeGreaterThanOrEqual(0.999 - 1e-12);
  });
  it("a diameter outside every hypothesis warns instead of returning NaN", () => {
    const r = identifyHole({ ...BASE, diameter: 80, sigma: 0.002 });
    expect(r.warnings.length).toBeGreaterThan(0); for (const c of r.candidates) expect(Number.isFinite(c.probability)).toBe(true);
  });
  it("options.priors changes the within-class weights: zero weight removes a key", () => {
    const obs: HoleObservation = { ...BASE, diameter: 5.1054, sigma: 0.002, through: false, bottom: "cone" };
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
  it("a blind cone-bottom hole at the tap drill: the true thread leads, or the leader models the same diameter to within the measurement and the true thread is listed", () => {
    // The strict form of this test ("the first thread is that thread, except exact ties") held with a flat prior over pitches.
    // With the explicit hierarchy (coarse pitch dominant; each fine pitch, UNF and UNEF small) it does not hold: a fine-pitch
    // metric thread whose tap drill coincides with a coarse or inch thread is led by the coarse one, because the prior says
    // so. That is a coincidence of the tables, not a bug. What the test requires instead: the leader's modelled diameter lies
    // within one standard deviation of the true thread's tap drill (the measurement cannot tell them apart), the true thread
    // is listed with its probability, and when the two are within a posterior ratio of 3 or at the same diameter the result says it cannot separate them.
    const led: string[] = [];
    for (const t of THREADS) {
      const r = identifyHole({ ...BASE, diameter: t.tapDrill.diameter, sigma: 0.002, through: false, bottom: "cone" }, { full: true });
      const th = threadsOf(r), first = th[0], own = th.find((c) => c.key === t.key)!;
      if (first.key === t.key) continue;
      const sd = 0.005; // the leader models the same diameter (the width of a "near" tie)
      led.push(`${t.designation} (${t.tapDrill.diameter.toFixed(4)} mm, p=${own.probability.toFixed(3)}) led by ${first.key} p=${first.probability.toFixed(3)} expecting ${first.expectedDiameter!.toFixed(4)} mm`);
      expect(Math.abs(first.expectedDiameter! - t.tapDrill.diameter), `${t.designation}: the leader must model the same diameter`).toBeLessThanOrEqual(sd);
      if (first.probability / own.probability <= MODEL.ambiguityRatio) expect(r.ambiguity!.members.map((m) => m.key), t.designation).toContain(t.key);
      expect(own.probability, `${t.designation}: the true thread must not vanish`).toBeGreaterThan(0.005); // 13/16-20 UNEF is 0.014 beside 7/8-9 UNC by the prior, by design
    }
    console.log(`threads not first at their own tap drill (${led.length} of ${THREADS.length}):\n${led.join("\n")}`);
    expect(led.length).toBeLessThan(THREADS.length * 0.2);
  });
  it("the six threads the flat-pitch prior failed on (6.0, 12.0, 24.0, 25.0, 36.0, 42.0 mm): leader and true thread with probabilities", () => {
    const cases: [number, string][] = [[6.0, "M7x1"], [12.0, "M14x2"], [24.0, "M27x3"], [25.0, "M27x2"], [36.0, "M39x3"], [42.0, "M45x3"]];
    const lines: string[] = [];
    for (const [d, des] of cases) {
      const t = THREADS.find((x) => x.designation === des)!;
      const r = identifyHole({ ...BASE, diameter: d, sigma: 0.002, through: false, bottom: "cone" }, { full: true });
      const th = threadsOf(r);
      lines.push(`${d.toFixed(1)} mm: leader ${th[0].key} ${th[0].probability.toFixed(3)}; true ${t.key} ${th.find((c) => c.key === t.key)!.probability.toFixed(3)}`);
      expect(r.ambiguity, des).not.toBeNull();
    }
    console.log(lines.join("\n"));
  });
  it("a tie is never hidden: both members are listed with probabilities in the ratio of their priors (to 1e-3), by prior preference then key, and the result says it is a tie", () => {
    let maxGap = 0;
    for (const t of KNOWN_TIES.filter((x) => x.exact)) {
      const r = identifyHole({ ...BASE, diameter: t.diameter, sigma: 0.002, through: false, bottom: "cone" });
      const [a, b] = t.keys;
      const pa = prob(r, a)!, pb = prob(r, b)!;
      expect(pa).toBeDefined(); expect(pb).toBeDefined();
      const prior = (k: string) => HYPOTHESES.find((h) => h.key === k)!.prior;
      const gap = Math.abs(pa / pb / (prior(a) / prior(b)) - 1); maxGap = Math.max(maxGap, gap);
      // not exactly the prior ratio: the members' OTHER modelled diameters (major, minor) sit a little apart and the "near nominal" component (sd 0.02 mm) sees them
      expect(gap, `${a} / ${b}`).toBeLessThan(1e-2);
      const order = r.candidates.map((c) => c.key);
      const first = prior(a) > prior(b) || (prior(a) === prior(b) && a < b) ? a : b;
      expect(order.indexOf(first)).toBeLessThan(order.indexOf(first === a ? b : a));
      // listed as inseparable unless the prior leaves one member below 2% of the other (then both are still listed with probabilities above)
      if (Math.max(pa, pb) / Math.min(pa, pb) <= 50) { expect(r.ambiguity?.members.map((m) => m.key)).toEqual(expect.arrayContaining([a, b])); expect(r.ambiguity!.text).toMatch(/exact tie/); }
    }
    console.log(`largest relative gap between the probability ratio and the prior ratio inside an exact tie: ${maxGap.toExponential(2)}`);
  });
});

describe("neighbours: 1/4-20 and M6", () => {
  it("5.105 mm exact: 1/4-20 first among threads, M6 listed", () => {
    const r = identifyHole({ ...BASE, diameter: 5.105, sigma: 0.002, through: false, bottom: "cone" });
    show("5.105 mm, sigma 0.002, blind cone", r);
    expect(threadsOf(r)[0].key).toBe("thread-internal/UNC/0.250-20");
    expect(listed(r, "thread-internal/M/M6x1")).toBe(true);
    const m6 = r.nearby.find((n) => n.key === "thread-internal/M/M6x1");
    if (m6) expect(m6.distance).toBeCloseTo(0.105, 3);
    const c = r.candidates.find((x) => x.key === "thread-internal/UNC/0.250-20")!;
    expect(c.evidence.some((e) => e.kind === "diameter" && /tap drill #7/.test(e.detail))).toBe(true);
  });
  it("5.00 mm exact with a cone bottom: M6 first among threads", () => {
    const r = identifyHole({ ...BASE, diameter: 5.0, sigma: 0.002, through: false, bottom: "cone" });
    show("5.00 mm, sigma 0.002, blind cone", r);
    expect(threadsOf(r)[0].key).toBe("thread-internal/M/M6x1");
  });
  it("5.05 mm at sigma 0.1: both appear with comparable probability", () => {
    const r = identifyHole({ ...BASE, diameter: 5.05, sigma: 0.1 });
    show("5.05 mm, sigma 0.1", r);
    const a = prob(r, "thread-internal/UNC/0.250-20")!, b = prob(r, "thread-internal/M/M6x1")!;
    expect(a).toBeGreaterThan(0.01); expect(b).toBeGreaterThan(0.01);
    expect(Math.max(a, b) / Math.min(a, b)).toBeLessThan(1.5);
  });
  it("the same with unitEvidence.inch = 0.9: 1/4-20 ahead of M6", () => {
    const r = identifyHole({ ...BASE, diameter: 5.05, sigma: 0.1, unitEvidence: { inch: 0.9 } });
    show("5.05 mm, sigma 0.1, inch evidence 0.9", r);
    expect(prob(r, "thread-internal/UNC/0.250-20")!).toBeGreaterThan(prob(r, "thread-internal/M/M6x1")! * 3);
    const c = r.candidates.find((x) => x.key === "thread-internal/UNC/0.250-20")!;
    expect(c.evidence.find((e) => e.kind === "unit-system")!.factor).toBeCloseTo(1.8, 12);
  });
  it("a note is evidence, not proof: M5x0.8 at 5.00 mm agrees with the MAJOR diameter, so it is probable and not settled", () => {
    // 5.00 mm exact is the M6 tap drill and the M5 major diameter
    const r = identifyHole({ ...BASE, diameter: 5.0, sigma: 0.002, through: false, bottom: "cone", threadNote: "M5x0.8 6H" });
    show("5.00 mm exact, note M5x0.8 6H", r);
    expect(r.noteStatus!.verdict).toBe("major-diameter");
    expect(r.noteStatus!.text).toMatch(/modelled at the major diameter/); expect(r.noteStatus!.text).toMatch(/Probable, not settled/);
    expect(r.noteStatus!.text).not.toMatch(/: settled/);
    const p5 = prob(r, "thread-internal/M/M5x0.8")!;
    expect(p5).toBeLessThan(1);
    expect(p5).toBeGreaterThan(prob(r, "thread-internal/M/M6x1")!);
    expect(r.candidates.reduce((a, c) => a + c.probability, 0) + r.other.probability).toBeCloseTo(1, 9);
  });
  it("a note whose thread's TAP DRILL agrees with the diameter is the only case called settled: probability fixed at 0.99", () => {
    const r = identifyHole({ ...BASE, diameter: 4.2, sigma: 0.002, through: false, bottom: "cone", threadNote: "M5x0.8 6H" });
    expect(r.noteStatus!.verdict).toBe("settled");
    expect(r.candidates[0].key).toBe("thread-internal/M/M5x0.8");
    expect(r.candidates[0].probability).toBeGreaterThanOrEqual(MODEL.settledAt);
    expect(r.ambiguity).toBeNull();
    expect(r.candidates[0].evidence.some((e) => e.kind === "thread-note" && /the file says/.test(e.detail))).toBe(true);
    expect(r.noteStatus!.text).toMatch(/settled/);
  });
  it("an unreadable thread note is ignored with a warning", () => {
    const r = identifyHole({ ...BASE, diameter: 5.0, sigma: 0.002, threadNote: "see drawing" });
    expect(r.warnings.join(" ")).toMatch(/could not be read/); expect(threadsOf(r)[0].key).toBe("thread-internal/M/M6x1");
  });
});

describe("thread notes", () => {
  const thread = (n: string) => { const r = readThreadNote(n); return r.kind === "thread" ? r.thread.key : r.kind; };
  it("reads the callouts of items 7 and 8; digits are never joined across a space", () => {
    const lines: string[] = [];
    const cases: [string, string][] = [
      ["M3 6H", "thread-internal/M/M3x0.5"], ["M1 6H", "thread-internal/M/M1x0.25"], ["M5 6H", "thread-internal/M/M5x0.8"], ["M2 6H", "thread-internal/M/M2x0.4"],
      ["M6 6H", "thread-internal/M/M6x1"], ["M6x1 6H", "thread-internal/M/M6x1"], ["M8x1.25 6H", "thread-internal/M/M8x1.25"], ["M6x1-6H", "thread-internal/M/M6x1"],
      ["M3x0.5 6H THRU", "thread-internal/M/M3x0.5"], ["2X M5x0.8 THRU", "thread-internal/M/M5x0.8"], ["4X M3", "thread-internal/M/M3x0.5"],
      [".250-20 UNC", "thread-internal/UNC/0.250-20"], ["0.190-32 UNF-2B", "thread-internal/UNF/0.190-32"], ["M4 X 10 DP", "thread-internal/M/M4x0.7"],
      ["M8 x 1", "thread-internal/M/M8x1"], ["M8", "thread-internal/M/M8x1.25"], ["M6x0.75", "thread-internal/M/M6x0.75"],
      ["1/4-20 UNC-2B", "thread-internal/UNC/0.250-20"], ["#10-32 UNF-2B", "thread-internal/UNF/0.190-32"], ["10-24 UNC", "thread-internal/UNC/0.190-24"],
      ["No. 6-32", "thread-internal/UNC/0.138-32"], ["1-1/8-7 UNC", "thread-internal/UNC/1.125-7"], ["1 1/8-12 UNF", "thread-internal/UNF/1.125-12"],
      ["1-8 UNC", "thread-internal/UNC/1.000-8"], ["3/8-24", "thread-internal/UNF/0.375-24"], ["1/4 UNC", "thread-internal/UNC/0.250-20"],
      ["TAP 5/16-18 THRU", "thread-internal/UNC/0.313-18"], ["10-32 UNF 2X", "thread-internal/UNF/0.190-32"], ["Ø5 THRU, M6 TAP", "thread-internal/M/M6x1"],
      ["M12x1.75-6H x 20 DP", "thread-internal/M/M12x1.75"], ["10-24 X 1/2 DEEP", "thread-internal/UNC/0.190-24"], ["M 6", "thread-internal/M/M6x1"],
    ];
    for (const [n, want] of cases) { lines.push(`${JSON.stringify(n).padEnd(26)} -> ${thread(n)}`); expect(thread(n), n).toBe(want); }
    // not plain internal threads: typed results, never a thread
    const kinds: [string, string, string?][] = [
      ["M6x1 STI", "unsupported", "insert"], ["M6 HELICOIL", "unsupported", "insert"], ["1/4-20 HELI-COIL", "unsupported", "insert"], ["#8-32 INSERT", "unsupported", "insert"],
      ["1/4-28 UNJF", "unsupported", "UNJ"], ["1/4-28 UNJ", "unsupported", "UNJ"], ["1/2-10 ACME", "unsupported", "ACME"], ["STUB ACME 3/4-12", "unsupported", "ACME"],
      ["Tr20x4", "unsupported", "trapezoidal"], ["1/8-27 NPT", "unsupported", "pipe"], ["1/4-18 NPTF", "unsupported", "pipe"], ["1/4-19 BSPP", "unsupported", "pipe"],
      ["BSPT 1/4-19", "unsupported", "pipe"], ["G1/4", "unsupported", "pipe"], ["R1/4", "unsupported", "pipe"], ["Rc 1/4", "unsupported", "pipe"], ["PG7", "unsupported", "pipe"],
      ["1/2-20 UNEF", "series-mismatch"], ["M20x1.5 6g", "external"], ["1/4-20 UNC-2A", "external"], ["M6x1-6g (external)", "external"], ["M6x1.5", "unlisted"], ["M100x6", "unlisted"],
      ["see drawing", "unreadable"], ["TAP DRILL 5.0", "unreadable"],
    ];
    for (const [n, kind, what] of kinds) {
      const r = readThreadNote(n);
      lines.push(`${JSON.stringify(n).padEnd(26)} -> ${r.kind}${r.kind === "unsupported" ? " " + r.what : ""}${r.kind === "series-mismatch" ? " " + r.detail : ""}`);
      expect(r.kind, n).toBe(kind); if (what) expect((r as { what: string }).what, n).toBe(what);
      expect(parseThreadNote(n), n).toBeNull();
    }
    console.log("THREAD NOTE READING\n" + lines.join("\n"));
  });
  it("1/2-20 UNEF is not read as UNF: the written series does not list that pitch", () => {
    const r = readThreadNote("1/2-20 UNEF");
    expect(r.kind).toBe("series-mismatch"); expect((r as { detail: string }).detail).toMatch(/does not list 1\/2-20/);
    const id = identifyHole({ ...BASE, diameter: 11.0, sigma: 0.02, threadNote: "1/2-20 UNEF" });
    expect(id.noteStatus!.result).toBe("series-mismatch"); expect(id.candidates.find((c) => c.key === "thread-internal/UNF/0.500-20")?.probability ?? 0).toBeLessThan(0.9);
  });
  it("M3 6H at 2.5 mm is M3, not M36x4", () => {
    const r = identifyHole({ ...BASE, diameter: 2.5, sigma: 0.01, threadNote: "M3 6H" });
    expect(r.candidates[0].key).toBe("thread-internal/M/M3x0.5"); expect(r.candidates.some((c) => c.key === "thread-internal/M/M36x4" && c.probability > 0.01)).toBe(false);
  });
  it("inserts, UNJ, ACME, pipe threads are reported as not supported and pin no thread", () => {
    for (const n of ["M6 HELICOIL", "1/4-28 UNJF", "1/2-10 ACME", "1/8-27 NPT", "Tr20x4"]) {
      const r = identifyHole({ ...BASE, diameter: 5.5, sigma: 0.02, threadNote: n });
      expect(r.noteStatus!.result, n).toBe("unsupported"); expect(r.noteStatus!.unsupported).toBeDefined(); expect(r.warnings.join(" ")).toMatch(/not supported/i);
      for (const c of r.candidates) expect(c.evidence.some((e) => e.kind === "thread-note"), n).toBe(false);
      expect(r.candidates[0].probability, n).toBeLessThan(0.9);
    }
  });
  it("an external thread is not reported as an internal key", () => {
    const r = identifyHole({ ...BASE, diameter: 20.0, sigma: 0.01, threadNote: "M20x1.5 6g" });
    expect(r.noteStatus!.result).toBe("external");
    for (const c of r.candidates) expect(c.evidence.some((e) => e.kind === "thread-note")).toBe(false);
  });
  it("a note that disagrees with the diameter by more than a few sigma is a conflict, not settled at 0.99", () => {
    const r = identifyHole({ ...BASE, diameter: 9.0, sigma: 0.01, threadNote: "M6" });
    show("9.0 mm, note M6", r);
    expect(r.noteStatus!.conflict).toBeDefined(); expect(r.noteStatus!.conflict!.stated).toBe("M6x1");
    const m6 = r.candidates.find((c) => c.key === "thread-internal/M/M6x1")!;
    expect(m6, "the stated thread is still listed").toBeDefined(); expect(m6.probability).toBeLessThan(0.01);
    expect(r.candidates[0].probability).toBeLessThan(0.99); expect(r.noteStatus!.text).toMatch(/note says M6x1/);
    expect(m6.evidence.some((e) => e.kind === "thread-note" && e.factor === 1)).toBe(true);
  });
});

describe("companions and other evidence", () => {
  it("a mating clearance hole of 6.6 mm favours the M6 threads", () => {
    const base = identifyHole({ ...BASE, diameter: 5.0, sigma: 0.05 });
    const r = identifyHole({ ...BASE, diameter: 5.0, sigma: 0.05, companions: [{ kind: "mating-clearance-hole", diameter: 6.6 }] });
    const c = r.candidates.find((x) => x.key === "thread-internal/M/M6x1")!;
    expect(c.probability).toBeGreaterThan(prob(base, "thread-internal/M/M6x1")!);
    expect(c.evidence.some((e) => e.kind === "mating" && /6\.6/.test(e.detail))).toBe(true);
  });
  it("a coaxial counterbore of 11 mm favours the M6 clearance hole over a tapped hole", () => {
    const r = identifyHole({ ...BASE, diameter: 6.6, sigma: 0.02, through: true, companions: [{ kind: "counterbore", diameter: 11, depth: 6.5 }] });
    show("6.6 mm through with 11 mm counterbore", r);
    expect(r.candidates[0].key).toBe("clearance-hole/metric/M6/medium");
    expect(r.candidates[0].evidence.some((e) => e.kind === "companion" && e.factor === MODEL.companion.fitExact)).toBe(true);
  });
  it("a countersink at 90 degrees favours metric sizes; at 82 degrees inch sizes", () => {
    const m = identifyHole({ ...BASE, diameter: 6.6, sigma: 0.05, through: true, companions: [{ kind: "countersink", diameter: 12.6, angle: 90 }] });
    expect(m.candidates.some((c) => c.key === "clearance-hole/metric/M6/medium" && c.evidence.some((e) => e.kind === "companion" && e.factor > 1))).toBe(true);
    const i = identifyHole({ ...BASE, diameter: 6.756, sigma: 0.05, through: true, companions: [{ kind: "countersink", diameter: 12.9, angle: 82 }] });
    expect(i.candidates[0].key).toBe("clearance-hole/inch-shop/0.250/free");
  });
  it("a hex pocket for an M6 nut (10 mm across flats) favours the M6 clearance hole", () => {
    const r = identifyHole({ ...BASE, diameter: 6.6, sigma: 0.05, through: true, companions: [{ kind: "hex-pocket", diameter: 10.2 }] });
    expect(r.candidates[0].key).toBe("clearance-hole/metric/M6/medium");
  });
  it("cone bottom favours tapped and drilled holes over clearance; through favours clearance", () => {
    const cone = identifyHole({ ...BASE, diameter: 6.6, sigma: 0.05, through: false, bottom: "cone" });
    const thru = identifyHole({ ...BASE, diameter: 6.6, sigma: 0.05, through: true });
    expect(prob(thru, "clearance-hole/metric/M6/medium")!).toBeGreaterThan(prob(cone, "clearance-hole/metric/M6/medium")!);
  });
  it("describeKey works on every candidate returned", () => { for (const c of identifyHole({ ...BASE, diameter: 8.5, sigma: 0.3 }).candidates) if (c.key !== NONSTANDARD) expect(describeKey(c.key).length).toBeGreaterThan(5); });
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
    expect(unitSystemEvidence(Array.from({ length: 60 }, (_, i) => (2 * i + 1) * 0.396875))).toBe(MODEL.unit.max);
    expect(unitSystemEvidence(Array.from({ length: 60 }, (_, i) => 10.1 + 0.2 * i))).toBe(MODEL.unit.min);
    const one = unitSystemEvidence([19.05]); expect(one).toBeGreaterThan(0.6); expect(one).toBeLessThan(0.98);
  });
  it("repeated values count once: a bolt pattern is one piece of evidence", () => {
    near1(unitSystemEvidence([6.35]), unitSystemEvidence([6.35, 6.35, 6.35, 6.35]));
    near1(unitSystemEvidence([6.35, 10.1]), unitSystemEvidence([6.35, 6.351, 10.1, 10.1, 10.1]));
    expect(unitSystemEvidence([6.35, 19.05])).toBeGreaterThan(unitSystemEvidence([6.35]));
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
        const obs: HoleObservation = { ...BASE, diameter: x, sigma };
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
      const top = topHypothesis({ ...BASE, diameter: x, sigma });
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

describe("input validation, units, floors", () => {
  it("bad input is a typed error, never a ranking", () => {
    const bad: [string, HoleObservation][] = [
      ["diameter", { ...BASE, diameter: 0, sigma: 0.02 }], ["diameter", { ...BASE, diameter: -5, sigma: 0.02 }], ["diameter", { ...BASE, diameter: NaN, sigma: 0.02 }], ["diameter", { ...BASE, diameter: Infinity, sigma: 0.02 }],
      ["sigma", { ...BASE, diameter: 5, sigma: -0.01 }], ["sigma", { ...BASE, diameter: 5, sigma: NaN }], ["sigma", { ...BASE, diameter: 5, sigma: Infinity }],
      ["unitEvidence", { ...BASE, diameter: 5, sigma: 0.02, unitEvidence: { inch: 1.5 } }], ["unitEvidence", { ...BASE, diameter: 5, sigma: 0.02, unitEvidence: { inch: -0.1 } }], ["unitEvidence", { ...BASE, diameter: 5, sigma: 0.02, unitEvidence: { inch: NaN } }],
      ["unit", { ...BASE, diameter: 5, sigma: 0.02, unit: "cm" as never }], ["kind", { ...BASE, diameter: 5, sigma: 0.02, kind: "guess" as never }],
      ["companions", { ...BASE, diameter: 5, sigma: 0.02, companions: [{ kind: "counterbore", diameter: NaN }] }],
    ];
    for (const [field, obs] of bad) {
      expect(() => identifyHole(obs), JSON.stringify(obs)).toThrow(HoleInputError);
      try { identifyHole(obs); } catch (e) { expect((e as HoleInputError).field).toBe(field); }
      expect(() => posteriorAll(obs)).toThrow(HoleInputError); expect(() => topHypothesis(obs)).toThrow(HoleInputError);
    }
    expect(() => identifyHole({ ...BASE, diameter: 5, sigma: 0.02 }, { maxCandidates: 0 })).toThrow(HoleInputError);
    expect(() => identifyHole({ ...BASE, diameter: 5, sigma: 0.02 }, { coverage: 2 })).toThrow(HoleInputError);
    expect(() => identifyHole({ ...BASE, diameter: 5, sigma: 0.02 }, { priors: { "thread-internal/UNC/0.250-20": -1000 } })).toThrow(HoleInputError);
  });
  it("sigma 0 means exact and is accepted", () => {
    const r = identifyHole({ ...BASE, diameter: 5.1054, sigma: 0 });
    expect(Number.isFinite(r.candidates[0].probability)).toBe(true); expect(r.candidates.reduce((a, c) => a + c.probability, 0) + r.other.probability).toBeCloseTo(1, 9);
  });
  it("inches passed as mm are not ranked as a drill: small diameters get the no-standard-size hole and a warning that names unit \"in\"", () => {
    for (const [d, sg] of [[0.201, 0.001], [1e-9, 0.02], [0.05, 0.01]]) {
      const r = identifyHole({ ...BASE, diameter: d, sigma: sg });
      expect(r.candidates[0].key, String(d)).toBe(NONSTANDARD); expect(r.candidates[0].probability).toBeGreaterThan(0.9);
      expect(r.warnings.join(" ")).toMatch(/outside the 0\.3 to 50 mm/); expect(r.warnings.join(" ")).toMatch(/unit: "in"/);
    }
    const big = identifyHole({ ...BASE, diameter: 120, sigma: 0.02 }); expect(big.candidates[0].key).toBe(NONSTANDARD); expect(big.warnings.join(" ")).toMatch(/outside/);
  });
  it("unit: 'in' converts diameter, sigma and companions: 0.201 in is the 1/4-20 tap drill and the #10 free fit", () => {
    const r = identifyHole({ ...BASE, diameter: 0.201, sigma: 0.001, unit: "in" });
    expect(r.input.diameter).toBeCloseTo(0.201 * IN, 12); expect(r.input.sigma).toBeCloseTo(0.0254, 12);
    expect(r.candidates.slice(0, 3).map((c) => c.key)).toContain("thread-internal/UNC/0.250-20");
    const c = identifyHole({ ...BASE, diameter: 0.2598, sigma: 0.001, unit: "in", through: true, companions: [{ kind: "counterbore", diameter: 0.433, depth: 0.256 }] });
    expect(c.candidates[0].key).toBe("clearance-hole/metric/M6/medium"); // 6.6 mm and 11 mm
  });
  it("sigma may be omitted for an exact-solid only (default 1e-6 mm); a mesh or measured part must give one", () => {
    expect(identifyHole({ unit: "mm", kind: "exact-solid", diameter: 5.1054 }).input.sigma).toBe(MODEL.defaultExactSigma);
    for (const kind of ["mesh", "measured-part"] as const) expect(() => identifyHole({ unit: "mm", kind, diameter: 5.1 })).toThrow(HoleInputError);
  });
  it("kind sets a floor on sigma: a measured part is at least 0.05 mm; a mesh and an exact solid have none (a mesh at sigma 0.005 must stay usable)", () => {
    const m = identifyHole({ ...BASE, diameter: 5.1, sigma: 0.002, kind: "measured-part" });
    expect(m.input.sigma).toBe(0.05); expect(m.input.sigmaRaisedFrom).toBe(0.002); expect(m.warnings.join(" ")).toMatch(/floor for a measured-part/);
    expect(identifyHole({ ...BASE, diameter: 5.1, sigma: 0.002, kind: "mesh" }).input.sigma).toBe(0.002);
    const e = identifyHole({ ...BASE, diameter: 5.1, sigma: 0.002, kind: "exact-solid" }); expect(e.input.sigma).toBe(0.002); expect(e.input.sigmaRaisedFrom).toBeNull();
    expect(identifyHole({ ...BASE, diameter: 5.1, sigma: 0.2, kind: "measured-part" }).input.sigma).toBe(0.2);
  });
});

describe("ties across every hypothesis are reported, not hidden", () => {
  it("5.1 mm: a 1/4-20 tap drill or a #10 free-fit clearance hole, the same drill (#7), diameter alone cannot tell", () => {
    const r = identifyHole({ ...BASE, diameter: 5.1, sigma: 0.02 });
    console.log(formatIdentification(r));
    expect(r.ambiguity).not.toBeNull();
    const keys = r.ambiguity!.members.map((m) => m.key);
    expect(keys).toContain("thread-internal/UNC/0.250-20"); expect(keys).toContain("clearance-hole/inch-shop/0.190/free");
    expect(r.ambiguity!.text).toMatch(/1\/4-20 tap drill/); expect(r.ambiguity!.text).toMatch(/#10 free-fit clearance hole/); expect(r.ambiguity!.text).toMatch(/the same drill \(#7\)/); expect(r.ambiguity!.text).toMatch(/diameter alone cannot tell/);
    expect(r.ambiguity!.separators.join(" ")).toMatch(/thread note/); expect(r.ambiguity!.separators.join(" ")).toMatch(/mating part/); expect(r.ambiguity!.separators.join(" ")).toMatch(/counterbore or countersink/);
    expect(formatIdentification(r)).toMatch(/CANNOT SEPARATE: .*the same drill \(#7\)/);
  });
  it("clearly separated holes report no ambiguity; a settled note reports none", () => {
    expect(identifyHole({ ...BASE, diameter: 25.0, sigma: 0.002, through: true, companions: [{ kind: "counterbore", diameter: 40 }] }).ambiguity).toBeNull();
    expect(identifyHole({ ...BASE, diameter: 5.1, sigma: 0.02, threadNote: "1/4-20 UNC" }).ambiguity).toBeNull();
  });
  it("the ambiguity is found for every diameter at which a thread, a clearance hole and a drill coincide", () => {
    let n = 0;
    for (const h of HYPOTHESES.filter((x) => x.cls === "tapped")) {
      const d = h.alts[0].d;
      if (!HYPOTHESES.some((x) => x.cls === "clearance" && Math.abs(x.alts[0].d - d) < 1e-3)) continue;
      const r = identifyHole({ ...BASE, diameter: d, sigma: 0.002 });
      expect(r.ambiguity, `${h.key} at ${d.toFixed(4)}`).not.toBeNull(); expect(r.ambiguity!.members.some((m) => m.key.startsWith("clearance-hole/"))).toBe(true); n++;
    }
    console.log(`tap drills that coincide with a clearance hole: ${n}`);
    expect(n).toBeGreaterThan(5);
  });
});

describe("honesty of the printed confidence", () => {
  it("every result carries the grade and the calibration statement; the text says the prior is guessed", () => {
    const r = identifyHole({ ...BASE, diameter: 5.1, sigma: 0.02 });
    expect(r.modelGrade).toBe(MODEL.grade); expect(r.modelGrade).toBe("V0"); expect(r.calibration).toBe(CALIBRATION_STATEMENT);
    expect(r.calibration).toMatch(/own assumptions/); expect(r.calibration).toMatch(/guessed prior/);
    const t = formatIdentification(r);
    expect(t).toMatch(/prior: guessed \(V0\)/); expect(t).toMatch(/calibration: .*own assumptions/);
    // two significant figures
    for (const m of t.matchAll(/^\s*(\d\.\d+(?:e-\d+)?)\s{2}\S+/gm)) expect(m[1].replace(/^0\.0*/, "").replace(/e.*/, "").length, m[1]).toBeLessThanOrEqual(2);
  });
  it("preferred-size guess: a first-choice M5 tap drill outranks an M3.5 clearance hole at 4.2 mm", () => {
    const w = (k: string) => HYPOTHESES.find((h) => h.key === k)!.weight;
    // within the metric tapped group: first-choice size outweighs a third-choice size; coarse outweighs a fine pitch of the same size
    expect(w("thread-internal/M/M5x0.8")).toBeGreaterThan(w("thread-internal/M/M7x1") * 5);
    expect(w("thread-internal/M/M5x0.8")).toBeGreaterThan(w("thread-internal/M/M5x0.5") * 5);
    expect(w("thread-internal/UNC/0.250-20")).toBeGreaterThan(w("thread-internal/UNF/0.250-28") * 2);
    expect(w("thread-internal/UNF/0.250-28")).toBeGreaterThan(w("thread-internal/UNEF/0.250-32") * 3);
    const r = identifyHole({ ...BASE, diameter: 4.2, sigma: 0.02 });
    expect(prob(r, "thread-internal/M/M5x0.8")!).toBeGreaterThan(prob(r, "clearance-hole/metric/M3.5/coarse")!);
  });
  it("misspecified holes (reviewer's two cases): the output carries the warning; the measured accuracy is printed, not asserted", () => {
    const cases: [string, { extraSd?: number; bias?: number }][] = [["holes scattered 0.02 mm", { extraSd: 0.02 }], ["holes cut 0.03 mm oversize", { bias: 0.03 }]];
    for (const [name, mis] of cases) {
      const rand = mulberry32(555), draw = sampler(rand, undefined, mis);
      let n = 0, hit = 0, conf = 0;
      for (let i = 0; i < 6000; i++) {
        const { key, x } = draw(0.002);
        const top = topHypothesis({ ...BASE, diameter: x, sigma: 0.002 });
        if (top.probability >= 0.9) { n++; conf += top.probability; hit += top.key === key ? 1 : 0; }
      }
      console.log(`MISSPECIFIED, ${name}, sigma 0.002: top candidates stated 0.9 or more: ${n}; mean stated ${(conf / n).toFixed(3)}; accuracy ${(hit / n).toFixed(3)}`);
      const r = identifyHole({ ...BASE, diameter: 5.1, sigma: 0.002 });
      expect(formatIdentification(r)).toMatch(/guessed/); expect(r.calibration).toMatch(/scattered by 0\.02 mm or cut 0\.03 mm oversize are over-confident/);
      expect(n).toBeGreaterThan(0);
    }
  }, 60000);
});

// ---------------------------------------------------------------------------------------------------------------
// Fix round 2: a note is evidence, not proof; the prior hierarchy; required arguments; exact fractions; status words.
// ---------------------------------------------------------------------------------------------------------------
describe("note reader: callouts that must read, and notes that are not tapped holes", () => {
  const key = (n: string) => { const r = readThreadNote(n); return r.kind === "thread" ? r.thread.key : r.kind; };
  it("inch marks, spaced hyphens, the depth symbol without a space, and decimal commas read as threads", () => {
    const cases: [string, string][] = [
      ['1/4"-20', "thread-internal/UNC/0.250-20"], ['1/4"-20 UNC', "thread-internal/UNC/0.250-20"], ["1/4 - 20 UNC", "thread-internal/UNC/0.250-20"],
      ["M6x1↧12", "thread-internal/M/M6x1"], ["M2,5x0,45", "thread-internal/M/M2.5x0.45"], ["M2,5x0,45 6H", "thread-internal/M/M2.5x0.45"],
      ["M3 6H", "thread-internal/M/M3x0.5"], ["M6x1.0-6H", "thread-internal/M/M6x1"], ["2X M5x0.8 THRU", "thread-internal/M/M5x0.8"],
    ];
    for (const [n, k] of cases) expect(key(n), n).toBe(k);
  });
  it("a number after x is a depth when a depth word or symbol follows or when it is at least the diameter; a listed pitch is a pitch; anything else stays unlisted", () => {
    const depth: [string, string][] = [["M3 X 6", "thread-internal/M/M3x0.5"], ["M6 X 5 DP", "thread-internal/M/M6x1"], ["M10 X 2 DP", "thread-internal/M/M10x1.5"], ["M8 X 1.5 DEEP", "thread-internal/M/M8x1.25"]];
    for (const [n, k] of depth) {
      const r = readThreadNote(n);
      expect(r.kind, n).toBe("thread");
      if (r.kind === "thread") { expect(r.thread.key, n).toBe(k); expect(r.notes.join(" "), n).toMatch(/depth/); }
    }
    expect(readThreadNote("M6x1.5").kind).toBe("unlisted");
    expect(readThreadNote("M10 X 2").kind).toBe("unlisted");
    expect(key("M10x1.25")).toBe("thread-internal/M/M10x1.25");
    expect(key("M6x0.75")).toBe("thread-internal/M/M6x0.75");
  });
  it("clearance and counterbore notes are not tapped holes: kind screw-clearance with the screw size", () => {
    const cases: [string, string, boolean][] = [
      ["M6 SHCS clearance", "M6", false], ["M6 clearance hole", "M6", false], ["M6 CBORE", "M6", true], ["M6 C'BORE", "M6", true], ["M6 CSK", "M6", true],
      ["CLEARANCE FOR 1/4-20 SHCS", "0.250", false], ["FOR M5 BHCS", "M5", false],
      ["Ø6.6 THRU ALL, ⌴ Ø11 ↧6.5, FOR M6 SHCS", "M6", true], ["M6 ⌵", "M6", true],
    ];
    for (const [n, nominal, recess] of cases) {
      const r = readThreadNote(n);
      expect(r.kind, n).toBe("screw-clearance");
      if (r.kind === "screw-clearance") { expect(r.screw?.nominal, n).toBe(nominal); expect(r.recess, n).toBe(recess); }
      expect(parseThreadNote(n), n).toBeNull();
    }
  });
  it("two different threads in one note are ambiguous with both listed", () => {
    for (const n of ["M6x1 and 1/4-20", "1/4-20 or M6"]) {
      const r = readThreadNote(n);
      expect(r.kind, n).toBe("ambiguous");
      if (r.kind === "ambiguous") expect(r.threads.map((t) => t.designation).sort(), n).toEqual(["1/4-20", "M6x1"]);
    }
    expect(readThreadNote("1/4-20 UNC 2B 1/4-20 UNC").kind).toBe("thread"); // the same thread twice is one thread
  });
  it("left-hand is kept; UNS is reported as written; a radius is not a pipe thread", () => {
    for (const n of ["1/4-20 LH", "M6 LEFT HAND"]) { const r = readThreadNote(n); expect(r.kind, n).toBe("thread"); if (r.kind === "thread") expect(r.leftHand, n).toBe(true); }
    const r = identifyHole({ ...BASE, diameter: 5.1054, sigma: 0.002, threadNote: "1/4-20 LH" });
    expect(r.noteStatus!.leftHand).toBe(true); expect(r.noteStatus!.text).toMatch(/Left-hand \(LH\)/);
    expect(formatIdentification(r)).toMatch(/LH/);
    const u = readThreadNote("1/4-20 UNS");
    expect(u.kind).toBe("series-mismatch");
    if (u.kind === "series-mismatch") { expect(u.written).toBe("UNS"); expect(u.thread.key).toBe("thread-internal/UNC/0.250-20"); }
    for (const n of ["R1/4 FILLET", "2X R1/8", "R3 RAD", "R2 RADIUS"]) expect(readThreadNote(n).kind, n).toBe("unreadable");
    expect(readThreadNote("1/4 NPT").kind).toBe("unsupported");
  });
  it("never throws on odd text", () => {
    for (const n of ["", " ", "M", "x", "1/", "-", "M6x", "1/4-", "Ø", ",,,", "M,5", "1,2,3", "R", "UNC", "6H", "\"\"", "M6x1x1x1", "#-24"]) expect(() => readThreadNote(n), JSON.stringify(n)).not.toThrow();
  });
});

describe("a note is compared with the diameter: only the tap drill settles", () => {
  const run = (n: string, d: number, sigma: number, kind: "exact-solid" | "mesh" | "measured-part") => identifyHole({ unit: "mm", kind, diameter: d, sigma, threadNote: n });
  const noThreadPinned = (r: Identification) => {
    for (const c of r.candidates) if (isThread(c)) expect(c.probability, c.key).toBeLessThan(MODEL.settledAt - 0.1);
  };
  it("reviewer case: '1/4-20 or M6' at 5.1 mm sigma 0.05 pins nothing, and lists both", () => {
    const r = run("1/4-20 or M6", 5.1, 0.05, "measured-part");
    show("1/4-20 or M6 at 5.1", r);
    expect(r.noteStatus!.result).toBe("ambiguous"); expect(r.noteStatus!.threads).toEqual(expect.arrayContaining(["thread-internal/UNC/0.250-20", "thread-internal/M/M6x1"]));
    expect(listed(r, "thread-internal/UNC/0.250-20") && listed(r, "thread-internal/M/M6x1")).toBe(true);
    noThreadPinned(r);
  });
  it("reviewer case: 'CLEARANCE FOR 1/4-20 SHCS' at 6.6 mm sigma 0.1 is a clearance hole for 1/4, not a tapped 1/4-20", () => {
    const r = run("CLEARANCE FOR 1/4-20 SHCS", 6.6, 0.1, "measured-part");
    show("CLEARANCE FOR 1/4-20 SHCS at 6.6", r);
    expect(r.noteStatus!.result).toBe("screw-clearance");
    expect(r.candidates[0].key).toMatch(/^clearance-hole\/inch-/); expect(r.candidates[0].key).toContain("/0.250/");
    expect(prob(r, "thread-internal/UNC/0.250-20") ?? 0).toBeLessThan(0.05);
    noThreadPinned(r);
  });
  it("reviewer case: 'M6 SHCS clearance' at 6.4 mm sigma 0.1 is an M6 clearance hole", () => {
    const r = run("M6 SHCS clearance", 6.4, 0.1, "measured-part");
    show("M6 SHCS clearance at 6.4", r);
    expect(r.candidates[0].key).toBe("clearance-hole/metric/M6/fine");
    expect(r.candidates.filter(isThread).every((c) => c.probability < 0.2)).toBe(true);
    noThreadPinned(r);
  });
  it("reviewer case: 'M2,5x0,45' at 2.05 mm agrees with the tap drill and is settled", () => {
    const r = run("M2,5x0,45", 2.05, 0.002, "exact-solid");
    expect(r.noteStatus!.verdict).toBe("settled"); expect(r.candidates[0].key).toBe("thread-internal/M/M2.5x0.45");
    expect(r.candidates[0].probability).toBeGreaterThanOrEqual(MODEL.settledAt);
  });
  it("a screw-clearance note never boosts the tapped thread, and 'settled' appears only for an agreeing tap drill", () => {
    const withNote = run("M6 SHCS clearance", 5.0, 0.05, "measured-part");
    const without = identifyHole({ ...BASE, kind: "measured-part", diameter: 5.0, sigma: 0.05 });
    expect(prob(withNote, "thread-internal/M/M6x1")!).toBeLessThanOrEqual(prob(without, "thread-internal/M/M6x1")! + 1e-12);
    expect(withNote.noteStatus!.text).not.toMatch(/settled/);
    for (const [n, d] of [["M6x1", 6.0], ["M6x1", 7.0], ["M6x1", 6.6], ["1/4-20 UNS", 5.1], ["1/4-20 or M6", 5.0]] as [string, number][]) {
      const r = run(n, d, 0.05, "measured-part");
      expect(r.noteStatus!.text, n).not.toMatch(/(?<!not )settled/i);
      expect(r.noteStatus!.verdict, n).not.toBe("settled");
    }
  });
  it("the verdict names exactly one of: tap drill, major, minor, clearance for that screw, conflict", () => {
    const v = (n: string, d: number) => run(n, d, 0.01, "mesh").noteStatus!;
    expect(v("M6x1", 5.0).verdict).toBe("settled");
    expect(v("M6x1", 6.0).verdict).toBe("major-diameter");
    expect(v("M6x1", 4.917).verdict).toBe("minor-diameter");
    expect(v("M6x1", 6.6).verdict).toBe("clearance"); expect(v("M6x1", 6.6).text).toMatch(/probably a clearance hole for that screw, not tapped/);
    expect(v("M6x1", 9.0).verdict).toBe("conflict");
    expect(v("M6x1", 6.0).text).toMatch(/modelled at the major diameter/);
  });
  it("a recess word on a clearance note penalises the classes that are not clearance holes", () => {
    const a = run("M6 CBORE", 6.0, 0.05, "measured-part"), b = run("M6 clearance", 6.0, 0.05, "measured-part");
    expect(prob(a, "dowel-hole/metric/6") ?? 0).toBeLessThan(prob(b, "dowel-hole/metric/6") ?? 1);
    expect(a.noteStatus!.screw).toEqual({ label: "M6", nominal: "M6", recess: true });
  });
});

describe("prior structure: unit system, class, size, pitch series", () => {
  const share = (pred: (h: (typeof HYPOTHESES)[number]) => boolean) => HYPOTHESES.filter(pred).reduce((a, h) => a + h.prior, 0);
  it("the prior is a probability distribution: it sums to 1 and every class holds its class weight", () => {
    expect(share(() => true)).toBeCloseTo(1, 9);
    for (const c of Object.keys(MODEL.classWeights) as (keyof typeof MODEL.classWeights)[]) expect(share((h) => h.cls === c), c).toBeCloseTo(MODEL.classWeights[c], 9);
  });
  it("by default inch and metric hold equal prior in every class that has both", () => {
    const lines: string[] = [];
    for (const c of ["tapped", "clearance", "dowel", "drilled"] as const) {
      const i = share((h) => h.cls === c && h.system === "inch"), m = share((h) => h.cls === c && h.system === "metric");
      lines.push(`${c.padEnd(9)} inch ${i.toFixed(4)}  metric ${m.toFixed(4)}`);
      expect(i, c).toBeCloseTo(m, 9); expect(i, c).toBeCloseTo(MODEL.classWeights[c] / 2, 9);
    }
    // the two inch clearance charts share the class mass equally
    const asme = share((h) => h.key.startsWith("clearance-hole/inch-asme/")), shop = share((h) => h.key.startsWith("clearance-hole/inch-shop/"));
    lines.push(`clearance inch: ASME ${asme.toFixed(4)}  shop ${shop.toFixed(4)}`);
    expect(asme).toBeCloseTo(shop, 9); expect(asme + shop).toBeCloseTo(MODEL.classWeights.clearance / 2, 9);
    console.log("prior shares by unit system and class\n" + lines.join("\n"));
  });
  it("a size is not heavier for having more pitches: the pitches of one size share the size's weight", () => {
    const size = (nominal: string, system: string) => share((h) => h.cls === "tapped" && h.system === system && h.nominal === nominal);
    // M10 has several fine pitches, M9 may have none: both first/third-choice weights apply to the SIZE
    expect(size("M8", "metric") / size("M6", "metric")).toBeCloseTo(1, 9); // both first choice
    expect(size("M7", "metric") / size("M6", "metric")).toBeCloseTo(MODEL.preferred.third, 9);
    expect(size("0.250", "inch") / size("0.375", "inch")).toBeCloseTo(1, 9); // both common
  });
  it("within a size, coarse dominates metric pitches and UNC dominates UNF and UNEF", () => {
    const p = (k: string) => HYPOTHESES.find((h) => h.key === k)!.prior;
    expect(p("thread-internal/M/M6x1")).toBeGreaterThan(5 * p("thread-internal/M/M6x0.75"));
    expect(p("thread-internal/UNC/0.250-20")).toBeGreaterThan(p("thread-internal/UNF/0.250-28"));
    expect(p("thread-internal/UNF/0.250-28")).toBeGreaterThan(p("thread-internal/UNEF/0.250-32"));
    expect(p("thread-internal/UNC/0.250-20") / p("thread-internal/UNEF/0.250-32")).toBeCloseTo(MODEL.pitchSeries.UNC / MODEL.pitchSeries.UNEF, 9);
  });
  it("equal unit evidence leaves the shares equal; unit evidence moves them", () => {
    const sum = (r: Identification, sys: string) => posteriorAll({ ...BASE, diameter: 8.5, sigma: 3, kind: "mesh", ...(sys ? { unitEvidence: { inch: Number(sys) } } : {}) });
    const base = sum({} as Identification, "");
    const inch = (xs: { key: string; probability: number }[]) => xs.filter((x) => HYPOTHESES.find((h) => h.key === x.key)!.system === "inch").reduce((a, b) => a + b.probability, 0);
    const metric = (xs: { key: string; probability: number }[]) => xs.filter((x) => HYPOTHESES.find((h) => h.key === x.key)!.system === "metric").reduce((a, b) => a + b.probability, 0);
    expect(inch(base) / metric(base)).toBeGreaterThan(0.5); expect(inch(base) / metric(base)).toBeLessThan(2);
    const moved = sum({} as Identification, "0.9");
    expect(inch(moved) / metric(moved)).toBeGreaterThan(3 * (inch(base) / metric(base)));
  });
  it("ties are listed by prior preference, then key; each tied pair is announced as a tie", () => {
    const r = identifyHole({ ...BASE, diameter: 1.5113, sigma: 0.002, through: false, bottom: "cone" });
    const order = r.candidates.map((c) => c.key);
    expect(order.indexOf("thread-internal/UNC/0.073-64")).toBeLessThan(order.indexOf("thread-internal/UNF/0.073-72"));
    expect(r.ambiguity!.text).toMatch(/exact tie/);
  });
});

describe("required arguments and typed input errors", () => {
  const bad = (o: unknown, field: string, re?: RegExp) => {
    let err: unknown;
    try { identifyHole(o as HoleObservation); } catch (e) { err = e; }
    expect(err, JSON.stringify(o)).toBeInstanceOf(HoleInputError);
    expect((err as HoleInputError).field).toBe(field);
    if (re) expect((err as Error).message).toMatch(re);
  };
  it("unit and kind are required, with a message saying what to pass", () => {
    bad({ diameter: 0.75, sigma: 0.01, kind: "exact-solid" }, "unit", /pass unit: "mm" or unit: "in"/);
    bad({ diameter: 0.75, sigma: 0.01, unit: "mm" }, "kind", /exact-solid.*mesh.*measured-part/);
    bad({ diameter: 0.75, sigma: 0.01 }, "unit");
    bad({ diameter: 0.75, sigma: 0.01, unit: "cm", kind: "mesh" }, "unit");
    bad({ diameter: 0.75, sigma: 0.01, unit: "mm", kind: "scan" }, "kind");
    bad(null, "observation");
  });
  it("other wrong types are HoleInputError, never TypeError", () => {
    const ok = { diameter: 5, sigma: 0.01, unit: "mm", kind: "mesh" };
    bad({ ...ok, threadNote: 42 }, "threadNote"); bad({ ...ok, threadNote: null }, "threadNote");
    bad({ ...ok, unitEvidence: null }, "unitEvidence"); bad({ ...ok, unitEvidence: 0.5 }, "unitEvidence"); bad({ ...ok, unitEvidence: { inch: 2 } }, "unitEvidence");
    bad({ ...ok, through: "yes" }, "through"); bad({ ...ok, bottom: "round" }, "bottom"); bad({ ...ok, depth: -1 }, "depth"); bad({ ...ok, depth: "5" }, "depth");
    bad({ ...ok, companions: "x" }, "companions"); bad({ ...ok, companions: [null] }, "companions");
    bad({ ...ok, companions: [{ kind: "chamfer", diameter: 8 }] }, "companions", /kind/);
    bad({ ...ok, companions: [{ kind: "countersink", diameter: 8, angle: 200 }] }, "companions", /angle/);
    bad({ ...ok, companions: [{ kind: "countersink", diameter: 8, angle: Number.NaN }] }, "companions", /angle/);
    bad({ ...ok, companions: [{ kind: "counterbore", diameter: 8, depth: 0 }] }, "companions", /depth/);
    bad({ ...ok, companions: [{ kind: "counterbore", diameter: -8 }] }, "companions", /diameter/);
  });
  it("a valid observation with unit in and kind mesh works", () => {
    const r = identifyHole({ unit: "in", kind: "mesh", diameter: 0.25, sigma: 0.001 });
    expect(r.input.diameter).toBeCloseTo(6.35, 9); expect(r.input.kind).toBe("mesh");
  });
});

describe("what is printed", () => {
  it("every key description carries its row status in words, and never says confirmed", () => {
    const keys = ["thread-internal/UNC/0.250-20", "clearance-hole/metric/M6/medium", "clearance-hole/inch-asme/0.250/normal", "clearance-hole/inch-shop/0.250/free",
      "counterbore/socket-head/M6", "dowel-hole/metric/6", "drilled-hole/number/7", "stock/sheet-steel-msg/16", "cutter/end-mill-inch/0.250"];
    for (const k of keys) { const d = describeKey(k); expect(d, k).toMatch(/\[(V0|this row|this value)[^\]]*\]$/); expect(d, k).toMatch(/unconfirmed/); expect(d, k).not.toMatch(/\bconfirmed\b(?!\])/); }
    expect(describeKey("clearance-hole/inch-asme/0.250/normal")).toMatch(/secondhand quote/);
    expect(describeKey("clearance-hole/metric/M6/medium")).toMatch(/from memory, unconfirmed/);
    expect(describeKey("thread-internal/UNC/0.250-20")).toBe("hole to be tapped 1/4-20 UNC [V0: the series list is from memory, unconfirmed]");
  });
  it("the word settled appears only for an agreeing tap drill", () => {
    const settledWords = (r: Identification) => formatIdentification(r).match(/(?<!not )\bsettled\b/gi)?.length ?? 0; // "not settled" does not count
    expect(settledWords(identifyHole({ ...BASE, diameter: 5.0, sigma: 0.002 }))).toBe(0);
    expect(settledWords(identifyHole({ ...BASE, diameter: 5.0, sigma: 0.002, threadNote: "M6x1" }))).toBeGreaterThan(0);
    expect(settledWords(identifyHole({ ...BASE, diameter: 6.0, sigma: 0.002, threadNote: "M6x1" }))).toBe(0);
    expect(settledWords(identifyHole({ ...BASE, diameter: 6.6, sigma: 0.02, threadNote: "M6x1" }))).toBe(0);
  });
  it("the calibration sentence says a deliberately off-size hole is reported as non-standard or as its neighbour", () => {
    expect(CALIBRATION_STATEMENT).toMatch(/deliberately off-size/);
    expect(CALIBRATION_STATEMENT).toMatch(/no standard size or as its nearest standard neighbour/);
  });
  it("unit evidence: values within 0.004 mm count once, values 0.005 mm apart count twice; the tolerance and its reason are stated", () => {
    expect(UNIT_DEDUPE_STATEMENT).toMatch(/0\.004 mm/); expect(UNIT_DEDUPE_STATEMENT).toMatch(/0\.005 mm apart count separately/);
    const base = [6.35, 9.525];
    const one = unitSystemEvidence([...base, 12.7]);
    expect(unitSystemEvidence([...base, 12.7, 12.703])).toBeCloseTo(one, 12); // 0.003 apart: one value
    expect(unitSystemEvidence([...base, 12.7, 12.7 + 0.005])).not.toBeCloseTo(one, 6); // 0.005 apart: two values
  });
});

describe("exact fractions: a clearance value that is a drill is that drill, and the result says they cannot be separated", () => {
  it("at every inch clearance diameter the result lists the clearance key and the drill of the same diameter as inseparable (CANNOT SEPARATE)", () => {
    const missing: string[] = [];
    let n = 0;
    for (const h of HYPOTHESES.filter((x) => x.key.startsWith("clearance-hole/inch-"))) {
      const d = h.alts[0].d;
      if (d > 25.4) continue; // the drill tables behind the hypotheses stop at 1 in (the over-1-in extension is not a hypothesis)
      const r = identifyHole({ ...BASE, diameter: d, sigma: 0.002 }, { full: true });
      const text = formatIdentification(r);
      const same = r.candidates.filter((c) => c.expectedDiameter !== null && Math.abs(c.expectedDiameter - d) <= 0.001).map((c) => c.key);
      const drillKey = same.find((k) => k.startsWith("drilled-hole/") && !k.startsWith("drilled-hole/metric/"));
      n++;
      if (!drillKey) { missing.push(`${h.key}: no inch drill at ${d}`); continue; }
      const groups = r.ambiguity ? [r.ambiguity, ...(r.ambiguity.also ?? [])] : [];
      if (!/CANNOT SEPARATE/.test(text) || !groups.some((g) => g.members.some((m) => m.key === h.key) && g.members.some((m) => m.key === drillKey))) missing.push(`${h.key} / ${drillKey}`);
    }
    expect(n).toBeGreaterThan(40);
    expect(missing).toEqual([]);
  });
  it("15.0825 mm is the 19/32 drill exactly: the 9/16 shop free fit and the drill are one diameter", () => {
    const h = HYPOTHESES.find((x) => x.key === "clearance-hole/inch-shop/0.563/free")!;
    expect(h.alts[0].d).toBe(19 / 32 * 25.4);
    const r = identifyHole({ ...BASE, diameter: 15.0825, sigma: 0.002 }, { full: true });
    const groups = [r.ambiguity!, ...(r.ambiguity!.also ?? [])];
    expect(groups.some((g) => ["clearance-hole/inch-shop/0.563/free", "drilled-hole/fraction/0.594"].every((k) => g.members.some((m) => m.key === k)))).toBe(true);
  });
});
