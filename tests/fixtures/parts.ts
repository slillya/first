// Fixture parts built with the real kernel, for recognizer, rule and pipeline tests.
// Call initKernel() in beforeAll first.
import { createRequire } from "node:module";
import opencascade from "replicad-opencascadejs";
import { drawRectangle, makeBox, makeCompound, makeCylinder, setOC, type Shape3D, type Sketch } from "replicad";
import { evaluate } from "../../src/kernel/evaluate";
import { FeatureSchema, type Feature } from "../../src/model/schema";
import { normalizeSketch } from "../../src/sketch/build";
import { reviewMeshOf } from "../../src/review/brep";
import type { ReviewMesh } from "../../src/review/types";

const require = createRequire(import.meta.url);
let ready: Promise<void> | null = null;

export function initKernel(): Promise<void> {
  ready ??= (opencascade as unknown as (o: object) => Promise<unknown>)({
    locateFile: () => require.resolve("replicad-opencascadejs/wasm"),
  }).then((oc) => setOC(oc as never));
  return ready;
}

const feat = (f: unknown): Feature => {
  const p = FeatureSchema.parse(f);
  return p.type === "sketch" ? normalizeSketch(p) : p;
};

export function build(fs: unknown[]): Shape3D {
  const r = evaluate(fs.map(feat));
  for (const [id, s] of Object.entries(r.status)) if (!s.ok) throw new Error(`fixture feature ${id} failed: ${s.error}`);
  if (!r.shape) throw new Error("fixture built nothing");
  return r.shape;
}

export const meshOfShape = (s: Shape3D, tolerance?: number): ReviewMesh =>
  reviewMeshOf(s, tolerance ? { tolerance, angularTolerance: 0.2 } : undefined);

const rad = (d: number) => (d * Math.PI) / 180;

/** Plate 40 x 30 x 6 with a through hole d 6 at (-10, 0) and a blind hole d 5, 3 deep, at (10, 0) from the top. */
export function plateWithHoles(): Shape3D {
  return build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 40, h: 30 }, { type: "circle", cx: -10, cy: 0, d: 6 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 6, op: "add" },
    { id: "s2", type: "sketch", plane: { origin: [0, 0, 6], normal: [0, 0, 1], xDir: [1, 0, 0] }, profiles: [{ type: "circle", cx: 10, cy: 0, d: 5 }] },
    { id: "c2", type: "extrude", sketch: "s2", distance: 3, op: "cut" },
  ]);
}

/** Base 30 x 30 x 4 with a pin d 8 standing 12 high. */
export function pinPlate(): Shape3D {
  return build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 30, h: 30 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 4, op: "add" },
    { id: "s2", type: "sketch", plane: { origin: [0, 0, 4], normal: [0, 0, 1], xDir: [1, 0, 0] }, profiles: [{ type: "circle", cx: 0, cy: 0, d: 8 }] },
    { id: "e2", type: "extrude", sketch: "s2", distance: 12, op: "add" },
  ]);
}

export function plainPlate(): Shape3D {
  return build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 40, h: 20 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 5, op: "add" },
  ]);
}

/** Open box 40 x 30 x 20 shelled to `wall` with the top removed. */
export function box(wall = 1.2): Shape3D {
  return build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 40, h: 30 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 20, op: "add" },
    { id: "sh", type: "shell", thickness: wall, openFaces: { onPlane: { normal: "Z", at: 20 } } },
  ]);
}

export interface ArmSpec {
  /** Root to hook crest */
  L: number;
  /** Width */
  b: number;
  /** Thickness */
  t: number;
  /** Hook height */
  H: number;
  leadDeg: number;
  returnDeg: number;
  /** Fillet at the root on both broad faces, 0 for sharp */
  rootFillet?: number;
}

/** Hook profile points in a (s along the beam from the root base level, h above the beam face) plane. */
function hookProfile(a: ArmSpec, base: number): { tipS: number; pts: [number, number][] } {
  const run = a.H / Math.tan(rad(a.leadDeg));
  const back = a.returnDeg >= 90 ? 0 : a.H / Math.tan(rad(a.returnDeg));
  const crest = base + a.L;
  const tipS = crest + run;
  return {
    tipS,
    pts: [
      [tipS, -0.1],
      [tipS, 0],
      [crest, a.H],
      [crest - back, 0],
      [crest - back, -0.1],
    ],
  };
}

/**
 * Protruding hooked arm on a block 30 x 20 x 5: arm x in [-b/2, b/2], y in [0, t], rising along +Z from z = 5.
 * The hook is on the +Y face; its crest is L above the block.
 */
export function hookedArm(a: ArmSpec): Shape3D {
  const { tipS, pts } = hookProfile(a, 5);
  const fs: unknown[] = [
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 30, h: 20 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 5, op: "add" },
    { id: "s2", type: "sketch", plane: { origin: [0, 0, 5], normal: [0, 0, 1], xDir: [1, 0, 0] }, profiles: [{ type: "rect", cx: 0, cy: a.t / 2, w: a.b, h: a.t }] },
    { id: "e2", type: "extrude", sketch: "s2", distance: tipS - 5, op: "add" },
    // YZ plane: sketch x = +Y, sketch y = +Z
    { id: "s3", type: "sketch", plane: { base: "YZ" }, profiles: [{ type: "polygon", points: pts.map(([s, h]) => [a.t + h, s]) }] },
    { id: "e3", type: "extrude", sketch: "s3", distance: a.b, op: "add", direction: "symmetric" },
  ];
  if (a.rootFillet) fs.push({ id: "f1", type: "fillet", radius: a.rootFillet, edges: { parallelTo: "X", near: [[0, 0, 5], [0, a.t, 5]] } });
  return build(fs);
}

/**
 * U-slot tab cut in a flat wall 40 x 30 x T (z in [0, T]): tongue x in [-b/2, b/2] from y = -10 (root) toward +Y,
 * slot gap 1 mm, hook on the top face with its crest L from the root.
 */
export function uSlotTab(a: ArmSpec & { gap?: number }): Shape3D {
  const g = a.gap ?? 1;
  const y0 = -10;
  const { tipS, pts } = hookProfile(a, y0);
  const hb = a.b / 2;
  return build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 40, h: 30 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: a.t, op: "add" },
    {
      id: "s2",
      type: "sketch",
      plane: { origin: [0, 0, a.t], normal: [0, 0, 1], xDir: [1, 0, 0] },
      profiles: [
        { type: "polygon", points: [[-hb - g, y0], [-hb, y0], [-hb, tipS], [hb, tipS], [hb, y0], [hb + g, y0], [hb + g, tipS + g], [-hb - g, tipS + g]] },
      ],
    },
    { id: "c2", type: "extrude", sketch: "s2", distance: 1, op: "cut", throughAll: true },
    { id: "s3", type: "sketch", plane: { base: "YZ" }, profiles: [{ type: "polygon", points: pts.map(([s, h]) => [s, a.t + h]) }] },
    { id: "e3", type: "extrude", sketch: "s3", distance: a.b, op: "add", direction: "symmetric" },
  ]);
}

/** Plate with a grid of small holes, for timing on a large mesh. */
export function perforatedPlate(n = 12): Shape3D {
  const holes = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) holes.push({ type: "circle", cx: -55 + (110 * i) / (n - 1), cy: -55 + (110 * j) / (n - 1), d: 4 });
  return build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 120, h: 120 }, ...holes] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 3, op: "add" },
  ]);
}

/** Hooked arm like hookedArm, but tapered on the back (-Y) face from t at the root to tCrest at the hook crest. */
export function taperedArm(a: ArmSpec, tCrest: number): Shape3D {
  const { tipS, pts } = hookProfile(a, 5);
  const slope = (a.t - tCrest) / a.L;
  const tEnd = a.t - slope * (tipS - 5);
  return build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 30, h: 20 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 5, op: "add" },
    { id: "s2", type: "sketch", plane: { base: "YZ" }, profiles: [{ type: "polygon", points: [[0, 4.9], [a.t, 4.9], [a.t, tipS], [a.t - tEnd, tipS], [0, 5]] }] },
    { id: "e2", type: "extrude", sketch: "s2", distance: a.b, op: "add", direction: "symmetric" },
    { id: "s3", type: "sketch", plane: { base: "YZ" }, profiles: [{ type: "polygon", points: pts.map(([s, h]) => [a.t + h, s]) }] },
    { id: "e3", type: "extrude", sketch: "s3", distance: a.b, op: "add", direction: "symmetric" },
  ]);
}

/** Negative cases: plate with a through slot, an L bracket, and a plate with a free-standing rib. */
export function slotPlate(): Shape3D {
  return build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 40, h: 30 }, { type: "rect", cx: 0, cy: 0, w: 20, h: 3 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 2, op: "add" },
  ]);
}

export function lBracket(): Shape3D {
  return build([
    { id: "s1", type: "sketch", plane: { base: "XZ" }, profiles: [{ type: "polygon", points: [[0, 0], [30, 0], [30, 2], [2, 2], [2, 25], [0, 25]] }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 20, op: "add" },
  ]);
}

export function ribPlate(): Shape3D {
  return build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 60, h: 40 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 3, op: "add" },
    { id: "s2", type: "sketch", plane: { origin: [0, 0, 3], normal: [0, 0, 1], xDir: [1, 0, 0] }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 30, h: 1.5 }] },
    { id: "e2", type: "extrude", sketch: "s2", distance: 10, op: "add" },
  ]);
}

// ---------------------------------------------------------------------------
// Package 25 fixtures: bosses, same-part pairs, ribs, inside corners, voids, and direction cases.

/** pinPlate with a blind hole d 3, 8 deep, from the top of the pin: a boss OD 8, wall 2.5, height 12. */
export function bossPlate(): Shape3D {
  return build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 30, h: 30 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 4, op: "add" },
    { id: "s2", type: "sketch", plane: { origin: [0, 0, 4], normal: [0, 0, 1], xDir: [1, 0, 0] }, profiles: [{ type: "circle", cx: 0, cy: 0, d: 8 }] },
    { id: "e2", type: "extrude", sketch: "s2", distance: 12, op: "add" },
    { id: "s3", type: "sketch", plane: { origin: [0, 0, 16], normal: [0, 0, 1], xDir: [1, 0, 0] }, profiles: [{ type: "circle", cx: 0, cy: 0, d: 3 }] },
    { id: "c3", type: "extrude", sketch: "s3", distance: 8, op: "cut" },
  ]);
}

/** Print-in-place joint: plate 30 x 30 x 6 with a through hole d 6.5, and a separate pin d 6 from z = -2 to 8 in it. */
export function pinInHole(): Shape3D {
  const plate = build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 30, h: 30 }, { type: "circle", cx: 0, cy: 0, d: 6.5 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 6, op: "add" },
  ]);
  return makeCompound([plate, makeCylinder(3, 10, [0, 0, -2], [0, 0, 1])]) as Shape3D;
}

/** Plate 60 x 40 x 3 with two ribs 30 x 1.5 x 10 at y = -4 and y = 4. */
export function twoRibPlate(): Shape3D {
  return build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 0, w: 60, h: 40 }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 3, op: "add" },
    {
      id: "s2",
      type: "sketch",
      plane: { origin: [0, 0, 3], normal: [0, 0, 1], xDir: [1, 0, 0] },
      profiles: [{ type: "rect", cx: 0, cy: -4, w: 30, h: 1.5 }, { type: "rect", cx: 0, cy: 4, w: 30, h: 1.5 }],
    },
    { id: "e2", type: "extrude", sketch: "s2", distance: 10, op: "add" },
  ]);
}

/** lBracket with its inside corner filleted to r. */
export function filletedBracket(r = 1): Shape3D {
  return build([
    { id: "s1", type: "sketch", plane: { base: "XZ" }, profiles: [{ type: "polygon", points: [[0, 0], [30, 0], [30, 2], [2, 2], [2, 25], [0, 25]] }] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 20, op: "add" },
    { id: "f1", type: "fillet", radius: r, edges: { parallelTo: "Y", near: [[2, 0, 2]] } },
  ]);
}

/** Block 30 x 30 x 20 with a closed cavity 10 x 10 x 8 centred at (0, 0, 10): volume 800. */
export function voidBlock(): Shape3D {
  return makeBox([-15, -15, 0], [15, 15, 20]).cut(makeBox([-5, -5, 6], [5, 5, 14]));
}

/** Block 40 x 30 at the base, 20 high, every side drafted `draftDeg` inward toward +Z (a loft). */
export function draftedBlock(draftDeg = 1.5): Shape3D {
  const shrink = 2 * 20 * Math.tan(rad(draftDeg));
  const bottom = drawRectangle(40, 30).sketchOnPlane("XY", 0) as Sketch;
  const top = drawRectangle(40 - shrink, 30 - shrink).sketchOnPlane("XY", 20) as Sketch;
  return bottom.loftWith(top, { ruled: true });
}

/** hookedArm with a window through the block under the hook, so a mould core can form the return face. */
export function hookedArmWindow(a: ArmSpec): Shape3D {
  return hookedArm(a).cut(makeBox([-a.b / 2 - 1, a.t, -1], [a.b / 2 + 1, a.t + a.H + 1, 6]));
}

/** Column 10 x 16 x 20 carrying a slab 40 x 16 x 3 that runs 30 mm out to +X: an unsupported ceiling 30 x 16. */
export function ledge(): Shape3D {
  return makeBox([0, -8, 0], [10, 8, 20]).fuse(makeBox([0, -8, 20], [40, 8, 23]));
}

/** Two posts 4 x 8 x 10 with a slab across them: a ceiling 8 x 8 between supports. */
export function bridge(): Shape3D {
  return makeBox([-8, -4, 0], [-4, 4, 10]).fuse(makeBox([4, -4, 0], [8, 4, 10])).fuse(makeBox([-8, -4, 10], [8, 4, 13]));
}
