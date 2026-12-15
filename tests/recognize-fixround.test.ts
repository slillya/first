// Package 105 fix round: what each requirement asks, held on parts and meshes built here.
// RC1 arms free on three sides and hooks of their own; RC2 no dependence on where the part sits; RC3 tapers,
// windows and profiles; RC6 what the review says for clear, doubtful and hook-less arms; RC7 the mesh gate;
// RC9 the list of what was not looked for.
import { makeCylinder, type Shape3D } from "replicad";
import { beforeAll, describe, expect, it } from "vitest";
import { getMaterial, getProcess } from "../src/eng";
import { DEFINITIONS, LIMITS, MeshDefectError, recognize } from "../src/review/recognize";
import { segmentMesh } from "../src/review/mesh/segment";
import { reviewPart, snapFindings } from "../src/review/rules";
import { cappedPart } from "../src/review/runner";
import type { CantileverFeature, PartFeatures, ReviewMesh } from "../src/review/types";
import { initKernel, meshOfShape } from "./fixtures/parts";
import { arm, B, fuse, NEGATIVES, plate, POSITIVES } from "./fixtures/recognize-poses";

beforeAll(() => initKernel(), 60_000);

const ABS = getMaterial("abs")!;
const IM = getProcess("im");
const cants = (pf: PartFeatures) => pf.features.filter((f): f is CantileverFeature => f.type === "cantilever");
const fixture = (name: string) => [...POSITIVES, ...NEGATIVES].find((f) => f.name === name)!.make();

describe("RC1: arms free on three sides; look-alikes print no snap error or warning", () => {
  // Every pose and source of these parts is in tests/recognize-poses-neg.test.ts; here, what the review prints.
  const names = ["box with outer flange", "box with inner flange", "shelf joined at both ends", "L-shaped arm", "comb with 1 mm teeth", "single square pin 3 x 3 x 12", "diamond pins 2.2 x 11", "mounting ears with a hole", "locating tab 1.6 x 5 x 5.5", "shelf with square front lip", "clevis lugs with holes"];
  const rows: string[] = [];
  for (const n of names)
    it(n, () => {
      const pf = recognize(meshOfShape(fixture(n)));
      const fs = reviewPart(pf, { material: "abs", process: "im" }).filter((f) => f.ruleId?.startsWith("snap."));
      rows.push(`${n}: ${cants(pf).map((c) => `${c.form}/${c.certainty}`).join(", ") || "no arm"}; ${fs.map((f) => `[${f.severity}] ${f.title}`).join("; ") || "no snap finding"}`);
      expect(fs.filter((f) => f.severity !== "info").map((f) => f.title)).toEqual([]);
    });
  it("prints what each look-alike gets", () => {
    process.stdout.write(`RC1 look-alikes:\n  ${rows.join("\n  ")}\n`);
  });
  it("a clip pair facing each other: each arm has its own hook", () => {
    const pf = recognize(meshOfShape(fixture("clip pair hooks facing")));
    expect(cants(pf).map((c) => c.hook?.height).sort()).toEqual([0.7, 1.05]);
  });
});

describe("RC2: the same answer wherever the part sits", () => {
  const latch = (y0: number, side: 1 | -1) => arm({ x0: 0, y0, z0: 2, L: 12, b: 7, t: 1.4, H: 0.9, lead: 30, ret: 60, side });
  it("two latches at y = +10 and y = -10 in a centred box are both found", () => {
    const box = B(-20, -12, 0, 20, 12, 20).cut(B(-18, -10.6, 2, 18, 10.6, 21)) as Shape3D;
    // Arms standing on the floor against nothing: at y in [8.6, 10] and [-10, -8.6], hooks facing the walls (outward).
    const part = fuse(box, latch(-10 + 0.0, -1), latch(10 - 1.4, 1));
    const found = cants(recognize(meshOfShape(part)));
    expect(found).toHaveLength(2);
    expect(found.map((c) => Math.sign(c.rootCenter[1])).sort()).toEqual([-1, 1]);
    expect(found[0].length).toBeCloseTo(found[1].length, 6);
  });
  it("a lid with four symmetric latches: four arms, all alike", () => {
    const one = arm({ x0: 0, y0: 12 - 1.4, z0: 3, L: 11, b: 6, t: 1.4, H: 0.8, lead: 30, ret: 60 });
    const lid = fuse(plate(34, 34, 3), ...[0, 90, 180, 270].map((d) => one.clone().rotate(d, [0, 0, 0], [0, 0, 1]) as Shape3D));
    const found = cants(recognize(meshOfShape(lid)));
    expect(found).toHaveLength(4);
    for (const c of found) {
      expect(c.length).toBeCloseTo(11, 3);
      expect(c.hook?.height).toBeCloseTo(0.8, 3);
    }
  });
});

describe("RC3: width tapers, windows and profiles", () => {
  // The fixture's width-tapered beam is a prism from 0.3 below the root (width b) to the hook tip (width bEnd), so
  // its width at a height s above the root is a straight line between those two.
  const widthAt = (L: number, b: number, bCrest: number, H: number, lead: number, s: number) => {
    const span = L + H / Math.tan((lead * Math.PI) / 180);
    const bEnd = b - ((b - bCrest) / L) * span;
    return b + ((bEnd - b) * (s + 0.3)) / (span + 0.3);
  };
  const taper = (bCrest: number) => cants(recognize(meshOfShape(fuse(plate(32, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 14, b: 8, bCrest, t: 1.5, H: 1, lead: 30, ret: 65 })))));
  // The crest width that makes the end of the sides (the hook tip) `ratio` times the width at the root.
  const crestFor = (ratio: number) => {
    const span = 14 + 1 / Math.tan(Math.PI / 6), k = 0.3 / (span + 0.3);
    const bEnd = (ratio * 8 * (1 - k)) / (1 - ratio * k);
    return 8 - ((8 - bEnd) * 14) / span;
  };
  it("8 -> 6, 8 -> 4 and down to tip/root 0.21: root and load-point width reported", () => {
    for (const tip of [6, 4, crestFor(0.21)]) {
      const [c] = taper(tip);
      expect(c.width).toBeCloseTo(widthAt(14, 8, tip, 1, 30, 0), 3);
      expect(c.widthTip).toBeCloseTo(widthAt(14, 8, tip, 1, 30, 14), 3);
    }
  });
  it("the range ends at tip/root 0.2, measured at the end of the sides: 0.19 is not an arm", () => {
    expect(taper(crestFor(0.19))).toHaveLength(0);
  });
  it("a through window is accepted and reported: position, length, width", () => {
    const [c] = cants(recognize(meshOfShape(fixture("arm with window"))));
    expect(c.window).toBeTruthy();
    expect(c.window!.start).toBeCloseTo(3.5, 2);
    expect(c.window!.length).toBeCloseTo(7, 2);
    expect(c.window!.width).toBeCloseTo(4, 2);
    expect(c.width).toBeCloseTo(9, 2);
  });
  it("thickness and width profiles have at least 9 stations, root to load point", () => {
    for (const name of ["thickness taper 2.2 -> 1.1", "width taper 9 -> 6"]) {
      const [c] = cants(recognize(meshOfShape(fixture(name))));
      expect(c.profile!.length).toBeGreaterThanOrEqual(9);
      expect(c.profile![0].s).toBe(0);
      expect(c.profile![c.profile!.length - 1].s).toBeCloseTo(c.length, 4);
    }
    const [t] = cants(recognize(meshOfShape(fixture("thickness taper 2.2 -> 1.1"))));
    expect(t.profile![0].thickness).toBeCloseTo(2.2, 2);
    expect(t.profile![t.profile!.length - 1].thickness).toBeCloseTo(1.1, 2);
    const [w] = cants(recognize(meshOfShape(fixture("width taper 9 -> 6"))));
    expect(w.profile![0].width).toBeCloseTo(widthAt(14, 9, 6, 1, 30, 0), 3);
    expect(w.profile![w.profile!.length - 1].width).toBeCloseTo(widthAt(14, 9, 6, 1, 30, 14), 3);
  });
  it("the root fillet of a tapered arm is found (0.8 mm)", () => {
    const a = fuse(plate(30, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 14, b: 7, t: 2, tCrest: 1.2, H: 1, lead: 30, ret: 70 }));
    const filleted = a.fillet(0.8, (e) => e.inDirection("X").inPlane("XY", 4).withinDistance(2.5, [0, 1, 4])) as Shape3D;
    const [c] = cants(recognize(meshOfShape(filleted)));
    expect(c.rootRadius).toBeCloseTo(0.8, 1);
    expect(snapFindings(c, ABS, IM, undefined).some((f) => f.ruleId === "snap.root-radius")).toBe(false);
  });
});

describe("RC6: say what is known; ask where it is not", () => {
  it("definitions are stated in the source", () => {
    expect(DEFINITIONS).toMatchObject({ ribMaxLengthOverWidth: 0.5, fingerMinLengthOverWidth: 3, fingerMinLengthOverT: 5, clearMinLengthOverT: 3 });
  });
  it("a clear arm over the limit is an error, worded as a design limit with the ratio; never 'It will crack'", () => {
    const [c] = cants(recognize(meshOfShape(fixture("arm L11 b5 t1.3 H0.9"))));
    expect(c.certainty).toBe("clear");
    const [s] = snapFindings(c, ABS, IM, undefined).filter((f) => f.ruleId === "snap.strain");
    expect(s.severity).toBe("error");
    expect(s.detail).toMatch(/over the permissible strain of 1\.1% for ABS \(a design limit\) for repeated use .*: risk of whitening, permanent set or cracking at assembly \(ratio \d/);
    expect(s.detail).not.toMatch(/will crack/i);
  });
  it("a doubtful lip gets one conditional info line and nothing louder", () => {
    const pf = recognize(meshOfShape(fixture("L-shaped arm")));
    for (const c of cants(pf)) {
      expect(c.certainty).toBe("doubtful");
      const fs = snapFindings(c, ABS, IM, undefined);
      expect(fs.filter((f) => f.severity !== "info")).toEqual([]);
      const s = fs.filter((f) => f.ruleId === "snap.strain");
      expect(s).toHaveLength(1);
      expect(s[0].detail).toMatch(/^If this (lip|arm) has to deflect by its [\d.]+ mm height to assemble, the strain would be [\d.]+%.*If it is a stop or a shelf, ignore this/);
    }
  });
  it("no hook, no strain verdict: only how far it can deflect, and a sharp root is info", () => {
    const [c] = cants(recognize(meshOfShape(fixture("locating tab 1.6 x 5 x 5.5"))));
    expect(c.hook).toBeNull();
    expect(c.form).toBe("plate");
    const fs = snapFindings(c, ABS, IM, undefined);
    expect(fs.filter((f) => f.ruleId?.startsWith("snap.") && f.severity !== "info")).toEqual([]);
    expect(fs.find((f) => f.ruleId === "snap.strain")!.detail).toMatch(/can deflect at most [\d.]+ mm/);
    expect(fs.find((f) => f.ruleId === "snap.root-radius")!.severity).toBe("info");
    // A plate standing on a wall prints both readings.
    expect(fs.map((f) => f.title)).toEqual(expect.arrayContaining(["Plate standing on a wall: as a spring", "Plate standing on a wall: as a rib"]));
  });
  it("a spring finger (L/b >= 3, L/t >= 5) and the sink rule at warning level for every form", () => {
    const finger = cants(recognize(meshOfShape(fuse(plate(24, 16, 2), B(-1.5, -0.6, 1.9, 1.5, 0.6, 14)))));
    expect(finger.map((c) => c.form)).toEqual(["spring-finger"]);
    const pin = cants(recognize(meshOfShape(fixture("single square pin 3 x 3 x 12"))));
    const sink = snapFindings(pin[0], ABS, IM, undefined).filter((f) => f.title === "Sink mark opposite the root");
    expect(sink.map((f) => f.severity)).toEqual(["warn"]);
  });
});

// ---------------------------------------------------------------------------
// RC7: the mesh gate, on meshes written out triangle by triangle.

type Soup = { positions: Float32Array; indices: Uint32Array };
const cubeTris = (x0: number, y0: number, z0: number, s: number, out = true): number[][] => {
  const v = (i: number) => [x0 + (i & 1 ? s : 0), y0 + (i & 2 ? s : 0), z0 + (i & 4 ? s : 0)];
  // Outward winding (counter-clockwise seen from outside).
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const tris: number[][] = [];
  for (const [a, b, c, d] of quads) tris.push(...[[a, b, c], [a, c, d]].map((t) => (out ? t : [t[0], t[2], t[1]]).flatMap(v)));
  return tris;
};
const soup = (tris: number[][]): Soup => {
  const positions = new Float32Array(tris.flat());
  return { positions, indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) };
};
const analyse = (s: Soup): PartFeatures => recognize(segmentMesh(s.positions, s.indices), { pullDirection: null, buildDirection: null });
const defectOf = (f: () => unknown): string | null => {
  try {
    f();
    return null;
  } catch (e) {
    if (e instanceof MeshDefectError) return e.defect;
    throw e;
  }
};

describe("RC7: one gate for bad meshes", () => {
  it("non-finite coordinates: typed error", () => {
    const t = cubeTris(0, 0, 0, 10);
    t[3][4] = NaN;
    expect(defectOf(() => analyse(soup(t)))).toBe("non-finite");
    t[3][4] = Infinity;
    expect(defectOf(() => analyse(soup(t)))).toBe("non-finite");
  });
  it("not closed: typed error with the number of open edges", () => {
    const t = cubeTris(0, 0, 0, 10).slice(1);
    let err: MeshDefectError | null = null;
    try {
      analyse(soup(t));
    } catch (e) {
      err = e as MeshDefectError;
    }
    expect(err?.defect).toBe("open");
    expect(err?.count).toBe(3);
    expect(err?.message).toMatch(/3 edges are used by only one triangle/);
  });
  it("inside-out: turned, with a note, never a void", () => {
    const pf = analyse(soup(cubeTris(0, 0, 0, 10, false)));
    expect(pf.notes?.join(" ")).toMatch(/inside out/);
    expect(pf.features.filter((f) => f.type === "void")).toEqual([]);
  });
  it("inconsistent winding: turned by propagation, with a note", () => {
    const t = cubeTris(0, 0, 0, 10);
    for (const i of [1, 4, 9]) t[i] = [...t[i].slice(0, 3), ...t[i].slice(6, 9), ...t[i].slice(3, 6)];
    const pf = analyse(soup(t));
    expect(pf.notes?.join(" ")).toMatch(/3 triangles were turned/);
    expect(pf.features.filter((f) => f.type === "void")).toEqual([]);
  });
  it("a one-sided (non-orientable) closed surface: typed error", () => {
    // A Klein bottle triangulated on a 6 x 6 grid; where its points lie does not matter to the gate, only that its
    // triangles are not degenerate.
    const n = 6, m = 6;
    const r = (k: number) => ((Math.sin(k * 12.9898) * 43758.5453) % 1 + 1) % 1;
    const P = (i: number, j: number): number[] => {
      let ii = ((i % n) + n) % n, jj = j;
      if (jj >= m) {
        jj -= m;
        ii = (n - ii) % n;
      }
      const k = ii * m + jj;
      return [r(k) * 40, r(k + 100) * 40, r(k + 200) * 40];
    };
    const tris: number[][] = [];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        tris.push([...P(i, j), ...P(i + 1, j), ...P(i + 1, j + 1)]);
        tris.push([...P(i, j), ...P(i + 1, j + 1), ...P(i, j + 1)]);
      }
    expect(defectOf(() => analyse(soup(tris)))).toBe("non-orientable");
  });
  it("a body inside another with the same orientation: typed error 'a body lies inside another body'", () => {
    expect(() => analyse(soup([...cubeTris(0, 0, 0, 30), ...cubeTris(10, 10, 10, 5)]))).toThrow(/a body lies inside another body/);
  });
  it("a properly oriented inner shell is still a void", () => {
    const pf = analyse(soup([...cubeTris(0, 0, 0, 30), ...cubeTris(10, 10, 10, 5, false)]));
    const voids = pf.features.filter((f) => f.type === "void");
    expect(voids).toHaveLength(1);
    expect((voids[0] as { volume: number }).volume).toBeCloseTo(125, 3);
  });

  // Sixteen kinds of bad or awkward mesh: each ends in a result or a MeshDefectError, quickly, never a crash or a hang.
  const jitter = (t: number[][], a: number) => t.map((tri, i) => tri.map((x, k) => x + a * Math.sin(i * 7.1 + k * 3.3)));
  const sixteen: [string, () => number[][], string | null][] = [
    ["duplicated triangles", () => [...cubeTris(0, 0, 0, 10), ...cubeTris(0, 0, 0, 10).slice(0, 2)], "non-manifold"],
    ["vertices jittered 1e-3 (cracks)", () => jitter(cubeTris(0, 0, 0, 10), 1e-3), "open"],
    ["two cubes sharing an edge", () => [...cubeTris(0, 0, 0, 10), ...cubeTris(10, 10, 0, 10)], "non-manifold"],
    ["two cubes touching along a face", () => [...cubeTris(0, 0, 0, 10), ...cubeTris(10, 0, 0, 10)], "non-manifold"],
    ["two overlapping cubes", () => [...cubeTris(0, 0, 0, 10), ...cubeTris(5, 5, 5, 10)], "nested-body"],
    ["random triangle soup", () => Array.from({ length: 60 }, (_, i) => Array.from({ length: 9 }, (_, k) => 30 * (((Math.sin(i * 91.7 + k * 17.3) * 1e4) % 1) + 1) % 1)), "open"],
    ["a zero-area triangle added", () => [...cubeTris(0, 0, 0, 10), [0, 0, 0, 5, 5, 5, 0, 0, 0]], null],
    ["a collinear sliver added", () => [...cubeTris(0, 0, 0, 10), [0, 0, 0, 5, 5, 5, 10, 10, 10]], null],
    ["far from the origin (1e5)", () => cubeTris(1e5, -1e5, 1e5, 10), null],
    ["tiny (0.01 mm)", () => cubeTris(0, 0, 0, 0.01), null],
    ["a single triangle", () => [[0, 0, 0, 1, 0, 0, 0, 1, 0]], "open"],
    ["double-sided (every triangle twice, both ways)", () => [...cubeTris(0, 0, 0, 10), ...cubeTris(0, 0, 0, 10, false)], "non-manifold"],
    ["a thin sheet 0.001 thick", () => cubeTris(0, 0, 0, 10).map((t) => t.map((x, k) => (k % 3 === 2 ? x * 1e-4 : x))), null],
    ["a cube with one face missing and its hole capped twice", () => [...cubeTris(0, 0, 0, 10).slice(2), ...cubeTris(0, 0, 0, 10).slice(0, 2), ...cubeTris(0, 0, 0, 10).slice(0, 2)], "non-manifold"],
    ["two disjoint cubes, one inside out", () => [...cubeTris(0, 0, 0, 10), ...cubeTris(20, 0, 0, 10, false)], null],
    ["many small cubes in a row (2,000 bodies)", () => Array.from({ length: 2000 }, (_, i) => cubeTris(i * 2, 0, 0, 1)).flat(), null],
  ];
  for (const [name, make, defect] of sixteen)
    it(`bad mesh: ${name}`, () => {
      const t0 = performance.now();
      expect(defectOf(() => analyse(soup(make())))).toBe(defect);
      expect(performance.now() - t0).toBeLessThan(20_000);
    }, 60_000);
});

describe("RC9: every review says what it did not look for", () => {
  const curvedUSlot = (): Shape3D => {
    const tube = makeCylinder(12, 30, [0, 0, 0], [0, 0, 1]).cut(makeCylinder(10.4, 32, [0, 0, -1], [0, 0, 1])) as Shape3D;
    const slots = fuse(B(-4.5, 0, 10, -3.5, 14, 26), B(3.5, 0, 10, 4.5, 14, 26), B(-4.5, 0, 25, 4.5, 14, 26));
    return fuse(tube.cut(slots) as Shape3D, B(-3, 11.7, 21, 3, 12.9, 23.5));
  };
  const annularSnap = (): Shape3D => fuse(plate(30, 30, 3), makeCylinder(5, 18, [0, 0, 2.9], [0, 0, 1]), makeCylinder(5.6, 1.2, [0, 0, 16], [0, 0, 1]));
  for (const [name, make] of [["curved U-slot in a tube", curvedUSlot], ["annular snap bead", annularSnap]] as const)
    it(`${name}: no arm found, and the limit is printed at the end of the review`, () => {
      const pf = recognize(meshOfShape(make()));
      expect(cants(pf)).toHaveLength(0);
      expect(pf.limits).toEqual([...LIMITS]);
      const printed = cappedPart(pf) as Record<string, unknown>;
      const keys = Object.keys(printed);
      expect(keys[keys.length - 1]).toBe("notLookedFor");
      expect((printed.notLookedFor as string[])[0]).toMatch(/snap arms cut in a curved wall \(for example a U-slot in a tube\) and annular or torsional snap joints are not recognised/i);
    });
  it("the list names curved arms, non-rectangular sections and living hinges", () => {
    const all = LIMITS.join(" ");
    for (const w of [/curved in plan/, /other than a rectangle/, /[Ll]iving hinges/]) expect(all).toMatch(w);
  });
});

// A ReviewMesh is the type the recognizer takes; keep the import used.
export type { ReviewMesh };
