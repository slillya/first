// Clearance holes. Metric: the ISO 273 fine / medium / coarse series. Inch: the close / normal / loose
// series of ASME B18.2.8. Typed from recall (V0); sizes whose values I am not sure of are left out.
// Inch rows: 1/4 to 1 in are the ones I know best; #8 and #10 are less certain (see report).
import { IN, Table, table, parseFraction, inchSpelling } from "./types";

export type MetricFit = "fine" | "medium" | "coarse";
export type InchFit = "close" | "normal" | "loose";
export interface ClearanceRow {
  system: "metric" | "inch";
  nominal: string; // "M6" or "0.250"
  label: string; // "M6", "1/4"
  fits: Record<string, number>; // class -> diameter, mm
}

// [size, fine, medium, coarse] in mm
const METRIC: [string, number, number, number][] = [
  ["M1", 1.1, 1.2, 1.3], ["M1.2", 1.3, 1.4, 1.5], ["M1.4", 1.5, 1.6, 1.8], ["M1.6", 1.7, 1.8, 2.0],
  ["M1.8", 1.9, 2.0, 2.1], ["M2", 2.2, 2.4, 2.6], ["M2.5", 2.7, 2.9, 3.1], ["M3", 3.2, 3.4, 3.6],
  ["M3.5", 3.7, 3.9, 4.2], ["M4", 4.3, 4.5, 4.8], ["M5", 5.3, 5.5, 5.8], ["M6", 6.4, 6.6, 7.0],
  ["M7", 7.4, 7.6, 8.0], ["M8", 8.4, 9, 10], ["M10", 10.5, 11, 12], ["M12", 13, 13.5, 14.5],
  ["M14", 15, 15.5, 16.5], ["M16", 17, 17.5, 18.5], ["M18", 19, 20, 21], ["M20", 21, 22, 24],
  ["M22", 23, 24, 26], ["M24", 25, 26, 28], ["M27", 28, 30, 32], ["M30", 31, 33, 35],
  ["M33", 34, 36, 38], ["M36", 37, 39, 42],
];
// [size name, close, normal, loose] in inches
const INCH: [string, number, number, number][] = [
  ["#8", 0.172, 0.177, 0.187], ["#10", 0.196, 0.201, 0.221],
  ["1/4", 0.257, 0.266, 0.281], ["5/16", 0.323, 0.332, 0.344], ["3/8", 0.386, 0.397, 0.406],
  ["1/2", 33 / 64, 17 / 32, 9 / 16], ["9/16", 37 / 64, 19 / 32, 5 / 8], ["5/8", 41 / 64, 21 / 32, 11 / 16],
  ["3/4", 49 / 64, 25 / 32, 13 / 16], ["7/8", 57 / 64, 29 / 32, 15 / 16], ["1", 65 / 64, 33 / 32, 17 / 16],
];
const inchNominal = (s: string) => (s.startsWith("#") ? 0.06 + 0.013 * Number(s.slice(1)) : parseFraction(s));

export const CLEARANCE_TABLE: Table<ClearanceRow> = table("clearance holes", "defined values", "V0", [
  ...METRIC.map(([s, f, m, c]): ClearanceRow => ({ system: "metric", nominal: s, label: s, fits: { fine: f, medium: m, coarse: c } })),
  ...INCH.map(([s, c, n, l]): ClearanceRow => ({
    system: "inch", nominal: inchSpelling(inchNominal(s)), label: s, fits: { close: c * IN, normal: n * IN, loose: l * IN },
  })),
]);
export const CLEARANCE_ROWS = CLEARANCE_TABLE.rows;
export const METRIC_FITS: MetricFit[] = ["fine", "medium", "coarse"];
export const INCH_FITS: InchFit[] = ["close", "normal", "loose"];

/** Clearance hole diameter in mm for a nominal size ("M6", "0.250") and class. */
export function clearanceHole(nominal: string, cls: string): number | undefined {
  return CLEARANCE_ROWS.find((r) => r.nominal === nominal)?.fits[cls];
}
