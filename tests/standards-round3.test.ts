// Fix round 3: the note reader as evidence of finite weight, the likelihood by kind of input, the prior hierarchy, disputed
// cells kept in identification, the count key (what is observed, not inferred), describeKey for every key, metric tap drills.
// Everything here is a V0 guess checked for arithmetic and consistency, not against real parts.
import { describe, it, expect } from "vitest";
import {
  identifyHole, formatIdentification, countKeyOf, formatCountKey, readThreadNote, describeKey, HYPOTHESES, THREADS, MODEL, CLEARANCE_TABLE,
  TAP_DRILL_CHART, minusPitchDrill, HoleInputError, type CountKey, type HoleObservation, type Identification,
} from "../src/standards";

const BASE = { unit: "mm" as const, kind: "exact-solid" as const };
const des = (n: string) => { const r = readThreadNote(n); return r.kind === "thread" ? `${r.thread.designation}${r.leftHand ? " LH" : ""}` : r.kind === "screw-clearance" ? `clr:${r.screw?.label ?? "none"}` : r.kind; };

describe("A: the note reader (round 3)", () => {
  it("A1: a number followed by X inside a thread designation is never a count", () => {
    expect(des("M8 X 1 X 12")).toBe("M8x1"); expect(des("M20 X 2 X 30")).toBe("M20x2");
    expect(des("M10 X 1.25 X 15 DP")).toBe("M10x1.25");
    const r = readThreadNote("M8 X 1 X 12"); if (r.kind === "thread") expect(r.notes.join(" ")).toMatch(/depth/);
    // counts are stripped only at the start, or trailing as (2X), 2 PLACES, 2 PLCS, TYP
    for (const n of ["2X M5x0.8", "(2X) M5x0.8", "M5x0.8 (2X)", "M5x0.8 2 PLACES", "M5x0.8 2 PLCS", "M5x0.8 TYP", "4X M5x0.8 THRU"]) expect(des(n), n).toBe("M5x0.8");
    expect(des("10-32 X 1/2 DP 4X")).toBe("#10-32");
  });
  it("A2: series before size", () => { expect(des("UNC 1/4")).toBe("1/4-20"); expect(des("UNC 1/4-20")).toBe("1/4-20"); expect(des("UNF 1/4-28")).toBe("1/4-28"); });
  it("A3: left-hand is kept and printed in the designation", () => {
    expect(des("1/2-13UNC-2BLH")).toBe("1/2-13 LH"); expect(des("1/2-13 LEFT HAND")).toBe("1/2-13 LH");
    const r = identifyHole({ ...BASE, diameter: 10.8, sigma: 0.01, threadNote: "1/2-13UNC-2BLH" });
    expect(r.noteStatus!.leftHand).toBe(true); expect(r.noteStatus!.text).toMatch(/1\/2-13 LH/);
  });
  it("A4: clearance notes keep the screw size when no pitch is given", () => {
    const cases: [string, string][] = [["CLEARANCE FOR #10 SCREW", "#10"], ["#10 CLEARANCE", "#10"], ["CLR 1/4", "1/4"], ["1/4 BOLT CLEARANCE", "1/4"], ["CLR M5", "M5"], ["THRU FOR M6", "M6"]];
    for (const [n, label] of cases) { const r = readThreadNote(n); expect(r.kind, n).toBe("screw-clearance"); if (r.kind === "screw-clearance") expect(r.screw?.label, n).toBe(label); }
    const r = readThreadNote("CLR 1/4"); if (r.kind === "screw-clearance") expect(r.screw!.nominal).toBe("0.250");
  });
  it("A5: a note naming several features is split and every reading listed", () => {
    const a = readThreadNote("TAPPED M6 / CLR M5");
    expect(a.kind).toBe("multiple");
    if (a.kind === "multiple") expect(a.readings.map((r) => (r.kind === "thread" ? r.thread.designation : r.kind === "screw-clearance" ? `clr ${r.screw?.label}` : r.kind))).toEqual(["M6x1", "clr M5"]);
    const b = readThreadNote("1/4-20, 3/8 CBORE");
    expect(b.kind).toBe("multiple");
    if (b.kind === "multiple") expect(b.readings.map((r) => r.kind)).toEqual(["thread", "other-feature"]);
    // a recess inside a clearance note is its recess, not a second feature
    expect(readThreadNote("Ø6.6 THRU ALL, ⌴ Ø11 ↧6.5, FOR M6 SHCS").kind).toBe("screw-clearance");
    expect(readThreadNote("M2,5x0,45").kind).toBe("thread"); // a decimal comma is not a separator
  });
  it("A5: identifyHole pins a thread from a multiple note only when exactly one reading fits the hole", () => {
    const fits = identifyHole({ ...BASE, diameter: 5.0, threadNote: "TAPPED M6 / CLR M5" }); // 5.0 = M6 tap drill; M5 clearance is 5.3 to 5.8
    expect(fits.noteStatus!.result).toBe("multiple"); expect(fits.noteStatus!.verdict).toBe("settled"); expect(fits.noteStatus!.text).toMatch(/exactly one fits/);
    const both = identifyHole({ ...BASE, diameter: 5.5, sigma: 0.02, threadNote: "TAPPED M5 / CLR M5" });
    expect(both.noteStatus!.verdict, "M5 tapped (4.2) does not fit 5.5; the M5 clearance does").not.toBe("settled");
    const none = identifyHole({ ...BASE, diameter: 9.9, sigma: 0.02, threadNote: "TAPPED M6 / CLR M5" });
    expect(none.noteStatus!.verdict).toBe("no-thread"); expect(none.noteStatus!.text).toMatch(/0 of them fit the hole/);
  });
  it("A6: hardware words name a fastener (clearance for that size); insert words are unsupported with the nominal kept", () => {
    for (const n of ["M6 SHCS", "M6 BOLT", "M6 SCREW"]) { const r = readThreadNote(n); expect(r.kind, n).toBe("screw-clearance"); if (r.kind === "screw-clearance") expect(r.screw?.label).toBe("M6"); }
    for (const n of ["M6 INSERT", "M6 HELICOIL", "M6 COIL"]) { // RIVNUT and PEM became other-feature (a part that brings its own thread) in round 5
      const r = readThreadNote(n); expect(r.kind, n).toBe("unsupported");
      if (r.kind === "unsupported") { expect(r.what).toBe("insert"); expect(r.nominal, n).toBe("M6"); }
    }
    expect(des("M6 6H")).toBe("M6x1");
  });
});

describe("B1: a note is evidence of finite weight, never a setter", () => {
  it("MODEL.noteWeight is 50 and a labelled guess; settled needs the noted hypothesis at 0.95 or more", () => {
    expect(MODEL.noteWeight).toBe(50); expect(MODEL.settledAt).toBe(0.95);
  });
  it("reviewer case: 7.0 mm, sigma 0.05, note read as M8x1.25 (3.4 sd from its 6.8 mm tap drill) is a conflict even though the note is read", () => {
    const r = identifyHole({ unit: "mm", kind: "measured-part", diameter: 7.0, sigma: 0.05, threadNote: "M8x1.25" });
    expect(r.noteStatus!.verdict).toBe("conflict"); expect(r.noteStatus!.conflict).toBeDefined();
    expect(r.candidates.some((c) => c.key === "thread-internal/M/M8x1.25")).toBe(true); // both shown
    const c = r.candidates.find((x) => x.key === "thread-internal/M/M8x1.25")!;
    expect(c.evidence.find((e) => e.kind === "thread-note")!.factor).toBe(1);
  });
  it("N1: 'M8 X 1 X 12' is M8x1, so 7.0 mm (its tap drill) agrees", () => {
    for (const sigma of [0.02, 0.05, 0.1]) {
      const r = identifyHole({ ...BASE, diameter: 7.0, sigma, threadNote: "M8 X 1 X 12" });
      expect(["settled", "tap-drill"]).toContain(r.noteStatus!.verdict);
      expect(r.noteStatus!.stated).toBe("thread-internal/M/M8x1");
    }
  });
  it("N2: 'M20 X 2 X 30' at 18.0 mm (the M20x2 tap drill) is not read as M20x2.5", () => {
    const r = identifyHole({ ...BASE, diameter: 18.0, sigma: 0.15, threadNote: "M20 X 2 X 30" });
    expect(r.noteStatus!.stated).toBe("thread-internal/M/M20x2"); expect(r.noteStatus!.verdict).not.toBe("conflict");
  });
  it("N3: M6 at 5.105 with a counterbore part", () => {
    const r = identifyHole({ ...BASE, diameter: 5.105, sigma: 0.05, threadNote: "1/4-20, 3/8 CBORE" });
    expect(r.noteStatus!.result).toBe("multiple"); expect(r.noteStatus!.readings!.join(" ")).toMatch(/counterbore/);
    expect(r.noteStatus!.stated).toBe("thread-internal/UNC/0.250-20");
  });
  it("N4: 'TAPPED M6 / CLR M5' at 5.0 mm settles M6 only because exactly one reading fits", () => {
    const r = identifyHole({ ...BASE, diameter: 5.0, sigma: 0.02, threadNote: "TAPPED M6 / CLR M5" });
    expect(r.noteStatus!.stated).toBe("thread-internal/M/M6x1"); expect(r.noteStatus!.verdict).toBe("settled");
  });
  it("N5: hardware words: 'M6 SHCS' is a clearance note (never a tapped M6); COIL is unsupported, RIVNUT is another feature", () => {
    const a = identifyHole({ ...BASE, diameter: 6.6, sigma: 0.02, threadNote: "M6 SHCS" });
    expect(a.candidates[0].key).toBe("clearance-hole/metric/M6/medium");
    const b = identifyHole({ ...BASE, diameter: 5.0, sigma: 0.02, threadNote: "M6 SHCS" });
    expect(b.noteStatus!.verdict).not.toBe("settled");
    expect(identifyHole({ ...BASE, diameter: 9.0, sigma: 0.05, threadNote: "M6 COIL" }).noteStatus!.result).toBe("unsupported");
    expect(identifyHole({ ...BASE, diameter: 9.0, sigma: 0.05, threadNote: "M6 RIVNUT" }).noteStatus!.result).toBe("other-feature");
  });
  it("N6: a clearance note keeps its size without a pitch; 2.7 mm with M3x0.35 (2.65 mm tap drill by D - P) is not settled", () => {
    const a = identifyHole({ ...BASE, diameter: 5.105, sigma: 0.02, threadNote: "CLEARANCE FOR #10 SCREW" });
    expect(a.noteStatus!.screw).toEqual({ label: "#10", nominal: "0.190", recess: false });
    expect(a.candidates[0].key).toBe("clearance-hole/inch-shop/0.190/free");
    const b = identifyHole({ ...BASE, diameter: 2.7, threadNote: "M3x0.35" });
    expect(b.noteStatus!.verdict).not.toBe("settled");
  });
  it("settled exactly when a tap-drill agreement leaves the noted thread at 0.95 or more", () => {
    let settled = 0, probable = 0;
    for (const t of THREADS.filter((x) => x.series === "metric coarse" || x.series === "UNC")) {
      const r = identifyHole({ unit: "mm", kind: "measured-part", diameter: t.tapDrill.diameter, sigma: 0.05, threadNote: t.designation });
      const p = r.candidates.find((c) => c.key === t.key)?.probability ?? r.nearby.find((c) => c.key === t.key)?.probability ?? 0;
      if (r.noteStatus!.verdict === "settled") { settled++; expect(p, t.designation).toBeGreaterThanOrEqual(MODEL.settledAt); }
      if (r.noteStatus!.verdict === "tap-drill") { probable++; expect(p, t.designation).toBeLessThan(MODEL.settledAt); }
    }
    console.log(`measured part, sigma 0.05, note = the thread at its own tap drill: settled ${settled}, probable (tap-drill, under 0.95) ${probable}`);
    expect(settled + probable).toBeGreaterThan(30);
  });
});

describe("B2: the likelihood depends on the kind of input", () => {
  it("exact 2.7000 mm is the 2.7 mm drill, not the #36 drill at 2.7051 mm (the prior no longer decides)", () => {
    const r = identifyHole({ ...BASE, diameter: 2.7 });
    const p = (k: string) => r.candidates.find((c) => c.key === k)?.probability ?? 0;
    expect(p("drilled-hole/metric/2.7")).toBeGreaterThan(p("drilled-hole/number/36") * 3);
    const q = identifyHole({ ...BASE, diameter: 2.7051 });
    expect(q.candidates[0].key === "drilled-hole/number/36" || q.countKey.kind === "size").toBe(true);
  });
  it("a measured part is explained by one Gaussian of sd sqrt(sigma^2 + 0.03^2) and says it is identified only as nearest standard sizes", () => {
    const r = identifyHole({ unit: "mm", kind: "measured-part", diameter: 5.1, sigma: 0.05 });
    expect(r.warnings.join(" ")).toMatch(/nearest standard sizes/);
    expect(r.countKey).toEqual({ kind: "none", reason: "a made hole" });
    expect(MODEL.typed.atNominal).toBe(0.7); expect(MODEL.typed.resolution).toBe(0.0005); expect(MODEL.typed.near).toBe(0.02); expect(MODEL.madeSpread).toBe(0.03);
    expect((MODEL as Record<string, unknown>).sModel).toBeUndefined();
  });
});

describe("B3: prior shares by size and series", () => {
  const thr = HYPOTHESES.filter((h) => h.cls === "tapped");
  it("no UNEF thread has a higher prior than any UNC thread of a common size; the 20 highest thread priors are printed", () => {
    const common = new Set(MODEL.inchSizes.commonList.map((c) => c.toFixed(3)));
    const uncCommon = thr.filter((h) => h.key.includes("/UNC/") && [...common].some((c) => Math.abs(Number(h.nominal) - Number(c)) < 0.0006));
    const minUnc = Math.min(...uncCommon.map((h) => h.prior));
    for (const h of thr.filter((x) => x.key.includes("/UNEF/"))) expect(h.prior, h.key).toBeLessThan(minUnc);
    console.log("20 highest thread priors\n" + [...thr].sort((a, b) => b.prior - a.prior).slice(0, 20).map((h) => `${h.key.padEnd(34)} ${h.prior.toExponential(3)}`).join("\n"));
    const u = HYPOTHESES.find((h) => h.key === "thread-internal/UNEF/0.813-20")!, c = HYPOTHESES.find((h) => h.key === "thread-internal/UNC/0.875-9")!;
    expect(u.prior).toBeLessThan(c.prior);
  });
  it("the prior still sums to one per class", () => { for (const k of Object.keys(MODEL.classWeights) as (keyof typeof MODEL.classWeights)[]) expect(HYPOTHESES.filter((h) => h.cls === k).reduce((a, h) => a + h.prior, 0)).toBeCloseTo(MODEL.classWeights[k], 9); });
  it("7/8 is a common inch size", () => { expect(MODEL.inchSizes.commonList).toContain(0.875); });
});

describe("B4: disputed cells stay in identification, one alternative per value, marked", () => {
  const disputed = HYPOTHESES.filter((h) => h.disputed && h.cls === "clearance");
  it("every disputed clearance cell is a hypothesis with one alternative per value sharing the weight equally", () => {
    const cells = CLEARANCE_TABLE.rows.reduce((n, r) => n + Object.keys(r.disputes ?? {}).length, 0);
    expect(disputed.length).toBe(cells);
    for (const h of disputed) {
      expect(h.alts.length, h.key).toBeGreaterThanOrEqual(2);
      for (const a of h.alts) { expect(a.disputed).toBe(true); expect(a.w).toBeCloseTo(1 / h.alts.length, 12); expect(a.label).toMatch(/value disputed between two lists/); }
    }
  });
  it("a real ASME loose hole at either disputed value is reported as that cell, marked disputed, not as a drill alone", () => {
    for (const mm of [19 / 64 * 25.4, 5 / 16 * 25.4]) {
      const r = identifyHole({ ...BASE, diameter: mm });
      const c = r.candidates.find((x) => x.key === "clearance-hole/inch-asme/0.250/loose");
      expect(c, `${mm}`).toBeDefined(); expect(c!.disputed).toBe(true);
      expect(formatIdentification(r)).toMatch(/value disputed between two lists/);
    }
  });
});

describe("B5: the count key records what is observed, with no prior in it", () => {
  const ck = (diameter: number, kind: HoleObservation["kind"] = "exact-solid", sigma?: number): CountKey => countKeyOf({ unit: "mm", kind, diameter, ...(sigma !== undefined ? { sigma } : {}), ...(kind === "mesh" ? { systematic: 0 } : {}) }); // mesh: a stated systematic bound of 0 (round 5 needs one)
  const roleKeys = (k: CountKey) => (k.kind === "size" ? k.roles.map((r) => r.key) : []);
  it("exact 2.7000 mm: size 2.7 mm, and #36 is not in it", () => {
    const k = ck(2.7); expect(k.kind).toBe("size"); if (k.kind === "size") { expect(k.diameter).toBe(2.7); expect(k.name).toBe("2.7 mm"); expect(roleKeys(k)).not.toContain("drilled-hole/number/36"); }
  });
  it("exact 2.7051 mm: the #36 drill", () => { const k = ck(2.7051); expect(k.kind).toBe("size"); if (k.kind === "size") { expect(roleKeys(k)).toContain("drilled-hole/number/36"); expect(k.name).toMatch(/#36 drill/); } });
  it("exact 5.1054 mm: the #7 drill with the role tap drill 1/4-20", () => {
    const k = ck(5.1054); expect(k.kind).toBe("size");
    if (k.kind === "size") { expect(k.name).toBe("#7 drill (5.1054 mm)"); expect(roleKeys(k)).toContain("drilled-hole/number/7"); expect(k.roles.find((r) => r.key === "thread-internal/UNC/0.250-20")!.label).toMatch(/1\/4-20 tap drill/); }
  });
  it("exact 5.1 mm: the 5.1 mm drill, not #7", () => { const k = ck(5.1); expect(k.kind).toBe("size"); if (k.kind === "size") { expect(k.name).toBe("5.1 mm"); expect(roleKeys(k)).not.toContain("drilled-hole/number/7"); } });
  it("mesh at sigma 0.005 on 5.1054: ambiguous (5.1 and #7 within 0.015 mm)", () => {
    const k = ck(5.1054, "mesh", 0.005); expect(k.kind).toBe("ambiguous");
    if (k.kind === "ambiguous") { expect(k.sizes.map((s) => s.diameter)).toEqual([...k.sizes.map((s) => s.diameter)].sort((a, b) => a - b)); expect(k.sizes.length).toBeLessThanOrEqual(3); }
  });
  it("exact 6.6 mm: 6.6 mm with the roles M6 medium clearance and the 6.6 mm drill", () => {
    const k = ck(6.6); expect(k.kind).toBe("size");
    if (k.kind === "size") { expect(k.name).toBe("6.6 mm"); expect(roleKeys(k)).toEqual(expect.arrayContaining(["clearance-hole/metric/M6/medium", "drilled-hole/metric/6.6"])); }
  });
  it("exact 7.77 mm: off-size, with the nearest nominal and its distance", () => {
    const k = ck(7.77); expect(k.kind).toBe("off-size"); if (k.kind === "off-size") { expect(k.nearest.distance).toBeGreaterThan(0.0015); expect(Math.abs(k.nearest.diameter - 7.77)).toBeCloseTo(k.nearest.distance, 9); }
  });
  it("a measured part is none (a made hole); a coarse mesh near many sizes is none (cannot separate)", () => {
    expect(ck(5.1, "measured-part", 0.05)).toEqual({ kind: "none", reason: "a made hole" });
    const k = ck(10.0, "mesh", 0.2); expect(k).toEqual({ kind: "none", reason: "the measurement cannot separate the standard sizes near it" });
  });
  it("the count key does not use the prior: options.priors and unit evidence leave it unchanged", () => {
    const a = identifyHole({ ...BASE, diameter: 5.1054 }).countKey;
    const b = identifyHole({ ...BASE, diameter: 5.1054, unitEvidence: { inch: 0.02 } }, { priors: { "thread-internal/UNC/0.250-20": 0 } }).countKey;
    expect(b).toEqual(a);
  });
  it("noted: a consistent note naming a role of the size is recorded with its role and the settled flag; nothing else is", () => {
    const a = identifyHole({ ...BASE, diameter: 5.1054, threadNote: "1/4-20" }).countKey;
    expect(a.kind === "size" && a.noted?.key).toBe("thread-internal/UNC/0.250-20"); expect(a.kind === "size" && a.noted?.role).toBe("tap-drill");
    const b = identifyHole({ ...BASE, diameter: 5.1054, threadNote: "M6" }).countKey;
    expect(b.kind === "size" && b.noted).toBeFalsy();
    const c = identifyHole({ ...BASE, diameter: 5.1054 }).countKey;
    expect(c.kind === "size" && c.noted).toBeFalsy();
  });
  it("formatCountKey prints every kind", () => {
    for (const k of [ck(5.1054), ck(5.1054, "mesh", 0.005), ck(7.77), ck(5.1, "measured-part", 0.05)]) expect(formatCountKey(k).length).toBeGreaterThan(5);
    expect(formatIdentification(identifyHole({ ...BASE, diameter: 6.6 }))).toMatch(/count key: size 6.6 mm/);
  });
});

describe("B6: describeKey describes every key identifyHole can return", () => {
  it("every hypothesis key describes; none has 'mm mm'; every clearance description carries its table grade", () => {
    let clearance = 0;
    for (const h of HYPOTHESES) {
      const d = describeKey(h.key);
      expect(d, h.key).not.toMatch(/mm mm/);
      if (h.key.startsWith("clearance-hole/")) { clearance++; expect(d, h.key).toMatch(/table grade V0/); }
    }
    expect(describeKey("plain-hole/nonstandard/any")).toMatch(/no standard size/);
    expect(clearance).toBe(HYPOTHESES.filter((h) => h.cls === "clearance").length);
  });
  it("no ambiguity text says 'within 0 mm'", () => {
    for (let d = 0.31; d < 49; d += 0.137) {
      const r = identifyHole({ ...BASE, diameter: d, sigma: 0.02 });
      for (const g of r.ambiguity ? [r.ambiguity, ...(r.ambiguity.also ?? [])] : []) expect(g.text, `${d}`).not.toMatch(/within 0 mm/);
    }
  });
});

describe("C: metric tap drills", () => {
  it("D - P taken down to the stepping, for metric threads without a chart value; the unified rule is unchanged", () => {
    expect(minusPitchDrill(3, 0.35)).toBe(2.65); expect(minusPitchDrill(6, 0.75)).toBe(5.2); expect(minusPitchDrill(14, 1.25)).toBe(12.8);
    const changed: string[] = [], lines: string[] = [];
    for (const t of THREADS.filter((x) => x.system === "metric")) {
      const onChart = t.designation in TAP_DRILL_CHART;
      const differs = Math.abs(t.tapDrill.diameter - t.ruleTapDrill.diameter) > 1e-9;
      lines.push(`${t.designation.padEnd(9)} 75% rule ${t.ruleTapDrill.diameter.toFixed(2)}  D-P ${minusPitchDrill(t.D, t.P).toFixed(2)}  used ${t.tapDrill.diameter.toFixed(2)} (${t.tapDrill.source})${differs ? "  <- differs from the 75% rule" : ""}`);
      if (!onChart) { expect(t.tapDrill.source, t.designation).toBe("d-minus-p"); if (differs) changed.push(`${t.designation} ${t.ruleTapDrill.diameter} -> ${t.tapDrill.diameter}`); }
    }
    console.log("metric tap drills: both rules\n" + lines.join("\n") + `\nchanged by D - P (no chart value): ${changed.join(", ")}`);
    expect(changed.length).toBeGreaterThan(0);
    for (const t of THREADS.filter((x) => x.system === "unified")) expect(t.tapDrill.source).not.toBe("d-minus-p");
  });
});

describe("D2: what the count key does on three populations and three inputs", () => {
  function mulberry(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const std = HYPOTHESES.filter((h) => h.alts.length > 0);
  const cum: number[] = []; { let c = 0; const tot = std.reduce((a, h) => a + h.prior, 0); for (const h of std) { c += h.prior / tot; cum.push(c); } }
  const draw = (r: () => number) => { const u = r(); let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < u) lo = m + 1; else hi = m; } const h = std[lo]; let v = r(), a = h.alts[h.alts.length - 1]; for (const x of h.alts) { if (v < x.w) { a = x; break; } v -= x.w; } return a.d; };
  const pops: [string, (d: number, r: () => number) => number][] = [["typed at nominal", (d) => d], ["nominal + N(0, 0.02)", (d, r) => d + 0.02 * gauss(r)], ["nominal + 0.03", (d) => d + 0.03]];
  const inputs: [string, "exact-solid" | "mesh", number | undefined][] = [["exact-solid", "exact-solid", undefined], ["mesh sigma 0.005", "mesh", 0.005], ["mesh sigma 0.02", "mesh", 0.02]];
  it("20,000 seeded draws per cell: shares of size / ambiguous / none / off-size, and of size keys at the generating nominal", () => {
    const N = 20000, rows: string[] = [];
    let typedExact = { ok: 0, wrongSize: 0 };
    pops.forEach(([pn, f], pi) => inputs.forEach(([inn, kind, sigma], ii) => {
      const r = mulberry(1000 + pi * 10 + ii);
      const c = { size: 0, ambiguous: 0, none: 0, "off-size": 0 }; let sizeRight = 0, sizeAll = 0;
      for (let n = 0; n < N; n++) {
        const d = draw(r), x = f(d, r);
        const k = countKeyOf({ unit: "mm", kind, diameter: x, ...(sigma !== undefined ? { sigma } : {}), ...(kind === "mesh" ? { systematic: 0 } : {}) });
        c[k.kind]++;
        if (k.kind === "size") { sizeAll++; if (Math.abs(k.diameter - d) < 1e-6) sizeRight++; }
        if (pi === 0 && ii === 0) { if (k.kind === "size" ? Math.abs(k.diameter - d) < 1e-6 : k.kind === "ambiguous" && k.sizes.some((s) => Math.abs(s.diameter - d) < 1e-6)) typedExact.ok++; if (k.kind === "size" && Math.abs(k.diameter - d) >= 1e-6) typedExact.wrongSize++; }
      }
      const pc = (v: number) => `${((100 * v) / N).toFixed(1).padStart(5)}%`;
      rows.push(`${pn.padEnd(22)} ${inn.padEnd(17)} size ${pc(c.size)}  ambiguous ${pc(c.ambiguous)}  none ${pc(c.none)}  off-size ${pc(c["off-size"])}  size at the generating nominal ${sizeAll ? ((100 * sizeRight) / sizeAll).toFixed(1) : "-"}%`);
    }));
    console.log("D2: count key by population and input (20,000 draws each, seeded)\n" + rows.join("\n"));
    expect(typedExact.ok / N, "typed at nominal, exact solid: size or an ambiguous key containing the nominal").toBeGreaterThanOrEqual(0.99);
    expect(typedExact.wrongSize, "no size key names a different nominal").toBe(0);
  }, 120000);
});

void ({} as Identification); void HoleInputError; void CLEARANCE_TABLE;
