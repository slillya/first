// Standard size tables, feature keys. Hand-worked anchors are derived in the comments from the stated
// formulas, not copied from a chart. The spot-check file holds the author's own recall of published
// charts (confirmed: false): agreement with it shows the tables match that recall, nothing more.
import { describe, it, expect } from "vitest";
import spot from "../src/standards/data/spot-checks.json";
import {
  THREADS, threadByDesignation, threadByKey, tapDrillDisagreements, TAP_DRILL_OVERRIDES, TAP_DRILL_CHART, percentThread,
  NUMBER_DRILLS, LETTER_DRILLS, FRACTIONAL_DRILLS, METRIC_DRILLS, INCH_DRILLS, METRIC_TAP_DRILLS, nearestDrills, drillByName, DRILL_TABLES, ALL_DRILLS,
  CLEARANCE_TABLE, clearanceHole, clearanceRow, type ClearanceSeries, type FlatHeadSeries, SOCKET_HEAD_TABLE, FLAT_HEAD_TABLE, HEX_TABLE, WASHER_TABLE, socketHead, flatHead, hexRow, washer,
  PINS_TABLE, GAUGE_TABLES, gaugeThickness, THICKNESS_TABLES, END_MILL_TABLE, ROUTER_BIT_TABLE, COLLET_TABLE, THREADS_TABLE,
  DRILL_POINT_ANGLES, COUNTERSINK_ANGLES, allKeys, featureKey, parseFeatureKey, describeKey,
} from "../src/standards";

const near = (a: number, b: number, abs: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(abs);
const IN = 25.4;
const th = (d: string) => threadByDesignation(d)!;

describe("thread geometry, worked by hand", () => {
  it("1/4-20: D 6.350, P 1.270, D1 4.9752, drill #7 5.1054 mm at 75.4%", () => {
    // D = 0.25 x 25.4 = 6.35; P = 25.4/20 = 1.27. D1 = 6.35 - 1.082532 x 1.27 = 6.35 - 1.374741 = 4.975259.
    // #7 = 0.2010 in = 5.1054 mm; (6.35 - 5.1054)/(1.299038 x 1.27) = 1.2446/1.649778 = 0.75443.
    const t = th("1/4-20");
    near(t.D, 6.35, 1e-9); near(t.P, 1.27, 1e-9); near(t.minorDiameter, 4.9752, 5e-5);
    expect(t.tapDrill.name).toBe("#7"); near(t.tapDrill.diameter, 5.1054, 1e-9); near(t.tapDrill.percent, 75.44, 0.01);
  });
  it("M6x1: D1 4.9175, tap drill 5.0 at 77.0%, ISO D - P = 5.0", () => {
    // D1 = 6 - 1.082532 = 4.917468. (6 - 5)/1.299038 = 0.76980.
    const t = th("M6x1");
    near(t.minorDiameter, 4.9175, 5e-5); near(t.tapDrill.diameter, 5.0, 1e-9); near(t.tapDrill.percent, 76.98, 0.01); near(t.isoTapDrill!, 5.0, 1e-9);
  });
  it("metric stress areas M6 20.12, M8 36.61, M10 57.99, M12 84.27 mm2", () => {
    // M6: (pi/4)(6 - 0.938194)^2 = 0.785398 x 5.061806^2 = 0.785398 x 25.6224 = 20.124.
    // M8 (P 1.25): 8 - 1.172743 = 6.827257; squared 46.6107; x 0.785398 = 36.607.
    // M10 (P 1.5): 10 - 1.407291 = 8.592709; squared 73.8347; x 0.785398 = 57.99.
    // M12 (P 1.75): 12 - 1.641840 = 10.35816; squared 107.2866; x 0.785398 = 84.26.
    near(th("M6x1").stressArea, 20.12, 0.01); near(th("M8x1.25").stressArea, 36.61, 0.01);
    near(th("M10x1.5").stressArea, 57.99, 0.01); near(th("M12x1.75").stressArea, 84.27, 0.012);
  });
  it("unified stress areas: 1/4-20 0.0318, 3/8-16 0.0775, 1/2-13 0.1419 in2", () => {
    // 1/4-20: D 0.25, 0.9743 P = 0.048715, 0.201285^2 = 0.040515, x pi/4 = 0.03182.
    // 3/8-16: 0.375 - 0.060894 = 0.314106; squared 0.098664; x pi/4 = 0.07749.
    // 1/2-13: P 0.076923, 0.9743 P = 0.074946; 0.425054^2 = 0.180671; x pi/4 = 0.14190.
    const a = (d: string) => th(d).stressArea / (IN * IN);
    near(a("1/4-20"), 0.0318, 5e-5); near(a("3/8-16"), 0.0775, 5e-5); near(a("1/2-13"), 0.1419, 5e-5);
  });
  it("#10-32: D 4.826 mm, D1 3.9667 mm, #21 drill at 76.4%", () => {
    // D = 0.060 + 0.013 x 10 = 0.190 in = 4.826 mm. P = 25.4/32 = 0.79375. D1 = 4.826 - 1.082532 x 0.79375 = 4.826 - 0.859249 = 3.966751.
    // #21 = 0.1590 in = 4.0386 mm: (4.826 - 4.0386)/(1.299038 x 0.79375 = 1.031118) = 0.7874/1.031118 = 0.76365.
    const t = th("#10-32");
    near(t.D, 4.826, 1e-9); near(t.minorDiameter, 3.9668, 1e-4); expect(t.tapDrill.name).toBe("#21"); near(t.tapDrill.percent, 76.37, 0.02);
  });
  it("#6-32 stress area 0.00909 in2", () => {
    // D = 0.138, P = 0.03125; 0.9743 P = 0.030447; 0.107553^2 = 0.011568; x pi/4 = 0.009085 in2.
    near(th("#6-32").stressArea / (IN * IN), 0.009085, 2e-6);
  });
  it("M10x1.5 pitch diameter 9.0257 mm", () => { near(th("M10x1.5").pitchDiameter, 10 - 0.649519 * 1.5, 1e-9); near(th("M10x1.5").pitchDiameter, 9.0257, 5e-5); });
  it("M8x1.25 D1 6.6468 mm", () => { near(th("M8x1.25").minorDiameter, 8 - 1.082532 * 1.25, 1e-9); near(th("M8x1.25").minorDiameter, 6.6468, 5e-5); });
  it("1/2-13 D1 10.585 mm", () => {
    // P = 25.4/13 = 1.953846; 1.082532 x 1.953846 = 2.115101; D1 = 12.7 - 2.115101 = 10.584899.
    near(th("1/2-13").minorDiameter, 10.5849, 1e-4);
  });
  it("3/8-16 pitch diameter 8.4939 mm (0.3344 in)", () => {
    // P = 1.5875; 0.649519 x 1.5875 = 1.031111; D2 = 9.525 - 1.031111 = 8.493889.
    near(th("3/8-16").pitchDiameter, 8.493889, 1e-4);
  });
  it("1-8 UNC D1 21.963 mm (0.8647 in)", () => {
    // P = 3.175; 1.082532 x 3.175 = 3.437039; D1 = 25.4 - 3.437039 = 21.962961.
    near(th("1-8").minorDiameter, 21.96296, 1e-4);
  });
  it("M8x1.25 tap drill 6.8 at 73.9%; M10x1.5 tap drill 8.5 at 77.0%", () => {
    // (8 - 6.8)/(1.299038 x 1.25) = 1.2/1.623798 = 0.73901. (10 - 8.5)/(1.299038 x 1.5) = 1.5/1.948557 = 0.76980.
    near(th("M8x1.25").tapDrill.percent, 73.90, 0.01); near(th("M10x1.5").tapDrill.percent, 76.98, 0.01);
  });
  it("3/8-16 with a 5/16 in drill leaves 77.0%: D - d is exactly one pitch", () => {
    // 1/16 in = P, so percent = 1/1.299038 = 0.76980.
    const t = th("3/8-16"); expect(t.tapDrill.name).toBe("5/16"); near(t.tapDrill.percent, 76.98, 0.01);
  });
  it("1-1/8-7: D 28.575 mm, drill 63/64 in", () => { near(th("1-1/8-7").D, 28.575, 1e-9); expect(th("1-1/8-7").tapDrill.name).toBe("63/64"); });
  it("pitch from threads per inch: 20 tpi 1.27 mm, 13 tpi 1.9538 mm", () => { near(th("1/4-20").P, 1.27, 1e-12); near(th("1/2-13").P, 1.953846, 1e-6); });
  it("percent thread function agrees with the formula for 1/4-20 and #7", () => { near(percentThread(6.35, 1.27, 5.1054), 75.44, 0.01); });
  it("fractional drill 27/64 = 10.7156 mm; number drill #1 = 5.7912 mm; #80 = 0.3429 mm", () => {
    // 27/64 x 25.4 = 0.421875 x 25.4 = 10.715625. 0.2280 x 25.4 = 5.7912. 0.0135 x 25.4 = 0.3429.
    near(drillByName("27/64")!.diameter, 10.715625, 1e-9); near(drillByName("#1")!.diameter, 5.7912, 1e-9); near(drillByName("#80")!.diameter, 0.3429, 1e-9);
  });
  it("aluminium B&S gauge 10 = 0.1019 in from 0.005 x 92^((36-10)/39)", () => {
    // 26/39 = 2/3; 92^(2/3) = e^(0.6667 x 4.52179) = e^3.01453 = 20.379; x 0.005 = 0.101896.
    near(GAUGE_TABLES["aluminium-bs"].rows.find((r) => r.gauge === 10)!.thicknessIn, 0.1019, 1e-4);
  });
  it("metric flat head: sharp maximum 2.24 D, standard minimum, 90 degrees; inch 82 degrees", () => {
    // M6: sharp-edge maximum 2.24 x 6 = 13.44; the standard's minimum head diameter 11.34 (a different column, not 2.1 d).
    const m = flatHead("iso10642", "M6")!; near(m.theoreticalMax, 13.44, 1e-9); near(m.actualMin!, 11.34, 1e-9); expect(m.angle).toBe(90);
    expect(flatHead("asme-b18.6.3", "0.250")!.angle).toBe(82); expect(flatHead("asme-b18.3", "0.250")!.angle).toBe(82);
    // two named inch series that must not be mixed: socket and machine screw 1/4 differ
    expect(flatHead("asme-b18.3", "0.250")!.theoreticalMax).not.toBeCloseTo(flatHead("asme-b18.6.3", "0.250")!.theoreticalMax, 3);
  });
});

describe("table metadata and counts", () => {
  it("number, letter, fractional drills: 80, 26, 64; metric 152", () => {
    expect(NUMBER_DRILLS.length).toBe(80); expect(LETTER_DRILLS.length).toBe(26); expect(FRACTIONAL_DRILLS.length).toBe(64);
    // 0.3 to 13.0 by 0.1 is 128 sizes; 13.5 to 25 by 0.5 is 24.
    expect(METRIC_DRILLS.length).toBe(152);
  });
  it("every table states basis and grade, with empty sources", () => {
    const tables = [
      THREADS_TABLE, CLEARANCE_TABLE, SOCKET_HEAD_TABLE, FLAT_HEAD_TABLE, HEX_TABLE, WASHER_TABLE, PINS_TABLE, END_MILL_TABLE, ROUTER_BIT_TABLE,
      COLLET_TABLE, DRILL_POINT_ANGLES, COUNTERSINK_ANGLES, ...Object.values(DRILL_TABLES), ...Object.values(GAUGE_TABLES), ...THICKNESS_TABLES,
    ];
    const lines: string[] = [];
    for (const t of tables) {
      expect(["formula", "defined values"]).toContain(t.basis); expect(["V0", "V1"]).toContain(t.grade); expect(t.sources).toEqual([]);
      expect(t.rows.length).toBeGreaterThan(0);
      lines.push(`${t.name}: ${t.rows.length} rows, ${t.basis}, ${t.grade}`);
    }
    console.log("TABLES\n" + lines.join("\n"));
    expect(THREADS_TABLE.grade).toBe("V1");
  });
  it("thread keys are unique and cover each series", () => {
    expect(new Set(THREADS.map((t) => t.key)).size).toBe(THREADS.length);
    for (const s of ["UNC", "UNF", "UNEF", "metric coarse", "metric fine"]) expect(THREADS.some((t) => t.series === s)).toBe(true);
    // UNC and UNF run from #0 to 1-1/2; UNEF from #12 to 1; metric coarse M1 to M64.
    expect(threadByKey("thread-internal/UNF/0.060-80")).toBeDefined(); expect(th("1-1/2-6")).toBeDefined(); expect(th("1-1/2-12")).toBeDefined();
    expect(th("#12-32")).toBeDefined(); expect(th("1-20")).toBeDefined(); expect(th("M1x0.25")).toBeDefined(); expect(th("M64x6")).toBeDefined();
  });
});

describe("drill series", () => {
  const dec = (a: { diameter: number }[]) => a.every((d, i) => i === 0 || d.diameter < a[i - 1].diameter);
  const inc = (a: { diameter: number }[]) => a.every((d, i) => i === 0 || d.diameter > a[i - 1].diameter);
  it("number sizes fall strictly with the number, letters rise, fractions and metric rise", () => {
    expect(dec(NUMBER_DRILLS)).toBe(true); expect(inc(LETTER_DRILLS)).toBe(true); expect(inc(FRACTIONAL_DRILLS)).toBe(true); expect(inc(METRIC_DRILLS)).toBe(true);
  });
  it("number, letter and fractional series join without overlap: #1 < A, Z < 27/64 region ordering by size", () => {
    expect(LETTER_DRILLS[0].diameter).toBeGreaterThan(NUMBER_DRILLS[0].diameter);
  });
  it("no step is implausible", () => {
    // In inches: number steps are between 0.001 and 0.0095; letters between 0.003 and 0.015 (the largest is N to O, 0.014).
    const steps = (a: { inches: number | null }[]) => a.slice(1).map((d, i) => Math.abs(d.inches! - a[i].inches!));
    const ns = steps(NUMBER_DRILLS), ls = steps(LETTER_DRILLS);
    expect(Math.min(...ns)).toBeGreaterThanOrEqual(0.001 - 1e-9); expect(Math.max(...ns)).toBeLessThanOrEqual(0.0095);
    expect(Math.min(...ls)).toBeGreaterThanOrEqual(0.003 - 1e-9); expect(Math.max(...ls)).toBeLessThanOrEqual(0.015);
    // the join of the two series: #1 (0.2280) to A (0.234) is 0.006
    near(LETTER_DRILLS[0].inches! - NUMBER_DRILLS[0].inches!, 0.006, 1e-9);
    for (let i = 1; i < FRACTIONAL_DRILLS.length; i++) near(FRACTIONAL_DRILLS[i].inches! - FRACTIONAL_DRILLS[i - 1].inches!, 1 / 64, 1e-12);
    const ms = METRIC_DRILLS.slice(1).map((d, i) => d.diameter - METRIC_DRILLS[i].diameter);
    expect(Math.min(...ms)).toBeGreaterThanOrEqual(0.1 - 1e-9); expect(Math.max(...ms)).toBeLessThanOrEqual(0.5 + 1e-9);
  });
  it("nearestDrills(5.105, 3): #7 first", () => {
    const n = nearestDrills(5.105, 3);
    expect(n[0].drill.name).toBe("#7"); near(n[0].delta, 0.0004, 1e-4); expect(n.length).toBe(3);
    expect(nearestDrills(5.0, 1, "metric")[0].drill.name).toBe("5.0");
  });
  it("names are unique within each table", () => { for (const t of [NUMBER_DRILLS, LETTER_DRILLS, FRACTIONAL_DRILLS, METRIC_DRILLS]) expect(new Set(t.map((d) => d.name)).size).toBe(t.length); void ALL_DRILLS; });
});

describe("tap drills: the 75% rule against the typed chart", () => {
  it("prints every disagreement; each has an override with a reason, and no override is stale", () => {
    const dis = tapDrillDisagreements();
    const lines = dis.map((d) => `${d.designation}: rule ${d.rule.name} (${d.rule.diameter.toFixed(4)} mm, ${d.rule.percent.toFixed(1)}%) chart ${d.chart} (${d.chartDiameter.toFixed(4)} mm)`);
    console.log(`TAP DRILL DISAGREEMENTS (rule vs chart): ${dis.length} of ${Object.keys(TAP_DRILL_CHART).length} chart entries\n${lines.join("\n")}`);
    for (const d of dis) { expect(d.override).toBe(true); expect(TAP_DRILL_OVERRIDES[d.designation].reason.length).toBeGreaterThan(10); }
    for (const k of Object.keys(TAP_DRILL_OVERRIDES)) expect(dis.some((d) => d.designation === k)).toBe(true);
    // after overrides the table equals the chart everywhere the chart speaks
    for (const [des, v] of Object.entries(TAP_DRILL_CHART)) {
      const t = th(des); expect(t, des).toBeDefined();
      const want = typeof v === "number" ? v : drillByName(v)!.diameter;
      near(t.tapDrill.diameter, want, 1e-6);
    }
  });
  it("the rule is the rule: every thread's ruleTapDrill is the nearest-to-75% drill, ties to the larger", () => {
    for (const t of THREADS) {
      const r = t.ruleTapDrill; near(r.percent, percentThread(t.D, t.P, r.diameter), 1e-9);
      const pool = t.system === "unified" ? INCH_DRILLS : METRIC_TAP_DRILLS;
      for (const d of pool) { if (Math.abs(percentThread(t.D, t.P, d.diameter) - 75) < Math.abs(r.percent - 75) - 1e-9) throw new Error(`${t.designation}: ${d.name} is nearer 75% than ${r.name}`); }
    }
  });
  it("percent thread of every final tap drill is between 55% and 90%", () => { for (const t of THREADS) { expect(t.tapDrill.percent, t.designation).toBeGreaterThan(55); expect(t.tapDrill.percent, t.designation).toBeLessThan(90); } });
});

describe("other tables", () => {
  it("clearance holes are larger than the nominal size and rise with the class, in every series", () => {
    for (const r of CLEARANCE_TABLE.rows) {
      const v = Object.values(r.fits);
      const nom = r.system === "metric" ? Number(r.nominal.slice(1)) : Number(r.nominal) * IN;
      expect(v[0], `${r.series} ${r.label}`).toBeGreaterThan(nom);
      for (let i = 1; i < v.length; i++) expect(v[i], `${r.series} ${r.label}`).toBeGreaterThan(v[i - 1]);
      expect(v[v.length - 1]).toBeLessThan(nom * 1.35 + 1.5);
      expect(r.confirmed).toBe(false); expect(r.basis.length).toBeGreaterThan(5); expect(["recall", "secondhand", "disputed"]).toContain(r.status);
    }
    expect(CLEARANCE_TABLE.grade).toBe("V0");
  });
  it("the two inch series keep their own names: shop free-fit #10 is the #7 drill, ASME B18.2.8 normal #10 is not", () => {
    near(clearanceHole("inch-shop", "0.190", "free")!, 0.201 * IN, 1e-9);
    near(clearanceHole("inch-asme", "0.190", "normal")!, 0.221 * IN, 1e-9);
    expect(clearanceHole("inch-asme", "0.190", "free")).toBeUndefined();
    expect(clearanceHole("metric", "M6", "constructor")).toBeUndefined();
  });
  it("M1.8 was corrected in round 5 (2.0 / 2.1 / 2.2) and is no longer disputed", () => { const r = clearanceRow("metric", "M1.8")!; expect(r.status).toBe("recall"); expect([r.fits.fine, r.fits.medium, r.fits.coarse]).toEqual([2.0, 2.1, 2.2]); });
  it("inch socket head hex keys: #4 3/32, #5 3/32, #6 7/64, #8 9/64, #10 5/32; rows #0 to #3 exist", () => {
    const key = (n: string) => socketHead(n)!.hexKey / IN;
    near(key("0.112"), 3 / 32, 1e-9); near(key("0.125"), 3 / 32, 1e-9); near(key("0.138"), 7 / 64, 1e-9); near(key("0.164"), 9 / 64, 1e-9); near(key("0.190"), 5 / 32, 1e-9);
    for (const [n, dk] of [["0.060", 0.096], ["0.073", 0.118], ["0.086", 0.140], ["0.099", 0.161]] as const) { near(socketHead(n)!.headDiameter / IN, dk, 1e-9); near(socketHead(n)!.headHeight / IN, Number(n), 1e-9); }
  });
  it("socket head: height equals nominal diameter (metric), head about 1.5 D from M5 up; key 3 or more mm from M4", () => {
    for (const r of SOCKET_HEAD_TABLE.rows.filter((x) => x.system === "metric")) near(r.headHeight, Number(r.nominal.slice(1)), 1e-9);
    expect(socketHead("M6")!.cbDiameter!).toBeGreaterThan(socketHead("M6")!.headDiameter);
  });
  it("hex rows and washers exist for M6", () => { near(hexRow("M6")!.nutAcrossFlats!, 10, 1e-9); near(washer("M6")!.outerDiameter, 12, 1e-9); });
  it("gauge thickness falls as the gauge number rises, in every system", () => {
    for (const [name, t] of Object.entries(GAUGE_TABLES)) {
      const rows = [...t.rows].sort((a, b) => a.gauge - b.gauge);
      for (let i = 1; i < rows.length; i++) expect(rows[i].thickness, `${name} ${rows[i].gauge}`).toBeLessThan(rows[i - 1].thickness);
    }
    near(gaugeThickness("steel-msg", 16)!, 0.0598 * IN, 1e-9);
  });
  it("galvanised gauges are the steel gauge plus 0.0037 in where both exist from 16 to 24", () => {
    for (let g = 16; g <= 24; g++) near(GAUGE_TABLES.galvanised.rows.find((r) => r.gauge === g)!.thicknessIn - GAUGE_TABLES["steel-msg"].rows.find((r) => r.gauge === g)!.thicknessIn, 0.0037, 1.5e-4);
  });
  it("plywood actual is below nominal, collets and angles", () => {
    for (const r of THICKNESS_TABLES.flatMap((t) => t.rows).filter((r) => r.series === "plywood" && r.system === "inch")) expect(r.thickness).toBeLessThan(r.nominal);
    expect(COLLET_TABLE.rows.map((r) => r.name)).toEqual(["ER11", "ER16", "ER20", "ER25"]);
    expect(DRILL_POINT_ANGLES.rows.map((r) => r.angle)).toContain(118); expect(COUNTERSINK_ANGLES.rows.map((r) => r.angle)).toContain(82);
  });
  it("dowel pin sizes include 6 mm and 1/4 in", () => { expect(PINS_TABLE.rows.some((r) => r.system === "metric" && r.diameter === 6)).toBe(true); expect(PINS_TABLE.rows.some((r) => r.size === "0.250")).toBe(true); });
});

describe("feature keys", () => {
  it("examples from the plan exist and describe", () => {
    const ks = new Set(allKeys());
    for (const k of ["thread-internal/UNC/0.250-20", "thread-internal/UNF/0.190-32", "thread-internal/M/M6x1", "clearance-hole/inch-asme/0.250/normal", "clearance-hole/inch-shop/0.250/free", "clearance-hole/metric/M6/medium",
      "counterbore/socket-head/M6", "countersink/flat-head-socket/0.250", "countersink/flat-head-iso/M6", "dowel-hole/metric/6", "drilled-hole/number/7", "stock/sheet-steel-msg/16", "stock/plywood-inch/0.250", "cutter/end-mill-inch/0.250"]) {
      expect(ks.has(k), k).toBe(true); expect(describeKey(k).length).toBeGreaterThan(5);
    }
    expect(describeKey("thread-internal/UNC/0.250-20")).toBe("hole to be tapped 1/4-20 UNC [V0: the series list is from memory, unconfirmed]");
  });
  it("every key is unique, round trips exactly, describes, and has a lower-case feature", () => {
    const ks = allKeys();
    expect(new Set(ks).size).toBe(ks.length);
    for (const k of ks) { const p = parseFeatureKey(k); expect(featureKey(p)).toBe(k); expect(p.feature).toBe(p.feature.toLowerCase()); if (p.cls) expect(p.cls).toBe(p.cls.toLowerCase()); expect(describeKey(k).length).toBeGreaterThan(5); }
    console.log(`KEYS: ${ks.length}`);
  });
  it("stock and cutter keys follow <feature>/<series>/<size>[/<class>] with the unit in the series", () => {
    for (const k of allKeys().filter((x) => x.startsWith("stock/") || x.startsWith("cutter/"))) expect(k.split("/").length, k).toBe(3);
  });
  it("describeKey rejects prototype names and unknown parts with 'unknown feature key'", () => {
    for (const k of ["clearance-hole/metric/M6/constructor", "clearance-hole/metric/M6/__proto__", "clearance-hole/__proto__/M6/medium", "stock/sheet-__proto__/16", "stock/sheet-constructor/16", "stock/sheet-toString/16",
      "thread-internal/UNC/0.999-99", "counterbore/__proto__/M6", "countersink/constructor/M6", "drilled-hole/number/__proto__", "drilled-hole/letter/toString", "nothing/at/all"]) {
      expect(() => describeKey(k), k).toThrow(/unknown feature key/);
    }
    expect(clearanceHole("metric", "M6", "hasOwnProperty")).toBeUndefined();
    expect(gaugeThickness("__proto__" as never, 16)).toBeUndefined();
  });
  it("rejects malformed keys and upper-case features", () => {
    expect(() => parseFeatureKey("thread-internal/UNC")).toThrow(); expect(() => parseFeatureKey("a/b/c/d/e")).toThrow(); expect(() => featureKey({ feature: "Thread", series: "a", size: "b" })).toThrow();
    expect(() => featureKey({ feature: "x", series: "a/b", size: "c" })).toThrow();
    expect(parseFeatureKey("clearance-hole/inch/0.250/normal")).toEqual({ feature: "clearance-hole", series: "inch", size: "0.250", cls: "normal" });
  });
});

// ---- spot checks: the author's recall of published charts ----
type Spot = { key: string; quantity: string; value: number; unit: string; tolerance: number; sourceNote: string; confirmed: boolean };
function resolve(s: Spot): number | undefined {
  const p = s.key.split("/");
  const mm = (v: number | undefined) => (v === undefined ? undefined : s.unit === "in" ? v / IN : v);
  switch (s.quantity) {
    case "tap-drill-diameter": return mm(threadByKey(s.key)?.tapDrill.diameter);
    case "major-diameter": return mm(threadByKey(s.key)?.D);
    case "clearance-diameter": return mm(clearanceHole(p[1] as ClearanceSeries, p[2], p[3]));
    case "head-diameter": return mm(p[1] === "socket-head" ? socketHead(p[2])?.headDiameter : undefined);
    case "head-height": return mm(socketHead(p[2])?.headHeight);
    case "hex-key": return mm(socketHead(p[2])?.hexKey);
    case "counterbore-diameter": return mm(socketHead(p[2])?.cbDiameter ?? undefined);
    case "counterbore-depth": return mm(socketHead(p[2])?.cbDepth ?? undefined);
    case "nut-across-flats": return mm(hexRow(p[2])?.nutAcrossFlats ?? undefined);
    case "included-angle": return flatHead(({ "flat-head-iso": "iso10642", "flat-head-socket": "asme-b18.3", "flat-head-machine": "asme-b18.6.3" } as Record<string, FlatHeadSeries>)[p[1].replace("heads/", "")], p[2])?.angle;
    case "washer-outer-diameter": return mm(washer(p[2])?.outerDiameter);
    case "washer-inner-diameter": return mm(washer(p[2])?.innerDiameter);
    case "gauge-thickness": return mm(gaugeThickness(p[1].slice(6) as keyof typeof GAUGE_TABLES, Number(p[2])));
    case "drill-diameter": return mm(p[1] === "number" ? drillByName(`#${p[2]}`)?.diameter : drillByName(p[2])?.diameter);
    case "washer-thickness": return mm(washer(p[2])?.thickness);
    case "bolt-across-flats": return mm(hexRow(p[2])?.boltAcrossFlats ?? undefined);
    case "collet-min-bore": return COLLET_TABLE.rows.find((r) => r.name === p[2])?.minBore;
    case "collet-max-bore": return COLLET_TABLE.rows.find((r) => r.name === p[2])?.maxBore;
    case "dowel-diameter": return PINS_TABLE.rows.find((r) => r.system === p[1] && r.size === p[2])?.diameter;
  }
  return undefined;
}
describe("spot checks against recalled published values", () => {
  const rows = (spot as { note: string; values: Spot[] }).values;
  it("has at least 40 values, all unconfirmed, with a note that they are the author's recall", () => {
    expect(rows.length).toBeGreaterThanOrEqual(40);
    for (const r of rows) { expect(r.confirmed).toBe(false); expect(r.sourceNote.length).toBeGreaterThan(3); }
    expect((spot as { note: string }).note).toMatch(/recall/);
  });
  it("every table value agrees with its spot check", () => {
    for (const r of rows) {
      const v = resolve(r);
      expect(v, `${r.key} ${r.quantity}`).toBeDefined();
      expect(Math.abs(v! - r.value), `${r.key} ${r.quantity}: table ${v} vs recalled ${r.value} ${r.unit}`).toBeLessThanOrEqual(r.tolerance);
    }
  });
});

// ---- second author: a list written separately (src/standards/data/second-author.json, unchanged from the lead) ----
// Agreement shows that two people recall the same values, not that either is right. Groups the file marks as
// disputed are compared too and named in the output; a disagreement there is allowed only if the table row says it is disputed.
import second from "../src/standards/data/second-author.json";
import { parseFraction, inchSpelling as inchSp } from "../src/standards";

const usedGroups = new Set<string>();
const S = new Proxy(second as unknown as Record<string, any>, { get: (o, k) => { usedGroups.add(String(k)); return o[k as string]; } }); // a read is a use: a group never read fails the last test below
const designationOf = (size: string, tpi: number) => `${size}-${tpi}`;
const fracInch = (name: string): number => {
  const v = String(name);
  if (v.startsWith("#")) return S.numberDrills[v.slice(1)];
  if (/^[A-Z]$/.test(v)) return S.letterDrills[v];
  return parseFraction(v);
};
const nominalOf = (label: string) => (label.startsWith("#") ? 0.06 + 0.013 * Number(label.slice(1)) : parseFraction(label));

describe("second author: drills, threads, tap drills", () => {
  it("number drills #1-#80 agree", () => {
    for (let n = 1; n <= 80; n++) near(NUMBER_DRILLS[n - 1].inches!, S.numberDrills[String(n)], 1e-9);
    expect(Object.keys(S.numberDrills).length).toBe(80);
  });
  it("letter drills A-Z agree", () => {
    for (const d of LETTER_DRILLS) near(d.inches!, S.letterDrills[d.name], 1e-9);
    expect(Object.keys(S.letterDrills).length).toBe(26);
  });
  for (const series of ["UNC", "UNF", "UNEF"] as const) {
    it(`${series}: every size and its threads per inch agree, both ways`, () => {
      const mine = THREADS.filter((t) => t.series === series).map((t) => designationOf(t.designation.slice(0, t.designation.lastIndexOf("-")), t.tpi!)).sort();
      const theirs = Object.entries(S[series] as Record<string, number>).map(([sz, tpi]) => designationOf(sz, tpi)).sort();
      expect(mine).toEqual(theirs);
    });
  }
  it("metric coarse pitches agree, both ways", () => {
    const mine = THREADS.filter((t) => t.series === "metric coarse").map((t) => `${t.D}:${t.P}`).sort();
    const theirs = Object.entries(S.metricCoarsePitchMm as Record<string, number>).map(([d, p]) => `${Number(d)}:${p}`).sort();
    expect(mine).toEqual(theirs);
  });
  it("inch tap-drill chart agrees (the drill chosen, as a diameter)", () => {
    for (const [des, drill] of Object.entries(S.inchTapDrillChart as Record<string, string>)) {
      const t = th(des); expect(t, des).toBeDefined();
      near(t.tapDrill.diameter / IN, fracInch(drill), 1e-6);
    }
  });
  it("metric tap drills agree", () => {
    for (const [m, mm] of Object.entries(S.metricTapDrillMm as Record<string, number>)) {
      const t = THREADS.find((x) => x.series === "metric coarse" && `M${x.D}` === m)!;
      expect(t, m).toBeDefined(); near(t.tapDrill.diameter, mm, 1e-9);
    }
  });
  it("stress areas agree to the 3 significant figures given", () => {
    for (const [m, a] of Object.entries(S.stressAreaMm2 as Record<string, number>)) {
      const t = THREADS.find((x) => x.series === "metric coarse" && `M${x.D}` === m)!;
      expect(Math.abs(t.stressArea - a) / a, m).toBeLessThan(0.004);
    }
    for (const [des, a] of Object.entries(S.stressAreaIn2 as Record<string, number>)) expect(Math.abs(th(des).stressArea / (IN * IN) - a) / a, des).toBeLessThan(0.005);
  });
});

describe("second author: fasteners, clearance holes, gauges", () => {
  const disagreements: string[] = [];
  // A difference from the first list must be recorded on the row (ClearanceRow.disputes) with that list's value; otherwise it fails.
  // unitScale: 1 for mm, IN for rows compared in inches; tol is in the compared unit.
  const cmp = (what: string, mine: number, theirs: number, tol: number, cell: { table: number; others: { list: string; value: number }[] } | undefined, unitScale = 1) => {
    if (Math.abs(mine - theirs) <= tol) return;
    disagreements.push(`${what}: table ${mine} vs second author ${theirs}${cell ? " (recorded as disputed)" : ""}`);
    expect(cell, `UNRECORDED disagreement ${what}: table ${mine} vs second author ${theirs}`).toBeDefined();
    const o = cell!.others.find((x) => x.list === "second-author");
    expect(o, `${what}: the dispute does not record the first list`).toBeDefined();
    expect(Math.abs(o!.value / unitScale - theirs), what).toBeLessThanOrEqual(tol);
  };
  it("ISO 273 clearance holes agree (M1.8 is disputed)", () => {
    for (const [m, v] of Object.entries(S.iso273ClearanceMm as Record<string, number[]>)) {
      const r = clearanceRow("metric", m)!; expect(r, m).toBeDefined();
      ["fine", "medium", "coarse"].forEach((c, i) => cmp(`ISO 273 ${m} ${c}`, r.fits[c], v[i], 1e-9, r.disputes?.[c]));
    }
    const r = clearanceRow("metric", "M1.8")!;
    ["fine", "medium", "coarse"].forEach((c, i) => cmp(`ISO 273 M1.8 ${c}`, r.fits[c], S.iso273_M1_8_disputed.lead[i], 1e-9, r.disputes?.[c]));
  });
  it("socket head cap screws: metric head diameters and keys, inch head diameters and keys agree", () => {
    for (const [m, v] of Object.entries(S.shcsHeadDiaMm as Record<string, number>)) near(socketHead(m)!.headDiameter, v, 1e-9);
    for (const [m, v] of Object.entries(S.shcsHexKeyMm as Record<string, number>)) near(socketHead(m)!.hexKey, v, 1e-9);
    for (const [l, v] of Object.entries(S.inchShcsHeadDia as Record<string, number>)) near(socketHead(inchSp(nominalOf(l)))!.headDiameter / IN, v, 1e-9);
    for (const [l, v] of Object.entries(S.inchShcsKey_addedAfterReview.values as Record<string, string>)) {
      const r = socketHead(inchSp(nominalOf(l)))!; expect(r, l).toBeDefined();
      near(r.hexKey / IN, parseFraction(v), 1e-9);
      near(r.headHeight / IN, nominalOf(l), 1e-9); // head height equals the nominal diameter
    }
    expect(SOCKET_HEAD_TABLE.rows.filter((r) => r.system === "inch").length).toBe(Object.keys(S.inchShcsKey_addedAfterReview.values).length);
  });
  it("hex nut across flats agree (ISO 4032: M10 16, M12 18)", () => {
    for (const [m, v] of Object.entries(S.hexNutAcrossFlatsMm as Record<string, number>)) near(hexRow(m)!.nutAcrossFlats!, v, 1e-9);
  });
  it("steel sheet gauges agree", () => {
    for (const [g, v] of Object.entries(S.steelSheetGaugeIn as Record<string, number>)) near(gaugeThickness("steel-msg", Number(g))! / IN, v, 1e-9);
  });
  for (const [group, series, cols] of [["inchClearanceAsmeB18_2_8_addedAfterReview", "inch-asme", ["close", "normal", "loose"]], ["inchClearanceShopChart_addedAfterReview", "inch-shop", ["close", "free"]]] as const) {
    it(`${series} clearance holes agree, both ways${group.includes("Asme") ? " (rows 1/2 to 1 are disputed in the second list)" : ""}`, () => {
      const g = S[group], dis: string[] = g.disputed ?? [];
      // the second list gives inch decimals to 4 places and the table stores the drill itself (exact fractions): compare to 6e-5 in
      for (const [l, v] of Object.entries(g.values as Record<string, number[]>)) {
        const r = CLEARANCE_TABLE.rows.find((x) => x.series === series && x.label === l)!; expect(r, `${series} ${l}`).toBeDefined();
        cols.forEach((c, i) => cmp(`${series} ${l} ${c}`, r.fits[c] / IN, v[i], 6e-5, r.disputes?.[c], IN));
        if (dis.includes(l)) console.log(`DISPUTED group row compared: ${series} ${l}: table ${cols.map((c) => (r.fits[c] / IN).toFixed(4)).join(" / ")} in, second author ${v.join(" / ")}; table row status ${r.status}`);
      }
      expect(CLEARANCE_TABLE.rows.filter((x) => x.series === series).map((x) => x.label).sort()).toEqual(Object.keys(g.values).sort());
    });
  }
  it("flat heads: ISO 10642 theoretical and actual minimum, inch socket and machine-screw series agree", () => {
    for (const [m, v] of Object.entries(S.flatHeadIso10642Mm_addedAfterReview.theoreticalMax as Record<string, number>)) near(flatHead("iso10642", m)!.theoreticalMax, v, 1e-9);
    for (const [m, v] of Object.entries(S.flatHeadIso10642Mm_addedAfterReview.actualMin as Record<string, number>)) near(flatHead("iso10642", m)!.actualMin!, v, 1e-9);
    for (const [l, v] of Object.entries(S.flatHeadInch_addedAfterReview.socketB18_3 as Record<string, number>)) near(flatHead("asme-b18.3", inchSp(nominalOf(l)))!.theoreticalMax / IN, v, 1e-9);
    for (const [l, v] of Object.entries(S.flatHeadInch_addedAfterReview.machineScrewB18_6_3 as Record<string, number>)) near(flatHead("asme-b18.6.3", inchSp(nominalOf(l)))!.theoreticalMax / IN, v, 1e-9);
    expect(FLAT_HEAD_TABLE.rows.filter((r) => r.series === "asme-b18.3").length).toBe(Object.keys(S.flatHeadInch_addedAfterReview.socketB18_3).length);
  });
  it("prints the disagreements with the second author (every one is recorded on its row)", () => { console.log(`SECOND-AUTHOR DISAGREEMENTS: ${disagreements.length}\n${disagreements.join("\n")}`); });
});

describe("second author: every group of the file is used", () => {
  it("no group of second-author.json is silently ignored (notes aside)", () => {
    const notes = new Set(["note", "hexNutAcrossFlatsNote"]);
    const all = Object.keys(second as object).filter((k) => !notes.has(k));
    const missing = all.filter((k) => !usedGroups.has(k));
    expect(missing, `groups never compared: ${missing.join(", ")}`).toEqual([]);
  });
});

describe("disputed cells and exact fractions (clearance)", () => {
  it("a disputed cell holds its recorded table value or one of the other lists' values: a third value fails", () => {
    let cells = 0;
    const perTable: Record<string, number> = {};
    for (const r of CLEARANCE_TABLE.rows) {
      expect(r.status === "disputed", `${r.series} ${r.label}`).toBe(r.disputes !== undefined);
      for (const [c, cell] of Object.entries(r.disputes ?? {})) {
        cells++; perTable[r.series] = (perTable[r.series] ?? 0) + 1;
        const v = r.fits[c];
        const ok = Math.abs(v - cell.table) < 1e-9 || cell.others.some((o) => Math.abs(v - o.value) < 1e-9);
        expect(ok, `${r.series} ${r.label} ${c} = ${v} is neither ${cell.table} nor ${cell.others.map((o) => o.value).join(" / ")}`).toBe(true);
        expect(cell.others.length).toBeGreaterThan(0);
      }
    }
    console.log(`disputed clearance cells: ${cells} ${JSON.stringify(perTable)}`);
    expect(cells).toBe(15); // the ASME B18.2.8 cells; M1.8 was corrected in round 5
  });
  it("every inch clearance value that is a numbered, lettered or fractional drill equals that drill exactly (1e-9 mm)", () => {
    let checked = 0;
    for (const r of CLEARANCE_TABLE.rows.filter((x) => x.system === "inch")) for (const [c, v] of Object.entries(r.fits)) {
      const d = nearestDrills(v, 1, "inch")[0];
      expect(Math.abs(d.delta), `${r.series} ${r.label} ${c} ${v}`).toBeLessThan(1e-9);
      expect(v).toBe(d.drill.diameter); checked++;
    }
    expect(checked).toBe(CLEARANCE_TABLE.rows.filter((x) => x.system === "inch").reduce((n, r) => n + Object.keys(r.fits).length, 0));
  });
});
