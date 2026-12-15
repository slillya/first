// Cutter diameters, ER collet ranges, drill point angles, countersink angles. Typed from recall (V0).
import { IN, Table, table, parseFraction, inchSpelling } from "./types";

export interface CutterRow { kind: "end-mill" | "router-bit"; system: "inch" | "metric"; size: string; diameter: number } // mm
const em = (kind: CutterRow["kind"], inchList: string[], mmList: number[]): CutterRow[] => [
  ...inchList.map((s): CutterRow => ({ kind, system: "inch", size: inchSpelling(parseFraction(s)), diameter: parseFraction(s) * IN })),
  ...mmList.map((d): CutterRow => ({ kind, system: "metric", size: String(d), diameter: d })),
];
export const END_MILL_TABLE: Table<CutterRow> = table("end mill diameters", "defined values", "V0", em("end-mill",
  ["1/32", "1/16", "3/32", "1/8", "5/32", "3/16", "7/32", "1/4", "5/16", "3/8", "7/16", "1/2", "9/16", "5/8", "3/4", "7/8", "1"],
  [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 25]));
export const ROUTER_BIT_TABLE: Table<CutterRow> = table("router bit diameters", "defined values", "V0", em("router-bit",
  ["1/8", "3/16", "1/4", "5/16", "3/8", "1/2", "5/8", "3/4", "1"], [3, 4, 6, 8, 10, 12, 16, 20, 25]));

export interface ColletRange { name: string; minBore: number; maxBore: number } // mm, nominal collet bores
export const COLLET_TABLE: Table<ColletRange> = table("ER collets", "defined values", "V0", [
  { name: "ER11", minBore: 1, maxBore: 7 }, { name: "ER16", minBore: 1, maxBore: 10 },
  { name: "ER20", minBore: 1, maxBore: 13 }, { name: "ER25", minBore: 1, maxBore: 16 },
]);

export const DRILL_POINT_ANGLES = table("drill point angles (degrees)", "defined values", "V0", [
  { name: "general purpose", angle: 118 }, { name: "split point / hard materials", angle: 135 },
  { name: "carbide", angle: 140 }, { name: "spot", angle: 90 }, { name: "soft materials / plastics", angle: 90 },
]);
export const COUNTERSINK_ANGLES = table("countersink angles (degrees)", "defined values", "V0", [
  { name: "centre drill", angle: 60 }, { name: "inch flat head screw", angle: 82 }, { name: "metric flat head screw / deburr", angle: 90 },
  { name: "aircraft flush rivet", angle: 100 }, { name: "120 degree", angle: 120 },
]);
