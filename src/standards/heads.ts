// Fastener heads, nuts, bolts and washers. Typed from recall (V0): the sizes are facts but no published
// source is attached yet. Anything I am not sure of is left out (no inch counterbores, no inch washers).
import { IN, Table, table, parseFraction, inchSpelling } from "./types";

const inchNom = (s: string) => inchSpelling(s.startsWith("#") ? 0.06 + 0.013 * Number(s.slice(1)) : parseFraction(s));
const ni = (s: string) => (s.startsWith("#") ? 0.06 + 0.013 * Number(s.slice(1)) : parseFraction(s));

export interface SocketHeadRow {
  system: "metric" | "inch"; nominal: string; label: string;
  headDiameter: number; headHeight: number; hexKey: number; // mm
  cbDiameter: number | null; cbDepth: number | null; // counterbore, mm (null where not known)
}
// metric: [size, dk, k, s, cb dia, cb depth]
const SHCS_M: [string, number, number, number, number | null, number | null][] = [
  ["M1.6", 3.0, 1.6, 1.5, null, null], ["M2", 3.8, 2, 1.5, null, null], ["M2.5", 4.5, 2.5, 2, null, null],
  ["M3", 5.5, 3, 2.5, 6.5, 3.4], ["M4", 7, 4, 3, 8, 4.4], ["M5", 8.5, 5, 4, 10, 5.4], ["M6", 10, 6, 5, 11, 6.5],
  ["M8", 13, 8, 6, 15, 8.6], ["M10", 16, 10, 8, 18, 10.8], ["M12", 18, 12, 10, 20, 13], ["M14", 21, 14, 12, 24, 15],
  ["M16", 24, 16, 14, 26, 17.5], ["M20", 30, 20, 17, 33, 21.5], ["M24", 36, 24, 19, 40, 25.5],
  ["M30", 45, 30, 22, null, null], ["M36", 54, 36, 27, null, null],
];
// inch: [size, dk in, k in, key in]
const SHCS_I: [string, number, number, number][] = [
  ["#4", 0.183, 0.112, 7 / 64], ["#5", 0.205, 0.125, 1 / 8], ["#6", 0.226, 0.138, 9 / 64], ["#8", 0.270, 0.164, 5 / 32],
  ["#10", 0.312, 0.190, 3 / 16], ["1/4", 0.375, 0.250, 3 / 16], ["5/16", 0.469, 0.3125, 1 / 4], ["3/8", 0.562, 0.375, 5 / 16],
  ["7/16", 0.656, 0.4375, 3 / 8], ["1/2", 0.750, 0.500, 3 / 8], ["5/8", 0.938, 0.625, 1 / 2], ["3/4", 1.125, 0.750, 5 / 8],
  ["7/8", 1.312, 0.875, 3 / 4], ["1", 1.5, 1.0, 3 / 4],
];
export const SOCKET_HEAD_TABLE: Table<SocketHeadRow> = table("socket head cap screws", "defined values", "V0", [
  ...SHCS_M.map(([s, dk, k, key, cb, cd]): SocketHeadRow => ({ system: "metric", nominal: s, label: s, headDiameter: dk, headHeight: k, hexKey: key, cbDiameter: cb, cbDepth: cd })),
  ...SHCS_I.map(([s, dk, k, key]): SocketHeadRow => ({ system: "inch", nominal: inchNom(s), label: s, headDiameter: dk * IN, headHeight: k * IN, hexKey: key * IN, cbDiameter: null, cbDepth: null })),
]);

export interface FlatHeadRow {
  system: "metric" | "inch"; nominal: string; label: string;
  headDiameter: number; // mm: metric = practical maximum (2.1 D); inch = typical maximum
  theoreticalDiameter: number | null; // metric sharp-edge diameter (2.24 D)
  angle: number; // included angle, degrees
}
const FLAT_M = ["M3", "M4", "M5", "M6", "M8", "M10", "M12"];
const FLAT_I: [string, number][] = [["#10", 0.385], ["1/4", 0.507], ["5/16", 0.635], ["3/8", 0.762], ["1/2", 1.017]];
export const FLAT_HEAD_TABLE: Table<FlatHeadRow> = table("flat (countersunk) head screws", "defined values", "V0", [
  ...FLAT_M.map((s): FlatHeadRow => {
    const D = Number(s.slice(1));
    return { system: "metric", nominal: s, label: s, headDiameter: Math.round(2.1 * D * 100) / 100, theoreticalDiameter: Math.round(2.24 * D * 100) / 100, angle: 90 };
  }),
  ...FLAT_I.map(([s, dk]): FlatHeadRow => ({ system: "inch", nominal: inchNom(s), label: s, headDiameter: dk * IN, theoreticalDiameter: null, angle: 82 })),
]);

export interface HexRow {
  system: "metric" | "inch"; nominal: string; label: string;
  nutAcrossFlats: number | null; boltAcrossFlats: number | null; // mm
  nutThickness: number | null; boltHeadHeight: number | null; // mm
}
// metric: [size, AF, nut m, bolt head k]  (ISO 4032 / ISO 4017 style 1)
const HEX_M: [string, number, number | null, number | null][] = [
  ["M2", 4, null, null], ["M2.5", 5, null, null], ["M3", 5.5, 2.4, 2], ["M4", 7, 3.2, 2.8], ["M5", 8, 4.7, 3.5],
  ["M6", 10, 5.2, 4], ["M8", 13, 6.8, 5.3], ["M10", 16, 8.4, 6.4], ["M12", 18, 10.8, 7.5], ["M14", 21, 12.8, 8.8],
  ["M16", 24, 14.8, 10], ["M20", 30, 18, 12.5], ["M24", 36, 21.5, 15], ["M30", 46, 25.6, 18.7], ["M36", 55, 31, 22.5],
];
// inch: [size, nut AF, bolt AF] in inches; machine screw nuts have no bolt entry
const HEX_I: [string, number, number | null][] = [
  ["#4", 1 / 4, null], ["#6", 5 / 16, null], ["#8", 11 / 32, null], ["#10", 3 / 8, null],
  ["1/4", 7 / 16, 7 / 16], ["5/16", 1 / 2, 1 / 2], ["3/8", 9 / 16, 9 / 16], ["7/16", 11 / 16, 5 / 8], ["1/2", 3 / 4, 3 / 4],
  ["9/16", 7 / 8, 13 / 16], ["5/8", 15 / 16, 15 / 16], ["3/4", 9 / 8, 9 / 8], ["7/8", 21 / 16, 21 / 16], ["1", 3 / 2, 3 / 2],
];
export const HEX_TABLE: Table<HexRow> = table("hex nuts and bolts (across flats)", "defined values", "V0", [
  ...HEX_M.map(([s, af, m, k]): HexRow => ({ system: "metric", nominal: s, label: s, nutAcrossFlats: af, boltAcrossFlats: af, nutThickness: m, boltHeadHeight: k })),
  ...HEX_I.map(([s, n, b]): HexRow => ({ system: "inch", nominal: inchNom(s), label: s, nutAcrossFlats: n * IN, boltAcrossFlats: b === null ? null : b * IN, nutThickness: null, boltHeadHeight: null })),
]);

export interface WasherRow { nominal: string; innerDiameter: number; outerDiameter: number; thickness: number }
// ISO 7089 style plain washers, normal series (metric only)
const W: [string, number, number, number][] = [
  ["M3", 3.2, 7, 0.5], ["M4", 4.3, 9, 0.8], ["M5", 5.3, 10, 1], ["M6", 6.4, 12, 1.6], ["M8", 8.4, 16, 1.6],
  ["M10", 10.5, 20, 2], ["M12", 13, 24, 2.5], ["M16", 17, 30, 3], ["M20", 21, 37, 3], ["M24", 25, 44, 4],
];
export const WASHER_TABLE: Table<WasherRow> = table("plain washers (metric)", "defined values", "V0",
  W.map(([n, i, o, t]) => ({ nominal: n, innerDiameter: i, outerDiameter: o, thickness: t })));

export const socketHead = (nominal: string) => SOCKET_HEAD_TABLE.rows.find((r) => r.nominal === nominal);
export const flatHead = (nominal: string) => FLAT_HEAD_TABLE.rows.find((r) => r.nominal === nominal);
export const hexRow = (nominal: string) => HEX_TABLE.rows.find((r) => r.nominal === nominal);
export const washer = (nominal: string) => WASHER_TABLE.rows.find((r) => r.nominal === nominal);
