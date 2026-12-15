// Thread table, generated from compact series lists and the basic profile.
//  pitch diameter      D2 = D - 0.649519 P
//  internal minor      D1 = D - 1.082532 P
//  tensile stress area metric  (pi/4)(D - 0.938194 P)^2 ; unified (pi/4)(D - 0.9743 P)^2
// Number sizes: D = 0.060 + 0.013 N inches. Grade V1: formula plus hand-worked test values.
// The series lists are typed from recall of the standards; a wrong entry would show in the tests only
// where a hand value or spot check covers it.
import { DISPUTES } from "./disputes";
import { IN, Table, table, parseFraction, inchSpelling } from "./types";
import { drillByName, Drill } from "./drills";
import { percentThread, ruleDrill, TAP_DRILL_CHART, TAP_DRILL_OVERRIDES } from "./tapdrills";

export type ThreadSeries = "UNC" | "UNF" | "UNEF" | "metric coarse" | "metric fine";
export interface TapDrill { name: string; diameter: number; percent: number; source: "rule" | "chart-override" | "d-minus-p" }
export interface Thread {
  key: string; // thread-internal/<series>/<size>
  system: "unified" | "metric";
  series: ThreadSeries;
  keySeries: "UNC" | "UNF" | "UNEF" | "M";
  designation: string; // "1/4-20", "#10-32", "M6x1"
  nominal: string; // size without pitch: "0.250", "0.190", "M6"
  sizeKey: string; // "0.250-20", "M6x1"
  D: number; // major diameter, mm
  P: number; // pitch, mm
  tpi: number | null;
  pitchDiameter: number; // mm
  minorDiameter: number; // D1, mm
  stressArea: number; // mm2
  tapDrill: TapDrill; // after chart overrides
  ruleTapDrill: TapDrill; // the 75% rule alone
  isoTapDrill: number | null; // D - P, metric only
  /** other values an independent list gives for the tap drill (mm), when it differs from the one above and the list is sure or likely */
  tapDrillDisputes: { list: string; diameter: number; confidence: string }[];
}

const UNC = "#1-64 #2-56 #3-48 #4-40 #5-40 #6-32 #8-32 #10-24 #12-24 1/4-20 5/16-18 3/8-16 7/16-14 1/2-13 9/16-12 5/8-11 3/4-10 7/8-9 1-8 1-1/8-7 1-1/4-7 1-3/8-6 1-1/2-6";
const UNF = "#0-80 #1-72 #2-64 #3-56 #4-48 #5-44 #6-40 #8-36 #10-32 #12-28 1/4-28 5/16-24 3/8-24 7/16-20 1/2-20 9/16-18 5/8-18 3/4-16 7/8-14 1-12 1-1/8-12 1-1/4-12 1-3/8-12 1-1/2-12";
const UNEF = "#12-32 1/4-32 5/16-32 3/8-32 7/16-28 1/2-28 9/16-24 5/8-24 11/16-24 3/4-20 13/16-20 7/8-20 15/16-20 1-20";
// metric: "M<d>x<P>"
const M_COARSE = "M1x0.25 M1.2x0.25 M1.4x0.3 M1.6x0.35 M2x0.4 M2.5x0.45 M3x0.5 M3.5x0.6 M4x0.7 M5x0.8 M6x1 M7x1 M8x1.25 M10x1.5 M12x1.75 M14x2 M16x2 M18x2.5 M20x2.5 M22x2.5 M24x3 M27x3 M30x3.5 M33x3.5 M36x4 M39x4 M42x4.5 M45x4.5 M48x5 M52x5 M56x5.5 M60x5.5 M64x6";
const M_FINE = "M2x0.25 M2.5x0.35 M3x0.35 M4x0.5 M5x0.5 M6x0.75 M7x0.75 M8x0.75 M10x0.75 M12x1 M14x1.25 M16x1 M20x1 M24x1.5 M30x1.5 M8x1 M10x1.25 M10x1 M12x1.5 M12x1.25 M14x1.5 M16x1.5 M18x1.5 M20x1.5 M20x2 M22x1.5 M24x2 M27x2 M30x2 M33x2 M36x3 M39x3 M42x3 M45x3 M48x3 M52x3";

/** Major diameter in inches from a size name: "#10" -> 0.190, "1/4" -> 0.25, "1-1/8" -> 1.125. */
export function unifiedMajorInches(size: string): number {
  if (size.startsWith("#")) return Math.round((0.06 + 0.013 * Number(size.slice(1))) * 1e6) / 1e6;
  return parseFraction(size);
}

function metricStress(D: number, P: number) { return (Math.PI / 4) * (D - 0.938194 * P) ** 2; }
function unifiedStress(D: number, P: number) { return (Math.PI / 4) * (D - 0.9743 * P) ** 2; }

function resolveChart(designation: string, v: string | number, system: "unified" | "metric", D: number, P: number): TapDrill {
  let diameter: number, name: string;
  if (typeof v === "number") { diameter = v; name = `${v} mm`; }
  else {
    const dr = drillByName(v);
    if (!dr) throw new Error(`unknown drill ${v} for ${designation}`);
    diameter = dr.diameter; name = dr.name;
  }
  void system;
  return { name, diameter, percent: percentThread(D, P, diameter), source: "chart-override" };
}

/**
 * Metric threads with no value on the typed chart: D - P rounded to the nearest step charts use (0.05 mm up to 3 mm,
 * 0.1 mm above); when D - P lies midway between two steps (1e-9 tolerance) the step with the even last digit is taken
 * (x.25 goes down, x.75 goes up). This is the pattern of the seven published cells of that form the package can check
 * (M10x1.25 8.8, M12x1.25 10.8, M14x1.25 12.8, M6x0.75 5.2, M7x0.75 6.2, M8x0.75 7.2, M10x0.75 9.2), not a rule taken from a
 * standard. The 75% rule does not give it (it gave 2.7 mm for M3x0.35 where D - P gives 2.65). V0.
 */
export function minusPitchDrill(D: number, P: number): number {
  const v = D - P, step = v <= 3 + 1e-9 ? 0.05 : 0.1;
  const q = v / step, lo = Math.floor(q + 1e-9), frac = q - lo;
  let n: number;
  if (Math.abs(frac - 0.5) < 1e-9) n = lo % 2 === 0 ? lo : lo + 1; // midway: the even step
  else n = frac < 0.5 ? lo : lo + 1;
  return Math.round(n * step * 1e4) / 1e4;
}

function makeThread(system: "unified" | "metric", series: ThreadSeries, designation: string, sizeText: string, D: number, P: number, tpi: number | null): Thread {
  const keySeries = series === "UNC" || series === "UNF" || series === "UNEF" ? series : "M";
  const nominal = system === "unified" ? inchSpelling(unifiedMajorInches(sizeText)) : sizeText;
  const sizeKey = system === "unified" ? `${nominal}-${tpi}` : designation;
  const dr: Drill = ruleDrill(D, P, system);
  const rule: TapDrill = { name: system === "unified" ? dr.name : `${dr.name} mm`, diameter: dr.diameter, percent: percentThread(D, P, dr.diameter), source: "rule" };
  const ov = TAP_DRILL_OVERRIDES[designation];
  let tapDrill = ov ? resolveChart(designation, ov.drill, system, D, P) : rule;
  if (system === "metric" && !ov && !(designation in TAP_DRILL_CHART)) {
    const d = minusPitchDrill(D, P);
    tapDrill = { name: `${d} mm`, diameter: d, percent: percentThread(D, P, d), source: "d-minus-p" };
  }
  return {
    key: `thread-internal/${keySeries}/${sizeKey}`, system, series, keySeries, designation, nominal, sizeKey, D, P, tpi,
    pitchDiameter: D - 0.649519 * P,
    minorDiameter: D - 1.082532 * P,
    stressArea: system === "metric" ? metricStress(D, P) : unifiedStress(D, P),
    tapDrill, ruleTapDrill: rule,
    isoTapDrill: system === "metric" ? D - P : null,
    tapDrillDisputes: DISPUTES.filter((d) => !d.resolved && d.key === `thread-internal/${keySeries}/${sizeKey}` && d.what === "tap drill").map((d) => ({ list: d.list ?? "second-author-2", diameter: d.other * (d.unit === "in" ? 25.4 : 1), confidence: d.confidence ?? "" })),
  };
}

function buildUnified(list: string, series: ThreadSeries): Thread[] {
  return list.split(/\s+/).map((tok) => {
    const cut = tok.lastIndexOf("-");
    const size = tok.slice(0, cut), tpi = Number(tok.slice(cut + 1));
    return makeThread("unified", series, tok, size, unifiedMajorInches(size) * IN, IN / tpi, tpi);
  });
}
function buildMetric(list: string, series: ThreadSeries): Thread[] {
  return list.split(/\s+/).map((tok) => {
    const m = /^M([\d.]+)x([\d.]+)$/.exec(tok)!;
    return makeThread("metric", series, tok, `M${m[1]}`, Number(m[1]), Number(m[2]), null);
  });
}

export const THREADS_TABLE: Table<Thread> = table("threads", "formula", "V1", [
  ...buildUnified(UNC, "UNC"), ...buildUnified(UNF, "UNF"), ...buildUnified(UNEF, "UNEF"),
  ...buildMetric(M_COARSE, "metric coarse"), ...buildMetric(M_FINE, "metric fine"),
]);
export const THREADS: Thread[] = THREADS_TABLE.rows;

const BY_KEY = new Map(THREADS.map((t) => [t.key, t]));
const BY_DESIG = new Map(THREADS.map((t) => [t.designation, t]));
export function threadByKey(key: string): Thread | undefined { return BY_KEY.get(key); }
export function threadByDesignation(designation: string): Thread | undefined { return BY_DESIG.get(designation); }

export interface TapDrillDisagreement { designation: string; rule: TapDrill; chart: string | number; chartDiameter: number; override: boolean }
/** Every thread where the 75% rule and the typed chart pick different drills. */
export function tapDrillDisagreements(): TapDrillDisagreement[] {
  const out: TapDrillDisagreement[] = [];
  for (const t of THREADS) {
    const c = TAP_DRILL_CHART[t.designation];
    if (c === undefined) continue;
    const cd = resolveChart(t.designation, c, t.system, t.D, t.P);
    if (Math.abs(cd.diameter - t.ruleTapDrill.diameter) > 1e-6) {
      out.push({ designation: t.designation, rule: t.ruleTapDrill, chart: c, chartDiameter: cd.diameter, override: t.designation in TAP_DRILL_OVERRIDES });
    }
  }
  return out;
}
