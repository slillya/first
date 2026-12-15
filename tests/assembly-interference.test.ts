// Plan package 36 acceptance, fixture E (planted interference, closed-form common volumes) and the negative
// controls: parts 0.002 mm apart, parts touching along an edge only, a part wholly inside another.
import { beforeAll, describe, expect, it } from "vitest";
import { initKernel } from "./fixtures/parts";
import { analyzeAssembly } from "../src/assembly/analysis";
import { containment, edgeTouch, gapBoxes, planted } from "./fixtures/assemblies";

const T = 300_000;

describe("assembly analysis: E planted interference", () => {
  beforeAll(initKernel);
  const cases: ["box" | "cylinder" | "cylinder-side" | "sphere", number][] = [["box", 2], ["box", 0.05], ["cylinder", 2], ["cylinder-side", 1.5], ["sphere", 2], ["sphere", 0.3]];
  for (const [kind, depth] of cases)
    it(`${kind} pushed ${depth} mm into a block`, () => {
      const { fixture, volume } = planted(kind, depth);
      const t0 = performance.now();
      const r = analyzeAssembly(fixture.parts);
      const ms = performance.now() - t0;
      expect(r.pairs).toHaveLength(1);
      const p = r.pairs[0];
      expect(p.status).toBe("interference");
      const i = p.interference!;
      expect(i.containedPart).toBeNull();
      const err = Math.abs(i.volume - volume) / volume;
      expect(err, `${i.volume} vs ${volume}`).toBeLessThan(0.01);
      // the overlap sits below the block's top face, as deep as the tool went in (the common solid was built: box known)
      const bbox = i.bbox!, centroid = i.centroid!;
      expect(bbox.max[2]).toBeCloseTo(40, 6);
      expect(bbox.min[2]).toBeCloseTo(40 - depth, 6);
      for (let k = 0; k < 3; k++) expect(centroid[k]).toBeGreaterThanOrEqual(bbox.min[k]), expect(centroid[k]).toBeLessThanOrEqual(bbox.max[k]);
      // depth 2 V / A of the common solid (ruling RA5): a slab of thickness t gives t, any other shape less than its
      // greatest thickness, here the depth the tool went in
      expect(i.depth).toBeGreaterThan(1e-4);
      expect(i.depth).toBeLessThanOrEqual(depth + 1e-9);
      expect(p.distance).toBeNull();
      expect(p.mates).toEqual([]);
      // nothing explains the overlap: no reading, and the motion between the parts is not determined (rulings RA4,
      // RA12; round 1 joined them into one rigid group)
      expect(i.readings.map((x) => x.reading)).toEqual(["no reading"]);
      expect(r.kinematics.rigidGroups).toHaveLength(2);
      expect(r.kinematics.joints.map((j) => [j.freedom.kind, j.freedom.dof])).toEqual([["undetermined", null]]);
      console.log(`[assembly] E ${kind} ${depth}: volume ${i.volume.toFixed(6)} vs ${volume.toFixed(6)} mm3, relative error ${err.toExponential(2)}, ${ms.toFixed(0)} ms`);
    }, T);
});

describe("assembly analysis: negative controls", () => {
  beforeAll(initKernel);
  it("parts 0.002 mm apart are neither touching nor interfering", () => {
    const r = analyzeAssembly(gapBoxes(0.002).parts);
    const p = r.pairs[0];
    expect(p.status).toBe("clearance");
    expect(p.interference).toBeNull();
    expect(p.contacts).toEqual([]);
    expect(p.mates).toEqual([]);
    expect(Math.abs(p.distance!.value - 0.002)).toBeLessThan(1e-9);
    expect(p.freedom.kind).toBe("free");
  }, T);
  it("the same boxes face to face are in planar contact over the whole face", () => {
    const r = analyzeAssembly(gapBoxes(0).parts);
    const p = r.pairs[0];
    expect(p.status).toBe("contact");
    expect(p.mates.map((m) => m.type)).toEqual(["planar"]);
    expect(Math.abs(p.mates[0].area! - 120) / 120).toBeLessThan(1e-9);
    // a block resting on another: slides and turns in the plane, lifts off one way
    expect(p.freedom.kind).toBe("planar");
    expect(p.freedom.oneSided.map((o) => o.kind)).toEqual(["translation"]);
  }, T);
  it("parts touching along an edge only: touching, no contact area, no mate", () => {
    const r = analyzeAssembly(edgeTouch().parts);
    const p = r.pairs[0];
    expect(p.status).toBe("edge-or-point-contact");
    expect(p.interference).toBeNull();
    expect(p.distance!.value).toBeLessThan(1e-9);
    expect(p.contacts).toEqual([]);
    expect(p.mates).toEqual([]);
    expect([p.distance!.supportA, p.distance!.supportB]).not.toContain("face");
    // touching parts are never "free" (ruling RA4)
    expect(p.freedom.kind).toBe("undetermined");
    expect(p.freedom.dof).toBeNull();
    expect(p.freedom.text).toMatch(/the parts touch \(what touches: .*\) but the contact is not classified/);
  }, T);
  it("a part wholly inside another is reported as contained, with its whole volume", () => {
    const r = analyzeAssembly(containment().parts);
    const p = r.pairs[0];
    expect(p.status).toBe("contained");
    expect(p.interference!.containedPart).toBe(1);
    expect(Math.abs(p.interference!.volume - 10 * 12 * 14) / (10 * 12 * 14)).toBeLessThan(1e-9);
  }, T);
});
