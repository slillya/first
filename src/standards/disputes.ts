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
  status: "disputed";
}
export const DISPUTES: Dispute[] = [
  // ER collets: this table starts the ER11 and ER16 ranges at 1 mm, the other list at 0.5 mm (its own note: some catalogues start at 1 mm)
  { id: "second-author-2/erCollets/ER11/minBore", unit: "mm", table: 1, other: 0.5, status: "disputed" },
  { id: "second-author-2/erCollets/ER16/minBore", unit: "mm", table: 1, other: 0.5, status: "disputed" },
  // galvanised gauge 28
  { id: "second-author-2/sheetGauges/28/galvanizedSteel", key: "stock/sheet-galvanised/28", unit: "in", table: 0.0172, other: 0.0187, status: "disputed" },
];
export const disputeFor = (id: string) => DISPUTES.find((d) => d.id === id);
export const disputeForKey = (key: string) => DISPUTES.find((d) => d.key === key);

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
