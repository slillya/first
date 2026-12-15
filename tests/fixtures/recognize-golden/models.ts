// Models for the recognizer golden dump and the scale study.
// Kernel fixtures from ../parts.ts (B-rep mesh and STL), and three generated families with a size parameter:
// (a) a mechanical part (plate with a grid of holes, bosses, ribs and a snap tab) tessellated finer and finer,
// (b) a smooth torus where almost every triangle has its own normal,
// (c) many small disjoint bodies (boxes and pins), plus a soup of disjoint single triangles.
import { createHash } from "node:crypto";
import type { Shape3D } from "replicad";
import type { RecognizeOptions } from "../../../src/review/recognize";
import { parseSTL } from "../../../src/review/mesh/segment";
import type { ReviewMesh } from "../../../src/review/types";
import * as F from "../parts";

/** Recognizer input: a kernel mesh with exact faces, or a triangle soup that goes through segmentMesh first. */
export type ModelInput = { kind: "brep"; mesh: ReviewMesh } | { kind: "soup"; positions: Float32Array; indices: Uint32Array };

export interface GoldenCase {
  name: string;
  make: () => Promise<ModelInput>;
  options?: RecognizeOptions;
}

export const triangleCount = (m: ModelInput) => (m.kind === "brep" ? m.mesh.indices.length : m.indices.length) / 3;

/** Hash of the input, so a change in a generator is told apart from a change in the recognizer. */
export function inputHash(m: ModelInput): string {
  const h = createHash("sha256");
  const add = (a: ArrayBufferView) => h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  if (m.kind === "brep") {
    add(m.mesh.positions);
    add(m.mesh.indices);
    h.update(JSON.stringify(m.mesh.faceGroups));
    h.update(JSON.stringify(m.mesh.faceKinds ?? null));
  } else {
    add(m.positions);
    add(m.indices);
  }
  return h.digest("hex").slice(0, 16);
}

// ---------------------------------------------------------------------------
// Kernel fixtures

const brep = (shape: () => Shape3D, tolerance?: number) => async (): Promise<ModelInput> => ({ kind: "brep", mesh: stableIds(F.meshOfShape(shape(), tolerance)) });

/**
 * The kernel's face ids are hash codes that differ from run to run (and with what was built before), so the
 * same model would give a different dump in another order or alone. Faces are numbered 1, 2, ... in mesh order
 * instead; the geometry and the grouping are the kernel's, unchanged.
 */
export function stableIds(m: ReviewMesh): ReviewMesh {
  const map = new Map<number, number>();
  for (const g of m.faceGroups) if (!map.has(g.faceId)) map.set(g.faceId, map.size + 1);
  const faceGroups = m.faceGroups.map((g) => ({ ...g, faceId: map.get(g.faceId)! }));
  let faceKinds = m.faceKinds;
  if (faceKinds) {
    const k: NonNullable<ReviewMesh["faceKinds"]> = {};
    for (const [id, v] of Object.entries(faceKinds)) if (map.has(Number(id))) k[map.get(Number(id))!] = v;
    faceKinds = k;
  }
  return { ...m, faceGroups, faceKinds };
}
const stl = (shape: () => Shape3D, tolerance = 0.02, angularTolerance = 0.15) => async (): Promise<ModelInput> => {
  const bytes = await shape().blobSTL({ tolerance, angularTolerance }).arrayBuffer();
  const { positions, indices } = parseSTL(bytes);
  return { kind: "soup", positions, indices };
};

const arm: F.ArmSpec = { L: 12, b: 8, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 };
const fixtures: [string, () => Shape3D][] = [
  ["plate-with-holes", () => F.plateWithHoles()],
  ["pin-plate", () => F.pinPlate()],
  ["plain-plate", () => F.plainPlate()],
  ["box-1.2", () => F.box(1.2)],
  ["box-1.0", () => F.box(1.0)],
  ["box-0.6", () => F.box(0.6)],
  ["hooked-arm", () => F.hookedArm(arm)],
  ["hooked-arm-fillet-r45", () => F.hookedArm({ ...arm, returnDeg: 45, rootFillet: 0.75 })],
  ["hooked-arm-fillet-r70", () => F.hookedArm({ ...arm, returnDeg: 70, rootFillet: 0.75 })],
  ["hooked-arm-L16", () => F.hookedArm({ ...arm, L: 16 })],
  ["hooked-arm-L16-fillet", () => F.hookedArm({ ...arm, L: 16, rootFillet: 0.75 })],
  ["hooked-arm-lead50", () => F.hookedArm({ ...arm, leadDeg: 50 })],
  ["hooked-arm-small", () => F.hookedArm({ L: 8, b: 6, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 })],
  ["hooked-arm-small-lead50", () => F.hookedArm({ L: 8, b: 6, t: 1.5, H: 1.2, leadDeg: 50, returnDeg: 90 })],
  ["tapered-arm", () => F.taperedArm({ ...arm, t: 2 }, 1)],
  ["rotated-arm", () => F.hookedArm(arm).rotate(30, [0, 0, 0], [1, 1, 0]).rotate(17, [3, 0, 0], [0, 0, 1])],
  ["u-slot-tab-a", () => F.uSlotTab({ L: 14, b: 8, t: 2, H: 1.2, leadDeg: 30, returnDeg: 45 })],
  ["u-slot-tab-b", () => F.uSlotTab({ L: 10, b: 6, t: 1.5, H: 1.0, leadDeg: 35, returnDeg: 90 })],
  ["slot-plate", () => F.slotPlate()],
  ["l-bracket", () => F.lBracket()],
  ["rib-plate", () => F.ribPlate()],
  ["boss-plate", () => F.bossPlate()],
  ["pin-in-hole", () => F.pinInHole()],
  ["two-rib-plate", () => F.twoRibPlate()],
  ["filleted-bracket-1", () => F.filletedBracket(1)],
  ["filleted-bracket-0.5", () => F.filletedBracket(0.5)],
  ["void-block", () => F.voidBlock()],
  ["drafted-block-1.5", () => F.draftedBlock(1.5)],
  ["drafted-block-1", () => F.draftedBlock(1)],
  ["hooked-arm-window", () => F.hookedArmWindow(arm)],
  ["ledge", () => F.ledge()],
  ["bridge", () => F.bridge()],
  ["perforated-plate-3", () => F.perforatedPlate(3)],
];

// ---------------------------------------------------------------------------
// Family (a): mechanical part

/**
 * Plate 130 x 150 x 3 with a g x g grid of through holes d 4, two bosses (OD 8, hole d 3, 8 deep, 10 high),
 * two ribs 30 x 1.5 x 8 and a hooked snap arm (L 12, b 8, t 1.5) standing on the top face.
 */
export function mechanicalPart(g = 8): Shape3D {
  const holes = [];
  for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) holes.push({ type: "circle", cx: -55 + (110 * i) / Math.max(1, g - 1), cy: -60 + (100 * j) / Math.max(1, g - 1), d: 4 });
  const top = { origin: [0, 0, 3], normal: [0, 0, 1], xDir: [1, 0, 0] };
  // Arm on the top face at y in [62, 63.5], rising along +Z, hook on the +Y side, crest 12 above the plate.
  const a = arm, y0 = 62, z0 = 3;
  const run = a.H / Math.tan((a.leadDeg * Math.PI) / 180);
  const crest = z0 + a.L, tipS = crest + run;
  const hook: [number, number][] = [[tipS, -0.1], [tipS, 0], [crest, a.H], [crest, 0], [crest, -0.1]];
  return F.build([
    { id: "s1", type: "sketch", plane: { base: "XY" }, profiles: [{ type: "rect", cx: 0, cy: 5, w: 130, h: 150 }, ...holes] },
    { id: "e1", type: "extrude", sketch: "s1", distance: 3, op: "add" },
    { id: "s2", type: "sketch", plane: top, profiles: [{ type: "circle", cx: -50, cy: 70, d: 8 }, { type: "circle", cx: 50, cy: 70, d: 8 }] },
    { id: "e2", type: "extrude", sketch: "s2", distance: 10, op: "add" },
    { id: "s3", type: "sketch", plane: { origin: [0, 0, 13], normal: [0, 0, 1], xDir: [1, 0, 0] }, profiles: [{ type: "circle", cx: -50, cy: 70, d: 3 }, { type: "circle", cx: 50, cy: 70, d: 3 }] },
    { id: "c3", type: "extrude", sketch: "s3", distance: 8, op: "cut" },
    { id: "s4", type: "sketch", plane: top, profiles: [{ type: "rect", cx: -25, cy: 70, w: 30, h: 1.5 }, { type: "rect", cx: 25, cy: 70, w: 30, h: 1.5 }] },
    { id: "e4", type: "extrude", sketch: "s4", distance: 8, op: "add" },
    { id: "s5", type: "sketch", plane: top, profiles: [{ type: "rect", cx: 0, cy: y0 + a.t / 2, w: a.b, h: a.t }] },
    { id: "e5", type: "extrude", sketch: "s5", distance: tipS - z0, op: "add" },
    { id: "s6", type: "sketch", plane: { base: "YZ" }, profiles: [{ type: "polygon", points: hook.map(([s, h]) => [y0 + a.t + h, s]) }] },
    { id: "e6", type: "extrude", sketch: "s6", distance: a.b, op: "add", direction: "symmetric" },
  ]);
}

// A fresh shape every time: the kernel keeps a shape's tessellation, so meshing a shared shape would depend on
// what was meshed before (and on the order the cases run in).
const mech = (g: number) => mechanicalPart(g);

/** Family (a) as an STL soup, tessellated with chord tolerance `tol`. */
export async function mechanicalSoup(tol: number, g = 8): Promise<ModelInput> {
  return stl(() => mech(g), tol, 0.5)();
}

// ---------------------------------------------------------------------------
// Family (b): smooth torus

/** Torus R 30, r 10 about Z, nu x nv quads, two triangles each; returned as an STL-like soup. */
export function torusSoup(nu: number, nv: number): ModelInput {
  const R = 30, r = 10;
  const P = (i: number, j: number): [number, number, number] => {
    const u = (2 * Math.PI * i) / nu, v = (2 * Math.PI * j) / nv;
    return [(R + r * Math.cos(v)) * Math.cos(u), (R + r * Math.cos(v)) * Math.sin(u), r * Math.sin(v)];
  };
  const out = new Float32Array(nu * nv * 18);
  let k = 0;
  const put = (p: [number, number, number]) => {
    out[k++] = p[0];
    out[k++] = p[1];
    out[k++] = p[2];
  };
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
      put(a), put(b), put(c);
      put(a), put(c), put(d);
    }
  return soup(out);
}

/** Torus with about n triangles (aspect of the grid follows R / r). */
export function torusOfSize(n: number): ModelInput {
  const nv = Math.max(6, Math.round(Math.sqrt(n / 2 / 3)));
  const nu = Math.max(6, Math.round(n / 2 / nv));
  return torusSoup(nu, nv);
}

// ---------------------------------------------------------------------------
// Family (c): many small disjoint bodies

/** count bodies on a grid, alternating a box 4 x 3 x 2 (12 triangles) and a pin d 3, 5 high, 32 sides (128 triangles). */
export function disjointBodies(count: number): ModelInput {
  const side = Math.ceil(Math.sqrt(count));
  const pos: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => pos.push(...a, ...b, ...c);
  for (let i = 0; i < count; i++) {
    const x0 = (i % side) * 8, y0 = Math.floor(i / side) * 8;
    if (i % 2 === 0) {
      const [X, Y, Z] = [4, 3, 2];
      const v = (a: number, b: number, c: number) => [x0 + a * X, y0 + b * Y, c * Z];
      // Outward winding on the six faces.
      const quads = [
        [v(0, 0, 0), v(0, 1, 0), v(1, 1, 0), v(1, 0, 0)],
        [v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)],
        [v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1)],
        [v(0, 1, 0), v(0, 1, 1), v(1, 1, 1), v(1, 1, 0)],
        [v(0, 0, 0), v(0, 0, 1), v(0, 1, 1), v(0, 1, 0)],
        [v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1)],
      ];
      for (const [a, b, c, d] of quads) tri(a, b, c), tri(a, c, d);
    } else {
      const S = 32, r = 1.5, h = 5, cx = x0 + 2, cy = y0 + 1.5;
      const ring = (k: number, z: number) => [cx + r * Math.cos((2 * Math.PI * k) / S), cy + r * Math.sin((2 * Math.PI * k) / S), z];
      for (let k = 0; k < S; k++) {
        tri(ring(k, 0), ring(k + 1, 0), ring(k + 1, h));
        tri(ring(k, 0), ring(k + 1, h), ring(k, h));
        tri([cx, cy, h], ring(k, h), ring(k + 1, h));
        tri([cx, cy, 0], ring(k + 1, 0), ring(k, 0));
      }
    }
  }
  return soup(Float32Array.from(pos));
}

/** Bodies of family (c) for about n triangles. */
export const disjointOfSize = (n: number) => disjointBodies(Math.max(2, Math.round(n / 70)));

/** count single triangles, unconnected, scattered in a 100 mm cube (deterministic). */
export function disjointTriangles(count: number): ModelInput {
  let s = 987654321;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const out = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) {
    const c = [rand() * 100, rand() * 100, rand() * 100];
    for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) out[9 * i + 3 * k + a] = c[a] + (rand() - 0.5) * 4;
  }
  return soup(out);
}

function soup(positions: Float32Array): ModelInput {
  const indices = new Uint32Array(positions.length / 3);
  for (let i = 0; i < indices.length; i++) indices[i] = i;
  return { kind: "soup", positions, indices };
}

// ---------------------------------------------------------------------------
// The golden set

export function goldenCases(): GoldenCase[] {
  const cases: GoldenCase[] = [];
  for (const [name, shape] of fixtures) {
    cases.push({ name: `${name}.brep`, make: brep(shape) });
    cases.push({ name: `${name}.stl`, make: stl(shape) });
  }
  // Option variants used by the tests.
  cases.push({ name: "drafted-block-1.5.brep.pull-x", make: brep(() => F.draftedBlock(1.5)), options: { pullDirection: [2, 0, 0] } });
  cases.push({ name: "pin-plate.brep.build-x", make: brep(() => F.pinPlate()), options: { buildDirection: [1, 0, 0] } });
  cases.push({ name: "plate-with-holes.brep.pull-x", make: brep(() => F.plateWithHoles()), options: { pullDirection: [1, 0, 0] } });
  cases.push({ name: "hooked-arm-window.brep.no-pull", make: brep(() => F.hookedArmWindow(arm)), options: { pullDirection: null } });
  cases.push({ name: "hooked-arm-small.stl.ingest", make: stl(() => F.hookedArm({ L: 8, b: 6, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 })), options: { pullDirection: null, buildDirection: null } });
  cases.push({ name: "perforated-plate-14.brep.fine", make: brep(() => F.perforatedPlate(14), 0.002), options: { pullDirection: null, buildDirection: null } });
  // Generated models at sizes the old code still finishes.
  const ingest: RecognizeOptions = { pullDirection: null, buildDirection: null };
  for (const tol of [0.05, 0.02, 0.01, 0.005]) cases.push({ name: `gen-a-mechanical-tol${tol}.stl`, make: () => mechanicalSoup(tol), options: ingest });
  cases.push({ name: "gen-a-mechanical-g4.stl.default-dirs", make: () => mechanicalSoup(0.02, 4) });
  cases.push({ name: "gen-a-mechanical-g8.brep", make: brep(() => mech(8), 0.01), options: ingest });
  for (const n of [2_000, 5_000, 10_000, 20_000]) cases.push({ name: `gen-b-torus-${n}.stl`, make: async () => torusOfSize(n), options: ingest });
  cases.push({ name: "gen-b-torus-coarse.stl.default-dirs", make: async () => torusSoup(24, 12) });
  for (const n of [30, 80, 150]) cases.push({ name: `gen-c-bodies-${n}.stl`, make: async () => disjointBodies(n), options: ingest });
  cases.push({ name: "gen-c-bodies-20.stl.default-dirs", make: async () => disjointBodies(20) });
  for (const n of [200, 600, 1_200]) cases.push({ name: `gen-c-triangles-${n}.stl`, make: async () => disjointTriangles(n), options: ingest });
  return cases;
}
