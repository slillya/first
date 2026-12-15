// Round 4: a note and a diameter have three states (at size, near, conflict); hardware words that are not a thread in this
// hole; the D - P rule rounds to the nearest step (a tie goes to the even step); corrections recorded as corrections.
import { describe, it, expect } from "vitest";
import {
  identifyHole, readThreadNote, nearBand, describeKey, HYPOTHESES, THREADS, GAUGE_TABLES, TAP_DRILL_CHART, MODEL, DISPUTES, clearanceHole, CORRECTIONS, minusPitchDrill, IN, type Identification,
} from "../src/standards";

const X = { unit: "mm" as const, kind: "exact-solid" as const };
const ID = (diameter: number, threadNote: string, extra: object = {}): Identification => identifyHole({ ...X, diameter, threadNote, ...extra });
const first = (r: Identification) => r.candidates[0].key;

describe("1. the note and the diameter: three states", () => {
  it("prints the near band per input kind (exact-solid 0.0559 mm)", () => {
    const rows = [["exact-solid", nearBand("exact-solid", 1e-6)], ["mesh sigma 0.005", nearBand("mesh", 0.005)], ["mesh sigma 0.02", nearBand("mesh", 0.02)], ["measured-part", nearBand("measured-part", 0.05)]] as const;
    console.log("NEAR BAND (mm): " + rows.map(([k, v]) => `${k} ${v.toFixed(4)}`).join("; "));
    expect(nearBand("exact-solid", 1e-6)).toBeCloseTo(0.0559, 4);
    expect(nearBand("measured-part", 0.05)).toBe(0);
  });
  it("6.75 mm + 'M8 X 1.25 X 12': near the M8x1.25 tap drill, M8x1.25 first, not settled, count key off-size with no noted", () => {
    const r = ID(6.75, "M8 X 1.25 X 12");
    expect(r.noteStatus!.verdict).toBe("near"); expect(r.noteStatus!.nearWhat).toBe("tap-drill"); expect(r.noteStatus!.distance).toBeCloseTo(0.05, 6);
    expect(first(r)).toBe("thread-internal/M/M8x1.25");
    expect(r.noteStatus!.text).toMatch(/0\.05 mm from its tap drill 6\.8000 mm: near it, not at a size the tables give for this thread/);
    expect(r.noteStatus!.text).toMatch(/Note weight 50\. Probable, not settled\./);
    expect(r.warnings.some((w) => w.includes("Probable, not settled"))).toBe(true);
    expect(r.countKey.kind).toBe("off-size"); expect((r.countKey as { noted?: unknown }).noted).toBeUndefined();
  });
  it("5.02 mm + 'M6': near, M6x1 first, not settled", () => {
    const r = ID(5.02, "M6"); expect(r.noteStatus!.verdict).toBe("near"); expect(first(r)).toBe("thread-internal/M/M6x1");
    expect(r.noteStatus!.text).not.toMatch(/best hypothesis/);
  });
  it("5.1 mm + '1/4-20 UNC': near the tap drill, 1/4-20 first, count key size 5.1 mm with NO noted", () => {
    const r = ID(5.1, "1/4-20 UNC");
    expect(r.noteStatus!.verdict).toBe("near"); expect(r.noteStatus!.nearWhat).toBe("tap-drill"); expect(first(r)).toBe("thread-internal/UNC/0.250-20");
    expect(r.countKey.kind).toBe("size"); if (r.countKey.kind === "size") { expect(r.countKey.name).toBe("5.1 mm"); expect(r.countKey.noted).toBeUndefined(); }
  });
  it("6.5 mm + '1/4-20': near a clearance diameter", () => { const r = ID(6.5, "1/4-20"); expect(r.noteStatus!.verdict).toBe("near"); expect(r.noteStatus!.nearWhat).toBe("clearance"); });
  it("conflicts: 5.08 + M6 (0.08 mm is outside the 0.0559 mm band); 6.8 + 'M8 X 1 X 12'; 6.6 + '1/4-20 UNC'; 5.105 + M6", () => {
    for (const [d, n] of [[5.08, "M6"], [6.8, "M8 X 1 X 12"], [6.6, "1/4-20 UNC"], [5.105, "M6"]] as const) {
      const r = ID(d, n); expect(r.noteStatus!.verdict, `${d} ${n}`).toBe("conflict");
      expect(r.noteStatus!.conflict!.distance, `${d} ${n}`).toBeGreaterThan(nearBand("exact-solid", 1e-6));
    }
  });
  it("a conflict never names the noted thread itself as the best hypothesis", () => {
    for (const [d, n] of [[5.08, "M6"], [5.105, "M6"], [6.6, "1/4-20 UNC"], [6.8, "M8 X 1 X 12"]] as const) {
      const r = ID(d, n), t = r.noteStatus!.stated!;
      const top = r.candidates[0].key;
      if (top === t) expect(r.noteStatus!.text, `${d} ${n}`).not.toMatch(/best hypothesis|most probable hypothesis/);
      expect(r.noteStatus!.text).not.toMatch(/best hypothesis/);
      expect(r.candidates.some((c) => c.key === t), "both shown").toBe(true);
    }
  });
  it("the reviewer's case: 7.0 mm, sigma 0.05, 'M8x1.25' is a conflict for mesh and for measured-part", () => {
    for (const kind of ["mesh", "measured-part"] as const) expect(identifyHole({ unit: "mm", kind, diameter: 7.0, sigma: 0.05, threadNote: "M8x1.25" }).noteStatus!.verdict, kind).toBe("conflict");
  });
  it("a measured part has no near state: at size or conflict", () => {
    const r = identifyHole({ unit: "mm", kind: "measured-part", diameter: 5.02, sigma: 0.01, threadNote: "M6" });
    expect(["conflict", "settled", "tap-drill"]).toContain(r.noteStatus!.verdict);
  });
  it("5.0 mm + 'M6': settled as before", () => { expect(ID(5.0, "M6").noteStatus!.verdict).toBe("settled"); });
  it("near boosts the thread exactly as at size, never settles, sets no noted (2,000 seeded thread and offset pairs)", () => {
    let s = 7;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    let near = 0, at = 0, conflict = 0;
    for (let i = 0; i < 2000; i++) {
      const t = THREADS[Math.floor(rnd() * THREADS.length)], off = (rnd() * 2 - 1) * 0.09;
      const r = ID(t.tapDrill.diameter + off, t.designation);
      const v = r.noteStatus!.verdict;
      if (v === "near") {
        near++; expect(v).not.toBe("settled");
        expect((r.countKey as { noted?: unknown }).noted, `${t.designation} ${off}`).toBeUndefined();
        const c = r.candidates.find((x) => x.key === t.key); expect(c, t.designation).toBeDefined();
        expect(c!.evidence.find((e) => e.kind === "thread-note")!.factor).toBe(MODEL.noteWeight);
      } else if (v === "conflict") conflict++; else at++;
    }
    console.log(`2,000 seeded pairs: near ${near}, at size ${at}, conflict ${conflict}`);
    expect(near).toBeGreaterThan(100);
  });
});

describe("2. hardware words that are not a thread in this hole", () => {
  const words = ["DOWEL", "DOWEL PIN", "PIN", "SPRING PIN", "ROLL PIN", "WASHER", "NUT", "RIVET", "BEARING", "BUSHING", "MAGNET"];
  for (const w of words) {
    it(`${w}: 'M6 ${w}' and '${w} M6' are other-feature with the nominal and the word`, () => {
      for (const n of [`M6 ${w}`, `${w} M6`]) {
        const r = readThreadNote(n); expect(r.kind, n).toBe("other-feature");
        if (r.kind === "other-feature") { expect(r.what).toBe("hardware"); expect(r.nominal, n).toBe("M6"); expect(r.word, n).toBe(w); }
        const id = ID(5.0, n);
        expect(id.noteStatus!.result).toBe("other-feature"); expect(id.noteStatus!.text).toMatch(/Nothing is boosted/);
        const plain = ID(5.0, "");
        expect(id.candidates[0].key).toBe(plain.candidates[0].key); expect(id.candidates[0].probability).toBeCloseTo(plain.candidates[0].probability, 12);
      }
    });
  }
  it("'6 H7 DOWEL' is not read as a thread", () => { const r = readThreadNote("6 H7 DOWEL"); expect(r.kind).toBe("other-feature"); expect(ID(6, "6 H7 DOWEL").noteStatus!.verdict).toBe("no-thread"); });
  it("a stud is still a thread; bolt, screw, SHCS stay screw-clearance; insert names stay as they were", () => {
    expect(readThreadNote("M6 STUD").kind).toBe("thread");
    for (const n of ["M6 BOLT", "M6 SCREW", "M6 SHCS", "M6 FHCS"]) expect(readThreadNote(n).kind, n).toBe("screw-clearance");
    for (const n of ["M6 INSERT", "M6 HELICOIL", "M6 COIL"]) expect(readThreadNote(n).kind, n).toBe("unsupported");
    for (const n of ["M6 RIVNUT", "M6 PEM NUT", "M6 PEM", "M6 WELD NUT", "M6 T-NUT"]) expect(readThreadNote(n).kind, n).toBe("other-feature"); // round 5: parts that bring their own thread
      });
});

describe("3. D - P: nearest step, a tie goes to the even step", () => {
  const floorRule = (D: number, P: number) => { const v = D - P, step = v <= 3 + 1e-9 ? 0.05 : 0.1; return Math.round(Math.floor(v / step + 1e-9) * step * 1e4) / 1e4; };
  it("x.25 goes down, x.75 goes up, and the seven published cells are reproduced", () => {
    for (const [D, P, want] of [[10, 1.25, 8.8], [12, 1.25, 10.8], [14, 1.25, 12.8], [6, 0.75, 5.2], [7, 0.75, 6.2], [8, 0.75, 7.2], [10, 0.75, 9.2]] as const) expect(minusPitchDrill(D, P), `M${D}x${P}`).toBe(want);
    expect(minusPitchDrill(3, 0.35)).toBe(2.65); expect(minusPitchDrill(3.5, 0.35)).toBe(3.2); // 3.15 is above 3 mm: step 0.1, midway between 3.1 and 3.2, the even step 3.2
  });
  it("prints every thread whose value changes between the floor rule and this one", () => {
    const changed: string[] = [];
    for (const t of THREADS.filter((x) => x.system === "metric" && !(x.designation in TAP_DRILL_CHART))) {
      const was = floorRule(t.D, t.P), now = t.tapDrill.diameter;
      if (t.tapDrill.source === "d-minus-p" && Math.abs(was - now) > 1e-9) changed.push(`${t.designation} ${was} -> ${now}`);
    }
    console.log(`D - P: threads whose value changed between the floor rule and the nearest-step rule: ${changed.join(", ") || "none"}`);
    expect(changed.some((c) => c.startsWith("M14x1.25 12.7 -> 12.8"))).toBe(true);
  });
});

describe("4. corrections recorded as corrections", () => {
  it("five corrections (four galvanised gauges and M14x1.25); each was differs from now, and now equals the table value", () => {
    const cs = CORRECTIONS();
    console.log("CORRECTIONS MADE:\n" + cs.map((d) => `${d.id}: ${d.resolved!.was} -> ${d.resolved!.now} ${d.unit} (${d.resolved!.on}): ${d.resolved!.basis}`).join("\n"));
    expect(cs.length).toBe(8); // four gauges, M14x1.25 and the three M1.8 cells (round 5)
    for (const d of cs) {
      expect(d.resolved!.was).not.toBe(d.resolved!.now); expect(d.resolved!.on).toBe("2026-12-15");
      if (d.key!.startsWith("stock/sheet-galvanised/")) expect(GAUGE_TABLES.galvanised.rows.find((r) => r.gauge === Number(d.key!.split("/")[2]))!.thicknessIn, d.id).toBe(d.resolved!.now);
      else if (d.key!.startsWith("clearance-hole/")) expect(clearanceHole("metric", "M1.8", d.key!.split("/")[3])! , d.id).toBeCloseTo(d.resolved!.now, 9);
      else expect(THREADS.find((t) => t.key === d.key)!.tapDrill.diameter, d.id).toBeCloseTo(d.resolved!.now, 9);
      expect(describeKey(d.key!), d.id).not.toMatch(/disputed/);
      expect(HYPOTHESES.find((h) => h.key === d.key)?.disputed ?? false, d.id).toBe(false);
    }
    expect(cs.map((d) => d.resolved!.now).sort()).toEqual([0.0157, 0.0172, 0.0187, 0.0202, 12.8, 2.0, 2.1, 2.2].sort());
    expect(GAUGE_TABLES.galvanised.grade).toBe("V0");
  });
  it("nothing else was resolved: counterbores, UNEF 7/16-28, acrylic thicknesses and the ASME cells stay disputed with both values", () => {
    const open = DISPUTES.filter((d) => !d.resolved).map((d) => d.id);
    for (const frag of ["counterbore", "unefThreads/7/16-28", "acrylicSheet/1/8", "acrylicSheet/3/16", "erCollets/ER11", "erCollets/ER16"]) expect(open.some((i) => i.includes(frag)), frag).toBe(true);
    expect(describeKey("thread-internal/UNEF/0.438-28")).toMatch(/disputed/); expect(describeKey("stock/acrylic-inch/0.125")).toMatch(/disputed/);
    expect(describeKey("clearance-hole/inch-asme/0.500/loose")).toMatch(/disputed/);
  });
  it("the galvanised gauge table holds the corrected values", () => {
    for (const [g, v] of [[27, 0.0202], [28, 0.0187], [29, 0.0172], [30, 0.0157]] as const) expect(GAUGE_TABLES.galvanised.rows.find((r) => r.gauge === g)!.thicknessIn).toBe(v);
    void IN;
  });
});
