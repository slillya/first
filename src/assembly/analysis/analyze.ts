// Assembly analysis (plan package 36): structure, candidate pairs, interference, clearance, contact, shafts in holes,
// tabs in slots, balls and cones in seats, mates, and the freedoms they leave, in the joint reading of size-on-size
// fits (default) with the fastened reading in short. Kernel code; call setOC() first.
import { importSTEP, type Shape3D } from "replicad";
import { borderline, lens, commonOverlap, fusedOverlap, minDistance, partGeom, ringSqueeze, sameAxis, shaftsInHoles, tabsInSlots, touchingFaces, boxesOverlap, type Hint, type Overlap, type PartGeom } from "./geometry";
import { instanceGroups, unified } from "./identity";
import { analyzeSystem, FASTENED_READING_ASSUMPTIONS, JOINT_READING_ASSUMPTIONS, pairFreedom, type Frame, type KinMate, type Reading, type RoundPart } from "./kinematics";
import { DEFAULT_PAIR_MARGIN, DEFAULT_PAIR_TIME_LIMIT_MS, VOLUME_MATCH_SHARE, CONTAINED_SLACK, tolerancesFor, type Tolerances } from "./tolerances";
import type { AssemblyReport, Borderline, Distance, Interference, Mate, OverlapReading, PairReport, PairStatus, PartInfo, ShaftInHole, UndecidedFit, Vec3 } from "./types";

export interface AssemblyPart {
  shape: Shape3D;
  name?: string;
}

export interface AnalyzeOptions {
  /** Bounding boxes are grown by this much before the candidate test, mm (default DEFAULT_PAIR_MARGIN) */
  margin?: number;
  /**
   * Group repeats of one part with the identity comparison (default true). Measured cost: about 25 ms a part for plain
   * blocks (12 s for 500), and 40.5 s for two plates with 400 holes each: it grows with the faces of a part. Pass
   * false to leave the grouping out.
   */
  identify?: boolean;
  /** Run the motion analysis (default true) */
  kinematics?: boolean;
  /** Run the perturbation for mobilityNearby (default true) */
  nearby?: boolean;
  /** Contact tolerance, mm (default DEFAULT_CONTACT_TOL); the dependent limits derive from it */
  contactTol?: number;
  /** Reading of size-on-size cylinder fits for the groups and joints (default "joint"); the other is given in short */
  sizeOnSize?: Reading;
  /** Roles of parts the caller knows: they decide that part's undecided fits */
  hints?: Hint[];
  /** Time limit per pair, ms (default DEFAULT_PAIR_TIME_LIMIT_MS); steps not started in time are named in `incomplete` */
  pairTimeLimitMs?: number;
}

export const LIMITS = [
  "Screws, nuts and pins are recognised only through the standards tables: a shank at a thread's major diameter in a hole at that thread's tap-drill size reads as a thread drawn plain, and a hole at a listed clearance-hole size is named; otherwise a size-on-size fit is undecided (running fit, press fit or thread) and both readings are given.",
  "No tolerance stacks, no load paths, no gear meshing (gears are checked for distance and interference only; involute and helical faces are not recognised), no motion of a joint through its range.",
  "Product structure and names from STEP are not read: parts are the solids of the file in file order, named 'solid n'.",
  "Contacts are recognised between planar faces, coaxial cylinders, spheres of one centre and cones of one axis and angle; touching on other surfaces (tori, free-form, a line or a point) is reported as touching with the freedom not determined.",
  "A thin elastic arm (a snap fit) drawn undeflected is not recognised from geometry: its overlap reads as having no reading.",
  "Axial stops are counted only where a planar face of one part touches the other; a shoulder a little way off is not a stop.",
  "Pairs whose bounding boxes, grown by the margin, do not overlap are not examined: their clearance is larger than the margin and is not reported.",
  "One-way motions are found as extreme directions of the motion cone; where several exist, each distinct one found is listed, which is not proven to be all of them.",
  "Contact patches with curved outlines are represented by points sampled on the outline (an inscribed polygon), and curved patches by the vertices of a coarse mesh, in the motion analysis; areas come from the exact faces.",
  "Faces merged by the identity package's face merge are used for reading surfaces only; filleted and blended faces under that merge were not checked by the review.",
];

function frameOf(parts: PartGeom[], tol: Tolerances): Frame {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of parts)
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p.bbox.min[i]);
      max[i] = Math.max(max[i], p.bbox.max[i]);
    }
  const c: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const half = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
  return { c, L: half > 0 && Number.isFinite(half) ? half : 1, pitchTol: tol.pitch };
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

interface FitGroup {
  fits: ShaftInHole[];
  range: [number, number];
  length: number;
}

/**
 * Fits of one pair that make one mate: same shaft part, same hole axis, same role, kind and decision, and the same two
 * diameters (a pin through two bores of one leaf is one coaxial mate). Pass-throughs make no mate.
 */
function fitGroups(r: PairReport, tol: Tolerances): FitGroup[] {
  const out: FitGroup[] = [];
  for (const f of r.fits) {
    if (f.role === "pass-through") continue;
    const g = out.find((o) => {
      const h = o.fits[0];
      return h.shaftPart === f.shaftPart && h.role === f.role && h.kind === f.kind && h.decided?.by === f.decided?.by && sameAxis(h.axis, f.axis, tol.contact, 0) &&
        Math.abs(h.shaftDiameter - f.shaftDiameter) <= tol.contact && Math.abs(h.holeDiameter - f.holeDiameter) <= tol.contact;
    });
    // both fits are expressed on the same canonical hole axis, so their ranges compare directly
    if (g) {
      g.fits.push(f);
      g.range = [Math.min(g.range[0], f.engagedRange[0]), Math.max(g.range[1], f.engagedRange[1])];
      g.length += f.engagedLength;
    } else out.push({ fits: [f], range: [...f.engagedRange], length: f.engagedLength });
  }
  return out;
}

/** Overlap volume a fit accounts for: the shaft's section outside the hole (offset included) over the engaged length. */
const fitOverlapVolume = (f: ShaftInHole) => {
  const r = f.shaftDiameter / 2, R = f.holeDiameter / 2;
  return (Math.PI * r * r - lens(r, R, f.eccentricity)) * f.engagedLength;
};

interface PairWork {
  report: PairReport;
  kin: KinMate[];
  undecided: UndecidedFit[];
  coincide: boolean;
}

function analysePair(ia: number, ib: number, A: PartGeom, B: PartGeom, names: string[], frame: Frame, tol: Tolerances, opts: AnalyzeOptions, reading: Reading, tick: (k: string, t: number) => void): PairWork {
  const tp = performance.now();
  const deadline = tp + (opts.pairTimeLimitMs ?? DEFAULT_PAIR_TIME_LIMIT_MS);
  const incomplete: string[] = [];
  const bl: Borderline[] = [];
  const failures: string[] = [];
  const nm = (i: number) => names[i];
  const step = <T>(name: string, fn: () => T): T | undefined => {
    if (performance.now() > deadline) {
      incomplete.push(name);
      return undefined;
    }
    const t = performance.now();
    try {
      return fn();
    } finally {
      tick(name, t);
    }
  };

  // 1. the common solid of the parts as given
  let overlap: Overlap | null = null;
  let commonFailed = false;
  const ov = step("common", () => {
    try {
      return commonOverlap(A, B, ia, ib);
    } catch (e) {
      commonFailed = true;
      failures.push(`the boolean common failed: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  });
  if (ov) overlap = ov;
  // 2. faces that touch within the contact tolerance
  const touch = step("contacts", () => touchingFaces(A, B, ia, ib, tol, bl)) ?? { contacts: [], narrow: [] };
  const cs = touch.contacts;
  // 3. the distance, only when there is no overlap and no contact (it is zero then: ruling RA9)
  let distance: Distance | null = null;
  if (!overlap && !cs.length)
    distance = step("distance", () => {
      try {
        return minDistance(A, B);
      } catch (e) {
        failures.push(`the minimum distance failed: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      }
    }) ?? null;
  const near = cs.length > 0 || (distance !== null && distance.value <= tol.contact);
  if (distance && distance.value > 0) borderline(bl, "distance (mm)", distance.value, tol.contact, "touching", "apart");
  // 4. cross-check by volumes when the common gave nothing for parts that touch, or failed (ruling RA1)
  let fuseFailed = false;
  if (!overlap && (commonFailed || near)) {
    const fo = step("fused volume", () => {
      try {
        return fusedOverlap(A, B);
      } catch (e) {
        fuseFailed = true;
        failures.push(`the fused volume failed: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      }
    });
    if (fo) overlap = fo;
  }
  // 5. shafts in holes and tabs in slots
  const notes: string[] = [];
  const fits = step("fits", () => shaftsInHoles(A, B, ia, ib, cs, overlap ? overlap.volume : null, tol, opts.hints ?? [], bl, notes)) ?? [];
  const widthFits = step("width fits", () => tabsInSlots(A, B, ia, ib, tol, bl)) ?? [];

  // depth of the overlap: by the fits when they account for it, else 2 V / A of the overlap
  let interference: Interference | null = null;
  let explainedBy: ShaftInHole[] = [];
  if (overlap) {
    const ifits = fits.filter((f) => f.smallestGap < -tol.contact);
    const expected = ifits.reduce((s, f) => s + fitOverlapVolume(f), 0);
    const byFits = ifits.length > 0 && overlap.volume <= expected * (1 + VOLUME_MATCH_SHARE);
    const depth = byFits ? Math.max(...ifits.map((f) => -f.smallestGap)) : overlap.depth;
    const depthBasis = byFits ? "half the negative diametral clearance of the fit (with any offset)" : overlap.note ? "2 V / A with V and A from the fused volume" : "2 V / A of the common solid";
    borderline(bl, "overlap depth (mm)", depth, tol.contact, "touching", "interference");
    if (depth > tol.contact) {
      if (byFits) explainedBy = ifits.filter((f) => f.decided?.holds === "fixed");
      const readings: OverlapReading[] = [];
      if (byFits)
        for (const f of ifits) {
          if (f.decided?.by === "thread drawn plain") readings.push({ reading: "thread drawn plain", text: f.decided.text, evidence: `shank ${f4(f.shaftDiameter)} mm in hole ${f4(f.holeDiameter)} mm, found in the standards tables` });
          else if (f.decided?.by === "press fit as modelled") readings.push({ reading: "press fit as modelled", text: f.decided.text, evidence: `interference ${f4(-f.diametralClearance * 1000)} um against ${f.pressLimitUm} um` });
        }
      if (explainedBy.length !== ifits.length || !byFits) explainedBy = [];
      for (const [P, Q] of [[A, B], [B, A]] as [PartGeom, PartGeom][])
        if (P.ring) {
          const s = ringSqueeze(P.ring, Q, tol);
          readings.push({ reading: "ring of round section", text: s.text, evidence: s.evidence });
        }
      if (!readings.length) readings.push({ reading: "no reading", text: "no reading: a modelling error or a real clash", evidence: "no thread, press fit or ring of round section accounts for the overlap" });
      interference = { volume: overlap.volume, depth, depthBasis, bbox: overlap.bbox, centroid: overlap.centroid, containedPart: overlap.containedPart, readings, ...(overlap.note ? { note: overlap.note } : {}) };
    }
  }
  const thinOverlap = !!overlap && !interference;
  const restsOnWall = fits.some((f) => f.smallestGap <= tol.contact && f.smallestGap >= -tol.contact);
  const touching = !!interference || thinOverlap || near || restsOnWall;
  const coincide = !!interference && interference.containedPart !== null && Math.abs(A.volume - B.volume) <= CONTAINED_SLACK * Math.max(A.volume, B.volume);

  // what touches, for a relation nothing classifies
  const what: string[] = [...touch.narrow];
  if (distance && distance.value <= tol.contact) what.push(`${distance.supportA} of ${nm(ia)} and ${distance.supportB} of ${nm(ib)}`);
  if (thinOverlap) what.push(`an overlap of depth ${f4(overlap!.depth)} mm, within the contact tolerance`);

  let status: PairStatus;
  let reason: string | undefined;
  const lost = commonFailed && (fuseFailed || !near) ? "the boolean common failed and the overlap could not be cross-checked" : null;
  if (interference) status = interference.containedPart !== null ? "contained" : "interference";
  else if (lost) {
    status = "not-determined";
    reason = `${lost}: ${failures.join("; ")}`;
  } else if (touching) {
    const edgy = !!distance && distance.value <= tol.contact && (distance.supportA !== "face" || distance.supportB !== "face");
    status = cs.length || fits.length || widthFits.length || !edgy ? "contact" : "edge-or-point-contact";
  } else status = "clearance";
  if (incomplete.length && (status === "clearance" || (status !== "interference" && status !== "contained" && incomplete.some((s) => s === "contacts" || s === "common")))) {
    reason = `steps not run within the time limit of ${opts.pairTimeLimitMs ?? DEFAULT_PAIR_TIME_LIMIT_MS} ms: ${incomplete.join(", ")}`;
    status = "not-determined";
  }

  const report: PairReport = { a: ia, b: ib, status, ...(reason ? { reason } : {}), interference, distance, contacts: cs, fits, widthFits, mates: [], freedom: { kind: "free", dof: 6, oneSided: [], text: "" }, borderline: bl, notes, incomplete, timeMs: 0 };

  // mates and the constraints they make
  const mates: Mate[] = [];
  const kin: KinMate[] = [];
  const undecided: UndecidedFit[] = [];
  const label = `${nm(ia)} / ${nm(ib)}`;
  const undetermined = (basis: string) => kin.push({ a: ia, b: ib, kind: "undetermined", geoms: [], basis, label });
  for (const c of cs) {
    if (c.kind === "planar") {
      mates.push({ type: "planar", a: ia, b: ib, normal: c.normal, point: c.point, area: c.area, text: `planar contact between ${nm(ia)} and ${nm(ib)}, normal ${fv(c.normal)}, area ${f4(c.area)} mm2${c.gap !== 0 ? `, gap ${f4(c.gap)} mm (within the contact tolerance)` : ""}` });
      kin.push({ a: ia, b: ib, kind: "planar", geoms: [{ type: "planar", normal: c.normal, points: c.outline }], label: `${label} planar ${fv(c.normal)}` });
    } else if (c.kind === "spherical" || c.kind === "conical") {
      const what2 = c.kind === "spherical" ? `ball in a socket about ${fv(c.centre!)}, radius ${f4(c.radius!)} mm` : `cone in a seat on the axis through ${fv(c.axis!.point)} along ${fv(c.axis!.direction)}, half-angle ${f4((c.halfAngle! * 180) / Math.PI)} deg`;
      mates.push({ type: c.kind, a: ia, b: ib, axis: c.axis, point: c.centre, area: c.area, text: `${what2}: ${nm(c.inner)} in ${nm(c.inner === ia ? ib : ia)}, contact area ${f4(c.area)} mm2` });
      kin.push({ a: ia, b: ib, kind: "surface", geoms: [{ type: "surface", samples: c.samples }], label: `${label} ${c.kind}` });
    }
  }
  for (const g of fitGroups(report, tol)) {
    const f = g.fits[0];
    const shaft = nm(f.shaftPart), hole = nm(f.holePart);
    const bores = g.fits.length > 1 ? ` (${g.fits.length} bores)` : "";
    if (f.role === "not-classified") {
      undetermined(`${shaft} in ${hole}: ${f.notes[0]}`);
      continue;
    }
    if (f.role === "bearing") {
      mates.push({ type: "bearing", a: ia, b: ib, axis: f.axis, text: `ring pair ${shaft} in ${hole}: coaxial with a radial gap of ${f4(f.radialClearance)} mm and flush faces, read as a rolling bearing`, assumption: "rolling elements are not modelled; radial and axial location through them is assumed" });
      kin.push({ a: ia, b: ib, kind: "bearing", geoms: [{ type: "coaxial", axis: f.axis, range: g.range }, { type: "axial", axis: f.axis }], label: `${label} bearing (assumed)` });
      continue;
    }
    if (f.kind === "interference" && !f.decided) continue; // an overlap with no reading: handled with the interference below
    const area = cs.find((c) => c.kind === "cylindrical" && c.shaft === f.shaftPart)?.area;
    const decision = f.decided ? `; ${f.decided.text}: ${f.decided.holds === "fixed" ? "holds" : "a joint"}` : f.kind === "size-on-size" ? "; undecided: a running fit, a press fit or a thread" : "";
    mates.push({ type: "coaxial", a: ia, b: ib, axis: f.axis, fit: f.kind, area, text: `coaxial: ${shaft} in ${hole}${bores}, ${f.fit.statement}; engaged length ${f4(g.length)} mm${decision}` });
    if (f.decided?.holds === "fixed") kin.push({ a: ia, b: ib, kind: "fixed", geoms: [{ type: "fixed" }], basis: f.decided.text, label: `${label} ${f.decided.by}` });
    else {
      const und = f.kind === "size-on-size" && !f.decided;
      kin.push({ a: ia, b: ib, kind: "coaxial", geoms: [{ type: "coaxial", axis: f.axis, range: g.range }], undecided: und, label: `${label} coaxial ${f.kind}` });
      if (und) undecided.push({ shaftPart: f.shaftPart, holePart: f.holePart, axis: f.axis, diameter: f.holeDiameter, text: `${shaft} in ${hole}: size on size at ${f4(f.holeDiameter)} mm: a running fit, a press fit or a thread${f.notes.length ? ` (${f.notes.join("; ")})` : ""}` });
    }
  }
  for (const w of widthFits) {
    if (w.role === "pass-through") continue;
    if (w.role === "not-classified") {
      undetermined(`${nm(w.tabPart)} in the slot of ${nm(w.slotPart)}: width outside the ISO 286 tables, not classified`);
      continue;
    }
    mates.push({ type: "width", a: ia, b: ib, normal: w.normal, text: `width fit: ${nm(w.tabPart)} (${f4(w.tabWidth)} mm) in the slot of ${nm(w.slotPart)} (${f4(w.slotWidth)} mm), across ${fv(w.normal)}; read at zero play (play ${f4(w.clearance)} mm): ${w.fit.statement}` });
    kin.push({ a: ia, b: ib, kind: "width", geoms: [{ type: "width", normal: w.normal, points: w.outline }], label: `${label} width fit` });
  }
  if (interference && !explainedBy.length)
    undetermined(`the parts overlap (depth ${f4(interference.depth)} mm, volume ${f4(interference.volume)} mm3): ${interference.readings.map((x) => x.text).join("; ")}: freedom not determined`);
  if (status === "not-determined") undetermined(`not determined: ${reason}`);
  else if (touching && !kin.length) undetermined(`the parts touch (what touches: ${what.join("; ") || "found by the overlap or a fit"}) but the contact is not classified: freedom not determined`);
  report.mates = mates;
  const t1 = performance.now();
  report.freedom = pairFreedom(frame, kin, reading, tol.dedupe);
  tick("pairFreedom", t1);
  report.timeMs = performance.now() - tp;
  return { report, kin, undecided, coincide };
}

export function analyzeAssembly(input: AssemblyPart[], opts: AnalyzeOptions = {}): AssemblyReport {
  const timings: Record<string, number> = {};
  const tick = (name: string, t0: number) => { timings[name] = (timings[name] ?? 0) + performance.now() - t0; };
  const tol = tolerancesFor(opts.contactTol);
  const reading: Reading = opts.sizeOnSize ?? "joint";
  let t0 = performance.now();
  const names = input.map((p, i) => p.name ?? `solid ${i + 1}`);
  const geoms = input.map((p) => partGeom(p.shape, unified(p.shape), tol));
  tick("partGeometry", t0);
  const limits = [...LIMITS];
  geoms.forEach((g, i) => {
    if (g.shapeKind !== "solid") limits.push(`${names[i]} is ${g.shapeKind.startsWith("compound") ? "a" : "a single"} ${g.shapeKind}, not one solid: ${g.solids === 0 ? "it has no volume, so overlaps and contacts with it are not meaningful" : "its solids are taken together as one part"}`);
    if (g.surfaceNote) limits.push(`${names[i]}: ${g.surfaceNote}`);
  });
  // scale (ruling RA5): tolerances are absolute lengths, so a small model reads small fits as size on size
  let smallest = Infinity, what = "";
  geoms.forEach((g, i) => {
    const size = Math.hypot(...g.bbox.max.map((x, k) => x - g.bbox.min[k]));
    if (size < smallest) { smallest = size; what = `${names[i]} (size ${f4(size)} mm)`; }
    for (const c of g.cylinders) if (c.radius < smallest) { smallest = c.radius; what = `a cylinder of radius ${f4(c.radius)} mm on ${names[i]}`; }
  });
  if (smallest < tol.smallModel)
    limits.push(`the model is small against the contact tolerance (${f4(tol.contact)} mm): ${what} is below ${f4(tol.smallModel)} mm; fits below ${f4(tol.sizeOnSize)} mm diametral clearance cannot be told from size on size: check the file's units, or pass a smaller contactTol`);

  t0 = performance.now();
  const inst = opts.identify === false ? null : instanceGroups(geoms.map((g) => g.shape));
  tick("identity", t0);
  const parts: PartInfo[] = geoms.map((g, i) => ({
    index: i,
    name: names[i],
    volume: g.volume,
    area: g.area,
    centroid: g.centroid,
    bbox: g.bbox,
    shapeKind: g.shapeKind,
    instanceGroup: inst ? inst.groupOf[i] : null,
    placement: inst ? inst.placements[i] : { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] },
  }));
  const instances = inst ? inst.groups : [];
  if (!inst) limits.push("Repeated parts were not grouped (identify: false).");

  t0 = performance.now();
  const margin = opts.margin ?? DEFAULT_PAIR_MARGIN;
  const cand = candidatePairs(geoms.map((g) => g.bbox), margin);
  const searchMs = performance.now() - t0;
  tick("pairSearch", t0);

  const frame = frameOf(geoms, tol);
  const pairs: PairReport[] = [];
  const kin: KinMate[] = [];
  const allMates: Mate[] = [];
  const undecided: UndecidedFit[] = [];
  for (const [ia, ib] of cand) {
    const w = analysePair(ia, ib, geoms[ia], geoms[ib], names, frame, tol, opts, reading, tick);
    kin.push(...w.kin);
    allMates.push(...w.report.mates);
    undecided.push(...w.undecided);
    if (w.coincide) limits.push(`${names[ia]} and ${names[ib]} coincide: the same solid placed twice in the same place`);
    // every candidate pair is kept, a clearance within the margin included
    pairs.push(w.report);
  }

  t0 = performance.now();
  const round: RoundPart[] = geoms.flatMap((g, i) => g.roundAxes.map((axis) => ({ part: i, axis })));
  const assumptions = reading === "joint" ? JOINT_READING_ASSUMPTIONS : FASTENED_READING_ASSUMPTIONS;
  let kinematics: AssemblyReport["kinematics"];
  if (opts.kinematics === false)
    kinematics = { reading, assumptions, rigidGroups: [], joints: [], sets: [], unconnected: [], restingContacts: 0, undecided, otherReading: null, skipped: [{ parts: parts.map((p) => p.index), reason: "motion analysis not requested" }] };
  else {
    const sys = analyzeSystem(frame, parts.length, kin, { reading, round, nearby: opts.nearby, dedupe: tol.dedupe, axisTol: tol.contact, names });
    let otherReading: AssemblyReport["kinematics"]["otherReading"] = null;
    if (undecided.length) {
      const otherName: Reading = reading === "joint" ? "fastened" : "joint";
      const o = analyzeSystem(frame, parts.length, kin, { reading: otherName, round, nearby: false, dedupe: tol.dedupe, axisTol: tol.contact, names });
      const groups = o.rigidGroups.map((g) => g.parts);
      const mob = o.sets.map((s) => s.mobility);
      const words = otherName === "fastened" ? "if the undecided fits are pressed or threaded (fastened reading)" : "if the undecided fits are running fits (joint reading)";
      otherReading = {
        reading: otherName,
        rigidGroups: groups,
        mobility: mob,
        text: `${words}: ${groups.filter((g) => g.length > 1).map((g) => g.map((p) => names[p]).join(" + ")).join("; ") || "no parts joined"}${groups.some((g) => g.length > 1) ? " each move as one rigid body" : ""}; mobility ${mob.map((m) => (m === null ? "not analysed" : String(m))).join(", ")} for the connected sets`,
      };
    }
    kinematics = { reading, assumptions, rigidGroups: sys.rigidGroups, joints: sys.joints, sets: sys.sets, unconnected: sys.unconnected, restingContacts: sys.restingContacts, undecided, otherReading, skipped: sys.skipped };
  }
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
    kinematics,
    tolerances: { contact: tol.contact, sizeOnSize: tol.sizeOnSize },
    limits,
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
