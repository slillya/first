// The shop profile format (src/shop/profile.ts): the fixture, the broken variants, normalisation, the loader, and the rule that
// the owner's real profile is never in the repository.
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PROFILE_LIMITS, loadShopProfile, runoutOfTool, spindleFromProfile, validateShopProfile, type ProfileError } from "../src/shop/profile";
import { findCalc, runCalc } from "../src/eng/catalog";

const ROOT = join(__dirname, "..");
const FIXTURE = join(ROOT, "tests", "fixtures", "shop-profile.example.json");
const base = (): any => JSON.parse(readFileSync(FIXTURE, "utf8"));
const TODAY = "2026-06-01";
const errorsOf = (v: unknown, o?: { requireFictitious?: boolean }): ProfileError[] => {
  const r = validateShopProfile(v, { today: TODAY, ...o });
  return r.ok ? [] : r.errors;
};
const warningsOf = (v: unknown): ProfileError[] => validateShopProfile(v, { today: TODAY }).warnings;

describe("the fixture", () => {
  it("validates, is marked fictitious, and normalises every number to the object form", () => {
    const r = validateShopProfile(base(), { requireFictitious: true, today: TODAY });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings).toEqual([]);
    expect(r.profile.fictitious).toBe(true);
    expect(r.profile.spindle.ratedPowerKw).toEqual({ value: 2.2, basis: "assumed" });
    expect(r.profile.tools[1].diameterMm).toEqual({ value: 3, basis: "nameplate" });
    expect(r.profile.holdDown.effectiveVacuumKpa).toEqual({ value: 50, basis: "assumed" });
    expect(r.profile.tools).toHaveLength(3);
  });
  it("loads from the file, and spindleFromProfile feeds millingCut", () => {
    const r = loadShopProfile(FIXTURE, { today: TODAY });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = spindleFromProfile(r.profile);
    expect(s).toEqual({ args: { ratedPowerKw: 2.2, ratedSpeedRpm: 24000, minSpeedRpm: 6000, efficiency: 0.8 }, ratingBasis: "input" });
    const m = runCalc("cutting.millingCut", { D: 6, z: 2, n: 18000, fz: 0.03, ae: 6, ap: 2, kc: 1000, ...s.args });
    expect(m.results.powerAvailable.value).toBeCloseTo(1.65, 12);
    expect(m.results.spindlePowerNeeded.value).toBeCloseTo(0.27, 12);
  });
  it("accepts the object form with a date and keeps it", () => {
    const p = base();
    p.spindle.ratedSpeedRpm = { value: 24000, basis: "measured", on: "2026-03-01" };
    const r = validateShopProfile(p, { today: TODAY });
    expect(r.ok && r.profile.spindle.ratedSpeedRpm).toEqual({ value: 24000, basis: "measured", on: "2026-03-01" });
  });
  it("spindleFromProfile gives efficiency 1 for a shaft rating that has none", () => {
    const p = base();
    p.spindle.ratingBasis = "shaft";
    delete p.spindle.efficiency;
    const r = validateShopProfile(p, { today: TODAY });
    expect(r.ok && spindleFromProfile(r.profile)).toEqual({ args: { ratedPowerKw: 2.2, ratedSpeedRpm: 24000, minSpeedRpm: 6000, efficiency: 1 }, ratingBasis: "shaft" });
  });
});

// [name, change to the fixture, expected path, a word of the expected rule]
type Case = [string, (p: any) => void, string, RegExp];
const cases: Case[] = [
  ["schema version missing", (p) => delete p.schemaVersion, "$.schemaVersion", /required/],
  ["schema version unknown", (p) => (p.schemaVersion = 3), "$.schemaVersion", /must be 2/],
  ["fictitious missing", (p) => delete p.fictitious, "$.fictitious", /required/],
  ["fictitious not a boolean", (p) => (p.fictitious = "yes"), "$.fictitious", /true or false/],
  ["unknown field at the top", (p) => (p.spindel = {}), "$", /1 unknown field/],
  ["unknown field in the spindle (typing mistake)", (p) => (p.spindle.efficency = 0.8), "$.spindle", /1 unknown field/],
  ["unknown field in a tool", (p) => (p.tools[0].diameter = 6), "$.tools[0]", /1 unknown field/],
  ["unknown field in a measured value", (p) => (p.spindle.ratedPowerKw = { value: 2.2, basis: "measured", unit: "kW" }), "$.spindle.ratedPowerKw", /1 unknown field/],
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
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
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

// ---------------------------------------------------------------------------------------------------------------------
// The privacy rule against links and aliases. Every file is created at run time and removed in `finally`; the "inside" files
// live in a temporary directory tests/.tmp-shop-* (the file name does not contain "shop-profile").
describe("the privacy rule holds against links and aliases", () => {
  const real = (): string => JSON.stringify({ ...base(), fictitious: false });
  const inside = (ctx: { skip: () => void }, body: (insideDir: string, outsideDir: string, file: string) => void): void => {
    const insideDir = mkdtempSync(join(ROOT, "tests", ".tmp-shop-"));
    const outsideDir = mkdtempSync(join(tmpdir(), "shop-out-"));
    try {
      const file = join(insideDir, "real.json");
      writeFileSync(file, real());
      body(insideDir, outsideDir, file);
    } finally {
      rmSync(insideDir, { recursive: true, force: true });
      rmSync(outsideDir, { recursive: true, force: true });
    }
  };
  /** Make a link; where the platform refuses, report it and skip the test. */
  const linked = (ctx: { skip: () => void }, make: () => void): void => {
    try {
      make();
    } catch (e) {
      console.warn(`link test skipped: the platform refused to create the link (${(e as NodeJS.ErrnoException).code})`);
      ctx.skip();
    }
  };
  const refusedAsInside = (path: string): void => {
    const r = loadShopProfile(path, { today: TODAY });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.map((e) => e.path)).toEqual(["$.fictitious"]);
    expect(r.errors[0].rule).toMatch(/inside the repository/);
  };

  it("plain cases: absolute, relative, with .. and with double slashes are refused", (ctx) => {
    inside(ctx, (insideDir, _o, file) => {
      refusedAsInside(file);
      refusedAsInside(relative(process.cwd(), file));
      refusedAsInside(join(insideDir, "..", ".tmp-shop-nothing", "..", relative(join(insideDir, ".."), file)));
      refusedAsInside(file.replace(sep + "tests" + sep, sep + sep + "tests" + sep + sep));
    });
  });
  it("a non-fictitious file outside the repository, a single file, loads", (ctx) => {
    inside(ctx, (_i, outsideDir) => {
      const f = join(outsideDir, "owner.json");
      writeFileSync(f, real());
      expect(loadShopProfile(f, { today: TODAY }).ok).toBe(true);
    });
  });
  it("a symbolic link outside that points to a file inside is refused", (ctx) => {
    inside(ctx, (_i, outsideDir, file) => {
      const l = join(outsideDir, "link.json");
      linked(ctx, () => symlinkSync(file, l));
      refusedAsInside(l);
    });
  });
  it("a linked directory outside that points into the repository is refused", (ctx) => {
    inside(ctx, (insideDir, outsideDir) => {
      const l = join(outsideDir, "dirlink");
      linked(ctx, () => symlinkSync(insideDir, l, "dir"));
      refusedAsInside(join(l, "real.json"));
    });
  });
  it("a hard link outside to a file inside is refused: the file has a second name", (ctx) => {
    inside(ctx, (_i, outsideDir, file) => {
      const l = join(outsideDir, "hard.json");
      linked(ctx, () => linkSync(file, l));
      const r = loadShopProfile(l, { today: TODAY });
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.errors).toEqual([{ path: "$", rule: "the file has a second name; keep the real profile as a single file on the data drive" }]);
    });
  });
  it("the /proc/self/root detour is refused", (ctx) => {
    if (!existsSync("/proc/self/root")) {
      console.warn("link test skipped: no /proc/self/root on this platform");
      return ctx.skip();
    }
    inside(ctx, (_i, _o, file) => refusedAsInside("/proc/self/root" + file));
  });
  it("an alias of the repository root (a link to it) is refused", (ctx) => {
    inside(ctx, (insideDir, outsideDir) => {
      const alias = join(outsideDir, "alias");
      linked(ctx, () => symlinkSync(ROOT, alias, "dir"));
      refusedAsInside(join(alias, relative(ROOT, insideDir), "real.json"));
    });
  });
  it("a link inside the repository that points outside is refused: it is inside", (ctx) => {
    inside(ctx, (insideDir, outsideDir) => {
      const target = join(outsideDir, "owner.json");
      writeFileSync(target, real());
      const l = join(insideDir, "out.json");
      linked(ctx, () => symlinkSync(target, l));
      refusedAsInside(l);
    });
  });
  it("a hard link is allowed for a file marked fictitious", (ctx) => {
    inside(ctx, (insideDir, outsideDir) => {
      const f = join(insideDir, "fict.json");
      writeFileSync(f, JSON.stringify(base()));
      const l = join(outsideDir, "h.json");
      linked(ctx, () => linkSync(f, l));
      expect(loadShopProfile(l, { today: TODAY }).ok).toBe(true);
    });
  });
  it("nothing of the temporary directories remains", () => {
    expect(readdirSync(join(ROOT, "tests")).filter((n) => n.startsWith(".tmp-shop-"))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// An error or a warning never repeats what the file says.
describe("no message repeats the file's contents", () => {
  const M = "MARKER-QZX-";
  const texts = (errs: ProfileError[]): string[] => errs.map((e) => `${e.path} ${e.rule}`);
  it("invented marker strings in a key, a value, a tool id and around a syntax error never come back", () => {
    const all: string[] = [];
    const record = (r: ReturnType<typeof validateShopProfile>): void => {
      expect(r.ok).toBe(false);
      all.push(...texts(r.warnings), ...(r.ok ? [] : texts(r.errors)));
    };
    const a = base();
    a[M + "key"] = 1;
    a.spindle[M + "inner"] = 2;
    a.spindle.ratedPowerKw = { value: 2.2, basis: "measured", [M + "unit"]: "kW" };
    record(validateShopProfile(a, { today: TODAY }));
    const b = base();
    b.tools[0].type = M + "value";
    b.tools[1].diameterMm = M + "text";
    b.tools[2].id = M + "id";
    b.tools.push({ ...b.tools[0], id: M + "id" });
    record(validateShopProfile(b, { today: TODAY }));
    const c = base();
    c.tools[0].id = M + "id";
    c.tools[1].id = M + "id";
    c.collet.series = M + "series";
    c.holdDown.method = M + "method";
    c.controller.dialect = M + "dialect";
    c.spindle.ratingBasis = M + "basis";
    c.stock = [{ id: M + "s", material: M + "m", nominalThicknessMm: 18, actualThicknessMm: M + "t" }];
    record(validateShopProfile(c, { today: TODAY }));
    const d = base();
    d.spindle.ratedPowerKw = { value: 2200, basis: "measured", on: "2099-01-01" };
    d.tools[0].id = M + " bad id";
    record(validateShopProfile(d, { today: TODAY }));
    const dir = mkdtempSync(join(tmpdir(), `shop-${M}`));
    try {
      writeFileSync(join(dir, "syntax.json"), `{"${M}a": "${M}b",\n  ${M}broken }`);
      record(loadShopProfile(join(dir, "syntax.json")));
      record(loadShopProfile(join(dir, M + "missing.json")));
      record(loadShopProfile(dir)); // a directory: cannot be read
      writeFileSync(join(dir, "unreadable.json"), `{"${M}k": 1`);
      record(loadShopProfile(join(dir, "unreadable.json")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(all.length).toBeGreaterThan(10);
    for (const t of all) expect(t).not.toContain("QZX");
  });
  it("bad JSON: says it is not valid and where (line and column), without the engine's message", () => {
    const dir = mkdtempSync(join(tmpdir(), "shop-"));
    try {
      writeFileSync(join(dir, "bad.json"), '{\n  "a": 1,\n  oops }');
      const r = loadShopProfile(join(dir, "bad.json"));
      expect(!r.ok && r.errors).toEqual([{ path: "$", rule: "the file is not valid JSON (line 3, column 3)" }]);
      writeFileSync(join(dir, "empty.json"), "");
      const e = loadShopProfile(join(dir, "empty.json"));
      expect(!e.ok && e.errors).toEqual([{ path: "$", rule: "the file is not valid JSON (line 1, column 1)" }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("an unreadable file: the error code only", () => {
    const r = loadShopProfile(join(tmpdir(), "shop-no-such-dir-1", "x.json"));
    expect(!r.ok && r.errors).toEqual([{ path: "$", rule: "the file cannot be read (error code ENOENT)" }]);
  });
  it("unknown fields: the parent path and a count; duplicate ids: the positions", () => {
    const p = base();
    p.spindle.aaa = 1;
    p.spindle.bbb = 2;
    p.tools[1].id = "T1";
    const errs = errorsOf(p);
    expect(errs).toContainEqual({ path: "$.spindle", rule: expect.stringMatching(/^has 2 unknown fields/) });
    expect(errs).toContainEqual({ path: "$.tools[1].id", rule: "must be unique: tools[0] and tools[1] have the same id" });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Errors and warnings.
describe("errors and warnings, with the limits in one table", () => {
  const out = (change: (p: any) => void) => {
    const p = base();
    change(p);
    return { errors: errorsOf(p).map((e) => e.path), warnings: warningsOf(p).map((w) => w.path) };
  };
  it("the fixture has no warning and the table has the right shape", () => {
    expect(warningsOf(base())).toEqual([]);
    expect(PROFILE_LIMITS.length).toBeGreaterThan(25);
    for (const l of PROFILE_LIMITS) {
      expect(["error", "warning"]).toContain(l.level);
      expect(l.field && l.bound && l.reason).toBeTruthy();
    }
    expect(new Set(PROFILE_LIMITS.map((l) => l.key)).size).toBe(PROFILE_LIMITS.length);
  });

  // the seventeen profiles the independent review found wrongly accepted: [name, change, expected level, path]
  const seventeen: [string, (p: any) => void, "error" | "warning", string][] = [
    ["4 diameter 0.25 mm (inches typed as mm)", (p) => { p.tools[0].diameterMm = 0.25; p.tools[0].shankMm = 0.25; p.tools[0].fluteLengthMm = 0.875; p.tools[0].stickOutMm = 1.25; }, "warning", "$.tools[0].diameterMm"],
    ["5 travels 48 x 32 x 4 (inches)", (p) => (p.travelsMm = { x: 48, y: 32, z: 4 }), "warning", "$.travelsMm.x"],
    ["7 stick-out 300 mm, z travel 100", (p) => (p.tools[0].stickOutMm = 300), "warning", "$.tools[0].stickOutMm"],
    ["11 rated power 2200 (watts as kW)", (p) => (p.spindle.ratedPowerKw = 2200), "error", "$.spindle.ratedPowerKw"],
    ["12 rated speed 400, min 100 (hertz as rev/min)", (p) => { p.spindle.ratedSpeedRpm = 400; p.spindle.minSpeedRpm = 100; }, "error", "$.spindle.ratedSpeedRpm"],
    ["14 vacuum 500 kPa", (p) => (p.holdDown.effectiveVacuumKpa = 500), "error", "$.holdDown.effectiveVacuumKpa"],
    ["15 vacuum 60000 (Pa as kPa)", (p) => (p.holdDown.effectiveVacuumKpa = 60000), "error", "$.holdDown.effectiveVacuumKpa"],
    ["16 friction 40", (p) => (p.holdDown.friction = 40), "error", "$.holdDown.friction"],
    ["17 empty tool list", (p) => (p.tools = []), "warning", "$.tools"],
    ["18 diameter 30, flutes 400", (p) => { p.tools[0].diameterMm = 30; p.tools[0].flutes = 400; }, "error", "$.tools[0].flutes"],
    ["19 V angle 0.0001", (p) => (p.tools[2].angleDeg = 0.0001), "warning", "$.tools[2].angleDeg"],
    ["20 measured on 2099-01-01", (p) => (p.spindle.ratedPowerKw = { value: 2.2, basis: "measured", on: "2099-01-01" }), "error", "$.spindle.ratedPowerKw.on"],
    ["24 maximum feed 1e300", (p) => (p.limits.maxFeedMmMin = 1e300), "error", "$.limits.maxFeedMmMin"],
    ["25 screws with vacuum given", (p) => (p.holdDown.method = "screws"), "error", "$.holdDown.effectiveVacuumKpa"],
    ["26 tool id ' T1'", (p) => (p.tools[1].id = " T1"), "error", "$.tools[1].id"],
    ["33 tool id 'constructor'", (p) => (p.tools[0].id = "constructor"), "error", "$.tools[0].id"],
    ["35 minimum speed equal to rated", (p) => (p.spindle.minSpeedRpm = 24000), "error", "$.spindle.minSpeedRpm"],
  ];
  for (const [name, change, level, path] of seventeen) {
    it(`review case ${name}: ${level}`, () => {
      const o = out(change);
      expect(level === "error" ? o.errors : o.warnings).toContain(path);
      if (level === "warning") expect(o.errors).toEqual([]);
    });
  }
  it("case 18 also warns that the diameter is more than 4 times the shank", () => {
    expect(out((p) => { p.tools[0].diameterMm = 30; }).warnings).toContain("$.tools[0].diameterMm");
  });

  // [name, change, expected error path]
  const errorCases: [string, (p: any) => void, string][] = [
    ["friction below 0", (p) => (p.holdDown.friction = -0.1), "$.holdDown.friction"],
    ["friction above 2", (p) => (p.holdDown.friction = 2.1), "$.holdDown.friction"],
    ["vacuum above one atmosphere", (p) => (p.holdDown.effectiveVacuumKpa = 101.4), "$.holdDown.effectiveVacuumKpa"],
    ["rated power above 100 kW", (p) => (p.spindle.ratedPowerKw = 100.1), "$.spindle.ratedPowerKw"],
    ["rated speed below 1000", (p) => { p.spindle.ratedSpeedRpm = 999; p.spindle.minSpeedRpm = 500; }, "$.spindle.ratedSpeedRpm"],
    ["rated speed above 100000", (p) => (p.spindle.ratedSpeedRpm = 100001), "$.spindle.ratedSpeedRpm"],
    ["efficiency zero", (p) => (p.spindle.efficiency = 0), "$.spindle.efficiency"],
    ["feed above 200000", (p) => (p.limits.maxFeedMmMin = 200001), "$.limits.maxFeedMmMin"],
    ["flutes above 50", (p) => (p.tools[0].flutes = 51), "$.tools[0].flutes"],
    ["V angle 180", (p) => (p.tools[2].angleDeg = 180), "$.tools[2].angleDeg"],
    ["measured date in the future", (p) => (p.collet.maxShankMm = { value: 7, basis: "measured", on: "2026-06-02" }), "$.collet.maxShankMm.on"],
    ["tool id too long", (p) => (p.tools[0].id = "A".repeat(33)), "$.tools[0].id"],
    ["tool id 'prototype'", (p) => (p.tools[0].id = "prototype"), "$.tools[0].id"],
    ["tool id '__proto__'", (p) => (p.tools[0].id = "__proto__"), "$.tools[0].id"],
    ["tool id starting with a dot", (p) => (p.tools[0].id = ".T1"), "$.tools[0].id"],
    ["vacuum zones with a screw hold-down", (p) => { p.holdDown = { method: "screws" }; }, "$.table.vacuumZones"],
  ];
  for (const [name, change, path] of errorCases) it(`error: ${name}`, () => expect(out(change).errors).toContain(path));
  it("a measured date of today is allowed, a nameplate date in the future is not an error", () => {
    expect(out((p) => (p.collet.maxShankMm = { value: 7, basis: "measured", on: TODAY })).errors).toEqual([]);
    expect(out((p) => (p.collet.maxShankMm = { value: 7, basis: "nameplate", on: "2030-01-01" })).errors).toEqual([]);
  });

  const warnCases: [string, (p: any) => void, string][] = [
    ["tool diameter below 0.5", (p) => { p.tools[1].diameterMm = 0.4; }, "$.tools[1].diameterMm"],
    ["tool diameter above 40", (p) => { p.tools[0].diameterMm = 41; p.tools[0].shankMm = 7; }, "$.tools[0].diameterMm"],
    ["travel below 100", (p) => (p.travelsMm.y = 99), "$.travelsMm.y"],
    ["travel above 20000", (p) => (p.travelsMm.x = 20001), "$.travelsMm.x"],
    ["stick-out longer than the z travel", (p) => { p.travelsMm.z = 24; }, "$.tools[1].stickOutMm"],
    ["diameter more than 4 times the shank", (p) => { p.tools[2].diameterMm = 25; }, "$.tools[2].diameterMm"],
    ["rated power below 0.2 kW", (p) => (p.spindle.ratedPowerKw = 0.1), "$.spindle.ratedPowerKw"],
    ["rated power above 30 kW", (p) => (p.spindle.ratedPowerKw = 31), "$.spindle.ratedPowerKw"],
    ["rated speed below 6000", (p) => { p.spindle.ratedSpeedRpm = 5000; p.spindle.minSpeedRpm = 1000; }, "$.spindle.ratedSpeedRpm"],
    ["flutes above 6", (p) => (p.tools[0].flutes = 7), "$.tools[0].flutes"],
    ["V angle below 10", (p) => (p.tools[2].angleDeg = 9), "$.tools[2].angleDeg"],
    ["V angle above 150", (p) => (p.tools[2].angleDeg = 151), "$.tools[2].angleDeg"],
  ];
  for (const [name, change, path] of warnCases)
    it(`warning: ${name}`, () => {
      const o = out(change);
      expect(o.warnings).toContain(path);
      expect(o.errors).toEqual([]);
    });
  it("a warning does not make the profile fail, and failing results carry warnings too", () => {
    const p = base();
    p.tools = [];
    const r = validateShopProfile(p, { today: TODAY });
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual([{ path: "$.tools", rule: expect.any(String) }]);
    p.spindle.ratedPowerKw = 2200;
    const f = validateShopProfile(p, { today: TODAY });
    expect(f.ok).toBe(false);
    expect(f.warnings.map((w) => w.path)).toContain("$.tools");
  });
  it("the collet error and the flute-length error stay errors", () => {
    expect(out((p) => (p.tools[0].shankMm = 8)).errors).toEqual(["$.tools[0].shankMm"]);
    expect(out((p) => (p.tools[0].fluteLengthMm = 40)).errors).toEqual(["$.tools[0].fluteLengthMm"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Format version 2.
describe("format version 2", () => {
  const out = (change: (p: any) => void) => {
    const p = base();
    change(p);
    return errorsOf(p);
  };
  it("a version 1 file is refused with a sentence that says what to add", () => {
    const e = out((p) => { p.schemaVersion = 1; delete p.spindle.ratingBasis; });
    expect(e).toHaveLength(1);
    expect(e[0].path).toBe("$.schemaVersion");
    expect(e[0].rule).toMatch(/version 1.*spindle\.ratingBasis.*spindle\.efficiency.*schemaVersion to 2/);
  });
  it("ratingBasis is required and checked", () => {
    expect(out((p) => delete p.spindle.ratingBasis).map((e) => e.path)).toEqual(["$.spindle.ratingBasis"]);
    expect(out((p) => (p.spindle.ratingBasis = "output")).map((e) => e.path)).toEqual(["$.spindle.ratingBasis"]);
  });
  it("efficiency is required for input and unknown, optional for shaft", () => {
    for (const b of ["input", "unknown"]) expect(out((p) => { p.spindle.ratingBasis = b; delete p.spindle.efficiency; }).map((e) => e.path)).toEqual(["$.spindle.efficiency"]);
    expect(out((p) => { p.spindle.ratingBasis = "shaft"; delete p.spindle.efficiency; })).toEqual([]);
  });
  it("the curve: constant-power-above-base needs a base speed below the rated speed; the base speed needs that curve", () => {
    expect(out((p) => (p.spindle.curve = "constant-power-above-base")).map((e) => e.path)).toEqual(["$.spindle.baseSpeedRpm"]);
    expect(out((p) => { p.spindle.curve = "constant-power-above-base"; p.spindle.baseSpeedRpm = 24000; }).map((e) => e.path)).toEqual(["$.spindle.baseSpeedRpm"]);
    expect(out((p) => { p.spindle.curve = "constant-power-above-base"; p.spindle.baseSpeedRpm = 12000; })).toEqual([]);
    expect(out((p) => (p.spindle.baseSpeedRpm = 12000)).map((e) => e.path)).toEqual(["$.spindle.baseSpeedRpm"]);
    expect(out((p) => (p.spindle.curve = "flat")).map((e) => e.path)).toEqual(["$.spindle.curve"]);
    const r = validateShopProfile(base(), { today: TODAY });
    expect(r.ok && r.profile.spindle.curve).toBe("constant-torque");
  });
  const bad: [string, (p: any) => void, string][] = [
    ["collet clamp allowance negative", (p) => (p.collet.clampAllowanceMm = -1), "$.collet.clampAllowanceMm"],
    ["helix 61", (p) => (p.tools[0].helixDeg = 61), "$.tools[0].helixDeg"],
    ["helix -1", (p) => (p.tools[0].helixDeg = -1), "$.tools[0].helixDeg"],
    ["cut direction unknown", (p) => (p.tools[0].cutDirection = "sideways"), "$.tools[0].cutDirection"],
    ["core ratio zero", (p) => (p.tools[0].coreRatio = 0), "$.tools[0].coreRatio"],
    ["core ratio above 1", (p) => (p.tools[0].coreRatio = 1.5), "$.tools[0].coreRatio"],
    ["runout negative", (p) => (p.tools[0].runoutMm = -0.01), "$.tools[0].runoutMm"],
    ["corner radius negative", (p) => (p.tools[1].cornerRadiusMm = -1), "$.tools[1].cornerRadiusMm"],
    ["usable area zero", (p) => (p.table.usableAreaMm.x = 0), "$.table.usableAreaMm.x"],
    ["spoilboard without material", (p) => delete p.table.spoilboard.material, "$.table.spoilboard.material"],
    ["vacuum zone area missing", (p) => delete p.table.vacuumZones[0].areaMm2, "$.table.vacuumZones[0].areaMm2"],
    ["vacuum zone id duplicated", (p) => (p.table.vacuumZones[1].id = "Z1"), "$.table.vacuumZones[1].id"],
    ["table with an unknown field", (p) => (p.table.extra = 1), "$.table"],
    ["positioning accuracy zero", (p) => (p.machine.positioningAccuracyMm = 0), "$.machine.positioningAccuracyMm"],
    ["axis missing", (p) => delete p.machine.perAxis.z, "$.machine.perAxis.z"],
    ["axis acceleration missing", (p) => delete p.machine.perAxis.x.maxAccelMmS2, "$.machine.perAxis.x.maxAccelMmS2"],
    ["axis feed above 200000", (p) => (p.machine.perAxis.y.maxFeedMmMin = 300000), "$.machine.perAxis.y.maxFeedMmMin"],
    ["stock not a list", (p) => (p.stock = {}), "$.stock"],
    ["stock actual thickness missing", (p) => delete p.stock[0].actualThicknessMm, "$.stock[0].actualThicknessMm"],
    ["stock id empty", (p) => (p.stock[0].id = ""), "$.stock[0].id"],
    ["machine with an unknown field", (p) => (p.machine.speed = 1), "$.machine"],
  ];
  for (const [name, change, path] of bad) it(`broken: ${name}`, () => expect(out(change).map((e) => e.path)).toContain(path));
  it("the optional sections are kept in the normalised profile, and are optional", () => {
    const r = validateShopProfile(base(), { today: TODAY });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.profile.schemaVersion).toBe(2);
    expect(r.profile.collet.clampAllowanceMm).toEqual({ value: 5, basis: "assumed" });
    expect(r.profile.tools[0]).toMatchObject({ helixDeg: { value: 30 }, cutDirection: "up", coreRatio: { value: 0.5 }, runoutMm: { value: 0.02 } });
    expect(r.profile.table?.vacuumZones).toHaveLength(2);
    expect(r.profile.machine?.perAxis?.z.maxAccelMmS2.value).toBe(300);
    expect(r.profile.stock?.[0].actualThicknessMm).toEqual({ value: 17.6, basis: "measured", on: "2026-01-15" });
    const p = base();
    delete p.table;
    delete p.machine;
    delete p.stock;
    const s = validateShopProfile(p, { today: TODAY });
    expect(s.ok && s.profile.table).toBeUndefined();
  });
});

describe("spindleFromProfile and the cutting model", () => {
  const of = (change: (p: any) => void) => {
    const p = base();
    change(p);
    const r = validateShopProfile(p, { today: TODAY });
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    return { profile: r.profile, s: spindleFromProfile(r.profile) };
  };
  const cut = (args: Record<string, number>, n: number) => runCalc("cutting.millingCut", { D: 6, z: 2, n, fz: 0.03, ae: 6, ap: 2, kc: 1000, ...args }).results.powerAvailable.value;
  const constantPower = (p: any): void => {
    p.spindle.ratingBasis = "shaft";
    delete p.spindle.efficiency;
    p.spindle.curve = "constant-power-above-base";
    p.spindle.baseSpeedRpm = 12000;
  };
  it("a shaft rating without efficiency gives efficiency 1", () => {
    expect(of((p) => { p.spindle.ratingBasis = "shaft"; delete p.spindle.efficiency; }).s.args.efficiency).toBe(1);
    expect(of((p) => { p.spindle.ratingBasis = "shaft"; }).s.args.efficiency).toBe(0.8);
  });
  it("an unknown rating basis is taken as electrical input and says so", () => {
    expect(of((p) => (p.spindle.ratingBasis = "unknown")).s).toEqual({
      args: { ratedPowerKw: 2.2, ratedSpeedRpm: 24000, minSpeedRpm: 6000, efficiency: 0.8 }, ratingBasis: "unknown", assumed: "the rating is taken as electrical input",
    });
    expect(of((p) => (p.spindle.ratingBasis = "input")).s.assumed).toBeUndefined();
  });
  it("the args spread into cutting.millingCut: the fixture (constant torque)", () => {
    const { s } = of(() => {});
    expect(cut(s.args, 18000)).toBeCloseTo(1.65, 12);
    expect(cut(s.args, 24000)).toBeCloseTo(2.2, 12);
  });
  it("the args spread into cutting.millingCut: constant power above the base speed (base 12000, rated 24000, 2.2 kW)", () => {
    const { s } = of(constantPower);
    expect(s.args).toEqual({ ratedPowerKw: 2.2, ratedSpeedRpm: 24000, minSpeedRpm: 6000, efficiency: 1, baseSpeedRpm: 12000 });
    expect(s.note).toMatch(/base speed/);
    expect(cut(s.args, 18000)).toBeCloseTo(2.2, 12);
    expect(cut(s.args, 24000)).toBeCloseTo(2.2, 12);
    expect(cut(s.args, 9000)).toBeCloseTo(1.65, 12);
  });
  it("no key of args is unknown to the catalog entry, and the keys are exactly its argument names", () => {
    const names = Object.keys(findCalc("cutting.millingCut")!.args);
    for (const change of [() => {}, constantPower, (p: any) => (p.spindle.ratingBasis = "unknown")]) {
      const { s } = of(change);
      for (const k of Object.keys(s.args)) expect(names).toContain(k);
    }
  });
  it("runoutOfTool gives the runout under the argument name of cutting.peakToothForce", () => {
    const { profile } = of(() => {});
    const r = runoutOfTool(profile, "T1");
    expect(r).toEqual({ runoutMm: 0.02 });
    expect(Object.keys(r).every((k) => k in findCalc("cutting.peakToothForce")!.args)).toBe(true);
    const f = runCalc("cutting.peakToothForce", { fz: 0.05, ae: 3, D: 6, ap: 2, z: 2, kc: 1000, forceRatio: 0.4, ...r });
    expect(f.results.chipOfProminentTooth.value).toBeCloseTo(0.07, 12);
    expect(runoutOfTool(profile, "T2")).toEqual({});
    expect(() => runoutOfTool(profile, "nothing")).toThrow(/no tool/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Round 3: impossible values and contradictions (the reviewer's N1 to N24), as limits with a level.
describe("plausibility limits (second review)", () => {
  const out = (change: (p: any) => void) => {
    const p = base();
    change(p);
    return { errors: errorsOf(p), warnings: warningsOf(p) };
  };
  const has = (list: ProfileError[], path: string): boolean => list.some((e) => e.path === path);
  // [name, change, level, path]
  const cases: [string, (p: any) => void, "error" | "warning", string][] = [
    ["N1 corner radius above half the diameter", (p) => (p.tools[0].cornerRadiusMm = 10), "error", "$.tools[0].cornerRadiusMm"],
    ["N2 runout above 1 mm", (p) => (p.tools[0].runoutMm = 5), "error", "$.tools[0].runoutMm"],
    ["N2 runout above 0.1 mm", (p) => (p.tools[0].runoutMm = 0.2), "warning", "$.tools[0].runoutMm"],
    ["N3 minimum speed below 1000", (p) => (p.spindle.minSpeedRpm = 1), "warning", "$.spindle.minSpeedRpm"],
    ["N4 efficiency 1 with an input rating", (p) => (p.spindle.efficiency = 1), "warning", "$.spindle.efficiency"],
    ["N5 shaft rating with an efficiency", (p) => { p.spindle.ratingBasis = "shaft"; p.spindle.efficiency = 0.7; }, "warning", "$.spindle.efficiency"],
    ["N6 usable area beyond the travels by more than 10%", (p) => (p.table.usableAreaMm = { x: 1400, y: 700 }), "warning", "$.table.usableAreaMm.x"],
    ["N7 vacuum zone larger than the usable area", (p) => (p.table.vacuumZones[0].areaMm2 = 1e12), "warning", "$.table.vacuumZones[0].areaMm2"],
    ["N7 vacuum zones together larger than the usable area", (p) => (p.table.vacuumZones[1].areaMm2 = 500000), "warning", "$.table.vacuumZones"],
    ["N8 actual thickness far above nominal", (p) => (p.stock[0].actualThicknessMm = 180), "warning", "$.stock[0].actualThicknessMm"],
    ["N8 actual thickness far below nominal", (p) => (p.stock[0].actualThicknessMm = 8), "warning", "$.stock[0].actualThicknessMm"],
    ["N9 positioning accuracy above 10 mm", (p) => (p.machine.positioningAccuracyMm = 100), "error", "$.machine.positioningAccuracyMm"],
    ["N9 positioning accuracy above 1 mm", (p) => (p.machine.positioningAccuracyMm = 2), "warning", "$.machine.positioningAccuracyMm"],
    ["N11 plunge above the overall maximum feed", (p) => (p.limits.maxPlungeMmMin = 100000), "error", "$.limits.maxPlungeMmMin"],
    ["N12 acceleration above 50000", (p) => (p.limits.maxAccelMmS2 = 1e9), "warning", "$.limits.maxAccelMmS2"],
    ["N12 per-axis acceleration above 50000", (p) => (p.machine.perAxis.y.maxAccelMmS2 = 60000), "warning", "$.machine.perAxis.y.maxAccelMmS2"],
    ["N13 friction below 0.05", (p) => (p.holdDown.friction = 1e-9), "warning", "$.holdDown.friction"],
    ["N14 vacuum below 5 kPa", (p) => (p.holdDown.effectiveVacuumKpa = 0.001), "warning", "$.holdDown.effectiveVacuumKpa"],
    ["N15 clamp allowance above three shank diameters", (p) => (p.collet.clampAllowanceMm = 500), "warning", "$.collet.clampAllowanceMm"],
    ["N16 base speed below the minimum speed", (p) => { p.spindle.curve = "constant-power-above-base"; p.spindle.baseSpeedRpm = 5000; }, "warning", "$.spindle.baseSpeedRpm"],
    ["N16 base speed equal to the minimum speed", (p) => { p.spindle.curve = "constant-power-above-base"; p.spindle.baseSpeedRpm = 6000; }, "warning", "$.spindle.baseSpeedRpm"],
    ["N17 measured before 1990", (p) => (p.spindle.ratedPowerKw = { value: 2.2, basis: "measured", on: "1850-01-01" }), "error", "$.spindle.ratedPowerKw.on"],
    ["N19 helix above 45 (on a drill)", (p) => { p.tools[0].type = "drill"; p.tools[0].cutDirection = "up"; p.tools[0].helixDeg = 60; }, "warning", "$.tools[0].helixDeg"],
    ["N20 cut direction against the tool type (down on an upcut)", (p) => (p.tools[0].cutDirection = "down"), "error", "$.tools[0].cutDirection"],
    ["N21 spoilboard thicker than the z travel", (p) => (p.table.spoilboard.thicknessMm = 5000), "warning", "$.table.spoilboard.thicknessMm"],
    ["N22 core ratio below 0.1", (p) => (p.tools[0].coreRatio = 0.01), "warning", "$.tools[0].coreRatio"],
    ["N24 flute length below 0.2 mm", (p) => { p.tools[0].fluteLengthMm = 0.001; }, "warning", "$.tools[0].fluteLengthMm"],
    ["tool top speed below the spindle's minimum speed", (p) => (p.tools[1].maxSpeedRpm = 3000), "warning", "$.tools[1].maxSpeedRpm"],
  ];
  for (const [name, change, level, path] of cases)
    it(`${name}: ${level}`, () => {
      const o = out(change);
      expect(has(level === "error" ? o.errors : o.warnings, path)).toBe(true);
      if (level === "warning") expect(o.errors).toEqual([]);
    });
  it("N18 (a 0.3 mm tool) and N23 (duplicate stock ids) were already caught", () => {
    expect(out((p) => (p.tools[1].diameterMm = 0.3)).warnings.map((w) => w.path)).toContain("$.tools[1].diameterMm");
    expect(out((p) => p.stock.push({ ...p.stock[0] })).errors.map((e) => e.path)).toContain("$.stock[1].id");
  });
  it("a base speed at or above the rated speed stays an error", () => {
    for (const b of [24000, 30000]) expect(has(out((p) => { p.spindle.curve = "constant-power-above-base"; p.spindle.baseSpeedRpm = b; }).errors, "$.spindle.baseSpeedRpm")).toBe(true);
  });
  it("cut direction contradictions: type against direction, and direction against helix", () => {
    const dir = (type: string, cutDirection: string, helixDeg?: number) => out((p) => { p.tools[0].type = type; p.tools[0].cutDirection = cutDirection; if (helixDeg === undefined) delete p.tools[0].helixDeg; else p.tools[0].helixDeg = helixDeg; }).errors.map((e) => e.path);
    for (const [t, d] of [["upcut", "down"], ["upcut", "compression"], ["downcut", "up"], ["compression", "up"], ["compression", "straight"]] as const) expect(dir(t, d, 30), `${t}/${d}`).toEqual(["$.tools[0].cutDirection"]);
    for (const [t, d] of [["upcut", "up"], ["downcut", "down"], ["compression", "compression"], ["flat", "straight"], ["flat", "up"], ["ball", "down"]] as const) expect(dir(t, d, d === "straight" ? 0 : 30), `${t}/${d}`).toEqual([]);
    expect(dir("flat", "straight", 30)).toEqual([]);
    expect(dir("flat", "up", 0)).toEqual(["$.tools[0].cutDirection"]);
    expect(dir("flat", "up")).toEqual([]);
  });
  it("the table counts its errors and warnings and every limit has a level", () => {
    const e = PROFILE_LIMITS.filter((l) => l.level === "error").length;
    const w = PROFILE_LIMITS.filter((l) => l.level === "warning").length;
    expect(e).toBe(24);
    expect(w).toBe(35);
  });
  it("the fixture stays free of warnings", () => expect(warningsOf(base())).toEqual([]));
});

// ---------------------------------------------------------------------------------------------------------------------
// Round 5: an error is for a value that cannot be, or that contradicts another field beyond doubt; what a real shop could have is
// at most a warning. Every profile is the fictitious fixture with invented, non-round values.
describe("round 5: what a real shop can have is not refused", () => {
  const run = (change: (p: any) => void) => {
    const p = base();
    change(p);
    const r = validateShopProfile(p, { today: TODAY, requireFictitious: true });
    return { ok: r.ok, errors: r.ok ? [] : r.errors, warnings: r.warnings };
  };
  it("B1: an axis maximum above the cutting limit loads without a message (80 m/min rapids, 30 m/min cutting)", () => {
    const r = run((p) => {
      p.limits = { maxFeedMmMin: 29861, maxPlungeMmMin: 4219 };
      p.machine.perAxis.x.maxFeedMmMin = 81437;
      p.machine.perAxis.y.maxFeedMmMin = 79823;
      p.machine.perAxis.z.maxFeedMmMin = 24731;
    });
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual([]);
  });
  it("B1: the cutting limit above the x or y axis maximum is a warning that names both fields; a plunge limit above the z axis maximum too", () => {
    const x = run((p) => (p.machine.perAxis.x.maxFeedMmMin = 4873));
    expect(x.ok).toBe(true);
    expect(x.warnings).toEqual([{ path: "$.limits.maxFeedMmMin", rule: expect.stringMatching(/limits\.maxFeedMmMin.*machine\.perAxis\.x\.maxFeedMmMin/) }]);
    const y = run((p) => (p.machine.perAxis.y.maxFeedMmMin = 5129));
    expect(y.ok).toBe(true);
    expect(y.warnings).toEqual([{ path: "$.limits.maxFeedMmMin", rule: expect.stringMatching(/machine\.perAxis\.y\.maxFeedMmMin/) }]);
    const z = run((p) => (p.limits.maxPlungeMmMin = 2347));
    expect(z.ok).toBe(true);
    expect(z.warnings).toEqual([{ path: "$.limits.maxPlungeMmMin", rule: expect.stringMatching(/limits\.maxPlungeMmMin.*machine\.perAxis\.z\.maxFeedMmMin/) }]);
    // the z axis maximum does not bound the cutting feed, and the x axis maximum does not bound the plunge
    expect(run((p) => (p.machine.perAxis.z.maxFeedMmMin = 911)).warnings.map((w) => w.path)).toEqual(["$.limits.maxPlungeMmMin"]);
  });
  it("B2: a straight tool with a helix of up to 5 degrees loads without a message; above 5 it is a warning naming both fields", () => {
    const straight = (h: number) => run((p) => { p.tools[0].type = "flat"; p.tools[0].cutDirection = "straight"; p.tools[0].helixDeg = h; });
    for (const h of [3.7, 5]) {
      const r = straight(h);
      expect(r.ok, String(h)).toBe(true);
      expect(r.warnings, String(h)).toEqual([]);
    }
    const w = straight(7.9);
    expect(w.ok).toBe(true);
    expect(w.warnings).toEqual([{ path: "$.tools[0].cutDirection", rule: expect.stringMatching(/helixDeg.*cutDirection|cutDirection.*helixDeg/) }]);
  });
  it("B2: up, down or compression with a helix of 0 stays an error", () => {
    for (const [type, dir] of [["flat", "up"], ["flat", "down"], ["compression", "compression"]] as const) {
      const r = run((p) => { p.tools[0].type = type; p.tools[0].cutDirection = dir; p.tools[0].helixDeg = 0; });
      expect(r.errors.map((e) => e.path), `${type}/${dir}`).toEqual(["$.tools[0].cutDirection"]);
    }
  });
  it("B3: a vacuum zone larger than the usable area, and zones that add up to more, load with a warning that says what the area is", () => {
    const one = run((p) => (p.table.vacuumZones[0].areaMm2 = 1913417));
    expect(one.errors).toEqual([]);
    expect(one.ok).toBe(true);
    expect(one.warnings).toEqual([{ path: "$.table.vacuumZones[0].areaMm2", rule: expect.stringMatching(/can reach.*check the units/) }]);
    const sum = run((p) => { p.table.vacuumZones[0].areaMm2 = 412337; p.table.vacuumZones[1].areaMm2 = 398113; });
    expect(sum.errors).toEqual([]);
    expect(sum.ok).toBe(true);
    expect(sum.warnings).toEqual([{ path: "$.table.vacuumZones", rule: expect.stringMatching(/can reach.*check the units/) }]);
  });
  it("B5: a plunge rate equal to the cutting feed is accepted, a value just above it is an error", () => {
    const at = run((p) => { p.limits.maxFeedMmMin = 5437; p.limits.maxPlungeMmMin = 5437; });
    expect(at.errors).toEqual([]);
    expect(at.ok).toBe(true);
    const above = run((p) => { p.limits.maxFeedMmMin = 5437; p.limits.maxPlungeMmMin = 5437.5; });
    expect(above.errors.map((e) => e.path)).toEqual(["$.limits.maxPlungeMmMin"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Round 3: reading the file, and other checkouts.
describe("reading the file and other checkouts", () => {
  const tmp = (body: (dir: string) => void): void => {
    const dir = mkdtempSync(join(tmpdir(), "shop-rd-"));
    try {
      body(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  it("a leading byte-order mark is removed before parsing", () =>
    tmp((dir) => {
      const f = join(dir, "bom.json");
      writeFileSync(f, "\uFEFF" + JSON.stringify(base()));
      expect(loadShopProfile(f, { today: TODAY }).ok).toBe(true);
    }));
  it("a syntax error is reported by line and column, whatever the engine's message looks like, and never by content", () =>
    tmp((dir) => {
      const M = "ZQXMARK";
      const texts: [string, string][] = [
        [`{"schemaVersion":2, "owner": ${M}-1 }`, "line 1, column 30"],
        [`${M} Owner\n{}`, "line 1, column 1"],
        [`{"${M}": 1,}`, "line 1, column 15"],
        [`{"a":"${M}" "b":1}`, "line 1, column 16"],
        [`{"a":1}\n\n${M}`, "line 3, column 1"],
        [`{\n  "a": [1, 2,\n  ]\n}`, "line 3, column 3"],
        [`{"a": "x\ty"}`, "line 1, column 9"],
        [`{"a": 01}`, "line 1, column 8"],
        [`{"a": 1`, "line 1, column 8"],
        ["\uFEFF{\n\"a\": tru}", "line 2, column 6"],
        ["", "line 1, column 1"],
      ];
      for (const [i, [text, where]] of texts.entries()) {
        const f = join(dir, `t${i}.json`);
        writeFileSync(f, text);
        const r = loadShopProfile(f);
        expect(!r.ok && r.errors, text).toEqual([{ path: "$", rule: `the file is not valid JSON (${where})` }]);
      }
    }));
  it("a deeply nested file is handled (no crash)", () =>
    tmp((dir) => {
      const f = join(dir, "deep.json");
      writeFileSync(f, "[".repeat(200000) + "]".repeat(200000));
      expect(loadShopProfile(f).ok).toBe(false);
      writeFileSync(f, "[".repeat(200000));
      const r = loadShopProfile(f);
      expect(!r.ok && r.errors[0].rule).toMatch(/not valid JSON \(line 1, column 200001\)/);
    }));

  const real = (): string => JSON.stringify({ ...base(), fictitious: false });
  for (const kind of [".git directory", ".git file (a worktree)"])
    it(`a real profile inside another checkout (${kind}) is refused; the same file outside loads`, () =>
      tmp((dir) => {
        const checkout = join(dir, "second-clone");
        mkdirSync(join(checkout, "data"), { recursive: true });
        if (kind === ".git directory") mkdirSync(join(checkout, ".git"));
        else writeFileSync(join(checkout, ".git"), "gitdir: /nowhere/.git/worktrees/x\n");
        const inside = join(checkout, "data", "real.json");
        writeFileSync(inside, real());
        const r = loadShopProfile(inside, { today: TODAY });
        expect(r.ok).toBe(false);
        if (!r.ok) {
          expect(r.errors.map((e) => e.path)).toEqual(["$.fictitious"]);
          expect(r.errors[0].rule).toMatch(/outside any repository.*DezeignerV1 drive under owner\//);
        }
        const outside = join(dir, "owner.json");
        writeFileSync(outside, real());
        expect(loadShopProfile(outside, { today: TODAY }).ok).toBe(true);
        // a fictitious fixture inside the checkout loads
        writeFileSync(join(checkout, "data", "fict.json"), JSON.stringify(base()));
        expect(loadShopProfile(join(checkout, "data", "fict.json"), { today: TODAY }).ok).toBe(true);
      }));
  it("the fictitious fixture inside this repository loads", () => expect(loadShopProfile(FIXTURE, { today: TODAY }).ok).toBe(true));
});
