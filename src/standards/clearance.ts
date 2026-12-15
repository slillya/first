// Clearance holes, three separate series with their own names (they were once mixed under one set of names,
// which made "#10 normal clearance" 0.201 in, a value that belongs to the shop chart):
//   metric  : ISO 273 fine / medium / coarse
//   inch-asme: ASME B18.2.8 close / normal / loose
//   inch-shop: the close / free columns printed on common tap-drill charts
// All typed from recall (V0). Each row carries its provenance and confirmed: false. A disputed row stays in the
// table but is left out of identification until it is settled.
import { Table, table, inchSpelling, parseFraction, RowProvenance } from "./types";
import { drillByName } from "./drills";

export type ClearanceSeries = "metric" | "inch-asme" | "inch-shop";
export interface ClearanceRow extends RowProvenance {
  series: ClearanceSeries;
  system: "metric" | "inch";
  nominal: string; // "M6" or "0.250"
  label: string; // "M6", "1/4", "#10"
  fits: Record<string, number>; // class -> diameter, mm
  /**
   * Cells (class -> ...) on which an independently written list disagrees. A disputed cell keeps the table's value in
   * `fits`, records that value as `table` and every other list's value in `others`; a test requires the cell to equal
   * `table` or one of `others` (a third value fails). A disputed cell is left out of identification until a published
   * source decides it. status is "disputed" exactly when this is non-empty.
   */
  disputes?: Record<string, { table: number; others: { list: string; value: number }[] }>;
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
const L1 = "second-author", L2 = "second-author-2";
/** M1.8: 1.9 / 2.0 / 2.1 here, 2.0 / 2.1 / 2.2 in both other lists. */
const METRIC_DISPUTES: Record<string, Record<string, { table: number; others: { list: string; value: number }[] }>> = {
  "M1.8": { fine: { table: 1.9, others: [{ list: L1, value: 2.0 }, { list: L2, value: 2.0 }] }, medium: { table: 2.0, others: [{ list: L1, value: 2.1 }, { list: L2, value: 2.1 }] }, coarse: { table: 2.1, others: [{ list: L1, value: 2.2 }, { list: L2, value: 2.2 }] } },
};

// Inch values are stored as the drill they are (a number, letter or fraction name), never as a 4-place decimal,
// so each equals the drill table's value exactly. [size, then one drill name per class]
// ASME B18.2.8: close, normal, loose
const ASME: [string, string, string, string][] = [
  ["#0", "#51", "#48", "3/32"], ["#1", "#46", "#43", "#37"], ["#2", "3/32", "#38", "#32"], ["#3", "#36", "#32", "#30"],
  ["#4", "#31", "#30", "#27"], ["#5", "9/64", "5/32", "11/64"], ["#6", "#23", "#18", "#13"], ["#8", "#15", "#9", "#3"],
  ["#10", "#5", "#2", "B"], ["1/4", "17/64", "9/32", "19/64"], ["5/16", "21/64", "11/32", "23/64"], ["3/8", "25/64", "13/32", "27/64"],
  ["7/16", "29/64", "15/32", "31/64"], ["1/2", "17/32", "9/16", "39/64"], ["5/8", "21/32", "11/16", "47/64"],
  ["3/4", "25/32", "13/16", "29/32"], ["7/8", "29/32", "15/16", "1-1/32"], ["1", "1-1/32", "1-3/32", "1-5/32"],
];
// ASME cells where the second list (second-author-2) names a different drill: [size, class, the other list's drill]
const ASME_OTHER: [string, string, string][] = [
  ["#4", "close", "1/8"], ["#8", "normal", "#10"], ["1/4", "loose", "5/16"], ["5/16", "loose", "3/8"], ["3/8", "loose", "7/16"], ["7/16", "loose", "1/2"],
  ["1/2", "loose", "5/8"], ["5/8", "close", "41/64"], ["5/8", "loose", "3/4"], ["3/4", "close", "49/64"], ["3/4", "loose", "15/16"],
  ["7/8", "close", "57/64"], ["7/8", "loose", "1-1/16"], ["1", "close", "1-1/64"], ["1", "loose", "1-1/4"],
];
// shop chart: close, free
const SHOP: [string, string, string][] = [
  ["#2", "#43", "#41"], ["#4", "#32", "#30"], ["#5", "#30", "#29"], ["#6", "#27", "#25"], ["#8", "#18", "#16"],
  ["#10", "#9", "#7"], ["#12", "#2", "#1"], ["1/4", "F", "H"], ["5/16", "P", "Q"], ["3/8", "W", "X"],
  ["7/16", "29/64", "15/32"], ["1/2", "33/64", "17/32"], ["9/16", "37/64", "19/32"], ["5/8", "41/64", "21/32"],
  ["3/4", "49/64", "25/32"], ["7/8", "57/64", "29/32"], ["1", "1-1/64", "1-1/32"],
];
const SHOP_AGREE = new Set(["#8", "#10", "1/4", "5/16", "3/8"]);
const mmOf = (name: string): number => {
  const d = drillByName(name);
  if (!d) throw new Error(`clearance table names an unknown drill ${name}`);
  return d.diameter;
};

const asmeDisputes = (s: string, drills: Record<string, string>): ClearanceRow["disputes"] => {
  const out: NonNullable<ClearanceRow["disputes"]> = {};
  for (const [size, cls, other] of ASME_OTHER) if (size === s) out[cls] = { table: mmOf(drills[cls]), others: [{ list: L2, value: mmOf(other) }] };
  return Object.keys(out).length ? out : undefined;
};

const inchNom = (s: string) => (s.startsWith("#") ? 0.06 + 0.013 * Number(s.slice(1)) : parseFraction(s));

export const CLEARANCE_TABLE: Table<ClearanceRow> = table("clearance holes", "defined values", "V0", [
  ...METRIC.map(([s, f, m, c]): ClearanceRow => {
    const disputes = METRIC_DISPUTES[s];
    return {
      series: "metric", system: "metric", nominal: s, label: s, fits: { fine: f, medium: m, coarse: c }, confirmed: false,
      status: disputes ? "disputed" : "recall", ...(disputes ? { disputes } : {}),
      basis: disputes ? "ISO 273 recall; disputed between recalls (1.9/2.0/2.1 here against 2.0/2.1/2.2 in both other lists), no source" : `ISO 273 ${REC}`,
    };
  }),
  ...ASME.map(([s, c, n, l]): ClearanceRow => {
    const disputes = asmeDisputes(s, { close: c, normal: n, loose: l });
    return {
      series: "inch-asme", system: "inch", nominal: inchSpelling(inchNom(s)), label: s, fits: { close: mmOf(c), normal: mmOf(n), loose: mmOf(l) }, confirmed: false,
      status: disputes ? "disputed" : s === "1/4" ? "secondhand" : "recall", ...(disputes ? { disputes } : {}),
      basis: disputes ? `ASME B18.2.8 recall; the cells ${Object.keys(disputes).join(", ")} differ from the second list, no source${s === "1/4" ? "; the row agrees with one secondhand quote (0.266 / 0.281 / 0.297), which supports the table values and settles nothing" : ""}` : s === "1/4" ? "ASME B18.2.8, 1/4 row from a secondhand quote (0.266 / 0.281 / 0.297)" : `ASME B18.2.8 ${REC}`,
    };
  }),
  ...SHOP.map(([s, c, f]): ClearanceRow => ({
    series: "inch-shop", system: "inch", nominal: inchSpelling(inchNom(s)), label: s, fits: { close: mmOf(c), free: mmOf(f) }, confirmed: false,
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
/** Is this cell (series, nominal, class) disputed between independently written lists? */
export function clearanceCellDisputed(row: ClearanceRow, cls: string): boolean {
  return row.disputes !== undefined && Object.hasOwn(row.disputes, cls);
}
export function clearanceRow(series: ClearanceSeries, nominal: string): ClearanceRow | undefined {
  return CLEARANCE_ROWS.find((r) => r.series === series && r.nominal === nominal);
}
