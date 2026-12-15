// Second-tier features built on the base recognition: bosses, same-part
// hole/pin pairs, ribs, inside corners and enclosed voids.
import type {
  BossFeature, CantileverFeature, CoaxialPairFeature, HoleFeature, InsideCornerFeature, RibFeature, ShaftFeature, Vec3, VoidFeature,
} from "../types";
import type { Budget } from "../budget";
import type { CylinderFit, PlaneFit, SurfaceFit } from "./fit";
import { type MeshModel, vertex } from "./model";
import { pairKey, type Topology } from "./topology";
import { add, canonicalDir, cross, dot, madd, norm, round, roundVec, scale, sub } from "./vec";

/** Thresholds for these features. Engineering judgement, not from a standard. */
export const FEATURE_THRESHOLDS = {
  /** Hole and pin are coaxial when their axes agree to this cosine and their axes are this close (fraction of radius) */
  coaxialCos: 0.9995,
  coaxialOffset: 0.01,
  /** A pin inside a hole is reported as a pair only up to this diametral clearance, as a fraction of the pin diameter */
  pairMaxClearance: 0.5,
  /** Rib: length / thickness and height / thickness at least these (shorter is a pad or a step) */
  ribLengthOverT: 3,
  ribHeightOverT: 1,
  /** Rib faces are perpendicular to the wall they stand on within this cosine */
  ribPerp: 0.02,
  /** Ribs are parallel within this cosine for spacing */
  ribParallel: 0.999,
  /** A concave partial cylinder covering at most this fraction of a turn is a fillet */
  filletCoverage: 0.5,
  /** A sharp inside corner folds by more than this (degrees); smaller folds are tessellation steps on a curved surface */
  cornerMinFoldDeg: 20,
};

export interface FeatureInput {
  m: MeshModel;
  fits: SurfaceFit[];
  topo: Topology;
  tol: number;
  /** Median sampled wall thickness per face index, null where no ray found an opposite wall */
  faceThickness: (number | null)[];
  /** Planar wall pairs from the thickness rays (face indices) */
  pairs: { a: number; b: number; t: number }[];
  holes: HoleFeature[];
  shafts: ShaftFeature[];
  cantilevers: CantileverFeature[];
  /** Time budget, checked as the work goes */
  budget?: Budget;
}

const r4 = (v: number) => round(v, 4);

// ---------------------------------------------------------------------------
// Bosses and coaxial pairs

function coaxial(h: HoleFeature, s: ShaftFeature, tol: number): { overlap: number; center: Vec3 } | null {
  const T = FEATURE_THRESHOLDS;
  const a = s.axis;
  if (Math.abs(dot(h.axis, a)) < T.coaxialCos) return null;
  const d = sub(h.center, s.center);
  const off = sub(d, scale(a, dot(d, a)));
  const r = Math.min(h.diameter, s.diameter) / 2;
  if (Math.hypot(...off) > Math.max(tol, T.coaxialOffset * r)) return null;
  const hc = dot(d, a);
  const lo = Math.max(-s.length / 2, hc - h.depth / 2), hi = Math.min(s.length / 2, hc + h.depth / 2);
  if (hi - lo <= tol) return null;
  return { overlap: hi - lo, center: madd(s.center, a, (lo + hi) / 2) };
}

/**
 * The holes (in order) that can be coaxial with shaft s: an axial overlap needs the centres within
 * (s.length + hole depth) / 2 along the axis, and the offset test within max(tol, 1% of the radius) across it.
 * A grid of hole centres finds them; with few pairs, or a query wider than the grid, every hole is returned.
 */
function holesNear(inp: FeatureInput): (s: ShaftFeature) => HoleFeature[] {
  const holes = inp.holes;
  const all = () => holes;
  if (holes.length * inp.shafts.length <= 4096) return all;
  let dMax = 0, big = 0;
  for (const h of holes) {
    dMax = Math.max(dMax, h.depth);
    big = Math.max(big, ...h.center.map(Math.abs));
  }
  for (const sh of inp.shafts) big = Math.max(big, ...sh.center.map(Math.abs));
  // Axes are rounded to 4 decimals, so not quite unit: 1% more along the axis covers that.
  const reach = (s: ShaftFeature) => 1.01 * (s.length / 2 + dMax / 2) + Math.max(inp.tol, (FEATURE_THRESHOLDS.coaxialOffset * s.diameter) / 2) + 1e-6 * (1 + big);
  let cell = 0;
  for (const sh of inp.shafts) cell = Math.max(cell, reach(sh));
  if (!(cell > 0 && Number.isFinite(cell))) return all;
  cell = Math.max(cell / 4, 1e-6);
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const grid = new Map<string, number[]>();
  holes.forEach((h, k) => {
    const c = key(Math.floor(h.center[0] / cell), Math.floor(h.center[1] / cell), Math.floor(h.center[2] / cell));
    const l = grid.get(c);
    if (l) l.push(k);
    else grid.set(c, [k]);
  });
  return (s: ShaftFeature) => {
    const r = reach(s);
    const lo = s.center.map((x) => Math.floor((x - r) / cell)), hi = s.center.map((x) => Math.floor((x + r) / cell));
    if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) > holes.length) return holes;
    const ks: number[] = [];
    for (let x = lo[0]; x <= hi[0]; x++)
      for (let y = lo[1]; y <= hi[1]; y++)
        for (let z = lo[2]; z <= hi[2]; z++) {
          const l = grid.get(key(x, y, z));
          if (l) for (const k of l) if (Math.hypot(...sub(holes[k].center, s.center)) <= r) ks.push(k);
        }
    return ks.sort((p, q) => p - q).map((k) => holes[k]);
  };
}

export function bossesAndPairs(inp: FeatureInput): (BossFeature | CoaxialPairFeature)[] {
  const out: (BossFeature | CoaxialPairFeature)[] = [];
  let nb = 0, np = 0;
  const near = holesNear(inp);
  for (const s of inp.shafts)
    for (const h of near(s)) {
      inp.budget?.tick();
      const c = coaxial(h, s, inp.tol);
      if (!c) continue;
      if (h.diameter < s.diameter) {
        out.push({
          type: "boss", id: `boss-${++nb}`,
          outerDiameter: s.diameter, holeDiameter: h.diameter, wall: r4((s.diameter - h.diameter) / 2),
          height: s.length, holeDepth: h.depth,
          axis: s.axis, center: s.center, shaftId: s.id, holeId: h.id,
          faceIds: [...s.faceIds, ...h.faceIds],
        });
      } else {
        const clearance = h.diameter - s.diameter;
        if (clearance > FEATURE_THRESHOLDS.pairMaxClearance * s.diameter) continue;
        out.push({
          type: "coaxial-pair", id: `pair-${++np}`,
          holeDiameter: h.diameter, shaftDiameter: s.diameter, clearance: r4(clearance), overlap: r4(c.overlap),
          axis: s.axis, center: roundVec(c.center), shaftId: s.id, holeId: h.id,
          faceIds: [...s.faceIds, ...h.faceIds],
        });
      }
    }
  return out;
}

// ---------------------------------------------------------------------------
// Ribs

const isFillet = (f: SurfaceFit): f is CylinderFit => f.kind === "cylinder" && f.concave && f.coverage <= FEATURE_THRESHOLDS.filletCoverage;

/** Faces next to face i, looking through one fillet face. */
function neighboursThroughFillet(inp: FeatureInput, i: number): Set<number> {
  const out = new Set<number>();
  for (const j of inp.topo.faceNeighbours.get(i) ?? []) {
    out.add(j);
    if (isFillet(inp.fits[j])) for (const k of inp.topo.faceNeighbours.get(j) ?? []) if (k !== i) out.add(k);
  }
  return out;
}

export function ribs(inp: FeatureInput): RibFeature[] {
  const { m, fits, tol } = inp;
  const T = FEATURE_THRESHOLDS;
  const inCantilever = new Set(inp.cantilevers.flatMap((c) => c.faceIds));
  const seen = new Set<string>();
  type Found = RibFeature & { wall: number; lenAxis: Vec3; lenRange: [number, number] };
  const found: Found[] = [];
  for (const p of inp.pairs.slice().sort((x, y) => x.t - y.t)) {
    inp.budget?.tick(1 + m.faces[p.a].verts.length + m.faces[p.b].verts.length);
    const key = pairKey(p.a, p.b);
    if (seen.has(key)) continue;
    seen.add(key);
    const fa = fits[p.a] as PlaneFit, fb = fits[p.b] as PlaneFit;
    if (inCantilever.has(m.faces[p.a].faceId) && inCantilever.has(m.faces[p.b].faceId)) continue;
    const na = fa.normal;
    const nbA = neighboursThroughFillet(inp, p.a), nbB = neighboursThroughFillet(inp, p.b);
    for (const w of nbA) {
      if (!nbB.has(w) || w === p.a || w === p.b) continue;
      const fw = fits[w];
      if (fw.kind !== "plane" || Math.abs(dot(fw.normal, na)) > T.ribPerp) continue;
      const nw = fw.normal;
      const u = norm(cross(nw, na));
      // Rib material stands on the outward side of W.
      let hMin = Infinity, hMax = -Infinity, uMin = Infinity, uMax = -Infinity;
      for (const v of [...m.faces[p.a].verts, ...m.faces[p.b].verts]) {
        const q = vertex(m, v);
        const h = dot(nw, q) - fw.d;
        hMin = Math.min(hMin, h);
        hMax = Math.max(hMax, h);
        uMin = Math.min(uMin, dot(u, q));
        uMax = Math.max(uMax, dot(u, q));
      }
      if (hMin < -tol * 5) continue;
      const height = hMax, length = uMax - uMin;
      if (height < T.ribHeightOverT * p.t || length < T.ribLengthOverT * p.t) continue;
      // Centre: middle of face a's extent, half a thickness inside.
      const c0 = scale(m.faces[p.a].verts.reduce<Vec3>((acc, v) => add(acc, vertex(m, v)), [0, 0, 0]), 1 / m.faces[p.a].verts.length);
      let center = madd(c0, na, -p.t / 2);
      center = madd(center, nw, height / 2 - (dot(nw, center) - fw.d));
      center = madd(center, u, (uMin + uMax) / 2 - dot(u, center));
      const faces = new Set([p.a, p.b]);
      for (const k of nbA) if (nbB.has(k) && k !== w && fits[k].kind === "plane") faces.add(k);
      for (const k of [...nbA, ...nbB]) if (isFillet(fits[k])) faces.add(k);
      found.push({
        type: "rib", id: "", thickness: r4(p.t), height: r4(height), length: r4(length),
        wallThickness: r4(inp.faceThickness[w] ?? 0), spacing: null,
        normal: roundVec(canonicalDir(na)), center: roundVec(center),
        faceIds: [...faces].map((i) => m.faces[i].faceId),
        wall: w, lenAxis: u, lenRange: [uMin, uMax],
      });
      break;
    }
  }
  // Ribs on the same wall, in order (the spacing looks only at those).
  const byWall = new Map<number, Found[]>();
  for (const r of found) {
    const l = byWall.get(r.wall);
    if (l) l.push(r);
    else byWall.set(r.wall, [r]);
  }
  return found.map((r, i) => {
    let spacing: number | null = null;
    for (const o of byWall.get(r.wall)!) {
      if (o === r || o.wall !== r.wall || Math.abs(dot(o.normal, r.normal)) < T.ribParallel) continue;
      // Count only ribs that run alongside each other.
      const oc = dot(r.lenAxis, o.center);
      const lo = Math.max(r.lenRange[0], oc - o.length / 2), hi = Math.min(r.lenRange[1], oc + o.length / 2);
      if (hi - lo <= tol) continue;
      const s = Math.abs(dot(sub(o.center, r.center), r.normal));
      if (s > tol && (spacing == null || s < spacing)) spacing = s;
    }
    const { wall: _w, lenAxis: _l, lenRange: _r, ...rib } = r;
    return { ...rib, id: `rib-${i + 1}`, spacing: spacing == null ? null : r4(spacing) };
  });
}

// ---------------------------------------------------------------------------
// Inside corners

export function insideCorners(inp: FeatureInput): InsideCornerFeature[] {
  const { m, fits, topo } = inp;
  const out: InsideCornerFeature[] = [];
  const thick = (i: number) => inp.faceThickness[i];
  const minWall = (ids: number[]) => {
    const ts = ids.map(thick).filter((t): t is number => t != null);
    return ts.length ? Math.min(...ts) : 0;
  };
  const roundHoles = new Set([...inp.holes, ...inp.shafts].flatMap((f) => f.faceIds));
  const sameRound = new Map<number, string>();
  for (const f of [...inp.holes, ...inp.shafts]) for (const id of f.faceIds) sameRound.set(id, f.id);
  // Sharp: concave edges between two faces, neither a fillet.
  const keys = [...topo.faceEdges.keys()].sort((x, y) => {
    const [a1, b1] = x.split(":").map(Number), [a2, b2] = y.split(":").map(Number);
    return a1 - a2 || b1 - b2;
  });
  for (const key of keys) {
    inp.budget?.tick();
    const minFold = Math.cos((FEATURE_THRESHOLDS.cornerMinFoldDeg * Math.PI) / 180);
    const edges = topo.faceEdges.get(key)!.filter((e) => e.concave && e.cos < minFold);
    if (!edges.length) continue;
    const [i, j] = key.split(":").map(Number);
    // Two pieces of one hole or pin meet along a seam, not a corner.
    if (sameRound.get(m.faces[i].faceId) != null && sameRound.get(m.faces[i].faceId) === sameRound.get(m.faces[j].faceId)) continue;
    if (isFillet(fits[i]) && !roundHoles.has(m.faces[i].faceId)) continue;
    if (isFillet(fits[j]) && !roundHoles.has(m.faces[j].faceId)) continue;
    let length = 0;
    let c: Vec3 = [0, 0, 0];
    for (const e of edges) {
      const mid = scale(add(vertex(m, e.a), vertex(m, e.b)), 0.5);
      c = madd(c, mid, e.length);
      length += e.length;
    }
    if (length <= inp.tol) continue;
    out.push({
      type: "inside-corner", id: "", radius: 0, wallThickness: r4(minWall([i, j])), length: r4(length),
      center: roundVec(scale(c, 1 / length)), faceIds: [m.faces[i].faceId, m.faces[j].faceId],
    });
  }
  // Filleted: concave partial cylinders that are not part of a hole.
  fits.forEach((f, i) => {
    if (!isFillet(f) || roundHoles.has(m.faces[i].faceId)) return;
    const nbrs = [...(topo.faceNeighbours.get(i) ?? [])].filter((k) => fits[k].kind === "plane");
    const verts = m.faces[i].verts;
    if (!verts.length) return;
    const c = scale(verts.reduce<Vec3>((acc, v) => add(acc, vertex(m, v)), [0, 0, 0]), 1 / verts.length);
    out.push({
      type: "inside-corner", id: "", radius: r4(f.radius), wallThickness: r4(minWall(nbrs)), length: r4(f.smax - f.smin),
      center: roundVec(c), faceIds: [m.faces[i].faceId, ...nbrs.map((k) => m.faces[k].faceId)],
    });
  });
  return out.map((c, k) => ({ ...c, id: `corner-${k + 1}` }));
}

// ---------------------------------------------------------------------------
// Voids

export function voids(inp: FeatureInput): VoidFeature[] {
  const { m, topo } = inp;
  const out: VoidFeature[] = [];
  topo.shells.forEach((tris, si) => {
    const v = topo.shellVolume[si];
    inp.budget?.tick();
    // Only a closed shell encloses anything: an open one (a stray cap, lone facets) has no inside.
    if (!(v < -(inp.tol ** 3)) || !topo.shellClosed[si]) return;
    inp.budget?.tick(tris.length);
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    const faces = new Set<number>();
    for (const t of tris) {
      faces.add(m.faces[m.triFace[t]].faceId);
      for (let k = 0; k < 3; k++) {
        const p = vertex(m, m.T[3 * t + k]);
        for (let a = 0; a < 3; a++) {
          min[a] = Math.min(min[a], p[a]);
          max[a] = Math.max(max[a], p[a]);
        }
      }
    }
    out.push({
      type: "void", id: `void-${out.length + 1}`, volume: r4(-v), center: roundVec(topo.shellCentroid[si]),
      bbox: { min: roundVec(min), max: roundVec(max) }, faceIds: [...faces],
    });
  });
  return out;
}
