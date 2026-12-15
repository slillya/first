// Typed access to src/eng/data/materials.json. Values are design-screening
// numbers; a supplier datasheet for the actual grade always overrides them.
import data from "./data/materials.json";

export type MaterialFamily = "amorphous" | "semicrystalline" | "semicrystalline-filled" | "metal";

export interface Material {
  id: string;
  name: string;
  aliases: string[];
  family: MaterialFamily;
  /** g/cm3 */
  density: number;
  /** Young's modulus, MPa */
  E: number;
  /** Yield strength, MPa */
  yield: number;
  uts: number;
  elongYield: number | null;
  elongBreak: number | null;
  poisson: number;
  /** Coefficient of thermal expansion, um/(m.K) */
  cte: number;
  /** Permissible snap-fit strain (fraction); null for metals, derived from yield/E. */
  snapStrain: { single: number; repeated: number } | null;
  friction: { self: number; steel: number };
  maxServiceC: number;
  processes: string[];
  confidence: string;
  notes: string;
  sources: string[];
}

export const MATERIALS: Material[] = (data as unknown as { materials: Material[] }).materials;

/** Find a material by id, name or alias (case-insensitive). */
export function getMaterial(key: string): Material | undefined {
  const k = key.trim().toLowerCase();
  return MATERIALS.find((m) => m.id === k || m.name.toLowerCase() === k || m.aliases.some((a) => a.toLowerCase() === k));
}

export function requireMaterial(key: string): Material {
  const m = getMaterial(key);
  if (!m) throw new Error(`unknown material "${key}"`);
  return m;
}

/** Ratio of repeated to single-use snap strain used in the data file. */
export const REPEATED_FACTOR = 0.6;

/**
 * Permissible snap-fit outer-fibre strain. For materials without a tabulated
 * value (metals) it is the yield strain yield/E, with 60% of it for repeated use.
 */
export function permissibleStrain(m: Material, use: "single" | "repeated"): number {
  if (m.snapStrain) return m.snapStrain[use];
  const yieldStrain = m.yield / m.E;
  return use === "single" ? yieldStrain : yieldStrain * REPEATED_FACTOR;
}

/** Friction coefficient against the same material or against steel; metals other than steel fall back to self. */
export function friction(m: Material, against: Material | "steel" | null = null): number {
  if (against === "steel") return m.friction.steel;
  if (!against || against.id === m.id) return m.friction.self;
  if (against.family === "metal") return m.friction.steel;
  if (m.family === "metal") return against.friction.steel;
  // Two different plastics: the higher of the two self values is the conservative choice for mating force.
  return Math.max(m.friction.self, against.friction.self);
}
