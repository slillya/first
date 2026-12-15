// Rows on which two independently written lists differ, and rows only one of them holds. A disagreement is never
// settled by picking a side: the value is marked disputed with BOTH values recorded, until a published source
// decides it. Nothing is confirmed. Disputes in the clearance table live on the rows themselves (ClearanceRow.disputes);
// the ones here belong to tables with no per-row provenance. A test compares every group of both lists with the tables
// and requires these records to be exactly what it finds (none missing, none stale).
export interface Dispute {
  /** list/group/row/quantity, e.g. "second-author-2/erCollets/ER11/minBore" */
  id: string;
  /** the feature key the value belongs to, when it has one (so describeKey can say it is disputed) */
  key?: string;
  unit: "mm" | "in";
  /** the table's value, and the other list's value, in the unit above */
  table: number;
  other: number;
  /** the list that gives `other` (default second-author-2) and the confidence word that list put on it */
  list?: string;
  confidence?: string;
  /** what the value is, when the id does not say: "tap drill" */
  what?: string;
  /** further lists that also differ from the table on this cell, with their values */
  also?: { list: string; value: number; confidence: string }[];
  /**
   * Set when the table was corrected (or its rule changed) and the dispute no longer stands. `table` still holds the old value;
   * a resolved record is not reported as disputed, and identification holds only the corrected value. The grade stays V0.
   */
  resolved?: { on: string; was: number; now: number; basis: string };
  status: "disputed";
}
const EXT = "second-author-2-ext";
export const DISPUTES: Dispute[] = [
  // ER collets: this table starts the ER11 and ER16 ranges at 1 mm, the other list at 0.5 mm (its own note: some catalogues start at 1 mm)
  { id: "second-author-2/erCollets/ER11/minBore", unit: "mm", table: 1, other: 0.5, status: "disputed" },
  { id: "second-author-2/erCollets/ER16/minBore", unit: "mm", table: 1, other: 0.5, status: "disputed" },
  // galvanised gauge 28
  { id: "second-author-2/sheetGauges/28/galvanizedSteel", key: "stock/sheet-galvanised/28", unit: "in", table: 0.0172, other: 0.0187, also: [{ list: EXT, value: 0.0187, confidence: "sure" }], resolved: { on: "2026-12-15", was: 0.0172, now: 0.0187, basis: "both independent lists agree, and supplier pages give this gauge value (27 and 30 checked there): the package was one gauge number off" }, status: "disputed" },
  { id: "iso273/M1.8/fine", key: "clearance-hole/metric/M1.8/fine", unit: "mm", table: 1.9, other: 2.0, list: "second-author", also: [{ list: "second-author-2", value: 2.0, confidence: "sure" }], what: "clearance diameter", resolved: { on: "2026-12-15", was: 1.9, now: 2.0, basis: "two independent lists, the reviewer and a published chart (Fractory metric clearance hole chart) agree; the text of ISO 273 itself was not read" }, status: "disputed" },
  { id: "iso273/M1.8/medium", key: "clearance-hole/metric/M1.8/medium", unit: "mm", table: 2.0, other: 2.1, list: "second-author", also: [{ list: "second-author-2", value: 2.1, confidence: "sure" }], what: "clearance diameter", resolved: { on: "2026-12-15", was: 2.0, now: 2.1, basis: "two independent lists, the reviewer and a published chart (Fractory metric clearance hole chart) agree; the text of ISO 273 itself was not read" }, status: "disputed" },
  { id: "iso273/M1.8/coarse", key: "clearance-hole/metric/M1.8/coarse", unit: "mm", table: 2.1, other: 2.2, list: "second-author", also: [{ list: "second-author-2", value: 2.2, confidence: "sure" }], what: "clearance diameter", resolved: { on: "2026-12-15", was: 2.1, now: 2.2, basis: "two independent lists, the reviewer and a published chart (Fractory metric clearance hole chart) agree; the text of ISO 273 itself was not read" }, status: "disputed" },
  // the extension list (list 3): cells where a value it marks sure or likely differs from the table. Values it marks unsure never
  // make a cell disputed (they are reported in their own block by the test).
  // galvanised gauges 27, 29 and 30: the table is one gauge number off the extension list (28 already differs the same way)
  { id: `${EXT}/sheetGauges/galvanised/27/thickness`, key: "stock/sheet-galvanised/27", unit: "in", table: 0.0187, other: 0.0202, list: EXT, confidence: "sure", resolved: { on: "2026-12-15", was: 0.0187, now: 0.0202, basis: "both independent lists agree, and supplier pages give this gauge value (27 and 30 checked there): the package was one gauge number off" }, status: "disputed" },
  { id: `${EXT}/sheetGauges/galvanised/29/thickness`, key: "stock/sheet-galvanised/29", unit: "in", table: 0.0157, other: 0.0172, list: EXT, confidence: "likely", resolved: { on: "2026-12-15", was: 0.0157, now: 0.0172, basis: "both independent lists agree, and supplier pages give this gauge value (27 and 30 checked there): the package was one gauge number off" }, status: "disputed" },
  { id: `${EXT}/sheetGauges/galvanised/30/thickness`, key: "stock/sheet-galvanised/30", unit: "in", table: 0.0142, other: 0.0157, list: EXT, confidence: "likely", resolved: { on: "2026-12-15", was: 0.0142, now: 0.0157, basis: "both independent lists agree, and supplier pages give this gauge value (27 and 30 checked there): the package was one gauge number off" }, status: "disputed" },
  // acrylic inch: the table takes the nominal as the actual thickness; the list gives the metric-made actual
  { id: `${EXT}/acrylicSheet/1/8/actual`, key: "stock/acrylic-inch/0.125", unit: "in", table: 0.125, other: 0.118, list: EXT, confidence: "likely", what: "actual thickness", status: "disputed" },
  { id: `${EXT}/acrylicSheet/3/16/actual`, key: "stock/acrylic-inch/0.188", unit: "in", table: 0.1875, other: 0.177, list: EXT, confidence: "likely", what: "actual thickness", status: "disputed" },
  // tap drills: the table's D - P stepping floors, the list rounds .25 and .75 endings to the nearest tenth (even), and 7/16-28 differs by a drill size
  { id: `${EXT}/metricThreadsISO261/M14x1.25/tapDrill`, key: "thread-internal/M/M14x1.25", unit: "mm", table: 12.7, other: 12.8, list: EXT, confidence: "likely", what: "tap drill", resolved: { on: "2026-12-15", was: 12.7, now: 12.8, basis: "rule changed after the third list was seen: the agreement of this cell with that list is not independent evidence" }, status: "disputed" },
  { id: `${EXT}/unefThreads/7/16-28/tapDrill`, key: "thread-internal/UNEF/0.438-28", unit: "in", table: 0.404, other: 0.40625, list: EXT, confidence: "likely", what: "tap drill", status: "disputed" },
  // socket head counterbores (no key: no hole of this kind is identified from them)
  ...([
    ["metricSocketHeadCapScrew/M3/counterboreDepth", 3.4, 3.3], ["metricSocketHeadCapScrew/M5/counterboreDiameter", 10, 9.5], ["metricSocketHeadCapScrew/M8/counterboreDiameter", 15, 14],
    ["metricSocketHeadCapScrew/M10/counterboreDiameter", 18, 17.5], ["metricSocketHeadCapScrew/M14/counterboreDiameter", 24, 23], ["metricSocketHeadCapScrew/M14/counterboreDepth", 15, 15.2],
    ["metricSocketHeadCapScrew/M20/counterboreDiameter", 33, 32], ["metricSocketHeadCapScrew/M24/counterboreDiameter", 40, 39],
  ] as [string, number, number][]).map(([id, table, other]): Dispute => ({ id: `${EXT}/${id}`, unit: "mm", table, other, list: EXT, confidence: "likely", status: "disputed" })),
];
/** the list that gave the other value */
export const disputeList = (d: Dispute) => d.list ?? "second-author-2";
export const disputeFor = (id: string) => DISPUTES.find((d) => d.id === id);
export const disputeForKey = (key: string) => DISPUTES.find((d) => d.key === key && !d.resolved);
/** the corrections made: records whose dispute was resolved by changing the table */
export const CORRECTIONS = () => DISPUTES.filter((d) => d.resolved);

/**
 * Rows only one of the two lists holds (the table has no row for it, or the other list has none). Not a disagreement
 * about a value, but recorded so that a new gap cannot appear unnoticed. "absent" means that side has no such row.
 */
export interface CoverageDifference { id: string; table: number | string; other: number | string }
export const COVERAGE_DIFFERENCES: CoverageDifference[] = [
  { id: "second-author-2/metricFlatHeadSocket/M16/headDiameterTheoreticalMax", table: "absent", other: 33.6 },
  { id: "second-author-2/metricFlatHeadSocket/M16/headDiameterActualMin", table: "absent", other: 29.01 },
  { id: "second-author-2/metricFlatHeadSocket/M20/headDiameterTheoreticalMax", table: "absent", other: 40.32 },
  { id: "second-author-2/metricFlatHeadSocket/M20/headDiameterActualMin", table: "absent", other: 36.05 },
  { id: "second-author-2/inchFlatHeadSocket82/#4/headDiameterMax", table: "absent", other: 0.255 },
  { id: "second-author-2/inchFlatHeadSocket82/#6/headDiameterMax", table: "absent", other: 0.307 },
  { id: "second-author-2/inchFlatHeadSocket82/#8/headDiameterMax", table: "absent", other: 0.359 },
  { id: "second-author-2/inchFlatHeadMachineScrew82/#2/headDiameterMax", table: "absent", other: 0.172 },
  { id: "second-author-2/inchFlatHeadMachineScrew82/#4/headDiameterMax", table: "absent", other: 0.225 },
  { id: "second-author-2/inchFlatHeadMachineScrew82/#6/headDiameterMax", table: "absent", other: 0.279 },
  { id: "second-author-2/inchFlatHeadMachineScrew82/#8/headDiameterMax", table: "absent", other: 0.332 },
  { id: "second-author-2/metricHexAcrossFlats/M1.6/nut", table: "absent", other: 3.2 },
  { id: "second-author-2/metricHexAcrossFlats/M1.6/bolt", table: "absent", other: 3.2 },
  { id: "second-author-2/metricPlainWasher/M2/innerDiameter", table: "absent", other: 2.2 },
  { id: "second-author-2/metricPlainWasher/M2/outerDiameter", table: "absent", other: 5 },
  { id: "second-author-2/metricPlainWasher/M2/thickness", table: "absent", other: 0.3 },
  { id: "second-author-2/metricPlainWasher/M2.5/innerDiameter", table: "absent", other: 2.7 },
  { id: "second-author-2/metricPlainWasher/M2.5/outerDiameter", table: "absent", other: 6 },
  { id: "second-author-2/metricPlainWasher/M2.5/thickness", table: "absent", other: 0.5 },
  { id: "second-author-2/metricDowelPins/1.2", table: "absent", other: 1.2 },
  { id: "second-author-2/metricDowelPins/25", table: 25, other: "absent" },
  { id: "second-author-2/inchDowelPins/0.078", table: "absent", other: "0.078" },
  { id: "second-author-2/inchDowelPins/0.875", table: "absent", other: "0.875" },
  { id: "second-author-2/erCollets/ER8/minBore", table: "absent", other: 0.5 },
  { id: "second-author-2/erCollets/ER8/maxBore", table: "absent", other: 5 },
  { id: "second-author-2/erCollets/ER32/minBore", table: "absent", other: 2 },
  { id: "second-author-2/erCollets/ER32/maxBore", table: "absent", other: 20 },
  { id: "second-author-2/erCollets/ER40/minBore", table: "absent", other: 3 },
  { id: "second-author-2/erCollets/ER40/maxBore", table: "absent", other: 26 },
  { id: "second-author-2/sheetGauges/26/stainlessUSStandard", table: "absent", other: 0.0188 },
  { id: "second-author-2/sheetGauges/28/stainlessUSStandard", table: "absent", other: 0.0156 },
  { id: "second-author-2/unifiedThreadsPerInch/UNC/1-1/8-7", table: "1-1/8-7", other: "absent" },
  { id: "second-author-2/unifiedThreadsPerInch/UNC/1-1/4-7", table: "1-1/4-7", other: "absent" },
  { id: "second-author-2/unifiedThreadsPerInch/UNC/1-3/8-6", table: "1-3/8-6", other: "absent" },
  { id: "second-author-2/unifiedThreadsPerInch/UNC/1-1/2-6", table: "1-1/2-6", other: "absent" },
  { id: "second-author-2/unifiedThreadsPerInch/UNF/1-1/8-12", table: "1-1/8-12", other: "absent" },
  { id: "second-author-2/unifiedThreadsPerInch/UNF/1-1/4-12", table: "1-1/4-12", other: "absent" },
  { id: "second-author-2/unifiedThreadsPerInch/UNF/1-3/8-12", table: "1-3/8-12", other: "absent" },
  { id: "second-author-2/unifiedThreadsPerInch/UNF/1-1/2-12", table: "1-1/2-12", other: "absent" },
];
