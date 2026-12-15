// Assembly analysis (plan package 36, first slice): structure, candidate pairs, interference, clearance,
// contact, shafts in holes, mates and the freedoms they leave. Kernel code; call setOC() first.
import { importSTEP, type Shape3D } from "replicad";
import { boxesOverlap, commonVolume, contacts, minDistance, partGeom, sameAxis, shaftsInHoles, type PartGeom } from "./geometry";
import { instanceGroups, unified } from "./identity";
import { analyzeSystem, axialRow, coaxialRows, KINEMATIC_ASSUMPTIONS, pairFreedom, planarRows, type Frame, type KinMate } from "./kinematics";
import { CONTACT_TOL, DEFAULT_PAIR_MARGIN } from "./tolerances";
import type { AssemblyReport, Mate, PairReport, PairStatus, PartInfo, ShaftInHole, Vec3 } from "./types";

export interface AssemblyPart {
  shape: Shape3D;
  name?: string;
}

export interface AnalyzeOptions {
  /** Bounding boxes are grown by this much before the candidate test, mm (default DEFAULT_PAIR_MARGIN) */
  margin?: number;
  /** Group repeats of one part with the identity comparison (default true; costs about 25 to 50 ms a part) */
  identify?: boolean;
  /** Run the motion analysis (default true) */
  kinematics?: boolean;
}

export const LIMITS = [
  "Standard parts (screws, nuts, bearings) are not recognised from tables; a nut on a bolt is a size-on-size bore on a shaft.",
  "Threads are not modelled or recognised: whether a size-on-size fit is a thread, a press fit or a sliding fit is not known; the fastened reading assumes it holds.",
  "No tolerance stacks, no load paths, no gear meshing (gears are checked for distance and interference only), no motion of a joint through its range.",
  "Product structure and names from STEP are not read: parts are the solids of the file in file order, named 'solid n'.",
  "Contacts are found between planar faces and between coaxial cylindrical faces of equal radius; contact on cones, spheres, tori and free-form faces is reported only as touching (distance zero), with no area and no mate.",
  "Axial stops are counted only where a planar face of one part touches the other; a shoulder a little way off is not a stop.",
  "Pairs whose bounding boxes, grown by the margin, do not overlap are not examined: their clearance is larger than the margin and is not reported.",
  "One-way motions are found as extreme directions of the motion cone; where several exist, each distinct one found is listed, which is not proven to be all of them.",
  "Contact patches with curved outlines are represented by points sampled on the outline (an inscribed polygon) in the motion analysis; areas come from the exact faces.",
];

function frameOf(parts: PartGeom[]): Frame {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of parts)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p.bbox.min[i]);
      max[i] = Math.max(max[i], p.bbox.max[i]);
    }
  const c: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const L = Math.max(1, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
  return { c, L };
}

/** Candidate pairs by sweep and prune on grown bounding boxes: O(n log n + k) for k candidates. */
export function candidatePairs(boxes: { min: Vec3; max: Vec3 }[], margin: number): [number, number][] {
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a].min[0] - boxes[b].min[0]);
  const out: [number, number][] = [];
  const active: number[] = [];
  for (const i of order) {
    const lo = boxes[i].min[0] - margin;
    for (let k = active.length - 1; k >= 0; k--) if (boxes[active[k]].max[0] < lo) active.splice(k, 1);
    for (const j of active) if (boxesOverlap(boxes[i], boxes[j], margin)) out.push(i < j ? [i, j] : [j, i]);
    active.push(i);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

const f4 = (x: number) => Number(x.toPrecision(6)).toString();
const fv = (v: Vec3) => `(${v.map(f4).join(", ")})`;

/**
 * Fits of one pair that make one mate: same shaft part, same axis, same role and kind and the same two diameters
 * (a pin through two bores of one leaf is one coaxial mate). Pass-throughs make no mate.
 */
function fitGroups(r: PairReport): { fits: ShaftInHole[]; range: [number, number]; length: number }[] {
  const out: { fits: ShaftInHole[]; range: [number, number]; length: number }[] = [];
  for (const f of r.fits) {
    if (f.role === "pass-through") continue;
    const g = out.find((o) => {
      const h = o.fits[0];
      return h.shaftPart === f.shaftPart && h.role === f.role && h.kind === f.kind && sameAxis(h.axis, f.axis) &&
        Math.abs(h.shaftDiameter - f.shaftDiameter) <= CONTACT_TOL && Math.abs(h.holeDiameter - f.holeDiameter) <= CONTACT_TOL;
    });
    // both fits are expressed on the same canonical axis, so their ranges compare directly
    if (g) {
      g.fits.push(f);
      g.range = [Math.min(g.range[0], f.engagedRange[0]), Math.max(g.range[1], f.engagedRange[1])];
      g.length += f.engagedLength;
    } else out.push({ fits: [f], range: [...f.engagedRange], length: f.engagedLength });
  }
  return out;
}

function matesOf(r: PairReport, names: string[]): Mate[] {
  const out: Mate[] = [];
  const nm = (i: number) => names[i];
  for (const c of r.contacts)
    if (c.kind === "planar")
      out.push({ type: "planar", a: r.a, b: r.b, normal: c.normal, point: c.point, area: c.area, text: `planar contact between ${nm(r.a)} and ${nm(r.b)}, normal ${fv(c.normal)}, area ${f4(c.area)} mm2` });
  for (const g of fitGroups(r)) {
    const f = g.fits[0];
    if (f.role === "bearing") {
      out.push({
        type: "bearing", a: r.a, b: r.b, axis: f.axis,
        text: `ring pair ${nm(f.shaftPart)} in ${nm(f.holePart)}: coaxial with a radial gap of ${f4(f.radialClearance)} mm and flush faces, read as a rolling bearing`,
        assumption: "rolling elements are not modelled; radial and axial location through them is assumed",
      });
      continue;
    }
    const area = r.contacts.find((c) => c.kind === "cylindrical" && c.shaft === f.shaftPart)?.area;
    out.push({
      type: "coaxial", a: r.a, b: r.b, axis: f.axis, fit: f.kind, area,
      text: `coaxial: ${nm(f.shaftPart)} in ${nm(f.holePart)}${g.fits.length > 1 ? ` (${g.fits.length} bores)` : ""}, ${f.fit.statement}; engaged length ${f4(g.length)} mm`,
    });
  }
  return out;
}

function kinMatesOf(f: Frame, r: PairReport, names: string[]): KinMate[] {
  const out: KinMate[] = [];
  const label = `${names[r.a]} / ${names[r.b]}`;
  for (const c of r.contacts) if (c.kind === "planar") out.push({ a: r.a, b: r.b, kind: "planar", bilateral: [], unilateral: planarRows(f, c.normal, c.outline), label: `${label} planar ${fv(c.normal)}` });
  let explained = false;
  for (const g of fitGroups(r)) {
    const fit = g.fits[0];
    const rows = coaxialRows(f, fit.axis, g.range);
    if (fit.role === "bearing") {
      out.push({ a: r.a, b: r.b, kind: "bearing", bilateral: [...rows, axialRow(f, fit.axis)], unilateral: [], label: `${label} bearing (assumed)` });
      continue;
    }
    if (fit.kind === "interference") explained = true;
    out.push({ a: r.a, b: r.b, kind: "coaxial", bilateral: rows, unilateral: [], fastened: fit.kind !== "clearance", label: `${label} coaxial ${fit.kind}` });
  }
  if (r.interference && !explained)
    out.push({ a: r.a, b: r.b, kind: "fixed", bilateral: [0, 1, 2, 3, 4, 5].map((i) => [0, 1, 2, 3, 4, 5].map((j) => (i === j ? 1 : 0))), unilateral: [], label: `${label} overlap (taken as joined)` });
  return out;
}

export function analyzeAssembly(input: AssemblyPart[], opts: AnalyzeOptions = {}): AssemblyReport {
  const timings: Record<string, number> = {};
  const tick = (name: string, t0: number) => { timings[name] = (timings[name] ?? 0) + performance.now() - t0; };
  let t0 = performance.now();
  const shapes = input.map((p) => unified(p.shape));
  const names = input.map((p, i) => p.name ?? `solid ${i + 1}`);
  const geoms = shapes.map(partGeom);
  tick("partGeometry", t0);

  t0 = performance.now();
  const inst = opts.identify === false ? null : instanceGroups(shapes);
  tick("identity", t0);
  const parts: PartInfo[] = geoms.map((g, i) => ({
    index: i,
    name: names[i],
    volume: g.volume,
    area: g.area,
    centroid: g.centroid,
    bbox: g.bbox,
    instanceGroup: inst ? inst.groupOf[i] : i,
    placement: inst ? inst.placements[i] : { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] },
  }));
  const instances = inst ? inst.groups : parts.map((p) => ({ index: p.index, parts: [p.index], code: null, basis: "single" as const, maxDeviation: 0, unconfirmed: [], mirrored: [] }));

  t0 = performance.now();
  const margin = opts.margin ?? DEFAULT_PAIR_MARGIN;
  const cand = candidatePairs(geoms.map((g) => g.bbox), margin);
  const searchMs = performance.now() - t0;
  tick("pairSearch", t0);

  const frame = frameOf(geoms);
  const pairs: PairReport[] = [];
  const kin: KinMate[] = [];
  const allMates: Mate[] = [];
  for (const [ia, ib] of cand) {
    const tp = performance.now();
    const A = geoms[ia], B = geoms[ib];
    let t1 = performance.now();
    const interference = commonVolume(A, B, ia, ib);
    tick("common", t1);
    t1 = performance.now();
    const distance = interference ? null : minDistance(A, B);
    tick("distance", t1);
    t1 = performance.now();
    const touching = !!interference || (distance !== null && distance.value <= CONTACT_TOL);
    const cs = touching ? contacts(A, B, ia, ib) : [];
    tick("contacts", t1);
    t1 = performance.now();
    const fits = shaftsInHoles(A, B, ia, ib, cs, !!interference);
    tick("fits", t1);
    let status: PairStatus;
    if (interference) status = interference.containedPart !== null ? "contained" : "interference";
    else if (touching) status = cs.length ? "contact" : "edge-or-point-contact";
    else status = "clearance";
    const r: PairReport = { a: ia, b: ib, status, interference, distance, contacts: cs, fits, mates: [], freedom: { kind: "free", dof: 6, oneSided: [], text: "" }, timeMs: 0 };
    r.mates = matesOf(r, names);
    const km = kinMatesOf(frame, r, names);
    t1 = performance.now();
    r.freedom = pairFreedom(frame, km);
    tick("pairFreedom", t1);
    kin.push(...km);
    allMates.push(...r.mates);
    r.timeMs = performance.now() - tp;
    // only pairs with something to say are kept: interference, touching, a fit, or a clearance within the margin
    pairs.push(r);
  }

  t0 = performance.now();
  const sys = opts.kinematics === false ? null : analyzeSystem(frame, parts.length, kin);
  tick("kinematics", t0);
  return {
    parts,
    instances,
    pairSearch: {
      method: "sweep and prune on bounding boxes grown by the margin, then exact work on each candidate pair",
      margin,
      candidates: cand.length,
      allPairs: (parts.length * (parts.length - 1)) / 2,
      timeMs: searchMs,
    },
    pairs,
    mates: allMates,
    kinematics: sys
      ? { assumptions: KINEMATIC_ASSUMPTIONS, rigidGroups: sys.rigidGroups, joints: sys.joints, skipped: sys.skipped }
      : { assumptions: KINEMATIC_ASSUMPTIONS, rigidGroups: [], joints: [], skipped: [{ parts: parts.map((p) => p.index), reason: "motion analysis not requested" }] },
    limits: LIMITS,
    timings,
  };
}

/** The solids of one STEP file as assembly parts, in file order (placements applied by the reader). */
export async function partsFromStep(data: Blob | ArrayBuffer): Promise<AssemblyPart[]> {
  const blob = data instanceof Blob ? data : new Blob([data]);
  const shape = (await importSTEP(blob)) as Shape3D;
  const solids = (shape as unknown as { solids: Shape3D[] }).solids;
  if (!solids.length) throw new Error("the STEP file contains no solid");
  return solids.map((s, i) => ({ shape: s, name: `solid ${i + 1}` }));
}
