// Feature keys: <feature>/<series>/<size>[/<class>]. Feature and class are lower case; sizes have one
// canonical spelling: inch sizes as decimal inches with three places ("0.250-20"; "0.190-32" for #10-32),
// metric as "M6x1". Keys are unique and parse back exactly.
import { THREADS, threadByKey } from "./threads";
import { CLEARANCE_ROWS, CLEARANCE_TABLE, clearanceHole, clearanceRow, ClearanceSeries } from "./clearance";
import { SOCKET_HEAD_TABLE, FLAT_HEAD_TABLE, socketHead, flatHead, FlatHeadSeries } from "./heads";
import { PINS_TABLE } from "./pins";
import { NUMBER_DRILLS, LETTER_DRILLS, FRACTIONAL_DRILLS, METRIC_DRILLS, drillByName } from "./drills";
import { GAUGE_TABLES, GAUGE_SYSTEMS, THICKNESS_TABLES, gaugeThickness } from "./stock";
import { END_MILL_TABLE, ROUTER_BIT_TABLE } from "./cutters";
import { inchSpelling } from "./types";
import { disputeForKey, disputeList } from "./disputes";

export interface KeyParts { feature: string; series: string; size: string; cls?: string }

export function featureKey(p: KeyParts): string {
  const segs = [p.feature, p.series, p.size, ...(p.cls !== undefined ? [p.cls] : [])];
  for (const s of segs) if (s === "" || s.includes("/")) throw new Error(`bad key segment "${s}"`);
  if (p.feature !== p.feature.toLowerCase()) throw new Error(`feature must be lower case: ${p.feature}`);
  if (p.cls !== undefined && p.cls !== p.cls.toLowerCase()) throw new Error(`class must be lower case: ${p.cls}`);
  return segs.join("/");
}

export function parseFeatureKey(key: string): KeyParts {
  const segs = key.split("/");
  if (segs.length < 3 || segs.length > 4 || segs.some((s) => s === "")) throw new Error(`not a feature key: ${key}`);
  const parts: KeyParts = { feature: segs[0], series: segs[1], size: segs[2] };
  if (segs.length === 4) parts.cls = segs[3];
  if (featureKey(parts) !== key) throw new Error(`key does not round trip: ${key}`);
  return parts;
}

/** Key series names for clearance holes and countersinks (inch series are named after the chart). */
export const CLEARANCE_KEY_SERIES: Record<ClearanceSeries, string> = { metric: "metric", "inch-asme": "inch-asme", "inch-shop": "inch-shop" };
export const FLAT_HEAD_KEY_SERIES: Record<FlatHeadSeries, string> = { iso10642: "flat-head-iso", "asme-b18.3": "flat-head-socket", "asme-b18.6.3": "flat-head-machine" };
const flatSeriesFromKey = (s: string): FlatHeadSeries | undefined => (Object.keys(FLAT_HEAD_KEY_SERIES) as FlatHeadSeries[]).find((x) => FLAT_HEAD_KEY_SERIES[x] === s);

const k = (feature: string, series: string, size: string, cls?: string) => featureKey({ feature, series, size, cls });

function buildAllKeys(): string[] {
  const out: string[] = [];
  for (const t of THREADS) out.push(t.key);
  for (const r of CLEARANCE_ROWS) for (const c of Object.keys(r.fits)) out.push(k("clearance-hole", CLEARANCE_KEY_SERIES[r.series], r.nominal, c));
  for (const r of SOCKET_HEAD_TABLE.rows) if (r.cbDiameter !== null) out.push(k("counterbore", "socket-head", r.nominal));
  for (const r of FLAT_HEAD_TABLE.rows) out.push(k("countersink", FLAT_HEAD_KEY_SERIES[r.series], r.nominal));
  for (const r of PINS_TABLE.rows) out.push(k("dowel-hole", r.system, r.size));
  for (const d of NUMBER_DRILLS) out.push(k("drilled-hole", "number", d.name.slice(1)));
  for (const d of LETTER_DRILLS) out.push(k("drilled-hole", "letter", d.name));
  for (const d of FRACTIONAL_DRILLS) out.push(k("drilled-hole", "fraction", inchSpelling(d.inches!)));
  for (const d of METRIC_DRILLS) out.push(k("drilled-hole", "metric", d.name));
  for (const sys of GAUGE_SYSTEMS) for (const r of GAUGE_TABLES[sys].rows) out.push(k("stock", `sheet-${sys}`, String(r.gauge)));
  for (const tb of THICKNESS_TABLES) for (const r of tb.rows) out.push(k("stock", `${r.series}-${r.system}`, r.size));
  for (const tb of [END_MILL_TABLE, ROUTER_BIT_TABLE]) for (const r of tb.rows) out.push(k("cutter", `${r.kind}-${r.system}`, r.size));
  return out;
}
let cache: string[] | null = null;
/** Every feature key the tables define. Unique. */
export function allKeys(): string[] {
  return (cache ??= buildAllKeys()).slice();
}

const fmt = (mm: number) => `${Math.round(mm * 1000) / 1000} mm`;
/** Plain words for a key, for example "hole to be tapped 1/4-20 UNC". Unknown parts throw "unknown feature key". */
function describeKeyBody(key: string): string {
  const p = parseFeatureKey(key);
  switch (p.feature) {
    case "thread-internal": {
      const t = threadByKey(key);
      if (!t) break;
      return t.system === "unified" ? `hole to be tapped ${t.designation} ${t.series}` : `hole to be tapped ${t.designation} (${t.series})`;
    }
    case "clearance-hole": {
      if (!Object.hasOwn(CLEARANCE_KEY_SERIES, p.series)) break;
      const series = p.series as ClearanceSeries;
      const d = clearanceHole(series, p.size, p.cls ?? "");
      const row = clearanceRow(series, p.size);
      if (d === undefined || !row) break;
      const chart = series === "metric" ? "ISO 273" : series === "inch-asme" ? "ASME B18.2.8" : "shop chart";
      return `clearance hole for a ${row.label} screw, ${p.cls} fit, ${chart} (${fmt(d)})`;
    }
    case "counterbore": {
      const r = p.series === "socket-head" ? socketHead(p.size) : undefined;
      if (!r || r.cbDiameter === null) break;
      return `counterbore for an ${r.label} socket head cap screw (${fmt(r.cbDiameter)} diameter, ${fmt(r.cbDepth!)} deep)`;
    }
    case "countersink": {
      const fs = flatSeriesFromKey(p.series);
      const r = fs ? flatHead(fs, p.size) : undefined;
      if (!r) break;
      const chart = r.series === "iso10642" ? "ISO 10642 socket" : r.series === "asme-b18.3" ? "ASME B18.3 socket" : "ASME B18.6.3 machine screw";
      return `countersink for an ${r.label} flat head screw, ${chart} (${r.angle} degrees included, ${fmt(r.theoreticalMax)} mm sharp-edge diameter)`;
    }
    case "dowel-hole": {
      const r = PINS_TABLE.rows.find((x) => x.system === p.series && x.size === p.size);
      if (!r) break;
      return `hole for a ${r.label} dowel pin (${fmt(r.diameter)})`;
    }
    case "plain-hole": {
      if (p.series === "nonstandard" && p.size === "any") return "plain hole of no standard size (no table: a flat density over 0.3 to 50 mm)";
      break;
    }
    case "drilled-hole": {
      if (p.series === "fraction") {
        const d = FRACTIONAL_DRILLS.find((x) => inchSpelling(x.inches!) === p.size);
        if (!d) break;
        return `plain hole drilled with a ${d.name} in drill (${fmt(d.diameter)})`;
      }
      if (p.series === "metric") {
        const d = METRIC_DRILLS.find((x) => x.name === p.size);
        if (!d) break;
        return `plain hole drilled with a ${d.name} mm drill`;
      }
      if (p.series !== "number" && p.series !== "letter") break;
      const d = drillByName(p.series === "number" ? `#${p.size}` : p.size);
      if (!d || d.series !== p.series) break;
      return `plain hole drilled with a ${d.name} drill (${fmt(d.diameter)})`;
    }
    case "stock": {
      if (p.series.startsWith("sheet-") && Object.hasOwn(GAUGE_TABLES, p.series.slice(6))) {
        const sys = p.series.slice(6) as keyof typeof GAUGE_TABLES;
        const t = gaugeThickness(sys, Number(p.size));
        if (t === undefined) break;
        return `sheet metal, ${sys} gauge ${p.size} (${fmt(t)} thick)`;
      }
      for (const tb of THICKNESS_TABLES) {
        const r = tb.rows.find((x) => `${x.series}-${x.system}` === p.series && x.size === p.size);
        if (r) return `${r.series} stock, ${r.system === "inch" ? `${r.size} in nominal, ` : ""}${fmt(r.thickness)} thick${r.note ? ` (${r.note})` : ""}`;
      }
      break;
    }
    case "cutter": {
      for (const tb of [END_MILL_TABLE, ROUTER_BIT_TABLE]) {
        const r = tb.rows.find((x) => `${x.kind}-${x.system}` === p.series && x.size === p.size);
        if (r) return `${r.kind === "end-mill" ? "end mill" : "router bit"} ${r.system === "inch" ? `${r.size} in` : `${r.size} mm`} diameter (${fmt(r.diameter)})`;
      }
      break;
    }
  }
  throw new Error(`unknown feature key: ${key}`);
}

/** The status of the values behind a key, in words: nothing here is confirmed against a published source. */
export function keyStatusWords(key: string): string {
  const p = parseFeatureKey(key);
  if (p.feature === "clearance-hole" && Object.hasOwn(CLEARANCE_KEY_SERIES, p.series)) {
    const row = clearanceRow(p.series as ClearanceSeries, p.size);
    if (row && p.cls !== undefined && row.disputes && Object.hasOwn(row.disputes, p.cls)) {
      const o = row.disputes[p.cls];
      return `this value is disputed: the table has ${fmt(o.table)} and ${o.others.map((x) => `${x.list} has ${fmt(x.value)}`).join(", ")}; unconfirmed; table grade ${CLEARANCE_TABLE.grade}`;
    }
    if (row) return row.status === "secondhand" || /secondhand/.test(row.basis) ? `this row agrees with one secondhand quote and is otherwise from memory, unconfirmed; table grade ${CLEARANCE_TABLE.grade}` : `this row is from memory, unconfirmed; table grade ${CLEARANCE_TABLE.grade}`;
  }
  const dp = disputeForKey(key);
  if (dp) return `this ${dp.what ?? "value"} is disputed: the table has ${dp.table} ${dp.unit}, ${disputeList(dp)} has ${dp.other} ${dp.unit}${(dp.also ?? []).map((a) => `, ${a.list} has ${a.value} ${dp.unit}`).join("")}; unconfirmed`;
  if (p.feature === "plain-hole") return "no table: a modelling choice, V0";
  if (p.feature === "thread-internal") return "V0: the series list is from memory, unconfirmed";
  return "V0: the table is from memory or a formula, unconfirmed";
}

/** A plain description of what a key names, ending with the status of the values behind it (never "confirmed"). */
export function describeKey(key: string): string {
  return `${describeKeyBody(key)} [${keyStatusWords(key)}]`;
}
