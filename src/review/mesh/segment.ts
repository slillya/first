// STL support: parse binary or ASCII STL, and split a bare triangle mesh into
// faces (planes, cylinders, other) so the recognizer sees the same structure as
// a B-rep mesh. Region growing on the dihedral angle, then planar faces are
// peeled out of regions that blend smoothly into curved ones (tangent fillets).
import { Budget, type BudgetOptions } from "../budget";
import type { ReviewMesh } from "../types";
import { fitFace } from "./fit";
import { buildModel, type MeshFace, type MeshModel } from "./model";
import type { Vec3 } from "../types";

export { RecognizeTimeoutError } from "../budget";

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

export interface SegmentOptions extends BudgetOptions {
  /** Positions are relative to this point (kept in double precision); the output mesh carries it on. */
  origin?: Vec3;
  /** Neighbouring triangles join a region below this dihedral angle. Default 20 degrees. */
  smoothDeg?: number;
  /** Normals within this angle make one planar face when peeling planes. Default 0.5 degree. */
  planeDeg?: number;
  /** A peeled plane must hold at least this share of its region's area. Default 0.1. */
  minPlaneShare?: number;
  /**
   * ... or have triangles at least this many times the region's median triangle on average (a CAD-exported flat face
   * is a few large triangles beside the many small ones of the fillet it blends into). Default 20; the sweep over the
   * golden soups and the pose fixtures is in the package-105 report.
   */
  minPlaneFacets?: number;
}

function adjacency(m: MeshModel, budget: Budget): Int32Array {
  // Three neighbours per triangle (-1 on a boundary or non-manifold edge).
  const nTri = m.T.length / 3;
  const nV = m.P.length / 3;
  const adj = new Int32Array(nTri * 3).fill(-1);
  const edges = new Map<number, number>();
  for (let t = 0; t < nTri; t++)
    for (let e = 0; e < 3; e++) {
      budget.tick();
      const a = m.T[3 * t + e], b = m.T[3 * t + ((e + 1) % 3)];
      const key = a < b ? a * nV + b : b * nV + a;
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

/**
 * Turn a bare triangle mesh into a ReviewMesh with one face group per recognised surface.
 * With `budgetMs` or `deadline` in the options it throws RecognizeTimeoutError when the time runs out.
 */
export function segmentMesh(positions: Float32Array, indices: Uint32Array, opts: SegmentOptions = {}): ReviewMesh {
  const budget = new Budget(opts);
  try {
    return segmentWithin(positions, indices, opts, budget);
  } finally {
    budget.report();
  }
}

function segmentWithin(positions0: Float32Array, indices0: Uint32Array, opts: SegmentOptions, budget: Budget): ReviewMesh {
  budget.stage = "segment: welding and checking the mesh";
  budget.check();
  const all = buildModel({ positions: positions0, indices: indices0, faceGroups: [{ start: 0, count: indices0.length, faceId: 0 }], ...(opts.origin ? { origin: opts.origin } : {}) }, budget);
  // The mesh the model was built from: the input, or the input with its cracks healed (heal.ts).
  const { positions, indices } = all.source;
  const nTri = indices.length / 3;
  budget.stage = "segment: adjacency";
  const adj = adjacency(all, budget);
  const N = all.N, triArea = all.triArea;
  const cosSmooth = Math.cos(((opts.smoothDeg ?? 20) * Math.PI) / 180);
  const cosPlane = Math.cos(((opts.planeDeg ?? 0.5) * Math.PI) / 180);
  const minShare = opts.minPlaneShare ?? 0.1;
  const region = new Int32Array(nTri).fill(-1);
  /** dot(triNormal(a), triNormal(b)) with the same order of operations */
  const ndot = (a: number, b: number) => N[3 * a] * N[3 * b] + N[3 * a + 1] * N[3 * b + 1] + N[3 * a + 2] * N[3 * b + 2];

  // Breadth-first region growing; the order of the returned triangles is the order of the output faces.
  const grow = (seed: number, id: number, ok: (from: number, to: number) => boolean): number[] => {
    const out = [seed];
    region[seed] = id;
    for (let i = 0; i < out.length; i++) {
      const t = out[i];
      for (let e = 0; e < 3; e++) {
        const u = adj[3 * t + e];
        if (u < 0 || region[u] !== -1 || !ok(t, u)) continue;
        region[u] = id;
        out.push(u);
      }
    }
    budget.tick(out.length);
    return out;
  };

  budget.stage = "segment: smooth regions";
  const faces: number[][] = [];
  const smoothRegions: number[][] = [];
  const smoothOk = (a: number, b: number) => ndot(a, b) >= cosSmooth;
  for (let t = 0; t < nTri; t++) {
    if (region[t] !== -1) continue;
    smoothRegions.push(grow(t, -2 - smoothRegions.length, smoothOk));
  }

  // A region's fit is the fit of a model built from its triangles alone. That model welds the same positions with
  // the same tolerance, so it has the same vertices, normals, areas and diagonal: the fit is made on the whole
  // model with a face of the region's triangles, in the same order.
  const stamp = new Int32Array(all.P.length / 3).fill(-1);
  const fitsAs = (tris: number[], tag: number) => {
    const verts: number[] = [];
    let area = 0;
    for (const t of tris) {
      area += triArea[t];
      for (let k = 0; k < 3; k++) {
        const v = all.T[3 * t + k];
        if (stamp[v] !== tag) {
          stamp[v] = tag;
          verts.push(v);
        }
      }
    }
    budget.tick(tris.length);
    const face: MeshFace = { index: 0, faceId: 0, tris, verts, area, kind: null };
    return fitFace(all, face).kind;
  };

  budget.stage = "segment: fitting and peeling planes";
  const inRegion = new Int32Array(nTri).fill(-1);
  const rejectedBy = new Int32Array(nTri).fill(-1);
  // Normals within the plane angle are within this chord of each other: a 3D grid of normals with cells this
  // wide bounds the area a planar patch could reach, so most patches that would be rejected are never grown.
  const chord = cosPlane > 0 ? Math.sqrt(2 - 2 * cosPlane + 1e-12) + 1e-9 : Infinity;
  const cellW = 2 * chord;
  const G = Number.isFinite(cellW) ? Math.ceil(2.5 / cellW) + 1 : 0;
  // Monotone, so a clamped query range still covers every clamped cell it should.
  const cellOf = (x: number) => Math.min(G - 1, Math.max(0, Math.floor((x + 1.25) / cellW)));
  smoothRegions.forEach((tris, ri) => {
    if (fitsAs(tris, ri) !== "other") {
      faces.push(tris);
      return;
    }
    // Peel planar faces out of a mixed region, largest triangles first.
    for (const t of tris) {
      region[t] = -1;
      inRegion[t] = ri;
    }
    const area = tris.reduce((a, t) => a + triArea[t], 0);
    const need = minShare * area;
    // A flat face exported from CAD is a few large triangles; the fillets it blends into are many small ones. A patch
    // whose own triangles are on average this many times the region's median triangle is a plane whatever its share.
    const areas = tris.map((t) => triArea[t]).sort((a, b) => a - b);
    const bigFacet = (opts.minPlaneFacets ?? 20) * areas[areas.length >> 1];
    const order = tris.slice().sort((a, b) => triArea[b] - triArea[a]);
    // Area per normal cell (triangles whose normal cannot pass the test are left out).
    const cells = new Map<number, number>();
    const keyOf = (t: number) => {
      const x = N[3 * t], y = N[3 * t + 1], z = N[3 * t + 2];
      if (!(Math.abs(x) <= 1.0001 && Math.abs(y) <= 1.0001 && Math.abs(z) <= 1.0001) || x * x + y * y + z * z < 0.5) return -1;
      return cellOf(x) + G * (cellOf(y) + G * cellOf(z));
    };
    if (G) for (const t of tris) {
      const k = keyOf(t);
      if (k >= 0) cells.set(k, (cells.get(k) ?? 0) + triArea[t]);
    }
    /** Upper bound on the area of unclaimed region triangles whose normal is within the plane angle of t's. */
    const reach = (t: number) => {
      if (!G) return Infinity;
      const x = N[3 * t], y = N[3 * t + 1], z = N[3 * t + 2];
      if (keyOf(t) < 0) return triArea[t];
      let sum = 0;
      for (let cx = cellOf(x - chord); cx <= cellOf(x + chord); cx++)
        for (let cy = cellOf(y - chord); cy <= cellOf(y + chord); cy++)
          for (let cz = cellOf(z - chord); cz <= cellOf(z + chord); cz++) sum += cells.get(cx + G * (cy + G * cz)) ?? 0;
      return Math.max(sum, triArea[t]);
    };
    const inThis = (u: number) => inRegion[u] === ri;
    for (const seed of order) {
      if (region[seed] !== -1) continue;
      budget.tick();
      // Exact shortcuts: a patch that cannot reach the area is rejected unseen, and a seed inside a rejected patch
      // with the very same normal would grow a subset of that patch (claims only remove triangles).
      if (reach(seed) + 1e-9 * area < need && triArea[seed] < bigFacet) continue;
      const r = rejectedBy[seed];
      if (r >= 0 && N[3 * r] === N[3 * seed] && N[3 * r + 1] === N[3 * seed + 1] && N[3 * r + 2] === N[3 * seed + 2]) continue;
      const plane = grow(seed, 1e9, (_a, b) => inThis(b) && ndot(seed, b) >= cosPlane);
      const pa = plane.reduce((a, t) => a + triArea[t], 0);
      if (pa >= need || pa >= bigFacet * plane.length) {
        faces.push(plane);
        for (const t of plane) {
          region[t] = faces.length; // claimed
          if (G) {
            const k = keyOf(t);
            if (k >= 0) cells.set(k, cells.get(k)! - triArea[t]);
          }
        }
      } else
        for (const t of plane) {
          region[t] = -1;
          rejectedBy[t] = seed;
        }
    }
    // The rest: connected leftovers become faces of their own.
    for (const seed of tris) {
      if (region[seed] !== -1) continue;
      faces.push(grow(seed, 2e9, (_a, u) => inThis(u)));
    }
  });
  budget.stage = "segment: output";
  budget.check();
  const outIdx = new Uint32Array(indices.length);
  const faceGroups: ReviewMesh["faceGroups"] = [];
  let k = 0;
  faces.forEach((tris, id) => {
    faceGroups.push({ start: k, count: tris.length * 3, faceId: id });
    for (const t of tris) {
      // The gate's repairs: a reversed triangle is written the other way round.
      const r = all.flipped?.[t] ? 1 : 0;
      outIdx[k++] = indices[3 * t];
      outIdx[k++] = indices[3 * t + 1 + r];
      outIdx[k++] = indices[3 * t + 2 - r];
    }
  });
  return { positions, indices: outIdx, faceGroups, ...(all.notes.length ? { notes: all.notes } : {}), ...(all.source.origin ? { origin: all.source.origin } : {}) };
}

/** STL bytes straight to recognizer input. */
export function reviewMeshFromSTL(data: ArrayBuffer | Uint8Array, opts?: SegmentOptions): ReviewMesh {
  const { positions, indices } = parseSTL(data);
  return segmentMesh(positions, indices, opts);
}
