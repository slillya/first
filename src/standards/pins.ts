// Dowel pin nominal diameters. Typed from recall (V0). A dowel hole is modelled at the pin's nominal diameter.
import { IN, Table, table, parseFraction, inchSpelling } from "./types";

export interface PinRow { system: "metric" | "inch"; size: string; label: string; diameter: number } // mm
const METRIC = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20, 25];
const INCH = ["1/16", "3/32", "1/8", "5/32", "3/16", "7/32", "1/4", "5/16", "3/8", "7/16", "1/2", "5/8", "3/4", "1"];
export const PINS_TABLE: Table<PinRow> = table("dowel pins", "defined values", "V0", [
  ...METRIC.map((d): PinRow => ({ system: "metric", size: String(d), label: `${d} mm`, diameter: d })),
  ...INCH.map((s): PinRow => ({ system: "inch", size: inchSpelling(parseFraction(s)), label: s, diameter: parseFraction(s) * IN })),
]);
