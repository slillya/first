// One gate for bad meshes, run on the welded mesh before anything is measured (segmentation and recognition
// both build their model through it). It either returns a closed, consistently and outward-wound mesh, with a
// note for every repair it made, or throws MeshDefectError. No feature is ever reported for a mesh that fails.
//
// - Non-finite coordinates: error.
// - Triangles with a repeated vertex carry no surface: ignored here. Thin ones with three distinct vertices count.
// - An edge used by one triangle (open) or by more than two (non-manifold): error, with the count.
// - Winding: made consistent across each shell by propagation over its edges; a shell that cannot be (one-sided,
//   like a Moebius band) is an error.
// - Orientation: an outermost shell must enclose positive volume; one wound inside out is turned over, with a note.
//   A shell inside another is a void when it is wound against its container; wound the same way it is a second
//   body inside the first: error. Nesting is decided by one ray per shell (from its lexicographically smallest
//   vertex), so two bodies that overlap are caught only when that vertex lies inside the other one.
// - Open edges are first healed (heal.ts, called by buildModel); the gate refuses only what healing leaves open.
import type { Budget } from "../budget";
import type { Vec3 } from "../types";
import { BVH } from "./bvh";
import type { MeshModel } from "./model";

export type MeshDefect = "non-finite" | "open" | "non-manifold" | "non-orientable" | "nested-body";

/** The mesh cannot be analysed as a solid. `count` is the number of offending items (coordinates, edges, shells). */
export class MeshDefectError extends Error {
  readonly code = "MESH_DEFECT";
  constructor(
    readonly defect: MeshDefect,
    readonly count: number,
    message: string,
  ) {
    super(message);
    this.name = "MeshDefectError";
  }
}

/** Throws for a non-finite coordinate among the positions. */
export function checkFinite(positions: ArrayLike<number>): void {
  let bad = 0;
  for (let i = 0; i < positions.length; i++) if (!Number.isFinite(positions[i])) bad++;
  if (bad) throw new MeshDefectError("non-finite", bad, `the mesh has ${bad} non-finite coordinate${bad === 1 ? "" : "s"} (NaN or infinity); it cannot be analysed`);
}

export interface GateResult {
  /** Repairs made, in words, for the result */
  notes: string[];
  /** Triangles whose winding was reversed (1), or null when none was */
  flipped: Uint8Array | null;
}

/**
 * Check and orient the welded triangles T (vertex indices into P) in place: reversed triangles get their last two
 * indices swapped and their normals N negated. `eps` is the weld tolerance.
 */
export function gateMesh(P: Float64Array, T: Uint32Array, N: Float64Array, triArea: Float64Array, eps: number, budget?: Budget): GateResult {
  const nTri = T.length / 3;
  const nV = P.length / 3;
  const notes: string[] = [];
  if (!nTri) return { notes, flipped: null };

  // A triangle with a repeated vertex (welded together) has no surface and no edge of the solid: ignored here. A
  // thin triangle with three distinct vertices is kept, however thin: on a finely meshed curve, triangles thinner
  // than the weld tolerance are part of the surface, and dropping them would open the edges around them.
  const live = new Uint8Array(nTri);
  for (let t = 0; t < nTri; t++) {
    const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
    budget?.tick();
    if (a === b || b === c || a === c) continue;
    live[t] = 1;
  }

  // Half-edges h = 3t + e (from T[3t+e] to the next corner) of live triangles, grouped by undirected edge with two
  // stable counting sorts (by the larger vertex, then the smaller): linear in the mesh, no map of edges.
  const H = 3 * nTri;
  const lowV = (h: number) => Math.min(T[h], T[h - (h % 3) + ((h % 3) + 1) % 3]);
  const highV = (h: number) => Math.max(T[h], T[h - (h % 3) + ((h % 3) + 1) % 3]);
  const countingSort = (src: Uint32Array, n: number, key: (h: number) => number): Uint32Array => {
    const count = new Uint32Array(nV + 1);
    for (let i = 0; i < n; i++) count[key(src[i]) + 1]++;
    for (let v = 0; v < nV; v++) count[v + 1] += count[v];
    const out = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      out[count[key(src[i])]++] = src[i];
      if ((i & 4095) === 0) budget?.tick(4096);
    }
    return out;
  };
  let nLive = 0;
  const halves = new Uint32Array(H);
  for (let t = 0; t < nTri; t++) if (live[t]) for (let e = 0; e < 3; e++) halves[nLive++] = 3 * t + e;
  const sorted = countingSort(countingSort(halves, nLive, highV), nLive, lowV);
  // Neighbours across each edge, with whether the pair is wound consistently (they run the edge opposite ways).
  const nbr = new Int32Array(H).fill(-1);
  const same = new Uint8Array(H);
  const from = (h: number) => T[h];
  let open = 0, multi = 0;
  for (let i = 0; i < nLive; ) {
    const lo0 = lowV(sorted[i]), hi0 = highV(sorted[i]);
    let j = i + 1;
    while (j < nLive && lowV(sorted[j]) === lo0 && highV(sorted[j]) === hi0) j++;
    if (j - i === 1) open++;
    else if (j - i > 2) multi++;
    else {
      const h1 = sorted[i], h2 = sorted[i + 1];
      const consistent = from(h1) !== from(h2);
      nbr[h1] = (h2 - (h2 % 3)) / 3;
      nbr[h2] = (h1 - (h1 % 3)) / 3;
      same[h1] = same[h2] = consistent ? 1 : 0;
    }
    budget?.tick(j - i);
    i = j;
  }
  if (open)
    throw new MeshDefectError(
      "open",
      open,
      `the mesh is not closed: ${open} edge${open === 1 ? " is" : "s are"} used by only one triangle (holes or gaps in the surface); it does not enclose a solid`,
    );
  if (multi)
    throw new MeshDefectError(
      "non-manifold",
      multi,
      `the mesh is not a manifold: ${multi} edge${multi === 1 ? " is" : "s are"} shared by more than two triangles (bodies touching along an edge or face, or duplicated triangles)`,
    );

  // Propagate a winding over each shell: flip[t] = 1 means t is reversed relative to its shell's seed.
  const shell = new Int32Array(nTri).fill(-1);
  const flip = new Uint8Array(nTri);
  const shells: number[][] = [];
  for (let seed = 0; seed < nTri; seed++) {
    if (!live[seed] || shell[seed] >= 0) continue;
    const id = shells.length;
    const list = [seed];
    shell[seed] = id;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      budget?.tick();
      for (let e = 0; e < 3; e++) {
        const u = nbr[3 * t + e];
        if (u < 0) continue;
        const want = same[3 * t + e] ? flip[t] : 1 - flip[t];
        if (shell[u] < 0) {
          shell[u] = id;
          flip[u] = want;
          list.push(u);
        } else if (flip[u] !== want)
          throw new MeshDefectError("non-orientable", 1, "the mesh is one-sided (it cannot be given a consistent inside and outside); it does not enclose a solid");
      }
    }
    shells.push(list);
  }
  // The larger part of a shell keeps its winding: the triangles that disagreed with it are the ones reversed.
  let reversed = 0;
  for (const list of shells) {
    let k = 0;
    for (const t of list) k += flip[t];
    if (2 * k > list.length) for (const t of list) flip[t] = 1 - flip[t];
    for (const t of list) reversed += flip[t];
  }
  if (reversed) notes.push(`The triangle winding was inconsistent: ${reversed} triangle${reversed === 1 ? " was" : "s were"} turned to agree with their neighbours.`);

  // Signed volume and bounds of each shell, with the propagated winding.
  const S = shells.length;
  const vol = new Float64Array(S);
  const lo = new Float64Array(3 * S).fill(Infinity), hi = new Float64Array(3 * S).fill(-Infinity);
  const corner = (t: number, k: number) => T[3 * t + (flip[t] && k ? 3 - k : k)];
  shells.forEach((list, s) => {
    let v = 0;
    for (const t of list) {
      budget?.tick();
      const a = corner(t, 0), b = corner(t, 1), c = corner(t, 2);
      const ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2];
      const bx = P[3 * b], by = P[3 * b + 1], bz = P[3 * b + 2];
      const cx = P[3 * c], cy = P[3 * c + 1], cz = P[3 * c + 2];
      v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
      for (const w of [a, b, c])
        for (let k = 0; k < 3; k++) {
          lo[3 * s + k] = Math.min(lo[3 * s + k], P[3 * w + k]);
          hi[3 * s + k] = Math.max(hi[3 * s + k], P[3 * w + k]);
        }
    }
    vol[s] = v;
  });

  // Nesting, bounding boxes first: only shells whose boxes meet can hold one another (a sweep along x finds those
  // pairs). Then one ray per shell that has such a neighbour, from its lexicographically smallest vertex along a
  // fixed skew direction, through a BVH of all the triangles: the shells it crosses an odd number of times hold it.
  // Cost: the BVH (n log n in the triangles, built only when a pair of boxes meets) plus one ray per such shell.
  const containers: number[][] = shells.map(() => []);
  if (S > 1) {
    const candidates: number[][] = shells.map(() => []);
    const boxVol = (s: number) => (hi[3 * s] - lo[3 * s]) * (hi[3 * s + 1] - lo[3 * s + 1]) * (hi[3 * s + 2] - lo[3 * s + 2]);
    const meets = (b: number, a: number) => {
      for (let k = 0; k < 3; k++) if (lo[3 * a + k] > hi[3 * b + k] + eps || hi[3 * a + k] < lo[3 * b + k] - eps) return false;
      return true;
    };
    const byX = Array.from({ length: S }, (_, s) => s).sort((x, y) => lo[3 * x] - lo[3 * y] || x - y);
    const active: number[] = [];
    let any = false;
    for (const a of byX) {
      budget?.tick(1 + active.length);
      let w = 0;
      for (const b of active) if (hi[3 * b] >= lo[3 * a] - eps) active[w++] = b;
      active.length = w;
      for (const b of active)
        if (meets(a, b)) {
          // Either may hold the other, unless one box is the larger in every direction.
          candidates[a].push(b);
          candidates[b].push(a);
          any = true;
        }
      active.push(a);
    }
    if (any) {
      const liveTris: number[] = [];
      for (let t = 0; t < nTri; t++) if (live[t]) liveTris.push(t);
      const LT = new Uint32Array(3 * liveTris.length);
      liveTris.forEach((t, i) => LT.set(T.subarray(3 * t, 3 * t + 3), 3 * i));
      const bvh = new BVH({ P, T: LT } as unknown as MeshModel, budget);
      const dir: Vec3 = [0.5773, 0.5774, 0.57735];
      const hits = new Int32Array(S);
      for (let a = 0; a < S; a++) {
        if (!candidates[a].length) continue;
        // A shell can only lie in a shell whose box holds its own; by volume, a larger box first.
        const cand = candidates[a].filter((b) => boxVol(b) >= boxVol(a) && (boxVol(b) > boxVol(a) || b < a));
        if (!cand.length) continue;
        let v0 = T[3 * shells[a][0]];
        for (const t of shells[a])
          for (let k = 0; k < 3; k++) {
            const v = T[3 * t + k];
            for (let c = 0; c < 3; c++) {
              if (P[3 * v + c] === P[3 * v0 + c]) continue;
              if (P[3 * v + c] < P[3 * v0 + c]) v0 = v;
              break;
            }
          }
        for (const b of cand) hits[b] = 0;
        bvh.forEachHit([P[3 * v0], P[3 * v0 + 1], P[3 * v0 + 2]], dir, (i) => {
          hits[shell[liveTris[i]]]++;
        }, 1e-12 * (1 + Math.abs(P[3 * v0]) + Math.abs(P[3 * v0 + 1]) + Math.abs(P[3 * v0 + 2])));
        for (const b of cand) if (hits[b] % 2 === 1) containers[a].push(b);
      }
    }
  }
  // Outermost first; a shell's own container is the deepest one holding it.
  const depth = containers.map((c) => c.length);
  const byDepth = Array.from({ length: S }, (_, s) => s).sort((x, y) => depth[x] - depth[y] || x - y);
  const turned = new Uint8Array(S);
  let insideOut = 0;
  for (const s of byDepth) {
    if (!depth[s]) {
      if (vol[s] < 0) {
        turned[s] = 1;
        insideOut++;
      }
      continue;
    }
    const parent = containers[s].reduce((p, c) => (depth[c] > depth[p] ? c : p), containers[s][0]);
    if (Math.sign(vol[s]) === Math.sign(vol[parent]))
      throw new MeshDefectError(
        "nested-body",
        1,
        "a body lies inside another body (or two bodies overlap): a closed shell inside another is wound the same way, so it is not a void; the part cannot be analysed as one solid",
      );
    turned[s] = turned[parent];
  }
  if (insideOut) notes.push(`The mesh was inside out (${insideOut === S ? "every shell" : `${insideOut} of ${S} shells`}): its normals pointed inward. It was turned outward before the analysis.`);
  for (let s = 0; s < S; s++) if (turned[s]) for (const t of shells[s]) flip[t] = 1 - flip[t];

  let any = false;
  for (let t = 0; t < nTri; t++) {
    budget?.tick();
    if (!flip[t]) continue;
    any = true;
    const b = T[3 * t + 1];
    T[3 * t + 1] = T[3 * t + 2];
    T[3 * t + 2] = b;
    N[3 * t] = -N[3 * t];
    N[3 * t + 1] = -N[3 * t + 1];
    N[3 * t + 2] = -N[3 * t + 2];
  }
  return { notes, flipped: any ? flip : null };
}
