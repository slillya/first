// Shop profile: the description of one CNC router and its tools, as a JSON file (schema version 2).
// The owner's real profile lives on the owner's data drive and never in this repository; files inside the repository
// must carry "fictitious": true (loadShopProfile enforces it for any path inside the repository, also when the path
// reaches the repository through a link, an alias or a hard link).
// Every number may be written as a bare number (read as basis "assumed") or as { value, basis, on? }; the validator
// accepts both and returns the object form. Unknown fields are errors, so a typing mistake is not silently ignored.
// Two levels: an error is what cannot be true or is certainly a slip of units; a warning is what is possible but
// unlikely. The limits are all in PROFILE_LIMITS. No message repeats what the file says (a profile is private).
// This module only reads and validates; it holds no cutting data and makes no checks from geometry.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const SHOP_PROFILE_SCHEMA_VERSION = 2;

export type Basis = "measured" | "nameplate" | "assumed";
export interface Quantity {
  value: number;
  basis: Basis;
  /** Date of the measurement or reading, YYYY-MM-DD. */
  on?: string;
}
export type ToolType = "flat" | "ball" | "v" | "compression" | "upcut" | "downcut" | "drill";
export type ToolMaterial = "carbide" | "hss";
export type CutDirection = "up" | "down" | "compression" | "straight";
export type HoldDownMethod = "vacuum" | "screws" | "clamps" | "tape" | "tabs-only";
export type Dialect = "grbl" | "linuxcnc" | "mach3" | "mach4" | "other";
export type RatingBasis = "shaft" | "input" | "unknown";
export type SpindleCurve = "constant-torque" | "constant-power-above-base";

export interface ShopTool {
  id: string;
  type: ToolType;
  diameterMm: Quantity;
  flutes: Quantity;
  fluteLengthMm: Quantity;
  stickOutMm: Quantity;
  shankMm: Quantity;
  material: ToolMaterial;
  angleDeg?: Quantity;
  helixDeg?: Quantity;
  cutDirection?: CutDirection;
  coreRatio?: Quantity;
  runoutMm?: Quantity;
  cornerRadiusMm?: Quantity;
}
export interface AxisLimits {
  maxFeedMmMin: Quantity;
  maxAccelMmS2: Quantity;
}
export interface ShopProfile {
  schemaVersion: 2;
  fictitious: boolean;
  spindle: {
    ratedPowerKw: Quantity;
    ratedSpeedRpm: Quantity;
    minSpeedRpm: Quantity;
    /** Whether the rated power is the shaft output or the electrical input. */
    ratingBasis: RatingBasis;
    efficiency?: Quantity;
    curve: SpindleCurve;
    baseSpeedRpm?: Quantity;
  };
  collet: { series: string; maxShankMm: Quantity; clampAllowanceMm?: Quantity };
  travelsMm: { x: Quantity; y: Quantity; z: Quantity };
  limits: { maxFeedMmMin: Quantity; maxPlungeMmMin?: Quantity; maxAccelMmS2?: Quantity };
  tools: ShopTool[];
  holdDown: { method: HoldDownMethod; effectiveVacuumKpa?: Quantity; friction?: Quantity };
  controller: { dialect: Dialect };
  table?: {
    usableAreaMm?: { x: Quantity; y: Quantity };
    spoilboard?: { material: string; thicknessMm: Quantity };
    vacuumZones?: { id: string; areaMm2: Quantity }[];
  };
  machine?: {
    positioningAccuracyMm?: Quantity;
    perAxis?: { x: AxisLimits; y: AxisLimits; z: AxisLimits };
  };
  stock?: { id: string; material: string; nominalThicknessMm: Quantity; actualThicknessMm: Quantity }[];
}

export interface ProfileError {
  /** JSON path of the field, for example "$.tools[1].shankMm". */
  path: string;
  /** The rule that is broken, in words. Never quotes the file. */
  rule: string;
}
export type ProfileWarning = ProfileError;
export type ProfileResult =
  | { ok: true; profile: ShopProfile; warnings: ProfileWarning[] }
  | { ok: false; errors: ProfileError[]; warnings: ProfileWarning[] };

export interface ValidateOptions {
  /** Require "fictitious": true (any file inside the repository). */
  requireFictitious?: boolean;
  /** Today's date, YYYY-MM-DD, for the rule that a "measured" date is not in the future; default: the clock (UTC). */
  today?: string;
}

/** One limit of the format. level "error": cannot be true or certainly a slip of units; "warning": possible but unlikely.
 * A row with `above` or `below` is a numeric limit checked on the field (an error stops at the first row that fires);
 * a row without them is a rule that the validator checks by its own logic, listed here so that every limit is in one table. */
export interface ProfileLimit {
  key: string;
  field: string;
  bound: string;
  unit: string;
  level: "error" | "warning";
  reason: string;
  above?: number;
  below?: number;
}
export const PROFILE_LIMITS: readonly ProfileLimit[] = [
  // errors
  { key: "vacuum.max", field: "holdDown.effectiveVacuumKpa", bound: "above 101.325", unit: "kPa", level: "error", above: 101.325, reason: "a vacuum cannot exceed one atmosphere (pascal or millibar typed as kilopascal?)" },
  { key: "friction.min", field: "holdDown.friction", bound: "0 or below", unit: "", level: "error", reason: "a friction coefficient must be greater than 0" },
  { key: "friction.max", field: "holdDown.friction", bound: "above 2", unit: "", level: "error", above: 2, reason: "a friction coefficient above 2 is not a friction coefficient" },
  { key: "power.max", field: "spindle.ratedPowerKw", bound: "above 100", unit: "kW", level: "error", above: 100, reason: "a router spindle does not have this power (watts typed as kilowatts?)" },
  { key: "speed.min", field: "spindle.ratedSpeedRpm", bound: "below 1000", unit: "rev/min", level: "error", below: 1000, reason: "too slow for a router spindle (hertz typed as rev/min?)" },
  { key: "speed.max", field: "spindle.ratedSpeedRpm", bound: "above 100000", unit: "rev/min", level: "error", above: 100000, reason: "faster than any router spindle" },
  { key: "minspeed.rel", field: "spindle.minSpeedRpm", bound: "not below ratedSpeedRpm", unit: "rev/min", level: "error", reason: "the minimum speed must be below the rated speed" },
  { key: "base.rel", field: "spindle.baseSpeedRpm", bound: "not below ratedSpeedRpm", unit: "rev/min", level: "error", reason: "the base speed must be below the rated speed" },
  { key: "efficiency.range", field: "spindle.efficiency", bound: "outside (0, 1]", unit: "", level: "error", reason: "an efficiency is a fraction (percent typed as a fraction?)" },
  { key: "feed.max", field: "limits.maxFeedMmMin", bound: "above 200000", unit: "mm/min", level: "error", above: 200000, reason: "no router feeds this fast" },
  { key: "flutes.max", field: "tools[].flutes", bound: "above 50", unit: "", level: "error", above: 50, reason: "no router tool has this many flutes" },
  { key: "angle.range", field: "tools[].angleDeg", bound: "outside (0, 180)", unit: "deg", level: "error", reason: "a V angle is between 0 and 180 degrees, both excluded" },
  { key: "date.future", field: "any quantity with basis measured", bound: "date after today", unit: "", level: "error", reason: "a measurement cannot be dated in the future" },
  { key: "shank.collet", field: "tools[].shankMm", bound: "above collet.maxShankMm", unit: "mm", level: "error", reason: "the collet does not take this shank" },
  { key: "vacuum.method", field: "holdDown.effectiveVacuumKpa, table.vacuumZones", bound: "given when holdDown.method is not vacuum", unit: "", level: "error", reason: "vacuum fields belong to a vacuum hold-down" },
  { key: "id.pattern", field: "tools[].id", bound: "not ^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$, or __proto__, constructor, prototype", unit: "", level: "error", reason: "a tool id is a short plain name" },
  { key: "flute.stick", field: "tools[].fluteLengthMm", bound: "above stickOutMm", unit: "mm", level: "error", reason: "the flutes would be inside the collet" },
  // warnings
  { key: "diameter.min", field: "tools[].diameterMm", bound: "below 0.5", unit: "mm", level: "warning", below: 0.5, reason: "very small (inches typed as millimetres?)" },
  { key: "diameter.max", field: "tools[].diameterMm", bound: "above 40", unit: "mm", level: "warning", above: 40, reason: "very large for a router tool" },
  { key: "travel.min", field: "travelsMm.x, y, z", bound: "below 100", unit: "mm", level: "warning", below: 100, reason: "very short (inches typed as millimetres?)" },
  { key: "travel.max", field: "travelsMm.x, y, z", bound: "above 20000", unit: "mm", level: "warning", above: 20000, reason: "very long for a router" },
  { key: "stick.z", field: "tools[].stickOutMm", bound: "above travelsMm.z", unit: "mm", level: "warning", reason: "the stick-out is longer than the z travel" },
  { key: "diameter.shank", field: "tools[].diameterMm", bound: "above 4 times shankMm", unit: "", level: "warning", reason: "a cutter this much wider than its shank is unusual" },
  { key: "tools.empty", field: "tools", bound: "no tool", unit: "", level: "warning", reason: "the tool list is empty" },
  { key: "power.warn.min", field: "spindle.ratedPowerKw", bound: "below 0.2", unit: "kW", level: "warning", below: 0.2, reason: "very low for a router spindle" },
  { key: "power.warn.max", field: "spindle.ratedPowerKw", bound: "above 30", unit: "kW", level: "warning", above: 30, reason: "very high for a router spindle" },
  { key: "speed.warn.min", field: "spindle.ratedSpeedRpm", bound: "below 6000", unit: "rev/min", level: "warning", below: 6000, reason: "low for a router spindle" },
  { key: "flutes.warn", field: "tools[].flutes", bound: "above 6", unit: "", level: "warning", above: 6, reason: "many flutes for a router tool" },
  { key: "angle.warn.min", field: "tools[].angleDeg", bound: "below 10", unit: "deg", level: "warning", below: 10, reason: "a very sharp V angle" },
  { key: "angle.warn.max", field: "tools[].angleDeg", bound: "above 150", unit: "deg", level: "warning", above: 150, reason: "a very blunt V angle" },
];
const LIMIT = new Map(PROFILE_LIMITS.map((l) => [l.key, l]));

const BASES: Basis[] = ["measured", "nameplate", "assumed"];
const TOOL_TYPES: ToolType[] = ["flat", "ball", "v", "compression", "upcut", "downcut", "drill"];
const TOOL_MATERIALS: ToolMaterial[] = ["carbide", "hss"];
const CUT_DIRECTIONS: CutDirection[] = ["up", "down", "compression", "straight"];
const HOLD_DOWN: HoldDownMethod[] = ["vacuum", "screws", "clamps", "tape", "tabs-only"];
const DIALECTS: Dialect[] = ["grbl", "linuxcnc", "mach3", "mach4", "other"];
const RATING_BASES: RatingBasis[] = ["shaft", "input", "unknown"];
const CURVES: SpindleCurve[] = ["constant-torque", "constant-power-above-base"];
const TOOL_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
const FORBIDDEN_IDS = ["__proto__", "constructor", "prototype"];

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isRealDate = (s: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};

type NumberRule = "positive" | "fraction" | "whole" | "angle" | "nonneg" | "helix";
const RULE_TEXT: Record<NumberRule, string> = {
  positive: "must be a finite number greater than 0",
  fraction: "must be a finite number greater than 0 and at most 1",
  whole: "must be a whole number of at least 1",
  angle: "must be a finite number greater than 0 and less than 180 degrees",
  nonneg: "must be a finite number of at least 0",
  helix: "must be a finite number from 0 to 60 degrees",
};
const okNumber = (x: number, rule: NumberRule): boolean => {
  if (!Number.isFinite(x)) return false;
  switch (rule) {
    case "positive": return x > 0;
    case "fraction": return x > 0 && x <= 1;
    case "whole": return Number.isInteger(x) && x >= 1;
    case "angle": return x > 0 && x < 180;
    case "nonneg": return x >= 0;
    case "helix": return x >= 0 && x <= 60;
  }
};

class Checker {
  errors: ProfileError[] = [];
  warnings: ProfileWarning[] = [];
  constructor(readonly today: string) {}
  err(path: string, rule: string): void {
    this.errors.push({ path, rule });
  }

  /** Report a breach of the limit `key` at the level the table gives it; `text` replaces the table's wording. */
  breach(key: string, path: string, text?: string): void {
    const l = LIMIT.get(key);
    if (!l) throw new Error(`no such limit: ${key}`);
    const rule = text ?? `${l.bound}${l.unit ? " " + l.unit : ""}: ${l.reason}`;
    (l.level === "error" ? this.errors : this.warnings).push({ path, rule });
  }
  /** Apply the numeric rows `keys` to x; the first one that fires is reported. */
  range(keys: string[], path: string, x: number): void {
    for (const k of keys) {
      const l = LIMIT.get(k)!;
      if ((l.above !== undefined && x > l.above) || (l.below !== undefined && x < l.below)) return this.breach(k, path);
    }
  }

  /** The object at path, with unknown fields counted (never named: a key can be private); undefined when it is not an object. */
  object(v: unknown, path: string, known: string[]): Record<string, unknown> | undefined {
    if (!isRecord(v)) {
      this.err(path, "must be an object");
      return undefined;
    }
    const n = Object.keys(v).filter((k) => !known.includes(k)).length;
    if (n > 0) this.err(path, `has ${n} unknown field${n === 1 ? "" : "s"} (known fields: ${known.join(", ")})`);
    return v;
  }

  /** A required or optional sub-object. */
  sub(obj: Record<string, unknown>, key: string, path: string, known: string[], required: boolean): Record<string, unknown> | undefined {
    if (obj[key] === undefined) {
      if (required) this.err(`${path}.${key}`, "required field is missing");
      return undefined;
    }
    return this.object(obj[key], `${path}.${key}`, known);
  }

  /** A number or { value, basis, on? }, normalised to the object form. */
  quantity(obj: Record<string, unknown>, key: string, path: string, rule: NumberRule, required: boolean): Quantity | undefined {
    const p = `${path}.${key}`;
    const v = obj[key];
    if (v === undefined) {
      if (required) this.err(p, "required field is missing");
      return undefined;
    }
    let q: Quantity;
    if (typeof v === "number") q = { value: v, basis: "assumed" };
    else if (isRecord(v)) {
      const n = Object.keys(v).filter((k) => !["value", "basis", "on"].includes(k)).length;
      if (n > 0) this.err(p, `has ${n} unknown field${n === 1 ? "" : "s"} (a measured value has only value, basis and on)`);
      if (typeof v.value !== "number") {
        this.err(`${p}.value`, v.value === undefined ? "required field is missing" : "must be a number");
        return undefined;
      }
      if (typeof v.basis !== "string" || !BASES.includes(v.basis as Basis)) {
        this.err(`${p}.basis`, `must be one of ${BASES.join(", ")}`);
        return undefined;
      }
      q = { value: v.value, basis: v.basis as Basis };
      if (v.on !== undefined) {
        if (typeof v.on !== "string" || !isRealDate(v.on)) this.err(`${p}.on`, "must be a date written YYYY-MM-DD");
        else {
          q.on = v.on;
          if (q.basis === "measured" && v.on > this.today) this.breach("date.future", `${p}.on`);
        }
      }
    } else {
      this.err(p, "must be a number or an object { value, basis, on? }");
      return undefined;
    }
    if (!okNumber(q.value, rule)) {
      this.err(typeof v === "number" ? p : `${p}.value`, RULE_TEXT[rule]);
      return undefined;
    }
    return q;
  }

  choice<T extends string>(obj: Record<string, unknown>, key: string, path: string, allowed: readonly T[], required = true): T | undefined {
    const v = obj[key];
    if (v === undefined) {
      if (required) this.err(`${path}.${key}`, "required field is missing");
      return undefined;
    }
    if (typeof v !== "string" || !allowed.includes(v as T)) {
      this.err(`${path}.${key}`, `must be one of ${allowed.join(", ")}`);
      return undefined;
    }
    return v as T;
  }

  text(obj: Record<string, unknown>, key: string, path: string): string | undefined {
    const v = obj[key];
    if (v === undefined) return void this.err(`${path}.${key}`, "required field is missing");
    if (typeof v !== "string" || v.trim() === "") return void this.err(`${path}.${key}`, "must be a non-empty text");
    return v;
  }

  /** The items of an optional list of objects, each checked by `item`; ids must be unique (reported by position). */
  list(obj: Record<string, unknown>, key: string, path: string, item: (raw: unknown, p: string, i: number) => { id?: string } | undefined): { id?: string }[] | undefined {
    const v = obj[key];
    if (v === undefined) return undefined;
    const p = `${path}.${key}`;
    if (!Array.isArray(v)) return void this.err(p, "must be a list");
    const out: { id?: string }[] = [];
    const seen = new Map<string, number>();
    let ok = true;
    v.forEach((raw, i) => {
      const r = item(raw, `${p}[${i}]`, i);
      if (!r) return void (ok = false);
      if (r.id !== undefined) {
        if (seen.has(r.id)) {
          this.err(`${p}[${i}].id`, `must be unique: items ${seen.get(r.id)} and ${i} have the same id`);
          ok = false;
        } else seen.set(r.id, i);
      }
      out.push(r);
    });
    return ok ? out : undefined;
  }
}

const todayUtc = (): string => new Date().toISOString().slice(0, 10);

/** Check a parsed JSON value against the shop profile format; returns the profile in normalised form (with warnings) or every error found. */
export function validateShopProfile(value: unknown, options: ValidateOptions = {}): ProfileResult {
  const c = new Checker(options.today ?? todayUtc());
  const root = c.object(value, "$", ["schemaVersion", "fictitious", "spindle", "collet", "travelsMm", "limits", "tools", "holdDown", "controller", "table", "machine", "stock"]);
  if (!root) return { ok: false, errors: c.errors, warnings: c.warnings };

  if (root.schemaVersion === 1)
    return {
      ok: false,
      errors: [{ path: "$.schemaVersion", rule: `this is a version 1 file; version 2 needs spindle.ratingBasis ("shaft", "input" or "unknown": whether the rated power is shaft output or electrical input) and, for "input" and "unknown", spindle.efficiency; add them and set schemaVersion to ${SHOP_PROFILE_SCHEMA_VERSION}` }],
      warnings: [],
    };
  if (root.schemaVersion === undefined) c.err("$.schemaVersion", "required field is missing");
  else if (root.schemaVersion !== SHOP_PROFILE_SCHEMA_VERSION) c.err("$.schemaVersion", `must be ${SHOP_PROFILE_SCHEMA_VERSION}, the only version this reader knows`);

  if (root.fictitious === undefined) c.err("$.fictitious", "required field is missing");
  else if (typeof root.fictitious !== "boolean") c.err("$.fictitious", "must be true or false");
  else if (options.requireFictitious && root.fictitious !== true) c.err("$.fictitious", "must be true in any file inside the repository (the real profile stays on the owner's data drive)");

  // spindle
  const sp = root.spindle === undefined ? (c.err("$.spindle", "required field is missing"), undefined) : c.object(root.spindle, "$.spindle", ["ratedPowerKw", "ratedSpeedRpm", "minSpeedRpm", "ratingBasis", "efficiency", "curve", "baseSpeedRpm"]);
  let spindle: ShopProfile["spindle"] | undefined;
  if (sp) {
    const ratedPowerKw = c.quantity(sp, "ratedPowerKw", "$.spindle", "positive", true);
    const ratedSpeedRpm = c.quantity(sp, "ratedSpeedRpm", "$.spindle", "positive", true);
    const minSpeedRpm = c.quantity(sp, "minSpeedRpm", "$.spindle", "positive", true);
    const ratingBasis = c.choice(sp, "ratingBasis", "$.spindle", RATING_BASES);
    const efficiency = c.quantity(sp, "efficiency", "$.spindle", "fraction", ratingBasis === "input" || ratingBasis === "unknown");
    const curve = c.choice(sp, "curve", "$.spindle", CURVES, false) ?? "constant-torque";
    const baseSpeedRpm = c.quantity(sp, "baseSpeedRpm", "$.spindle", "positive", curve === "constant-power-above-base");
    if (baseSpeedRpm && curve !== "constant-power-above-base") c.err("$.spindle.baseSpeedRpm", 'is used only with the curve "constant-power-above-base"');
    if (ratedPowerKw) c.range(["power.max", "power.warn.max", "power.warn.min"], "$.spindle.ratedPowerKw", ratedPowerKw.value);
    if (ratedSpeedRpm) c.range(["speed.min", "speed.max", "speed.warn.min"], "$.spindle.ratedSpeedRpm", ratedSpeedRpm.value);
    if (minSpeedRpm && ratedSpeedRpm && minSpeedRpm.value >= ratedSpeedRpm.value) c.breach("minspeed.rel", "$.spindle.minSpeedRpm", "must not exceed the rated speed ratedSpeedRpm and must not be equal to it");
    if (baseSpeedRpm && ratedSpeedRpm && baseSpeedRpm.value >= ratedSpeedRpm.value) c.breach("base.rel", "$.spindle.baseSpeedRpm");
    if (ratedPowerKw && ratedSpeedRpm && minSpeedRpm && ratingBasis) spindle = { ratedPowerKw, ratedSpeedRpm, minSpeedRpm, ratingBasis, ...(efficiency ? { efficiency } : {}), curve, ...(baseSpeedRpm ? { baseSpeedRpm } : {}) };
  }

  // collet
  const co = root.collet === undefined ? (c.err("$.collet", "required field is missing"), undefined) : c.object(root.collet, "$.collet", ["series", "maxShankMm", "clampAllowanceMm"]);
  let collet: ShopProfile["collet"] | undefined;
  if (co) {
    let series: string | undefined;
    if (co.series === undefined) c.err("$.collet.series", "required field is missing");
    else if (typeof co.series !== "string" || co.series.trim() === "") c.err("$.collet.series", "must be a non-empty text");
    else series = co.series;
    const maxShankMm = c.quantity(co, "maxShankMm", "$.collet", "positive", true);
    const clampAllowanceMm = c.quantity(co, "clampAllowanceMm", "$.collet", "nonneg", false);
    if (series !== undefined && maxShankMm) collet = { series, maxShankMm, ...(clampAllowanceMm ? { clampAllowanceMm } : {}) };
  }

  // travels
  const tr = root.travelsMm === undefined ? (c.err("$.travelsMm", "required field is missing"), undefined) : c.object(root.travelsMm, "$.travelsMm", ["x", "y", "z"]);
  let travelsMm: ShopProfile["travelsMm"] | undefined;
  if (tr) {
    const x = c.quantity(tr, "x", "$.travelsMm", "positive", true);
    const y = c.quantity(tr, "y", "$.travelsMm", "positive", true);
    const z = c.quantity(tr, "z", "$.travelsMm", "positive", true);
    for (const [k, q] of [["x", x], ["y", y], ["z", z]] as const) if (q) c.range(["travel.min", "travel.max"], `$.travelsMm.${k}`, q.value);
    if (x && y && z) travelsMm = { x, y, z };
  }

  // limits
  const li = root.limits === undefined ? (c.err("$.limits", "required field is missing"), undefined) : c.object(root.limits, "$.limits", ["maxFeedMmMin", "maxPlungeMmMin", "maxAccelMmS2"]);
  let limits: ShopProfile["limits"] | undefined;
  if (li) {
    const maxFeedMmMin = c.quantity(li, "maxFeedMmMin", "$.limits", "positive", true);
    const maxPlungeMmMin = c.quantity(li, "maxPlungeMmMin", "$.limits", "positive", false);
    const maxAccelMmS2 = c.quantity(li, "maxAccelMmS2", "$.limits", "positive", false);
    if (maxFeedMmMin) c.range(["feed.max"], "$.limits.maxFeedMmMin", maxFeedMmMin.value);
    if (maxFeedMmMin) limits = { maxFeedMmMin, ...(maxPlungeMmMin ? { maxPlungeMmMin } : {}), ...(maxAccelMmS2 ? { maxAccelMmS2 } : {}) };
  }

  // tools
  const tools: ShopTool[] = [];
  let toolsOk = true;
  if (root.tools === undefined) {
    c.err("$.tools", "required field is missing");
    toolsOk = false;
  } else if (!Array.isArray(root.tools)) {
    c.err("$.tools", "must be a list of tools");
    toolsOk = false;
  } else {
    if (root.tools.length === 0) c.breach("tools.empty", "$.tools");
    const seen = new Map<string, number>();
    root.tools.forEach((raw, i) => {
      const p = `$.tools[${i}]`;
      const t = c.object(raw, p, ["id", "type", "diameterMm", "flutes", "fluteLengthMm", "stickOutMm", "shankMm", "material", "angleDeg", "helixDeg", "cutDirection", "coreRatio", "runoutMm", "cornerRadiusMm"]);
      if (!t) return void (toolsOk = false);
      const before = c.errors.length;
      let id: string | undefined;
      if (t.id === undefined) c.err(`${p}.id`, "required field is missing");
      else if (typeof t.id !== "string" || t.id.trim() === "") c.err(`${p}.id`, "must be a non-empty text");
      else if (!TOOL_ID.test(t.id) || FORBIDDEN_IDS.includes(t.id)) c.breach("id.pattern", `${p}.id`, "must be 1 to 32 letters, digits, underscore, dot or hyphen, starting with a letter or digit, and not __proto__, constructor or prototype");
      else if (seen.has(t.id)) c.err(`${p}.id`, `must be unique: tools[${seen.get(t.id)}] and tools[${i}] have the same id`);
      else {
        id = t.id;
        seen.set(t.id, i);
      }
      const type = c.choice(t, "type", p, TOOL_TYPES);
      const diameterMm = c.quantity(t, "diameterMm", p, "positive", true);
      const flutes = c.quantity(t, "flutes", p, "whole", true);
      const fluteLengthMm = c.quantity(t, "fluteLengthMm", p, "positive", true);
      const stickOutMm = c.quantity(t, "stickOutMm", p, "positive", true);
      const shankMm = c.quantity(t, "shankMm", p, "positive", true);
      const material = c.choice(t, "material", p, TOOL_MATERIALS);
      const angleDeg = c.quantity(t, "angleDeg", p, "angle", type === "v");
      const helixDeg = c.quantity(t, "helixDeg", p, "helix", false);
      const cutDirection = c.choice(t, "cutDirection", p, CUT_DIRECTIONS, false);
      const coreRatio = c.quantity(t, "coreRatio", p, "fraction", false);
      const runoutMm = c.quantity(t, "runoutMm", p, "nonneg", false);
      const cornerRadiusMm = c.quantity(t, "cornerRadiusMm", p, "nonneg", false);
      if (fluteLengthMm && stickOutMm && fluteLengthMm.value > stickOutMm.value) c.breach("flute.stick", `${p}.fluteLengthMm`, "must not exceed the stick-out stickOutMm");
      if (shankMm && collet && shankMm.value > collet.maxShankMm.value) c.breach("shank.collet", `${p}.shankMm`, "must not exceed the collet's largest shank collet.maxShankMm");
      if (diameterMm) c.range(["diameter.min", "diameter.max"], `${p}.diameterMm`, diameterMm.value);
      if (flutes) c.range(["flutes.max", "flutes.warn"], `${p}.flutes`, flutes.value);
      if (angleDeg) c.range(["angle.warn.min", "angle.warn.max"], `${p}.angleDeg`, angleDeg.value);
      if (stickOutMm && travelsMm && stickOutMm.value > travelsMm.z.value) c.breach("stick.z", `${p}.stickOutMm`);
      if (diameterMm && shankMm && diameterMm.value > 4 * shankMm.value) c.breach("diameter.shank", `${p}.diameterMm`);
      if (c.errors.length === before && id && type && diameterMm && flutes && fluteLengthMm && stickOutMm && shankMm && material)
        tools.push({
          id, type, diameterMm, flutes, fluteLengthMm, stickOutMm, shankMm, material,
          ...(angleDeg ? { angleDeg } : {}), ...(helixDeg ? { helixDeg } : {}), ...(cutDirection ? { cutDirection } : {}),
          ...(coreRatio ? { coreRatio } : {}), ...(runoutMm ? { runoutMm } : {}), ...(cornerRadiusMm ? { cornerRadiusMm } : {}),
        });
      else toolsOk = false;
    });
  }

  // hold-down
  const hd = root.holdDown === undefined ? (c.err("$.holdDown", "required field is missing"), undefined) : c.object(root.holdDown, "$.holdDown", ["method", "effectiveVacuumKpa", "friction"]);
  let holdDown: ShopProfile["holdDown"] | undefined;
  if (hd) {
    const method = c.choice(hd, "method", "$.holdDown", HOLD_DOWN);
    const effectiveVacuumKpa = c.quantity(hd, "effectiveVacuumKpa", "$.holdDown", "positive", method === "vacuum");
    const friction = c.quantity(hd, "friction", "$.holdDown", "positive", false);
    if (effectiveVacuumKpa) c.range(["vacuum.max"], "$.holdDown.effectiveVacuumKpa", effectiveVacuumKpa.value);
    if (friction) c.range(["friction.max"], "$.holdDown.friction", friction.value);
    if (method && method !== "vacuum" && hd.effectiveVacuumKpa !== undefined) c.breach("vacuum.method", "$.holdDown.effectiveVacuumKpa", "is a vacuum field and holdDown.method is not vacuum: remove it or change the method");
    if (method && (method !== "vacuum" || effectiveVacuumKpa)) holdDown = { method, ...(effectiveVacuumKpa ? { effectiveVacuumKpa } : {}), ...(friction ? { friction } : {}) };
  }

  // controller
  const ct = root.controller === undefined ? (c.err("$.controller", "required field is missing"), undefined) : c.object(root.controller, "$.controller", ["dialect"]);
  let controller: ShopProfile["controller"] | undefined;
  if (ct) {
    const dialect = c.choice(ct, "dialect", "$.controller", DIALECTS);
    if (dialect) controller = { dialect };
  }

  // table (optional)
  let table: ShopProfile["table"] | undefined;
  if (root.table !== undefined) {
    const tb = c.object(root.table, "$.table", ["usableAreaMm", "spoilboard", "vacuumZones"]);
    if (tb) {
      table = {};
      const ua = c.sub(tb, "usableAreaMm", "$.table", ["x", "y"], false);
      if (ua) {
        const x = c.quantity(ua, "x", "$.table.usableAreaMm", "positive", true);
        const y = c.quantity(ua, "y", "$.table.usableAreaMm", "positive", true);
        if (x && y) table.usableAreaMm = { x, y };
      }
      const sb = c.sub(tb, "spoilboard", "$.table", ["material", "thicknessMm"], false);
      if (sb) {
        const material = c.text(sb, "material", "$.table.spoilboard");
        const thicknessMm = c.quantity(sb, "thicknessMm", "$.table.spoilboard", "positive", true);
        if (material !== undefined && thicknessMm) table.spoilboard = { material, thicknessMm };
      }
      const zones = c.list(tb, "vacuumZones", "$.table", (raw, p) => {
        const z = c.object(raw, p, ["id", "areaMm2"]);
        if (!z) return undefined;
        const id = c.text(z, "id", p);
        const areaMm2 = c.quantity(z, "areaMm2", p, "positive", true);
        return id !== undefined && areaMm2 ? { id, areaMm2 } : undefined;
      });
      if (zones) table.vacuumZones = zones as { id: string; areaMm2: Quantity }[];
      if (tb.vacuumZones !== undefined && hd && hd.method !== undefined && hd.method !== "vacuum" && HOLD_DOWN.includes(hd.method as HoldDownMethod)) c.breach("vacuum.method", "$.table.vacuumZones", "is a vacuum field and holdDown.method is not vacuum: remove it or change the method");
    }
  }

  // machine (optional)
  let machine: ShopProfile["machine"] | undefined;
  if (root.machine !== undefined) {
    const m = c.object(root.machine, "$.machine", ["positioningAccuracyMm", "perAxis"]);
    if (m) {
      machine = {};
      const acc = c.quantity(m, "positioningAccuracyMm", "$.machine", "positive", false);
      if (acc) machine.positioningAccuracyMm = acc;
      const pa = c.sub(m, "perAxis", "$.machine", ["x", "y", "z"], false);
      if (pa) {
        const axes: Partial<Record<"x" | "y" | "z", AxisLimits>> = {};
        for (const k of ["x", "y", "z"] as const) {
          const ax = c.sub(pa, k, "$.machine.perAxis", ["maxFeedMmMin", "maxAccelMmS2"], true);
          if (!ax) continue;
          const f = c.quantity(ax, "maxFeedMmMin", `$.machine.perAxis.${k}`, "positive", true);
          const a = c.quantity(ax, "maxAccelMmS2", `$.machine.perAxis.${k}`, "positive", true);
          if (f) c.range(["feed.max"], `$.machine.perAxis.${k}.maxFeedMmMin`, f.value);
          if (f && a) axes[k] = { maxFeedMmMin: f, maxAccelMmS2: a };
        }
        if (axes.x && axes.y && axes.z) machine.perAxis = { x: axes.x, y: axes.y, z: axes.z };
      }
    }
  }

  // stock (optional)
  let stock: ShopProfile["stock"] | undefined;
  if (root.stock !== undefined) {
    const items = c.list(root, "stock", "$", (raw, p) => {
      const s = c.object(raw, p, ["id", "material", "nominalThicknessMm", "actualThicknessMm"]);
      if (!s) return undefined;
      const id = c.text(s, "id", p);
      const material = c.text(s, "material", p);
      const nominalThicknessMm = c.quantity(s, "nominalThicknessMm", p, "positive", true);
      const actualThicknessMm = c.quantity(s, "actualThicknessMm", p, "positive", true);
      return id !== undefined && material !== undefined && nominalThicknessMm && actualThicknessMm ? { id, material, nominalThicknessMm, actualThicknessMm } : undefined;
    });
    if (items) stock = items as NonNullable<ShopProfile["stock"]>;
  }

  if (c.errors.length > 0 || !spindle || !collet || !travelsMm || !limits || !toolsOk || !holdDown || !controller) {
    return { ok: false, errors: c.errors.length > 0 ? c.errors : [{ path: "$", rule: "the profile is incomplete" }], warnings: c.warnings };
  }
  return {
    ok: true,
    profile: {
      schemaVersion: 2, fictitious: root.fictitious === true, spindle, collet, travelsMm, limits, tools, holdDown, controller,
      ...(table ? { table } : {}), ...(machine ? { machine } : {}), ...(stock ? { stock } : {}),
    },
    warnings: c.warnings,
  };
}

const REPO_ROOT = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const FOLD_CASE = process.platform === "darwin" || process.platform === "win32";
const fold = (s: string): string => (FOLD_CASE ? s.toLowerCase() : s);
const realOf = (p: string): string | undefined => {
  try {
    return realpathSync(p);
  } catch {
    return undefined;
  }
};
const lies = (file: string, root: string): boolean => {
  const rel = relative(fold(root), fold(file));
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
};
/** A path counts as inside the repository if its textual form or its real path (links followed) lies under the repository root,
 * the root taken both textually and as its own real path. On darwin and win32 the letter case does not matter. */
export const insideRepository = (file: string): boolean => {
  const roots = [REPO_ROOT];
  const realRoot = realOf(REPO_ROOT);
  if (realRoot !== undefined && realRoot !== REPO_ROOT) roots.push(realRoot);
  const forms = [resolve(file)];
  const real = realOf(file);
  if (real !== undefined) forms.push(real);
  return forms.some((f) => roots.some((r) => lies(f, r)));
};

/** Line and column (1-based) of the character at `pos` in `text`. */
const lineColumn = (text: string, pos: number): { line: number; column: number } => {
  let line = 1;
  let last = -1;
  for (let i = text.indexOf("\n"); i !== -1 && i < pos; i = text.indexOf("\n", i + 1)) {
    line++;
    last = i;
  }
  return { line, column: pos - last };
};

/** Read a profile file and validate it. A file inside the repository must carry "fictitious": true; a profile that is not
 * marked fictitious must be a single file (no second hard link). No message repeats the file's path or contents. */
export function loadShopProfile(path: string, options: Pick<ValidateOptions, "today"> = {}): ProfileResult {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { ok: false, errors: [{ path: "$", rule: `the file cannot be read (error code ${typeof code === "string" ? code : "unknown"})` }], warnings: [] };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    const m = /position (\d+)/.exec((e as Error).message ?? "");
    const at = m ? lineColumn(text, Number(m[1])) : undefined;
    return { ok: false, errors: [{ path: "$", rule: `the file is not valid JSON${at ? ` (line ${at.line}, column ${at.column})` : ""}` }], warnings: [] };
  }
  if (!(isRecord(json) && json.fictitious === true)) {
    let links = 1;
    try {
      links = statSync(path).nlink;
    } catch {
      /* the file was read a moment ago; a failure here changes nothing */
    }
    if (links > 1) return { ok: false, errors: [{ path: "$", rule: "the file has a second name; keep the real profile as a single file on the data drive" }], warnings: [] };
  }
  return validateShopProfile(json, { requireFictitious: insideRepository(path), ...(options.today ? { today: options.today } : {}) });
}

export interface SpindleArguments {
  ratedPowerKw: number;
  ratedSpeedRpm: number;
  minSpeedRpm: number;
  efficiency: number;
  ratingBasis: RatingBasis;
  /** Set when the rating basis is "unknown": the rating is taken as electrical input. */
  assumed?: string;
  /** Set when the curve is constant power above the base speed: ratedSpeedRpm then holds the base speed. */
  note?: string;
}
/** The arguments the cutting functions need from the spindle. Efficiency is 1 for a "shaft" rating that gives none; for "unknown"
 * the rating is taken as electrical input (and says so). With the curve "constant-power-above-base", ratedSpeedRpm is the base speed,
 * the end of the constant-torque part of the curve, and note says so. Spread into millingCut. */
export function spindleFromProfile(profile: ShopProfile): SpindleArguments {
  const s = profile.spindle;
  const out: SpindleArguments = {
    ratedPowerKw: s.ratedPowerKw.value,
    ratedSpeedRpm: s.ratedSpeedRpm.value,
    minSpeedRpm: s.minSpeedRpm.value,
    efficiency: s.efficiency ? s.efficiency.value : 1,
    ratingBasis: s.ratingBasis,
  };
  if (s.ratingBasis === "unknown") out.assumed = "the rating is taken as electrical input";
  if (s.curve === "constant-power-above-base" && s.baseSpeedRpm) {
    out.ratedSpeedRpm = s.baseSpeedRpm.value;
    out.note = "ratedSpeedRpm is the base speed, the end of the constant-torque part of the curve; above it the spindle gives constant power";
  }
  return out;
}
