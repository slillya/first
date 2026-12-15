// Cross-section properties for bending, shear and plastic bending. Units: mm,
// mm^2, mm^3, mm^4 (any one consistent length unit works). Bending is about the
// horizontal (x) axis through the centroid unless stated.

export interface RectangleSection {
  area: number;
  /** Second moment about the centroidal axis parallel to the width b: b h^3 / 12 */
  I: number;
  /** Distance to the extreme fibre, h / 2 */
  c: number;
  /** Elastic section modulus b h^2 / 6 */
  S: number;
  /** Plastic section modulus b h^2 / 4 */
  Z: number;
}

/** Solid rectangle of width b and depth h (depth in the direction of bending). */
export function rectangleSection(b: number, h: number): RectangleSection {
  return { area: b * h, I: (b * h ** 3) / 12, c: h / 2, S: (b * h * h) / 6, Z: (b * h * h) / 4 };
}

export interface ISectionInput {
  flangeWidth: number;
  flangeThickness: number;
  webThickness: number;
  /** Overall depth */
  depth: number;
}

export interface ISectionProperties {
  area: number;
  /** Strong axis (web vertical) second moment */
  Ixx: number;
  /** Weak axis second moment */
  Iyy: number;
}

/**
 * Doubly symmetric I section built from two rectangular flanges and a web (fillets ignored):
 *   A = 2 bf tf + tw (d - 2 tf)
 *   Ixx = 2 [bf tf^3/12 + bf tf ((d - tf)/2)^2] + tw (d - 2 tf)^3 / 12
 *   Iyy = 2 tf bf^3 / 12 + (d - 2 tf) tw^3 / 12
 */
export function iSectionProperties(i: ISectionInput): ISectionProperties {
  const hw = i.depth - 2 * i.flangeThickness;
  const flangeArm = (i.depth - i.flangeThickness) / 2;
  return {
    area: 2 * i.flangeWidth * i.flangeThickness + i.webThickness * hw,
    Ixx: 2 * ((i.flangeWidth * i.flangeThickness ** 3) / 12 + i.flangeWidth * i.flangeThickness * flangeArm ** 2) + (i.webThickness * hw ** 3) / 12,
    Iyy: (2 * i.flangeThickness * i.flangeWidth ** 3) / 12 + (hw * i.webThickness ** 3) / 12,
  };
}

/**
 * First moments of area Q (about the neutral axis) of the part of an I section outside a cut, for
 * transverse shear tau = V Q / (I t): `webFlangeJunction` is the flange alone (cut at the inner
 * face of the flange), `neutralAxis` is the flange plus the half web above the neutral axis.
 */
export function iSectionFirstMoments(i: ISectionInput): { webFlangeJunction: number; neutralAxis: number } {
  const hw = i.depth - 2 * i.flangeThickness;
  const flange = i.flangeWidth * i.flangeThickness * ((i.depth - i.flangeThickness) / 2);
  return { webFlangeJunction: flange, neutralAxis: flange + (i.webThickness * (hw / 2) ** 2) / 2 };
}

/** Weight per unit length of a prismatic member: A rho g, in N/mm for A in mm^2 and rho in kg/m^3 (g = 9.80665 m/s^2). */
export function weightPerLength(area: number, densityKgPerM3: number): number {
  return area * 1e-6 * densityKgPerM3 * 9.80665 * 1e-3;
}

export type Point = [number, number];

export interface PolygonSection {
  area: number;
  /** Centroid y coordinate (in the input frame) */
  yCentroid: number;
  /** Second moment about the centroidal horizontal axis */
  I: number;
  /** Largest distance from the centroidal axis to the boundary */
  c: number;
  /** Elastic section modulus I / c */
  S: number;
  /** Plastic section modulus: first moment of both halves about the equal-area axis */
  Z: number;
  /** Shape factor Z / S: ratio of fully plastic to first-yield moment for elastic, perfectly plastic material */
  shapeFactor: number;
}

function polyAreaCentroid(p: Point[]): { A: number; cy: number } {
  let a = 0;
  let cy = 0;
  for (let k = 0; k < p.length; k++) {
    const [x0, y0] = p[k];
    const [x1, y1] = p[(k + 1) % p.length];
    const w = x0 * y1 - x1 * y0;
    a += w;
    cy += (y0 + y1) * w;
  }
  return a === 0 ? { A: 0, cy: 0 } : { A: a / 2, cy: cy / (3 * a) };
}

/** Clip a polygon to the half-plane y >= y0 (keep = "above") or y <= y0 ("below"). */
function clipY(p: Point[], y0: number, keep: "above" | "below"): Point[] {
  const inside = (q: Point) => (keep === "above" ? q[1] >= y0 : q[1] <= y0);
  const out: Point[] = [];
  for (let k = 0; k < p.length; k++) {
    const a = p[k];
    const b = p[(k + 1) % p.length];
    const ia = inside(a);
    const ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) {
      const t = (y0 - a[1]) / (b[1] - a[1]);
      out.push([a[0] + t * (b[0] - a[0]), y0]);
    }
  }
  return out;
}

/**
 * Elastic and plastic bending properties of a simple polygonal section (vertices in order,
 * either orientation), bending about a horizontal axis. The plastic neutral axis is the horizontal
 * line that halves the area, found by bisection. Use it for rotated sections such as a square on
 * its corner.
 */
export function polygonSection(vertices: Point[]): PolygonSection {
  if (vertices.length < 3) throw new Error("polygonSection: at least three vertices");
  const orient = polyAreaCentroid(vertices).A < 0 ? [...vertices].reverse() : vertices;
  const { A, cy } = polyAreaCentroid(orient);
  let I0 = 0;
  for (let k = 0; k < orient.length; k++) {
    const [x0, y0] = orient[k];
    const [x1, y1] = orient[(k + 1) % orient.length];
    I0 += (y0 * y0 + y0 * y1 + y1 * y1) * (x0 * y1 - x1 * y0);
  }
  const I = I0 / 12 - A * cy * cy;
  const ys = orient.map((q) => q[1]);
  const c = Math.max(Math.max(...ys) - cy, cy - Math.min(...ys));
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    if (polyAreaCentroid(clipY(orient, mid, "above")).A > A / 2) lo = mid;
    else hi = mid;
  }
  const y0 = (lo + hi) / 2;
  const up = polyAreaCentroid(clipY(orient, y0, "above"));
  const dn = polyAreaCentroid(clipY(orient, y0, "below"));
  const Z = up.A * (up.cy - y0) + dn.A * (y0 - dn.cy);
  return { area: A, yCentroid: cy, I, c, S: I / c, Z, shapeFactor: Z / (I / c) };
}

/** Vertices of a square of side h centred at the origin, rotated by `rotationDeg` (45 puts a diagonal vertical). */
export function squareVertices(h: number, rotationDeg = 0): Point[] {
  const t = (rotationDeg * Math.PI) / 180;
  const base: Point[] = [[-h / 2, -h / 2], [h / 2, -h / 2], [h / 2, h / 2], [-h / 2, h / 2]];
  return base.map(([x, y]) => [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)] as Point);
}

/**
 * Square section of side h bent about a centroidal axis either parallel to a side ("usual") or along a
 * diagonal ("diamond"): shape factors Z/S (fully plastic over first-yield moment) and the ratio of
 * first-yield moments diamond / usual (equal to the ratio of section moduli, sqrt(2)/2).
 */
export function squareBendingShapeFactors(h: number): { shapeFactorDiamond: number; shapeFactorUsual: number; firstYieldMomentRatio: number } {
  const usual = polygonSection(squareVertices(h, 0));
  const diamond = polygonSection(squareVertices(h, 45));
  return { shapeFactorDiamond: diamond.shapeFactor, shapeFactorUsual: usual.shapeFactor, firstYieldMomentRatio: diamond.S / usual.S };
}
