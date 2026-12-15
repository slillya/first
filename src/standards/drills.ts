// Drill size tables. Number and letter sizes are defined values with no formula (V0, typed
// from recall). Fractional (n/64 in) and metric (0.1 and 0.5 mm steps) are generated (V1).
import { IN, Table, table, parseFraction } from "./types";

export type DrillSeries = "number" | "letter" | "fraction" | "metric";
export interface Drill {
  name: string; // "#7", "F", "27/64", "5.1"
  series: DrillSeries;
  diameter: number; // mm
  inches: number | null; // null for metric drills
}

// Number drills #1..#80, diameters in inches.
const NUMBER_IN: number[] = [
  0.2280, 0.2210, 0.2130, 0.2090, 0.2055, 0.2040, 0.2010, 0.1990, 0.1960, 0.1935, // 1-10
  0.1910, 0.1890, 0.1850, 0.1820, 0.1800, 0.1770, 0.1730, 0.1695, 0.1660, 0.1610, // 11-20
  0.1590, 0.1570, 0.1540, 0.1520, 0.1495, 0.1470, 0.1440, 0.1405, 0.1360, 0.1285, // 21-30
  0.1200, 0.1160, 0.1130, 0.1110, 0.1100, 0.1065, 0.1040, 0.1015, 0.0995, 0.0980, // 31-40
  0.0960, 0.0935, 0.0890, 0.0860, 0.0820, 0.0810, 0.0785, 0.0760, 0.0730, 0.0700, // 41-50
  0.0670, 0.0635, 0.0595, 0.0550, 0.0520, 0.0465, 0.0430, 0.0420, 0.0410, 0.0400, // 51-60
  0.0390, 0.0380, 0.0370, 0.0360, 0.0350, 0.0330, 0.0320, 0.0310, 0.0292, 0.0280, // 61-70
  0.0260, 0.0250, 0.0240, 0.0225, 0.0210, 0.0200, 0.0180, 0.0160, 0.0145, 0.0135, // 71-80
];
const LETTER_IN: Record<string, number> = {
  A: 0.234, B: 0.238, C: 0.242, D: 0.246, E: 0.250, F: 0.257, G: 0.261, H: 0.266, I: 0.272,
  J: 0.277, K: 0.281, L: 0.290, M: 0.295, N: 0.302, O: 0.316, P: 0.323, Q: 0.332, R: 0.339,
  S: 0.348, T: 0.358, U: 0.368, V: 0.377, W: 0.386, X: 0.397, Y: 0.404, Z: 0.413,
};

const inchDrill = (name: string, series: DrillSeries, inches: number): Drill => ({ name, series, diameter: inches * IN, inches });

export const NUMBER_DRILLS: Drill[] = NUMBER_IN.map((d, i) => inchDrill(`#${i + 1}`, "number", d));
export const LETTER_DRILLS: Drill[] = Object.entries(LETTER_IN).map(([n, d]) => inchDrill(n, "letter", d));

function fractional(from64: number, to64: number): Drill[] {
  const out: Drill[] = [];
  for (let n = from64; n <= to64; n++) {
    // reduce n/64 to lowest terms; whole inches written as "1-1/64"
    let num = n, den = 64;
    while (num % 2 === 0 && den > 1) { num /= 2; den /= 2; }
    const whole = Math.floor(n / 64);
    const name = den === 1 ? `${num}` : whole > 0 ? `${whole}-${num - whole * den}/${den}` : `${num}/${den}`;
    out.push(inchDrill(name, "fraction", n / 64));
  }
  return out;
}
/** 1/64 to 1 in by 64ths (64 drills). */
export const FRACTIONAL_DRILLS: Drill[] = fractional(1, 64);
/** Extension used only when choosing tap drills for threads larger than 1 in: 1-1/64 to 1-1/2 in. */
export const FRACTIONAL_DRILLS_OVER_1IN: Drill[] = fractional(65, 96);

function metric(from10: number, to10: number, step10: number): Drill[] {
  const out: Drill[] = [];
  for (let v = from10; v <= to10 + 1e-9; v += step10) {
    const mm = Math.round(v) / 10;
    out.push({ name: mm.toFixed(1), series: "metric", diameter: mm, inches: null });
  }
  return out;
}
/** 0.3 to 13.0 mm by 0.1 mm, then 13.5 to 25 mm by 0.5 mm. */
export const METRIC_DRILLS: Drill[] = [...metric(3, 130, 1), ...metric(135, 250, 5)];
/** Extension used only for tap drills of threads above M27: 25.5 to 70 mm by 0.5 mm. */
export const METRIC_DRILLS_OVER_25: Drill[] = metric(255, 700, 5);

/** Drills searched for inch threads: number, letter and fractional (plus the over-1-in extension). */
export const INCH_DRILLS: Drill[] = [...NUMBER_DRILLS, ...LETTER_DRILLS, ...FRACTIONAL_DRILLS, ...FRACTIONAL_DRILLS_OVER_1IN];
/** Drills searched for metric threads. */
export const METRIC_TAP_DRILLS: Drill[] = [...METRIC_DRILLS, ...METRIC_DRILLS_OVER_25];
export const ALL_DRILLS: Drill[] = [...NUMBER_DRILLS, ...LETTER_DRILLS, ...FRACTIONAL_DRILLS, ...METRIC_DRILLS];

export const DRILL_TABLES = {
  number: table("number drills #1-#80", "defined values", "V0", NUMBER_DRILLS),
  letter: table("letter drills A-Z", "defined values", "V0", LETTER_DRILLS),
  fraction: table("fractional drills 1/64-1 in", "formula", "V1", FRACTIONAL_DRILLS),
  metric: table("metric drills 0.3-25 mm", "formula", "V1", METRIC_DRILLS),
} satisfies Record<string, Table<Drill>>;

export interface NearDrill { drill: Drill; delta: number } // delta = drill - mm (signed, mm)
/** The n drills nearest to a diameter. `set` limits the search: all (default), inch or metric. */
export function nearestDrills(mm: number, n: number, set: "all" | "inch" | "metric" = "all"): NearDrill[] {
  const pool = set === "inch" ? INCH_DRILLS : set === "metric" ? METRIC_TAP_DRILLS : ALL_DRILLS;
  return pool
    .map((drill) => ({ drill, delta: drill.diameter - mm }))
    .sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta) || b.drill.diameter - a.drill.diameter)
    .slice(0, n);
}

const BY_NAME = new Map<string, Drill>();
for (const d of [...NUMBER_DRILLS, ...LETTER_DRILLS, ...FRACTIONAL_DRILLS, ...FRACTIONAL_DRILLS_OVER_1IN]) BY_NAME.set(d.name, d);
/** Look up an inch drill by its name: "#7", "F", "27/64", "1-27/64". */
export function drillByName(name: string): Drill | undefined {
  return BY_NAME.get(name);
}
export { parseFraction };
