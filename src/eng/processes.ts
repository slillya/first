// Typed access to src/eng/data/processes.json.
import data from "./data/processes.json";

export interface Process {
  id: string;
  name: string;
  /** +/- max(min, pct% of the dimension), mm */
  tolerance: { pct: number; min: number };
  fineTolerance?: number;
  minWall: number;
  recommendedWall: number;
  minFeature: number;
  minHole: number;
  /** Diametral gaps between mating features made by this process, mm */
  clearance: { press: number; snug: number; free: number };
  maxOverhangDeg?: number;
  maxBridge?: number;
  escapeHole?: number;
  draft?: { min: number; recommended: number };
  /** Nominal wall range per material id, mm */
  wallRange?: Record<string, [number, number]>;
  anisotropy?: { zStrengthFactor: number; note: string };
  notes: string;
  sources: string[];
}

export interface Screw {
  size: string;
  d: number;
  pitch: number;
  fine: number;
  medium: number;
  coarse: number;
  tapDrill: number;
}

interface ProcessData {
  processes: Process[];
  iso2768: { ranges: number[]; f: (number | null)[]; m: (number | null)[]; c: (number | null)[]; v: (number | null)[] };
  screws: { sizes: Screw[] };
}

const D = data as unknown as ProcessData;

export const PROCESSES: Process[] = D.processes;
export const SCREWS: Screw[] = D.screws.sizes;

export function getProcess(id: string): Process | undefined {
  return PROCESSES.find((p) => p.id === id.trim().toLowerCase());
}

export function requireProcess(id: string): Process {
  const p = getProcess(id);
  if (!p) throw new Error(`unknown process "${id}" (${PROCESSES.map((x) => x.id).join(", ")})`);
  return p;
}

/** Typical +/- tolerance for a dimension made by a process, mm. */
export function processTolerance(p: Process, dim: number): number {
  return Math.max(p.tolerance.min, (p.tolerance.pct / 100) * Math.abs(dim));
}

/** ISO 2768-1 general tolerance, +/- mm, or null where the class does not define one. */
export function iso2768(dim: number, cls: "f" | "m" | "c" | "v" = "m"): number | null {
  if (dim < 0.5) throw new Error("ISO 2768-1 starts at 0.5 mm");
  const i = D.iso2768.ranges.findIndex((b) => dim <= b);
  if (i < 0) throw new Error("ISO 2768-1 table ends at 2000 mm");
  return D.iso2768[cls][i];
}

/** Clearance-hole series to use: medium for machined holes, coarse for printed or moulded patterns (rule fit.screw-clearance). */
export function defaultScrewSeries(process: string | null): "medium" | "coarse" {
  return process && ["fdm", "sla", "sls", "mjf", "im"].includes(process) ? "coarse" : "medium";
}

/**
 * Identify a likely screw clearance hole: the screw whose fine-to-coarse
 * clearance range contains the hole diameter (within `slack` mm either side).
 */
export function matchClearanceHole(diameter: number, slack = 0.05): { screw: Screw; series: "fine" | "medium" | "coarse" } | null {
  let best: { screw: Screw; series: "fine" | "medium" | "coarse"; err: number } | null = null;
  for (const s of SCREWS) {
    if (diameter < s.fine - slack || diameter > s.coarse + slack) continue;
    for (const series of ["fine", "medium", "coarse"] as const) {
      const err = Math.abs(diameter - s[series]);
      if (!best || err < best.err) best = { screw: s, series, err };
    }
  }
  return best ? { screw: best.screw, series: best.series } : null;
}

export function screwBySize(size: string): Screw | undefined {
  return SCREWS.find((s) => s.size.toLowerCase() === size.trim().toLowerCase());
}
