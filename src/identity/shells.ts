// Shells of a closed, consistently oriented triangle mesh: which way each faces and how they nest. A solid's
// outer shells face outward and its cavities inward; a shell inside a cavity faces outward again. So a shell
// nested inside an odd number of others must face inward, and one inside an even number (none included) outward.
// A mesh that breaks this is not a solid: a body inside another body facing the same way (counted twice by the
// volume), a lone shell turned inside out (which subtracts its volume), or two bodies that cross each other.
// Containment is decided by the winding number (the solid angle of the other shell seen from a point, summed
// over its triangles; Van Oosterom and Strackee, IEEE Trans. Biomed. Eng. 30, 1983), at several points of each
// shell.
import type { Vec3 } from "../review/types";

export interface ShellCheck {
  /** Turn every triangle around (the whole mesh is inside out) */
  flip: boolean;
  /** Signed volume before any flip */
  volume: number;
  /** Remarks that do not stop the input */
  notes: string[];
  /** Reason the mesh is not a solid, if it is not */
  error: string | null;
}

/** Test points per shell; all must agree for a shell to count as inside another. */
const POINTS = 5;

export function checkShells(P: Float64Array, T: Uint32Array, o: Vec3): ShellCheck {
  const nT = T.length / 3;
  // Shells: triangles joined across shared edges (the mesh is closed and manifold along edges).
  const parent = new Int32Array(nT);
  for (let i = 0; i < nT; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const nV = P.length / 3;
  const byEdge = new Map<number, number>();
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const a = T[3 * t + e], b = T[3 * t + ((e + 1) % 3)];
      const key = a < b ? a * nV + b : b * nV + a;
      const u = byEdge.get(key);
      if (u == null) byEdge.set(key, t);
      else parent[find(u)] = find(t);
    }
  const shellOf = new Int32Array(nT);
  const ids = new Map<number, number>();
  for (let t = 0; t < nT; t++) {
    const r = find(t);
    let k = ids.get(r);
    if (k == null) ids.set(r, (k = ids.size));
    shellOf[t] = k;
  }
  const n = ids.size;
  const vol = new Float64Array(n);
  const tris: number[][] = Array.from({ length: n }, () => []);
  const bmin = Array.from({ length: n }, () => [Infinity, Infinity, Infinity]);
  const bmax = Array.from({ length: n }, () => [-Infinity, -Infinity, -Infinity]);
  for (let t = 0; t < nT; t++) {
    const k = shellOf[t];
    tris[k].push(t);
    const a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
    const ax = P[a] - o[0], ay = P[a + 1] - o[1], az = P[a + 2] - o[2];
    const bx = P[b] - o[0], by = P[b + 1] - o[1], bz = P[b + 2] - o[2];
    const cx = P[c] - o[0], cy = P[c + 1] - o[1], cz = P[c + 2] - o[2];
    vol[k] += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    for (const v of [a, b, c])
      for (let j = 0; j < 3; j++) {
        bmin[k][j] = Math.min(bmin[k][j], P[v + j]);
        bmax[k][j] = Math.max(bmax[k][j], P[v + j]);
      }
  }
  const total = vol.reduce((x, y) => x + y, 0);
  const notes: string[] = [];
  if (n === 1) return { flip: total < 0, volume: total, notes, error: null };

  // Vertices used by more than one shell: bodies that touch only at a point.
  const vShell = new Int32Array(nV).fill(-1);
  let shared = 0;
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const v = T[3 * t + e];
      if (vShell[v] < 0) vShell[v] = shellOf[t];
      else if (vShell[v] !== shellOf[t] && vShell[v] >= 0) {
        shared++;
        vShell[v] = -2; // count once
      }
    }
  if (shared) notes.push(`${shared} vertex(es) are shared by two bodies that touch only there; they are taken as separate bodies of one part`);

  // Winding number of shell j around point p (+1 inside an outward shell, -1 inside an inward one).
  const winding = (j: number, p: Vec3): number => {
    let w = 0;
    for (const t of tris[j]) {
      const a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
      const ax = P[a] - p[0], ay = P[a + 1] - p[1], az = P[a + 2] - p[2];
      const bx = P[b] - p[0], by = P[b + 1] - p[1], bz = P[b + 2] - p[2];
      const cx = P[c] - p[0], cy = P[c + 1] - p[1], cz = P[c + 2] - p[2];
      const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz), lc = Math.hypot(cx, cy, cz);
      const det = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
      const den = la * lb * lc + (ax * bx + ay * by + az * bz) * lc + (ax * cx + ay * cy + az * cz) * lb + (bx * cx + by * cy + bz * cz) * la;
      w += 2 * Math.atan2(det, den);
    }
    return w / (4 * Math.PI);
  };
  // Test points: centroids of triangles spread over the shell (never a vertex, which a touching shell may share).
  const points = (k: number): Vec3[] => {
    const list = tris[k];
    const out: Vec3[] = [];
    for (let i = 0; i < Math.min(POINTS, list.length); i++) {
      const t = list[Math.floor((i * list.length) / Math.min(POINTS, list.length))];
      const a = 3 * T[3 * t], b = 3 * T[3 * t + 1], c = 3 * T[3 * t + 2];
      out.push([(P[a] + P[b] + P[c]) / 3, (P[a + 1] + P[b + 1] + P[c + 1]) / 3, (P[a + 2] + P[b + 2] + P[c + 2]) / 3]);
    }
    return out;
  };
  const depth = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const pts = points(i);
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      let inside = 0;
      for (const p of pts) {
        if (p[0] < bmin[j][0] || p[1] < bmin[j][1] || p[2] < bmin[j][2] || p[0] > bmax[j][0] || p[1] > bmax[j][1] || p[2] > bmax[j][2]) continue;
        if (Math.abs(winding(j, p)) > 0.5) inside++;
      }
      if (inside > 0 && inside < pts.length)
        return { flip: false, volume: total, notes, error: "two bodies of the mesh cross each other (one lies partly inside the other), so it does not bound a solid" };
      if (inside === pts.length) depth[i]++;
    }
  }
  // Orientation each shell should have, against the one it has.
  let wrong = 0;
  for (let i = 0; i < n; i++) if ((depth[i] % 2 === 0) !== vol[i] > 0) wrong++;
  if (wrong === n) return { flip: true, volume: total, notes, error: null }; // the whole mesh is inside out
  if (wrong === 0) return { flip: false, volume: total, notes, error: null };
  for (let i = 0; i < n; i++) {
    if ((depth[i] % 2 === 0) === vol[i] > 0) continue;
    if (vol[i] > 0) return { flip: false, volume: total, notes, error: "a body lies inside another body (both face outward), so its volume would be counted twice" };
    return { flip: false, volume: total, notes, error: "one shell of the mesh is inside out (its triangles face inward) but is not a cavity of another body" };
  }
  return { flip: false, volume: total, notes, error: null };
}
