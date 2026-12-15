// Sheet-metal gauges and common sheet and plate thicknesses. Thicknesses in mm; gauge names are names.
// Steel MSG, stainless (US standard) and galvanised gauges are typed from recall (V0).
// Aluminium Brown and Sharpe (AWG) is generated: d = 0.005 * 92^((36 - n)/39) inch (V1).
import { IN, Table, table, parseFraction, inchSpelling } from "./types";

export interface Gauge { system: string; gauge: number; thicknessIn: number; thickness: number } // thickness mm
const g = (system: string, entries: [number, number][]): Gauge[] =>
  entries.map(([n, t]) => ({ system, gauge: n, thicknessIn: t, thickness: t * IN }));

const MSG: [number, number][] = [
  [3, .2391], [4, .2242], [5, .2092], [6, .1943], [7, .1793], [8, .1644], [9, .1495], [10, .1345], [11, .1196], [12, .1046],
  [13, .0897], [14, .0747], [15, .0673], [16, .0598], [17, .0538], [18, .0478], [19, .0418], [20, .0359], [21, .0329],
  [22, .0299], [23, .0269], [24, .0239], [25, .0209], [26, .0179], [27, .0164], [28, .0149], [29, .0135], [30, .0120],
  [31, .0105], [32, .0097], [33, .0090], [34, .0082], [35, .0075], [36, .0067], [37, .0064], [38, .0060],
];
// stainless sheet gauges as commonly listed (US standard fractions of an inch)
const STAINLESS: [number, number][] = [
  [7, 3 / 16], [8, 11 / 64], [9, 5 / 32], [10, 9 / 64], [11, 1 / 8], [12, 7 / 64], [13, 3 / 32], [14, 5 / 64], [16, 1 / 16],
  [18, 1 / 20], [20, 3 / 80], [22, 1 / 32], [24, 1 / 40],
];
const GALV: [number, number][] = [
  [8, .1681], [9, .1532], [10, .1382], [11, .1233], [12, .1084], [13, .0934], [14, .0785], [15, .0710], [16, .0635],
  [17, .0575], [18, .0516], [19, .0456], [20, .0396], [21, .0366], [22, .0336], [23, .0306], [24, .0276], [25, .0247],
  [26, .0217], [27, .0187], [28, .0172], [29, .0157], [30, .0142],
];
const AWG: [number, number][] = [];
for (let n = 1; n <= 30; n++) AWG.push([n, Math.round(0.005 * Math.pow(92, (36 - n) / 39) * 1e4) / 1e4]);

export const GAUGE_TABLES = {
  "steel-msg": table("steel Manufacturers' Standard Gauge", "defined values", "V0", g("steel-msg", MSG)),
  stainless: table("stainless sheet gauge", "defined values", "V0", g("stainless", STAINLESS)),
  galvanised: table("galvanised sheet gauge", "defined values", "V0", g("galvanised", GALV)),
  "aluminium-bs": table("aluminium Brown and Sharpe", "formula", "V1", g("aluminium-bs", AWG)),
} satisfies Record<string, Table<Gauge>>;
export const GAUGE_SYSTEMS = Object.keys(GAUGE_TABLES) as (keyof typeof GAUGE_TABLES)[];
export function gaugeThickness(system: keyof typeof GAUGE_TABLES, gauge: number): number | undefined {
  return (Object.hasOwn(GAUGE_TABLES, system) ? GAUGE_TABLES[system] : undefined)?.rows.find((r) => r.gauge === gauge)?.thickness;
}

export interface Thickness { series: string; system: "metric" | "inch"; size: string; nominal: number; thickness: number; note?: string } // mm
const mm = (series: string, list: number[]): Thickness[] => list.map((t) => ({ series, system: "metric", size: String(t), nominal: t, thickness: t }));
const inch = (series: string, list: string[]): Thickness[] =>
  list.map((s) => ({ series, system: "inch", size: inchSpelling(parseFraction(s)), nominal: parseFraction(s) * IN, thickness: parseFraction(s) * IN }));

export const SHEET_METRIC = table("metric sheet thicknesses", "defined values", "V0", mm("sheet", [0.5, 0.6, 0.8, 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6]));
export const PLATE_METRIC = table("metric plate thicknesses", "defined values", "V0", mm("plate", [6, 8, 10, 12, 15, 16, 20, 25, 30, 40, 50]));
export const PLATE_INCH = table("inch plate fractions", "defined values", "V0",
  inch("plate", ["1/8", "3/16", "1/4", "5/16", "3/8", "1/2", "5/8", "3/4", "7/8", "1", "1-1/4", "1-1/2", "2"]));

// plywood: US sanded sheathing-type nominal inch size against typical actual thickness
const PLY: [string, string][] = [["1/4", "7/32"], ["3/8", "11/32"], ["1/2", "15/32"], ["5/8", "19/32"], ["3/4", "23/32"]];
export const PLYWOOD_INCH = table("plywood nominal against actual (inch)", "defined values", "V0",
  PLY.map(([n, a]): Thickness => ({
    series: "plywood", system: "inch", size: inchSpelling(parseFraction(n)), nominal: parseFraction(n) * IN, thickness: parseFraction(a) * IN, note: `nominal ${n} in, actual ${a} in`,
  })));
export const PLYWOOD_METRIC = table("plywood thicknesses (metric, birch)", "defined values", "V0", mm("plywood", [3, 4, 6, 9, 12, 15, 18, 21]));
export const ACRYLIC_METRIC = table("acrylic sheet (metric)", "defined values", "V0", mm("acrylic", [1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25]));
export const ACRYLIC_INCH = table("acrylic sheet (inch)", "defined values", "V0", inch("acrylic", ["1/16", "1/8", "3/16", "1/4", "3/8", "1/2", "3/4", "1"]));
export const MDF_METRIC = table("MDF sheet (metric)", "defined values", "V0", mm("mdf", [3, 6, 9, 12, 15, 16, 18, 19, 22, 25]));
export const MDF_INCH = table("MDF sheet (inch)", "defined values", "V0", inch("mdf", ["1/4", "3/8", "1/2", "5/8", "3/4"]));

export const THICKNESS_TABLES: Table<Thickness>[] = [
  SHEET_METRIC, PLATE_METRIC, PLATE_INCH, PLYWOOD_INCH, PLYWOOD_METRIC, ACRYLIC_METRIC, ACRYLIC_INCH, MDF_METRIC, MDF_INCH,
];
