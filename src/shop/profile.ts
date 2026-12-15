// Shop profile: the description of one CNC router and its tools, as a JSON file (schema version 2).
// The owner's real profile lives on the owner's data drive and never in this repository; files inside the repository
// must carry "fictitious": true (loadShopProfile enforces it through the owner guard, src/owner/guard.ts, for any path inside
// this repository or any git working tree, also when the path reaches it through a link, an alias or a hard link).
// Every number may be written as a bare number (read as basis "assumed") or as { value, basis, on? }; the validator
// accepts both and returns the object form. Unknown fields are errors, so a typing mistake is not silently ignored.
// Two levels: an error is a value that cannot be, or that contradicts another field beyond doubt (or is certainly a slip of
// units); anything a real shop could have is at most a warning. The limits are all in PROFILE_LIMITS. No message repeats what the file says (a profile is private).
// This module only reads and validates; it holds no cutting data and makes no checks from geometry.
import { readOwnerJson } from "../owner/guard";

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
  /** The highest speed the tool may run at; below the spindle's minimum speed the tool cannot be run on this spindle. */
  maxSpeedRpm?: Quantity;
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
  /** What the owner allows in cutting: maxFeedMmMin is the highest cutting feed, maxPlungeMmMin the highest plunge rate. Not the
   * speed the machine can move at: that is machine.perAxis.<axis>.maxFeedMmMin (rapids included), which may be higher. */
  limits: { maxFeedMmMin: Quantity; maxPlungeMmMin?: Quantity; maxAccelMmS2?: Quantity };
  tools: ShopTool[];
  holdDown: { method: HoldDownMethod; effectiveVacuumKpa?: Quantity; friction?: Quantity };
  controller: { dialect: Dialect };
  table?: {
    /** The area the tool can reach. A vacuum table can be larger than this, so vacuum zones may add up to more. */
    usableAreaMm?: { x: Quantity; y: Quantity };
    spoilboard?: { material: string; thicknessMm: Quantity };
    vacuumZones?: { id: string; areaMm2: Quantity }[];
  };
  machine?: {
    positioningAccuracyMm?: Quantity;
    /** maxFeedMmMin of an axis is the highest speed that axis can move at, rapids included; it may exceed limits.maxFeedMmMin. */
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
  { key: "feed.max", field: "limits.maxFeedMmMin, machine.perAxis.*.maxFeedMmMin", bound: "above 200000", unit: "mm/min", level: "error", above: 200000, reason: "no router feeds this fast (limits.maxFeedMmMin is the highest cutting feed the owner allows; an axis maximum is the highest speed that axis moves at, rapids included)" },
  { key: "flutes.max", field: "tools[].flutes", bound: "above 50", unit: "", level: "error", above: 50, reason: "no router tool has this many flutes" },
  { key: "angle.range", field: "tools[].angleDeg", bound: "outside (0, 180)", unit: "deg", level: "error", reason: "a V angle is between 0 and 180 degrees, both excluded" },
  { key: "date.future", field: "any quantity with basis measured", bound: "date after today", unit: "", level: "error", reason: "a measurement cannot be dated in the future" },
  { key: "shank.collet", field: "tools[].shankMm", bound: "above collet.maxShankMm", unit: "mm", level: "error", reason: "the collet does not take this shank" },
  { key: "vacuum.method", field: "holdDown.effectiveVacuumKpa, table.vacuumZones", bound: "given when holdDown.method is not vacuum", unit: "", level: "error", reason: "vacuum fields belong to a vacuum hold-down" },
  { key: "id.pattern", field: "tools[].id", bound: "not ^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$, or __proto__, constructor, prototype", unit: "", level: "error", reason: "a tool id is a short plain name" },
  { key: "flute.stick", field: "tools[].fluteLengthMm", bound: "above stickOutMm", unit: "mm", level: "error", reason: "the flutes would be inside the collet" },
  { key: "corner.radius", field: "tools[].cornerRadiusMm", bound: "above half the diameter", unit: "", level: "error", reason: "a corner radius larger than the tool's radius cannot exist" },
  { key: "direction.type", field: "tools[].cutDirection", bound: "against the type: upcut needs up, downcut needs down, compression needs compression", unit: "", level: "error", reason: "the cut direction contradicts the tool type" },
  { key: "direction.helix", field: "tools[].cutDirection", bound: "up, down or compression with a helix of 0", unit: "deg", level: "error", reason: "an up, down or compression flute is a helix, so tools[].helixDeg cannot be 0" },
  { key: "plunge.feed", field: "limits.maxPlungeMmMin", bound: "above limits.maxFeedMmMin", unit: "mm/min", level: "error", reason: "the plunge rate cannot exceed the overall maximum cutting feed" },
  { key: "date.past", field: "any quantity with basis measured", bound: "date before 1990-01-01", unit: "", level: "error", reason: "a measurement of this shop is not older than 1990 (year mistyped?)" },
  { key: "runout.max", field: "tools[].runoutMm", bound: "above 1", unit: "mm", level: "error", above: 1, reason: "a tool with this runout is not mounted (inches or microns typed as millimetres?)" },
  { key: "accuracy.max", field: "machine.positioningAccuracyMm", bound: "above 10", unit: "mm", level: "error", above: 10, reason: "a machine this inaccurate does not cut a part" },
  // warnings
  { key: "runout.warn", field: "tools[].runoutMm", bound: "above 0.1", unit: "mm", level: "warning", above: 0.1, reason: "a large runout for a router collet" },
  { key: "accuracy.warn", field: "machine.positioningAccuracyMm", bound: "above 1", unit: "mm", level: "warning", above: 1, reason: "a poor positioning accuracy" },
  { key: "feed.axis", field: "limits.maxFeedMmMin", bound: "above the maxFeedMmMin of the x or the y axis", unit: "mm/min", level: "warning", reason: "the cutting limit is more than that axis can move at (an axis maximum above the cutting limit is normal: rapids are faster than cutting)" },
  { key: "plunge.axis", field: "limits.maxPlungeMmMin", bound: "above the maxFeedMmMin of the z axis", unit: "mm/min", level: "warning", reason: "the plunge limit is more than the z axis can move at" },
  { key: "helix.straight", field: "tools[].helixDeg", bound: "above 5 with cutDirection straight", unit: "deg", level: "warning", above: 5, reason: "a straight flute has at most a few degrees of shear angle" },
  { key: "zone.area", field: "table.vacuumZones[].areaMm2", bound: "above the usable table area", unit: "mm2", level: "warning", reason: "table.usableAreaMm is the area the tool can reach and a vacuum table can be larger, so a bigger zone is possible; otherwise check the units" },
  { key: "zone.sum", field: "table.vacuumZones", bound: "total above the usable table area", unit: "mm2", level: "warning", reason: "table.usableAreaMm is the area the tool can reach and a vacuum table can be larger, so zones adding up to more are possible; otherwise check the units" },
  { key: "area.travel", field: "table.usableAreaMm (the area the tool can reach)", bound: "above the travel by more than 10% in an axis", unit: "", level: "warning", reason: "the usable table is larger than the machine can reach" },
  { key: "stock.ratio", field: "stock[].actualThicknessMm", bound: "outside 0.5 to 1.5 times the nominal", unit: "", level: "warning", reason: "actual thickness far from the nominal (units mixed up?)" },
  { key: "clamp.shank", field: "collet.clampAllowanceMm", bound: "above 3 times collet.maxShankMm", unit: "", level: "warning", reason: "a bending length inside the collet longer than three shank diameters is unlikely" },
  { key: "spoil.z", field: "table.spoilboard.thicknessMm", bound: "above travelsMm.z", unit: "mm", level: "warning", reason: "a spoilboard thicker than the z travel leaves no room to cut" },
  { key: "accel.warn", field: "limits.maxAccelMmS2, machine.perAxis.*.maxAccelMmS2", bound: "above 50000", unit: "mm/s2", level: "warning", above: 50000, reason: "an acceleration of 5 g or more is not a router" },
  { key: "friction.warn.min", field: "holdDown.friction", bound: "below 0.05", unit: "", level: "warning", below: 0.05, reason: "an almost frictionless hold-down is unlikely" },
  { key: "vacuum.warn.min", field: "holdDown.effectiveVacuumKpa", bound: "below 5 with a vacuum hold-down", unit: "kPa", level: "warning", below: 5, reason: "too little vacuum to hold a part (pascal typed as kilopascal?)" },
  { key: "minspeed.warn", field: "spindle.minSpeedRpm", bound: "below 1000", unit: "rev/min", level: "warning", below: 1000, reason: "a router spindle does not run this slowly" },
  { key: "base.min", field: "spindle.baseSpeedRpm", bound: "not above minSpeedRpm", unit: "rev/min", level: "warning", reason: "the constant-torque part of the curve is then outside the usable speed range" },
  { key: "efficiency.shaft", field: "spindle.efficiency", bound: "below 1 with a shaft rating", unit: "", level: "warning", reason: "a shaft rating is already the power at the tool, so an efficiency counts the losses twice; if the number is the electrical input, the rating basis is input (the value is still used: it errs on the safe side)" },
  { key: "efficiency.one", field: "spindle.efficiency", bound: "exactly 1 with an input or unknown rating", unit: "", level: "warning", reason: "an electrical input rating with no loss at all is unlikely" },
  { key: "tool.maxspeed", field: "tools[].maxSpeedRpm", bound: "below spindle.minSpeedRpm", unit: "rev/min", level: "warning", reason: "the tool cannot be run on this spindle" },
  { key: "helix.warn", field: "tools[].helixDeg", bound: "above 45", unit: "deg", level: "warning", above: 45, reason: "a very steep helix for a router tool or drill" },
  { key: "core.warn", field: "tools[].coreRatio", bound: "below 0.1", unit: "", level: "warning", below: 0.1, reason: "a core this thin could not carry the flutes" },
  { key: "flute.min", field: "tools[].fluteLengthMm", bound: "below 0.2", unit: "mm", level: "warning", below: 0.2, reason: "a cutting edge this short is unlikely (units?)" },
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
          else if (q.basis === "measured" && v.on < "1990-01-01") this.breach("date.past", `${p}.on`);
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
  else if (options.requireFictitious && root.fictitious !== true) c.err("$.fictitious", "must be true in any file inside the repository or any other git working tree (a real shop profile must live outside any repository, for instance on the DezeignerV1 drive under owner/)");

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
    if (minSpeedRpm) c.range(["minspeed.warn"], "$.spindle.minSpeedRpm", minSpeedRpm.value);
    if (efficiency && ratingBasis === "shaft" && efficiency.value < 1) c.breach("efficiency.shaft", "$.spindle.efficiency");
    if (efficiency && (ratingBasis === "input" || ratingBasis === "unknown") && efficiency.value === 1) c.breach("efficiency.one", "$.spindle.efficiency");
    if (baseSpeedRpm && minSpeedRpm && baseSpeedRpm.value <= minSpeedRpm.value) c.breach("base.min", "$.spindle.baseSpeedRpm");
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
    if (clampAllowanceMm && maxShankMm && clampAllowanceMm.value > 3 * maxShankMm.value) c.breach("clamp.shank", "$.collet.clampAllowanceMm");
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
    if (maxFeedMmMin && maxPlungeMmMin && maxPlungeMmMin.value > maxFeedMmMin.value) c.breach("plunge.feed", "$.limits.maxPlungeMmMin");
    if (maxAccelMmS2) c.range(["accel.warn"], "$.limits.maxAccelMmS2", maxAccelMmS2.value);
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
      const t = c.object(raw, p, ["id", "type", "diameterMm", "flutes", "fluteLengthMm", "stickOutMm", "shankMm", "material", "angleDeg", "helixDeg", "maxSpeedRpm", "cutDirection", "coreRatio", "runoutMm", "cornerRadiusMm"]);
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
      const maxSpeedRpm = c.quantity(t, "maxSpeedRpm", p, "positive", false);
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
      if (runoutMm) c.range(["runout.max", "runout.warn"], `${p}.runoutMm`, runoutMm.value);
      if (cornerRadiusMm && diameterMm && cornerRadiusMm.value > diameterMm.value / 2) c.breach("corner.radius", `${p}.cornerRadiusMm`);
      if (helixDeg) c.range(["helix.warn"], `${p}.helixDeg`, helixDeg.value);
      if (coreRatio) c.range(["core.warn"], `${p}.coreRatio`, coreRatio.value);
      if (fluteLengthMm) c.range(["flute.min"], `${p}.fluteLengthMm`, fluteLengthMm.value);
      if (maxSpeedRpm && spindle && maxSpeedRpm.value < spindle.minSpeedRpm.value) c.breach("tool.maxspeed", `${p}.maxSpeedRpm`);
      if (cutDirection && type && ((type === "upcut" && cutDirection !== "up") || (type === "downcut" && cutDirection !== "down") || (type === "compression" && cutDirection !== "compression")))
        c.breach("direction.type", `${p}.cutDirection`);
      else if (cutDirection && helixDeg && cutDirection !== "straight" && helixDeg.value === 0) c.breach("direction.helix", `${p}.cutDirection`);
      if (cutDirection === "straight" && helixDeg && helixDeg.value > LIMIT.get("helix.straight")!.above!) c.breach("helix.straight", `${p}.cutDirection`, "tools[].helixDeg is above 5 degrees while cutDirection is straight: a straight flute has at most a few degrees of shear angle");
      if (c.errors.length === before && id && type && diameterMm && flutes && fluteLengthMm && stickOutMm && shankMm && material)
        tools.push({
          id, type, diameterMm, flutes, fluteLengthMm, stickOutMm, shankMm, material,
          ...(angleDeg ? { angleDeg } : {}), ...(helixDeg ? { helixDeg } : {}), ...(maxSpeedRpm ? { maxSpeedRpm } : {}), ...(cutDirection ? { cutDirection } : {}),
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
    if (effectiveVacuumKpa) c.range(method === "vacuum" ? ["vacuum.max", "vacuum.warn.min"] : ["vacuum.max"], "$.holdDown.effectiveVacuumKpa", effectiveVacuumKpa.value);
    if (friction) c.range(["friction.max", "friction.warn.min"], "$.holdDown.friction", friction.value);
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
        if (x && travelsMm && x.value > 1.1 * travelsMm.x.value) c.breach("area.travel", "$.table.usableAreaMm.x");
        if (y && travelsMm && y.value > 1.1 * travelsMm.y.value) c.breach("area.travel", "$.table.usableAreaMm.y");
      }
      const sb = c.sub(tb, "spoilboard", "$.table", ["material", "thicknessMm"], false);
      if (sb) {
        const material = c.text(sb, "material", "$.table.spoilboard");
        const thicknessMm = c.quantity(sb, "thicknessMm", "$.table.spoilboard", "positive", true);
        if (thicknessMm && travelsMm && thicknessMm.value > travelsMm.z.value) c.breach("spoil.z", "$.table.spoilboard.thicknessMm");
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
      if (table.usableAreaMm && zones) {
        const area = table.usableAreaMm.x.value * table.usableAreaMm.y.value;
        let sum = 0;
        (zones as { areaMm2: Quantity }[]).forEach((z, i) => {
          sum += z.areaMm2.value;
          if (z.areaMm2.value > area) c.breach("zone.area", `$.table.vacuumZones[${i}].areaMm2`);
        });
        if (sum > area && !(zones as { areaMm2: Quantity }[]).some((z) => z.areaMm2.value > area)) c.breach("zone.sum", "$.table.vacuumZones");
      }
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
      if (acc) {
        machine.positioningAccuracyMm = acc;
        c.range(["accuracy.max", "accuracy.warn"], "$.machine.positioningAccuracyMm", acc.value);
      }
      const pa = c.sub(m, "perAxis", "$.machine", ["x", "y", "z"], false);
      if (pa) {
        const axes: Partial<Record<"x" | "y" | "z", AxisLimits>> = {};
        for (const k of ["x", "y", "z"] as const) {
          const ax = c.sub(pa, k, "$.machine.perAxis", ["maxFeedMmMin", "maxAccelMmS2"], true);
          if (!ax) continue;
          const f = c.quantity(ax, "maxFeedMmMin", `$.machine.perAxis.${k}`, "positive", true);
          const a = c.quantity(ax, "maxAccelMmS2", `$.machine.perAxis.${k}`, "positive", true);
          if (f) c.range(["feed.max"], `$.machine.perAxis.${k}.maxFeedMmMin`, f.value);
          if (f && limits && k !== "z" && limits.maxFeedMmMin.value > f.value) c.breach("feed.axis", "$.limits.maxFeedMmMin", `limits.maxFeedMmMin is above machine.perAxis.${k}.maxFeedMmMin: the cutting limit is more than the ${k} axis can move at`);
          if (f && limits?.maxPlungeMmMin && k === "z" && limits.maxPlungeMmMin.value > f.value) c.breach("plunge.axis", "$.limits.maxPlungeMmMin", "limits.maxPlungeMmMin is above machine.perAxis.z.maxFeedMmMin: the plunge limit is more than the z axis can move at");
          if (a) c.range(["accel.warn"], `$.machine.perAxis.${k}.maxAccelMmS2`, a.value);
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
      if (nominalThicknessMm && actualThicknessMm && (actualThicknessMm.value < 0.5 * nominalThicknessMm.value || actualThicknessMm.value > 1.5 * nominalThicknessMm.value)) c.breach("stock.ratio", `${p}.actualThicknessMm`);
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

/** Read a profile file and validate it, through the owner guard (src/owner/guard.ts): a file that is not marked fictitious must lie
 * outside every git working tree and be a single file. No message repeats the file's path or contents. */
export function loadShopProfile(path: string, options: Pick<ValidateOptions, "today"> = {}): ProfileResult {
  const r = readOwnerJson(path);
  if (!r.ok) {
    const rule =
      r.failure === "unreadable"
        ? `the file cannot be read (error code ${r.errorCode})`
        : `the file is not valid JSON${r.line !== undefined ? ` (line ${r.line}, column ${r.column})` : ""}`;
    return { ok: false, errors: [{ path: "$", rule }], warnings: [] };
  }
  if (!r.verdict.ok && r.verdict.reason !== "inside-git-working-tree") {
    const rule = r.verdict.reason === "second-name" ? "the file has a second name; keep the real profile as a single file on the data drive" : r.verdict.message;
    return { ok: false, errors: [{ path: "$", rule }], warnings: [] };
  }
  return validateShopProfile(r.value, { requireFictitious: r.insideTree, ...(options.today ? { today: options.today } : {}) });
}

/** What spindleFromProfile gives. `args` holds exactly the argument names of the catalog entry cutting.millingCut and nothing else,
 * so it can be spread into it: ratedPowerKw, ratedSpeedRpm (the top speed), minSpeedRpm, efficiency, and baseSpeedRpm for a spindle
 * with constant power above its base speed. Efficiency is 1 for a "shaft" rating that gives none. */
export interface SpindleFromProfile {
  args: { ratedPowerKw: number; ratedSpeedRpm: number; minSpeedRpm: number; efficiency: number; baseSpeedRpm?: number };
  ratingBasis: RatingBasis;
  /** Set when the rating basis is "unknown": the rating is taken as electrical input. */
  assumed?: string;
  /** Set for the constant-power curve: what the base speed means. */
  note?: string;
}
export function spindleFromProfile(profile: ShopProfile): SpindleFromProfile {
  const s = profile.spindle;
  const args: SpindleFromProfile["args"] = {
    ratedPowerKw: s.ratedPowerKw.value,
    ratedSpeedRpm: s.ratedSpeedRpm.value,
    minSpeedRpm: s.minSpeedRpm.value,
    efficiency: s.efficiency ? s.efficiency.value : 1,
  };
  const out: SpindleFromProfile = { args, ratingBasis: s.ratingBasis };
  if (s.ratingBasis === "unknown") out.assumed = "the rating is taken as electrical input";
  if (s.curve === "constant-power-above-base" && s.baseSpeedRpm) {
    args.baseSpeedRpm = s.baseSpeedRpm.value;
    out.note = "constant torque up to the base speed, constant power from the base speed to the rated speed, which is the top speed";
  }
  return out;
}

/** The tool's runout under the argument name of cutting.peakToothForce ({} when the profile gives none). */
export function runoutOfTool(profile: ShopProfile, toolId: string): { runoutMm?: number } {
  const t = profile.tools.find((x) => x.id === toolId);
  if (!t) throw new Error("no tool with that id in the profile");
  return t.runoutMm ? { runoutMm: t.runoutMm.value } : {};
}
