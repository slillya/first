// Welded triangle mesh with per-triangle face labels, normals and areas.
// The kernel duplicates vertices per face, and STL is a triangle soup, so
// vertices are merged by position before anything uses adjacency.
import type { FaceKind, ReviewMesh, Vec3 } from "../types";

export interface MeshFace {
  /** Index into MeshModel.faces */
  index: number;
  faceId: number;
  tris: number[];
  /** Welded vertex indices used by this face */
  verts: number[];
  area: number;
  /** Exact kind from the B-rep when known */
  kind: FaceKind | null;
}

export interface MeshModel {
  /** Welded positions, xyz */
  P: Float64Array;
  /** Triangle vertex indices into P */
  T: Uint32Array;
  /** Face index per triangle */
  triFace: Int32Array;
  /** Unit normal per triangle (from winding) */
  N: Float64Array;
  triArea: Float64Array;
  faces: MeshFace[];
  bbox: { min: Vec3; max: Vec3 };
  diag: number;
  /** Length tolerance used for welding and geometric comparisons */
  eps: number;
}

export function vertex(m: MeshModel, i: number): Vec3 {
  return [m.P[3 * i], m.P[3 * i + 1], m.P[3 * i + 2]];
}

export function triNormal(m: MeshModel, t: number): Vec3 {
  return [m.N[3 * t], m.N[3 * t + 1], m.N[3 * t + 2]];
}

export function triCentroid(m: MeshModel, t: number): Vec3 {
  const a = m.T[3 * t], b = m.T[3 * t + 1], c = m.T[3 * t + 2];
  return [
    (m.P[3 * a] + m.P[3 * b] + m.P[3 * c]) / 3,
    (m.P[3 * a + 1] + m.P[3 * b + 1] + m.P[3 * c + 1]) / 3,
    (m.P[3 * a + 2] + m.P[3 * b + 2] + m.P[3 * c + 2]) / 3,
  ];
}

/** Merge vertices closer than eps; returns the remap from input vertex to welded vertex. */
export function weld(positions: ArrayLike<number>, eps: number): { P: Float64Array; remap: Uint32Array } {
  const n = positions.length / 3;
  const remap = new Uint32Array(n);
  const cell = eps * 2;
  const grid = new Map<string, number[]>();
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell), gz = Math.floor(z / cell);
    let found = -1;
    for (let dx = -1; dx <= 1 && found < 0; dx++)
      for (let dy = -1; dy <= 1 && found < 0; dy++)
        for (let dz = -1; dz <= 1 && found < 0; dz++) {
          const list = grid.get(`${gx + dx},${gy + dy},${gz + dz}`);
          if (!list) continue;
          for (const j of list) {
            if (Math.abs(out[3 * j] - x) <= eps && Math.abs(out[3 * j + 1] - y) <= eps && Math.abs(out[3 * j + 2] - z) <= eps) {
              found = j;
              break;
            }
          }
        }
    if (found < 0) {
      found = out.length / 3;
      out.push(x, y, z);
      const key = `${gx},${gy},${gz}`;
      const list = grid.get(key);
      if (list) list.push(found);
      else grid.set(key, [found]);
    }
    remap[i] = found;
  }
  return { P: new Float64Array(out), remap };
}

export function buildModel(mesh: ReviewMesh): MeshModel {
  const pos = mesh.positions;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3)
    for (let k = 0; k < 3; k++) {
      if (pos[i + k] < min[k]) min[k] = pos[i + k];
      if (pos[i + k] > max[k]) max[k] = pos[i + k];
    }
  const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
  // Float32 positions carry about 1e-7 relative error; weld well above that.
  const eps = Math.max(1e-6, diag * 2e-6);
  const { P, remap } = weld(pos, eps);

  const triCount = mesh.indices.length / 3;
  const T = new Uint32Array(mesh.indices.length);
  const triFace = new Int32Array(triCount).fill(-1);
  const faces: MeshFace[] = [];
  mesh.faceGroups.forEach((g, gi) => {
    const face: MeshFace = { index: gi, faceId: g.faceId, tris: [], verts: [], area: 0, kind: mesh.faceKinds?.[g.faceId] ?? null };
    for (let k = g.start / 3; k < (g.start + g.count) / 3; k++) {
      triFace[k] = gi;
      face.tris.push(k);
    }
    faces.push(face);
  });
  // Triangles outside every group form one extra face so nothing is lost.
  const orphan: number[] = [];
  for (let t = 0; t < triCount; t++) if (triFace[t] < 0) orphan.push(t);
  if (orphan.length) {
    const gi = faces.length;
    for (const t of orphan) triFace[t] = gi;
    faces.push({ index: gi, faceId: -1, tris: orphan, verts: [], area: 0, kind: null });
  }

  const N = new Float64Array(triCount * 3);
  const triArea = new Float64Array(triCount);
  for (let t = 0; t < triCount; t++) {
    const a = remap[mesh.indices[3 * t]], b = remap[mesh.indices[3 * t + 1]], c = remap[mesh.indices[3 * t + 2]];
    T[3 * t] = a;
    T[3 * t + 1] = b;
    T[3 * t + 2] = c;
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    triArea[t] = l / 2;
    if (l > 0) {
      N[3 * t] = nx / l;
      N[3 * t + 1] = ny / l;
      N[3 * t + 2] = nz / l;
    }
  }
  for (const f of faces) {
    const vs = new Set<number>();
    for (const t of f.tris) {
      f.area += triArea[t];
      vs.add(T[3 * t]);
      vs.add(T[3 * t + 1]);
      vs.add(T[3 * t + 2]);
    }
    f.verts = [...vs];
  }
  return { P, T, triFace, N, triArea, faces, bbox: { min, max }, diag, eps };
}
