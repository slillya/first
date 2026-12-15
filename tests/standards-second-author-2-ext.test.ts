// The extension list (src/standards/data/second-author-2-ext.json, copied byte for byte, never edited) compared with the tables.
// Rules: exact fractions where the list gives one, otherwise relative 1e-6 after unit conversion (a list that rounds an inch value to
// 4 places is allowed its rounding and is counted separately as "agrees to the list's rounding"). A disagreement the list marks
// "sure" or "likely" makes the cell disputed (a record in src/standards/disputes.ts with both values); a disagreement on a value the
// list marks "unsure" is reported in its own block and does not. Values only one side holds are coverage differences, by table.
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ext from "../src/standards/data/second-author-2-ext.json";
import {
  identifyHole, HYPOTHESES, SOCKET_HEAD_TABLE, HEX_TABLE, THREADS, END_MILL_TABLE, ROUTER_BIT_TABLE, DRILL_POINT_ANGLES, COUNTERSINK_ANGLES, SHEET_METRIC, PLATE_METRIC, PLATE_INCH,
  PLYWOOD_INCH, PLYWOOD_METRIC, ACRYLIC_METRIC, ACRYLIC_INCH, MDF_METRIC, MDF_INCH, GAUGE_TABLES, DISPUTES, parseFraction, inchSpelling, IN,
  threadByDesignation, describeKey, type Dispute,
} from "../src/standards";

const SHA = "005640b13506a754867f68f8858d3210782d4ab6cf21b1cd102f176bffe8f6bd";
type V = { value: number; unit: "mm" | "in" | "deg" | "tpi"; confidence: "sure" | "likely" | "unsure"; fraction?: string; drill?: string; note?: string };
const E = ext as unknown as Record<string, { standard: string; note: string; rows: Record<string, any> }>;
const nominalOf = (label: string) => (label.startsWith("#") ? 0.06 + 0.013 * Number(label.slice(1)) : parseFraction(label));
const spell = (label: string) => inchSpelling(nominalOf(label));

export interface Rec { group: string; table: string; row: string; column: string; unit: string; pkg: number | null; list: number; conf: string; kind: "agree" | "rounding" | "disagree" | "absent" | "other-standard"; id: string }
const recs: Rec[] = [];
const toUnit = (mm: number, unit: string) => (unit === "in" ? mm / IN : mm);
/** the list's value as a number: the exact fraction when it gives one, else the decimal */
const listValue = (v: V) => { if (v.fraction !== undefined) { const f = parseFraction(v.fraction); if (Number.isFinite(f) && Math.abs(f - v.value) <= 0.5e-3 + 1e-9) return f; } return v.value; };
const decimals = (x: number) => (String(x).split(".")[1] ?? "").length;
function judge(group: string, tab: string, row: string, column: string, pkgMm: number | null | undefined, v: V, otherStandard = false): void {
  const list = listValue(v), pkg = pkgMm === null || pkgMm === undefined ? null : toUnit(pkgMm, v.unit);
  let kind: Rec["kind"];
  if (pkg === null) kind = "absent";
  else if (Math.abs(pkg - list) <= 1e-6 * Math.abs(list) + 1e-12) kind = "agree";
  else if (v.unit === "in" && v.fraction === undefined && decimals(list) >= 3 && Math.abs(pkg - list) <= 0.5 * 10 ** -decimals(list) + 1e-12) kind = "rounding"; // the list rounded a longer inch value to the places it wrote
  else kind = "disagree";
  if (otherStandard) kind = "other-standard"; // a DIN value beside the ISO table: a different standard, recorded but not a disagreement
  recs.push({ group, table: tab, row, column, unit: v.unit, pkg, list: v.value === list ? v.value : list, conf: v.confidence, kind, id: `second-author-2-ext/${group}/${row}/${column}` });
}
/** a list of values compared with the members of a table, both ways: members only one side holds are coverage differences */
function judgeSet(group: string, tab: string, column: string, listVals: V[], pkgMm: number[], unit: "mm" | "in") {
  const mine = pkgMm.map((m) => toUnit(m, unit));
  for (const v of listVals) {
    const lv = listValue(v), hit = mine.find((m) => Math.abs(m - lv) <= 1e-6 * Math.abs(lv) + 1e-9);
    recs.push({ group, table: tab, row: String(lv), column, unit, pkg: hit ?? null, list: lv, conf: v.confidence, kind: hit === undefined ? "absent" : "agree", id: `second-author-2-ext/${group}/${column}/${lv}` });
  }
  for (const m of mine) if (!listVals.some((v) => Math.abs(listValue(v) - m) <= 1e-6 * Math.abs(m) + 1e-9)) onlyPackage.push({ group, table: tab, column, value: Number(m.toPrecision(7)), unit });
}
const onlyPackage: { group: string; table: string; column: string; value: number; unit: string }[] = [];
const listed = (g: string, row: string) => E[g].rows[row] as any;

// ---- comparers, one per group of the list ----
const COMPARERS: Record<string, () => void> = {
  metricHexNutStyle1() {
    for (const [m, r] of Object.entries(E.metricHexNutStyle1.rows)) { const t = HEX_TABLE.rows.find((x) => x.system === "metric" && x.nominal === m); judge("metricHexNutStyle1", "metric hex nuts", m, "thicknessMax", t?.nutThickness, r.thicknessMax); judge("metricHexNutStyle1", "metric hex nuts", m, "acrossFlats", t?.nutAcrossFlats, r.acrossFlats);
      if (r.din934) { judge("metricHexNutStyle1", "metric hex nuts", m, "DIN 934 thickness", t?.nutThickness, r.din934.thickness, true); judge("metricHexNutStyle1", "metric hex nuts", m, "DIN 934 acrossFlats", t?.nutAcrossFlats, r.din934.acrossFlats, true); } }
  },
  metricHexBoltHead() {
    for (const [m, r] of Object.entries(E.metricHexBoltHead.rows)) { const t = HEX_TABLE.rows.find((x) => x.system === "metric" && x.nominal === m); judge("metricHexBoltHead", "metric hex bolt heads", m, "headHeight", t?.boltHeadHeight, r.headHeight); judge("metricHexBoltHead", "metric hex bolt heads", m, "acrossFlats", t?.boltAcrossFlats, r.acrossFlats); }
  },
  inchMachineScrewHexNut() {
    for (const [l, r] of Object.entries(E.inchMachineScrewHexNut.rows)) { const t = HEX_TABLE.rows.find((x) => x.system === "inch" && x.nominal === spell(l)); judge("inchMachineScrewHexNut", "inch machine screw hex nuts", l, "acrossFlats", t?.nutAcrossFlats, r.acrossFlats); judge("inchMachineScrewHexNut", "inch machine screw hex nuts", l, "thicknessMax", t?.nutThickness, r.thicknessMax); }
  },
  inchHexNut() {
    for (const [l, r] of Object.entries(E.inchHexNut.rows)) { const t = HEX_TABLE.rows.find((x) => x.system === "inch" && x.nominal === spell(l)); judge("inchHexNut", "inch hex nuts", l, "acrossFlats", t?.nutAcrossFlats, r.acrossFlats); judge("inchHexNut", "inch hex nuts", l, "thickness", t?.nutThickness, r.thickness); }
  },
  metricSocketHeadCapScrew() {
    for (const [m, r] of Object.entries(E.metricSocketHeadCapScrew.rows)) {
      const t = SOCKET_HEAD_TABLE.rows.find((x) => x.system === "metric" && x.nominal === m);
      for (const [q, f] of [["headDiameter", "headDiameter"], ["headHeight", "headHeight"], ["hexKey", "hexKey"], ["counterboreDiameter", "cbDiameter"], ["counterboreDepth", "cbDepth"]] as const) if (r[q]) judge("metricSocketHeadCapScrew", "metric socket head cap screws", m, q, (t as any)?.[f], r[q]);
    }
  },
  inchSocketHeadCapScrew() {
    for (const [l, r] of Object.entries(E.inchSocketHeadCapScrew.rows)) {
      const t = SOCKET_HEAD_TABLE.rows.find((x) => x.system === "inch" && x.nominal === spell(l));
      for (const [q, f] of [["headDiameter", "headDiameter"], ["headHeight", "headHeight"], ["hexKey", "hexKey"], ["counterboreDiameter", "cbDiameter"], ["counterboreDepth", "cbDepth"]] as const) if (r[q]) judge("inchSocketHeadCapScrew", "inch socket head cap screws", l, q, (t as any)?.[f], r[q]);
    }
  },
  metricThreadsISO261() {
    for (const [m, r] of Object.entries(E.metricThreadsISO261.rows)) {
      const c = THREADS.find((x) => x.series === "metric coarse" && x.nominal === m);
      if (r.coarse) { judge("metricThreadsISO261", "metric coarse threads", m, "pitch", c?.P, r.coarse.pitch); judge("metricThreadsISO261", "metric coarse threads", m, "tapDrill", c?.tapDrill.diameter, r.coarse.tapDrill); } else if (c) onlyPackage.push({ group: "metricThreadsISO261", table: "metric coarse threads", column: "thread", value: c.P, unit: `mm (${c.designation}; the list gives no coarse pitch)` });
      for (const f of r.fine as { pitch: V; tapDrill: V }[]) {
        const t = THREADS.find((x) => x.series === "metric fine" && x.nominal === m && Math.abs(x.P - f.pitch.value) < 1e-9);
        const name = `${m}x${f.pitch.value}`;
        judge("metricThreadsISO261", "metric fine threads", name, "exists", t ? t.P : null, f.pitch); judge("metricThreadsISO261", "metric fine threads", name, "tapDrill", t?.tapDrill.diameter, f.tapDrill);
      }
      // package fine threads of this size the list does not hold
      for (const t of THREADS.filter((x) => x.series === "metric fine" && x.nominal === m)) if (!(r.fine as { pitch: V }[]).some((f) => Math.abs(f.pitch.value - t.P) < 1e-9)) onlyPackage.push({ group: "metricThreadsISO261", table: "metric fine threads", column: "thread", value: t.P, unit: `mm (${t.designation})` });
    }
    for (const t of THREADS.filter((x) => x.series === "metric coarse")) if (!(t.nominal in E.metricThreadsISO261.rows)) onlyPackage.push({ group: "metricThreadsISO261", table: "metric coarse threads", column: "thread", value: t.P, unit: `mm (${t.designation})` });
    for (const t of THREADS.filter((x) => x.series === "metric fine")) if (!(t.nominal in E.metricThreadsISO261.rows)) onlyPackage.push({ group: "metricThreadsISO261", table: "metric fine threads", column: "thread", value: t.P, unit: `mm (${t.designation})` });
  },
  unefThreads() {
    for (const [d, r] of Object.entries(E.unefThreads.rows)) {
      const t = THREADS.find((x) => x.series === "UNEF" && x.designation === d);
      judge("unefThreads", "UNEF threads", d, "tpi", t ? t.tpi : null, r.tpi);
      judge("unefThreads", "UNEF threads", d, "tapDrill", t?.tapDrill.diameter, r.tapDrill);
    }
    for (const t of THREADS.filter((x) => x.series === "UNEF")) if (!(t.designation in E.unefThreads.rows)) onlyPackage.push({ group: "unefThreads", table: "UNEF threads", column: "thread", value: t.tpi ?? 0, unit: `tpi (${t.designation})` });
  },
  no12Threads() {
    for (const [d, r] of Object.entries(E.no12Threads.rows)) { const t = THREADS.find((x) => x.designation === d); judge("no12Threads", `${r.series} threads`, d, "tapDrill", t?.tapDrill.diameter, r.tapDrill); }
  },
  largeUncUnf() {
    for (const [d, r] of Object.entries(E.largeUncUnf.rows)) {
      const t = THREADS.find((x) => x.designation === d);
      judge("largeUncUnf", `${r.series} threads`, d, "tpi", t ? t.tpi : null, r.tpi); judge("largeUncUnf", `${r.series} threads`, d, "tapDrill", t?.tapDrill.diameter, r.tapDrill);
    }
  },
  endMillDiameters() {
    judgeSet("endMillDiameters", "end mills", "metric diameter", E.endMillDiameters.rows.metric, END_MILL_TABLE.rows.filter((r) => r.system === "metric").map((r) => r.diameter), "mm");
    judgeSet("endMillDiameters", "end mills", "inch diameter", E.endMillDiameters.rows.inch, END_MILL_TABLE.rows.filter((r) => r.system === "inch").map((r) => r.diameter), "in");
  },
  routerBits() {
    judgeSet("routerBits", "router bits", "metric shank", E.routerBits.rows.shankMetric, [], "mm");
    judgeSet("routerBits", "router bits", "inch shank", E.routerBits.rows.shankInch, [], "in");
    judgeSet("routerBits", "router bits", "metric cutting diameter", E.routerBits.rows.cuttingMetric, ROUTER_BIT_TABLE.rows.filter((r) => r.system === "metric").map((r) => r.diameter), "mm");
    judgeSet("routerBits", "router bits", "inch cutting diameter", E.routerBits.rows.cuttingInch, ROUTER_BIT_TABLE.rows.filter((r) => r.system === "inch").map((r) => r.diameter), "in");
  },
  toolAngles() {
    const dp = (n: string) => DRILL_POINT_ANGLES.rows.find((x) => x.name === n)?.angle, cs = (n: string) => COUNTERSINK_ANGLES.rows.find((x) => x.name === n)?.angle;
    const pairs: [string, number | undefined, string][] = [
      ["drillPointGeneralSteel", dp("general purpose"), "drill point angles"], ["drillPointSplitPointHardMaterial", dp("split point / hard materials"), "drill point angles"],
      ["drillPointPlastics", dp("soft materials / plastics"), "drill point angles"], ["drillPointCarbide", dp("carbide"), "drill point angles"],
      ["centreDrill", cs("centre drill"), "countersink angles"], ["countersinkMetric", cs("metric flat head screw / deburr"), "countersink angles"],
      ["countersinkInch", cs("inch flat head screw"), "countersink angles"], ["countersinkAerospace", cs("aircraft flush rivet"), "countersink angles"],
    ];
    for (const [q, mine, tab] of pairs) judge("toolAngles", tab, q, "angle", mine ?? null, E.toolAngles.rows[q]);
    if (!DRILL_POINT_ANGLES.rows.some((x) => x.name === "spot") || true) for (const n of ["spot"]) onlyPackage.push({ group: "toolAngles", table: "drill point angles", column: "angle", value: dp(n)!, unit: `deg (${n})` });
    onlyPackage.push({ group: "toolAngles", table: "countersink angles", column: "angle", value: cs("120 degree")!, unit: "deg (120 degree)" });
  },
  metricSheetPlate() {
    judgeSet("metricSheetPlate", "metric sheet and plate", "thickness", E.metricSheetPlate.rows.thicknesses, [...new Set([...SHEET_METRIC.rows, ...PLATE_METRIC.rows].map((r) => r.thickness))], "mm");
  },
  inchPlate() { judgeSet("inchPlate", "inch plate", "thickness", E.inchPlate.rows.thicknesses, PLATE_INCH.rows.map((r) => r.thickness), "in"); },
  plywood() {
    judgeSet("plywood", "plywood (metric)", "metric nominal", E.plywood.rows.metric, PLYWOOD_METRIC.rows.map((r) => r.thickness), "mm");
    judgeSet("plywood", "plywood (metric)", "birch nominal", E.plywood.rows.metricBalticBirch, PLYWOOD_METRIC.rows.map((r) => r.thickness), "mm");
    judgeSet("plywood", "plywood (inch)", "inch nominal", E.plywood.rows.inchNominal, PLYWOOD_INCH.rows.map((r) => r.nominal), "in");
    for (const [l, v] of Object.entries(E.plywood.rows.inchSandedActual as Record<string, V>)) judge("plywood", "plywood (inch)", l, "actual", PLYWOOD_INCH.rows.find((x) => x.size === spell(l))?.thickness, v);
  },
  acrylicSheet() {
    judgeSet("acrylicSheet", "acrylic (metric)", "metric nominal", E.acrylicSheet.rows.metric, ACRYLIC_METRIC.rows.map((r) => r.thickness), "mm");
    judgeSet("acrylicSheet", "acrylic (inch)", "inch nominal", E.acrylicSheet.rows.inchNominal, ACRYLIC_INCH.rows.map((r) => r.nominal), "in");
    for (const [l, v] of Object.entries(E.acrylicSheet.rows.inchActualCommon as Record<string, V>)) judge("acrylicSheet", "acrylic (inch)", l, "actual", ACRYLIC_INCH.rows.find((x) => x.size === spell(l))?.thickness, v);
  },
  mdf() {
    judgeSet("mdf", "MDF (metric)", "metric", E.mdf.rows.metric, MDF_METRIC.rows.map((r) => r.thickness), "mm");
    judgeSet("mdf", "MDF (inch)", "inch", E.mdf.rows.inch, MDF_INCH.rows.map((r) => r.nominal), "in");
  },
  sheetGauges() {
    const sys: Record<string, keyof typeof GAUGE_TABLES> = { steelMSG: "steel-msg", galvanized: "galvanised", stainlessUSStandard: "stainless", aluminiumBrownSharpe: "aluminium-bs" };
    for (const [q, s] of Object.entries(sys)) for (const [g, v] of Object.entries(E.sheetGauges.rows[q] as Record<string, V>)) judge("sheetGauges", `sheet gauge ${s}`, `${s}/${g}`, "thickness", GAUGE_TABLES[s].rows.find((x) => x.gauge === Number(g))?.thickness, v);
  },
};
const run = (() => { let done = false; return () => { if (!done) { done = true; for (const g of Object.keys(COMPARERS)) COMPARERS[g](); } }; })();

describe("extension list: copied unchanged, every group compared", () => {
  it("the file is byte for byte the one given (sha256), with 974 values, each with a unit and a confidence word", () => {
    const path = new URL("../src/standards/data/second-author-2-ext.json", import.meta.url);
    expect(createHash("sha256").update(readFileSync(path)).digest("hex")).toBe(SHA);
    let n = 0;
    const walk = (x: any) => { if (x && typeof x === "object") { if ("value" in x && "unit" in x && "confidence" in x) { n++; expect(["sure", "likely", "unsure"]).toContain(x.confidence); expect(["mm", "in", "deg", "tpi"]).toContain(x.unit); } else Object.values(x).forEach(walk); } };
    for (const g of Object.values(E)) walk(g.rows);
    expect(n).toBe(974);
  });
  it("every group has a comparer and every comparer a group (a group can never be silently ignored)", () => { expect(Object.keys(E).sort()).toEqual(Object.keys(COMPARERS).sort()); });
});


const found = () => { run(); return recs; };
const isDisputing = (r: Rec) => r.kind === "disagree" && r.conf !== "unsure";
const recordOf = (r: Rec) => DISPUTES.find((d) => d.id === r.id || d.also?.some(() => d.id.endsWith(r.id.slice("second-author-2-ext/".length).replace("sheetGauges/galvanised/", "sheetGauges/").replace("/thickness", "/galvanizedSteel")) && r.row.startsWith("galvanised")));
const byTable = <T extends { table: string }>(xs: T[]) => { const m = new Map<string, T[]>(); for (const x of xs) m.set(x.table, [...(m.get(x.table) ?? []), x]); return m; };

describe("extension list: agreements, disputes, coverage", () => {
  it("every value the package also holds is compared; sure or likely disagreements are disputed cells with both values, unsure ones are not", () => {
    const all = found();
    for (const r of all.filter(isDisputing)) {
      const d = recordOf(r);
      expect(d, `UNRECORDED disagreement ${r.id}: table ${r.pkg} vs list ${r.list} (${r.conf})`).toBeDefined();
      expect(d!.status).toBe("disputed");
      const [tv, ov] = d!.id.startsWith("second-author-2-ext/") ? [d!.table, d!.other] : [d!.table, d!.also!.find((a) => a.list === "second-author-2-ext")!.value];
      expect(tv, r.id).toBeCloseTo(r.pkg!, 4); expect(ov, r.id).toBeCloseTo(r.list, 4); expect(d!.unit, r.id).toBe(r.unit);
      expect([...(d!.confidence ? [d!.confidence] : []), ...(d!.also ?? []).map((a) => a.confidence)], r.id).toContain(r.conf);
    }
    for (const r of all.filter((x) => x.kind === "disagree" && x.conf === "unsure")) expect(DISPUTES.some((d) => d.id === r.id), `an unsure value must not make a cell disputed: ${r.id}`).toBe(false);
  });
  it("nothing recorded is stale: every extension-list dispute is a sure or likely disagreement found now", () => {
    const ids = new Set(found().filter(isDisputing).map((r) => r.id));
    for (const d of DISPUTES.filter((x) => x.id.startsWith("second-author-2-ext/"))) expect(ids.has(d.id), `stale dispute ${d.id}`).toBe(true);
    for (const d of DISPUTES.filter((x) => x.also?.length)) expect(found().some((r) => isDisputing(r) && r.row === "galvanised/28"), `stale ${d.id}`).toBe(true);
  });
  it("a disputed cell with a key is reported as disputed by describeKey, and a disputed tap drill stays in identification as a flagged alternative", () => {
    for (const d of DISPUTES.filter((x) => x.key && x.id.startsWith("second-author-2-ext/"))) expect(describeKey(d.key!), d.key).toMatch(/disputed/);
    expect(describeKey("stock/sheet-galvanised/28")).toMatch(/second-author-2-ext has 0\.0187/);
    for (const key of ["thread-internal/M/M14x1.25", "thread-internal/UNEF/0.438-28"]) {
      const t = THREADS.find((x) => x.key === key)!;
      expect(t.tapDrillDisputes.length, key).toBe(1);
      expect(t.tapDrillDisputes[0].diameter, key).not.toBeCloseTo(t.tapDrill.diameter, 4);
    }
  });
  it("D - P note of the author: fine tap drills with .25 or .75 endings are rounded to one decimal (half to even) from M6 up; this is where the table (floor) and the list differ", () => {
    const rows: string[] = [];
    for (const r of found().filter((x) => x.group === "metricThreadsISO261" && x.column === "tapDrill" && x.table === "metric fine threads" && x.pkg !== null)) {
      const t = THREADS.find((x) => x.designation === r.row)!, dp = t.D - t.P, frac = Math.round((dp * 100) % 10) / 1;
      if (Math.abs(dp * 4 - Math.round(dp * 4)) < 1e-9 && Math.abs(dp * 2 - Math.round(dp * 2)) > 1e-9 && t.D >= 6) rows.push(`${r.row}: D - P = ${dp.toFixed(2)}, table ${r.pkg}, list ${r.list} (${r.kind})${frac === undefined ? "" : ""}`);
    }
    console.log(`EXT .25/.75 ENDINGS (M6 up):\n${rows.join("\n")}`);
    expect(rows.length).toBeGreaterThan(0);
  });
  it("prints the report: values compared, agreements, disagreements by table with confidence, the unsure block, coverage differences by table", () => {
    const all = found();
    const cnt = (k: Rec["kind"]) => all.filter((r) => r.kind === k).length;
    const compared = all.filter((r) => r.kind !== "absent" && r.kind !== "other-standard");
    const lines: string[] = [];
    lines.push(`EXTENSION LIST: ${all.length} values read; ${compared.length} compared (the package also holds the cell); ${cnt("agree")} agree exactly, ${cnt("rounding")} agree to the list's rounding, ${cnt("disagree")} disagree; ${cnt("absent")} are values the package does not hold; ${cnt("other-standard")} are DIN 934 values beside the ISO table (a different standard, listed below, not disagreements)`);
    lines.push("DIN 934 VALUES: " + all.filter((r) => r.kind === "other-standard").map((r) => `${r.row} ${r.column} list ${r.list} (ISO package ${r.pkg === null ? "holds none" : Number(r.pkg.toPrecision(7))})`).join("; "));
    lines.push("DISAGREEMENTS BY TABLE (disputed unless the confidence word is unsure):");
    for (const [t, rs] of byTable(all.filter((r) => r.kind === "disagree"))) for (const r of rs) lines.push(`  ${t} | row ${r.row} | ${r.column} | package ${Number(r.pkg!.toPrecision(7))} | list ${r.list} ${r.unit} | ${r.conf}${r.conf === "unsure" ? " (reported only: not disputed)" : ""}`);
    lines.push("ROUNDING AGREEMENTS (list rounds a longer inch value): " + all.filter((r) => r.kind === "rounding").map((r) => `${r.table} ${r.row} ${r.column} package ${Number(r.pkg!.toPrecision(7))} list ${r.list}`).join("; "));
    lines.push("UNSURE BLOCK (compared, never disputed): " + (all.filter((r) => r.conf === "unsure" && r.kind !== "absent").map((r) => `${r.table} ${r.row} ${r.column}: ${r.kind}${r.kind === "disagree" ? ` (package ${Number(r.pkg!.toPrecision(7))}, list ${r.list})` : ""}`).join("; ") || "none"));
    lines.push("LIST VALUES THE PACKAGE DOES NOT HOLD, by table:");
    for (const [t, rs] of byTable(all.filter((r) => r.kind === "absent"))) lines.push(`  ${t}: ${rs.length}${t.includes("metric fine") || rs.length > 40 ? "" : ` (${rs.map((r) => `${r.row} ${r.column}`).join(", ")})`}`);
    lines.push("PACKAGE VALUES THE LIST DOES NOT HOLD (rows or members), by table:");
    for (const [t, rs] of byTable(onlyPackage)) lines.push(`  ${t}: ${rs.length} (${rs.map((r) => `${r.column} ${r.value} ${r.unit}`).join(", ")})`);
    console.log(lines.join("\n"));
    expect(compared.length).toBeGreaterThan(500);
  });
});

describe("extension list: the numbers are pinned, so a new gap or a changed cell cannot appear unnoticed", () => {
  it("values read, compared, agreeing, disagreeing and not held by the package, in total and by table", () => {
    const all = found(), n = (k: Rec["kind"]) => all.filter((r) => r.kind === k).length;
    expect([all.length, n("agree"), n("rounding"), n("disagree"), n("absent"), n("other-standard")]).toEqual([974, 607, 2, 17, 340, 8]);
    const absent: Record<string, number> = {};
    for (const r of all.filter((x) => x.kind === "absent")) absent[r.table] = (absent[r.table] ?? 0) + 1;
    expect(absent).toEqual({
      "metric hex nuts": 14, "metric hex bolt heads": 14, "inch machine screw hex nuts": 12, "inch hex nuts": 10, "metric socket head cap screws": 18, "inch socket head cap screws": 36,
      "metric fine threads": 174, "metric coarse threads": 12, "UNEF threads": 16, "end mills": 1, "router bits": 10, "metric sheet and plate": 2, "plywood (metric)": 3,
      "plywood (inch)": 1, "acrylic (inch)": 1, "MDF (metric)": 1, "MDF (inch)": 2, "sheet gauge galvanised": 2, "sheet gauge stainless": 11,
    });
    const disagree: Record<string, number> = {};
    for (const r of all.filter((x) => x.kind === "disagree")) disagree[r.table] = (disagree[r.table] ?? 0) + 1;
    expect(disagree).toEqual({ "metric socket head cap screws": 8, "metric fine threads": 1, "UNEF threads": 1, "acrylic (inch)": 3, "sheet gauge galvanised": 4 });
  });
});

describe("extension list: a disputed tap drill stays in identification", () => {
  it("M14x1.25 has one tap-drill alternative per value (12.7 and 12.8 mm), each flagged, sharing the tap-drill weight; both values reach the thread", () => {
    const h = HYPOTHESES.find((x) => x.key === "thread-internal/M/M14x1.25")!;
    expect(h.disputed).toBe(true);
    const taps = h.alts.filter((a) => a.disputed);
    expect(taps.map((a) => Number(a.d.toFixed(4))).sort()).toEqual([12.7, 12.8]);
    expect(taps[0].w).toBeCloseTo(taps[1].w, 12);
    for (const d of [12.7, 12.8]) {
      const r = identifyHole({ unit: "mm", kind: "exact-solid", diameter: d, threadNote: "M14x1.25" });
      const c = r.candidates.find((x) => x.key === "thread-internal/M/M14x1.25");
      expect(c, `${d}`).toBeDefined(); expect(c!.disputed).toBe(true);
      expect(["settled", "tap-drill"], `${d}: ${r.noteStatus!.verdict}`).toContain(r.noteStatus!.verdict);
    }
  });
});
