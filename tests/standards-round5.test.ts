// Fix round 5: a mesh needs a stated systematic bound to be counted, every size key says how wide its window is, rounded diameters
// that land on another standard size are named, "the note names" instead of "confirms", the note reader's families, the coverage
// printout, ISO 273 M1.8 corrected, counterbores as roles. Weights, likelihoods and tolerances are V0 guesses, never tuned to a case.
import { describe, it, expect } from "vitest";
import {
  identifyHole, countKeyOf, formatCountKey, readThreadNote, describeKey, HYPOTHESES, MODEL, ROUNDS_FROM, windowWidths, countTolerance,
  CLEARANCE_TABLE, CORRECTIONS, type CountKey,
} from "../src/standards";

const BASE = { unit: "mm" as const, kind: "exact-solid" as const };
const sizeOf = (k: CountKey) => (k.kind === "size" ? k : null);

describe("S5-1: a mesh is counted only with a stated bound on its systematic error", () => {
  it("no systematic: count key none with the stated reason, and a warning line in the identification", () => {
    const k = countKeyOf({ unit: "mm", kind: "mesh", diameter: 6.0, sigma: 0.005 });
    expect(k).toEqual({ kind: "none", reason: "a mesh diameter without a stated bound on its systematic error is not counted" });
    const r = identifyHole({ unit: "mm", kind: "mesh", diameter: 6.0, sigma: 0.005 });
    expect(r.warnings.join("\n")).toMatch(/mesh diameter with no stated systematic bound/);
    expect(r.countKey.kind).toBe("none");
  });
  it("tau = max(0.0015, 3 sigma + systematic); window = 2 tau; the measurement spread is sqrt(sigma^2 + b^2/3)", () => {
    expect(countTolerance(0)).toBe(0.0015); expect(countTolerance(0.005, 0.01)).toBeCloseTo(0.025, 12);
    const k = countKeyOf({ unit: "mm", kind: "mesh", diameter: 6.0, sigma: 0.005, systematic: 0.01 });
    expect(k.kind).toBe("size"); if (k.kind === "size") expect(k.window).toBeCloseTo(0.05, 12);
    const a = identifyHole({ unit: "mm", kind: "mesh", diameter: 6.0, sigma: 0.005, systematic: 0.03 });
    const b = identifyHole({ unit: "mm", kind: "mesh", diameter: 6.0, sigma: 0.005, systematic: 0 });
    expect(a.input.systematic).toBe(0.03);
    expect(a.candidates[0].probability).toBeLessThan(b.candidates[0].probability + 1e-9); // a wider spread never sharpens the ranking at the same value
    expect(() => identifyHole({ unit: "mm", kind: "mesh", diameter: 6, sigma: 0.005, systematic: -0.01 })).toThrow();
  });
  it("exact solids and measured parts are unchanged by a systematic (ignored with a warning); a measured part is never counted", () => {
    const a = identifyHole({ ...BASE, diameter: 6.0 }), b = identifyHole({ ...BASE, diameter: 6.0, systematic: 0.2 });
    expect(b.countKey).toEqual(a.countKey); expect(b.warnings.join(" ")).toMatch(/only used for a mesh/);
    expect(countKeyOf({ unit: "mm", kind: "measured-part", diameter: 6.0, sigma: 0.05 }).kind).toBe("none");
  });
  it("30,000 holes from the prior, offset under and over, b = the offset, sigma 0.005: at least 99% of size keys name the generating size", () => {
    const sfc32 = (a: number, b: number, c: number, d: number) => () => { a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0; let t = (a + b) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = (c << 21) | (c >>> 11); d = (d + 1) | 0; t = (t + d) | 0; c = (c + t) | 0; return (t >>> 0) / 4294967296; };
    const tot = HYPOTHESES.reduce((s, h) => s + h.prior, 0), cum: number[] = []; { let c = 0; for (const h of HYPOTHESES) { c += h.prior / tot; cum.push(c); } }
    const lines: string[] = [];
    for (const off of [0.008, 0.015, 0.03]) for (const sign of [-1, 1]) {
      const r = sfc32(7, 11, 13, 17); for (let i = 0; i < 20; i++) r();
      const g = () => { let u = 0; while (u === 0) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };
      const N = 30000; let sizeKeys = 0, right = 0, fromStd = 0, fromFlat = 0;
      for (let i = 0; i < N; i++) {
        const u = r(); let idx = cum.findIndex((q) => q >= u); if (idx < 0) idx = HYPOTHESES.length - 1; const h = HYPOTHESES[idx];
        let truth: number | null = null, x: number;
        if (h.alts.length === 0) x = MODEL.flat.min + r() * (MODEL.flat.max - MODEL.flat.min);
        else { let q = r(), a = h.alts[0]; for (const al of h.alts) { a = al; if (q < al.w) break; q -= al.w; } truth = a.d; x = truth; }
        x += sign * off + 0.005 * g();
        const k = countKeyOf({ unit: "mm", kind: "mesh", diameter: x, sigma: 0.005, systematic: off });
        if (k.kind === "size") { sizeKeys++; if (truth === null) fromFlat++; else { fromStd++; if (Math.abs(k.diameter - truth) < 1e-6) right++; } }
      }
      lines.push(`offset ${sign < 0 ? "-" : "+"}${off} mm, b = ${off}: ${sizeKeys} of ${N} holes get a size key (${(100 * sizeKeys / N).toFixed(1)}%); of the ${fromStd} from a standard size ${(100 * right / Math.max(1, fromStd)).toFixed(2)}% name the generating size; ${fromFlat} size keys went to holes of no standard size (flat density)`);
      expect(right / Math.max(1, fromStd), lines[lines.length - 1]).toBeGreaterThanOrEqual(0.99);
    }
    console.log("S5-1: size keys for a biased mesh (the small share with a size key at all is the honest price of a wide window)\n" + lines.join("\n"));
  });
});

describe("S5-2: every size key says how wide its window is", () => {
  it("window = 2 tau on size and ambiguous keys", () => {
    const e = countKeyOf({ ...BASE, diameter: 6.0 }); expect(e.kind === "size" && e.window).toBeCloseTo(0.003, 12);
    const m = countKeyOf({ unit: "mm", kind: "mesh", diameter: 3.8, sigma: 0.005, systematic: 0.01 });
    expect(m.kind).toBe("ambiguous"); if (m.kind === "ambiguous") expect(m.window).toBeCloseTo(0.05, 12);
    expect(formatCountKey(e)).toMatch(/window 0\.003 mm/);
  });
  it("windowWidths gives the chance rate of a flat density; against a census of the exact-solid grid 0.5 to 26.5 mm", () => {
    let size = 0; const N = 26001;
    for (let i = 0; i < N; i++) if (countKeyOf({ ...BASE, diameter: 0.5 + i * 0.001 }).kind === "size") size++;
    const w = windowWidths("exact-solid", 0, null, 0.5, 26.5);
    const predicted = (w.size / w.range) * N;
    console.log(`S5-2: exact solid, 0.5 to 26.5 mm, ${N} grid points: ${size} get a size key (reviewer: 1,284); windowWidths predicts ${predicted.toFixed(0)} (width ${w.size.toFixed(3)} mm of ${w.range} mm = ${(100 * w.size / w.range).toFixed(2)}%); ambiguous width ${w.ambiguous.toFixed(4)} mm`);
    expect(Math.abs(size - predicted) / size).toBeLessThan(0.02); // grid points per window are 3 or 4, so a few tenths of a percent differ
    expect(size).toBe(1284); // unchanged by ISO 273 M1.8 (same diameters) and by the counterbore roles (all on diameters that were already sizes)
    expect(windowWidths("measured-part", 0.05, null, 0.5, 26.5).any).toBe(0);
    expect(windowWidths("mesh", 0.005, null, 0.5, 26.5).any).toBe(0);
    const wm = windowWidths("mesh", 0.005, 0.01, 0.5, 26.5); expect(wm.tau).toBeCloseTo(0.025, 12); expect(wm.size).toBeLessThan(wm.any);
    expect(wm.size / wm.range).toBeLessThan(w.size / w.range * 40);
  });
});

describe("S5-3: a rounded diameter can land on another standard size", () => {
  it("counts from the tables and the printed phrase", () => {
    const has = (by: string) => ROUNDS_FROM.filter((x) => x.from.some((f) => f.by === by));
    const mm = has("0.01 mm").length, inch = has("0.001 in").length;
    console.log(`S5-3: tabled nominals that another nominal lands on: ${mm} for 0.01 mm, ${inch} for 0.001 in (reviewer counted 20 and 58). Here the list of nominals includes the counterbore diameters and the drills of every series; ${mm - ROUNDS_FROM.filter((x) => x.from.some((f) => f.by === "0.01 mm" && Math.abs(f.diameter - x.diameter) > 0.0015)).length} and ${inch - ROUNDS_FROM.filter((x) => x.from.some((f) => f.by === "0.001 in" && Math.abs(f.diameter - x.diameter) > 0.0015)).length} of them are pairs already inside one window.`);
    expect(mm).toBe(25); expect(inch).toBe(54);
    const k = countKeyOf({ ...BASE, diameter: 3.8 });
    const s = sizeOf(k); expect(s).not.toBeNull();
    expect(s!.roundsFrom).toEqual(expect.arrayContaining([{ name: "#25 drill (3.7973 mm)", by: "0.01 mm" }]));
    expect(formatCountKey(k)).toMatch(/also where a #25 drill \(3\.7973 mm\) lands when typed to two decimals in mm/);
    const inchKey = ROUNDS_FROM.find((x) => x.from.some((f) => f.by === "0.001 in"))!;
    expect(formatCountKey(countKeyOf({ ...BASE, diameter: inchKey.diameter }))).toMatch(/three decimals in inches/);
  });
  it("the key stays literal: the diameter and the name are those of the observed size, not of the other one", () => {
    const k = sizeOf(countKeyOf({ ...BASE, diameter: 3.8 }))!; expect(k.diameter).toBe(3.8);
  });
});

describe("S5-4: the note names, it does not confirm", () => {
  const key = (d: number, note: string) => identifyHole({ ...BASE, diameter: d, threadNote: note });
  it("tap drill, unsettled and settled", () => {
    const a = key(5.0, "M6"), t = formatCountKey(a.countKey);
    expect(t).toMatch(/the note names M6x1; this diameter is its tap drill/);
    const k = sizeOf(a.countKey)!; expect(k.noted).toEqual({ key: "thread-internal/M/M6x1", role: "tap-drill", settled: a.noteStatus!.verdict === "settled" });
    expect(t.includes(", settled")).toBe(k.noted!.settled);
    expect(t).not.toMatch(/confirm/i);
  });
  it("an unsettled tap drill never prints settled", () => {
    const a = key(5.1054, "1/4-20 TAP & 3/8 REAM"), k = sizeOf(a.countKey)!;
    expect(k.noted!.settled).toBe(false); expect(formatCountKey(a.countKey)).not.toMatch(/settled|confirm/i);
    expect(a.noteStatus!.text).toMatch(/second operation/i);
  });
  it("major and minor diameters", () => {
    expect(formatCountKey(key(6.35, "1/4-20").countKey)).toMatch(/the note names 1\/4-20; the hole is modelled at the thread's major diameter, so the drilled size is not shown/);
    const m = sizeOf(key(4.9175, "M6").countKey)!; expect(m.noted!.role).toBe("minor-diameter"); expect(m.noted!.settled).toBe(false);
  });
  it("a near verdict sets nothing; the word confirms never appears", () => {
    const a = key(5.04, "M6"); expect(["near", "conflict"]).toContain(a.noteStatus!.verdict);
    const k = a.countKey; if (k.kind === "size") expect(k.noted).toBeUndefined();
    for (const [d, n] of [[5.0, "M6"], [5.1054, "1/4-20"], [6.6, "M6 SHCS"], [6.8, "M8x1.25"], [5.04, "M6"]] as const) expect(formatCountKey(key(d, n).countKey)).not.toMatch(/confirm/i);
  });
});

describe("S5-5: the note reader, one family at a time", () => {
  type R = ReturnType<typeof readThreadNote>;
  const thread = (n: string) => { const r = readThreadNote(n); return r.kind === "thread" ? r : null; };
  const des = (n: string) => thread(n)?.thread.designation ?? readThreadNote(n).kind;
  it("a. nuts and inserts are hardware, never a tapped hole", () => {
    for (const n of ["M6 WELD NUT", "M8 WELD NUT", "M6 CLINCH NUT", "M6 RIVET NUT", "M6 RIVNUT", "M6 NUTSERT", "M6 CAGE NUT", "M6 T-NUT", "M6 PEM", "M6 PEM NUT", "1/4-20 PEM", "10-32 CAGE NUT", "3/8 RIVET NUT", "M5 NUT"]) {
      const r: R = readThreadNote(n); expect(r.kind, n).toBe("other-feature"); if (r.kind === "other-feature") expect(r.what, n).toBe("hardware");
    }
    expect(identifyHole({ ...BASE, diameter: 5.0, threadNote: "M6 WELD NUT" }).noteStatus!.verdict).not.toBe("settled");
    expect(identifyHole({ ...BASE, diameter: 6.8, threadNote: "M8 WELD NUT" }).noteStatus!.verdict).not.toBe("settled");
  });
  it("b. a stated thread with a countersink or counterbore after it is a thread plus a second feature", () => {
    const a = thread("M8x1.25 ⌵ Ø9 x 90°")!, b = thread("7/16-14 UNC-2B ⌵ Ø.50 X 90°")!;
    expect(a.thread.designation).toBe("M8x1.25"); expect(a.secondFeature).toBe("countersink");
    expect(b.thread.designation).toBe("7/16-14"); expect(b.secondFeature).toBe("countersink");
    expect(thread("M8x1.25 CBORE Ø14")!.secondFeature).toBe("counterbore");
    expect(thread("1/4-20 TAP CSK")!.secondFeature).toBe("countersink");
    expect(des("M6 THD ⌵ Ø7 x 90°")).toBe("M6x1");
  });
  it("b. a bare size with a countersink for a screw head stays screw clearance", () => {
    for (const n of ["M8 ⌵ Ø9 x 90°", "M8 CSK FOR FHCS", "M6 CSK FOR FHCS", "1/4 CSK FOR FHCS"]) expect(readThreadNote(n).kind, n).toBe("screw-clearance");
  });
  it("c. left-hand anywhere after the designation", () => {
    for (const n of ["1/4-20 UNC-2B, LEFT HAND", "1/4-20 L.H.", "1/4-20 LEFT-HAND", "1/4-20 UNC-2B LH", "1/4-20 TAP LH THRU", "M8x1.25 LEFT HAND"]) expect(thread(n)?.leftHand, n).toBe(true);
    for (const n of ["1/4-20 UNC-2B", "1/4-20 TAP THRU", "M8x1.25 RIGHT HAND"]) expect(thread(n)?.leftHand ?? false, n).toBe(false);
  });
  it("d. a quantity is never part of a size", () => {
    for (const n of ["(3) 1/4-20 TAP .50 DP", "(3) 1/4-20 TAP", "3X 1/4-20", "3 X 1/4-20", "1/4-20 TAP 3 PLACES", "1/4-20 TAP 3 PLCS", "1/4-20 TAP 3 HOLES", "1/4-20 TAP 3 HOLES TYP"]) {
      const t = thread(n); expect(t?.thread.designation, n).toBe("1/4-20"); if (!n.includes("TYP")) expect(t?.quantity, n).toBe(3);
    }
    expect(thread("1/4-20 TAP TYP")?.thread.designation).toBe("1/4-20");
    expect(thread("(3) 1/4-20 TAP .50 DP")!.quantity).toBe(3);
  });
  it("e. two operations: the thread is read, a flag says a second feature was not, and the note does not settle on its own", () => {
    const t = thread("1/4-20 TAP & 3/8 REAM")!; expect(t.thread.designation).toBe("1/4-20"); expect(t.unreadSecondFeature).toBe(true);
    expect(thread("1/4-20 TAP")!.unreadSecondFeature ?? false).toBe(false);
    const a = identifyHole({ ...BASE, diameter: 5.1054, threadNote: "1/4-20 TAP & 3/8 REAM" });
    expect(a.noteStatus!.verdict).not.toBe("settled"); expect(a.noteStatus!.text).toMatch(/not read/);
  });
  it("twenty more strings in the same families, ten of them not threads", () => {
    const threads: [string, string][] = [
      ["(4) 5/16-18 TAP", "5/16-18"], ["2X M10x1.5 THRU", "M10x1.5"], ["M12x1.75 TAP 4 PLCS", "M12x1.75"], ["3/8-16 UNC-2B CBORE Ø.75", "3/8-16"],
      ["M5x0.8 ⌵ Ø10 x 90°", "M5x0.8"], ["#8-32 UNC-2B LEFT HAND", "#8-32"], ["1/2-20 UNF-3B 2 HOLES", "1/2-20"], ["M6 THD 5X", "M6x1"], ["3 X M4x0.7 TAP", "M4x0.7"],
      ["1/4-28 UNF-2B & 3/8 REAM", "1/4-28"],
    ];
    for (const [n, d] of threads) expect(des(n), n).toBe(d);
    const notThreads = ["M10 WELD NUT", "M10 CLINCH NUT", "5/16 RIVNUT", "M6 NUTSERT", "M8 CAGE NUT", "1/4-20 T-NUT", "M5 PEM", "M10 DOWEL", "M8 WASHER", "M6 CSK FOR FHCS"];
    for (const n of notThreads) expect(readThreadNote(n).kind === "thread", n).toBe(false);
  });
});

describe("S5-7: ISO 273 M1.8 is corrected", () => {
  it("2.0 / 2.1 / 2.2 and the three dispute records resolved with a basis", () => {
    const row = CLEARANCE_TABLE.rows.filter((r: any) => r.key === "M1.8" || r.screw === "M1.8" || r.label === "M1.8");
    expect(row.length).toBe(1); console.log(JSON.stringify(row[0]));
    const c = CORRECTIONS().filter((x) => x.id.startsWith("iso273/M1.8/"));
    expect(c.map((x) => x.resolved!.now).sort()).toEqual([2.0, 2.1, 2.2]); expect(c.map((x) => x.resolved!.was).sort()).toEqual([1.9, 2.0, 2.1]);
    for (const x of c) { expect(x.resolved!.basis).toMatch(/two independent lists/); expect(x.resolved!.basis).toMatch(/ISO 273 itself was not read/); }
    expect(CORRECTIONS().length).toBe(8);
  });
});

describe("S5-8: counterbores are roles", () => {
  it("a counterbore for an M6 socket head cap screw at 11.0 mm; a disputed cell keeps both values and says so", () => {
    const k = sizeOf(countKeyOf({ ...BASE, diameter: 11.0 }))!;
    expect(k.roles.some((r) => r.key === "counterbore/socket-head/M6" && /counterbore for an M6 socket head cap screw/.test(r.label))).toBe(true);
    const five = [countKeyOf({ ...BASE, diameter: 9.5 }), countKeyOf({ ...BASE, diameter: 10.0 })].map(sizeOf);
    for (const f of five) { expect(f).not.toBeNull(); expect(f!.roles.find((r) => r.key === "counterbore/socket-head/M5")?.disputed).toBe(true); }
    expect(formatCountKey(countKeyOf({ ...BASE, diameter: 9.5 }))).toMatch(/disputed/);
    expect(() => describeKey("counterbore/socket-head/M6")).not.toThrow();
  });
});
