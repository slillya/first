// Clearance holes, three separate series with their own names (they were once mixed under one set of names,
// which made "#10 normal clearance" 0.201 in, a value that belongs to the shop chart):
//   metric  : ISO 273 fine / medium / coarse
//   inch-asme: ASME B18.2.8 close / normal / loose
//   inch-shop: the close / free columns printed on common tap-drill charts
// All typed from recall (V0). Each row carries its provenance and confirmed: false. A disputed row stays in the
// table but is left out of identification until it is settled.
import { IN, Table, table, inchSpelling, parseFraction, RowProvenance } from "./types";

export type ClearanceSeries = "metric" | "inch-asme" | "inch-shop";
export interface ClearanceRow extends RowProvenance {
  series: ClearanceSeries;
  system: "metric" | "inch";
  nominal: string; // "M6" or "0.250"
  label: string; // "M6", "1/4", "#10"
  fits: Record<string, number>; // class -> diameter, mm
}

const REC = "recall";
// [size, fine, medium, coarse] mm
const METRIC: [string, number, number, number][] = [
  ["M1", 1.1, 1.2, 1.3], ["M1.2", 1.3, 1.4, 1.5], ["M1.4", 1.5, 1.6, 1.8], ["M1.6", 1.7, 1.8, 2.0],
  ["M1.8", 1.9, 2.0, 2.1], ["M2", 2.2, 2.4, 2.6], ["M2.5", 2.7, 2.9, 3.1], ["M3", 3.2, 3.4, 3.6],
  ["M3.5", 3.7, 3.9, 4.2], ["M4", 4.3, 4.5, 4.8], ["M5", 5.3, 5.5, 5.8], ["M6", 6.4, 6.6, 7.0],
  ["M7", 7.4, 7.6, 8.0], ["M8", 8.4, 9, 10], ["M10", 10.5, 11, 12], ["M12", 13, 13.5, 14.5],
  ["M14", 15, 15.5, 16.5], ["M16", 17, 17.5, 18.5], ["M18", 19, 20, 21], ["M20", 21, 22, 24],
  ["M22", 23, 24, 26], ["M24", 25, 26, 28], ["M27", 28, 30, 32], ["M30", 31, 33, 35],
  ["M33", 34, 36, 38], ["M36", 37, 39, 42],
];
/** Rows whose values two people recall differently. M1.8: 1.9 / 2.0 / 2.1 here, 2.0 / 2.1 / 2.2 in the second list. */
const METRIC_DISPUTED = new Set(["M1.8"]);

// ASME B18.2.8 [size, close, normal, loose] inches
const ASME: [string, number, number, number][] = [
  ["#0", 0.067, 0.076, 0.0938], ["#1", 0.081, 0.089, 0.104], ["#2", 0.0938, 0.1015, 0.116], ["#3", 0.1065, 0.116, 0.1285],
  ["#4", 0.12, 0.1285, 0.144], ["#5", 0.1406, 0.1562, 0.1719], ["#6", 0.154, 0.1695, 0.185], ["#8", 0.18, 0.196, 0.213],
  ["#10", 0.2055, 0.221, 0.238], ["1/4", 0.2656, 0.2812, 0.2969], ["5/16", 0.3281, 0.3438, 0.3594], ["3/8", 0.3906, 0.4062, 0.4219],
  ["7/16", 0.4531, 0.4688, 0.4844], ["1/2", 0.5312, 0.5625, 0.6094], ["5/8", 0.6562, 0.6875, 0.7344],
  ["3/4", 0.7812, 0.8125, 0.9062], ["7/8", 0.9062, 0.9375, 1.0312], ["1", 1.0312, 1.0938, 1.1562],
];
const ASME_DISPUTED = new Set(["1/2", "5/8", "3/4", "7/8", "1"]);
// shop chart [size, close, free] inches
const SHOP: [string, number, number][] = [
  ["#2", 0.089, 0.096], ["#4", 0.116, 0.1285], ["#5", 0.1285, 0.136], ["#6", 0.144, 0.1495], ["#8", 0.1695, 0.177],
  ["#10", 0.196, 0.201], ["#12", 0.221, 0.228], ["1/4", 0.257, 0.266], ["5/16", 0.323, 0.332], ["3/8", 0.386, 0.397],
  ["7/16", 0.4531, 0.4688], ["1/2", 0.5156, 0.5312], ["9/16", 0.5781, 0.5938], ["5/8", 0.6406, 0.6562],
  ["3/4", 0.7656, 0.7812], ["7/8", 0.8906, 0.9062], ["1", 1.0156, 1.0312],
];
const SHOP_AGREE = new Set(["#8", "#10", "1/4", "5/16", "3/8"]);

const inchNom = (s: string) => (s.startsWith("#") ? 0.06 + 0.013 * Number(s.slice(1)) : parseFraction(s));

export const CLEARANCE_TABLE: Table<ClearanceRow> = table("clearance holes", "defined values", "V0", [
  ...METRIC.map(([s, f, m, c]): ClearanceRow => ({
    series: "metric", system: "metric", nominal: s, label: s, fits: { fine: f, medium: m, coarse: c }, confirmed: false,
    status: METRIC_DISPUTED.has(s) ? "disputed" : "recall",
    basis: METRIC_DISPUTED.has(s) ? "ISO 273 recall; disputed between two recalls (1.9/2.0/2.1 against 2.0/2.1/2.2), no source" : `ISO 273 ${REC}`,
  })),
  ...ASME.map(([s, c, n, l]): ClearanceRow => ({
    series: "inch-asme", system: "inch", nominal: inchSpelling(inchNom(s)), label: s, fits: { close: c * IN, normal: n * IN, loose: l * IN }, confirmed: false,
    status: ASME_DISPUTED.has(s) ? "disputed" : s === "1/4" ? "secondhand" : "recall",
    basis: ASME_DISPUTED.has(s) ? "ASME B18.2.8 recall; two recalls differ" : s === "1/4" ? "ASME B18.2.8, 1/4 row from a secondhand quote (0.266 / 0.281 / 0.297)" : `ASME B18.2.8 ${REC}`,
  })),
  ...SHOP.map(([s, c, f]): ClearanceRow => ({
    series: "inch-shop", system: "inch", nominal: inchSpelling(inchNom(s)), label: s, fits: { close: c * IN, free: f * IN }, confirmed: false,
    status: "recall", basis: SHOP_AGREE.has(s) ? "shop tap-drill chart close and free fit columns; agrees with two charts found by a reviewer" : "shop tap-drill chart close and free fit columns, recall",
  })),
], [
  "metric: ISO 273 fine, medium, coarse. inch-asme: ASME B18.2.8 close, normal, loose. inch-shop: the close and free columns of common tap-drill charts (free #10 = #7 drill = 0.201 in).",
  "The two inch series are different charts: never read one series' class as the other's.",
]);
export const CLEARANCE_ROWS = CLEARANCE_TABLE.rows;
export const METRIC_FITS = ["fine", "medium", "coarse"] as const;
export const ASME_FITS = ["close", "normal", "loose"] as const;
export const SHOP_FITS = ["close", "free"] as const;

/** Clearance hole diameter in mm for a series, nominal size ("M6", "0.250") and class. */
export function clearanceHole(series: ClearanceSeries, nominal: string, cls: string): number | undefined {
  const row = CLEARANCE_ROWS.find((r) => r.series === series && r.nominal === nominal);
  return row && Object.hasOwn(row.fits, cls) ? row.fits[cls] : undefined;
}
export function clearanceRow(series: ClearanceSeries, nominal: string): ClearanceRow | undefined {
  return CLEARANCE_ROWS.find((r) => r.series === series && r.nominal === nominal);
}
