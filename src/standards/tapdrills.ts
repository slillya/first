// Tap drills. The rule: the percentage of thread left by a drill of diameter d is
// (D - d) / (1.299038 P); choose, from the drills of the thread's system, the one nearest
// 75%, ties to the larger drill. The rule is NOT adjusted to match published charts.
// TAP_DRILL_CHART is a typed list of what published tap drill charts give for common sizes,
// as recalled (V0, unconfirmed). Where the chart and the rule disagree, the chart wins through
// TAP_DRILL_OVERRIDES, each with its reason. A test prints every disagreement.
import { Drill, INCH_DRILLS, METRIC_TAP_DRILLS } from "./drills";

export const THREAD_HEIGHT_FACTOR = 1.299038; // 2 * 5/8 * H... : (D - d)/(1.299038 P) is percent thread
export const TARGET_PERCENT = 75;

export function percentThread(D: number, P: number, d: number): number {
  return ((D - d) / (THREAD_HEIGHT_FACTOR * P)) * 100;
}

/** Rule drill: nearest to 75% in the given pool; ties (within 1e-9 mm of equal distance) go to the larger drill. */
export function ruleDrill(D: number, P: number, system: "unified" | "metric"): Drill {
  const pool = system === "unified" ? INCH_DRILLS : METRIC_TAP_DRILLS;
  let best = pool[0], bestErr = Infinity;
  for (const d of pool) {
    const err = Math.abs(percentThread(D, P, d.diameter) - TARGET_PERCENT);
    if (err < bestErr - 1e-9 || (Math.abs(err - bestErr) <= 1e-9 && d.diameter > best.diameter)) { best = d; bestErr = err; }
  }
  return best;
}

/** Published chart values: inch threads give a drill name, metric threads give mm. */
export const TAP_DRILL_CHART: Record<string, string | number> = {
  // unified coarse
  "#1-64": "#53", "#2-56": "#50", "#3-48": "#47", "#4-40": "#43", "#5-40": "#38", "#6-32": "#36",
  "#8-32": "#29", "#10-24": "#25", "#12-24": "#16", "1/4-20": "#7", "5/16-18": "F", "3/8-16": "5/16",
  "7/16-14": "U", "1/2-13": "27/64", "9/16-12": "31/64", "5/8-11": "17/32", "3/4-10": "21/32",
  "7/8-9": "49/64", "1-8": "7/8", "1-1/8-7": "63/64", "1-1/4-7": "1-7/64", "1-3/8-6": "1-7/32", "1-1/2-6": "1-11/32",
  // unified fine
  "#0-80": "3/64", "#1-72": "#53", "#2-64": "#50", "#3-56": "#45", "#4-48": "#42", "#5-44": "#37",
  "#6-40": "#33", "#8-36": "#29", "#10-32": "#21", "#12-28": "#14", "1/4-28": "#3", "5/16-24": "I",
  "3/8-24": "Q", "7/16-20": "25/64", "1/2-20": "29/64", "9/16-18": "33/64", "5/8-18": "37/64",
  "3/4-16": "11/16", "7/8-14": "13/16", "1-12": "59/64", "1-1/8-12": "1-3/64", "1-1/4-12": "1-11/64",
  "1-3/8-12": "1-19/64", "1-1/2-12": "1-27/64",
  // metric coarse (mm)
  "M1x0.25": 0.75, "M1.2x0.25": 0.95, "M1.4x0.3": 1.1, "M1.6x0.35": 1.25, "M2x0.4": 1.6, "M2.5x0.45": 2.05,
  "M3x0.5": 2.5, "M3.5x0.6": 2.9, "M4x0.7": 3.3, "M5x0.8": 4.2, "M6x1": 5.0, "M7x1": 6.0, "M8x1.25": 6.8,
  "M10x1.5": 8.5, "M12x1.75": 10.2, "M14x2": 12.0, "M16x2": 14.0, "M18x2.5": 15.5, "M20x2.5": 17.5,
  "M22x2.5": 19.5, "M24x3": 21.0, "M27x3": 24.0, "M30x3.5": 26.5, "M33x3.5": 29.5, "M36x4": 32.0,
  "M39x4": 35.0, "M42x4.5": 37.5, "M45x4.5": 40.5, "M48x5": 43.0, "M52x5": 47.0, "M56x5.5": 50.5,
  "M60x5.5": 54.5, "M64x6": 58.0,
  // metric fine (mm)
  "M8x1": 7.0, "M10x1.25": 8.8, "M10x1": 9.0, "M12x1.5": 10.5, "M12x1.25": 10.8, "M14x1.5": 12.5,
  "M16x1.5": 14.5, "M18x1.5": 16.5, "M20x1.5": 18.5, "M20x2": 18.0, "M22x1.5": 20.5, "M24x2": 22.0,
};

export interface TapDrillOverride { drill: string | number; reason: string }
/** Where the typed chart and the 75% rule differ, the chart wins. Each entry says why. */
export const TAP_DRILL_OVERRIDES: Record<string, TapDrillOverride> = {
  "M1x0.25": { drill: 0.75, reason: "chart gives a 0.75 mm drill (ISO D - P); the 0.1 mm stepping has no 0.75, the rule takes 0.8 (61.6% thread)" },
  "M1.2x0.25": { drill: 0.95, reason: "chart gives a 0.95 mm drill (D - P); the rule takes 1.0 from the 0.1 mm stepping (61.6% thread)" },
  "M1.6x0.35": { drill: 1.25, reason: "chart gives a 1.25 mm drill (D - P); the rule takes 1.3 from the 0.1 mm stepping (66% thread)" },
  "M2.5x0.45": { drill: 2.05, reason: "chart gives a 2.05 mm drill (D - P = 2.05); the rule takes 2.1 (68% thread)" },
  "M12x1.75": { drill: 10.2, reason: "chart gives 10.2 (D - P = 10.25 rounded down); the rule takes 10.3 (74.8% against 77.7% for 10.2)" },
  "M14x2": { drill: 12.0, reason: "chart gives 12.0 (D - P); the rule takes 12.1 (73.1% thread against 77% for 12.0)" },
};
