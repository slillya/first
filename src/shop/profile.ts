// Shop profile: the description of one CNC router and its tools, as a JSON file (schema version 1).
// The owner's real profile lives on the owner's data drive and never in this repository; files inside the repository
// must carry "fictitious": true (loadShopProfile enforces it for any path inside the repository).
// Every number may be written as a bare number (read as basis "assumed") or as { value, basis, on? }; the validator
// accepts both and returns the object form. Unknown fields are errors, so a typing mistake is not silently ignored.
// This module only reads and validates; it holds no cutting data and makes no checks from geometry.
import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const SHOP_PROFILE_SCHEMA_VERSION = 1;

export type Basis = "measured" | "nameplate" | "assumed";
export interface Quantity {
  value: number;
  basis: Basis;
  /** Date of the measurement or reading, YYYY-MM-DD. */
  on?: string;
}
export type ToolType = "flat" | "ball" | "v" | "compression" | "upcut" | "downcut" | "drill";
export type ToolMaterial = "carbide" | "hss";
export type HoldDownMethod = "vacuum" | "screws" | "clamps" | "tape" | "tabs-only";
export type Dialect = "grbl" | "linuxcnc" | "mach3" | "mach4" | "other";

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
}
export interface ShopProfile {
  schemaVersion: 1;
  fictitious: boolean;
  spindle: { ratedPowerKw: Quantity; ratedSpeedRpm: Quantity; minSpeedRpm: Quantity; efficiency?: Quantity };
  collet: { series: string; maxShankMm: Quantity };
  travelsMm: { x: Quantity; y: Quantity; z: Quantity };
  limits: { maxFeedMmMin: Quantity; maxPlungeMmMin?: Quantity; maxAccelMmS2?: Quantity };
  tools: ShopTool[];
  holdDown: { method: HoldDownMethod; effectiveVacuumKpa?: Quantity; friction?: Quantity };
  controller: { dialect: Dialect };
}

export interface ProfileError {
  /** JSON path of the field, for example "$.tools[1].shankMm". */
  path: string;
  /** The rule that is broken, in words. */
  rule: string;
}
export type ProfileResult = { ok: true; profile: ShopProfile } | { ok: false; errors: ProfileError[] };

export interface ValidateOptions {
  /** Require "fictitious": true (any file inside the repository). */
  requireFictitious?: boolean;
}

const BASES: Basis[] = ["measured", "nameplate", "assumed"];
const TOOL_TYPES: ToolType[] = ["flat", "ball", "v", "compression", "upcut", "downcut", "drill"];
const TOOL_MATERIALS: ToolMaterial[] = ["carbide", "hss"];
const HOLD_DOWN: HoldDownMethod[] = ["vacuum", "screws", "clamps", "tape", "tabs-only"];
const DIALECTS: Dialect[] = ["grbl", "linuxcnc", "mach3", "mach4", "other"];

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isRealDate = (s: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};

type NumberRule = "positive" | "fraction" | "whole" | "angle";
const RULE_TEXT: Record<NumberRule, string> = {
  positive: "must be a finite number greater than 0",
  fraction: "must be a finite number greater than 0 and at most 1",
  whole: "must be a whole number of at least 1",
  angle: "must be a finite number greater than 0 and less than 180 degrees",
};
const okNumber = (x: number, rule: NumberRule): boolean =>
  Number.isFinite(x) && (rule === "positive" ? x > 0 : rule === "fraction" ? x > 0 && x <= 1 : rule === "whole" ? Number.isInteger(x) && x >= 1 : x > 0 && x < 180);

class Checker {
  errors: ProfileError[] = [];
  err(path: string, rule: string): void {
    this.errors.push({ path, rule });
  }

  /** The object at path, with unknown fields reported; undefined when it is not an object. */
  object(v: unknown, path: string, known: string[]): Record<string, unknown> | undefined {
    if (!isRecord(v)) {
      this.err(path, "must be an object");
      return undefined;
    }
    for (const k of Object.keys(v)) if (!known.includes(k)) this.err(`${path}.${k}`, `unknown field (known fields: ${known.join(", ")})`);
    return v;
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
      for (const k of Object.keys(v)) if (!["value", "basis", "on"].includes(k)) this.err(`${p}.${k}`, "unknown field (a measured value has only value, basis and on)");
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
        else q.on = v.on;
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
}

/** Check a parsed JSON value against the shop profile format; returns the profile in normalised form or every error found. */
export function validateShopProfile(value: unknown, options: ValidateOptions = {}): ProfileResult {
  const c = new Checker();
  const root = c.object(value, "$", ["schemaVersion", "fictitious", "spindle", "collet", "travelsMm", "limits", "tools", "holdDown", "controller"]);
  if (!root) return { ok: false, errors: c.errors };

  if (root.schemaVersion === undefined) c.err("$.schemaVersion", "required field is missing");
  else if (root.schemaVersion !== SHOP_PROFILE_SCHEMA_VERSION) c.err("$.schemaVersion", `must be ${SHOP_PROFILE_SCHEMA_VERSION}, the only version this reader knows`);

  if (root.fictitious === undefined) c.err("$.fictitious", "required field is missing");
  else if (typeof root.fictitious !== "boolean") c.err("$.fictitious", "must be true or false");
  else if (options.requireFictitious && root.fictitious !== true) c.err("$.fictitious", "must be true in any file inside the repository (the real profile stays on the owner's data drive)");

  // spindle
  const sp = root.spindle === undefined ? (c.err("$.spindle", "required field is missing"), undefined) : c.object(root.spindle, "$.spindle", ["ratedPowerKw", "ratedSpeedRpm", "minSpeedRpm", "efficiency"]);
  let spindle: ShopProfile["spindle"] | undefined;
  if (sp) {
    const ratedPowerKw = c.quantity(sp, "ratedPowerKw", "$.spindle", "positive", true);
    const ratedSpeedRpm = c.quantity(sp, "ratedSpeedRpm", "$.spindle", "positive", true);
    const minSpeedRpm = c.quantity(sp, "minSpeedRpm", "$.spindle", "positive", true);
    const efficiency = c.quantity(sp, "efficiency", "$.spindle", "fraction", false);
    if (minSpeedRpm && ratedSpeedRpm && minSpeedRpm.value > ratedSpeedRpm.value) c.err("$.spindle.minSpeedRpm", "must not exceed the rated speed ratedSpeedRpm");
    if (ratedPowerKw && ratedSpeedRpm && minSpeedRpm) spindle = { ratedPowerKw, ratedSpeedRpm, minSpeedRpm, ...(efficiency ? { efficiency } : {}) };
  }

  // collet
  const co = root.collet === undefined ? (c.err("$.collet", "required field is missing"), undefined) : c.object(root.collet, "$.collet", ["series", "maxShankMm"]);
  let collet: ShopProfile["collet"] | undefined;
  if (co) {
    let series: string | undefined;
    if (co.series === undefined) c.err("$.collet.series", "required field is missing");
    else if (typeof co.series !== "string" || co.series.trim() === "") c.err("$.collet.series", "must be a non-empty text");
    else series = co.series;
    const maxShankMm = c.quantity(co, "maxShankMm", "$.collet", "positive", true);
    if (series !== undefined && maxShankMm) collet = { series, maxShankMm };
  }

  // travels
  const tr = root.travelsMm === undefined ? (c.err("$.travelsMm", "required field is missing"), undefined) : c.object(root.travelsMm, "$.travelsMm", ["x", "y", "z"]);
  let travelsMm: ShopProfile["travelsMm"] | undefined;
  if (tr) {
    const x = c.quantity(tr, "x", "$.travelsMm", "positive", true);
    const y = c.quantity(tr, "y", "$.travelsMm", "positive", true);
    const z = c.quantity(tr, "z", "$.travelsMm", "positive", true);
    if (x && y && z) travelsMm = { x, y, z };
  }

  // limits
  const li = root.limits === undefined ? (c.err("$.limits", "required field is missing"), undefined) : c.object(root.limits, "$.limits", ["maxFeedMmMin", "maxPlungeMmMin", "maxAccelMmS2"]);
  let limits: ShopProfile["limits"] | undefined;
  if (li) {
    const maxFeedMmMin = c.quantity(li, "maxFeedMmMin", "$.limits", "positive", true);
    const maxPlungeMmMin = c.quantity(li, "maxPlungeMmMin", "$.limits", "positive", false);
    const maxAccelMmS2 = c.quantity(li, "maxAccelMmS2", "$.limits", "positive", false);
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
    const seen = new Map<string, number>();
    root.tools.forEach((raw, i) => {
      const p = `$.tools[${i}]`;
      const t = c.object(raw, p, ["id", "type", "diameterMm", "flutes", "fluteLengthMm", "stickOutMm", "shankMm", "material", "angleDeg"]);
      if (!t) return void (toolsOk = false);
      const before = c.errors.length;
      let id: string | undefined;
      if (t.id === undefined) c.err(`${p}.id`, "required field is missing");
      else if (typeof t.id !== "string" || t.id.trim() === "") c.err(`${p}.id`, "must be a non-empty text");
      else if (seen.has(t.id)) c.err(`${p}.id`, `must be unique: "${t.id}" is already the id of tools[${seen.get(t.id)}]`);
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
      if (fluteLengthMm && stickOutMm && fluteLengthMm.value > stickOutMm.value) c.err(`${p}.fluteLengthMm`, "must not exceed the stick-out stickOutMm");
      if (shankMm && collet && shankMm.value > collet.maxShankMm.value) c.err(`${p}.shankMm`, "must not exceed the collet's largest shank collet.maxShankMm");
      if (c.errors.length === before && id && type && diameterMm && flutes && fluteLengthMm && stickOutMm && shankMm && material)
        tools.push({ id, type, diameterMm, flutes, fluteLengthMm, stickOutMm, shankMm, material, ...(angleDeg ? { angleDeg } : {}) });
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
    if (method && (method !== "vacuum" || effectiveVacuumKpa)) holdDown = { method, ...(effectiveVacuumKpa ? { effectiveVacuumKpa } : {}), ...(friction ? { friction } : {}) };
  }

  // controller
  const ct = root.controller === undefined ? (c.err("$.controller", "required field is missing"), undefined) : c.object(root.controller, "$.controller", ["dialect"]);
  let controller: ShopProfile["controller"] | undefined;
  if (ct) {
    const dialect = c.choice(ct, "dialect", "$.controller", DIALECTS);
    if (dialect) controller = { dialect };
  }

  if (c.errors.length > 0 || !spindle || !collet || !travelsMm || !limits || !toolsOk || !holdDown || !controller) {
    return { ok: false, errors: c.errors.length > 0 ? c.errors : [{ path: "$", rule: "the profile is incomplete" }] };
  }
  return { ok: true, profile: { schemaVersion: 1, fictitious: root.fictitious === true, spindle, collet, travelsMm, limits, tools, holdDown, controller } };
}

const REPO_ROOT = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const insideRepository = (file: string): boolean => {
  const rel = relative(REPO_ROOT, resolve(file));
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
};

/** Read a profile file and validate it. A file inside the repository must carry "fictitious": true. */
export function loadShopProfile(path: string): ProfileResult {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    return { ok: false, errors: [{ path: "$", rule: `the file cannot be read: ${(e as Error).message}` }] };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [{ path: "$", rule: `the file is not valid JSON: ${(e as Error).message}` }] };
  }
  return validateShopProfile(json, { requireFictitious: insideRepository(path) });
}

/** The arguments the cutting functions need from the spindle: rated power (kW), rated speed (rev/min) and, when the profile gives it, the efficiency. Spread into millingCut. */
export function spindleFromProfile(profile: ShopProfile): { ratedPowerKw: number; ratedSpeedRpm: number; efficiency?: number } {
  const s = profile.spindle;
  return { ratedPowerKw: s.ratedPowerKw.value, ratedSpeedRpm: s.ratedSpeedRpm.value, ...(s.efficiency ? { efficiency: s.efficiency.value } : {}) };
}
