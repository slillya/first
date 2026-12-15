// Package 36, round 2, ruling RA11: every tolerance of the assembly analysis is a named constant in tolerances.ts with a
// row in THRESHOLDS; no other file of src/assembly/analysis holds a bare exponent literal. Kernel-free.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_CONTACT_TOL, THRESHOLDS, tolerancesFor } from "../src/assembly/analysis";

const DIR = join(__dirname, "../src/assembly/analysis");
const sources = readdirSync(DIR).filter((f) => f.endsWith(".ts"));
const code = (f: string) => readFileSync(join(DIR, f), "utf8");

describe("RA11: named thresholds", () => {
  it("no file but tolerances.ts holds a number written with an exponent", () => {
    for (const f of sources.filter((x) => x !== "tolerances.ts")) {
      const hits = code(f).match(/\b\d+(\.\d+)?e[-+]?\d+\b/gi) ?? [];
      expect(hits, f).toEqual([]);
    }
  });
  it("every exported constant of tolerances.ts has a row with a reason; the removed ones are gone", () => {
    const names = [...code("tolerances.ts").matchAll(/export const ([A-Z][A-Z0-9_]+) = /g)].map((m) => m[1]).filter((n) => n !== "THRESHOLDS");
    expect(names.length).toBeGreaterThan(10);
    for (const n of names) {
      const row = THRESHOLDS.find((r) => r.name === n);
      expect(row, n).toBeTruthy();
      expect(row!.reason.length, n).toBeGreaterThan(10);
    }
    for (const gone of ["GUIDE_GAP_SHARE", "MIN_INTERFERENCE_VOLUME", "MIN_CONTACT_AREA"]) expect(sources.some((f) => code(f).includes(gone)), gone).toBe(false);
  });
  it("the dependent limits derive from the contact tolerance", () => {
    expect(DEFAULT_CONTACT_TOL).toBe(1e-4);
    const t = tolerancesFor(1e-5);
    expect([t.contact, t.sizeOnSize, t.smallModel]).toEqual([1e-5, 2e-5, 1e-2]);
    expect(() => tolerancesFor(0)).toThrow();
  });
  it("the comment that claimed only pairs with something to say are kept is gone", () => {
    expect(code("analyze.ts")).not.toMatch(/only pairs with something to say/);
  });
});
