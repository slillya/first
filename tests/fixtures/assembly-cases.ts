// Hand cases for the assembly analysis, round 2 (review rulings RA1 to RA12), built with the kernel from stated
// dimensions so the answers are known by hand. Call initKernel() (./parts) first. Lengths in mm; axis +Z unless stated.
import { draw, drawCircle, makeBox, makeCompound, makeCylinder, makeSphere, type Shape3D } from "replicad";
import type { AssemblyPart } from "../../src/assembly/analysis";

export type V3 = [number, number, number];
export const cyl = (r: number, z0: number, h: number, at: V3 = [0, 0, 0], dir: V3 = [0, 0, 1]): Shape3D =>
  makeCylinder(r, h, [at[0] + dir[0] * z0, at[1] + dir[1] * z0, at[2] + dir[2] * z0], dir) as Shape3D;
export const box = (a: V3, b: V3): Shape3D => makeBox(a, b) as Shape3D;
export const ball = (r: number, c: V3 = [0, 0, 0]): Shape3D => (makeSphere(r) as Shape3D).translate(c);
export const fuseAll = (s: Shape3D[]) => s.slice(1).reduce((acc, x) => acc.fuse(x), s[0]);
const part = (shape: Shape3D, name: string): AssemblyPart => ({ shape, name });

/** Solid of revolution about +Z from a closed polyline of (radius, z) points. */
export function revolved(pts: [number, number][]): Shape3D {
  let d = draw(pts[0]);
  for (const p of pts.slice(1)) d = d.lineTo(p);
  return (d.close().sketchOnPlane("XZ") as unknown as { revolve(a: V3, o: { origin: V3 }): Shape3D }).revolve([0, 0, 1], { origin: [0, 0, 0] });
}

/** Ring of round section: tube radius r about a circle of radius R in the plane z. */
export function ring(R: number, r: number, z: number): Shape3D {
  return (drawCircle(r).translate([R, z]).sketchOnPlane("XZ") as unknown as { revolve(a: V3, o: { origin: V3 }): Shape3D }).revolve([0, 0, 1], { origin: [0, 0, 0] });
}

/** A flat bar between pin centres p and q in the XY plane, width w, ends extended by e, from z0 to z1. */
export function bar(p: [number, number], q: [number, number], z0: number, z1: number, w = 10, e = 6): Shape3D {
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
  const deg = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
  return box([-e, -w / 2, z0], [L + e, w / 2, z1]).rotate(deg, [0, 0, 0], [0, 0, 1]).translate([p[0], p[1], 0]);
}

// ---------------------------------------------------------------------------------------------------------
// Clevis: a fork with two lugs, a tongue between them, a headed pin

export const CLEVIS = { lug: 8, gap: 10, bore: 8.1, pin: 8, head: 6, headH: 3 };

/** Lugs at z 0..8 and 18..26; the tongue from zt0 to zt1 between them; the pin from z -2 to 26 with its head on the top lug. */
export function clevis(opts: { bore?: number; pin?: number; zt?: [number, number] } = {}): AssemblyPart[] {
  const C = CLEVIS;
  const bore = opts.bore ?? C.bore, pin = opts.pin ?? C.pin;
  const [zt0, zt1] = opts.zt ?? [8.2, 17.8];
  const top = 2 * C.lug + C.gap;
  const fork = fuseAll([box([-20, -12, 0], [12, 12, C.lug]), box([-20, -12, C.lug + C.gap], [12, 12, top]), box([-30, -12, 0], [-20, 12, top])]).cut(cyl(bore / 2, -1, top + 2));
  const tongue = box([-9, -12, zt0], [40, 12, zt1]).cut(cyl(bore / 2, zt0 - 1, zt1 - zt0 + 2));
  const p = cyl(pin / 2, -2, top + 2).fuse(cyl(C.head, top, C.headH));
  return [part(fork, "fork"), part(tongue, "tongue"), part(p, "pin")];
}

// ---------------------------------------------------------------------------------------------------------
// Slider in a slot: slot 12 wide with its floor at z 8; slider 20 long

export function slider(width: number): AssemblyPart[] {
  const base = box([0, -20, 0], [80, 20, 16]).cut(box([-1, -6, 8], [81, 6, 17]));
  return [part(base, "base"), part(box([30, -width / 2, 8], [50, width / 2, 20]), "slider")];
}

// ---------------------------------------------------------------------------------------------------------
// Planar linkages: every joint is a boss (r 3.95) of the lower part in a bore (r 4) of the upper part, 4 mm layers

export const LINK = { boss: 3.95, bore: 4, layer: 4, pedestal: 7 };

type P2 = [number, number];
interface Link {
  name: string;
  /** pin centres along the bar (first and last are its ends) */
  pts: P2[];
  layer: number;
}

/**
 * Ground bar(s) at layer 0 through its pivots; each link a bar at its layer. A joint between two parts at a point:
 * the part on the lower layer carries a boss up into the bore of the part on the upper layer; a ground pivot under a
 * link above layer 1 stands on a pedestal (r 7) up to that link's bottom.
 */
export function linkage(ground: P2[], links: Link[], extra: Shape3D[] = []): AssemblyPart[] {
  const L = LINK;
  const z = (layer: number): [number, number] => [layer * L.layer, (layer + 1) * L.layer];
  const parts: { name: string; layer: number; pts: P2[]; shape: Shape3D }[] = [];
  const g: Shape3D[] = [...extra];
  for (let i = 0; i + 1 < ground.length; i++) g.push(bar(ground[i], ground[i + 1], 0, L.layer));
  parts.push({ name: "ground", layer: 0, pts: ground, shape: fuseAll(g) });
  for (const k of links) parts.push({ name: k.name, layer: k.layer, pts: k.pts, shape: bar(k.pts[0], k.pts[k.pts.length - 1], ...z(k.layer)) });
  const same = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;
  // joints: every point shared by two parts
  for (let i = 0; i < parts.length; i++)
    for (let j = 0; j < parts.length; j++) {
      const lo = parts[i], hi = parts[j];
      if (lo.layer >= hi.layer) continue;
      for (const p of lo.pts) {
        if (!hi.pts.some((q) => same(p, q))) continue;
        const [b0] = z(hi.layer);
        const top = z(lo.layer)[1];
        if (b0 > top) lo.shape = lo.shape.fuse(cyl(L.pedestal, top, b0 - top, [p[0], p[1], 0]));
        lo.shape = lo.shape.fuse(cyl(L.boss, b0, L.layer, [p[0], p[1], 0]));
        hi.shape = hi.shape.cut(cyl(L.bore, b0 - 1, L.layer + 2, [p[0], p[1], 0]));
      }
    }
  return parts.map((p) => part(p.shape, p.name));
}

export const fourBar = () => linkage([[0, 0], [48, 0]], [
  { name: "crank", pts: [[0, 0], [6, 20]], layer: 1 },
  { name: "rocker", pts: [[48, 0], [44, 26]], layer: 1 },
  { name: "coupler", pts: [[6, 20], [44, 26]], layer: 2 },
]);
export const parallelogram = () => linkage([[0, 0], [48, 0]], [
  { name: "crank", pts: [[0, 0], [0, 20]], layer: 1 },
  { name: "rocker", pts: [[48, 0], [48, 20]], layer: 1 },
  { name: "coupler", pts: [[0, 20], [48, 20]], layer: 2 },
]);
export const doubleParallelogram = () => linkage([[0, 0], [24, 0], [48, 0]], [
  { name: "rocker 1", pts: [[0, 0], [0, 20]], layer: 1 },
  { name: "rocker 2", pts: [[24, 0], [24, 20]], layer: 1 },
  { name: "rocker 3", pts: [[48, 0], [48, 20]], layer: 1 },
  { name: "coupler", pts: [[0, 20], [24, 20], [48, 20]], layer: 2 },
]);
export const triangle = (apex: P2) => linkage([[0, 0], [48, 0]], [
  { name: "link 1", pts: [[0, 0], apex], layer: 1 },
  { name: "link 2", pts: [[48, 0], apex], layer: 2 },
]);
export const fiveBar = () => linkage([[0, 0], [60, 0]], [
  { name: "link 1", pts: [[0, 0], [10, 22]], layer: 1 },
  { name: "link 2", pts: [[10, 22], [32, 30]], layer: 2 },
  { name: "link 4", pts: [[60, 0], [52, 18]], layer: 1 },
  { name: "link 3", pts: [[52, 18], [32, 30]], layer: 3 },
]);

// ---------------------------------------------------------------------------------------------------------
// Singular poses (ruling A2)

const rot2 = (deg: number, r: number): P2 => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
/** Of the two points at distance b from A and c from C, the one nearer to `near`. */
function circles(A: P2, b: number, C: P2, c: number, near: P2): P2 {
  const dx = C[0] - A[0], dy = C[1] - A[1], d = Math.hypot(dx, dy);
  const x = (b * b - c * c + d * d) / (2 * d), h = Math.sqrt(Math.max(0, b * b - x * x));
  const ex = dx / d, ey = dy / d;
  const p: P2[] = [[A[0] + x * ex - h * ey, A[1] + x * ey + h * ex], [A[0] + x * ex + h * ey, A[1] + x * ey - h * ex]];
  return Math.hypot(p[0][0] - near[0], p[0][1] - near[1]) <= Math.hypot(p[1][0] - near[0], p[1][1] - near[1]) ? p[0] : p[1];
}

/**
 * Four-bar at a dead centre and off it: ground pivots O (0, 0) and C (47.3, 0); crank 17.5, coupler 35.5. At the dead
 * centre crank and coupler lie in line along the 3-4-5 direction (0.6, 0.8): B = 53 (0.6, 0.8) = (31.8, 42.4),
 * A = 17.5 (0.6, 0.8) = (10.5, 14), rocker C B = hypot(15.5, 42.4). `off` turns the crank back from there (degrees).
 */
export const DEAD = { O: [0, 0] as P2, C: [47.3, 0] as P2, crank: 17.5, coupler: 35.5, dir: (Math.atan2(0.8, 0.6) * 180) / Math.PI };
export function fourBarAt(off: number): AssemblyPart[] {
  const D = DEAD;
  const B0: P2 = [53 * 0.6, 53 * 0.8];
  const rocker = Math.hypot(B0[0] - D.C[0], B0[1]);
  const A = rot2(D.dir - off, D.crank);
  const B = off === 0 ? B0 : circles(A, D.coupler, D.C, rocker, B0);
  return linkage([D.O, D.C], [
    { name: "crank", pts: [D.O, A], layer: 1 },
    { name: "rocker", pts: [D.C, B], layer: 1 },
    { name: "coupler", pts: [A, B], layer: 2 },
  ]);
}

/**
 * In-line slider-crank: crank 17.5 about O (0, 0) at layer 1, rod 52.3 at layer 2, a slider 16 x 10.6 at layer 1 on the
 * base plate between two rails 0.05 off its sides (a width fit read as a guide), its boss at B up into the rod. At the
 * dead centre the crank points along +x: A = (17.5, 0), B = (69.8, 0). `off` turns the crank (degrees).
 */
export function sliderCrankAt(off: number): AssemblyPart[] {
  const a = 17.5, b = 52.3, w = 10.6, g = 0.05, L = LINK;
  const A = rot2(off, a);
  const B: P2 = [A[0] + Math.sqrt(b * b - A[1] * A[1]), 0];
  const z1: [number, number] = [L.layer, 2 * L.layer], z2: [number, number] = [2 * L.layer, 3 * L.layer];
  let ground = box([-12, -14, 0], [100, 14, L.layer]);
  for (const sgn of [1, -1]) ground = ground.fuse(box([45, sgn > 0 ? w / 2 + g : -w / 2 - g - 5, z1[0]], [95, sgn > 0 ? w / 2 + g + 5 : -w / 2 - g, z1[1]]));
  ground = ground.fuse(cyl(L.boss, z1[0], L.layer));
  const crank = bar([0, 0], A, ...z1).cut(cyl(L.bore, z1[0] - 1, L.layer + 2)).fuse(cyl(L.boss, z2[0], L.layer, [A[0], A[1], 0]));
  const rod = bar(A, B, ...z2).cut(cyl(L.bore, z2[0] - 1, L.layer + 2, [A[0], A[1], 0])).cut(cyl(L.bore, z2[0] - 1, L.layer + 2, [B[0], B[1], 0]));
  const slider = box([B[0] - 8, -w / 2, z1[0]], [B[0] + 8, w / 2, z1[1]]).fuse(cyl(L.boss, z2[0], L.layer, [B[0], B[1], 0]));
  return [part(ground, "ground"), part(crank, "crank"), part(rod, "rod"), part(slider, "slider")];
}

/**
 * Toggle clamp held over centre: the four-bar of fourBarAt turned 2.3 degrees past its dead centre, the crank (the
 * handle) against a stop block on a base plate (the stop's face touches the crank's side face from the side it would
 * turn on to go further).
 */
export function toggleClamp(): AssemblyPart[] {
  const D = DEAD, past = 2.3, L = LINK;
  const B0: P2 = [53 * 0.6, 53 * 0.8];
  const rocker = Math.hypot(B0[0] - D.C[0], B0[1]);
  const ang = D.dir + past;
  const A = rot2(ang, D.crank);
  const B = circles(A, D.coupler, D.C, rocker, B0);
  // the stop: a block 6 wide beside the crank's side face (half width 5) on the side of increasing angle, along 4..11 of it
  const n = rot2(ang + 90, 1), u = rot2(ang, 1);
  const off = 5 + 3;
  const p: P2 = [u[0] * 4 + n[0] * off, u[1] * 4 + n[1] * off], q: P2 = [u[0] * 11 + n[0] * off, u[1] * 11 + n[1] * off];
  const stop = bar(p, q, 0, 2 * L.layer, 6, 0);
  const base = box([-14, -14, -L.layer], [62, 52, 0]);
  return linkage([D.O, D.C], [
    { name: "handle", pts: [D.O, A], layer: 1 },
    { name: "arm", pts: [D.C, B], layer: 1 },
    { name: "link", pts: [A, B], layer: 2 },
  ], [stop, base]);
}

/**
 * A square plate 40 x 40 x 6 on a base plate, between four square pegs 4 x 4 set as a pinwheel: each touches one edge
 * of the plate, 11.3 from that edge's middle, on the side where an anticlockwise turn (seen from +z) moves the edge away.
 */
export function pinwheel(): AssemblyPart[] {
  const h = 20, a = 11.3;
  const pegs = [box([h, a - 2, 0], [h + 4, a + 2, 10]), box([-a - 2, h, 0], [-a + 2, h + 4, 10]), box([-h - 4, -a - 2, 0], [-h, -a + 2, 10]), box([a - 2, -h - 4, 0], [a + 2, -h, 10])];
  const base = fuseAll([box([-30, -30, -4], [30, 30, 4]), ...pegs]);
  return [part(base, "base"), part(box([-h, -h, 4], [h, h, 10]), "plate")];
}

// ---------------------------------------------------------------------------------------------------------
// Two dowels and a face: plate A z 0..10 with blind holes from the top (floor at z 4), plate B z 10..20 with blind
// holes from below (ceiling at z 16), dowels r 3 from z 4 to 16 at x = +-25 (captured)

export function dowels(r = 3): AssemblyPart[] {
  const xs = [-25, 25];
  const a = xs.reduce((s, x) => s.cut(cyl(3, 4, 7, [x, 0, 0])), box([-40, -15, 0], [40, 15, 10]));
  const b = xs.reduce((s, x) => s.cut(cyl(3, 9, 7, [x, 0, 0])), box([-40, -15, 10], [40, 15, 20]));
  return [part(a, "plate A"), part(b, "plate B"), ...xs.map((x, i) => part(cyl(r, 4, 12, [x, 0, 0]), `dowel ${i + 1}`))];
}

// ---------------------------------------------------------------------------------------------------------
// Bolt pattern: plates 10 thick with holes d 11 at (+-20, +-20); bolts d 10 with heads d 16; hole 1 of plate B off by `shift` in x

export function boltPattern(shift: number): AssemblyPart[] {
  const C: P2[] = [[20, 20], [-20, 20], [-20, -20], [20, -20]];
  const a = C.reduce((s, c) => s.cut(cyl(5.5, -1, 12, [c[0], c[1], 0])), box([-35, -35, 0], [35, 35, 10]));
  const b = C.reduce((s, c, i) => s.cut(cyl(5.5, -11, 12, [c[0] + (i === 0 ? shift : 0), c[1], 0])), box([-35, -35, -10], [35, 35, 0]));
  return [part(a, "plate A"), part(b, "plate B"), ...C.map((c, i) => part(cyl(5, -14, 24, [c[0], c[1], 0]).fuse(cyl(8, 10, 6, [c[0], c[1], 0])), `bolt ${i + 1}`))];
}

// ---------------------------------------------------------------------------------------------------------
// Rings, ball, cone, key

/** Outer ring bore d 16.2, inner ring outer d 16, inner ring's axis off by e in x. */
export function rings(e: number): AssemblyPart[] {
  return [part(cyl(14, 0, 8).cut(cyl(8.1, -1, 10)), "outer"), part(cyl(8, 0, 8, [e, 0, 0]).cut(cyl(4, -1, 10, [e, 0, 0])), "inner")];
}

/** Ball r 8 at the origin in a block with a spherical cavity r 8; the block's top at z `top` (open above). */
export function socket(top: number, r = 8): AssemblyPart[] {
  return [part(box([-14, -14, -12], [14, 14, top]).cut(ball(8)), "socket"), part(ball(r), "ball")];
}

/** Frustum r 9 at z 0 to r 4 at z 12 in a block with the same conical hole through it. */
export function coneSeat(): AssemblyPart[] {
  const seat = box([-14, -14, 0], [14, 14, 12]).cut(revolved([[0, -1], [9 + 5 / 12, -1], [9, 0], [4, 12], [4 - 5 / 12, 13], [0, 13]]));
  return [part(seat, "seat"), part(revolved([[0, 0], [9, 0], [4, 12], [0, 12]]), "cone")];
}

/** Shaft r 12 with a keyway 8 wide (y 9..12, z 5..35); key 8 x 7 in it; hub bore d 24.06 with a keyway up to y 16.3. */
export function keyed(): AssemblyPart[] {
  const shaft = cyl(12, 0, 40).cut(box([-4, 9, 5], [4, 13, 35]));
  const key = box([-4, 9, 5], [4, 16, 35]);
  const hub = cyl(25, 0, 40).cut(cyl(12.03, -1, 42)).cut(box([-4, 11, -1], [4, 16.3, 41]));
  return [part(shaft, "shaft"), part(key, "key"), part(hub, "hub")];
}

// ---------------------------------------------------------------------------------------------------------
// CAD conventions

/** Screw: shank of diameter d from z -L to 0, head r 1.6 d tall 0.6 d on the block's top; block hole of diameter h, 1.25 L deep. */
export function screwInBlock(d: number, h: number, L: number): AssemblyPart[] {
  const s = 3 * d;
  const block = box([-s, -s, -2 * L], [s, s, 0]).cut(cyl(h / 2, -1.25 * L, 1.25 * L + 1));
  return [part(block, "block"), part(cyl(d / 2, -L, L).fuse(cyl(0.8 * d, 0, 0.6 * d)), "screw")];
}

/** Bush outer d `od` (inner d 14), 20 long, in a housing bore d 20. */
export function bush(od: number): AssemblyPart[] {
  return [part(box([-20, -20, 0], [20, 20, 20]).cut(cyl(10, -1, 22)), "housing"), part(cyl(od / 2, 0, 20).cut(cyl(7, -1, 22)), "bush")];
}

export const ORING = { rod: 12, groove: 9.6, grooveZ: [20, 24] as [number, number], bore: 12.1, R: 10.85, r: 1.4, z: 22 };

/** Rod r 12 with a groove (bottom r 9.6, z 20..24) in a housing bore r 12.1; a ring of round section drawn free in the groove. */
export function oRing(): AssemblyPart[] {
  const O = ORING;
  const rod = cyl(O.rod, 0, 60).cut(cyl(O.rod + 1, O.grooveZ[0], O.grooveZ[1] - O.grooveZ[0]).cut(cyl(O.groove, O.grooveZ[0] - 1, O.grooveZ[1] - O.grooveZ[0] + 2)));
  const housing = cyl(22, 5, 40).cut(cyl(O.bore, 4, 42));
  return [part(housing, "housing"), part(rod, "rod"), part(ring(O.R, O.r, O.z), "o-ring")];
}

/** Two flanges (d 30..80, 8 thick) 1.5 apart with a gasket 2.5 thick (d 36..60) drawn free between them. */
export function gasket(): AssemblyPart[] {
  const disc = (z0: number, h: number, ri: number, ro: number) => cyl(ro, z0, h).cut(cyl(ri, z0 - 1, h + 2));
  return [part(disc(0, 8, 15, 40), "flange 1"), part(disc(9.5, 8, 15, 40), "flange 2"), part(disc(8, 2.5, 18, 30), "gasket")];
}

/** A snap arm drawn undeflected over its catch: overlap 2 x 12 x 1.5. */
export function snapArm(): AssemblyPart[] {
  return [part(box([0, 0, 0], [12, 12, 6]), "catch"), part(box([10, 0, 4.5], [24, 12, 7.5]).fuse(box([22, 0, 4.5], [24, 12, 30])), "snap arm")];
}

// ---------------------------------------------------------------------------------------------------------
// Robustness

export const facePart = (): AssemblyPart => part((box([0, 0, 10], [10, 10, 11]) as unknown as { faces: Shape3D[] }).faces.find((f) => (f as unknown as { geomType: string }).geomType === "PLANE" && (f as unknown as { normalAt(): { z: number } }).normalAt().z < -0.5)!, "a face");
export const compoundPart = (): AssemblyPart => part(makeCompound([box([0, 0, 10], [5, 5, 15]), box([6, 0, 10], [10, 5, 15])]) as unknown as Shape3D, "two solids");

/** A plate with n x n holes d 4 on a 6 mm pitch, on a comb with n x n pins d 4 (size on size), one part each. */
export function pinPlate(n: number): AssemblyPart[] {
  const xs = Array.from({ length: n }, (_, i) => i * 6);
  const plate = xs.reduce((s, x) => xs.reduce((t, y) => t.cut(cyl(2, -1, 12, [x, y, 0])), s), box([-4, -4, 0], [6 * n, 6 * n, 10]));
  const comb = box([-4, -4, -5], [6 * n, 6 * n, 0]).fuse(makeCompound(xs.flatMap((x) => xs.map((y) => cyl(2, 0, 10, [x, y, 0])))) as unknown as Shape3D);
  return [part(plate, "plate"), part(comb, "comb")];
}
