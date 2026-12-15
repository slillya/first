// One hole to its count key (package 99 part B, sections 1 and 2.1). What is counted is decided by countKeyOf in
// src/standards, never here: this file only turns its answer into a row and spells the key.
import { countKeyOf, type CountKey, type SizeRecord } from "../../src/standards";

/** The recogniser reads a STEP file from the kernel's exact solid, an STL from its triangles. */
export type Geometry = "solid" | "mesh";

/**
 * How a hole read from a solid is observed: the one setting the recogniser's count key (countKeyOf, below) and the density of holes of
 * no standard size beside a window (offSizeDensity, in the build) both read, so that the chance bands match the windows that decided what is
 * of no standard size.
 */
export const SOLID_OBSERVATION = { kind: "exact-solid", sigma: 1e-6, systematic: null } as const;

/** Count key class of a hole row: 0 size, 1 ambiguous, 2 none, 3 off-size. */
export type CK = 0 | 1 | 2 | 3;
export const CK_SIZE = 0, CK_AMBIGUOUS = 1, CK_NONE = 2, CK_OFFSIZE = 3;

/** hole-size/ and the nominal diameter in mm with exactly four decimals. */
export const sizeKeyName = (nominal: number): string => `hole-size/${nominal.toFixed(4)}`;
/** hole-sizes/ and the sorted diameters (four decimals) joined by plus signs. */
export const groupKeyName = (nominals: readonly number[]): string => `hole-sizes/${[...nominals].sort((a, b) => a - b).map((d) => d.toFixed(4)).join("+")}`;

export interface HoleKey {
  ck: CK;
  /** Present for size and ambiguous keys. */
  key?: { name: string; window: number; nominal: number | null; roundsFrom: { name: string; by: string }[] };
  countKey: CountKey;
}

const roundsOf = (r: SizeRecord): { name: string; by: string }[] => (r.roundsFrom ?? []).map((x) => ({ name: x.name, by: x.by }));

/**
 * The count key of a hole read from a solid (kind exact-solid, default sigma, no note) or from a mesh (kind mesh, sigma 0).
 * A mesh key is "none" until a bound on the mesh's systematic error is stated (open question Q2): nothing here supplies one.
 */
export function holeKey(diameter: number, geometry: Geometry): HoleKey {
  const countKey = countKeyOf(geometry === "solid" ? { diameter, unit: "mm", kind: SOLID_OBSERVATION.kind, sigma: SOLID_OBSERVATION.sigma } : { diameter, unit: "mm", kind: "mesh", sigma: 0 });
  switch (countKey.kind) {
    case "size":
      return { ck: CK_SIZE, countKey, key: { name: sizeKeyName(countKey.diameter), window: countKey.window, nominal: countKey.diameter, roundsFrom: roundsOf(countKey) } };
    case "ambiguous":
      return { ck: CK_AMBIGUOUS, countKey, key: { name: groupKeyName(countKey.sizes.map((s) => s.diameter)), window: countKey.window, nominal: null, roundsFrom: countKey.sizes.flatMap(roundsOf) } };
    case "none":
      return { ck: CK_NONE, countKey };
    case "off-size":
      return { ck: CK_OFFSIZE, countKey };
  }
}

/** The nominal diameter in a size key name, as far as four decimals show it. */
export function nominalOfName(name: string): number | null {
  const m = /^hole-size\/(\d+\.\d{4})$/.exec(name);
  return m ? Number(m[1]) : null;
}
