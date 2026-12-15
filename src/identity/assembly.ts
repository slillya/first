// Assembly key: which parts, how many of each, and where each sits relative to
// the others. It does not depend on the order of the children or on the pose
// of the whole assembly. A pure function of (child shape key, placement).
//
// Children are grouped into distinct parts by their shape keys (keysAgree).
// Every pair of children contributes one row: the two part classes, the
// distance between their centroids, the offset expressed in each child's own
// principal frame, and the angles between their principal axes. Signs of
// principal axes are arbitrary, so offsets and cosines enter as magnitudes;
// for a child with equal moments (a round part) only the components along its
// distinct axis and across it are used. The rows are sorted and hashed after
// rounding to the stated quantum; the numbers are kept for a tolerant compare.
// The hash is a lookup accelerator for exact repeats only: it finds an assembly
// whose every rounded number is the same, and a placement that moves across a
// rounding boundary (by as little as 2 micrometres) changes it. It is not
// probed in neighbouring cells (each key holds dozens of rounded numbers, so
// the neighbours are too many); a tolerant lookup narrows by the parts list
// (part keys and counts) and confirms with sameAssembly, which compares the
// numbers within the larger of the children's resolutions.
// Limits: magnitudes make an assembly and its mirror image share a key, and a
// mirror placement of a part (determinant -1) is recorded as a separate class.
import type { Vec3 } from "../review/types";
import { DEGENERATE_GAP } from "./align";
import { hash64 } from "./hash";
import { keysAgree, type ShapeKey } from "./key";
import { apply3, col3, det3, mul3, type Mat3 } from "./linalg";

export interface Placement {
  /** world = rotation * local + translation */
  rotation: Mat3;
  translation: Vec3;
}

export interface AssemblyChild {
  key: ShapeKey;
  placement: Placement;
}

export interface Relation {
  /** Canonical part classes of the two children */
  classes: [number, number];
  /** Centroid distance, then the offset seen from each child's principal frame, mm */
  lengths: number[];
  /** Absolute cosines between the defined principal axes of the two children */
  cosines: number[];
}

export interface AssemblyKey {
  count: number;
  /** Distinct parts in canonical order with their counts */
  parts: { code: string; count: number; volume: number; mirrored: boolean }[];
  /** One row per pair of children, in canonical order */
  relations: Relation[];
  /** Exact-repeat lookup only (see the header) */
  hash: string;
  /** Rounding used for the hash: lengths (mm) and cosines */
  quantum: { length: number; cosine: number };
  /** Largest accuracy of the children's keys, mm: placements are known no better than this */
  resolution: number;
  /** Smallest child size (rmax), mm: turns a length resolution into an angle */
  smallestSize: number;
}

type AxisSet = Vec3[];

/** Axes that are defined for this key: all three, the distinct one, or none. */
function definedAxes(k: ShapeKey, R: Mat3): { axes: AxisSet; mode: "axes" | "one" | "none"; distinct: number } {
  const l = k.volumeMoments;
  const g12 = (l[1] - l[0]) / l[2] < DEGENERATE_GAP, g23 = (l[2] - l[1]) / l[2] < DEGENERATE_GAP;
  const W = mul3(R, k.axes);
  if (g12 && g23) return { axes: [], mode: "none", distinct: -1 };
  if (g12) return { axes: [col3(W, 2)], mode: "one", distinct: 2 };
  if (g23) return { axes: [col3(W, 0)], mode: "one", distinct: 0 };
  return { axes: [col3(W, 0), col3(W, 1), col3(W, 2)], mode: "axes", distinct: -1 };
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Pose-free description of offset v seen from a child: magnitudes along its defined axes. */
function offsetIn(v: Vec3, ax: ReturnType<typeof definedAxes>): number[] {
  const len = Math.hypot(...v);
  if (ax.mode === "none") return [];
  if (ax.mode === "one") {
    const along = Math.abs(dot(v, ax.axes[0]));
    return [along, Math.sqrt(Math.max(0, len * len - along * along))];
  }
  return ax.axes.map((a) => Math.abs(dot(v, a)));
}

export interface AssemblyOptions {
  /** Rounding of lengths for the hash, mm (default 0.01) */
  lengthQuantum?: number;
  /** Rounding of cosines for the hash (default 1e-4) */
  cosineQuantum?: number;
}

export function assemblyKey(children: AssemblyChild[], opts: AssemblyOptions = {}): AssemblyKey {
  const qLen = opts.lengthQuantum ?? 0.01, qCos = opts.cosineQuantum ?? 1e-4;
  // Canonical order of children by their invariants, so grouping does not depend on input order.
  const order = children.map((_, i) => i).sort((i, j) => {
    const a = children[i].key, b = children[j].key;
    return a.volume - b.volume || a.area - b.area || a.volumeMoments[2] - b.volumeMoments[2] || i - j;
  });
  const reps: { key: ShapeKey; mirrored: boolean; count: number }[] = [];
  const cls = new Array<number>(children.length);
  for (const i of order) {
    const k = children[i].key, mirrored = det3(children[i].placement.rotation) < 0;
    let c = reps.findIndex((r) => r.mirrored === mirrored && keysAgree(r.key, k));
    if (c < 0) {
      c = reps.length;
      reps.push({ key: k, mirrored, count: 0 });
    }
    reps[c].count++;
    cls[i] = c;
  }
  // Classes in canonical order
  const classOrder = reps.map((_, c) => c).sort((x, y) => reps[x].key.volume - reps[y].key.volume || reps[x].key.area - reps[y].key.area || Number(reps[x].mirrored) - Number(reps[y].mirrored) || x - y);
  const rank = new Array<number>(reps.length);
  classOrder.forEach((c, r) => (rank[c] = r));

  const world = children.map((ch) => {
    const w = apply3(ch.placement.rotation, ch.key.centroid);
    return { c: [w[0] + ch.placement.translation[0], w[1] + ch.placement.translation[1], w[2] + ch.placement.translation[2]] as Vec3, ax: definedAxes(ch.key, ch.placement.rotation) };
  });
  const rowFor = (i: number, j: number): Relation => {
    const v: Vec3 = [world[j].c[0] - world[i].c[0], world[j].c[1] - world[i].c[1], world[j].c[2] - world[i].c[2]];
    const cosines: number[] = [];
    for (const a of world[i].ax.axes) for (const b of world[j].ax.axes) cosines.push(Math.abs(dot(a, b)));
    return { classes: [rank[cls[i]], rank[cls[j]]], lengths: [Math.hypot(...v), ...offsetIn(v, world[i].ax), ...offsetIn(v, world[j].ax)], cosines };
  };
  const flat = (r: Relation): number[] => [...r.classes, r.lengths.length, ...r.lengths.map((x) => Math.round(x / qLen)), ...r.cosines.map((x) => Math.round(x / qCos))];
  const lex = (a: number[], b: number[]) => {
    for (let k = 0; k < Math.min(a.length, b.length); k++) if (a[k] !== b[k]) return a[k] - b[k];
    return a.length - b.length;
  };
  const rows: Relation[] = [];
  for (let i = 0; i < children.length; i++)
    for (let j = i + 1; j < children.length; j++) {
      const r1 = rowFor(i, j), r2 = rowFor(j, i);
      rows.push(lex(flat(r1), flat(r2)) <= 0 ? r1 : r2);
    }
  rows.sort((a, b) => lex(flat(a), flat(b)));
  const parts = classOrder.map((c) => ({ code: reps[c].key.code, count: reps[c].count, volume: reps[c].key.volume, mirrored: reps[c].mirrored }));
  const hash = hash64(JSON.stringify({ parts: parts.map((p) => [p.code, p.count, p.mirrored]), rows: rows.map(flat) }));
  const resolution = children.reduce((m, ch) => Math.max(m, ch.key.accuracy), 0);
  const smallestSize = children.reduce((m, ch) => Math.min(m, ch.key.rmax), Infinity);
  return { count: children.length, parts, relations: rows, hash, quantum: { length: qLen, cosine: qCos }, resolution, smallestSize };
}

export interface AssemblyComparison {
  same: boolean;
  /** Lengths (mm) and cosines were compared within these */
  lengthTolerance: number;
  cosineTolerance: number;
  reason: string;
}

/** Floor of the length tolerance, mm: below the rounding of exact keys' centroids. */
const LENGTH_FLOOR = 1e-3;

/**
 * Tolerant comparison of two assembly keys: same parts and counts, every relation within the tolerances. Lengths
 * are compared within the larger of the children's resolutions (the accuracy of their keys: a centroid taken from
 * a mesh is known no better), at least 1 micrometre, and cosines within that length over the smallest child's
 * size; explicit tolerances override them.
 */
export function compareAssemblies(a: AssemblyKey, b: AssemblyKey, lengthTol?: number, cosineTol?: number): AssemblyComparison {
  const res = Math.max(a.resolution ?? 0, b.resolution ?? 0);
  const lt = lengthTol ?? Math.max(LENGTH_FLOOR, res);
  const ct = cosineTol ?? Math.max(1e-6, lt / Math.max(1e-9, Math.min(a.smallestSize ?? Infinity, b.smallestSize ?? Infinity)));
  const within = `placements compared within ${lt.toPrecision(3)} mm (${lengthTol != null ? "as given" : res > LENGTH_FLOOR ? "the larger of the children's resolutions" : "1 micrometre, the children being exact"}) and cosines within ${ct.toPrecision(3)}`;
  const out = (same: boolean, why: string): AssemblyComparison => ({ same, lengthTolerance: lt, cosineTolerance: ct, reason: `${why}; ${within}` });
  if (a.count !== b.count || a.parts.length !== b.parts.length || a.relations.length !== b.relations.length) return out(false, "different numbers of children or parts");
  for (let i = 0; i < a.parts.length; i++) if (a.parts[i].count !== b.parts[i].count || a.parts[i].mirrored !== b.parts[i].mirrored) return out(false, "different counts of a part");
  for (let r = 0; r < a.relations.length; r++) {
    const x = a.relations[r], y = b.relations[r];
    if (x.classes[0] !== y.classes[0] || x.classes[1] !== y.classes[1]) return out(false, "different parts in a relation");
    if (x.lengths.length !== y.lengths.length || x.cosines.length !== y.cosines.length) return out(false, "relations of different form");
    const dl = Math.max(0, ...x.lengths.map((v, k) => Math.abs(v - y.lengths[k])));
    if (dl > lt) return out(false, `a relative placement differs by ${dl.toPrecision(3)} mm`);
    const dc = Math.max(0, ...x.cosines.map((v, k) => Math.abs(v - y.cosines[k])));
    if (dc > ct) return out(false, `a relative orientation differs by ${dc.toPrecision(3)} in cosine`);
  }
  return out(true, "the same assembly");
}

/** compareAssemblies(...).same */
export function sameAssembly(a: AssemblyKey, b: AssemblyKey, lengthTol?: number, cosineTol?: number): boolean {
  return compareAssemblies(a, b, lengthTol, cosineTol).same;
}
