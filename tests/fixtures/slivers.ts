// RC14: sliver triangles as STL exporters leave them. A T-junction is closed by a triangle (a, b, m) with m on the
// edge ab: one triangle beside ab is split at m, the other keeps ab whole, and the sliver closes the three edges.
// "Lifted" moves m off the edge, along the split triangle's normal, by a given distance.
import type { Vec3 } from "../../src/review/types";

export interface Soup { positions: Float32Array; indices: Uint32Array }

/**
 * An indexed mesh with shared vertices from STL-like positions: corners closer than `eps` are one vertex (the first
 * met), as the recognizer welds them, and triangles left with a repeated corner are dropped.
 */
export function shareVertices(s: Soup, eps: number): { P: number[]; T: number[] } {
  const cell = new Map<string, number[]>();
  const P: number[] = [];
  const at: number[] = [];
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  for (let i = 0; i < s.positions.length; i += 3) {
    const x = s.positions[i], y = s.positions[i + 1], z = s.positions[i + 2];
    const cx = Math.floor(x / eps), cy = Math.floor(y / eps), cz = Math.floor(z / eps);
    let v = -1;
    for (let dx = -1; dx <= 1 && v < 0; dx++)
      for (let dy = -1; dy <= 1 && v < 0; dy++)
        for (let dz = -1; dz <= 1 && v < 0; dz++)
          for (const w of cell.get(key(cx + dx, cy + dy, cz + dz)) ?? [])
            if (Math.hypot(P[3 * w] - x, P[3 * w + 1] - y, P[3 * w + 2] - z) <= eps) {
              v = w;
              break;
            }
    if (v < 0) {
      v = P.length / 3;
      P.push(x, y, z);
      const k = key(cx, cy, cz);
      (cell.get(k) ?? cell.set(k, []).get(k)!).push(v);
    }
    at.push(v);
  }
  const T: number[] = [];
  for (let i = 0; i < s.indices.length; i += 3) {
    const a = at[s.indices[i]], b = at[s.indices[i + 1]], c = at[s.indices[i + 2]];
    if (a !== b && b !== c && a !== c) T.push(a, b, c);
  }
  return { P, T };
}

/** The interior edges of a closed mesh, each once: [a, b, triangle that runs a -> b, triangle that runs b -> a]. */
export function interiorEdges(T: number[]): [number, number, number, number][] {
  const dir = new Map<string, number>();
  for (let t = 0; t < T.length / 3; t++) for (let k = 0; k < 3; k++) dir.set(`${T[3 * t + k]},${T[3 * t + ((k + 1) % 3)]}`, t);
  const out: [number, number, number, number][] = [];
  for (const [k, t] of dir) {
    const [a, b] = k.split(",").map(Number);
    if (a < b && dir.has(`${b},${a}`)) out.push([a, b, t, dir.get(`${b},${a}`)!]);
  }
  return out.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
}

/**
 * The mesh with one sliver planted on edge [a, b, t, u]: triangle t (which runs a -> b) is split at m = a + s (b - a),
 * moved `lift` mm along t's normal, and the sliver (a, b, m) closes the junction against u, which keeps ab whole.
 * fan3: the half (m, b, c) is split again at an inner point, so m has three triangles besides the sliver.
 * resolved: no sliver, u split at m too: the valid mesh the usual T-junction repair should give.
 * Returned as a triangle soup (three corners per triangle), as an STL file holds it.
 */
export function plantSliver(P: number[], T: number[], e: [number, number, number, number], s: number, lift: number, opts: { fan3?: boolean; resolved?: boolean } = {}): Soup {
  const [a, b, t, uTri] = e;
  const { fan3 = false, resolved = false } = opts;
  const p = (v: number): Vec3 => [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
  const A = p(a), Bv = p(b);
  const c = [T[3 * t], T[3 * t + 1], T[3 * t + 2]].find((v) => v !== a && v !== b)!;
  const C = p(c);
  const u = [Bv[0] - A[0], Bv[1] - A[1], Bv[2] - A[2]], w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const ln = Math.hypot(n[0], n[1], n[2]) || 1;
  const M: Vec3 = [0, 1, 2].map((k) => A[k] + s * u[k] + (lift * n[k]) / ln) as Vec3;
  const tris: Vec3[][] = [];
  for (let i = 0; i < T.length / 3; i++) {
    // t = (a, b, c) in its own order becomes (a, m, c) and (m, b, c), written where t was; the sliver runs
    // a -> b -> m against u's b -> a.
    // With fan3, (m, b, c) is split again at an inner point q, so m is a corner of three triangles besides the
    // sliver (as where m is a vertex of the tessellation across, not a point added to close the junction).
    // With resolved, there is no sliver: u is split at m as well (the same surface, a valid mesh).
    const sliver: Vec3[][] = resolved ? [] : [[A, Bv, M]];
    if (i === t && fan3) {
      const Q = [0, 1, 2].map((k) => 0.29 * M[k] + 0.37 * Bv[k] + 0.34 * C[k]) as Vec3;
      tris.push([A, M, C], [M, Bv, Q], [Bv, C, Q], [C, M, Q], ...sliver);
    } else if (i === t) tris.push([A, M, C], [M, Bv, C], ...sliver);
    else if (i === uTri && resolved) {
      const D = p([T[3 * i], T[3 * i + 1], T[3 * i + 2]].find((v) => v !== a && v !== b)!);
      tris.push([Bv, M, D], [M, A, D]);
    }
    else tris.push([p(T[3 * i]), p(T[3 * i + 1]), p(T[3 * i + 2])]);
  }
  const positions = new Float32Array(tris.length * 9);
  tris.forEach((q, i) => q.forEach((v, j) => positions.set(v, 9 * i + 3 * j)));
  return { positions, indices: Uint32Array.from({ length: tris.length * 3 }, (_, i) => i) };
}

/** The indexed mesh written as a triangle soup, in the same order (the clean mesh the planted ones are held to). */
export function soupOf(P: number[], T: number[]): Soup {
  const positions = new Float32Array(T.length * 3);
  T.forEach((v, i) => positions.set([P[3 * v], P[3 * v + 1], P[3 * v + 2]], 3 * i));
  return { positions, indices: Uint32Array.from({ length: T.length }, (_, i) => i) };
}
