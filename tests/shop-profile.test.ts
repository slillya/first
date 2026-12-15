// The shop profile format (src/shop/profile.ts): the fixture, the broken variants, normalisation, the loader, and the rule that
// the owner's real profile is never in the repository.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { loadShopProfile, spindleFromProfile, validateShopProfile, type ProfileError } from "../src/shop/profile";
import { millingCut } from "../src/eng/cutting";

const ROOT = join(__dirname, "..");
const FIXTURE = join(ROOT, "tests", "fixtures", "shop-profile.example.json");
const base = (): any => JSON.parse(readFileSync(FIXTURE, "utf8"));
const errorsOf = (v: unknown, o?: { requireFictitious?: boolean }): ProfileError[] => {
  const r = validateShopProfile(v, o);
  return r.ok ? [] : r.errors;
};

describe("the fixture", () => {
  it("validates, is marked fictitious, and normalises every number to the object form", () => {
    const r = validateShopProfile(base(), { requireFictitious: true });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.profile.fictitious).toBe(true);
    expect(r.profile.spindle.ratedPowerKw).toEqual({ value: 2.2, basis: "assumed" });
    expect(r.profile.tools[1].diameterMm).toEqual({ value: 3, basis: "nameplate" });
    expect(r.profile.holdDown.effectiveVacuumKpa).toEqual({ value: 50, basis: "assumed" });
    expect(r.profile.tools).toHaveLength(3);
  });
  it("loads from the file, and spindleFromProfile feeds millingCut", () => {
    const r = loadShopProfile(FIXTURE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = spindleFromProfile(r.profile);
    expect(s).toEqual({ ratedPowerKw: 2.2, ratedSpeedRpm: 24000, efficiency: 0.8 });
    const m = millingCut({ D: 6, z: 2, n: 18000, fz: 0.03, ae: 6, ap: 2, kc: 1000, efficiency: 0.5, ...s });
    expect(m.powerAvailable).toBeCloseTo(1.65, 12);
    expect(m.spindlePowerNeeded).toBeCloseTo(0.27, 12);
  });
  it("accepts the object form with a date and keeps it", () => {
    const p = base();
    p.spindle.ratedSpeedRpm = { value: 24000, basis: "measured", on: "2026-03-01" };
    const r = validateShopProfile(p);
    expect(r.ok && r.profile.spindle.ratedSpeedRpm).toEqual({ value: 24000, basis: "measured", on: "2026-03-01" });
  });
  it("spindleFromProfile leaves efficiency out when the profile has none", () => {
    const p = base();
    delete p.spindle.efficiency;
    const r = validateShopProfile(p);
    expect(r.ok && spindleFromProfile(r.profile)).toEqual({ ratedPowerKw: 2.2, ratedSpeedRpm: 24000 });
  });
});

// [name, change to the fixture, expected path, a word of the expected rule]
type Case = [string, (p: any) => void, string, RegExp];
const cases: Case[] = [
  ["schema version missing", (p) => delete p.schemaVersion, "$.schemaVersion", /required/],
  ["schema version unknown", (p) => (p.schemaVersion = 2), "$.schemaVersion", /must be 1/],
  ["fictitious missing", (p) => delete p.fictitious, "$.fictitious", /required/],
  ["fictitious not a boolean", (p) => (p.fictitious = "yes"), "$.fictitious", /true or false/],
  ["unknown field at the top", (p) => (p.spindel = {}), "$.spindel", /unknown field/],
  ["unknown field in the spindle (typing mistake)", (p) => (p.spindle.efficency = 0.8), "$.spindle.efficency", /unknown field/],
  ["unknown field in a tool", (p) => (p.tools[0].diameter = 6), "$.tools[0].diameter", /unknown field/],
  ["unknown field in a measured value", (p) => (p.spindle.ratedPowerKw = { value: 2.2, basis: "measured", unit: "kW" }), "$.spindle.ratedPowerKw.unit", /unknown field/],
  ["rated power zero", (p) => (p.spindle.ratedPowerKw = 0), "$.spindle.ratedPowerKw", /greater than 0/],
  ["rated speed negative", (p) => (p.spindle.ratedSpeedRpm = -24000), "$.spindle.ratedSpeedRpm", /greater than 0/],
  ["minimum speed above rated speed", (p) => (p.spindle.minSpeedRpm = 30000), "$.spindle.minSpeedRpm", /must not exceed the rated speed/],
  ["efficiency above 1", (p) => (p.spindle.efficiency = 1.2), "$.spindle.efficiency", /at most 1/],
  ["travel z not a number", (p) => (p.travelsMm.z = "100"), "$.travelsMm.z", /number or an object/],
  ["travel y missing", (p) => delete p.travelsMm.y, "$.travelsMm.y", /required/],
  ["feed limit not finite", (p) => (p.limits.maxFeedMmMin = null), "$.limits.maxFeedMmMin", /number or an object/],
  ["collet maximum shank zero", (p) => (p.collet.maxShankMm = 0), "$.collet.maxShankMm", /greater than 0/],
  ["shank larger than the collet allows", (p) => (p.tools[0].shankMm = 8), "$.tools[0].shankMm", /collet's largest shank/],
  ["flute length above stick-out", (p) => (p.tools[0].fluteLengthMm = 40), "$.tools[0].fluteLengthMm", /must not exceed the stick-out/],
  ["duplicate tool id", (p) => (p.tools[1].id = "T1"), "$.tools[1].id", /must be unique/],
  ["empty tool id", (p) => (p.tools[0].id = ""), "$.tools[0].id", /non-empty/],
  ["fractional flute count", (p) => (p.tools[0].flutes = 2.5), "$.tools[0].flutes", /whole number/],
  ["zero flutes", (p) => (p.tools[0].flutes = 0), "$.tools[0].flutes", /whole number/],
  ["tool diameter negative", (p) => (p.tools[2].diameterMm = -3), "$.tools[2].diameterMm", /greater than 0/],
  ["tool diameter in object form with a bad value", (p) => (p.tools[1].diameterMm = { value: 0, basis: "nameplate" }), "$.tools[1].diameterMm.value", /greater than 0/],
  ["unknown tool type", (p) => (p.tools[0].type = "router"), "$.tools[0].type", /one of flat, ball, v/],
  ["unknown tool material", (p) => (p.tools[0].material = "steel"), "$.tools[0].material", /one of carbide, hss/],
  ["v tool without an angle", (p) => delete p.tools[2].angleDeg, "$.tools[2].angleDeg", /required/],
  ["v tool angle of 180 degrees", (p) => (p.tools[2].angleDeg = 180), "$.tools[2].angleDeg", /less than 180/],
  ["unknown basis", (p) => (p.spindle.ratedPowerKw = { value: 2.2, basis: "guessed" }), "$.spindle.ratedPowerKw.basis", /one of measured, nameplate, assumed/],
  ["value missing in object form", (p) => (p.spindle.ratedPowerKw = { basis: "measured" }), "$.spindle.ratedPowerKw.value", /required/],
  ["impossible date", (p) => (p.spindle.ratedPowerKw = { value: 2.2, basis: "measured", on: "2026-02-30" }), "$.spindle.ratedPowerKw.on", /YYYY-MM-DD/],
  ["vacuum without the effective vacuum", (p) => delete p.holdDown.effectiveVacuumKpa, "$.holdDown.effectiveVacuumKpa", /required/],
  ["unknown hold-down method", (p) => (p.holdDown.method = "glue"), "$.holdDown.method", /one of vacuum/],
  ["friction zero", (p) => (p.holdDown.friction = 0), "$.holdDown.friction", /greater than 0/],
  ["unknown controller dialect", (p) => (p.controller.dialect = "fanuc"), "$.controller.dialect", /one of grbl/],
  ["tools not a list", (p) => (p.tools = {}), "$.tools", /list of tools/],
  ["spindle missing", (p) => delete p.spindle, "$.spindle", /required/],
];

describe("broken variants each give exactly the expected error", () => {
  expect(cases.length).toBeGreaterThanOrEqual(20);
  for (const [name, change, path, rule] of cases) {
    it(name, () => {
      const p = base();
      change(p);
      const errs = errorsOf(p);
      expect(errs.map((e) => e.path)).toEqual([path]);
      expect(errs[0].rule).toMatch(rule);
    });
  }
  it("a value that is not an object at all", () => {
    for (const v of [null, 5, "x", [] as unknown[]]) expect(errorsOf(v)).toEqual([{ path: "$", rule: "must be an object" }]);
  });
  it("fictitious false is an error when the file is inside the repository, and not otherwise", () => {
    const p = base();
    p.fictitious = false;
    expect(errorsOf(p)).toEqual([]);
    const errs = errorsOf(p, { requireFictitious: true });
    expect(errs.map((e) => e.path)).toEqual(["$.fictitious"]);
    expect(errs[0].rule).toMatch(/inside the repository/);
  });
  it("several mistakes are all reported, each with its own path", () => {
    const p = base();
    p.spindle.minSpeedRpm = 99999;
    p.tools[0].fluteLengthMm = 99;
    p.tools[1].id = "T1";
    expect(errorsOf(p).map((e) => e.path).sort()).toEqual(["$.spindle.minSpeedRpm", "$.tools[0].fluteLengthMm", "$.tools[1].id"].sort());
  });
});

describe("loadShopProfile", () => {
  const dir = mkdtempSync(join(tmpdir(), "shop-"));
  it("reports a missing file and bad JSON with the path $", () => {
    const missing = loadShopProfile(join(dir, "nothing.json"));
    expect(!missing.ok && missing.errors[0].path).toBe("$");
    writeFileSync(join(dir, "bad.json"), "{ not json");
    const bad = loadShopProfile(join(dir, "bad.json"));
    expect(!bad.ok && bad.errors[0].rule).toMatch(/not valid JSON/);
  });
  it("accepts a non-fictitious profile outside the repository (the owner's real file)", () => {
    const p = base();
    p.fictitious = false;
    writeFileSync(join(dir, "real.json"), JSON.stringify(p));
    expect(loadShopProfile(join(dir, "real.json")).ok).toBe(true);
    // inside the repository the loader requires "fictitious": true (the rule itself is tested above on validateShopProfile)
    expect(loadShopProfile(FIXTURE).ok).toBe(true);
  });
});

describe("the owner's real profile is never in the repository", () => {
  const skip = new Set(["node_modules", ".git", "dist", "coverage", ".vite"]);
  const walk = (d: string, out: string[] = []): string[] => {
    for (const name of readdirSync(d)) {
      if (skip.has(name)) continue;
      const f = join(d, name);
      const s = statSync(f);
      if (s.isDirectory()) walk(f, out);
      else out.push(f);
    }
    return out;
  };
  let tracked: string[];
  try {
    tracked = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
  } catch {
    tracked = walk(ROOT).map((f) => relative(ROOT, f));
  }
  // this test file is named after the module it tests; it is source, not a profile
  const named = tracked.filter((f) => /shop-profile/i.test(f.split(/[\\/]/).pop() ?? "") && f !== "tests/shop-profile.test.ts");
  it("no file named shop-profile exists outside tests/fixtures", () => {
    const outside = named.filter((f) => !f.split(sep).join("/").startsWith("tests/fixtures/"));
    expect(outside).toEqual([]);
  });
  it("every shop-profile file in tests/fixtures says \"fictitious\": true", () => {
    expect(named.length).toBeGreaterThan(0);
    for (const f of named) {
      const j = JSON.parse(readFileSync(join(ROOT, f), "utf8"));
      expect(j.fictitious, f).toBe(true);
    }
  });
});
