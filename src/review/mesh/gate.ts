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
//   body inside the first: error. Two shells that share a corner, or where a corner of one lies on the other's
//   surface (within the healing limit), touch with no wall between them: error ("touching"). Nesting is decided
//   by ray parity from eleven points of each shell; rays that disagree mean the shells
//   overlap: error. Two or more separate bodies are accepted, with a note.
// - Open edges are first healed (heal.ts, called by buildModel); the gate refuses only what healing leaves open.
import type { Budget } from "../budget";
import type { Vec3 } from "../types";
import { BVH } from "./bvh";
import type { MeshModel } from "./model";

export type MeshDefect = "non-finite" | "open" | "non-manifold" | "non-orientable" | "nested-body" | "sliver" | "touching";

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
export function gateMesh(P: Float64Array, T: Uint32Array, N: Float64Array, triArea: Float64Array, eps: number, budget?: Budget, touch = eps): GateResult {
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

  // Touching at a corner: a vertex used by two shells (after welding) joins them at a point or along an edge, with
  // no wall between them.
  if (S > 1) {
    const vShell = new Int32Array(nV).fill(-1);
    const twice = new Uint8Array(nV);
    let shared = 0;
    for (let t = 0; t < nTri; t++) {
      if (!live[t]) continue;
      if ((t & 1023) === 0) budget?.tick(1024);
      for (let k = 0; k < 3; k++) {
        const v = T[3 * t + k];
        if (vShell[v] < 0) vShell[v] = shell[t];
        else if (vShell[v] !== shell[t] && !twice[v]) {
          twice[v] = 1;
          shared++;
        }
      }
    }
    if (shared)
      throw new MeshDefectError(
        "touching",
        shared,
        `two closed shells touch: ${shared} corner${shared === 1 ? " belongs" : "s belong"} to both (two bodies, or a body and a void, meet at a point or along an edge with no wall between them); the part cannot be analysed as one solid`,
      );
  }

  // Nesting, bounding boxes first: only shells whose boxes meet can touch or hold one another (a sweep along x finds
  // those pairs). For those, through a BVH of all the triangles:
  // - contact over a face: a corner of one shell within `touch` of a triangle of the other (no wall between them);
  // - containment by ray parity, from eleven points of each shell (five centroids of triangles spread over it and
  //   its six extreme corners) along skew directions, against every shell whose box meets its own: it lies in
  //   another when all the rays but one at most cross that one an odd number of times, and outside it when one at
  //   most does; anything between means their surfaces cross (they overlap). An overlap that leaves all eleven
  //   points outside the other shell, both ways, is not seen.
  // Cost: the BVH (n log n, built only when a pair of boxes meets), one box query per corner of those shells, and
  // eleven rays per shell.
  const containers: number[][] = shells.map(() => []);
  if (S > 1) {
    const candidates: number[][] = shells.map(() => []);
    const boxVol = (s: number) => (hi[3 * s] - lo[3 * s]) * (hi[3 * s + 1] - lo[3 * s + 1]) * (hi[3 * s + 2] - lo[3 * s + 2]);
    const meets = (b: number, a: number) => {
      for (let k = 0; k < 3; k++) if (lo[3 * a + k] > hi[3 * b + k] + touch || hi[3 * a + k] < lo[3 * b + k] - touch) return false;
      return true;
    };
    const byX = Array.from({ length: S }, (_, s) => s).sort((x, y) => lo[3 * x] - lo[3 * y] || x - y);
    const active: number[] = [];
    let any = false;
    for (const a of byX) {
      budget?.tick(1 + active.length);
      let w = 0;
      for (const b of active) if (hi[3 * b] >= lo[3 * a] - touch) active[w++] = b;
      active.length = w;
      for (const b of active)
        if (meets(a, b)) {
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
      for (let i = 0; i < liveTris.length; i++) {
        const t = liveTris[i];
        LT[3 * i] = T[3 * t];
        LT[3 * i + 1] = T[3 * t + 1];
        LT[3 * i + 2] = T[3 * t + 2];
      }
      const bvh = new BVH({ P, T: LT } as unknown as MeshModel, budget);
      const isCand = new Uint8Array(S);
      // Contact over a face.
      const seen = new Uint8Array(nV);
      let contact = 0;
      for (let a = 0; a < S && !contact; a++) {
        if (!candidates[a].length) continue;
        for (const b of candidates[a]) isCand[b] = 1;
        for (const t of shells[a]) {
          for (let k = 0; k < 3; k++) {
            const v = T[3 * t + k];
            if (seen[v]) continue;
            seen[v] = 1;
            const px = P[3 * v], py = P[3 * v + 1], pz = P[3 * v + 2];
            bvh.forEachNear([px, py, pz], touch, (i) => {
              const u = liveTris[i];
              if (!isCand[shell[u]]) return;
              const ia = 3 * T[3 * u], ib = 3 * T[3 * u + 1], ic = 3 * T[3 * u + 2];
              // The triangle's own box, then its plane, before the exact distance.
              if (px < Math.min(P[ia], P[ib], P[ic]) - touch || px > Math.max(P[ia], P[ib], P[ic]) + touch) return;
              if (py < Math.min(P[ia + 1], P[ib + 1], P[ic + 1]) - touch || py > Math.max(P[ia + 1], P[ib + 1], P[ic + 1]) + touch) return;
              if (pz < Math.min(P[ia + 2], P[ib + 2], P[ic + 2]) - touch || pz > Math.max(P[ia + 2], P[ib + 2], P[ic + 2]) + touch) return;
              const nx = N[3 * u], ny = N[3 * u + 1], nz = N[3 * u + 2];
              if ((nx || ny || nz) && Math.abs((px - P[ia]) * nx + (py - P[ia + 1]) * ny + (pz - P[ia + 2]) * nz) > touch) return;
              if (pointTriangleDistance(P, [px, py, pz], ia / 3, ib / 3, ic / 3) <= touch) contact++;
            });
          }
          if (contact) break;
        }
        for (const b of candidates[a]) isCand[b] = 0;
      }
      if (contact)
        throw new MeshDefectError(
          "touching",
          1,
          `two closed shells touch over a face: a corner of one lies on the surface of the other (within ${fmtMm(touch)} mm), so two bodies, or a void and the surface around it, meet with no wall between them (a wall of 0 mm); the part cannot be analysed as one solid`,
        );
      // Containment.
      const dirs: Vec3[] = [
        [0.5773, 0.5774, 0.57735],
        [-0.6231, 0.2187, 0.7509],
        [0.3127, -0.8436, 0.4365],
        [-0.4519, -0.5288, -0.7184],
        [0.8121, 0.1932, -0.5505],
      ];
      const hits = new Int32Array(S);
      const votes = new Int32Array(S);
      for (let a = 0; a < S; a++) {
        const cand = candidates[a];
        if (!cand.length) continue;
        for (const b of cand) votes[b] = 0;
        // Origins: five centroids spread over the shell and its six extreme corners (least and greatest x, y, z),
        // so a shell that pokes out of another, or into it, has origins on both sides.
        const n = shells[a].length;
        const origins: Vec3[] = [];
        for (let r = 0; r < 5; r++) {
          const t = shells[a][Math.floor((r * n) / 5)];
          origins.push([0, 1, 2].map((k) => (P[3 * T[3 * t] + k] + P[3 * T[3 * t + 1] + k] + P[3 * T[3 * t + 2] + k]) / 3) as Vec3);
        }
        const ext = [-1, -1, -1, -1, -1, -1];
        for (const t of shells[a])
          for (let c = 0; c < 3; c++) {
            const v = T[3 * t + c];
            for (let k = 0; k < 3; k++) {
              if (ext[2 * k] < 0 || P[3 * v + k] < P[3 * ext[2 * k] + k]) ext[2 * k] = v;
              if (ext[2 * k + 1] < 0 || P[3 * v + k] > P[3 * ext[2 * k + 1] + k]) ext[2 * k + 1] = v;
            }
          }
        for (const v of ext) origins.push([P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
        origins.forEach((o, r) => {
          for (const b of cand) hits[b] = 0;
          bvh.forEachHit(o, dirs[r % dirs.length], (i) => {
            hits[shell[liveTris[i]]]++;
          }, 1e-12 * (1 + Math.abs(o[0]) + Math.abs(o[1]) + Math.abs(o[2])));
          for (const b of cand) if (hits[b] % 2 === 1) votes[b]++;
        });
        for (const b of cand) {
          // Inside: all the rays but one at most; a shell can lie only in one whose box is the larger (by volume;
          // equal boxes cannot hold one another). Outside: one ray at most. Anything between: they overlap.
          const inside = votes[b] >= origins.length - 1;
          if (inside && boxVol(b) > boxVol(a)) containers[a].push(b);
          else if (votes[b] > 1)
            throw new MeshDefectError(
              "nested-body",
              1,
              `two closed shells overlap: of ${origins.length} rays from points on one, ${votes[b]} start inside the other, so their surfaces cross; the part cannot be analysed as one solid`,
            );
        }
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
        "a body lies inside another body: a closed shell inside another is wound the same way, so it is not a void; the part cannot be analysed as one solid",
      );
    turned[s] = turned[parent];
  }
  const outer = byDepth.filter((x) => !depth[x]).length;
  if (outer > 1) notes.push(`The mesh holds ${outer} separate bodies (closed shells, none inside another); they are analysed together as one part.`);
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

const fmtMm = (v: number) => (v >= 0.01 ? Number(v.toPrecision(3)).toString() : v.toExponential(2));

/** Distance from p to the triangle (a, b, c) (vertex indices into P): closest point by region (Ericson 5.1.5). */
function pointTriangleDistance(P: Float64Array, p: Vec3, ia: number, ib: number, ic: number): number {
  const a = [P[3 * ia], P[3 * ia + 1], P[3 * ia + 2]], b = [P[3 * ib], P[3 * ib + 1], P[3 * ib + 2]], c = [P[3 * ic], P[3 * ic + 1], P[3 * ic + 2]];
  const sub = (x: number[], y: number[]) => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
  const dot = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const at = (q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return at(a);
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return at([a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]]);
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return at([a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]]);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return at([b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])]);
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den, w = vc * den;
  return at([a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]);
}
