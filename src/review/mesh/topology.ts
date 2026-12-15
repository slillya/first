// Mesh topology: which faces meet along which edges (and whether the edge is
// concave), and the separate shells of the mesh with their signed volumes.
import type { Vec3 } from "../types";
import type { Budget } from "../budget";
import { type MeshModel, triNormal, vertex } from "./model";
import { cross, dot, len, sub } from "./vec";

export interface SharedEdge {
  a: number;
  b: number;
  length: number;
  /** The two faces fold inward here (an inside corner) */
  concave: boolean;
  /** Cosine between the two triangle normals at the edge (1 = flat) */
  cos: number;
}

export interface Topology {
  /** Face index pair "i:j" (i < j) -> the edges they share */
  faceEdges: Map<string, SharedEdge[]>;
  /** Face index -> neighbouring face indices */
  faceNeighbours: Map<number, Set<number>>;
  /** Connected shells as triangle lists */
  shells: number[][];
  /** Signed volume of each shell: positive for an outer skin, negative for an inner (void) skin */
  shellVolume: number[];
  shellCentroid: Vec3[];
  /**
   * The shell is closed and consistently wound: every edge of it is used by exactly two of its triangles, in
   * opposite directions. Only then does the sign of its volume say outer skin or void.
   */
  shellClosed: boolean[];
  triShell: Int32Array;
}

export const pairKey = (i: number, j: number) => (i < j ? `${i}:${j}` : `${j}:${i}`);

export function topology(m: MeshModel, budget?: Budget): Topology {
  const nTri = m.T.length / 3;
  const nV = m.P.length / 3;
  // Edge (a, b), a < b, as the number a * nV + b; a Map keeps insertion order whatever its keys.
  const edgeTris = new Map<number, number[]>();
  for (let t = 0; t < nTri; t++)
    for (let e = 0; e < 3; e++) {
      budget?.tick();
      const a = m.T[3 * t + e], b = m.T[3 * t + ((e + 1) % 3)];
      const key = a < b ? a * nV + b : b * nV + a;
      const l = edgeTris.get(key);
      if (l) l.push(t);
      else edgeTris.set(key, [t]);
    }
  const faceEdges = new Map<string, SharedEdge[]>();
  const faceNeighbours = new Map<number, Set<number>>();
  const parent = new Int32Array(nTri);
  for (let i = 0; i < nTri; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (const [key, tris] of edgeTris) {
    budget?.tick();
    if (tris.length !== 2) continue;
    const [t1, t2] = tris;
    const r1 = find(t1), r2 = find(t2);
    if (r1 !== r2) parent[r1] = r2;
    const f1 = m.triFace[t1], f2 = m.triFace[t2];
    if (f1 === f2) continue;
    const b = key % nV, a = (key - b) / nV;
    const pa = vertex(m, a), pb = vertex(m, b);
    // The vertex of t2 opposite the edge, measured against t1's plane.
    let o = -1;
    for (let k = 0; k < 3; k++) if (m.T[3 * t2 + k] !== a && m.T[3 * t2 + k] !== b) o = m.T[3 * t2 + k];
    const n1 = triNormal(m, t1), n2 = triNormal(m, t2);
    const side = o >= 0 ? dot(sub(vertex(m, o), pa), n1) : 0;
    const folded = Math.abs(dot(n1, n2)) < 0.9998;
    const edge: SharedEdge = { a, b, length: len(sub(pb, pa)), concave: folded && side > m.eps * 10, cos: dot(n1, n2) };
    const k = pairKey(f1, f2);
    const list = faceEdges.get(k);
    if (list) list.push(edge);
    else faceEdges.set(k, [edge]);
    for (const [x, y] of [
      [f1, f2],
      [f2, f1],
    ]) {
      const s = faceNeighbours.get(x);
      if (s) s.add(y);
      else faceNeighbours.set(x, new Set([y]));
    }
  }
  const byRoot = new Map<number, number[]>();
  for (let t = 0; t < nTri; t++) {
    budget?.tick();
    const r = find(t);
    const l = byRoot.get(r);
    if (l) l.push(t);
    else byRoot.set(r, [t]);
  }
  const shells = [...byRoot.values()];
  const triShell = new Int32Array(nTri);
  const shellVolume: number[] = [];
  const shellCentroid: Vec3[] = [];
  shells.forEach((tris, si) => {
    let v = 0;
    const c: Vec3 = [0, 0, 0];
    for (const t of tris) {
      budget?.tick();
      triShell[t] = si;
      const p0 = vertex(m, m.T[3 * t]), p1 = vertex(m, m.T[3 * t + 1]), p2 = vertex(m, m.T[3 * t + 2]);
      const dv = dot(p0, cross(p1, p2)) / 6;
      v += dv;
      for (let k = 0; k < 3; k++) c[k] += (dv * (p0[k] + p1[k] + p2[k])) / 4;
    }
    shellVolume.push(v);
    shellCentroid.push(v !== 0 ? [c[0] / v, c[1] / v, c[2] / v] : [0, 0, 0]);
  });
  const shellClosed = shells.map(() => true);
  for (const [key, tris] of edgeTris) {
    budget?.tick();
    let ok = tris.length === 2;
    if (ok) {
      // Opposite directions: a -> b in one triangle, b -> a in the other.
      const b = key % nV, a = (key - b) / nV;
      const forward = (t: number) => {
        for (let e = 0; e < 3; e++) if (m.T[3 * t + e] === a && m.T[3 * t + ((e + 1) % 3)] === b) return true;
        return false;
      };
      ok = forward(tris[0]) !== forward(tris[1]);
    }
    if (!ok) for (const t of tris) shellClosed[triShell[t]] = false;
  }
  return { faceEdges, faceNeighbours, shells, shellVolume, shellCentroid, shellClosed, triShell };
}
