// snapfit.strainForProfile: strain of a cantilever from its measured profile (package 105, RC5).
// Hand values: the classical geometry factors of Bayer's guide, derived in closed form, and the reviewer's three
// tapered arms (L 12, 2 -> 1 and 2 -> 1.5; L 14, 2 -> 1.2; y 1.2 mm), which a 200,000-step midpoint integration gives
// as 1.53%, 2.02% and 1.27%.
import { describe, expect, it } from "vitest";
import { strainForProfile, type ProfileStation } from "../src/eng/snapfit";
import { runCalc } from "../src/eng/catalog";

const linear = (L: number, t0: number, t1: number, b0: number, b1: number, n = 9): ProfileStation[] =>
  Array.from({ length: n }, (_, k) => ({ s: (L * k) / (n - 1), t: t0 + ((t1 - t0) * k) / (n - 1), b: b0 + ((b1 - b0) * k) / (n - 1) }));

/** Midpoint rule with many steps, for comparison only. */
function numeric(L: number, t: (x: number) => number, b: (x: number) => number, y: number, n = 200_000) {
  let J = 0;
  const h = L / n;
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * h;
    J += ((L - x) ** 2 / (b(x) * t(x) ** 3)) * h;
  }
  const FoverE = y / (12 * J);
  let max = 0, at = 0;
  for (let i = 0; i <= 20000; i++) {
    const x = (L * i) / 20000;
    const e = (6 * FoverE * (L - x)) / (b(x) * t(x) ** 2);
    if (e > max) [max, at] = [e, x];
  }
  return { root: (6 * FoverE * L) / (b(0) * t(0) ** 2), max, at };
}

describe("strainForProfile", () => {
  it("constant section: eps = 1.5 t y / L^2 and C = 2/3", () => {
    const r = strainForProfile(linear(12, 1.5, 1.5, 8, 8), 1.2);
    expect(r.strainRoot).toBeCloseTo((1.5 * 1.5 * 1.2) / 144, 14);
    expect(r.C).toBeCloseTo(2 / 3, 13);
    expect(r.strainMax).toBe(r.strainRoot);
    expect(r.sMax).toBe(0);
  });
  it("thickness tapered to half: C = 4(4 ln 2 - 2.5)", () => {
    expect(strainForProfile(linear(12, 2, 1, 8, 8, 2), 1).C).toBeCloseTo(4 * (4 * Math.LN2 - 2.5), 12);
    expect(strainForProfile(linear(30, 3, 1.5, 5, 5, 9), 1).C).toBeCloseTo(4 * (4 * Math.LN2 - 2.5), 12);
  });
  it("width tapered to a quarter: C = (8/27)(1.5 + ln 4)", () => {
    expect(strainForProfile(linear(12, 2, 2, 8, 2, 2), 1).C).toBeCloseTo((8 / 27) * (1.5 + Math.log(4)), 12);
  });
  it("the reviewer's tapers: 1.53%, 2.02%, 1.27%", () => {
    const pct = (L: number, t0: number, t1: number) => Math.round(strainForProfile(linear(L, t0, t1, 8, 8), 1.2).strainRoot * 1e4) / 100;
    expect(pct(12, 2, 1)).toBe(1.53);
    expect(pct(12, 2, 1.5)).toBe(2.02);
    expect(pct(14, 2, 1.2)).toBe(1.27);
  });
  it("a taper to 0.3 has its largest strain away from the root, where the formula says", () => {
    // t = t0 (1 - 0.7 x/L): (L - x)/t^2 is largest where 1 - 0.7 x/L = 1.4 (L - x)/L, x = 4L/7.
    const r = strainForProfile(linear(12, 2, 0.6, 8, 8, 2), 1.2);
    expect(r.sMax).toBeCloseTo((4 * 12) / 7, 10);
    expect(r.strainMax).toBeGreaterThan(r.strainRoot * 1.15);
    const n = numeric(12, (x) => 2 - (1.4 * x) / 12, () => 8, 1.2);
    expect(r.strainMax / n.max - 1).toBeLessThan(1e-6);
    expect(Math.abs(r.strainRoot / n.root - 1)).toBeLessThan(1e-8);
  });
  it("agrees with numerical integration for random two-way tapers, including nearly-degenerate ones", () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    let worst = 0;
    for (let k = 0; k < 60; k++) {
      const L = 5 + 20 * rnd(), t0 = 0.5 + 2 * rnd(), b0 = 2 + 10 * rnd();
      const t1 = k % 5 === 0 ? t0 * (1 + 1e-9 * rnd()) : t0 * (0.2 + 1.6 * rnd());
      const b1 = [b0, b0 * (t1 / t0) * (1 + 1e-7 * rnd()), b0 * (1 + 1e-8 * rnd()), b0 * (0.2 + 1.6 * rnd())][k % 4];
      const e = strainForProfile([{ s: 0, t: t0, b: b0 }, { s: L, t: t1, b: b1 }], 1).strainRoot;
      const n = numeric(L, (x) => t0 + ((t1 - t0) * x) / L, (x) => b0 + ((b1 - b0) * x) / L, 1, 20000);
      worst = Math.max(worst, Math.abs(e / n.root - 1));
    }
    expect(worst).toBeLessThan(1e-7);
  });
  it("a measured 9-station profile with a kink is integrated segment by segment", () => {
    const st: ProfileStation[] = linear(16, 2, 2, 6, 6).map((p) => ({ ...p, t: p.s <= 8 ? 2 : 2 - (p.s - 8) * 0.1 }));
    const r = strainForProfile(st, 1);
    const n = numeric(16, (x) => (x <= 8 ? 2 : 2 - (x - 8) * 0.1), () => 6, 1);
    expect(Math.abs(r.strainRoot / n.root - 1)).toBeLessThan(1e-8);
  });
  it("rejects a profile that does not start at the root or is not increasing", () => {
    expect(() => strainForProfile([{ s: 1, t: 1, b: 1 }, { s: 2, t: 1, b: 1 }], 1)).toThrow(/root/);
    expect(() => strainForProfile([{ s: 0, t: 1, b: 1 }, { s: 0, t: 1, b: 1 }], 1)).toThrow(/increasing/);
    expect(() => strainForProfile([{ s: 0, t: 0, b: 1 }, { s: 1, t: 1, b: 1 }], 1)).toThrow(/positive/);
  });
  it("is in the catalog as snapfit.strainForProfile", () => {
    const r = runCalc("snapfit.strainForProfile", { stations: [{ s: 0, t: 2, b: 8 }, { s: 12, t: 1, b: 8 }], y: 1.2 });
    expect(r.results.C.unit).toBe("1");
    expect(r.results.C.value as number).toBeCloseTo(4 * (4 * Math.LN2 - 2.5), 10);
  });
});
