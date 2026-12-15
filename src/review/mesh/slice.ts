// Planar sections of the mesh, reduced to maximal straight boundary edges.
import type { Vec3 } from "../types";
import { cross, dot, perp } from "./vec";
import type { BVH } from "./bvh";
import { type MeshModel, triNormal, unusedVertices } from "./model";

export interface Frame2 {
  origin: Vec3;
  /** Plane normal */
  n: Vec3;
  u: Vec3;
  v: Vec3;
}

export function frameOf(origin: Vec3, n: Vec3): Frame2 {
  const u = perp(n);
  return { origin, n, u, v: cross(n, u) };
}

export const to3 = (f: Frame2, x: number, y: number): Vec3 => [
  f.origin[0] + f.u[0] * x + f.v[0] * y,
  f.origin[1] + f.u[1] * x + f.v[1] * y,
  f.origin[2] + f.u[2] * x + f.v[2] * y,
];

export interface Segment {
  a: [number, number];
  b: [number, number];
  /** Outward 2D normal (projection of the triangle normal) */
  m: [number, number];
  tri: number;
}

/**
 * Intersect every triangle with the plane. Segments carry the outward direction of the surface they cut.
 * With a BVH only the triangles near the plane are looked at; the result is the same, in the same order.
 */
export function slice(mesh: MeshModel, f: Frame2, index?: BVH): Segment[] {
  const { P, T } = mesh;
  const nTri = T.length / 3;
  const out: Segment[] = [];
  // Nudge the plane off any vertex so every crossing is a clean segment.
  let offset = 0;
  const tiny = mesh.eps * 0.5;
  const sd = (vi: number) =>
    (P[3 * vi] - f.origin[0]) * f.n[0] + (P[3 * vi + 1] - f.origin[1]) * f.n[1] + (P[3 * vi + 2] - f.origin[2]) * f.n[2] - offset;
  // Candidates: every triangle that can cross the plane at any of the offsets tried, or has a vertex within tiny
  // of it, with a margin for rounding. Without an index, all of them.
  let tris: ArrayLike<number> | null = null;
  let verts: ArrayLike<number> | null = null;
  if (index) {
    let big = Math.abs(f.origin[0]) + Math.abs(f.origin[1]) + Math.abs(f.origin[2]);
    for (let k = 0; k < 3; k++) big += Math.max(Math.abs(mesh.bbox.min[k]), Math.abs(mesh.bbox.max[k]));
    const near = index.trianglesNearPlane(f.origin, f.n, 20 * tiny + 1e-9 * (1 + big)).sort((a, b) => a - b);
    tris = near;
    const seen = new Set<number>();
    const vs: number[] = [];
    for (const t of near)
      for (let k = 0; k < 3; k++) {
        const v = T[3 * t + k];
        if (!seen.has(v)) {
          seen.add(v);
          vs.push(v);
        }
      }
    for (const v of unusedVertices(mesh)) vs.push(v);
    verts = vs;
  }
  for (let tries = 0; tries < 5; tries++) {
    let bad = false;
    if (verts) {
      for (let k = 0; k < verts.length && !bad; k++) if (Math.abs(sd(verts[k])) < tiny) bad = true;
    } else for (let i = 0; i < P.length / 3 && !bad; i++) if (Math.abs(sd(i)) < tiny) bad = true;
    if (!bad) break;
    offset += tiny * 3.7;
  }
  const n = tris ? tris.length : nTri;
  for (let k = 0; k < n; k++) {
    const t = tris ? tris[k] : k;
    const vi = [T[3 * t], T[3 * t + 1], T[3 * t + 2]];
    const d = vi.map(sd);
    const pos = d.map((x) => x > 0);
    if (pos[0] === pos[1] && pos[1] === pos[2]) continue;
    const pts: [number, number][] = [];
    for (let e = 0; e < 3; e++) {
      const i = e, j = (e + 1) % 3;
      if (pos[i] === pos[j]) continue;
      const s = d[i] / (d[i] - d[j]);
      const pi = vi[i], pj = vi[j];
      const x = P[3 * pi] + (P[3 * pj] - P[3 * pi]) * s - f.origin[0];
      const y = P[3 * pi + 1] + (P[3 * pj + 1] - P[3 * pi + 1]) * s - f.origin[1];
      const z = P[3 * pi + 2] + (P[3 * pj + 2] - P[3 * pi + 2]) * s - f.origin[2];
      pts.push([x * f.u[0] + y * f.u[1] + z * f.u[2], x * f.v[0] + y * f.v[1] + z * f.v[2]]);
    }
    if (pts.length !== 2) continue;
    const tn = triNormal(mesh, t);
    const mx = dot(tn, f.u), my = dot(tn, f.v);
    const ml = Math.hypot(mx, my);
    if (ml < 1e-9) continue;
    out.push({ a: pts[0], b: pts[1], m: [mx / ml, my / ml], tri: t });
  }
  return out;
}

export interface Edge2 {
  /** Outward unit normal */
  m: [number, number];
  /** Offset: m . p for points p on the edge */
  c: number;
  /** Tangent (m rotated +90 degrees) and the edge's extent along it */
  tau: [number, number];
  s0: number;
  s1: number;
  tris: number[];
}

/** Merge collinear segments with the same outward normal into maximal straight edges. */
export function straightEdges(segs: Segment[], tol: number, angTolDeg = 0.3): Edge2[] {
  const items = segs
    .filter((s) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) > 1e-12)
    .map((s) => ({ s, ang: Math.atan2(s.m[1], s.m[0]) }))
    .sort((x, y) => x.ang - y.ang);
  const angTol = (angTolDeg * Math.PI) / 180;
  // Group by direction (with wrap-around at +-pi).
  const groups: (typeof items)[] = [];
  for (const it of items) {
    const g = groups[groups.length - 1];
    if (g && it.ang - g[g.length - 1].ang <= angTol) g.push(it);
    else groups.push([it]);
  }
  if (groups.length > 1) {
    const first = groups[0], last = groups[groups.length - 1];
    if (first[0].ang + 2 * Math.PI - last[last.length - 1].ang <= angTol) {
      groups[0] = [...last, ...first];
      groups.pop();
    }
  }
  const edges: Edge2[] = [];
  for (const g of groups) {
    // The segments must actually be straight: their own direction must be perpendicular to the mean normal.
    let mx = 0, my = 0;
    for (const { s } of g) {
      const l = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
      mx += s.m[0] * l;
      my += s.m[1] * l;
    }
    const ml = Math.hypot(mx, my) || 1;
    const m: [number, number] = [mx / ml, my / ml];
    const tau: [number, number] = [-m[1], m[0]];
    // Cluster by offset.
    const byC = g
      .map(({ s }) => ({ s, c: (s.a[0] + s.b[0]) / 2 * m[0] + ((s.a[1] + s.b[1]) / 2) * m[1] }))
      .sort((x, y) => x.c - y.c);
    let run: typeof byC = [];
    const flush = () => {
      if (!run.length) return;
      const ivs = run
        .map(({ s }) => {
          const a = s.a[0] * tau[0] + s.a[1] * tau[1], b = s.b[0] * tau[0] + s.b[1] * tau[1];
          return { lo: Math.min(a, b), hi: Math.max(a, b), tri: s.tri };
        })
        .sort((x, y) => x.lo - y.lo);
      const c = run.reduce((acc, r) => acc + r.c, 0) / run.length;
      let cur = { s0: ivs[0].lo, s1: ivs[0].hi, tris: [ivs[0].tri] };
      for (const iv of ivs.slice(1)) {
        if (iv.lo <= cur.s1 + tol) {
          cur.s1 = Math.max(cur.s1, iv.hi);
          cur.tris.push(iv.tri);
        } else {
          edges.push({ m, c, tau, ...cur });
          cur = { s0: iv.lo, s1: iv.hi, tris: [iv.tri] };
        }
      }
      edges.push({ m, c, tau, ...cur });
      run = [];
    };
    for (const it of byC) {
      if (run.length && it.c - run[run.length - 1].c > tol) flush();
      run.push(it);
    }
    flush();
  }
  return edges;
}

