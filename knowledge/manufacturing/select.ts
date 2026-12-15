// Screening helper: which primary processes can make a part of this material, quantity, size and tolerance?
// Pure and browser-safe. It screens; it does not quote. Every reason it gives comes from catalog values,
// which are typical figures (verified: false) unless an entry says otherwise.

import iso286 from "../../src/eng/data/iso286.json";
import type { MaterialClass, ProcessEntry, Quantity } from "./schema";
import { MATERIAL_CLASSES } from "./schema";

export interface SelectQuery {
  /** A material id (materials.json ids such as "abs", "al-6061-t6") or a material class such as "aluminium". */
  material: string;
  quantity: number;
  /** Largest overall dimension of the part, mm. */
  size: number;
  /** Tightest +/- tolerance the part needs, mm. */
  tolerance?: number;
  /** Nominal size the tight tolerance applies to, mm (default: size). */
  toleranceAt?: number;
  /** Also consider 2D profile cutting (laser, waterjet, ...), for flat parts. Default false. */
  includeProfileCutting?: boolean;
}

export interface Candidate {
  id: string;
  name: string;
  family: ProcessEntry["family"];
  /** "standard": default tolerance meets the need; "tight": only the process's best capability does (costs more). */
  toleranceFit: "standard" | "tight" | "not-specified";
  /** Achievable +/- at the toleranced size, mm: default and best. */
  defaultTolerance: number;
  bestTolerance: number;
  toolingCost: ProcessEntry["economics"]["toolingCost"];
  leadTime: ProcessEntry["economics"]["leadTime"];
  /** Lower is better. */
  score: number;
  notes: string[];
}

export interface Rejection {
  id: string;
  reasons: string[];
}

export interface SelectResult {
  materialClass: MaterialClass | null;
  candidates: Candidate[];
  rejected: Rejection[];
}

/** Material ids in src/eng/data/materials.json and common grades used in the catalog, mapped to a class. */
export const MATERIAL_ID_CLASS: Record<string, MaterialClass> = {
  pla: "thermoplastic", petg: "thermoplastic", abs: "thermoplastic", asa: "thermoplastic", pc: "thermoplastic",
  "pc-abs": "thermoplastic", pa12: "thermoplastic", pa11: "thermoplastic", pa6: "thermoplastic", "pa66-gf30": "thermoplastic",
  "pbt-gf30": "thermoplastic", pom: "thermoplastic", pp: "thermoplastic", hdpe: "thermoplastic", peek: "thermoplastic",
  tpu: "elastomer",
  "al-6061-t6": "aluminium", "al-7075-t6": "aluminium", "al-5052-h32": "aluminium", a356: "aluminium", a380: "aluminium",
  "steel-1018": "carbon-steel", "8620": "alloy-steel", "4140": "alloy-steel",
  "ss-304": "stainless", "ss-316l": "stainless", "17-4ph": "stainless",
  "brass-c360": "copper-alloy", "ti-6al-4v": "titanium", "gray-iron": "cast-iron", "ductile-iron": "cast-iron",
};

const COST_RANK = { none: 0, low: 1, medium: 2, high: 3, "very-high": 4 } as const;

function val(q: Quantity | undefined, pick: "min" | "typical" | "max"): number | undefined {
  if (!q) return undefined;
  if (pick === "typical") return q.typical ?? (q.min !== undefined && q.max !== undefined ? Math.sqrt(Math.abs(q.min * q.max)) || (q.min + q.max) / 2 : q.min ?? q.max);
  return q[pick] ?? q.typical;
}

/** ISO 286 IT tolerance band (mm, total) for a grade at a nominal size; grades above 16 extrapolate by x10 per 5 grades. */
export function itBand(grade: number, size: number): number {
  const ranges = iso286.ranges as number[];
  const table = iso286.IT as Record<string, number[]>;
  let i = ranges.findIndex((r) => size <= r);
  if (i < 0) i = ranges.length - 1;
  let g = Math.round(grade);
  let factor = 1;
  while (g > 16) { g -= 5; factor *= 10; }
  while (g < 4) { g += 5; factor /= 10; }
  return (table[String(g)][i] * factor) / 1000;
}

/** Default and best achievable +/- tolerance (mm) for an entry at a nominal size. */
export function achievableTolerance(e: ProcessEntry, at: number): { default: number; best: number } | null {
  const t = e.capability.tolerance;
  if (!t) return null;
  const min = val(t.plusMinusMin, "typical") ?? 0;
  const pct = val(t.pctOfSize, "typical") ?? 0;
  const def = Math.max(min, (pct * at) / 100);
  const candidates = [def, Math.max(val(t.plusMinusMin, "min") ?? min, ((val(t.pctOfSize, "min") ?? pct) * at) / 100)];
  const fine = val(t.fine, "typical");
  if (fine !== undefined) candidates.push(fine);
  const itBest = val(e.capability.itGrade, "min");
  if (itBest !== undefined) candidates.push(itBand(itBest, at) / 2);
  return { default: def, best: Math.min(...candidates) };
}

function materialMatches(e: ProcessEntry, material: string, cls: MaterialClass | null): boolean {
  const m = e.materials;
  if (m.ids?.includes(material)) return true;
  if (m.restrictToIds) return false;
  return cls !== null && m.classes.includes(cls);
}

export function selectFrom(catalog: ProcessEntry[], query: SelectQuery): SelectResult {
  const { material, quantity, size } = query;
  const at = query.toleranceAt ?? size;
  const cls: MaterialClass | null =
    MATERIAL_ID_CLASS[material] ?? ((MATERIAL_CLASSES as readonly string[]).includes(material) ? (material as MaterialClass) : null);
  const kinds = new Set<string>(["shaping", ...(query.includeProfileCutting ? ["cutting"] : [])]);

  const candidates: Candidate[] = [];
  const rejected: Rejection[] = [];

  for (const e of catalog) {
    if (!kinds.has(e.kind)) continue;
    const reasons: string[] = [];
    const notes: string[] = [];

    if (!materialMatches(e, material, cls)) reasons.push(`material ${material} not processed (${e.materials.classes.join(", ")})`);

    const vMin = val(e.economics.volume, "min");
    const vMax = val(e.economics.volume, "max");
    if (vMin !== undefined && quantity < vMin) reasons.push(`quantity ${quantity} below the sensible minimum of about ${vMin} (tooling ${e.economics.toolingCost})`);
    if (vMax !== undefined && quantity > vMax) reasons.push(`quantity ${quantity} above the sensible maximum of about ${vMax}`);

    const sMax = val(e.capability.size?.maxDimension, "max");
    const sMin = val(e.capability.size?.minDimension, "min");
    if (sMax !== undefined && size > sMax) reasons.push(`size ${size} mm exceeds about ${sMax} mm`);
    if (sMin !== undefined && size < sMin) reasons.push(`size ${size} mm below about ${sMin} mm`);

    const tol = achievableTolerance(e, at);
    let toleranceFit: Candidate["toleranceFit"] = "not-specified";
    if (query.tolerance !== undefined && tol) {
      if (query.tolerance >= tol.default - 1e-9) toleranceFit = "standard";
      else if (query.tolerance >= tol.best - 1e-9) {
        toleranceFit = "tight";
        notes.push(`+/-${query.tolerance} mm is tighter than the default +/-${round(tol.default)} mm; achievable (best about +/-${round(tol.best)} mm) at extra cost`);
      } else reasons.push(`+/-${query.tolerance} mm at ${at} mm is beyond the process (best about +/-${round(tol.best)} mm); machine the critical features afterwards`);
    }

    if (reasons.length) {
      rejected.push({ id: e.id, reasons });
      continue;
    }
    const vTyp = val(e.economics.volume, "typical") ?? quantity;
    const volumeFit = Math.abs(Math.log10(Math.max(quantity, 1) / Math.max(vTyp, 1)));
    const score = (toleranceFit === "tight" ? 2 : 0) + volumeFit + 0.25 * COST_RANK[e.economics.toolingCost] * (quantity < 1000 ? 1 : 0);
    if (e.kind === "cutting") notes.push("profile cutting: flat parts only");
    candidates.push({
      id: e.id, name: e.name, family: e.family, toleranceFit,
      defaultTolerance: tol ? round(tol.default) : NaN, bestTolerance: tol ? round(tol.best) : NaN,
      toolingCost: e.economics.toolingCost, leadTime: e.economics.leadTime, score: round(score), notes,
    });
  }
  candidates.sort((a, b) => a.score - b.score || a.id.localeCompare(b.id));
  return { materialClass: cls, candidates, rejected };
}

function round(x: number): number {
  return Math.round(x * 1000) / 1000;
}
