// Coverage: for every table and column of the package, how many values it holds and how many of them have an INDEPENDENT second
// value in each of the lists (list 1 = second-author.json, list 2 = second-author-2.json, list 3 = second-author-2-ext.json).
// A column with no second value anywhere is printed by name, so an unchecked column cannot hide. A value counts as covered when the
// list holds a value for the same row and column, whether or not it agrees (disagreements are handled in the comparison tests).
import { describe, it, expect } from "vitest";
import l1 from "../src/standards/data/second-author.json";
import l2 from "../src/standards/data/second-author-2.json";
import {
  NUMBER_DRILLS, LETTER_DRILLS, FRACTIONAL_DRILLS, METRIC_DRILLS, THREADS, CLEARANCE_TABLE, SOCKET_HEAD_TABLE, HEX_TABLE, FLAT_HEAD_TABLE, WASHER_TABLE,
  PINS_TABLE, COLLET_TABLE, GAUGE_TABLES, PLYWOOD_INCH, END_MILL_TABLE, ROUTER_BIT_TABLE, COUNTERSINK_ANGLES, DRILL_POINT_ANGLES, THICKNESS_TABLES,
  parseFraction, inchSpelling,
} from "../src/standards";

const A1 = l1 as unknown as Record<string, any>;
const A2 = l2 as unknown as Record<string, { rows: Record<string, { value: any }> }>;
const nominalOf = (label: string) => (label.startsWith("#") ? 0.06 + 0.013 * Number(label.slice(1)) : parseFraction(label));
const spell = (label: string) => inchSpelling(nominalOf(label));

interface Col { table: string; column: string; cells: string[]; l1?: string[]; l2?: string[]; note?: string; /** every cell of the sibling columns (all series of a thread column): a list value that is in a sibling is held, just under its own series */ universe?: string[] }
const cols: Col[] = [];
const allThreads = THREADS.map((t) => t.designation), allNominals = THREADS.map((t) => t.nominal);
const add = (c: Col) => cols.push(/ threads$/.test(c.table) ? { ...c, universe: [...allThreads, ...allNominals] } : c);
const keys = (o: object | undefined) => Object.keys(o ?? {});

// drills
add({ table: "number drills", column: "diameter", cells: NUMBER_DRILLS.map((d) => d.name), l1: keys(A1.numberDrills).map((k) => `#${k}`) });
add({ table: "letter drills", column: "diameter", cells: LETTER_DRILLS.map((d) => d.name), l1: keys(A1.letterDrills) });
add({ table: "fractional drills", column: "diameter", cells: FRACTIONAL_DRILLS.map((d) => d.name), l1: [] });
add({ table: "metric drills", column: "diameter", cells: METRIC_DRILLS.map((d) => d.name), l1: [] });
// threads
for (const s of ["UNC", "UNF", "UNEF"] as const) {
  const t = THREADS.filter((x) => x.series === s);
  const tp = keys(A1[s]).map((sz) => `${sz}-${A1[s][sz]}`);
  const tp2 = keys(A2.unifiedThreadsPerInch.rows[s]).map((sz) => `${sz}-${(A2.unifiedThreadsPerInch.rows[s] as any)[sz].value}`);
  add({ table: `${s} threads`, column: "threads per inch", cells: t.map((x) => x.designation), l1: tp, l2: tp2 });
  add({ table: `${s} threads`, column: "tap drill", cells: t.map((x) => x.designation), l1: keys(A1.inchTapDrillChart), l2: keys(A2.inchTapDrills.rows) });
  add({ table: `${s} threads`, column: "stress area", cells: t.map((x) => x.designation), l1: keys(A1.stressAreaIn2) });
}
const mc = THREADS.filter((x) => x.series === "metric coarse"), mf = THREADS.filter((x) => x.series === "metric fine");
add({ table: "metric coarse threads", column: "pitch", cells: mc.map((x) => x.nominal), l1: keys(A1.metricCoarsePitchMm).map((k) => `M${k}`) });
add({ table: "metric coarse threads", column: "tap drill", cells: mc.map((x) => x.nominal), l1: keys(A1.metricTapDrillMm), l2: keys(A2.metricTapDrills.rows).filter((k) => !k.includes("x")) });
add({ table: "metric coarse threads", column: "stress area", cells: mc.map((x) => x.nominal), l1: keys(A1.stressAreaMm2) });
add({ table: "metric fine threads", column: "pitch", cells: mf.map((x) => x.designation) });
add({ table: "metric fine threads", column: "tap drill", cells: mf.map((x) => x.designation), l2: keys(A2.metricTapDrills.rows).filter((k) => k.includes("x")) });
add({ table: "metric fine threads", column: "stress area", cells: mf.map((x) => x.designation) });
// clearance holes
for (const [series, g1, g2, cs] of [["metric", "iso273ClearanceMm", "iso273Clearance", ["fine", "medium", "coarse"]], ["inch-asme", "inchClearanceAsmeB18_2_8_addedAfterReview", "asmeB18_2_8Clearance", ["close", "normal", "loose"]], ["inch-shop", "inchClearanceShopChart_addedAfterReview", "shopChartClearance", ["close", "free"]]] as const) {
  const rows = CLEARANCE_TABLE.rows.filter((r) => r.series === series).map((r) => r.label);
  for (const c of cs) add({ table: `${series} clearance holes`, column: c, cells: rows, l1: keys(g1 === "iso273ClearanceMm" ? A1[g1] : A1[g1].values), l2: keys(A2[g2].rows) });
}
// fasteners
const sh = (sys: string) => SOCKET_HEAD_TABLE.rows.filter((r) => r.system === sys);
const shHas = (sys: string, q: "headDiameter" | "headHeight" | "hexKey" | "cbDiameter" | "cbDepth") => sh(sys).filter((r) => r[q] != null).map((r) => (sys === "metric" ? r.label : r.nominal));
for (const q of ["headDiameter", "headHeight", "hexKey", "cbDiameter", "cbDepth"] as const) {
  add({ table: "metric socket head cap screws", column: q, cells: shHas("metric", q), l1: q === "headDiameter" ? keys(A1.shcsHeadDiaMm) : q === "hexKey" ? keys(A1.shcsHexKeyMm) : [], l2: q === "cbDiameter" || q === "cbDepth" ? [] : keys(A2.metricSocketHeadCapScrew.rows) });
  add({ table: "inch socket head cap screws", column: q, cells: shHas("inch", q), l1: q === "headDiameter" ? keys(A1.inchShcsHeadDia).map(spell) : q === "hexKey" ? keys(A1.inchShcsKey_addedAfterReview.values).map(spell) : [], l2: q === "cbDiameter" || q === "cbDepth" ? [] : keys(A2.inchSocketHeadCapScrew.rows).map(spell) });
}
const hx = (sys: string, q: "nutAcrossFlats" | "boltAcrossFlats" | "nutThickness" | "boltHeadHeight") => HEX_TABLE.rows.filter((r) => r.system === sys && r[q] != null).map((r) => (sys === "metric" ? r.label : r.nominal));
for (const q of ["nutAcrossFlats", "boltAcrossFlats", "nutThickness", "boltHeadHeight"] as const) {
  const ac = q === "nutAcrossFlats" || q === "boltAcrossFlats";
  add({ table: "metric hex nuts and bolt heads", column: q, cells: hx("metric", q), l1: q === "nutAcrossFlats" ? keys(A1.hexNutAcrossFlatsMm) : [], l2: ac ? keys(A2.metricHexAcrossFlats.rows) : [] });
  add({ table: "inch hex nuts and bolt heads", column: q, cells: hx("inch", q), l1: [], l2: ac ? keys(A2.inchHexAcrossFlats.rows).map(spell) : [] });
}
for (const [series, q, g1, g2] of [
  ["iso10642", "theoreticalMax", A1.flatHeadIso10642Mm_addedAfterReview.theoreticalMax, A2.metricFlatHeadSocket.rows],
  ["iso10642", "actualMin", A1.flatHeadIso10642Mm_addedAfterReview.actualMin, A2.metricFlatHeadSocket.rows],
  ["asme-b18.3", "theoreticalMax", A1.flatHeadInch_addedAfterReview.socketB18_3, A2.inchFlatHeadSocket82.rows],
  ["asme-b18.6.3", "theoreticalMax", A1.flatHeadInch_addedAfterReview.machineScrewB18_6_3, A2.inchFlatHeadMachineScrew82.rows],
] as const) {
  const cells = FLAT_HEAD_TABLE.rows.filter((r) => r.series === series && (q === "theoreticalMax" || r.actualMin != null)).map((r) => r.label);
  add({ table: `flat head ${series}`, column: q, cells, l1: keys(g1), l2: q === "actualMin" ? keys(g2).filter((k) => (g2 as any)[k].value.headDiameterActualMin != null) : keys(g2) });
}
for (const q of ["innerDiameter", "outerDiameter", "thickness"]) add({ table: "metric plain washers", column: q, cells: WASHER_TABLE.rows.map((r) => r.nominal), l2: keys(A2.metricPlainWasher.rows) });
add({ table: "metric dowel pins", column: "diameters listed", cells: PINS_TABLE.rows.filter((r) => r.system === "metric").map((r) => String(r.diameter)), l2: (A2.metricDowelPins.rows.diameters.value as number[]).map(String) });
add({ table: "inch dowel pins", column: "sizes listed", cells: PINS_TABLE.rows.filter((r) => r.system === "inch").map((r) => r.size), l2: (A2.inchDowelPins.rows.diameters.value as string[]).map(spell) });
for (const q of ["minBore", "maxBore"]) add({ table: "ER collets", column: q, cells: COLLET_TABLE.rows.map((r) => r.name), l2: keys(A2.erCollets.rows) });
// stock
const gaugeSys: Record<string, [keyof typeof GAUGE_TABLES, string[]]> = {
  "steel-msg": ["steel-msg", [...keys(A1.steelSheetGaugeIn), ...keys(A2.sheetGauges.rows).filter((g) => A2.sheetGauges.rows[g].value.steelManufacturersStandard != null)]],
  galvanised: ["galvanised", keys(A2.sheetGauges.rows).filter((g) => A2.sheetGauges.rows[g].value.galvanizedSteel != null)],
  stainless: ["stainless", keys(A2.sheetGauges.rows).filter((g) => A2.sheetGauges.rows[g].value.stainlessUSStandard != null)],
  "aluminium-bs": ["aluminium-bs", keys(A2.sheetGauges.rows).filter((g) => A2.sheetGauges.rows[g].value.aluminiumBrownSharpe != null)],
};
for (const [name, [sys, have]] of Object.entries(gaugeSys)) {
  const l1only = name === "steel-msg" ? keys(A1.steelSheetGaugeIn) : [];
  add({ table: `sheet gauge ${name}`, column: "thickness", cells: GAUGE_TABLES[sys].rows.map((r) => String(r.gauge)), l1: l1only, l2: have.filter((g) => !l1only.includes(g) || true) });
}
add({ table: "plywood inch", column: "actual thickness", cells: PLYWOOD_INCH.rows.map((r) => r.size), l2: keys(A2.plywoodNominalActualInch.rows).map(spell) });
for (const t of THICKNESS_TABLES) if (t.name !== "plywood nominal against actual (inch)") add({ table: t.name, column: "thickness", cells: t.rows.map((r) => r.size) });
add({ table: "end mills", column: "diameter", cells: END_MILL_TABLE.rows.map((r) => `${r.system}/${r.size}`) });
add({ table: "router bits", column: "diameter", cells: ROUTER_BIT_TABLE.rows.map((r) => `${r.system}/${r.size}`) });
const ang = A2.countersinkAndDrillPointAngles.rows.angles.value;
add({ table: "countersink angles", column: "angle", cells: COUNTERSINK_ANGLES.rows.map((r) => r.name), l2: ["inch flat head screw", "metric flat head screw / deburr", "aircraft flush rivet"].filter((_, i) => [ang.countersinkInch, ang.countersinkMetric, ang.countersinkAerospace][i] != null) });
add({ table: "drill point angles", column: "angle", cells: DRILL_POINT_ANGLES.rows.map((r) => r.name), l2: ["general purpose", "split point / hard materials", "spot"] });

// list 3: the extension list, read independently of the comparison test: for each package column, the cells the list holds a value for
import ext from "../src/standards/data/second-author-2-ext.json";
const X = ext as unknown as Record<string, { rows: Record<string, any> }>;
const extMap = new Map<string, Set<string>>();
const put = (table: string, column: string, ids: string[]) => extMap.set(`${table}|${column}`, new Set([...(extMap.get(`${table}|${column}`) ?? []), ...ids]));
const vals = (list: { value: number; unit: string }[], unit?: string) => list.map((v) => (v.unit === "in" ? v.value * 25.4 : v.value));
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.abs(b) + 1e-9;
const hasVal = (mm: number[], x: number) => mm.some((m) => close(m, x));
{
  const has = (o: any, k: string) => o && o[k] !== undefined && o[k] !== null;
  for (const [m, r] of Object.entries(X.metricHexNutStyle1.rows)) { if (has(r, "acrossFlats")) put("metric hex nuts and bolt heads", "nutAcrossFlats", [m]); if (has(r, "thicknessMax")) put("metric hex nuts and bolt heads", "nutThickness", [m]); }
  for (const [m, r] of Object.entries(X.metricHexBoltHead.rows)) { if (has(r, "acrossFlats")) put("metric hex nuts and bolt heads", "boltAcrossFlats", [m]); if (has(r, "headHeight")) put("metric hex nuts and bolt heads", "boltHeadHeight", [m]); }
  for (const g of ["inchMachineScrewHexNut", "inchHexNut"]) for (const [l, r] of Object.entries(X[g].rows)) { if (has(r, "acrossFlats")) put("inch hex nuts and bolt heads", "nutAcrossFlats", [spell(l)]); if (has(r, "thicknessMax") || has(r, "thickness")) put("inch hex nuts and bolt heads", "nutThickness", [spell(l)]); }
  const shMap: Record<string, string> = { headDiameter: "headDiameter", headHeight: "headHeight", hexKey: "hexKey", counterboreDiameter: "cbDiameter", counterboreDepth: "cbDepth" };
  for (const [m, r] of Object.entries(X.metricSocketHeadCapScrew.rows)) for (const [q, c] of Object.entries(shMap)) if (has(r, q)) put("metric socket head cap screws", c, [m]);
  for (const [l, r] of Object.entries(X.inchSocketHeadCapScrew.rows)) for (const [q, c] of Object.entries(shMap)) if (has(r, q)) put("inch socket head cap screws", c, [spell(l)]);
  for (const [m, r] of Object.entries(X.metricThreadsISO261.rows)) {
    if (r.coarse) { put("metric coarse threads", "pitch", [m]); put("metric coarse threads", "tap drill", [m]); }
    for (const f of r.fine as { pitch: { value: number } }[]) { const d = `${m}x${f.pitch.value}`; put("metric fine threads", "pitch", [d]); put("metric fine threads", "tap drill", [d]); }
  }
  for (const [d, r] of Object.entries(X.unefThreads.rows)) { put("UNEF threads", "threads per inch", [d]); if (r.tapDrill) put("UNEF threads", "tap drill", [d]); }
  for (const [d, r] of Object.entries(X.no12Threads.rows)) put(`${r.series} threads`, "tap drill", [d]);
  for (const [d, r] of Object.entries(X.largeUncUnf.rows)) { put(`${r.series} threads`, "threads per inch", [d]); put(`${r.series} threads`, "tap drill", [d]); }
  const em = X.endMillDiameters.rows, rb = X.routerBits.rows;
  put("end mills", "diameter", END_MILL_TABLE.rows.filter((r) => hasVal([...vals(em.metric), ...vals(em.inch)], r.diameter)).map((r) => `${r.system}/${r.size}`));
  put("router bits", "diameter", ROUTER_BIT_TABLE.rows.filter((r) => hasVal([...vals(rb.cuttingMetric), ...vals(rb.cuttingInch)], r.diameter)).map((r) => `${r.system}/${r.size}`));
  const ta = X.toolAngles.rows;
  put("drill point angles", "angle", [["general purpose", "drillPointGeneralSteel"], ["split point / hard materials", "drillPointSplitPointHardMaterial"], ["soft materials / plastics", "drillPointPlastics"], ["carbide", "drillPointCarbide"]].filter(([, k]) => ta[k]).map(([n]) => n));
  put("countersink angles", "angle", [["centre drill", "centreDrill"], ["metric flat head screw / deburr", "countersinkMetric"], ["inch flat head screw", "countersinkInch"], ["aircraft flush rivet", "countersinkAerospace"]].filter(([, k]) => ta[k]).map(([n]) => n));
  const tab = (name: string, list: { value: number; unit: string }[]) => put(name, "thickness", THICKNESS_TABLES.find((t) => t.name === name)!.rows.filter((r) => hasVal(vals(list), r.thickness) || hasVal(vals(list), r.nominal)).map((r) => r.size));
  tab("metric sheet thicknesses", X.metricSheetPlate.rows.thicknesses); tab("metric plate thicknesses", X.metricSheetPlate.rows.thicknesses); tab("inch plate fractions", X.inchPlate.rows.thicknesses);
  tab("plywood thicknesses (metric, birch)", [...X.plywood.rows.metric, ...X.plywood.rows.metricBalticBirch]);
  tab("acrylic sheet (metric)", X.acrylicSheet.rows.metric); tab("acrylic sheet (inch)", X.acrylicSheet.rows.inchNominal);
  tab("MDF sheet (metric)", X.mdf.rows.metric); tab("MDF sheet (inch)", X.mdf.rows.inch);
  put("plywood inch", "actual thickness", Object.keys(X.plywood.rows.inchSandedActual).map(spell));
  const gs: Record<string, string> = { steelMSG: "steel-msg", galvanized: "galvanised", stainlessUSStandard: "stainless", aluminiumBrownSharpe: "aluminium-bs" };
  for (const [q, sys] of Object.entries(gs)) put(`sheet gauge ${sys}`, "thickness", Object.keys(X.sheetGauges.rows[q]));
}
const EXT_COVERAGE = (table: string, column: string): Set<string> => extMap.get(`${table}|${column}`) ?? new Set();
const n = (c: Col, k: "l1" | "l2") => new Set(c[k] ?? []);
const covered = (c: Col, k: "l1" | "l2") => c.cells.filter((x) => n(c, k).has(x)).length;
const extCovered = (c: Col) => c.cells.filter((x) => EXT_COVERAGE(c.table, c.column).has(x)).length;

describe("coverage of the package by independent lists", () => {
  it("prints, for every table and column, the values held and the values with a second value in list 1, list 2 and list 3 (ext)", () => {
    const lines = cols.map((c) => {
      const a = covered(c, "l1"), b = covered(c, "l2"), e = extCovered(c);
      const any = c.cells.filter((x) => n(c, "l1").has(x) || n(c, "l2").has(x) || EXT_COVERAGE(c.table, c.column).has(x)).length;
      return { c, a, b, e, any, line: `${c.table.padEnd(34)} ${c.column.padEnd(18)} ${String(c.cells.length).padStart(4)} ${String(a).padStart(5)} ${String(b).padStart(5)} ${String(e).padStart(5)}   any ${String(any).padStart(4)}${c.cells.length > 0 && any === 0 ? "   <- NO independent value" : ""}` };
    });
    const total = lines.reduce((s, l) => s + l.c.cells.length, 0), anyT = lines.reduce((s, l) => s + l.any, 0);
    console.log(`COVERAGE (values in the package; with a second value in list 1 / list 2 / list 3 ext)\n${"table".padEnd(34)} ${"column".padEnd(18)} ${"n".padStart(4)} ${"l1".padStart(5)} ${"l2".padStart(5)} ${"l3".padStart(5)}\n${lines.map((l) => l.line).join("\n")}\nTOTAL ${total} values; ${anyT} with at least one independent second value; ${total - anyT} with none\nCOLUMNS WITH NO INDEPENDENT VALUE: ${lines.filter((l) => l.c.cells.length > 0 && l.any === 0).map((l) => `${l.c.table}/${l.c.column}`).join("; ")}`);
    expect(total).toBeGreaterThan(1000);
  });
  it("a list value is compared only within its own series: nothing is reported 'not held' because it belongs to another series", () => {
    const lines: string[] = [];
    for (const c of cols) for (const k of ["l1", "l2"] as const) {
      const missing = (c[k] ?? []).filter((x) => !c.cells.includes(x) && !(c.universe ?? []).includes(x));
      if (missing.length > 0) lines.push(`list ${k} names cells the package does not hold in ${c.table}/${c.column}: ${missing.join(", ")}`);
    }
    console.log(`LIST VALUES NOT HELD BY ANY SERIES OF THE PACKAGE (${lines.length} columns):\n${lines.join("\n")}`);
    expect(cols.length).toBeGreaterThan(40);
    // thread columns: every designation a list names exists in some series, so the only 'not held' values are real gaps
    for (const l of lines) expect(l, "a thread value listed under the wrong series would show here").not.toMatch(/threads\//);
  });
  it("values with no second value are counted, asserted, and named", () => {
    const none = cols.filter((c) => c.cells.length > 0).reduce((s, c) => s + c.cells.filter((x) => !(n(c, "l1").has(x) || n(c, "l2").has(x) || EXT_COVERAGE(c.table, c.column).has(x))).length, 0);
    const clr = cols.filter((c) => /clearance holes$/.test(c.table) && c.table.startsWith("metric")).map((c) => c.cells.filter((x) => !(n(c, "l1").has(x) || n(c, "l2").has(x))));
    console.log(`${none} of the package's values have no second value in any list. A wrong edit to one of them is noticed only as "changed" by the frozen inventory (kept outside this package), not as "wrong". They include the ISO 273 cells of rows no list holds (${clr[0].join(", ")}; each of fine, medium and coarse), among them the reviewer's five missed plants (M1 medium and coarse, M1.2 medium, M1.4 fine, M33 coarse). No second value was invented for them.`);
    expect(none).toBe(359);
  });
});
