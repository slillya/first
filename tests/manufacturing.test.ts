import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import processesJson from "../src/eng/data/processes.json";
import iso286 from "../src/eng/data/iso286.json";
import {
  RAW_ENTRIES,
  loadCatalog,
  getProcessEntry,
  byLegacyId,
  selectProcesses,
  achievableTolerance,
  itBand,
  ProcessEntry,
  type Quantity,
} from "../knowledge/manufacturing/index";

const catalog = loadCatalog();
const dir = join(__dirname, "../knowledge/manufacturing/processes");

/** Every Quantity in an object tree, with its path. */
function quantities(node: unknown, path = ""): [string, Quantity][] {
  if (!node || typeof node !== "object") return [];
  const o = node as Record<string, unknown>;
  if (typeof o.unit === "string" && "verified" in o) return [[path, o as unknown as Quantity]];
  return Object.entries(o).flatMap(([k, v]) => quantities(v, path ? `${path}.${k}` : k));
}
const t = (q: Quantity | undefined) => q?.typical ?? q?.min ?? q?.max;
const present = (...ids: string[]) => ids.every((id) => getProcessEntry(id));

describe("catalog validates", () => {
  it("every entry parses against the schema, with readable errors", () => {
    for (const raw of RAW_ENTRIES) {
      const r = ProcessEntry.safeParse(raw);
      if (!r.success) throw new Error(`${(raw as { id?: string }).id}: ${JSON.stringify(r.error.issues, null, 1)}`);
    }
    expect(catalog.length).toBe(RAW_ENTRIES.length);
  });

  it("every file in processes/ is in the index and file names match ids", () => {
    const files = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")).sort();
    expect(catalog.map((e) => e.id).sort()).toEqual(files);
  });

  it("nothing is presented as verified without a source that was read", () => {
    for (const e of catalog) {
      for (const [path, q] of quantities(e)) {
        if (q.verified) expect(q.verifiedFrom?.locator, `${e.id}.${path}`).toBeTruthy();
        else expect(q.confidence, `${e.id}.${path}`).toBe("typical");
      }
      for (const r of e.designRules) if (!r.verified) expect(r.confidence).toBe("typical");
      if (!e.verified) expect(e.confidence).toBe("typical");
      for (const s of e.sources)
        if (s.role === "value-source" && s.kind !== "repo-data") expect(s.url && s.accessed, `${e.id} source ${s.id}`).toBeTruthy();
    }
  });

  it("finishing entries say how dimensions change; heat treatments give temperature", () => {
    for (const e of catalog.filter((x) => x.family === "finishing-coating")) {
      expect(e.coating, e.id).toBeDefined();
      if (e.coating!.dimensionalChange === "grows") {
        expect(e.coating!.thickness, e.id).toBeDefined();
        expect(e.coating!.outwardFraction, e.id).toBeDefined();
      }
    }
    for (const e of catalog.filter((x) => x.family === "heat-treatment")) expect(e.heatTreatment?.temperature, e.id).toBeDefined();
  });
});

describe("agrees with src/eng/data/processes.json", () => {
  for (const p of processesJson.processes) {
    it(`${p.id}`, () => {
      const e = byLegacyId(p.id);
      expect(e, `no catalog entry with legacyProcessId ${p.id}`).toBeDefined();
      const c = e!.capability;
      expect(t(c.tolerance?.plusMinusMin)).toBe(p.tolerance.min);
      expect(t(c.tolerance?.pctOfSize)).toBe(p.tolerance.pct);
      if ("fineTolerance" in p) expect(t(c.tolerance?.fine)).toBe(p.fineTolerance);
      expect(t(c.minWall)).toBe(p.minWall);
      expect(t(c.recommendedWall)).toBe(p.recommendedWall);
      expect(t(c.minFeature)).toBe(p.minFeature);
      expect(t(c.minHole)).toBe(p.minHole);
      expect(t(c.clearance?.press)).toBe(p.clearance.press);
      expect(t(c.clearance?.snug)).toBe(p.clearance.snug);
      expect(t(c.clearance?.free)).toBe(p.clearance.free);
      if ("escapeHole" in p) expect(t(c.limits?.escapeHole)).toBe(p.escapeHole);
      if ("maxOverhangDeg" in p) expect(t(c.limits?.maxOverhang)).toBe(p.maxOverhangDeg);
      if ("maxBridge" in p) expect(t(c.limits?.maxBridge)).toBe(p.maxBridge);
      if ("anisotropy" in p && p.anisotropy) expect(t(c.limits?.zStrengthFactor)).toBe(p.anisotropy.zStrengthFactor);
      if ("draft" in p && p.draft) {
        expect(t(c.draft?.min)).toBe(p.draft.min);
        expect(t(c.draft?.recommended)).toBe(p.draft.recommended);
      }
      if ("wallRange" in p && p.wallRange)
        for (const [m, [lo, hi]] of Object.entries(p.wallRange as unknown as Record<string, [number, number]>)) {
          expect(c.wallRangeByMaterial?.[m]?.min, m).toBe(lo);
          expect(c.wallRangeByMaterial?.[m]?.max, m).toBe(hi);
        }
    });
  }

  it("IT grades agree with iso286.json processGrades wherever an entry names its key", () => {
    const grades = iso286.processGrades as unknown as Record<string, [number, number]>;
    for (const e of catalog.filter((x) => x.iso286Key)) {
      const g = grades[e.iso286Key!];
      expect(g, e.id).toBeDefined();
      expect([e.capability.itGrade?.min, e.capability.itGrade?.max], e.id).toEqual(g);
    }
  });
});

describe("internal consistency of the numbers", () => {
  it("default tolerance band at 25 mm sits between the best IT grade and three grades below the routine one", () => {
    for (const e of catalog) {
      const it = e.capability.itGrade;
      const tol = achievableTolerance(e, 25);
      if (!it || !tol || it.min === undefined || it.max === undefined) continue;
      const band = 2 * tol.default;
      expect(band, `${e.id}: band ${band} vs IT${it.min}`).toBeGreaterThanOrEqual(itBand(it.min, 25) - 1e-9);
      expect(band, `${e.id}: band ${band} vs IT${it.max + 3}`).toBeLessThanOrEqual(itBand(it.max + 3, 25) + 1e-9);
    }
  });

  it("fine tolerance is tighter than default; ranges and walls are ordered", () => {
    for (const e of catalog) {
      const c = e.capability;
      if (c.tolerance?.fine) expect(t(c.tolerance.fine)!, e.id).toBeLessThanOrEqual(t(c.tolerance.plusMinusMin)!);
      if (c.minWall && c.recommendedWall) expect(t(c.minWall)!, e.id).toBeLessThanOrEqual(t(c.recommendedWall)!);
      if (c.draft) expect(t(c.draft.min)!, e.id).toBeLessThanOrEqual(t(c.draft.recommended)!);
      if (c.clearance) {
        expect(t(c.clearance.press)!).toBeLessThanOrEqual(t(c.clearance.snug)!);
        expect(t(c.clearance.snug)!).toBeLessThan(t(c.clearance.free)!);
      }
    }
  });

  it("Ra ranks lapping < grinding < turning < sand casting (for the entries present)", () => {
    const order = ["lapping", "cylindrical-grinding", "cnc-turning", "sand-casting"].filter((id) => getProcessEntry(id));
    const ra = order.map((id) => t(getProcessEntry(id)!.capability.roughnessRa)!);
    for (let i = 1; i < ra.length; i++) expect(ra[i], `${order[i - 1]} < ${order[i]}`).toBeGreaterThan(ra[i - 1]);
    // Always-present pair: machined is finer than sand cast.
    expect(t(getProcessEntry("cnc-milling")!.capability.roughnessRa)!).toBeLessThan(t(getProcessEntry("sand-casting")!.capability.roughnessRa)!);
  });

  it("coatings: hard anodise is thicker than Type II; plated and painted coats grow fully outward", () => {
    const a2 = getProcessEntry("anodise-type-ii")!.coating!;
    expect(t(a2.outwardFraction)!).toBeGreaterThan(0.25);
    expect(t(a2.outwardFraction)!).toBeLessThanOrEqual(0.7);
    if (present("anodise-type-iii")) expect(t(getProcessEntry("anodise-type-iii")!.coating!.thickness)!).toBeGreaterThan(t(a2.thickness)!);
    for (const id of ["electroless-nickel", "zinc-plating", "hard-chrome", "powder-coat", "hot-dip-galvanising"].filter((x) => getProcessEntry(x)))
      expect(t(getProcessEntry(id)!.coating!.outwardFraction), id).toBe(1);
    if (present("powder-coat")) expect(t(getProcessEntry("powder-coat")!.coating!.thickness)!).toBeGreaterThan(t(a2.thickness)!);
  });

  it("minimum walls: sand casting > injection moulding > SLA", () => {
    const w = (id: string) => t(getProcessEntry(id)!.capability.minWall)!;
    expect(w("sand-casting")).toBeGreaterThan(w("injection-moulding"));
    expect(w("injection-moulding")).toBeGreaterThan(w("sla"));
    if (present("high-pressure-die-casting")) expect(w("sand-casting")).toBeGreaterThan(w("high-pressure-die-casting"));
  });
});

describe("selectProcesses", () => {
  it("one ABS prototype, 80 mm, +/-0.3 mm: additive, not moulding", () => {
    const r = selectProcesses({ material: "abs", quantity: 1, size: 80, tolerance: 0.3 });
    const ids = r.candidates.map((c) => c.id);
    expect(ids).toContain("fdm");
    expect(ids).not.toContain("injection-moulding");
    expect(r.rejected.find((x) => x.id === "injection-moulding")!.reasons.join()).toMatch(/quantity/);
    expect(r.rejected.find((x) => x.id === "sls")!.reasons.join()).toMatch(/material/); // SLS restricted to its powders
  });

  it("20,000 ABS parts, 120 mm, +/-0.3 mm: injection moulding ranks first (default is +/-0.24 mm at 120 mm)", () => {
    const r = selectProcesses({ material: "abs", quantity: 20000, size: 120, tolerance: 0.3 });
    expect(r.candidates[0].id).toBe("injection-moulding");
    expect(r.candidates[0].toleranceFit).toBe("standard");
  });

  it("aluminium bracket at +/-0.05 mm: milling, as a tight tolerance; sand casting rejected on tolerance", () => {
    const r = selectProcesses({ material: "al-6061-t6", quantity: 20, size: 100, tolerance: 0.05 });
    const mill = r.candidates.find((c) => c.id === "cnc-milling")!;
    expect(mill.toleranceFit).toBe("tight");
    expect(mill.bestTolerance).toBeLessThanOrEqual(0.05);
    expect(r.rejected.find((x) => x.id === "sand-casting")!.reasons.join()).toMatch(/beyond the process/);
  });

  it("material classes work as queries and unknown materials are rejected everywhere", () => {
    expect(selectProcesses({ material: "cast-iron", quantity: 50, size: 300 }).candidates.map((c) => c.id)).toContain("sand-casting");
    const none = selectProcesses({ material: "unobtainium", quantity: 10, size: 50 });
    expect(none.candidates).toHaveLength(0);
    expect(none.materialClass).toBeNull();
  });

  it("size limits reject oversize parts", () => {
    const r = selectProcesses({ material: "pa12", quantity: 5, size: 1500 });
    expect(r.rejected.find((x) => x.id === "mjf")!.reasons.join()).toMatch(/size/);
  });

  it("itBand matches the table and extrapolates beyond IT16", () => {
    expect(itBand(7, 25)).toBeCloseTo(0.021, 6);
    expect(itBand(17, 25)).toBeCloseTo(10 * itBand(12, 25), 9);
  });
});
