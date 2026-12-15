// Package 105 (RC1, RC4): snap-arm fixtures and look-alikes, and the pose check that runs each one in the canonical
// pose and in seeded random rigid motions, as an exact (B-rep) mesh and as STL at two chord tolerances.
// Positives are parts with snap arms; negatives are parts with none (pins, ribs, flanges, tabs, lugs ...), on which
// the review must print no snap error or warning. Built with the real kernel: call initKernel() first.
import { makeBox, makeCylinder, type Shape3D } from "replicad";
import { recognize } from "../../src/review/recognize";
import { segmentMesh } from "../../src/review/mesh/segment";
import { getMaterial, getProcess } from "../../src/eng";
import { snapFindings } from "../../src/review/rules";
import type { CantileverFeature, PartFeatures, ReviewMesh, Vec3 } from "../../src/review/types";
import { armInBox, build, hookedArm, meshOfShape, rimArm, taperedArm, twoArms, uSlotTab, type ArmSpec } from "./parts";
import * as P from "./parts";

const rad = (d: number) => (d * Math.PI) / 180;
export const B = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Shape3D => makeBox([x0, y0, z0], [x1, y1, z1]);
let seq = 0;
/** A prism over a polygon in the (y, z) plane, from x0 to x1. */
function prismX(pts: [number, number][], x0: number, x1: number): Shape3D {
  const id = `px${seq++}`;
  return build([
    { id: `${id}s`, type: "sketch", plane: { origin: [x0, 0, 0], normal: [1, 0, 0], xDir: [0, 1, 0] }, profiles: [{ type: "polygon", points: pts }] },
    { id: `${id}e`, type: "extrude", sketch: `${id}s`, distance: x1 - x0, op: "add" },
  ]);
}
/** A prism over a polygon in the (x, y) plane, from z0 to z1. */
function prismZ(pts: [number, number][], z0: number, z1: number): Shape3D {
  const id = `pz${seq++}`;
  return build([
    { id: `${id}s`, type: "sketch", plane: { origin: [0, 0, z0], normal: [0, 0, 1], xDir: [1, 0, 0] }, profiles: [{ type: "polygon", points: pts }] },
    { id: `${id}e`, type: "extrude", sketch: `${id}s`, distance: z1 - z0, op: "add" },
  ]);
}
/** A prism over a polygon in the (z, x) plane, from y0 to y1. */
function prismY(pts: [number, number][], y0: number, y1: number): Shape3D {
  const id = `py${seq++}`;
  return build([
    { id: `${id}s`, type: "sketch", plane: { origin: [0, y0, 0], normal: [0, 1, 0], xDir: [0, 0, 1] }, profiles: [{ type: "polygon", points: pts }] },
    { id: `${id}e`, type: "extrude", sketch: `${id}s`, distance: y1 - y0, op: "add" },
  ]);
}
export const fuse = (...s: Shape3D[]): Shape3D => s.slice(1).reduce((a, b) => a.fuse(b) as Shape3D, s[0]);

export interface Arm {
  /** centre of the root along x, the arm's back face at y = y0, root at z = z0; rises along +Z */
  x0: number; y0: number; z0: number;
  L: number; b: number; t: number; H: number; lead: number; ret: number;
  /** hook on the +Y face (default) or the -Y face */
  side?: 1 | -1;
  /** thickness at the hook crest (taper on the face away from the hook) */
  tCrest?: number;
  /** width at the hook crest (both sides narrow) */
  bCrest?: number;
  /** a through window: start from the root, length, width */
  window?: [number, number, number];
}

/** A hooked arm as one solid, ready to fuse onto material below z0. */
export function arm(a: Arm): Shape3D {
  const side = a.side ?? 1;
  const run = a.H / Math.tan(rad(a.lead));
  const back = a.ret >= 90 ? 0 : a.H / Math.tan(rad(a.ret));
  const crest = a.z0 + a.L;
  const tipS = crest + run;
  const tEnd = a.tCrest == null ? a.t : a.t - ((a.t - a.tCrest) / a.L) * (tipS - a.z0);
  const bEnd = a.bCrest == null ? a.b : a.b - ((a.b - a.bCrest) / a.L) * (tipS - a.z0);
  const hookFace = side > 0 ? a.y0 + a.t : a.y0;
  const backFace = (tt: number) => (side > 0 ? a.y0 + a.t - tt : a.y0 + tt);
  const sink = 0.3;
  let beam: Shape3D;
  if (a.bCrest != null) {
    beam = prismY([[a.z0 - sink, a.x0 - a.b / 2], [a.z0 - sink, a.x0 + a.b / 2], [tipS, a.x0 + bEnd / 2], [tipS, a.x0 - bEnd / 2]], a.y0, a.y0 + a.t);
  } else {
    const ys: [number, number][] = [[hookFace, a.z0 - sink], [hookFace, tipS], [backFace(tEnd), tipS], [backFace(a.t), a.z0], [backFace(a.t), a.z0 - sink]];
    beam = prismX(side > 0 ? ys : ys.slice().reverse(), a.x0 - a.b / 2, a.x0 + a.b / 2);
  }
  if (a.window) {
    const [s0, len, w] = a.window;
    beam = beam.cut(B(a.x0 - w / 2, a.y0 - 1, a.z0 + s0, a.x0 + w / 2, a.y0 + a.t + 1, a.z0 + s0 + len)) as Shape3D;
  }
  const bh = a.bCrest == null ? a.b : a.b - ((a.b - a.bCrest) / a.L) * a.L;
  const h = (v: number) => hookFace + side * v;
  const pts: [number, number][] = [[h(-0.2), tipS], [h(0), tipS], [h(a.H), crest], [h(0), crest - back], [h(-0.2), crest - back]];
  const hook = prismX(side > 0 ? pts : pts.slice().reverse(), a.x0 - bh / 2, a.x0 + bh / 2);
  return beam.fuse(hook) as Shape3D;
}

export const plate = (w: number, d: number, t: number) => B(-w / 2, -d / 2, 0, w / 2, d / 2, t);
const spec = (L: number, b: number, t: number, H: number, leadDeg: number, returnDeg: number, rootFillet?: number): ArmSpec => ({ L, b, t, H, leadDeg, returnDeg, ...(rootFillet ? { rootFillet } : {}) });

export interface PoseFixture {
  name: string;
  kind: "pos" | "neg";
  make: () => Shape3D;
  /** Positives: the number of snap arms and the design values every arm is held to (within 2%) */
  arms?: number;
  design?: { b?: number; t?: number; H?: number };
}

const pos = (name: string, make: () => Shape3D, arms = 1, design?: PoseFixture["design"]): PoseFixture => ({ name, kind: "pos", make, arms, design });
const neg = (name: string, make: () => Shape3D): PoseFixture => ({ name, kind: "neg", make });

/** 42 parts with snap arms. */
export const POSITIVES: PoseFixture[] = [
  pos("arm L11 b5 t1.3 H0.9", () => fuse(plate(30, 20, 4), arm({ x0: 0, y0: -0.65, z0: 4, L: 11, b: 5, t: 1.3, H: 0.9, lead: 28, ret: 70 })), 1, { b: 5, t: 1.3, H: 0.9 }),
  pos("arm L13 b7 t1.6 H1.1", () => fuse(plate(30, 20, 4), arm({ x0: 0, y0: -0.8, z0: 4, L: 13, b: 7, t: 1.6, H: 1.1, lead: 33, ret: 90 })), 1, { b: 7, t: 1.6, H: 1.1 }),
  pos("arm L16 b6.5 t1.4 H0.7", () => fuse(plate(30, 20, 3.5), arm({ x0: 1.3, y0: 2.1, z0: 3.5, L: 16, b: 6.5, t: 1.4, H: 0.7, lead: 24, ret: 55 })), 1, { b: 6.5, t: 1.4, H: 0.7 }),
  pos("arm L9.5 b4.5 t1.1 H0.6", () => fuse(plate(24, 18, 3), arm({ x0: -2, y0: 0, z0: 3, L: 9.5, b: 4.5, t: 1.1, H: 0.6, lead: 35, ret: 65 })), 1, { b: 4.5, t: 1.1, H: 0.6 }),
  pos("arm L21 b9 t2.2 H1.7", () => fuse(plate(36, 26, 5), arm({ x0: 0, y0: -1.1, z0: 5, L: 21, b: 9, t: 2.2, H: 1.7, lead: 31, ret: 85 })), 1, { b: 9, t: 2.2, H: 1.7 }),
  pos("arm L18 b3.6 t0.9 H0.55", () => fuse(plate(24, 16, 3), arm({ x0: 0, y0: 0.4, z0: 3, L: 18, b: 3.6, t: 0.9, H: 0.55, lead: 27, ret: 48 })), 1, { b: 3.6, t: 0.9, H: 0.55 }),
  pos("arm L7 b6 t1.7 H0.8 (L/t 4.1)", () => fuse(plate(26, 18, 4), arm({ x0: 0, y0: 0, z0: 4, L: 7, b: 6, t: 1.7, H: 0.8, lead: 32, ret: 75 })), 1, { b: 6, t: 1.7, H: 0.8 }),
  pos("arm L14 b11 t1.5 H1.3 wide", () => fuse(plate(34, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 14, b: 11, t: 1.5, H: 1.3, lead: 29, ret: 60 })), 1, { b: 11, t: 1.5, H: 1.3 }),
  pos("arm hook on -Y", () => fuse(plate(30, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 12.5, b: 6, t: 1.45, H: 1, lead: 30, ret: 62, side: -1 })), 1, { b: 6, t: 1.45, H: 1 }),
  pos("arm hook on -Y, steep lead 52", () => fuse(plate(30, 20, 4), arm({ x0: 3, y0: -3, z0: 4, L: 15, b: 5.5, t: 1.25, H: 0.85, lead: 52, ret: 90, side: -1 })), 1, { b: 5.5, t: 1.25, H: 0.85 }),
  pos("arm lead 22 return 38", () => fuse(plate(28, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 13.5, b: 6.2, t: 1.35, H: 0.95, lead: 22, ret: 38 })), 1, { b: 6.2, t: 1.35, H: 0.95 }),
  pos("arm lead 37 return 42", () => fuse(plate(28, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 12.2, b: 5.8, t: 1.55, H: 1.05, lead: 37, ret: 42 })), 1, { b: 5.8, t: 1.55, H: 1.05 }),
  pos("thickness taper 1.8 -> 1.3", () => fuse(plate(30, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 14, b: 7, t: 1.8, tCrest: 1.3, H: 1.1, lead: 30, ret: 70 })), 1, { b: 7, H: 1.1 }),
  pos("thickness taper 2.2 -> 1.1", () => fuse(plate(30, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 15, b: 7.5, t: 2.2, tCrest: 1.1, H: 1.2, lead: 30, ret: 88 })), 1, { b: 7.5, H: 1.2 }),
  pos("thickness taper 2.4 -> 0.8", () => fuse(plate(30, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 16, b: 7, t: 2.4, tCrest: 0.8, H: 1.0, lead: 31, ret: 66 })), 1, { b: 7, H: 1.0 }),
  pos("thickness taper, hook on -Y", () => fuse(plate(30, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 13, b: 6, t: 1.9, tCrest: 1.2, H: 0.9, lead: 30, ret: 72, side: -1 })), 1, { b: 6, H: 0.9 }),
  pos("width taper 9 -> 6", () => fuse(plate(32, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 14, b: 9, bCrest: 6, t: 1.5, H: 1, lead: 30, ret: 65 })), 1, { t: 1.5, H: 1 }),
  pos("width taper 8 -> 3.2", () => fuse(plate(32, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 15, b: 8, bCrest: 3.2, t: 1.4, H: 0.9, lead: 30, ret: 65 })), 1, { t: 1.4, H: 0.9 }),
  pos("width taper 10 -> 2.6 (0.26)", () => fuse(plate(32, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 17, b: 10, bCrest: 2.6, t: 1.6, H: 0.8, lead: 30, ret: 65 })), 1, { t: 1.6, H: 0.8 }),
  pos("arm with window", () => fuse(plate(32, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 15, b: 9, t: 1.5, H: 1.1, lead: 30, ret: 70, window: [3.5, 7, 4] })), 1, { b: 9, t: 1.5, H: 1.1 }),
  pos("arm with long window", () => fuse(plate(32, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 18, b: 10, t: 1.7, H: 1.2, lead: 30, ret: 70, window: [2.5, 11, 5] })), 1, { b: 10, t: 1.7, H: 1.2 }),
  pos("U-slot tab L13 b7 t1.8", () => uSlotTab({ ...spec(13, 7, 1.8, 1.0, 30, 55), gap: 1.2 }), 1, { b: 7, t: 1.8, H: 1 }),
  pos("U-slot tab L17 b9 t2.3", () => uSlotTab({ ...spec(17, 9, 2.3, 1.3, 27, 80), gap: 0.9 }), 1, { b: 9, t: 2.3, H: 1.3 }),
  pos("U-slot tab L11 b5.5 t1.6", () => uSlotTab({ ...spec(11, 5.5, 1.6, 0.8, 34, 45), gap: 1.5 }), 1, { b: 5.5, t: 1.6, H: 0.8 }),
  pos("arm in box, wall 2.5", () => armInBox(spec(12, 7, 1.4, 1, 30, 60), 2.5), 1, { b: 7, t: 1.4, H: 1 }),
  pos("arm in box, wall 1.8", () => armInBox(spec(10.5, 5, 1.2, 0.75, 26, 75), 1.8), 1, { b: 5, t: 1.2, H: 0.75 }),
  pos("arm on box rim, wall 2.2", () => rimArm(spec(11, 9, 1.6, 0.9, 30, 50), 2.2), 1, { b: 9, t: 1.6, H: 0.9 }),
  pos("arm on box rim, wall 1.6", () => rimArm(spec(13, 7, 1.3, 0.8, 30, 80), 1.6), 1, { b: 7, t: 1.3, H: 0.8 }),
  pos("two arms on a 2.5 plate", () => twoArms(spec(11.5, 6.5, 1.3, 0.85, 30, 65), 2.5), 2, { b: 6.5, t: 1.3, H: 0.85 }),
  pos("clip pair hooks facing", () => fuse(plate(30, 24, 4), arm({ x0: 0, y0: -7, z0: 4, L: 13, b: 6, t: 1.5, H: 1.05, lead: 30, ret: 75 }), arm({ x0: 0, y0: 5.5, z0: 4, L: 13, b: 6, t: 1.5, H: 0.7, lead: 30, ret: 75, side: -1 })), 2, { b: 6, t: 1.5 }),
  pos("clip pair hooks apart", () => fuse(plate(30, 24, 4), arm({ x0: 0, y0: -7, z0: 4, L: 12, b: 6, t: 1.4, H: 0.9, lead: 30, ret: 60, side: -1 }), arm({ x0: 0, y0: 5.6, z0: 4, L: 12, b: 6, t: 1.4, H: 0.9, lead: 30, ret: 60 })), 2, { b: 6, t: 1.4, H: 0.9 }),
  pos("row of three arms pitch 7.5", () => fuse(plate(34, 16, 3), ...[-7.5, 0, 7.5].map((x0) => arm({ x0, y0: -0.6, z0: 3, L: 11, b: 4.5, t: 1.2, H: 0.75, lead: 30, ret: 60 }))), 3, { b: 4.5, t: 1.2, H: 0.75 }),
  pos("row of two arms, different heights", () => fuse(plate(30, 16, 3), arm({ x0: -6, y0: 0, z0: 3, L: 10, b: 5, t: 1.25, H: 0.7, lead: 30, ret: 60 }), arm({ x0: 6, y0: 0, z0: 3, L: 14, b: 5, t: 1.25, H: 0.7, lead: 30, ret: 60 })), 2, { b: 5, t: 1.25, H: 0.7 }),
  pos("arm with root fillet 0.7", () => hookedArm(spec(12, 6.5, 1.4, 1, 30, 70, 0.7), 4.5), 1, { b: 6.5, t: 1.4, H: 1 }),
  pos("arm with root fillet 1.2", () => hookedArm(spec(14, 8, 1.8, 1.2, 30, 90, 1.2), 4.5), 1, { b: 8, t: 1.8, H: 1.2 }),
  pos("tapered arm, kit builder", () => taperedArm(spec(13, 7, 2.1, 1.1, 30, 90), 1.25), 1, { b: 7, H: 1.1 }),
  pos("arm on thin base 1.6", () => fuse(plate(30, 20, 1.6), arm({ x0: 0, y0: 0, z0: 1.6, L: 12, b: 6, t: 1.3, H: 0.8, lead: 30, ret: 60 })), 1, { b: 6, t: 1.3, H: 0.8 }),
  pos("arm off-centre near plate edge", () => fuse(plate(30, 20, 4), arm({ x0: 10.5, y0: 7.5, z0: 4, L: 12, b: 7, t: 1.5, H: 0.9, lead: 30, ret: 60 })), 1, { b: 7, t: 1.5, H: 0.9 }),
  pos("arm on a pedestal", () => fuse(plate(30, 20, 3), B(-6, -4, 3, 6, 4, 8), arm({ x0: 0, y0: -0.7, z0: 8, L: 12, b: 6, t: 1.4, H: 0.9, lead: 30, ret: 60 })), 1, { b: 6, t: 1.4, H: 0.9 }),
  pos("long slender arm L24 t1", () => fuse(plate(30, 20, 3), arm({ x0: 0, y0: 0, z0: 3, L: 24, b: 5, t: 1, H: 1.2, lead: 25, ret: 60 })), 1, { b: 5, t: 1, H: 1.2 }),
  pos("arm with hook nearly full width taper 2 -> 1.4 and window", () => fuse(plate(32, 20, 4), arm({ x0: 0, y0: 0, z0: 4, L: 16, b: 9, t: 2, tCrest: 1.4, H: 1.1, lead: 30, ret: 70, window: [3, 8, 3.5] })), 1, { b: 9, H: 1.1 }),
  pos("arm L12.7 b6.3 t1.27 H0.79", () => fuse(plate(28, 22, 3.8), arm({ x0: -1.7, y0: 1.3, z0: 3.8, L: 12.7, b: 6.3, t: 1.27, H: 0.79, lead: 29, ret: 58 })), 1, { b: 6.3, t: 1.27, H: 0.79 }),
];

/** 42 parts with no snap arm. */
export const NEGATIVES: PoseFixture[] = [
  neg("square pins 2.5 x 2.5 x 9, 3 x 3 grid", () => fuse(plate(30, 30, 3.5), ...[-8, 0, 8].flatMap((x) => [-8, 0, 8].map((y) => B(x - 1.25, y - 1.25, 3.4, x + 1.25, y + 1.25, 12.5))))),
  neg("single square pin 3 x 3 x 12", () => fuse(plate(20, 20, 4), B(-1.5, -1.5, 3.9, 1.5, 1.5, 16))),
  neg("diamond pins 2.2 x 11", () => fuse(plate(30, 20, 3.5), ...[-7, 7].map((x) => prismZ([[x, -1.556], [x + 1.556, 0], [x, 1.556], [x - 1.556, 0]], 3.4, 14.5)))),
  neg("comb with 1 mm teeth", () => fuse(B(-15, 0, 0, 15, 10, 2), ...Array.from({ length: 10 }, (_, i) => B(-13.75 + 2.75 * i, 9.9, 0, -12.75 + 2.75 * i, 21, 2)))),
  neg("box with outer flange", () => fuse(B(-20, -15, 0, 20, 15, 20), B(-25, -20, 18, 25, 20, 20)).cut(B(-18, -13, 2, 18, 13, 21)) as Shape3D),
  neg("box with inner flange", () => B(-20, -15, 0, 20, 15, 20).cut(B(-18, -13, 2, 18, 13, 17.5)).cut(B(-14.5, -9.5, 17, 14.5, 9.5, 21)) as Shape3D),
  neg("shelf joined at both ends", () => fuse(plate(40, 20, 3), B(-20, -10, 2.9, -17, 10, 25), B(17, -10, 2.9, 20, 10, 25), B(-17.1, -10, 13, 17.1, 4, 15))),
  neg("L-shaped arm", () => fuse(plate(30, 20, 4), B(-3.5, -0.75, 3.9, 3.5, 0.75, 15), B(-3.5, -0.75, 13.5, 3.5, 7, 15))),
  neg("mounting ears with a hole", () => fuse(B(-15, -10, 0, 15, 10, 12), B(-24, -5, 0, -14.9, 5, 2.5), B(14.9, -5, 0, 24, 5, 2.5)).cut(makeCylinder(2.1, 10, [-20, 0, -1], [0, 0, 1])).cut(makeCylinder(2.1, 10, [20, 0, -1], [0, 0, 1])) as Shape3D),
  neg("locating tab 1.6 x 5 x 5.5", () => fuse(plate(30, 20, 3), B(-2.5, -0.8, 2.9, 2.5, 0.8, 8.5))),
  neg("clevis lugs with holes", () => fuse(plate(30, 24, 4), B(-7, -6, 3.9, -4, 6, 18), B(4, -6, 3.9, 7, 6, 18)).cut(makeCylinder(2.6, 20, [-10, 0, 13], [1, 0, 0])) as Shape3D),
  neg("heat-sink fins", () => fuse(plate(40, 30, 3), ...[-15, -9, -3, 3, 9, 15].map((x) => B(x - 0.6, -15, 2.9, x + 0.6, 15, 13)))),
  neg("cross ribs", () => fuse(plate(40, 40, 3), B(-18, -0.75, 2.9, 18, 0.75, 9), B(-0.75, -18, 2.9, 0.75, 18, 9))),
  neg("gusseted bracket", () => fuse(B(0, -10, 0, 30, 10, 2.5), B(0, -10, 0, 2.5, 10, 25), prismY([[2.4, 2.4], [2.4, 20], [20, 2.4]], -0.75, 0.75))),
  neg("stepped block", () => fuse(B(-15, -10, 0, 15, 10, 5), B(-15, -10, 5, 5, 10, 10), B(-15, -10, 10, -5, 10, 15))),
  neg("T-slot block", () => B(-20, -12, 0, 20, 12, 15).cut(B(-21, -3, 9, 21, 3, 16)).cut(B(-21, -7, 4, 21, 7, 9)) as Shape3D),
  neg("channel", () => B(-25, -8, 0, 25, 8, 12).cut(B(-26, -6.5, 2, 26, 6.5, 13)) as Shape3D),
  neg("tube", () => makeCylinder(10, 30, [0, 0, 0], [0, 0, 1]).cut(makeCylinder(8.5, 32, [0, 0, -1], [0, 0, 1])) as Shape3D),
  neg("round standoffs", () => fuse(plate(40, 30, 3), ...[[-14, -9], [14, -9], [-14, 9], [14, 9]].map(([x, y]) => makeCylinder(2.5, 9, [x, y, 2.9], [0, 0, 1]).cut(makeCylinder(1.2, 12, [x, y, 3], [0, 0, 1])) as Shape3D))),
  neg("hex boss", () => fuse(plate(30, 30, 3), prismZ(Array.from({ length: 6 }, (_, i) => [5 * Math.cos((i * Math.PI) / 3), 5 * Math.sin((i * Math.PI) / 3)] as [number, number]), 2.9, 12))),
  neg("knob", () => fuse(makeCylinder(12, 6, [0, 0, 0], [0, 0, 1]), makeCylinder(5, 10, [0, 0, 5.9], [0, 0, 1]))),
  neg("wall with a window", () => fuse(plate(40, 20, 3), B(-20, -1.25, 2.9, 20, 1.25, 25)).cut(B(-6, -3, 10, 6, 3, 18)) as Shape3D),
  neg("drafted block", () => P.draftedBlock(2)),
  neg("block with a cavity", () => P.voidBlock()),
  neg("screw boss", () => P.bossPlate()),
  neg("pin in a hole", () => P.pinInHole()),
  neg("ledge", () => P.ledge()),
  neg("bridge", () => P.bridge()),
  neg("perforated plate", () => P.perforatedPlate(5)),
  neg("plate with holes", () => P.plateWithHoles()),
  neg("slotted plate", () => P.slotPlate()),
  neg("L bracket", () => P.lBracket()),
  neg("filleted bracket r1.5", () => P.filletedBracket(1.5)),
  neg("rib plate", () => P.ribPlate()),
  neg("two ribs", () => P.twoRibPlate()),
  neg("rib 1.2 x 6 x 25 on a 3 mm plate", () => P.ribOnPlate(3, 1.2, 6, 25)),
  neg("round pin on a 3 mm plate", () => P.pinOnPlate(3)),
  neg("open box wall 2", () => P.box(2)),
  neg("plain plate", () => P.plainPlate()),
  neg("shelf with square front lip", () => fuse(B(-14, -8, 0, 14, 8, 2.5), B(-14, -8, 2.4, 14, -6, 14), B(-14, -8, 12, 14, 3, 14), B(-14, 1.5, 12.1, 14, 3, 15.5))),
  neg("box with a window in its wall", () => P.box(2).cut(B(-5, 13, 8, 5, 17, 14)) as Shape3D),
  neg("bracket with slot", () => fuse(B(0, -10, 0, 30, 10, 3), B(0, -10, 0, 3, 10, 22)).cut(B(10, -3, -1, 24, 3, 4)) as Shape3D),
];

// ---------------------------------------------------------------------------
// Poses and runs

/** A seeded generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A rigid motion: p -> R p + d (R a rotation, row-major). */
export interface Motion { R: number[]; d: Vec3 }
export const IDENTITY: Motion = { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], d: [0, 0, 0] };

/** A uniformly random rotation (unit quaternion) and a translation up to 80 mm on each axis. */
export function randomMotion(r: () => number): Motion {
  const u1 = r(), u2 = r(), u3 = r();
  const q = [Math.sqrt(1 - u1) * Math.sin(2 * Math.PI * u2), Math.sqrt(1 - u1) * Math.cos(2 * Math.PI * u2), Math.sqrt(u1) * Math.sin(2 * Math.PI * u3), Math.sqrt(u1) * Math.cos(2 * Math.PI * u3)];
  const [x, y, z, w] = q;
  const R = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
  return { R, d: [160 * r() - 80, 160 * r() - 80, 160 * r() - 80] };
}

const apply = (m: Motion, p: ArrayLike<number>, o = 0): Vec3 => [
  m.R[0] * p[o] + m.R[1] * p[o + 1] + m.R[2] * p[o + 2] + m.d[0],
  m.R[3] * p[o] + m.R[4] * p[o + 1] + m.R[5] * p[o + 2] + m.d[1],
  m.R[6] * p[o] + m.R[7] * p[o + 1] + m.R[8] * p[o + 2] + m.d[2],
];
/** Back from the moved frame to the canonical one. */
const unapply = (m: Motion, p: Vec3): Vec3 => {
  const q = [p[0] - m.d[0], p[1] - m.d[1], p[2] - m.d[2]];
  return [m.R[0] * q[0] + m.R[3] * q[1] + m.R[6] * q[2], m.R[1] * q[0] + m.R[4] * q[1] + m.R[7] * q[2], m.R[2] * q[0] + m.R[5] * q[1] + m.R[8] * q[2]];
};

function movePositions(pos: Float32Array, m: Motion): Float32Array {
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) out.set(apply(m, pos, i), i);
  return out;
}

export type Source = "exact" | "stl0.01" | "stl0.1";
export interface Prepared { exact: ReviewMesh; stl: Record<"stl0.01" | "stl0.1", { positions: Float32Array; indices: Uint32Array }> }

export function prepare(shape: Shape3D): Prepared {
  const stl = (tol: number) => {
    const m = shape.mesh({ tolerance: tol, angularTolerance: 0.2 });
    return { positions: new Float32Array(m.vertices), indices: new Uint32Array(m.triangles) };
  };
  return { exact: meshOfShape(shape), stl: { "stl0.01": stl(0.01), "stl0.1": stl(0.1) } };
}

/** What the review says about snap arms: per arm the reading, and every snap finding at warning or error level. */
export interface Reading {
  arms: { root: Vec3; L: number; b: number; t: number; H: number | null; lead: number | null; ret: number | null; form: string; certainty: string }[];
  /** "error|warn ruleId title" of snap findings on any arm */
  loud: string[];
}

const ABS = getMaterial("abs")!;
const IM = getProcess("im");

export function readPart(pf: PartFeatures, m: Motion): Reading {
  const cants = pf.features.filter((f): f is CantileverFeature => f.type === "cantilever");
  const loud: string[] = [];
  for (const c of cants) for (const f of snapFindings(c, ABS, IM, undefined, undefined)) if (f.severity !== "info" && f.ruleId?.startsWith("snap.")) loud.push(`${f.severity} ${f.ruleId} ${f.title}`);
  return {
    arms: cants
      .map((c) => ({ root: unapply(m, c.rootCenter), L: c.length, b: c.width, t: c.thicknessRoot, H: c.hook?.height ?? null, lead: c.hook?.leadAngleDeg ?? null, ret: c.hook?.returnAngleDeg ?? null, form: c.form ?? "", certainty: c.certainty ?? "" }))
      .sort((a, b) => a.root[0] - b.root[0] || a.root[1] - b.root[1] || a.root[2] - b.root[2]),
    loud: loud.sort(),
  };
}

export function run(p: Prepared, src: Source, m: Motion): Reading {
  if (src === "exact") {
    const mesh: ReviewMesh = { ...p.exact, positions: movePositions(p.exact.positions, m) };
    return readPart(recognize(mesh), m);
  }
  const s = p.stl[src];
  return readPart(recognize(segmentMesh(movePositions(s.positions, m), s.indices)), m);
}

/** Differences between a reading and the reference: verdict (arms, their kind, loud findings) and dimensions over 1%. */
export function compare(ref: Reading, got: Reading): { verdict: string[]; dims: string[]; worst: number } {
  const verdict: string[] = [];
  const dims: string[] = [];
  let worst = 0;
  if (got.arms.length !== ref.arms.length) verdict.push(`arms ${ref.arms.length} -> ${got.arms.length}`);
  if (got.loud.join(";") !== ref.loud.join(";")) verdict.push(`findings [${ref.loud.join("; ")}] -> [${got.loud.join("; ")}]`);
  for (const a of ref.arms) {
    const o = got.arms.reduce<(typeof got.arms)[number] | null>((best, x) => (!best || dist(x.root, a.root) < dist(best.root, a.root) ? x : best), null);
    if (!o || dist(o.root, a.root) > 0.5 * a.b) {
      verdict.push(`arm at ${a.root.map((v) => v.toFixed(2)).join(",")} not found`);
      continue;
    }
    if (o.form !== a.form || o.certainty !== a.certainty || (o.H == null) !== (a.H == null)) verdict.push(`arm ${a.form}/${a.certainty}/${a.H != null} -> ${o.form}/${o.certainty}/${o.H != null}`);
    for (const k of ["L", "b", "t", "H", "lead", "ret"] as const) {
      const x = a[k], y = o[k];
      if (x == null || y == null) continue;
      const rel = Math.abs(y - x) / Math.max(Math.abs(x), 1e-9);
      worst = Math.max(worst, rel);
      if (rel > 0.01) dims.push(`${k} ${x} -> ${y}`);
    }
  }
  return { verdict, dims, worst };
}
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export interface PoseRow { name: string; arms: number; canonical: Reading["arms"]; runs: number; sameVerdict: number; dimsWithin1: number; worstPct: number; loud: string; firstFault: string }

/**
 * Analyse one fixture in the canonical pose and `motions` seeded rigid motions, as the exact mesh and as STL at
 * chords 0.01 and 0.1, against the canonical exact reading.
 */
export function poseCheck(f: PoseFixture, motions = 50, seed = 105): PoseRow {
  const p = prepare(f.make());
  const ref = run(p, "exact", IDENTITY);
  const r = rng(seed + f.name.length * 7919);
  const poses = [IDENTITY, ...Array.from({ length: motions }, () => randomMotion(r))];
  let runs = 0, sameVerdict = 0, dimsOk = 0, worst = 0;
  let firstFault = "";
  for (const src of ["exact", "stl0.01", "stl0.1"] as const)
    for (const [i, m] of poses.entries()) {
      const c = compare(ref, run(p, src, m));
      runs++;
      if (!c.verdict.length) sameVerdict++;
      if (!c.dims.length) dimsOk++;
      worst = Math.max(worst, c.worst);
      if (!firstFault && (c.verdict.length || c.dims.length)) firstFault = `${src} pose ${i}: ${[...c.verdict, ...c.dims].join(" | ")}`;
    }
  return { name: f.name, arms: ref.arms.length, canonical: ref.arms, runs, sameVerdict, dimsWithin1: dimsOk, worstPct: worst * 100, loud: ref.loud.join("; "), firstFault };
}

export function poseTable(rows: PoseRow[]): string {
  const head = `${"fixture".padEnd(52)} arms  runs  same verdict  dims<=1%  worst dim %`;
  return [head, ...rows.map((r) => `${r.name.padEnd(52)} ${String(r.arms).padStart(4)} ${String(r.runs).padStart(5)}  ${`${r.sameVerdict}/${r.runs}`.padStart(12)}  ${`${r.dimsWithin1}/${r.runs}`.padStart(8)}  ${r.worstPct.toFixed(3).padStart(11)}${r.firstFault ? `   FAULT ${r.firstFault}` : ""}`)].join("\n");
}
