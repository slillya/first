// Assembly fixtures built with the kernel from stated dimensions, so the right answers are known in closed form
// (plan package 36). Call initKernel() (./parts) first. Axis of every fixture is +Z unless stated.
import { draw, drawCircle, drawPolysides, exportSTEP, getOC, makeBox, makeCylinder, makeSphere, type Shape3D } from "replicad";
import type { AssemblyPart } from "../../src/assembly/analysis";

type V3 = [number, number, number];
const cyl = (r: number, z0: number, h: number, at: V3 = [0, 0, 0], dir: V3 = [0, 0, 1]): Shape3D =>
  makeCylinder(r, h, [at[0] + dir[0] * z0, at[1] + dir[1] * z0, at[2] + dir[2] * z0], dir) as Shape3D;
const box = (a: V3, b: V3): Shape3D => makeBox(a, b) as Shape3D;
const fuseAll = (s: Shape3D[]) => s.slice(1).reduce((acc, x) => acc.fuse(x), s[0]);

export interface Fixture {
  name: string;
  parts: AssemblyPart[];
}

// ---------------------------------------------------------------------------------------------------------
// A. Bolted flange

export const FLANGE = { R: 60, t: 10, boltCircle: 45, hole: 11, shank: 10, head: 16, headH: 6, nutAF: 16, nutH: 8, shankBelow: 10 };

/** Flange A on top (z 10..20), flange B below (z 0..10), n bolts from the top with hex nuts underneath. */
export function boltedFlange(n: number): Fixture {
  const F = FLANGE;
  const centres: V3[] = Array.from({ length: n }, (_, k) => [F.boltCircle * Math.cos((2 * Math.PI * k) / n), F.boltCircle * Math.sin((2 * Math.PI * k) / n), 0]);
  const flange = (z0: number) => centres.reduce((acc, c) => acc.cut(cyl(F.hole / 2, z0 - 1, F.t + 2, c)), cyl(F.R, z0, F.t));
  const parts: AssemblyPart[] = [{ shape: flange(F.t), name: "flange A" }, { shape: flange(0), name: "flange B" }];
  centres.forEach((c, k) => parts.push({ shape: cyl(F.shank / 2, -F.shankBelow, F.shankBelow + 2 * F.t, c).fuse(cyl(F.head / 2, 2 * F.t, F.headH, c)), name: `bolt ${k + 1}` }));
  centres.forEach((c, k) => {
    const hex = (drawPolysides(F.nutAF / Math.sqrt(3), 6) as ReturnType<typeof drawCircle>).cut(drawCircle(F.shank / 2));
    const nut = (hex.sketchOnPlane("XY", -F.nutH) as unknown as { extrude(d: number): Shape3D }).extrude(F.nutH).translate([c[0], c[1], 0]);
    parts.push({ shape: nut, name: `nut ${k + 1}` });
  });
  return { name: `bolted flange n=${n}`, parts };
}

export function flangeExpect(n: number) {
  const F = FLANGE;
  return {
    areaAB: Math.PI * F.R ** 2 - n * Math.PI * (F.hole / 2) ** 2,
    areaHead: Math.PI * ((F.head / 2) ** 2 - (F.hole / 2) ** 2),
    areaNut: (Math.sqrt(3) / 2) * F.nutAF ** 2 - Math.PI * (F.hole / 2) ** 2,
    areaNutBore: Math.PI * F.shank * F.nutH,
    boltClearance: F.hole - F.shank,
    mates: 1 + 5 * n,
  };
}

// ---------------------------------------------------------------------------------------------------------
// B. Stepped shaft in two bearings in a housing

export const SHAFT = { housingR: 35, lipR: 22, boreR: 26, lip: 5, length: 100, ringW: 15, outerIn: 22.5, innerOut: 16, seatR: 12.5, collarR: 15, shaftFrom: -10, shaftTo: 110 };

/** Housing with inner lips; outer rings against the lips; inner rings against the shaft's collar shoulders. */
export function shaftInBearings(): Fixture {
  const S = SHAFT;
  const housing = cyl(S.housingR, 0, S.length).cut(cyl(S.lipR, -1, S.length + 2)).cut(cyl(S.boreR, S.lip, S.length - 2 * S.lip));
  const ring = (rin: number, rout: number, z0: number) => cyl(rout, z0, S.ringW).cut(cyl(rin, z0 - 1, S.ringW + 2));
  const z1 = S.lip, z2 = S.length - S.lip - S.ringW;
  const shaft = cyl(S.seatR, S.shaftFrom, S.shaftTo - S.shaftFrom).fuse(cyl(S.collarR, z1 + S.ringW, z2 - z1 - S.ringW));
  return {
    name: "shaft in two bearings",
    parts: [
      { shape: housing, name: "housing" },
      { shape: shaft, name: "shaft" },
      { shape: ring(S.outerIn, S.boreR, z1), name: "outer ring 1" },
      { shape: ring(S.outerIn, S.boreR, z2), name: "outer ring 2" },
      { shape: ring(S.seatR, S.innerOut, z1), name: "inner ring 1" },
      { shape: ring(S.seatR, S.innerOut, z2), name: "inner ring 2" },
    ],
  };
}

export function shaftExpect() {
  const S = SHAFT;
  return {
    mates: 10,
    areaLip: Math.PI * (S.boreR ** 2 - S.outerIn ** 2),
    areaShoulder: Math.PI * (S.collarR ** 2 - S.seatR ** 2),
    areaSeat: 2 * Math.PI * S.seatR * S.ringW,
    areaBore: 2 * Math.PI * S.boreR * S.ringW,
  };
}

// ---------------------------------------------------------------------------------------------------------
// C. Hinge

export const HINGE = { knuckleR: 5, knuckle: 10, pin: 6, headR: 4.5, headH: 2, web: 1.5, gap: 0.5, leaf: 40, thick: 2 };

/**
 * Leaf A has knuckles at z 0..10 and 20..30, leaf B at 10..20 (end faces touching); the plates stand off the other
 * leaf's knuckles by 0.5 mm. The pin (diameter 6, with a head d 9 on top bearing on A's upper knuckle) has the
 * stated diametral clearance; a negative clearance makes the pin that much larger than the hole (hole 6).
 */
export function hinge(clearance: number): Fixture {
  const H = HINGE;
  const D = H.pin + Math.max(clearance, 0), d = H.pin + Math.max(-clearance, 0);
  const plateY: [number, number] = [-H.thick / 2, H.thick / 2];
  const kn = H.knuckleR, inner = kn - H.web, plateAt = kn + H.gap;
  const leafA = fuseAll([
    cyl(kn, 0, H.knuckle),
    cyl(kn, 2 * H.knuckle, H.knuckle),
    box([-plateAt, plateY[0], 0], [-inner, plateY[1], H.knuckle]),
    box([-plateAt, plateY[0], 2 * H.knuckle], [-inner, plateY[1], 3 * H.knuckle]),
    box([-H.leaf, plateY[0], 0], [-plateAt, plateY[1], 3 * H.knuckle]),
  ]).cut(cyl(D / 2, -1, 3 * H.knuckle + 2));
  const leafB = fuseAll([
    cyl(kn, H.knuckle, H.knuckle),
    box([inner, plateY[0], H.knuckle], [plateAt, plateY[1], 2 * H.knuckle]),
    box([plateAt, plateY[0], 0], [H.leaf, plateY[1], 3 * H.knuckle]),
  ]).cut(cyl(D / 2, -1, 3 * H.knuckle + 2));
  const pin = cyl(d / 2, 0, 3 * H.knuckle).fuse(cyl(H.headR, 3 * H.knuckle, H.headH));
  return { name: `hinge clearance ${clearance}`, parts: [{ shape: leafA, name: "leaf A" }, { shape: leafB, name: "leaf B" }, { shape: pin, name: "pin" }] };
}

export function hingeExpect(clearance: number) {
  const H = HINGE;
  const D = H.pin + Math.max(clearance, 0), d = H.pin + Math.max(-clearance, 0);
  const inner = Math.max(D, d) / 2;
  return {
    hole: D,
    pin: d,
    areaKnuckle: Math.PI * (H.knuckleR ** 2 - (D / 2) ** 2),
    areaHead: Math.PI * (H.headR ** 2 - inner ** 2),
    // interference: rings between the two radii along the pin's engaged length in each leaf
    interferenceA: clearance < 0 ? (Math.PI / 4) * (d * d - D * D) * 2 * H.knuckle : 0,
    interferenceB: clearance < 0 ? (Math.PI / 4) * (d * d - D * D) * H.knuckle : 0,
    mates: 5,
  };
}

// ---------------------------------------------------------------------------------------------------------
// D. Gear pair

export const GEAR = { N: 10, rr: 20, rt: 24, halfTooth: (5 * Math.PI) / 180, t: 8, bore: 10.05, shaft: 10, plate: 5, tipClearance: 0.5 };

/** Toothed disc: N teeth, each an annular sector of half-angle a from the root to the tip radius, flanks radial. */
function gearShape(phase: number, centre: V3): Shape3D {
  const G = GEAR;
  const P = (r: number, th: number): [number, number] => [r * Math.cos(th), r * Math.sin(th)];
  const th = (k: number) => phase + (2 * Math.PI * k) / G.N;
  let pen = draw(P(G.rr, th(-1) + G.halfTooth));
  for (let k = 0; k < G.N; k++) {
    pen = pen.threePointsArcTo(P(G.rr, th(k) - G.halfTooth), P(G.rr, (th(k - 1) + th(k)) / 2));
    pen = pen.lineTo(P(G.rt, th(k) - G.halfTooth));
    pen = pen.threePointsArcTo(P(G.rt, th(k) + G.halfTooth), P(G.rt, th(k)));
    if (k < G.N - 1) pen = pen.lineTo(P(G.rr, th(k) + G.halfTooth));
  }
  const profile = pen.close().cut(drawCircle(G.bore / 2));
  return (profile.sketchOnPlane("XY", 0) as unknown as { extrude(d: number): Shape3D }).extrude(G.t).translate(centre);
}

/**
 * Plate (z -5..0) with two shafts d 10 pressed size on size; two gears (bore 10.05) on the plate. Gear 1 has a tooth
 * on the line of centres, gear 2 a gap, so the tip of that tooth faces gear 2's root circle: the nominal centre
 * distance rt + rr + 0.5 leaves 0.5 mm there; `short` brings the centres that much closer.
 */
export function gearPair(short = 0): Fixture {
  const G = GEAR;
  const C = G.rt + G.rr + G.tipClearance - short;
  const plate = box([-35, -35, -G.plate], [C + 35, 35, 0]).cut(cyl(G.shaft / 2, -G.plate - 1, G.plate + 2)).cut(cyl(G.shaft / 2, -G.plate - 1, G.plate + 2, [C, 0, 0]));
  return {
    name: `gear pair short ${short}`,
    parts: [
      { shape: plate, name: "plate" },
      { shape: cyl(G.shaft / 2, -G.plate, 20), name: "shaft 1" },
      { shape: cyl(G.shaft / 2, -G.plate, 20, [C, 0, 0]), name: "shaft 2" },
      { shape: gearShape(0, [0, 0, 0]), name: "gear 1" },
      { shape: gearShape(Math.PI / G.N, [C, 0, 0]), name: "gear 2" },
    ],
  };
}

/** Area of the overlap of gear 1's tooth on the line of centres with gear 2's root disc (centre distance C), by quadrature. */
export function gearOverlapArea(C: number): number {
  const G = GEAR;
  const ta = Math.tan(G.halfTooth);
  const ymax = G.rt * Math.sin(G.halfTooth);
  const n = 200_000;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const y = -ymax + ((i + 0.5) * 2 * ymax) / n;
    if (Math.abs(y) >= G.rr) continue;
    const lo = Math.max(C - Math.sqrt(G.rr * G.rr - y * y), Math.abs(y) / ta);
    const hi = Math.sqrt(G.rt * G.rt - y * y);
    if (hi > lo) s += hi - lo;
  }
  return (s * 2 * ymax) / n;
}

export function gearExpect() {
  const G = GEAR;
  return {
    mates: 6,
    areaGearFace: Math.PI * G.rr ** 2 + G.N * G.halfTooth * (G.rt ** 2 - G.rr ** 2) - Math.PI * (G.bore / 2) ** 2,
    areaShaftBore: 2 * Math.PI * (G.shaft / 2) * G.plate,
    gearClearance: G.bore - G.shaft,
  };
}

// ---------------------------------------------------------------------------------------------------------
// E. Planted interference (into the top face of a block 40 x 40 x 40) and negative controls

const BLOCK = (): Shape3D => box([0, 0, 0], [40, 40, 40]);

export function planted(kind: "box" | "cylinder" | "cylinder-side" | "sphere", depth: number): { fixture: Fixture; volume: number } {
  const top = 40;
  let tool: Shape3D, volume: number;
  if (kind === "box") {
    tool = box([10, 10, top - depth], [20, 22, top - depth + 14]);
    volume = 10 * 12 * depth;
  } else if (kind === "cylinder") {
    tool = cyl(5, top - depth, 20, [20, 20, 0]);
    volume = Math.PI * 25 * depth;
  } else if (kind === "cylinder-side") {
    const r = 5, L = 20;
    tool = makeCylinder(r, L, [10, 20, top + r - depth], [1, 0, 0]) as Shape3D;
    volume = (r * r * Math.acos((r - depth) / r) - (r - depth) * Math.sqrt(2 * r * depth - depth * depth)) * L;
  } else {
    const R = 6;
    tool = (makeSphere(R) as Shape3D).translate([20, 20, top + R - depth]);
    volume = (Math.PI * depth * depth * (3 * R - depth)) / 3;
  }
  return { fixture: { name: `planted ${kind} ${depth}`, parts: [{ shape: BLOCK(), name: "block" }, { shape: tool, name: kind }] }, volume };
}

export function gapBoxes(gap: number): Fixture {
  return { name: `boxes ${gap} apart`, parts: [{ shape: box([0, 0, 0], [10, 12, 10]), name: "lower" }, { shape: box([0, 0, 10 + gap], [10, 12, 20 + gap]), name: "upper" }] };
}

export function edgeTouch(): Fixture {
  return { name: "edge contact", parts: [{ shape: box([0, 0, 0], [10, 12, 10]), name: "one" }, { shape: box([10, 12, 0], [20, 24, 10]), name: "two" }] };
}

export function containment(): Fixture {
  return { name: "containment", parts: [{ shape: BLOCK(), name: "block" }, { shape: box([10, 10, 10], [20, 22, 24]), name: "inner" }] };
}

// ---------------------------------------------------------------------------------------------------------
// F. Moved and STEP copies

export interface Motion {
  axis: V3;
  angle: number; // degrees
  translation: V3;
}

export function movedFixture(f: Fixture, m: Motion): Fixture {
  return { name: `${f.name} (moved)`, parts: f.parts.map((p) => ({ name: p.name, shape: p.shape.clone().rotate(m.angle, [0, 0, 0], m.axis).translate(m.translation) })) };
}

/** Rotation matrix (row-major) and application of a motion to a point and a direction. */
export function motionOf(m: Motion): { point(p: V3): V3; dir(d: V3): V3 } {
  const l = Math.hypot(...m.axis);
  const [x, y, z] = m.axis.map((a) => a / l);
  const t = (m.angle * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t), C = 1 - c;
  const R = [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C];
  const rot = (v: V3): V3 => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
  return { point: (p) => { const r = rot(p); return [r[0] + m.translation[0], r[1] + m.translation[1], r[2] + m.translation[2]]; }, dir: rot };
}

/** All parts written to one STEP file (millimetres) by the kernel. */
export function stepOf(f: Fixture): Blob {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const oc: any = getOC();
  try {
    return exportSTEP(f.parts.map((p, i) => ({ shape: p.shape.clone(), name: p.name ?? `part${i}` })), { unit: "MM", modelUnit: "MM" });
  } finally {
    oc.Interface_Static.SetCVal("xstep.cascade.unit", "MM");
    oc.Interface_Static.SetCVal("write.step.unit", "MM");
  }
}

/** A grid of n blocks 10 x 11 x 12 on a pitch of 12 in x and y (separate) and stacked in z (touching). */
export function synthetic(n: number): Fixture {
  const parts: AssemblyPart[] = [];
  const side = Math.ceil(Math.sqrt(n / 2));
  for (let i = 0; i < n; i++) {
    const layer = i % 2, cell = Math.floor(i / 2);
    const x = (cell % side) * 12, y = Math.floor(cell / side) * 13;
    parts.push({ shape: box([x, y, layer * 12], [x + 10, y + 11, layer * 12 + 12]), name: `block ${i + 1}` });
  }
  return { name: `synthetic ${n}`, parts };
}
