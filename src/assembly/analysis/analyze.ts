// Assembly analysis (plan package 36): structure, candidate pairs, interference, clearance, contact, shafts in holes,
// tabs in slots, balls and cones in seats, mates, and the freedoms they leave, in the joint reading of size-on-size
// fits (default) with the fastened reading in short. Kernel code; call setOC() first.
import { importSTEP, type Shape3D } from "replicad";
import { borderline, boxOf, lens, commonOverlap, fusedOverlap, minDistance, partGeom, PairTimeout, ringSqueeze, sameAxis, shaftsInHoles, socketDepth, tabsInSlots, touchingFaces, boxesOverlap, type Hint, type HintEvent, type Overlap, type PartGeom } from "./geometry";
import { instanceGroups, unified } from "./identity";
import { analyzeSystem, FASTENED_READING_ASSUMPTIONS, JOINT_READING_ASSUMPTIONS, pairFreedom, setPrintOrigin, type Frame, type KinMate, type Reading, type RoundPart } from "./kinematics";
import { DEFAULT_PAIR_MARGIN, DEFAULT_PAIR_TIME_LIMIT_MS, ISO_FIRST_BAND_MM, VOLUME_MATCH_SHARE, CONTAINED_SLACK, tolerancesFor, type Tolerances } from "./tolerances";
import type { AssemblyReport, Borderline, Distance, Freedom, HintReport, Interference, Mate, OverlapReading, PairReport, PairStatus, PartInfo, ShaftInHole, UndecidedFit, Vec3 } from "./types";

export interface AssemblyPart {
  shape: Shape3D;
  name?: string;
}

export interface AnalyzeOptions {
  /** Bounding boxes are grown by this much before the candidate test, mm (default DEFAULT_PAIR_MARGIN) */
  margin?: number;
  /**
   * Group repeats of one part (default true): by volume, then by the identity package's keys, confirmed on the exact
   * faces for a translate or by the identity comparison otherwise (ruling A10). Only parts with a partner of equal
   * volume are meshed. Measured cost: nothing for a plate with 400 holes on a comb of 400 pins (their volumes differ),
   * 8.4 s for two equal plates with 400 holes each (two meshes). Pass false to leave the grouping out.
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
  "Faces on one underlying surface are merged (the kernel's same-domain merge) for reading surfaces only; filleted and blended faces under that merge were not checked by the review.",
  "The time limit applies to each pair; reading the parts and grouping repeated parts are not limited, and a kernel operation that cannot be interrupted may run past the limit (the pair then says by how much).",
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
/** Origin of the file's coordinates in the analysis's own (ruling A6); points are printed in the file's coordinates. */
let origin: Vec3 = [0, 0, 0];
const fp = (p: Vec3) => fv([p[0] + origin[0], p[1] + origin[1], p[2] + origin[2]]);

/**
 * Every point of a report moved from the analysis's coordinates back to the file's (directions stay). Objects shared
 * between lists (a mate in its pair and in the list of all mates) are moved once.
 */
function toFileCoordinates(r: AssemblyReport, o: Vec3): void {
  const seen = new Set<object>();
  const P = (p: Vec3 | undefined | null) => {
    if (!p || seen.has(p)) return;
    seen.add(p);
    for (let i = 0; i < 3; i++) p[i] += o[i];
  };
  const A = (a: { point: Vec3 } | undefined | null) => {
    if (a) P(a.point);
  };
  const B = (b: { min: Vec3; max: Vec3 } | null | undefined) => {
    if (b) { P(b.min); P(b.max); }
  };
  const F = (f: Freedom) => {
    A(f.axis);
    for (const x of f.oneSided) P(x.point);
  };
  for (const p of r.parts) {
    P(p.centroid);
    B(p.bbox);
    // x_m = R x_r + t in the analysis's coordinates; in the file's: t + o - R o
    const R = p.placement.rotation, t = p.placement.translation;
    if (!seen.has(t)) {
      seen.add(t);
      const Ro = [R[0] * o[0] + R[1] * o[1] + R[2] * o[2], R[3] * o[0] + R[4] * o[1] + R[5] * o[2], R[6] * o[0] + R[7] * o[1] + R[8] * o[2]];
      for (let i = 0; i < 3; i++) t[i] += o[i] - Ro[i];
    }
  }
  for (const q of r.pairs) {
    if (q.interference) { B(q.interference.bbox); P(q.interference.centroid); }
    if (q.distance) { P(q.distance.pointA); P(q.distance.pointB); }
    for (const c of q.contacts) {
      if (c.kind === "planar") { P(c.point); c.outline.forEach(P); }
      else if (c.kind === "cylindrical") A(c.axis);
      else { P(c.centre); A(c.axis); c.samples.forEach((x) => P(x.point)); }
    }
    for (const f of q.fits) A(f.axis);
    for (const w of q.widthFits) w.outline.forEach(P);
    F(q.freedom);
  }
  for (const m of r.mates) { P(m.point); A(m.axis); }
  for (const j of r.kinematics.joints) F(j.freedom);
  for (const u of r.kinematics.undecided) A(u.axis);
}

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
  hintLog: HintEvent[];
}

const ms = (t: number) => (t >= 1000 ? `${f4(t / 1000)} s` : `${f4(t)} ms`);

function analysePair(ia: number, ib: number, A: PartGeom, B: PartGeom, names: string[], frame: Frame, tol: Tolerances, opts: AnalyzeOptions, reading: Reading, tick: (k: string, t: number) => void): PairWork {
  const tp = performance.now();
  const limit = opts.pairTimeLimitMs ?? DEFAULT_PAIR_TIME_LIMIT_MS;
  const deadline = tp + limit;
  const incomplete: string[] = [];
  const overran: string[] = [];
  const bl: Borderline[] = [];
  const failures: string[] = [];
  const hintLog: HintEvent[] = [];
  const nm = (i: number) => names[i];
  // The limit is checked before each step and, inside the steps that loop over faces or cylinders, once per face or
  // cylinder (ruling A1). A kernel operation (a boolean, a distance) cannot be interrupted: when one overran, the report
  // says which and by how much.
  const check = () => {
    if (performance.now() > deadline) throw new PairTimeout(`time limit of ${limit} ms reached`);
  };
  const step = <T>(name: string, fn: () => T, interruptible = false): T | undefined => {
    if (performance.now() > deadline) {
      incomplete.push(name);
      return undefined;
    }
    const t = performance.now();
    try {
      return fn();
    } catch (e) {
      if (!(e instanceof PairTimeout)) throw e;
      incomplete.push(name);
      overran.push(`${name}: stopped at the limit after ${ms(performance.now() - t)}`);
      return undefined;
    } finally {
      tick(name, t);
      const now = performance.now();
      if (!interruptible && now > deadline) overran.push(`${name}: a kernel operation that cannot be interrupted took ${ms(now - t)}, ending ${ms(now - deadline)} past the limit`);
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
  const touch = step("contacts", () => touchingFaces(A, B, ia, ib, tol, bl, check), true) ?? { contacts: [], narrow: [] };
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
  const fits = step("fits", () => shaftsInHoles(A, B, ia, ib, cs, overlap ? overlap.volume : null, tol, opts.hints ?? [], bl, notes, check, hintLog, names), true) ?? [];
  const widthFits = step("width fits", () => tabsInSlots(A, B, ia, ib, tol, bl, check), true) ?? [];

  // depth of the overlap: by the fits when they account for it, else 2 V / A of the overlap
  let interference: Interference | null = null;
  let explainedBy: ShaftInHole[] = [];
  if (overlap) {
    const ifits = fits.filter((f) => f.smallestGap < -tol.contact);
    const expected = ifits.reduce((s, f) => s + fitOverlapVolume(f), 0);
    const byFits = ifits.length > 0 && overlap.volume <= expected * (1 + VOLUME_MATCH_SHARE);
    // which depth is reported (ruling A9): radial for a fit and for a ball in a socket (the overlap's thickness across
    // the wall, not on the diameter); 2 V / A otherwise, which is the thickness t of a flat overlap of area S only when
    // its rim is small (2 t S / (2 S + t P) for perimeter P) and half the penetration of a shallow spherical cap
    const sock = byFits ? null : socketDepth(A, B, overlap.volume, tol);
    const depth = byFits ? Math.max(...ifits.map((f) => -f.smallestGap)) : sock ? sock.depth : overlap.depth;
    const depthKind: Interference["depthKind"] = byFits ? "radial (fit)" : sock ? "radial (ball in socket)" : "2V/A";
    const depthBasis = byFits
      ? "radial: half the negative diametral clearance of the fit (with any offset), the overlap's thickness across the wall (the interference on the diameter is twice this)"
      : sock
        ? `radial: ${sock.text}`
        : `2 V / A of the ${overlap.note ? "overlap from the fused volume" : "common solid"}: the thickness of a flat overlap (less its rim), half the penetration of a shallow spherical cap`;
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
      for (const [P, Q, ip, iq] of [[A, B, ia, ib], [B, A, ib, ia]] as [PartGeom, PartGeom, number, number][])
        if (P.ring) {
          // a ring wholly inside the other part is not a seal under squeeze (ruling A4)
          if (overlap.containedPart === ip) readings.push({ reading: "ring wholly inside", text: `the ring of round section ${nm(ip)} lies wholly inside ${nm(iq)}: not a seal under squeeze; a modelling error or a real clash`, evidence: `a single toroidal surface whose overlap with ${nm(iq)} is its whole volume` });
          else {
            const s = ringSqueeze(P.ring, Q, tol);
            readings.push({ reading: "ring of round section", text: s.text, evidence: s.evidence });
          }
        }
      if (!readings.length) readings.push({ reading: "no reading", text: "no reading: a modelling error or a real clash", evidence: "no thread, press fit or ring of round section accounts for the overlap" });
      interference = { volume: overlap.volume, depth, depthKind, depthBasis, bbox: overlap.bbox, centroid: overlap.centroid, containedPart: overlap.containedPart, readings, ...(overlap.note ? { note: overlap.note } : {}) };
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
  // ruling A1: a pair whose reading depends on a step that did not run is not determined, whatever was found before
  const cut = incomplete.length > 0;
  if (cut) {
    reason = `not determined: step${incomplete.length > 1 ? "s" : ""} not run in full within the time limit of ${limit} ms: ${incomplete.join(", ")}${overran.length ? ` (${overran.join("; ")})` : ""}${overlap ? `; an overlap of ${f4(overlap.volume)} mm3 was found before the limit` : ""}`;
    status = "not-determined";
    interference = null;
  }

  const report: PairReport = { a: ia, b: ib, status, ...(reason ? { reason } : {}), interference, distance, contacts: cut && incomplete.includes("contacts") ? [] : cs, fits, widthFits, mates: [], freedom: { kind: "free", dof: 6, oneSided: [], text: "" }, borderline: bl, notes, incomplete, overran, timeMs: 0 };
  if (cut) {
    const kinCut: KinMate[] = [{ a: ia, b: ib, kind: "undetermined", geoms: [], basis: reason, label: `${nm(ia)} / ${nm(ib)}` }];
    const t1 = performance.now();
    report.freedom = pairFreedom(frame, kinCut, reading, tol.dedupe);
    tick("pairFreedom", t1);
    report.timeMs = performance.now() - tp;
    return { report, kin: kinCut, undecided: [], coincide: false, hintLog };
  }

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
      const what2 = c.kind === "spherical" ? `ball in a socket about ${fp(c.centre!)}, radius ${f4(c.radius!)} mm` : `cone in a seat on the axis through ${fp(c.axis!.point)} along ${fv(c.axis!.direction)}, half-angle ${f4((c.halfAngle! * 180) / Math.PI)} deg`;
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
  return { report, kin, undecided, coincide, hintLog };
}

/**
 * Ruling A6: the analysis runs in coordinates relative to the assembly, so that its answer does not depend on where the
 * assembly sits. When the centre of the assembly's box lies farther from the file's origin than the assembly is across,
 * every part is moved by minus that centre first (the kernel's booleans and distances lose small features far from the
 * origin: a sliver overlap of 0.6 mm3 a thousand metres out was missed), and every point of the report is moved back.
 */
export function analyzeAssembly(input0: AssemblyPart[], opts: AnalyzeOptions = {}): AssemblyReport {
  let lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of input0) {
    try {
      const b = boxOf(p.shape as never);
      lo = [0, 1, 2].map((i) => Math.min(lo[i], b.min[i])) as Vec3;
      hi = [0, 1, 2].map((i) => Math.max(hi[i], b.max[i])) as Vec3;
    } catch {
      // a shape with no box is reported by partGeom
    }
  }
  const centre: Vec3 = [0, 1, 2].map((i) => (lo[i] + hi[i]) / 2) as Vec3;
  const across = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const far = centre.every(Number.isFinite) && Number.isFinite(across) && Math.hypot(...centre) > across;
  origin = far ? centre : [0, 0, 0];
  setPrintOrigin(origin);
  try {
    // replicad's translate deletes the shape it is called on: the caller's shapes are copied first, the copies deleted after
    const input = far ? input0.map((p) => ({ ...p, shape: p.shape.clone().translate([-centre[0], -centre[1], -centre[2]]) as Shape3D })) : input0;
    try {
      const r = analyzeLocal(input, opts);
      if (far) {
        toFileCoordinates(r, centre);
        r.units.text += `; the analysis ran in coordinates relative to the centre of the assembly's box ${fv(centre)} (it lies farther from the origin than the assembly is across) and every point is reported in the file's coordinates`;
      }
      return r;
    } finally {
      if (far) for (const p of input) p.shape.delete();
    }
  } finally {
    origin = [0, 0, 0];
    setPrintOrigin(origin);
  }
}

function analyzeLocal(input: AssemblyPart[], opts: AnalyzeOptions): AssemblyReport {
  const timings: Record<string, number> = {};
  const tick = (name: string, t0: number) => { timings[name] = (timings[name] ?? 0) + performance.now() - t0; };
  const tol = tolerancesFor(opts.contactTol);
  const reading: Reading = opts.sizeOnSize ?? "joint";
  let t0 = performance.now();
  const names = input.map((p, i) => p.name ?? `solid ${i + 1}`);
  const geoms = input.map((p) => partGeom(p.shape, unified(p.shape, tol), tol));
  tick("partGeometry", t0);
  const limits = [...LIMITS];
  geoms.forEach((g, i) => {
    if (g.shapeKind !== "solid") limits.push(`${names[i]} is ${g.shapeKind.startsWith("compound") ? "a" : "a single"} ${g.shapeKind}, not one solid: ${g.solids === 0 ? "it has no volume, so overlaps and contacts with it are not meaningful" : "its solids are taken together as one part"}`);
    if (g.surfaceNote) limits.push(`${names[i]}: ${g.surfaceNote}`);
  });
  t0 = performance.now();
  const inst = opts.identify === false ? null : instanceGroups(geoms, tol);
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
  const hintLog: HintEvent[] = [];
  const cutParts = new Set<number>();
  for (const [ia, ib] of cand) {
    const w = analysePair(ia, ib, geoms[ia], geoms[ib], names, frame, tol, opts, reading, tick);
    kin.push(...w.kin);
    allMates.push(...w.report.mates);
    undecided.push(...w.undecided);
    hintLog.push(...w.hintLog);
    if (w.report.incomplete.length) {
      cutParts.add(ia);
      cutParts.add(ib);
    }
    if (w.coincide) limits.push(`${names[ia]} and ${names[ib]} coincide: the same solid placed twice in the same place`);
    // every candidate pair is kept, a clearance within the margin included
    pairs.push(w.report);
  }
  // every hint is answered (ruling A3)
  const hints: HintReport[] = (opts.hints ?? []).map((h, k) => {
    const ev = hintLog.filter((e) => e.hint === k);
    const text = ev.map((e) => `${e.outcome}: ${e.text}`);
    if (!Number.isInteger(h.part) || h.part < 0 || h.part >= parts.length) return { part: h.part, role: h.role, status: "unused", text: [`no part ${h.part}: the assembly has parts 0 to ${parts.length - 1}`] };
    if (ev.some((e) => e.outcome === "applied")) return { part: h.part, role: h.role, status: "applied", text };
    if (cutParts.has(h.part)) return { part: h.part, role: h.role, status: "not-determined", text: [...text, `a pair of ${names[h.part]} was cut short by the time limit: its fits were not all read`] };
    if (ev.some((e) => e.outcome === "overruled")) return { part: h.part, role: h.role, status: "overruled", text };
    return { part: h.part, role: h.role, status: "unused", text: ev.length ? text : [`no shaft-in-hole fit involves ${names[h.part]}: the hint has nothing to decide`] };
  });
  for (const h of hints) if (h.status !== "applied") limits.push(`hint ${h.role} on part ${h.part}: ${h.status}: ${h.text.join("; ")}`);
  // scale and units (rulings RA5, A8): tolerances are absolute lengths, and the fits tables are in millimetres
  const features: number[] = [];
  for (const g of geoms) features.push(Math.hypot(...g.bbox.max.map((x, k) => x - g.bbox.min[k])));
  for (const p of pairs) {
    for (const x of p.fits) features.push(x.holeDiameter);
    for (const x of p.widthFits) features.push(x.slotWidth);
  }
  features.sort((x, y) => x - y);
  const typical = features.length ? features[Math.floor((features.length - 1) / 2)] : Infinity;
  const allBox = frame.L * 2;
  const featureWords = `the typical feature size (the median of ${features.length} part diagonals, hole diameters and slot widths) is ${f4(typical)} mm and the assembly is ${f4(allBox)} mm across`;
  if (typical < tol.smallModel)
    limits.push(`the model is small against the contact tolerance (${f4(tol.contact)} mm): ${featureWords}, below ${f4(tol.smallModel)} mm; fits below ${f4(tol.sizeOnSize)} mm diametral clearance cannot be told from size on size: check the file's units, or pass a smaller contactTol`);
  if (typical <= ISO_FIRST_BAND_MM)
    limits.push(`check the units: ${featureWords}, within the first size band of ISO 286 (to ${ISO_FIRST_BAND_MM} mm); a model in inches read as millimetres is 25.4 times too small there, and its fits would be classified at the wrong size (a slot fit that passes through at its true size can read as a guide)`);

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
      const range = o.sets.map((s) => s.mobilityRange);
      const words = otherName === "fastened" ? "if the undecided fits are pressed or threaded (fastened reading)" : "if the undecided fits are running fits (joint reading)";
      otherReading = {
        reading: otherName,
        rigidGroups: groups,
        mobility: mob,
        mobilityRange: range,
        text: `${words}: ${groups.filter((g) => g.length > 1).map((g) => g.map((p) => names[p]).join(" + ")).join("; ") || "no parts joined"}${groups.some((g) => g.length > 1) ? " each move as one rigid body" : ""}; mobility ${mob.map((m, k) => (m !== null ? String(m) : range[k] ? `between ${range[k]![0]} and ${range[k]![1]} (open pairs)` : "not analysed")).join(", ")} for the connected sets`,
      };
    }
    kinematics = { reading, assumptions, rigidGroups: sys.rigidGroups, joints: sys.joints, sets: sys.sets, unconnected: sys.unconnected, restingContacts: sys.restingContacts, undecided, otherReading, skipped: sys.skipped };
  }
  tick("kinematics", t0);
  return {
    units: { length: "mm", contactTol: tol.contact, text: `lengths are read as millimetres, as the shapes give them (the STEP reader converts a file's own unit to millimetres); contact tolerance ${f4(tol.contact)} mm; the fits are classified by the ISO 286 tables in millimetres` },
    hints,
    parts,
    instances,
    pairSearch: {
      method: "sweep and prune on bounding boxes grown by the margin, then exact work on each candidate pair",
      margin,
      candidates: cand.length,
      allPairs: (parts.length * (parts.length - 1)) / 2,
      timeMs: searchMs,
    },
    identityWork: inst ? inst.work : null,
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
