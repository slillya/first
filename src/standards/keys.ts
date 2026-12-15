// Feature keys: <feature>/<series>/<size>[/<class>]. Feature and class are lower case; sizes have one
// canonical spelling: inch sizes as decimal inches with three places ("0.250-20"; "0.190-32" for #10-32),
// metric as "M6x1". Keys are unique and parse back exactly.
import { THREADS, threadByKey } from "./threads";
import { CLEARANCE_ROWS, clearanceHole } from "./clearance";
import { SOCKET_HEAD_TABLE, FLAT_HEAD_TABLE, socketHead, flatHead } from "./heads";
import { PINS_TABLE } from "./pins";
import { NUMBER_DRILLS, LETTER_DRILLS, FRACTIONAL_DRILLS, METRIC_DRILLS, drillByName } from "./drills";
import { GAUGE_TABLES, GAUGE_SYSTEMS, THICKNESS_TABLES, gaugeThickness } from "./stock";
import { END_MILL_TABLE, ROUTER_BIT_TABLE } from "./cutters";
import { inchSpelling } from "./types";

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

const k = (feature: string, series: string, size: string, cls?: string) => featureKey({ feature, series, size, cls });

function buildAllKeys(): string[] {
  const out: string[] = [];
  for (const t of THREADS) out.push(t.key);
  for (const r of CLEARANCE_ROWS) for (const c of Object.keys(r.fits)) out.push(k("clearance-hole", r.system, r.nominal, c));
  for (const r of SOCKET_HEAD_TABLE.rows) if (r.cbDiameter !== null) out.push(k("counterbore", "socket-head", r.nominal));
  for (const r of FLAT_HEAD_TABLE.rows) out.push(k("countersink", "flat-head", r.nominal));
  for (const r of PINS_TABLE.rows) out.push(k("dowel-hole", r.system, r.size));
  for (const d of NUMBER_DRILLS) out.push(k("drilled-hole", "number", d.name.slice(1)));
  for (const d of LETTER_DRILLS) out.push(k("drilled-hole", "letter", d.name));
  for (const d of FRACTIONAL_DRILLS) out.push(k("drilled-hole", "fraction", inchSpelling(d.inches!)));
  for (const d of METRIC_DRILLS) out.push(k("drilled-hole", "metric", d.name));
  for (const sys of GAUGE_SYSTEMS) for (const r of GAUGE_TABLES[sys].rows) out.push(k("stock", "sheet", sys, String(r.gauge)));
  for (const tb of THICKNESS_TABLES) for (const r of tb.rows) out.push(k("stock", r.series, r.system, r.size));
  for (const tb of [END_MILL_TABLE, ROUTER_BIT_TABLE]) for (const r of tb.rows) out.push(k("cutter", r.kind, r.system, r.size));
  return out;
}
let cache: string[] | null = null;
/** Every feature key the tables define. Unique. */
export function allKeys(): string[] {
  return (cache ??= buildAllKeys()).slice();
}

const fmt = (mm: number) => `${Math.round(mm * 1000) / 1000} mm`;
const inchLabel = (spelled: string) => {
  const v = Number(spelled);
  const row = CLEARANCE_ROWS.find((r) => r.nominal === spelled);
  if (row) return row.label;
  const sh = SOCKET_HEAD_TABLE.rows.find((r) => r.nominal === spelled) ?? FLAT_HEAD_TABLE.rows.find((r) => r.nominal === spelled);
  return sh ? sh.label : `${v} in`;
};

/** Plain words for a key, for example "hole to be tapped 1/4-20 UNC". */
export function describeKey(key: string): string {
  const p = parseFeatureKey(key);
  switch (p.feature) {
    case "thread-internal": {
      const t = threadByKey(key);
      if (!t) break;
      return t.system === "unified" ? `hole to be tapped ${t.designation} ${t.series}` : `hole to be tapped ${t.designation} (${t.series})`;
    }
    case "clearance-hole": {
      const d = clearanceHole(p.size, p.cls ?? "");
      if (d === undefined) break;
      const name = p.series === "metric" ? p.size : inchLabel(p.size);
      return `clearance hole for a ${name} screw, ${p.cls} fit (${fmt(d)})`;
    }
    case "counterbore": {
      const r = socketHead(p.size);
      if (!r || r.cbDiameter === null) break;
      return `counterbore for an ${r.label} socket head cap screw (${fmt(r.cbDiameter)} diameter, ${fmt(r.cbDepth!)} deep)`;
    }
    case "countersink": {
      const r = flatHead(p.size);
      if (!r) break;
      return `countersink for a ${r.label} flat head screw (${r.angle} degrees included, ${fmt(r.headDiameter)} diameter)`;
    }
    case "dowel-hole": {
      const r = PINS_TABLE.rows.find((x) => x.system === p.series && x.size === p.size);
      if (!r) break;
      return `hole for a ${r.label} dowel pin (${fmt(r.diameter)})`;
    }
    case "drilled-hole": {
      const name = p.series === "number" ? `#${p.size}` : p.series === "letter" ? p.size : p.series === "fraction" ? undefined : p.size;
      if (p.series === "fraction") {
        const d = FRACTIONAL_DRILLS.find((x) => inchSpelling(x.inches!) === p.size);
        if (!d) break;
        return `plain hole drilled with a ${d.name} in drill (${fmt(d.diameter)})`;
      }
      const d = p.series === "metric" ? METRIC_DRILLS.find((x) => x.name === p.size) : drillByName(name!);
      if (!d) break;
      return p.series === "metric" ? `plain hole drilled with a ${d.name} mm drill` : `plain hole drilled with a ${d.name} drill (${fmt(d.diameter)})`;
    }
    case "stock": {
      if (p.series === "sheet" && p.cls !== undefined && p.size in GAUGE_TABLES) {
        const t = gaugeThickness(p.size as keyof typeof GAUGE_TABLES, Number(p.cls));
        if (t === undefined) break;
        return `sheet metal, ${p.size} gauge ${p.cls} (${fmt(t)} thick)`;
      }
      for (const tb of THICKNESS_TABLES) {
        const r = tb.rows.find((x) => x.series === p.series && x.system === p.size && x.size === p.cls);
        if (r) return `${p.series} stock, ${r.system === "inch" ? `${r.size} in nominal, ` : ""}${fmt(r.thickness)} thick${r.note ? ` (${r.note})` : ""}`;
      }
      break;
    }
    case "cutter": {
      for (const tb of [END_MILL_TABLE, ROUTER_BIT_TABLE]) {
        const r = tb.rows.find((x) => x.kind === p.series && x.system === p.size && x.size === p.cls);
        if (r) return `${p.series === "end-mill" ? "end mill" : "router bit"} ${r.system === "inch" ? `${r.size} in` : `${r.size} mm`} diameter (${fmt(r.diameter)})`;
      }
      break;
    }
  }
  throw new Error(`unknown feature key: ${key}`);
}
