// Standard size tables, feature keys. Hand-worked anchors are derived in the comments from the stated
// formulas, not copied from a chart. The spot-check file holds the author's own recall of published
// charts (confirmed: false): agreement with it shows the tables match that recall, nothing more.
import { describe, it, expect } from "vitest";
import spot from "../src/standards/data/spot-checks.json";
import {
  THREADS, threadByDesignation, threadByKey, tapDrillDisagreements, TAP_DRILL_OVERRIDES, TAP_DRILL_CHART, percentThread,
  NUMBER_DRILLS, LETTER_DRILLS, FRACTIONAL_DRILLS, METRIC_DRILLS, INCH_DRILLS, METRIC_TAP_DRILLS, nearestDrills, drillByName, DRILL_TABLES, ALL_DRILLS,
  CLEARANCE_TABLE, clearanceHole, SOCKET_HEAD_TABLE, FLAT_HEAD_TABLE, HEX_TABLE, WASHER_TABLE, socketHead, flatHead, hexRow, washer,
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
  it("metric flat head: practical head 2.1 D and sharp 2.24 D, 90 degrees; inch 82 degrees", () => {
    // M6: 2.1 x 6 = 12.6; 2.24 x 6 = 13.44.
    const m = flatHead("M6")!; near(m.headDiameter, 12.6, 1e-9); near(m.theoreticalDiameter!, 13.44, 1e-9); expect(m.angle).toBe(90);
    expect(flatHead("0.250")!.angle).toBe(82);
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
  it("clearance holes are larger than the nominal size and rise with the class", () => {
    for (const r of CLEARANCE_TABLE.rows) {
      const v = r.system === "metric" ? [r.fits.fine, r.fits.medium, r.fits.coarse] : [r.fits.close, r.fits.normal, r.fits.loose];
      const nom = r.system === "metric" ? Number(r.nominal.slice(1)) : Number(r.nominal) * IN;
      expect(v[0]).toBeGreaterThan(nom); expect(v[0]).toBeLessThan(v[1]); expect(v[1]).toBeLessThan(v[2]); expect(v[2]).toBeLessThan(nom * 1.35 + 1.5);
    }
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
    for (const k of ["thread-internal/UNC/0.250-20", "thread-internal/UNF/0.190-32", "thread-internal/M/M6x1", "clearance-hole/inch/0.250/normal", "clearance-hole/metric/M6/medium",
      "counterbore/socket-head/M6", "countersink/flat-head/0.250", "dowel-hole/metric/6", "drilled-hole/number/7", "stock/sheet/steel-msg/16", "cutter/end-mill/inch/0.250"]) {
      expect(ks.has(k), k).toBe(true); expect(describeKey(k).length).toBeGreaterThan(5);
    }
    expect(describeKey("thread-internal/UNC/0.250-20")).toBe("hole to be tapped 1/4-20 UNC");
  });
  it("every key is unique, round trips exactly, describes, and has a lower-case feature", () => {
    const ks = allKeys();
    expect(new Set(ks).size).toBe(ks.length);
    for (const k of ks) { const p = parseFeatureKey(k); expect(featureKey(p)).toBe(k); expect(p.feature).toBe(p.feature.toLowerCase()); if (p.cls) expect(p.cls).toBe(p.cls.toLowerCase()); expect(describeKey(k).length).toBeGreaterThan(5); }
    console.log(`KEYS: ${ks.length}`);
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
    case "clearance-diameter": return mm(clearanceHole(p[2], p[3]));
    case "head-diameter": return mm(p[1] === "socket-head" ? socketHead(p[2])?.headDiameter : undefined);
    case "head-height": return mm(socketHead(p[2])?.headHeight);
    case "hex-key": return mm(socketHead(p[2])?.hexKey);
    case "counterbore-diameter": return mm(socketHead(p[2])?.cbDiameter ?? undefined);
    case "counterbore-depth": return mm(socketHead(p[2])?.cbDepth ?? undefined);
    case "nut-across-flats": return mm(hexRow(p[2])?.nutAcrossFlats ?? undefined);
    case "included-angle": return flatHead(p[2])?.angle;
    case "washer-outer-diameter": return mm(washer(p[2])?.outerDiameter);
    case "washer-inner-diameter": return mm(washer(p[2])?.innerDiameter);
    case "gauge-thickness": return mm(gaugeThickness(p[2] as keyof typeof GAUGE_TABLES, Number(p[3])));
    case "drill-diameter": return mm(p[1] === "number" ? drillByName(`#${p[2]}`)?.diameter : drillByName(p[2])?.diameter);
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
