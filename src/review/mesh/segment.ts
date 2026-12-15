// STL support: parse binary or ASCII STL, and split a bare triangle mesh into
// faces (planes, cylinders, other) so the recognizer sees the same structure as
// a B-rep mesh. Region growing on the dihedral angle, then planar faces are
// peeled out of regions that blend smoothly into curved ones (tangent fillets).
import type { ReviewMesh, Vec3 } from "../types";
import { fitFace } from "./fit";
import { buildModel, type MeshModel, triNormal } from "./model";
import { dot } from "./vec";

export function parseSTL(data: ArrayBuffer | Uint8Array): { positions: Float32Array; indices: Uint32Array } {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isBinary = bytes.byteLength >= 84 && 84 + dv.getUint32(80, true) * 50 === bytes.byteLength;
  let pos: number[] | Float32Array;
  if (isBinary) {
    const n = dv.getUint32(80, true);
    const out = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) out[9 * i + k] = dv.getFloat32(84 + 50 * i + 12 + 4 * k, true);
    pos = out;
  } else {
    const text = new TextDecoder().decode(bytes);
    const nums: number[] = [];
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    for (let m = re.exec(text); m; m = re.exec(text)) nums.push(Number(m[1]), Number(m[2]), Number(m[3]));
    if (!nums.length) throw new Error("not an STL file (no triangles found)");
    pos = nums;
  }
  const positions = pos instanceof Float32Array ? pos : new Float32Array(pos);
  const indices = new Uint32Array(positions.length / 3);
  for (let i = 0; i < indices.length; i++) indices[i] = i;
  return { positions, indices };
}

export interface SegmentOptions {
  /** Neighbouring triangles join a region below this dihedral angle. Default 20 degrees. */
  smoothDeg?: number;
  /** Normals within this angle make one planar face when peeling planes. Default 0.5 degree. */
  planeDeg?: number;
  /** A peeled plane must hold at least this share of its region's area. Default 0.1. */
  minPlaneShare?: number;
}

function adjacency(m: MeshModel): Int32Array {
  // Three neighbours per triangle (-1 on a boundary or non-manifold edge).
  const nTri = m.T.length / 3;
  const adj = new Int32Array(nTri * 3).fill(-1);
  const edges = new Map<string, number>();
  for (let t = 0; t < nTri; t++)
    for (let e = 0; e < 3; e++) {
      const a = m.T[3 * t + e], b = m.T[3 * t + ((e + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const other = edges.get(key);
      if (other == null) edges.set(key, 3 * t + e);
      else if (other >= 0) {
        adj[3 * t + e] = Math.floor(other / 3);
        adj[other] = t;
        edges.set(key, -1);
      }
    }
  return adj;
}

/** Turn a bare triangle mesh into a ReviewMesh with one face group per recognised surface. */
export function segmentMesh(positions: Float32Array, indices: Uint32Array, opts: SegmentOptions = {}): ReviewMesh {
  const nTri = indices.length / 3;
  const all = buildModel({ positions, indices, faceGroups: [{ start: 0, count: indices.length, faceId: 0 }] });
  const adj = adjacency(all);
  const cosSmooth = Math.cos(((opts.smoothDeg ?? 20) * Math.PI) / 180);
  const cosPlane = Math.cos(((opts.planeDeg ?? 0.5) * Math.PI) / 180);
  const minShare = opts.minPlaneShare ?? 0.1;
  const region = new Int32Array(nTri).fill(-1);

  const grow = (seed: number, id: number, ok: (from: number, to: number) => boolean, allowed: (t: number) => boolean): number[] => {
    const out = [seed];
    region[seed] = id;
    for (let i = 0; i < out.length; i++) {
      const t = out[i];
      for (let e = 0; e < 3; e++) {
        const u = adj[3 * t + e];
        if (u < 0 || region[u] !== -1 || !allowed(u) || !ok(t, u)) continue;
        region[u] = id;
        out.push(u);
      }
    }
    return out;
  };

  const faces: number[][] = [];
  const smoothRegions: number[][] = [];
  for (let t = 0; t < nTri; t++) {
    if (region[t] !== -1) continue;
    smoothRegions.push(grow(t, -2 - smoothRegions.length, (a, b) => dot(triNormal(all, a), triNormal(all, b)) >= cosSmooth, () => true));
  }
  const fitsAs = (tris: number[]) => {
    const sub = buildModel({ positions, indices: Uint32Array.from(tris.flatMap((t) => [indices[3 * t], indices[3 * t + 1], indices[3 * t + 2]])), faceGroups: [{ start: 0, count: tris.length * 3, faceId: 0 }] });
    return fitFace(sub, sub.faces[0]).kind;
  };
  for (const tris of smoothRegions) {
    if (fitsAs(tris) !== "other") {
      faces.push(tris);
      continue;
    }
    // Peel planar faces out of a mixed region, largest triangles first.
    const inRegion = new Set(tris);
    for (const t of tris) region[t] = -1;
    const area = tris.reduce((a, t) => a + all.triArea[t], 0);
    const order = tris.slice().sort((a, b) => all.triArea[b] - all.triArea[a]);
    for (const seed of order) {
      if (region[seed] !== -1) continue;
      const n0: Vec3 = triNormal(all, seed);
      const plane = grow(seed, 1e9, (_a, b) => dot(n0, triNormal(all, b)) >= cosPlane, (u) => inRegion.has(u));
      const pa = plane.reduce((a, t) => a + all.triArea[t], 0);
      if (pa >= minShare * area) {
        faces.push(plane);
        for (const t of plane) region[t] = faces.length; // claimed
      } else for (const t of plane) region[t] = -1;
    }
    // The rest: connected leftovers become faces of their own.
    for (const seed of tris) {
      if (region[seed] !== -1) continue;
      faces.push(grow(seed, 2e9, () => true, (u) => inRegion.has(u) && region[u] === -1));
    }
  }
  const outIdx = new Uint32Array(indices.length);
  const faceGroups: ReviewMesh["faceGroups"] = [];
  let k = 0;
  faces.forEach((tris, id) => {
    faceGroups.push({ start: k, count: tris.length * 3, faceId: id });
    for (const t of tris) {
      outIdx[k++] = indices[3 * t];
      outIdx[k++] = indices[3 * t + 1];
      outIdx[k++] = indices[3 * t + 2];
    }
  });
  return { positions, indices: outIdx, faceGroups };
}

/** STL bytes straight to recognizer input. */
export function reviewMeshFromSTL(data: ArrayBuffer | Uint8Array, opts?: SegmentOptions): ReviewMesh {
  const { positions, indices } = parseSTL(data);
  return segmentMesh(positions, indices, opts);
}
