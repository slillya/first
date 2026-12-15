// Welded triangle mesh with per-triangle face labels, normals and areas.
// The kernel duplicates vertices per face, and STL is a triangle soup, so
// vertices are merged by position before anything uses adjacency.
import type { Budget } from "../budget";
import { checkFinite, gateMesh, MeshDefectError } from "./gate";
import { healLimit, healMesh, repairSlivers, type HealLimit } from "./heal";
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
  /** Repairs the mesh gate made (winding made consistent, inside-out turned), in words */
  notes: string[];
  /** Triangles whose winding the gate reversed (1), or null */
  flipped: Uint8Array | null;
  /** The mesh the model was built from: the input, or the input with its cracks healed (heal.ts); triangle t of the model is triangle t here */
  source: ReviewMesh;
  /** The healing limit (heal.ts) */
  limit: HealLimit;
  /** Largest stored coordinate (relative to mesh.origin when given), mm: the single-precision resolution is set by it */
  maxAbs: number;
}

export function vertex(m: MeshModel, i: number): Vec3 {
  return [m.P[3 * i], m.P[3 * i + 1], m.P[3 * i + 2]];
}

export function triNormal(m: MeshModel, t: number): Vec3 {
  return [m.N[3 * t], m.N[3 * t + 1], m.N[3 * t + 2]];
}

/** Vertices used by no triangle, per model (usually none): the plane nudge must still see them. */
const unusedVerts = new WeakMap<MeshModel, number[]>();
export function unusedVertices(mesh: MeshModel): number[] {
  let u = unusedVerts.get(mesh);
  if (!u) {
    const used = new Uint8Array(mesh.P.length / 3);
    for (let i = 0; i < mesh.T.length; i++) used[mesh.T[i]] = 1;
    u = [];
    for (let v = 0; v < used.length; v++) if (!used[v]) u.push(v);
    unusedVerts.set(mesh, u);
  }
  return u;
}

export function triCentroid(m: MeshModel, t: number): Vec3 {
  const a = m.T[3 * t], b = m.T[3 * t + 1], c = m.T[3 * t + 2];
  return [
    (m.P[3 * a] + m.P[3 * b] + m.P[3 * c]) / 3,
    (m.P[3 * a + 1] + m.P[3 * b + 1] + m.P[3 * c + 1]) / 3,
    (m.P[3 * a + 2] + m.P[3 * b + 2] + m.P[3 * c + 2]) / 3,
  ];
}

/**
 * Merge vertices closer than eps; returns the remap from input vertex to welded vertex.
 * Each vertex takes the first earlier representative within eps per axis, searching the 3 x 3 x 3 grid cells
 * around it in order (x, then y, then z, each -1 to +1) and each cell's list in order. Cells that cannot hold a
 * representative within eps are skipped, which leaves the result unchanged.
 */
export function weld(positions: ArrayLike<number>, eps: number, budget?: Budget): { P: Float64Array; remap: Uint32Array } {
  const n = positions.length / 3;
  const remap = new Uint32Array(n);
  const cell = eps * 2;
  if (!n) return { P: new Float64Array(0), remap };
  // Integer cell keys relative to the lowest cell, with one cell of margin on each side.
  const g0 = [Infinity, Infinity, Infinity], g1 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 3; k++) {
      const g = Math.floor(positions[3 * i + k] / cell);
      if (g < g0[k]) g0[k] = g;
      if (g > g1[k]) g1[k] = g;
    }
  const NX = g1[0] - g0[0] + 3, NY = g1[1] - g0[1] + 3, NZ = g1[2] - g0[2] + 3;
  if (!(NX * NY * NZ < 2 ** 52)) return weldByString(positions, eps);
  const gx0 = g0[0] - 1, gy0 = g0[1] - 1, gz0 = g0[2] - 1;
  const grid = new Map<number, number[]>();
  const out = new Float64Array(n * 3);
  let nOut = 0;
  for (let i = 0; i < n; i++) {
    const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell), gz = Math.floor(z / cell);
    // Cells that can hold a point within eps (with a margin for rounding), never wider than the old 3 x 3 x 3.
    const mx = eps * 1e-9 + Math.abs(x) * 1e-15, my = eps * 1e-9 + Math.abs(y) * 1e-15, mz = eps * 1e-9 + Math.abs(z) * 1e-15;
    const xlo = Math.max(gx - 1, Math.floor((x - eps - mx) / cell)), xhi = Math.min(gx + 1, Math.floor((x + eps + mx) / cell));
    const ylo = Math.max(gy - 1, Math.floor((y - eps - my) / cell)), yhi = Math.min(gy + 1, Math.floor((y + eps + my) / cell));
    const zlo = Math.max(gz - 1, Math.floor((z - eps - mz) / cell)), zhi = Math.min(gz + 1, Math.floor((z + eps + mz) / cell));
    let found = -1;
    for (let cx = xlo; cx <= xhi && found < 0; cx++)
      for (let cy = ylo; cy <= yhi && found < 0; cy++)
        for (let cz = zlo; cz <= zhi && found < 0; cz++) {
          const list = grid.get(cx - gx0 + NX * (cy - gy0 + NY * (cz - gz0)));
          if (!list) continue;
          for (let q = 0; q < list.length; q++) {
            const j = list[q];
            if (Math.abs(out[3 * j] - x) <= eps && Math.abs(out[3 * j + 1] - y) <= eps && Math.abs(out[3 * j + 2] - z) <= eps) {
              found = j;
              break;
            }
          }
        }
    if (found < 0) {
      found = nOut++;
      out[3 * found] = x;
      out[3 * found + 1] = y;
      out[3 * found + 2] = z;
      const key = gx - gx0 + NX * (gy - gy0 + NY * (gz - gz0));
      const list = grid.get(key);
      if (list) list.push(found);
      else grid.set(key, [found]);
    }
    remap[i] = found;
    budget?.tick();
  }
  return { P: out.slice(0, 3 * nOut), remap };
}

/** The original string-keyed weld, kept for grids too large for integer keys. */
function weldByString(positions: ArrayLike<number>, eps: number): { P: Float64Array; remap: Uint32Array } {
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

/**
 * Weld, label and check the mesh. Throws MeshDefectError (see gate.ts) for a mesh that is not a closed, orientable
 * solid, and turns its triangles to a consistent outward winding when it can.
 */
export function buildModel(mesh: ReviewMesh, budget?: Budget, opts: { heal?: boolean; slivers?: boolean } = {}): MeshModel {
  checkFinite(mesh.positions);
  // Stored coordinates may be relative to mesh.origin (kept in double precision): work in part coordinates.
  const o = mesh.origin;
  let maxAbs = 0;
  for (let i = 0; i < mesh.positions.length; i++) maxAbs = Math.max(maxAbs, Math.abs(mesh.positions[i]));
  const pos: ArrayLike<number> = o ? Float64Array.from(mesh.positions, (v, i) => v + o[i % 3]) : mesh.positions;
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
  const { P, remap } = weld(pos, eps, budget);
  const limit = healLimit(diag, maxAbs);

  const triCount = mesh.indices.length / 3;
  const T = new Uint32Array(mesh.indices.length);
  const triFace = new Int32Array(triCount).fill(-1);
  const faces: MeshFace[] = [];
  mesh.faceGroups.forEach((g, gi) => {
    const face: MeshFace = { index: gi, faceId: g.faceId, tris: [], verts: [], area: 0, kind: mesh.faceKinds?.[g.faceId] ?? null };
    for (let k = g.start / 3; k < (g.start + g.count) / 3; k++) {
      budget?.tick();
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
    budget?.tick();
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
  /** The mesh again, from repaired triangles (P, T2; parent: the input triangle each comes from), in the input's faces. */
  const remesh = (P2: Float64Array, T2: Uint32Array, parent: Uint32Array): ReviewMesh => {
    const byFace: number[][] = faces.map(() => []);
    for (let i = 0; i < parent.length; i++) byFace[triFace[parent[i]]].push(i);
    const indices = new Uint32Array(T2.length);
    const faceGroups: ReviewMesh["faceGroups"] = [];
    let k = 0;
    byFace.forEach((tris, gi) => {
      faceGroups.push({ start: k, count: tris.length * 3, faceId: faces[gi].faceId });
      for (const t of tris) for (let c = 0; c < 3; c++) indices[k++] = T2[3 * t + c];
    });
    const positions = o ? Float32Array.from(P2, (v, i) => v - o[i % 3]) : Float32Array.from(P2);
    return { positions, indices, faceGroups, ...(mesh.faceKinds ? { faceKinds: mesh.faceKinds } : {}), ...(o ? { origin: o } : {}) };
  };
  // Slivers first (heal.ts): a closed mesh can hold them, and they would split faces.
  const sliverNotes: string[] = [];
  if (opts.slivers !== false) {
    const sv = repairSlivers(P, T, limit, budget);
    if (sv?.repaired) {
      const m = buildModel(remesh(sv.P, sv.T, sv.parent), budget, { ...opts, slivers: false });
      m.notes.unshift(...sv.notes);
      return m;
    }
    if (sv) sliverNotes.push(...sv.notes);
  }
  let gate: ReturnType<typeof gateMesh>;
  try {
    gate = gateMesh(P, T, N, triArea, eps, budget, limit.mm);
  } catch (e) {
    // Open edges: heal the cracks (heal.ts) and build again from the healed mesh, or refuse with what is still open.
    if (!(e instanceof MeshDefectError) || e.defect !== "open" || opts.heal === false) throw e;
    const h = healMesh(P, T, limit, budget);
    const m = buildModel(remesh(h.P, h.T, h.parent), budget, { heal: false });
    m.notes.unshift(h.note);
    return m;
  }
  const { flipped } = gate;
  const notes = [...sliverNotes, ...gate.notes];
  // Vertices of each face in order of first use (a stamp per vertex instead of a Set, same order).
  const stamp = new Int32Array(P.length / 3).fill(-1);
  for (const f of faces) {
    const vs: number[] = [];
    for (const t of f.tris) {
      budget?.tick();
      f.area += triArea[t];
      for (let k = 0; k < 3; k++) {
        const v = T[3 * t + k];
        if (stamp[v] !== f.index) {
          stamp[v] = f.index;
          vs.push(v);
        }
      }
    }
    f.verts = vs;
  }
  return { P, T, triFace, N, triArea, faces, bbox: { min, max }, diag, eps, notes, flipped, source: mesh, limit, maxAbs };
}
