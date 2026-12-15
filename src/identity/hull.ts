// Convex hull of a point set (quickhull: Barber, Dobkin and Huhdanpaa, ACM TOMS 22, 1996) and the two widths of
// the hull that do not depend on placement: the diameter (largest width) and the smallest width.
//
// Why widths: if two surfaces lie within d of each other at some placement (both directions), their support
// functions differ by at most d in every direction, so every width differs by at most 2d. The diameter and the
// smallest width therefore give a lower bound on the difference that holds for every placement (compare.ts).
//
// The smallest width of a convex polytope is attained at a face and its farthest vertex, or at two edges whose
// directions of support are opposite (Houle and Toussaint, IEEE PAMI 10, 1988). Both kinds of pair are checked
// exactly; the edge pairs cost (edges)^2, so above MAX_EDGES hull edges the smallest width is not computed (the
// result says so) and only the diameter is used. The diameter is the largest distance between two hull vertices.
// Points within `eps` of a hull face are not added to the hull: every width is then exact to within 2 eps, an
// error the caller subtracts.
import type { Vec3 } from "../review/types";

export interface Widths {
  /** Largest distance between two points of the set: exact (lo = hi) up to MAX_PAIRS_VERTICES hull vertices,
   * else bounded (see widths) */
  diameter: { lo: number; hi: number };
  /** Smallest width of the convex hull, or null when the hull was too large to check every edge pair */
  minWidth: number | null;
  /** Direction of the smallest width */
  minDirection: Vec3 | null;
  /** Every width is exact to within this (points left off the hull lie within eps/2 of it) */
  error: number;
  hullVertices: number;
  hullFaces: number;
  hullEdges: number;
  /** Why the smallest width was not computed */
  skipped: string | null;
  ms: number;
}

/** Edge pairs checked for the smallest width: 6000 edges give 1.8 x 10^7 pairs, a fraction of a second. */
export const MAX_EDGES = 6000;
/** Hull vertices whose pairs give the exact diameter; above this it is bounded from 600 directions. */
export const MAX_PAIRS_VERTICES = 6000;

interface Face {
  a: number;
  b: number;
  c: number;
  n: Vec3;
  d: number;
  outside: number[];
  alive: boolean;
}

/** Convex hull: triangles (outward, as vertex index triples into P) and the indices of its vertices. */
export function convexHull(P: Float64Array, eps: number): { faces: [number, number, number][]; vertices: number[] } {
  const n = P.length / 3;
  const pt = (i: number): Vec3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // Initial tetrahedron: extreme points along x, the farthest from their line, the farthest from their plane.
  let i0 = 0, i1 = 0;
  for (let i = 0; i < n; i++) {
    if (P[3 * i] < P[3 * i0]) i0 = i;
    if (P[3 * i] > P[3 * i1]) i1 = i;
  }
  if (i0 === i1) {
    // all x equal: use the farthest pair from point 0
    for (let i = 0; i < n; i++) if (dot(sub(pt(i), pt(0)), sub(pt(i), pt(0))) > dot(sub(pt(i1), pt(0)), sub(pt(i1), pt(0)))) i1 = i;
  }
  const l = sub(pt(i1), pt(i0));
  let i2 = -1, best = -1;
  for (let i = 0; i < n; i++) {
    const c = cross(l, sub(pt(i), pt(i0)));
    const v = dot(c, c);
    if (v > best) [best, i2] = [v, i];
  }
  const pn = cross(l, sub(pt(i2), pt(i0)));
  let i3 = -1;
  best = -1;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(dot(pn, sub(pt(i), pt(i0))));
    if (v > best) [best, i3] = [v, i];
  }
  const pl = Math.hypot(...pn);
  if (!(pl > 0) || best / pl <= eps) throw new Error("the points are flat: no hull of positive volume");

  const faces: Face[] = [];
  const edgeFace = new Map<number, number>(); // directed edge a->b to its face
  const ek = (a: number, b: number) => a * n + b;
  const centroid: Vec3 = [0, 1, 2].map((k) => (P[3 * i0 + k] + P[3 * i1 + k] + P[3 * i2 + k] + P[3 * i3 + k]) / 4) as Vec3;
  const addFace = (a: number, b: number, c: number): number => {
    let nn = cross(sub(pt(b), pt(a)), sub(pt(c), pt(a)));
    // orient outward (away from the interior point)
    if (dot(nn, sub(centroid, pt(a))) > 0) {
      [b, c] = [c, b];
      nn = [-nn[0], -nn[1], -nn[2]];
    }
    const len = Math.hypot(...nn);
    const u: Vec3 = [nn[0] / len, nn[1] / len, nn[2] / len];
    const f: Face = { a, b, c, n: u, d: dot(u, pt(a)), outside: [], alive: true };
    faces.push(f);
    const id = faces.length - 1;
    edgeFace.set(ek(a, b), id);
    edgeFace.set(ek(b, c), id);
    edgeFace.set(ek(c, a), id);
    return id;
  };
  const dist = (f: Face, i: number) => f.n[0] * P[3 * i] + f.n[1] * P[3 * i + 1] + f.n[2] * P[3 * i + 2] - f.d;
  const init = [addFace(i0, i1, i2), addFace(i0, i1, i3), addFace(i0, i2, i3), addFace(i1, i2, i3)];
  for (let i = 0; i < n; i++) {
    if (i === i0 || i === i1 || i === i2 || i === i3) continue;
    for (const fi of init)
      if (dist(faces[fi], i) > eps) {
        faces[fi].outside.push(i);
        break;
      }
  }
  const stack = [...init];
  while (stack.length) {
    const fi = stack.pop()!;
    const f = faces[fi];
    if (!f.alive || !f.outside.length) continue;
    // farthest outside point
    let p = f.outside[0], pd = -1;
    for (const i of f.outside) {
      const d = dist(f, i);
      if (d > pd) [pd, p] = [d, i];
    }
    // visible faces by search over neighbours
    const visible = new Set<number>([fi]);
    const queue = [fi];
    const horizon: [number, number][] = [];
    while (queue.length) {
      const g = faces[queue.pop()!];
      for (const [a, b] of [[g.a, g.b], [g.b, g.c], [g.c, g.a]] as const) {
        const h = edgeFace.get(ek(b, a))!;
        if (visible.has(h)) continue;
        if (dist(faces[h], p) > eps) {
          visible.add(h);
          queue.push(h);
        } else horizon.push([a, b]);
      }
    }
    // A horizon edge found from both sides would be visited twice: keep each once.
    const orphans: number[] = [];
    for (const v of visible) {
      const g = faces[v];
      g.alive = false;
      for (const i of g.outside) if (i !== p) orphans.push(i);
      g.outside = [];
      for (const [a, b] of [[g.a, g.b], [g.b, g.c], [g.c, g.a]] as const) if (edgeFace.get(ek(a, b)) === v) edgeFace.delete(ek(a, b));
    }
    const created: number[] = [];
    for (const [a, b] of horizon) {
      // keep the orientation of the horizon edge as it was in the removed face
      const id = faces.length;
      const nn = cross(sub(pt(b), pt(a)), sub(pt(p), pt(a)));
      const len = Math.hypot(...nn);
      const u: Vec3 = [nn[0] / len, nn[1] / len, nn[2] / len];
      faces.push({ a, b, c: p, n: u, d: dot(u, pt(a)), outside: [], alive: true });
      edgeFace.set(ek(a, b), id);
      edgeFace.set(ek(b, p), id);
      edgeFace.set(ek(p, a), id);
      created.push(id);
    }
    for (const i of orphans)
      for (const c of created)
        if (dist(faces[c], i) > eps) {
          faces[c].outside.push(i);
          break;
        }
    stack.push(...created);
  }
  const out = faces.filter((f) => f.alive).map((f) => [f.a, f.b, f.c] as [number, number, number]);
  const vs = new Set<number>();
  for (const t of out) for (const v of t) vs.add(v);
  return { faces: out, vertices: [...vs] };
}

/** Diameter and smallest width of the convex hull of P (3 numbers per point). */
export function widths(P: Float64Array, eps: number): Widths {
  const t0 = performance.now();
  const hull = convexHull(P, eps);
  const pt = (i: number): Vec3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  const V = hull.vertices;
  const diameter = diameterOf(P, V);
  // Face normals, and the two faces of each edge
  const normals = hull.faces.map(([a, b, c]) => {
    const u = [P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]];
    const v = [P[3 * c] - P[3 * a], P[3 * c + 1] - P[3 * a + 1], P[3 * c + 2] - P[3 * a + 2]];
    const nn: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...nn);
    return [nn[0] / l, nn[1] / l, nn[2] / l] as Vec3;
  });
  const nP = P.length / 3;
  const edgeMap = new Map<number, { a: number; b: number; f: number[] }>();
  hull.faces.forEach(([a, b, c], f) => {
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const k = Math.min(x, y) * nP + Math.max(x, y);
      const e = edgeMap.get(k);
      if (e) e.f.push(f);
      else edgeMap.set(k, { a: Math.min(x, y), b: Math.max(x, y), f: [f] });
    }
  });
  const edges = [...edgeMap.values()].filter((e) => e.f.length === 2);
  // Edges between coplanar faces (a face split into triangles) have a single normal, the face's: the face pass
  // covers them, and their degenerate arc would accept any direction.
  const sharp = edges.filter((e) => {
    const n1 = normals[e.f[0]], n2 = normals[e.f[1]];
    return Math.hypot(n1[1] * n2[2] - n1[2] * n2[1], n1[2] * n2[0] - n1[0] * n2[2], n1[0] * n2[1] - n1[1] * n2[0]) > 1e-9;
  });
  const base: Omit<Widths, "minWidth" | "minDirection" | "skipped" | "ms"> = {
    diameter, error: 2 * eps, hullVertices: V.length, hullFaces: hull.faces.length, hullEdges: edges.length,
  };
  if (sharp.length > MAX_EDGES)
    return { ...base, minWidth: null, minDirection: null, skipped: `the hull has ${sharp.length} edges, above the ${MAX_EDGES} whose pairs are checked`, ms: performance.now() - t0 };
  const support = (u: Vec3) => {
    let hi = -Infinity, lo = Infinity;
    for (const v of V) {
      const x = P[3 * v] * u[0] + P[3 * v + 1] * u[1] + P[3 * v + 2] * u[2];
      if (x > hi) hi = x;
      if (x < lo) lo = x;
    }
    return hi - lo;
  };
  let minWidth = Infinity;
  let minDirection: Vec3 | null = null;
  // Face to farthest vertex: the width in the direction of the face normal.
  const seen = new Set<string>();
  for (const u of normals) {
    const key = u.map((x) => x.toFixed(12)).join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    const w = support(u);
    if (w < minWidth) [minWidth, minDirection] = [w, u];
  }
  // Edge pairs: direction n = e1 x e2 must lie in the arc of normals of e1 (between its two faces' normals) and
  // -n in the arc of e2; the width is then (p1 - p2) . n.
  const inArc = (n: Vec3, e: { f: number[] }) => {
    const n1 = normals[e.f[0]], n2 = normals[e.f[1]];
    // n is perpendicular to the edge, as are n1 and n2: n lies between them when it is a non-negative
    // combination, i.e. (n1 x n) and (n x n2) point the same way as (n1 x n2).
    const c12: Vec3 = [n1[1] * n2[2] - n1[2] * n2[1], n1[2] * n2[0] - n1[0] * n2[2], n1[0] * n2[1] - n1[1] * n2[0]];
    const c1: Vec3 = [n1[1] * n[2] - n1[2] * n[1], n1[2] * n[0] - n1[0] * n[2], n1[0] * n[1] - n1[1] * n[0]];
    const c2: Vec3 = [n[1] * n2[2] - n[2] * n2[1], n[2] * n2[0] - n[0] * n2[2], n[0] * n2[1] - n[1] * n2[0]];
    const tol = 1e-12;
    return c1[0] * c12[0] + c1[1] * c12[1] + c1[2] * c12[2] >= -tol && c2[0] * c12[0] + c2[1] * c12[1] + c2[2] * c12[2] >= -tol && n[0] * (n1[0] + n2[0]) + n[1] * (n1[1] + n2[1]) + n[2] * (n1[2] + n2[2]) > 0;
  };
  const dirs = sharp.map((e) => {
    const d = [P[3 * e.b] - P[3 * e.a], P[3 * e.b + 1] - P[3 * e.a + 1], P[3 * e.b + 2] - P[3 * e.a + 2]];
    return d as Vec3;
  });
  for (let i = 0; i < sharp.length; i++)
    for (let j = i + 1; j < sharp.length; j++) {
      const a = dirs[i], b = dirs[j];
      let nn: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const l = Math.hypot(...nn);
      if (!(l > 1e-12 * Math.hypot(...a) * Math.hypot(...b))) continue;
      nn = [nn[0] / l, nn[1] / l, nn[2] / l];
      for (const s of [1, -1]) {
        const u: Vec3 = [s * nn[0], s * nn[1], s * nn[2]];
        const m: Vec3 = [-u[0], -u[1], -u[2]];
        if (!inArc(u, sharp[i]) || !inArc(m, sharp[j])) continue;
        // the width in this direction, from all hull vertices (so a pair accepted at the edge of its arc by rounding
        // cannot report less than the true width in that direction)
        const p = pt(sharp[i].a), q = pt(sharp[j].a);
        const est = (p[0] - q[0]) * u[0] + (p[1] - q[1]) * u[1] + (p[2] - q[2]) * u[2];
        if (!(est < minWidth)) continue;
        const w = support(u);
        if (w < minWidth) [minWidth, minDirection] = [w, u];
      }
    }
  return { ...base, minWidth, minDirection, skipped: null, ms: performance.now() - t0 };
}

/** Fibonacci directions on the half sphere and the cosine of twice their measured covering angle. */
const DIRS = (() => {
  const n = 600, out: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const z = (i + 0.5) / n, r = Math.sqrt(1 - z * z), ph = i * Math.PI * (3 - Math.sqrt(5));
    out.push([r * Math.cos(ph), r * Math.sin(ph), z]);
  }
  // covering angle measured on a fine deterministic grid of test directions, then doubled for the bound
  let worst = 0;
  for (let a = 0; a < 200; a++)
    for (let b = 0; b < 50; b++) {
      const z = (b + 0.5) / 50, r = Math.sqrt(1 - z * z), ph = (2 * Math.PI * a) / 200;
      const u: Vec3 = [r * Math.cos(ph), r * Math.sin(ph), z];
      let best = -1;
      for (const d of out) best = Math.max(best, Math.abs(d[0] * u[0] + d[1] * u[1] + d[2] * u[2]));
      worst = Math.max(worst, Math.acos(Math.min(1, best)));
    }
  return { dirs: out, cos: Math.cos(Math.min(Math.PI / 4, 2 * worst)) };
})();

/**
 * Diameter of the hull vertices: every pair when there are few; else a lower value from pairs of extreme points in
 * 600 directions and an upper one from the largest width over them divided by the cosine of their covering angle
 * (the diameter's own direction lies within that angle of one of them).
 */
function diameterOf(P: Float64Array, V: number[]): { lo: number; hi: number } {
  if (V.length <= MAX_PAIRS_VERTICES) {
    let d = 0;
    for (let i = 0; i < V.length; i++)
      for (let j = i + 1; j < V.length; j++) {
        const a = 3 * V[i], b = 3 * V[j];
        d = Math.max(d, Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]));
      }
    return { lo: d, hi: d };
  }
  const ext: number[] = [];
  let width = 0;
  for (const d of DIRS.dirs) {
    let lo = Infinity, hi = -Infinity, il = 0, ih = 0;
    for (const v of V) {
      const x = P[3 * v] * d[0] + P[3 * v + 1] * d[1] + P[3 * v + 2] * d[2];
      if (x < lo) [lo, il] = [x, v];
      if (x > hi) [hi, ih] = [x, v];
    }
    width = Math.max(width, hi - lo);
    ext.push(il, ih);
  }
  const pts = [...new Set(ext)];
  let lower = 0;
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) {
      const p = 3 * pts[i], q = 3 * pts[j];
      lower = Math.max(lower, Math.hypot(P[p] - P[q], P[p + 1] - P[q + 1], P[p + 2] - P[q + 2]));
    }
  return { lo: lower, hi: Math.max(lower, width / DIRS.cos) };
}
