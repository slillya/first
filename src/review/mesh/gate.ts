// One gate for bad meshes, run on the welded mesh before anything is measured (segmentation and recognition
// both build their model through it). It either returns a closed, consistently and outward-wound mesh, with a
// note for every repair it made, or throws MeshDefectError. No feature is ever reported for a mesh that fails.
//
// - Non-finite coordinates: error.
// - Degenerate triangles (a repeated vertex, or height at most the weld tolerance) carry no surface: ignored here.
// - An edge used by one triangle (open) or by more than two (non-manifold): error, with the count.
// - Winding: made consistent across each shell by propagation over its edges; a shell that cannot be (one-sided,
//   like a Moebius band) is an error.
// - Orientation: an outermost shell must enclose positive volume; one wound inside out is turned over, with a note.
//   A shell inside another is a void when it is wound against its container; wound the same way it is a second
//   body inside (or overlapping) the first: error.
import type { Budget } from "../budget";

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

  // Degenerate triangles carry no surface and no edge of the solid.
  const live = new Uint8Array(nTri);
  for (let t = 0; t < nTri; t++) {
    const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
    if (a === b || b === c || a === c) continue;
    let longest = 0;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) longest = Math.max(longest, Math.hypot(P[3 * q] - P[3 * p], P[3 * q + 1] - P[3 * p + 1], P[3 * q + 2] - P[3 * p + 2]));
    // Height = 2 area / longest edge.
    budget?.tick();
    if ((2 * triArea[t]) / (longest || 1) <= eps) continue;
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

  // Nesting: shell a lies inside shell b when b's bounds hold a's and a vertex of a is inside b (ray parity,
  // majority of three skew directions, against b's triangles only).
  const dirs = [
    [0.5773, 0.5774, 0.57735],
    [-0.6231, 0.2187, 0.7509],
    [0.3127, -0.8436, 0.4365],
  ];
  const crossings = (o: number[], d: number[], list: number[]) => {
    let n = 0;
    for (const t of list) {
      budget?.tick();
      const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
      const e1 = [P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]];
      const e2 = [P[3 * c] - P[3 * a], P[3 * c + 1] - P[3 * a + 1], P[3 * c + 2] - P[3 * a + 2]];
      const pv = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
      const det = e1[0] * pv[0] + e1[1] * pv[1] + e1[2] * pv[2];
      if (Math.abs(det) < 1e-300) continue;
      const tv = [o[0] - P[3 * a], o[1] - P[3 * a + 1], o[2] - P[3 * a + 2]];
      const u = (tv[0] * pv[0] + tv[1] * pv[1] + tv[2] * pv[2]) / det;
      if (u < 0 || u > 1) continue;
      const qv = [tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0]];
      const v = (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]) / det;
      if (v < 0 || u + v > 1) continue;
      if ((e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) / det > 0) n++;
    }
    return n;
  };
  const meets = (b: number, a: number) => {
    for (let k = 0; k < 3; k++) if (lo[3 * a + k] > hi[3 * b + k] + eps || hi[3 * a + k] < lo[3 * b + k] - eps) return false;
    return true;
  };
  const insidePoint = (v: number, b: number) => {
    const o = [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
    let votes = 0;
    for (const d of dirs) if (crossings(o, d, shells[b]) % 2 === 1) votes++;
    return votes >= 2;
  };
  // Up to 16 vertices spread over shell a: all inside b, a lies in b; some, the two overlap.
  const OVERLAP = new MeshDefectError(
    "nested-body",
    1,
    "two bodies overlap (one passes through the other's surface); the part cannot be analysed as one solid",
  );
  const inside = (a: number, b: number) => {
    const list = shells[a];
    const k = Math.min(16, list.length);
    let n = 0;
    for (let i = 0; i < k; i++) if (insidePoint(T[3 * list[Math.floor((i * list.length) / k)]], b)) n++;
    if (n && n < k) throw OVERLAP;
    return n === k;
  };
  const containers: number[][] = shells.map(() => []);
  if (S > 1) {
    // Shells by bounding-box volume, largest first: only a larger box can hold a smaller one.
    const boxVol = (s: number) => (hi[3 * s] - lo[3 * s]) * (hi[3 * s + 1] - lo[3 * s + 1]) * (hi[3 * s + 2] - lo[3 * s + 2]);
    const order = Array.from({ length: S }, (_, s) => s).sort((x, y) => boxVol(y) - boxVol(x) || x - y);
    const rank = new Int32Array(S);
    order.forEach((s, i) => (rank[s] = i));
    // Candidates by a sweep along x: only shells whose x ranges overlap can hold one another.
    const byX = Array.from({ length: S }, (_, s) => s).sort((x, y) => lo[3 * x] - lo[3 * y] || x - y);
    const active: number[] = [];
    for (const a of byX) {
      budget?.tick(1 + active.length);
      // Drop shells that end before this one starts (they end before every later one starts too).
      let w = 0;
      for (const b of active) if (hi[3 * b] >= lo[3 * a] - eps) active[w++] = b;
      active.length = w;
      for (const b of active) {
        // Each overlapping pair once: the smaller box may lie in the larger.
        const [small, big] = rank[a] > rank[b] ? [a, b] : [b, a];
        if (meets(big, small) && inside(small, big)) containers[small].push(big);
      }
      active.push(a);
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
