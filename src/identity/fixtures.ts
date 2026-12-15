// Parametric solids built by construction for the identity tests and timings.
// Each fixture records its family, its parameters and whether it has a mirror
// plane, so the truth of every comparison is known from how it was made.
// Kernel-specific (replicad); the caller must have called setOC() first.
import { makeBox, makeCylinder, makeSphere, type Shape3D } from "replicad";
import { rng } from "./hash";

export type Family =
  | "plate" | "lbracket" | "ubracket" | "shaft" | "flange" | "flange-extra" | "block"
  | "boss" | "slot" | "cube" | "cube-hole" | "sphere" | "sphere-hole";

export const FAMILIES: Family[] = [
  "plate", "lbracket", "ubracket", "shaft", "flange", "flange-extra", "block", "boss", "slot", "cube", "cube-hole", "sphere", "sphere-hole",
];

export interface Hole {
  x: number;
  y: number;
  d: number;
}

/** Parameters of every family in one flat record (only the family's own fields are set). */
export interface Params {
  [k: string]: number | number[] | Hole[] | undefined;
}

export interface Fixture {
  id: string;
  family: Family;
  params: Params;
  /** False when the solid has a mirror plane by construction */
  chiral: boolean;
}

/** Planted changes with their analytic largest surface difference. */
export type Change = "move-hole" | "grow-fillet" | "add-hole" | "lengthen";

const r1 = (x: number) => Math.round(x * 10) / 10;

type Rand = () => number;
const uni = (r: Rand, a: number, b: number) => r1(a + (b - a) * r());
const pick = <T>(r: Rand, xs: T[]): T => xs[Math.floor(r() * xs.length)];

// ------------------------------------------------------------------ generators

function genPlate(r: Rand, fixed?: Params): Params {
  const L = uni(r, 70, 130), W = uni(r, 35, 70), T = uni(r, 4, 10);
  const nx = (fixed?.nx as number) ?? pick(r, [1, 2, 3]);
  const ny = (fixed?.ny as number) ?? (nx === 1 ? 2 : pick(r, [1, 2]));
  const d = uni(r, 3, 7);
  // Holes in x from 8 to 0.55 L (the rest is kept free for an added hole), centred in y.
  const x0 = 8 + d / 2, x1 = 0.55 * L;
  const y0 = W / 2 - ((ny - 1) / 2) * Math.min(W * 0.5, 30);
  const holes: Hole[] = [];
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++)
      holes.push({ x: r1(nx === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (nx - 1)), y: r1(ny === 1 ? W / 2 : y0 + j * Math.min(W * 0.5, 30)), d });
  return { L, W, T, nx, ny, d, holes };
}

function genL(r: Rand): Params {
  const a = uni(r, 40, 90), b = uni(r, 30, 70), t = uni(r, 3, 8), w = uni(r, 25, 50);
  return {
    a, b, t, w,
    d1: uni(r, 4, 8), x1: uni(r, t + 10, a - 8), z1: r1(w * uni(r, 0.25, 0.4)),
    d2: uni(r, 4, 8), y2: uni(r, t + 10, b - 8), z2: r1(w * uni(r, 0.6, 0.75)),
  };
}

function genU(r: Rand): Params {
  const B = uni(r, 40, 90), H = uni(r, 25, 60), t = uni(r, 3, 7), Lz = uni(r, 30, 70);
  return { B, H, t, Lz, d: uni(r, 4, 8), yh: uni(r, t + 8, H - 7), zh: r1(Lz * uni(r, 0.2, 0.38)) };
}

function genShaft(r: Rand, fixed?: Params): Params {
  const n = (fixed?.n as number) ?? pick(r, [2, 3, 4]);
  // A size variant keeps the pattern of steps up and down (it decides which shoulders are convex or concave).
  const pattern = fixed?.radii ? (fixed.radii as number[]).slice(1).map((x, i) => x > (fixed.radii as number[])[i]) : null;
  for (;;) {
    const radii: number[] = [], lengths: number[] = [];
    let prev = 0;
    for (let i = 0; i < n; i++) {
      let rad = uni(r, 6, 24);
      while (Math.abs(rad - prev) < 2.5) rad = uni(r, 6, 24);
      radii.push(rad);
      lengths.push(uni(r, 10, 40));
      prev = rad;
    }
    if (!pattern || pattern.every((up, i) => radii[i + 1] > radii[i] === up)) return { n, radii, lengths };
  }
}

function genFlange(r: Rand, fixed?: Params): Params {
  const R = uni(r, 35, 70), T = uni(r, 6, 14);
  const rh = r1(R * uni(r, 0.3, 0.45)), hh = uni(r, 5, 20), rb = r1(rh * uni(r, 0.35, 0.65));
  const N = (fixed?.N as number) ?? pick(r, [3, 4, 6, 8]);
  const db = uni(r, 4, Math.min(10, (R - rh) * 0.4));
  const Rb = r1((rh + db / 2 + 2 + R - db / 2 - 2) / 2);
  return { R, T, rh, hh, rb, N, db, Rb };
}

function genBlock(r: Rand): Params {
  const w = uni(r, 50, 100), h = uni(r, 35, 80), d = uni(r, 15, 35);
  const f = uni(r, 3, 8);
  const pw = r1(w * uni(r, 0.25, 0.4)), ph = r1(h * uni(r, 0.25, 0.4)), pd = r1(d * uni(r, 0.3, 0.6));
  // Pocket off-centre in both directions (no mirror plane)
  const px = r1((w - pw) / 2 * uni(r, 0.3, 0.7)), py = r1((h - ph) / 2 * uni(r, 0.3, 0.7));
  return { w, h, d, f0: f, f1: f, f2: f, f3: f, pw, ph, pd, px, py };
}

function genBoss(r: Rand): Params {
  const L = uni(r, 50, 110), W = uni(r, 40, 80), T = uni(r, 4, 10);
  const rb = uni(r, 6, 14), hb = uni(r, 8, 25), rh = r1(rb * uni(r, 0.3, 0.6));
  return { L, W, T, rb, hb, rh, bx: r1((L / 2 - rb - 4) * uni(r, 0.3, 0.8)), by: r1((W / 2 - rb - 4) * uni(r, 0.3, 0.8)) };
}

function genSlot(r: Rand): Params {
  const L = uni(r, 60, 120), W = uni(r, 35, 70), T = uni(r, 4, 10);
  const sw = uni(r, 5, 12), sl = uni(r, 10, L * 0.35);
  return { L, W, T, sw, sl, sx: r1((L / 2 - sl / 2 - sw - 4) * uni(r, 0.2, 0.8)), sy: r1((W / 2 - sw - 4) * uni(r, 0.2, 0.8)) };
}

const GEN: Record<Family, { gen: (r: Rand, fixed?: Params) => Params; chiral: boolean }> = {
  plate: { gen: genPlate, chiral: false },
  lbracket: { gen: genL, chiral: true },
  ubracket: { gen: genU, chiral: true },
  shaft: { gen: genShaft, chiral: false },
  flange: { gen: genFlange, chiral: false },
  "flange-extra": { gen: genFlange, chiral: false },
  block: { gen: genBlock, chiral: true },
  boss: { gen: genBoss, chiral: true },
  slot: { gen: genSlot, chiral: false },
  cube: { gen: (r) => ({ a: uni(r, 20, 80) }), chiral: false },
  "cube-hole": { gen: (r) => { const a = uni(r, 30, 80); return { a, rh: uni(r, 1.5, 4), hx: r1(a * uni(r, 0.12, 0.3)), hy: r1(a * uni(r, 0.12, 0.3)) }; }, chiral: false },
  sphere: { gen: (r) => ({ R: uni(r, 10, 60) }), chiral: false },
  "sphere-hole": { gen: (r) => { const R = uni(r, 15, 60); return { R, rh: uni(r, 1, 3), dh: r1(R * uni(r, 0.3, 0.6)) }; }, chiral: false },
};

/** Fixtures in family round-robin order from a seed; the first n of a longer list are the same fixtures. */
export function makeFixtures(count: number, seed: number): Fixture[] {
  const r = rng(seed);
  const out: Fixture[] = [];
  const seen = new Set<string>();
  for (let i = 0; out.length < count; i++) {
    const family = FAMILIES[i % FAMILIES.length];
    const params = GEN[family].gen(r);
    const sig = `${family}:${JSON.stringify(params)}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push({ id: `${family}-${out.length}`, family, params, chiral: GEN[family].chiral });
  }
  return out;
}

/** A size variant: the same family and counts, every dimension drawn again. */
export function sizeVariant(f: Fixture, seed: number): Fixture {
  const fixed: Params = { nx: f.params.nx, ny: f.params.ny, n: f.params.n, N: f.params.N, radii: f.params.radii };
  return { ...f, id: `${f.id}~${seed}`, params: GEN[f.family].gen(rng(seed), fixed) };
}

// ------------------------------------------------------------------ builders

const cylZ = (rad: number, h: number, x: number, y: number, z0: number) => makeCylinder(rad, h, [x, y, z0], [0, 0, 1]);

function plate(p: Params): Shape3D {
  const L = p.L as number, W = p.W as number, T = p.T as number;
  let s: Shape3D = makeBox([0, 0, 0], [L, W, T]);
  for (const h of p.holes as Hole[]) s = s.cut(cylZ(h.d / 2, T + 2, h.x, h.y, -1));
  return s;
}

function lbracket(p: Params): Shape3D {
  const a = p.a as number, b = p.b as number, t = p.t as number, w = p.w as number;
  let s: Shape3D = makeBox([0, 0, 0], [a, t, w]).fuse(makeBox([0, 0, 0], [t, b, w]));
  s = s.cut(makeCylinder((p.d1 as number) / 2, t + 2, [p.x1 as number, -1, p.z1 as number], [0, 1, 0]));
  s = s.cut(makeCylinder((p.d2 as number) / 2, t + 2, [-1, p.y2 as number, p.z2 as number], [1, 0, 0]));
  return s;
}

function ubracket(p: Params): Shape3D {
  const B = p.B as number, H = p.H as number, t = p.t as number, Lz = p.Lz as number;
  let s: Shape3D = makeBox([0, 0, 0], [B, t, Lz]).fuse(makeBox([0, 0, 0], [t, H, Lz])).fuse(makeBox([B - t, 0, 0], [B, H, Lz]));
  s = s.cut(makeCylinder((p.d as number) / 2, t + 2, [-1, p.yh as number, p.zh as number], [1, 0, 0]));
  return s;
}

function shaft(p: Params): Shape3D {
  const radii = p.radii as number[], lengths = p.lengths as number[];
  let z = 0;
  let s: Shape3D | null = null;
  radii.forEach((rad, i) => {
    const c = cylZ(rad, lengths[i], 0, 0, z);
    s = s ? s.fuse(c) : c;
    z += lengths[i];
  });
  return s!;
}

function flange(p: Params, extra: boolean): Shape3D {
  const R = p.R as number, T = p.T as number, rh = p.rh as number, hh = p.hh as number, rb = p.rb as number;
  const N = p.N as number, db = p.db as number, Rb = p.Rb as number;
  let s: Shape3D = cylZ(R, T, 0, 0, 0).fuse(cylZ(rh, hh, 0, 0, T));
  s = s.cut(cylZ(rb, T + hh + 2, 0, 0, -1));
  for (let i = 0; i < N; i++) {
    const a = (2 * Math.PI * i) / N;
    s = s.cut(cylZ(db / 2, T + 2, Rb * Math.cos(a), Rb * Math.sin(a), -1));
  }
  if (extra) {
    // One small hole half-way between two bolt holes, on the same circle: nearly N-fold symmetric.
    const a = Math.PI / N;
    s = s.cut(cylZ(db * 0.2, T + 2, Rb * Math.cos(a), Rb * Math.sin(a), -1));
  }
  return s;
}

function block(p: Params): Shape3D {
  const w = p.w as number, h = p.h as number, d = p.d as number;
  const radii = [p.f0, p.f1, p.f2, p.f3] as number[];
  let s: Shape3D = makeBox([-w / 2, -h / 2, 0], [w / 2, h / 2, d]);
  // Vertical edges: corner k at (+-w/2, +-h/2), each with its own fillet radius.
  s = s.fillet((e) => {
    const a = e.startPoint, b = e.endPoint;
    if (Math.abs(a.x - b.x) > 1e-6 || Math.abs(a.y - b.y) > 1e-6) return null;
    const k = (a.x > 0 ? 1 : 0) + (a.y > 0 ? 2 : 0);
    return radii[k];
  });
  const pw = p.pw as number, ph = p.ph as number, pd = p.pd as number, px = p.px as number, py = p.py as number;
  s = s.cut(makeBox([px - pw / 2, py - ph / 2, d - pd], [px + pw / 2, py + ph / 2, d + 1]));
  return s;
}

function boss(p: Params): Shape3D {
  const L = p.L as number, W = p.W as number, T = p.T as number;
  const bx = p.bx as number, by = p.by as number, rb = p.rb as number, hb = p.hb as number, rh = p.rh as number;
  let s: Shape3D = makeBox([-L / 2, -W / 2, 0], [L / 2, W / 2, T]).fuse(cylZ(rb, hb, bx, by, T));
  s = s.cut(cylZ(rh, hb, bx, by, T + 0.5 * hb));
  return s;
}

function slot(p: Params): Shape3D {
  const L = p.L as number, W = p.W as number, T = p.T as number, sw = p.sw as number, sl = p.sl as number, sx = p.sx as number, sy = p.sy as number;
  const tool = makeBox([sx - sl / 2, sy - sw / 2, -1], [sx + sl / 2, sy + sw / 2, T + 1])
    .fuse(cylZ(sw / 2, T + 2, sx - sl / 2, sy, -1))
    .fuse(cylZ(sw / 2, T + 2, sx + sl / 2, sy, -1));
  return makeBox([-L / 2, -W / 2, 0], [L / 2, W / 2, T]).cut(tool);
}

export function buildParams(family: Family, p: Params): Shape3D {
  switch (family) {
    case "plate": return plate(p);
    case "lbracket": return lbracket(p);
    case "ubracket": return ubracket(p);
    case "shaft": return shaft(p);
    case "flange": return flange(p, false);
    case "flange-extra": return flange(p, true);
    case "block": return block(p);
    case "boss": return boss(p);
    case "slot": return slot(p);
    case "cube": { const a = p.a as number; return makeBox([0, 0, 0], [a, a, a]); }
    case "cube-hole": {
      const a = p.a as number;
      return makeBox([-a / 2, -a / 2, -a / 2], [a / 2, a / 2, a / 2]).cut(cylZ(p.rh as number, a + 2, p.hx as number, p.hy as number, -a / 2 - 1));
    }
    case "sphere": return makeSphere(p.R as number);
    case "sphere-hole": {
      const R = p.R as number, dh = p.dh as number;
      return makeSphere(R).cut(makeCylinder(p.rh as number, dh + 1, [R - dh, 0, 0], [1, 0, 0]));
    }
  }
}

export function buildFixture(f: Fixture): Shape3D {
  return buildParams(f.family, f.params);
}

/** Families a planted change applies to. */
export const CHANGE_FAMILY: Record<Change, Family> = { "move-hole": "plate", "grow-fillet": "block", "add-hole": "plate", lengthen: "plate" };

/**
 * Apply a planted change and return the changed parameters with the analytic largest distance between the
 * surfaces of the original and the changed solid, worked out for the construction:
 * - move-hole: hole 0 moves 0.1 mm in x; every point of its wall moves 0.1 mm, the largest normal offset is 0.1.
 * - grow-fillet: the fillet on corner 0 grows from r to r + 0.2; on a square convex corner the two arcs are
 *   farthest apart on the bisector, by (sqrt(2) - 1) * 0.2.
 * - add-hole: a through hole of radius ra at (0.8 L, W / 2), far from every other face; the mid-depth of its wall
 *   lies T / 2 from the old top and bottom faces, and the centre of the removed disc lies ra from the new wall,
 *   so the difference is max(T / 2, ra).
 * - lengthen: L grows by 0.5% with every hole fixed from x = 0; the end face moves 0.005 L.
 */
export function plantChange(f: Fixture, change: Change): { params: Params; analytic: number } {
  const p: Params = JSON.parse(JSON.stringify(f.params));
  switch (change) {
    case "move-hole": {
      (p.holes as Hole[])[0].x += 0.1;
      return { params: p, analytic: 0.1 };
    }
    case "grow-fillet": {
      p.f0 = (p.f0 as number) + 0.2;
      return { params: p, analytic: (Math.SQRT2 - 1) * 0.2 };
    }
    case "add-hole": {
      const L = p.L as number, W = p.W as number, T = p.T as number;
      const ra = Math.min(4, 0.06 * L, W / 2 - Math.max(T / 2, 4) - 2);
      (p.holes as Hole[]).push({ x: 0.8 * L, y: W / 2, d: 2 * ra });
      return { params: p, analytic: Math.max(T / 2, ra) };
    }
    case "lengthen": {
      const L = p.L as number;
      p.L = L * 1.005;
      return { params: p, analytic: 0.005 * L };
    }
  }
}

// ---------------------------------------------------------------- planted local changes (fix round R3, R4)

export type LocalChange = "hole-moved" | "hole-enlarged" | "boss" | "pad";
export const LOCAL_CHANGES: LocalChange[] = ["hole-moved", "hole-enlarged", "boss", "pad"];

export interface PlantedPlate {
  base: Shape3D;
  changed: Shape3D;
  /** Largest distance between the surfaces of base and changed, from the construction (see plantedPlate) */
  analytic: number;
  /** Where the change is, in the base's coordinates: a disc about (x, y) of radius r, seen from above */
  region: { x: number; y: number; r: number };
  describe: string;
}

/**
 * A plate L x W x T (thin: T 0.5 to 2 mm; thick: 5 to 25 mm) with two anchoring holes off its symmetry lines and
 * one local change of the given size at (0.5 L, 0.45 W), far (more than the size) from every other face:
 * - hole-moved: a through hole of radius 1.4 size + 1.5 moves by `size` in a random direction in the plane. The
 *   new top face fills a lune of the old hole whose deepest point lies `size` from the old wall (and the same the
 *   other way), and no point lies farther: the difference is `size`.
 * - hole-enlarged: a through hole of radius 2 to 6 grows by `size`. The old rim lies `size` from the new wall and
 *   from the new rim: the difference is `size`.
 * - boss: a cylinder of radius 3 to 6 and height `size` stands on the top face; its top lies `size` above the old
 *   top face: the difference is `size`.
 * - pad: a local thickening, a block 8 mm to L / 4 wide and long and `size` high on the top face: `size`.
 * The changed area is at most 20% of the surface for the sizes used (up to 5 mm).
 */
export function plantedPlate(r: () => number, kind: LocalChange, size: number, thin: boolean): PlantedPlate {
  const L = 80 + 80 * r(), W = L * (0.55 + 0.3 * r());
  const T = thin ? 0.5 + 1.5 * r() : 5 + 20 * r();
  const m = Math.min(L, W);
  let base: Shape3D = makeBox([0, 0, 0], [L, W, T])
    .cut(cylZ(0.05 * m, T + 2, 0.2 * L, 0.25 * W, -1))
    .cut(cylZ(0.04 * m, T + 2, 0.78 * L, 0.72 * W, -1));
  const fx = 0.5 * L, fy = 0.45 * W;
  // An added body is sunk into the plate by half its thickness so that it fuses, never through the bottom face.
  const sink = T / 2;
  let changed: Shape3D;
  let region: PlantedPlate["region"];
  let what: string;
  switch (kind) {
    case "hole-moved": {
      const rf = 1.4 * size + 1.5, ang = 2 * Math.PI * r();
      const nx = fx + size * Math.cos(ang), ny = fy + size * Math.sin(ang);
      changed = base.clone().cut(cylZ(rf, T + 2, nx, ny, -1));
      base = base.cut(cylZ(rf, T + 2, fx, fy, -1));
      region = { x: fx, y: fy, r: rf + size };
      what = `hole r ${rf.toFixed(2)} moved ${size.toPrecision(3)}`;
      break;
    }
    case "hole-enlarged": {
      const rf = 2 + 4 * r();
      changed = base.clone().cut(cylZ(rf + size, T + 2, fx, fy, -1));
      base = base.cut(cylZ(rf, T + 2, fx, fy, -1));
      region = { x: fx, y: fy, r: rf + size };
      what = `hole r ${rf.toFixed(2)} enlarged by ${size.toPrecision(3)}`;
      break;
    }
    case "boss": {
      const rb = 3 + 3 * r();
      changed = base.clone().fuse(cylZ(rb, size + sink, fx, fy, T - sink));
      region = { x: fx, y: fy, r: rb };
      what = `boss r ${rb.toFixed(2)} height ${size.toPrecision(3)}`;
      break;
    }
    case "pad": {
      const w = 8 + (L / 4 - 8) * r(), l = 8 + (L / 4 - 8) * r();
      changed = base.clone().fuse(makeBox([fx - w / 2, fy - l / 2, T - sink], [fx + w / 2, fy + l / 2, T + size]));
      region = { x: fx, y: fy, r: Math.hypot(w, l) / 2 };
      what = `pad ${w.toFixed(1)} x ${l.toFixed(1)} height ${size.toPrecision(3)}`;
      break;
    }
  }
  return { base, changed, analytic: size, region, describe: `${thin ? "thin" : "thick"} plate ${L.toFixed(1)} x ${W.toFixed(1)} x ${T.toFixed(2)}, ${what}` };
}
