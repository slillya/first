// Wear, PV and thermal fit change.
import processes from "./data/processes.json";

/**
 * Archard wear depth h = k * p * s.
 * k: specific wear rate, mm^3/(N.m); p: contact pressure, MPa (N/mm^2); s: sliding distance, m. Returns h in mm.
 */
export function archardDepth(k: number, p: number, s: number): number {
  return k * p * s;
}

const PV = (processes as unknown as { pvLimits: Record<string, number | string> }).pvLimits;

/** Limiting PV for a dry plain-bearing material, MPa.m/s, or null if not tabulated. */
export function pvLimit(material: string): number | null {
  const v = PV[material];
  return typeof v === "number" ? v : null;
}

export function pvMaterials(): string[] {
  return Object.keys(PV).filter((k) => typeof PV[k] === "number");
}

export interface PvResult {
  /** Pressure x velocity, MPa.m/s */
  pv: number;
  limit: number | null;
  ratio: number | null;
  ok: boolean | null;
}

/** PV check: p in MPa (projected bearing pressure), v in m/s. */
export function checkPV(p: number, v: number, material: string): PvResult {
  const pv = p * v;
  const limit = pvLimit(material);
  return { pv, limit, ratio: limit ? pv / limit : null, ok: limit ? pv <= limit : null };
}

/** Projected bearing pressure for a journal: load / (d * L), MPa. */
export function bearingPressure(load: number, d: number, L: number): number {
  return load / (d * L);
}

/** Surface speed of a journal of diameter d (mm) at rpm, m/s. */
export function surfaceSpeed(d: number, rpm: number): number {
  return (Math.PI * d * rpm) / 60000;
}

/**
 * Change in diametral clearance with temperature: dC = D * (alphaHole - alphaShaft) * dT.
 * D in mm, alpha in um/(m.K) as in materials.json, dT in K. Returns mm.
 */
export function thermalClearanceChange(D: number, cteHole: number, cteShaft: number, dT: number): number {
  return D * (cteHole - cteShaft) * 1e-6 * dT;
}
