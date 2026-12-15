// A second, fully independent list (src/standards/data/second-author-2.json, copied unchanged) compared with the tables.
// Agreement shows that two authors recall the same value, not that either is right. Every group of the file must be
// mapped to a comparer below: a group with no comparer fails the test, so a group can never be silently ignored.
// Where the two lists give different VALUES for a row both hold, the cell is marked disputed with BOTH values recorded: on the
// clearance row itself (ClearanceRow.disputes) or in src/standards/disputes.ts. Rows only one list holds are recorded as coverage
// differences. The test requires these records to be exactly what it finds (none unrecorded, none stale). Neither list is edited to agree.
import { describe, it, expect } from "vitest";
import list from "../src/standards/data/second-author-2.json";
import {
  CLEARANCE_TABLE, socketHead, flatHead, hexRow, washer, PINS_TABLE, COLLET_TABLE, GAUGE_TABLES, PLYWOOD_INCH, DRILL_POINT_ANGLES, COUNTERSINK_ANGLES,
  THREADS, threadByDesignation, parseFraction, inchSpelling, DISPUTES, COVERAGE_DIFFERENCES, describeKey, IN,
} from "../src/standards";

type Rows = Record<string, { value: any; unit: string; confidence: string; basis: string; note?: string }>;
const L = list as unknown as Record<string, { standard: string; note: string; rows: Rows }>;
interface Diff { id: string; table: number | string; other: number | string }
const nominalOf = (label: string) => (label.startsWith("#") ? 0.06 + 0.013 * Number(label.slice(1)) : parseFraction(label));
const spell = (label: string) => inchSpelling(nominalOf(label));
const ABSENT = "absent";

function mk(group: string) {
  const diffs: Diff[] = [];
  /** compare one quantity; tol in the unit compared. A missing table value is a disagreement. */
  const cmp = (row: string, q: string, table: number | undefined | null, other: number, tol: number) => {
    const id = `second-author-2/${group}/${row}${q ? `/${q}` : ""}`;
    if (table === undefined || table === null) { diffs.push({ id, table: ABSENT, other }); return; }
    if (Math.abs(table - other) > tol) diffs.push({ id, table: Number(table.toFixed(5)), other });
  };
  /** a row or list member the other list has and the table lacks, or the reverse */
  const only = (row: string, side: "table" | "other", value: number | string) => diffs.push({ id: `second-author-2/${group}/${row}`, table: side === "table" ? value : ABSENT, other: side === "other" ? value : ABSENT });
  return { diffs, cmp, only };
}
const INCH4 = 6e-5; // the list gives inch values to 4 places (drill decimals)
const INCH3 = 6e-4; // 3 places (head diameters)

const COMPARERS: Record<string, (rows: Rows) => Diff[]> = {
  iso273Clearance(rows) {
    const { diffs, cmp } = mk("iso273Clearance");
    for (const [m, r] of Object.entries(rows)) {
      const t = CLEARANCE_TABLE.rows.find((x) => x.series === "metric" && x.label === m);
      for (const c of ["fine", "medium", "coarse"]) cmp(m, c, t?.fits[c], r.value[c], 1e-9);
    }
    return diffs;
  },
  asmeB18_2_8Clearance(rows) {
    const { diffs, cmp } = mk("asmeB18_2_8Clearance");
    for (const [l, r] of Object.entries(rows)) {
      const t = CLEARANCE_TABLE.rows.find((x) => x.series === "inch-asme" && x.label === l);
      for (const c of ["close", "normal", "loose"]) cmp(l, c, t ? t.fits[c] / IN : undefined, r.value[c].decimal, INCH4);
    }
    return diffs;
  },
  shopChartClearance(rows) {
    const { diffs, cmp } = mk("shopChartClearance");
    for (const [l, r] of Object.entries(rows)) {
      const t = CLEARANCE_TABLE.rows.find((x) => x.series === "inch-shop" && x.label === l);
      for (const c of ["close", "free"]) cmp(l, c, t ? t.fits[c] / IN : undefined, r.value[c].decimal, INCH4);
    }
    return diffs;
  },
  metricSocketHeadCapScrew(rows) {
    const { diffs, cmp } = mk("metricSocketHeadCapScrew");
    for (const [m, r] of Object.entries(rows)) { const t = socketHead(m); for (const q of ["headDiameter", "headHeight", "hexKey"]) cmp(m, q, (t as any)?.[q], r.value[q], 1e-9); }
    return diffs;
  },
  inchSocketHeadCapScrew(rows) {
    const { diffs, cmp } = mk("inchSocketHeadCapScrew");
    for (const [l, r] of Object.entries(rows)) {
      const t = socketHead(spell(l));
      cmp(l, "headDiameter", t ? t.headDiameter / IN : undefined, r.value.headDiameter, INCH3);
      cmp(l, "headHeight", t ? t.headHeight / IN : undefined, r.value.headHeight, INCH3);
      cmp(l, "hexKey", t ? t.hexKey / IN : undefined, r.value.hexKey.decimal, INCH4);
    }
    return diffs;
  },
  metricFlatHeadSocket(rows) {
    const { diffs, cmp } = mk("metricFlatHeadSocket");
    for (const [m, r] of Object.entries(rows)) {
      const t = flatHead("iso10642", m);
      cmp(m, "headDiameterTheoreticalMax", t?.theoreticalMax, r.value.headDiameterTheoreticalMax, 1e-9);
      cmp(m, "headDiameterActualMin", t?.actualMin, r.value.headDiameterActualMin, 1e-9);
    }
    return diffs;
  },
  inchFlatHeadSocket82(rows) {
    const { diffs, cmp } = mk("inchFlatHeadSocket82");
    for (const [l, r] of Object.entries(rows)) { const t = flatHead("asme-b18.3", spell(l)); cmp(l, "headDiameterMax", t ? t.theoreticalMax / IN : undefined, r.value.headDiameterMax, INCH3); }
    return diffs;
  },
  inchFlatHeadMachineScrew82(rows) {
    const { diffs, cmp } = mk("inchFlatHeadMachineScrew82");
    for (const [l, r] of Object.entries(rows)) { const t = flatHead("asme-b18.6.3", spell(l)); cmp(l, "headDiameterMax", t ? t.theoreticalMax / IN : undefined, r.value.headDiameterMax, INCH3); }
    return diffs;
  },
  metricHexAcrossFlats(rows) {
    const { diffs, cmp } = mk("metricHexAcrossFlats");
    for (const [m, r] of Object.entries(rows)) {
      const t = hexRow(m), v = typeof r.value === "number" ? r.value : r.value.iso; // the ISO value; the DIN value of M10, M12, M14 is a different standard
      cmp(m, "nut", t?.nutAcrossFlats, v, 1e-9); cmp(m, "bolt", t?.boltAcrossFlats, v, 1e-9);
    }
    return diffs;
  },
  inchHexAcrossFlats(rows) {
    const { diffs, cmp } = mk("inchHexAcrossFlats");
    for (const [l, r] of Object.entries(rows)) {
      const t = hexRow(spell(l));
      cmp(l, "nut", t?.nutAcrossFlats != null ? t.nutAcrossFlats / IN : undefined, r.value.nut.decimal, INCH4);
      cmp(l, "bolt", t?.boltAcrossFlats != null ? t.boltAcrossFlats / IN : undefined, r.value.bolt.decimal, INCH4);
    }
    return diffs;
  },
  metricPlainWasher(rows) {
    const { diffs, cmp } = mk("metricPlainWasher");
    for (const [m, r] of Object.entries(rows)) { const t = washer(m); for (const q of ["innerDiameter", "outerDiameter", "thickness"]) cmp(m, q, (t as any)?.[q], r.value[q], 1e-9); }
    return diffs;
  },
  metricDowelPins(rows) {
    const { diffs, only } = mk("metricDowelPins");
    const mine = PINS_TABLE.rows.filter((p) => p.system === "metric").map((p) => p.diameter), theirs: number[] = rows.diameters.value;
    for (const d of theirs) if (!mine.includes(d)) only(String(d), "other", d);
    for (const d of mine) if (!theirs.includes(d)) only(String(d), "table", d);
    return diffs;
  },
  inchDowelPins(rows) {
    const { diffs, only } = mk("inchDowelPins");
    const mine = PINS_TABLE.rows.filter((p) => p.system === "inch").map((p) => p.size), theirs: string[] = rows.diameters.value.map(spell);
    for (const s of theirs) if (!mine.includes(s)) only(s, "other", s);
    for (const s of mine) if (!theirs.includes(s)) only(s, "table", s);
    return diffs;
  },
  erCollets(rows) {
    const { diffs, cmp } = mk("erCollets");
    for (const [n, r] of Object.entries(rows)) { const t = COLLET_TABLE.rows.find((x) => x.name === n); cmp(n, "minBore", t?.minBore, r.value.minBore, 1e-9); cmp(n, "maxBore", t?.maxBore, r.value.maxBore, 1e-9); }
    return diffs;
  },
  sheetGauges(rows) {
    const { diffs, cmp } = mk("sheetGauges");
    const sys: Record<string, keyof typeof GAUGE_TABLES> = { steelManufacturersStandard: "steel-msg", galvanizedSteel: "galvanised", stainlessUSStandard: "stainless", aluminiumBrownSharpe: "aluminium-bs" };
    for (const [g, r] of Object.entries(rows)) for (const [q, s] of Object.entries(sys)) {
      if (r.value[q] === null) continue; // the list says it has no such gauge
      const t = GAUGE_TABLES[s].rows.find((x) => x.gauge === Number(g));
      cmp(g, q, t ? t.thickness / IN : undefined, r.value[q], INCH4);
    }
    return diffs;
  },
  plywoodNominalActualInch(rows) {
    const { diffs, cmp } = mk("plywoodNominalActualInch");
    for (const [l, r] of Object.entries(rows)) { const t = PLYWOOD_INCH.rows.find((x) => x.size === spell(l)); cmp(l, "actual", t ? t.thickness / IN : undefined, r.value.decimal, INCH4); }
    return diffs;
  },
  countersinkAndDrillPointAngles(rows) {
    const { diffs, cmp } = mk("countersinkAndDrillPointAngles");
    const v = rows.angles.value;
    const cs = (n: string) => COUNTERSINK_ANGLES.rows.find((x) => x.name === n)?.angle, dp = (n: string) => DRILL_POINT_ANGLES.rows.find((x) => x.name === n)?.angle;
    cmp("angles", "countersinkInch", cs("inch flat head screw"), v.countersinkInch, 0);
    cmp("angles", "countersinkMetric", cs("metric flat head screw / deburr"), v.countersinkMetric, 0);
    cmp("angles", "countersinkAerospace", cs("aircraft flush rivet"), v.countersinkAerospace, 0);
    cmp("angles", "drillPointGeneral", dp("general purpose"), v.drillPointGeneral, 0);
    cmp("angles", "drillPointHardMaterials", dp("split point / hard materials"), v.drillPointHardMaterials, 0);
    cmp("angles", "spotDrill", dp("spot"), v.spotDrill, 0);
    return diffs;
  },
  metricTapDrills(rows) {
    const { diffs, cmp } = mk("metricTapDrills");
    for (const [m, r] of Object.entries(rows)) {
      const t = m.includes("x") ? threadByDesignation(m) : THREADS.find((x) => x.series === "metric coarse" && x.nominal === m);
      cmp(m, "", t?.tapDrill.diameter, r.value, 1e-9);
    }
    return diffs;
  },
  inchTapDrills(rows) {
    const { diffs, cmp } = mk("inchTapDrills");
    for (const [d, r] of Object.entries(rows)) { const t = threadByDesignation(d); cmp(d, "", t ? t.tapDrill.diameter / IN : undefined, r.value.decimal, INCH4); }
    return diffs;
  },
  unifiedThreadsPerInch(rows) {
    const { diffs, only } = mk("unifiedThreadsPerInch");
    for (const s of ["UNC", "UNF", "UNEF"]) {
      const theirs = Object.entries(rows[s] as unknown as Record<string, { value: number }>).map(([sz, r]) => `${sz}-${r.value}`);
      const mine = THREADS.filter((t) => t.series === s).map((t) => t.designation);
      for (const d of theirs) if (!mine.includes(d)) only(`${s}/${d}`, "other", d);
      for (const d of mine) if (!theirs.includes(d)) only(`${s}/${d}`, "table", d);
    }
    return diffs;
  },
};

const CLEARANCE_GROUPS: Record<string, { series: string; inch: boolean }> = {
  iso273Clearance: { series: "metric", inch: false }, asmeB18_2_8Clearance: { series: "inch-asme", inch: true }, shopChartClearance: { series: "inch-shop", inch: true },
};
const L2 = "second-author-2";

describe("second author 2: every group is mapped to a table and compared", () => {
  it("every group of the file has a comparer, and every comparer has a group (a group can never be silently ignored)", () => {
    expect(Object.keys(L).sort()).toEqual(Object.keys(COMPARERS).sort());
    for (const g of Object.keys(L)) { expect(Object.keys(L[g].rows).length, g).toBeGreaterThan(0); expect(L[g].standard.length, g).toBeGreaterThan(2); }
  });
  const found: Diff[] = [];
  const clearanceCells = new Set<string>();
  for (const g of Object.keys(COMPARERS)) {
    it(`${g}: compared with the table; every disagreement is recorded with both values`, () => {
      const diffs = COMPARERS[g](L[g].rows);
      found.push(...diffs);
      for (const d of diffs) {
        const [, , row, cls] = d.id.split("/"); // "second-author-2/<group>/<row>/<quantity>" (rows with a slash, such as 1/4, are handled below)
        void row; void cls;
        if (CLEARANCE_GROUPS[g]) {
          const { series, inch } = CLEARANCE_GROUPS[g];
          const rest = d.id.slice(`second-author-2/${g}/`.length), cut = rest.lastIndexOf("/"), label = rest.slice(0, cut), c = rest.slice(cut + 1);
          const r = CLEARANCE_TABLE.rows.find((x) => x.series === series && x.label === label)!;
          expect(r, `${d.id}: the other list has a row the table lacks, which belongs in coverage`).toBeDefined();
          const cell = r.disputes?.[c];
          expect(cell, `UNRECORDED disagreement ${d.id}: table ${d.table} vs other list ${d.other}`).toBeDefined();
          const rec = cell!.others.find((o) => o.list === L2);
          expect(rec, `${d.id}: no record of the list second-author-2`).toBeDefined();
          expect(Math.abs(rec!.value / (inch ? IN : 1) - Number(d.other)), `${d.id}: recorded other value ${rec!.value} mm`).toBeLessThanOrEqual(inch ? INCH4 : 1e-9);
          expect(r.status, d.id).toBe("disputed");
          clearanceCells.add(`${series}/${label}/${c}`);
        } else if (d.table === ABSENT || d.other === ABSENT) {
          const rec = COVERAGE_DIFFERENCES.find((x) => x.id === d.id);
          expect(rec, `UNRECORDED coverage difference ${d.id}: table ${d.table} vs other list ${d.other}`).toBeDefined();
          expect(String(rec!.table), d.id).toBe(String(d.table)); expect(String(rec!.other), d.id).toBe(String(d.other));
        } else {
          const rec = DISPUTES.find((x) => x.id === d.id);
          expect(rec, `UNRECORDED disagreement ${d.id}: table ${d.table} vs other list ${d.other}`).toBeDefined();
          expect(rec!.table, d.id).toBeCloseTo(Number(d.table), 4); expect(rec!.other, d.id).toBeCloseTo(Number(d.other), 4);
        }
      }
    });
  }
  it("nothing recorded is stale: every dispute and coverage difference of this list is a difference found now", () => {
    for (const d of DISPUTES.filter((x) => x.id.startsWith("second-author-2/") && !x.resolved)) expect(found.some((f) => f.id === d.id), `stale dispute ${d.id}`).toBe(true);
    for (const d of COVERAGE_DIFFERENCES) expect(found.some((f) => f.id === d.id), `stale coverage difference ${d.id}`).toBe(true);
    for (const r of CLEARANCE_TABLE.rows) for (const [c, cell] of Object.entries(r.disputes ?? {})) if (cell.others.some((o) => o.list === L2)) expect(clearanceCells.has(`${r.series}/${r.label}/${c}`), `stale clearance dispute ${r.series} ${r.label} ${c}`).toBe(true);
  });
  it("a disputed gauge value is reported as disputed by describeKey; all disagreements are printed", () => {
    expect(describeKey("stock/sheet-galvanised/28")).not.toMatch(/disputed/); // corrected in round 4: the record is resolved (see standards-round4)
    const disputed = found.filter((d) => d.table !== ABSENT && d.other !== ABSENT);
    expect(found.length - disputed.length).toBe(COVERAGE_DIFFERENCES.length); expect(COVERAGE_DIFFERENCES.length).toBe(39); expect(DISPUTES.filter((x) => x.id.startsWith("second-author-2/")).length).toBe(3);
    const clr = found.filter((d) => d.table !== ABSENT && d.other !== ABSENT && CLEARANCE_GROUPS[d.id.split("/")[1]]).length;
    console.log(`SECOND-AUTHOR-2 differences: ${found.length - disputed.length} coverage differences (a row only one list holds) + ${DISPUTES.filter((x) => x.id.startsWith("second-author-2/")).length} disputes outside the clearance table + ${clr} disputed clearance cells; value disagreements in all: ${disputed.length}\n${disputed.map((d) => `${d.id}: table ${d.table} vs other ${d.other}`).join("\n")}`);
  });
});
