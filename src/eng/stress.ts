// Plane stress and strain: transformation, principal values, yield criteria,
// thin-walled cylinders and strain-gauge rosettes. Units: MPa (or any one
// consistent stress unit), mm for lengths, N for forces, N.mm for torque,
// degrees for angles, strains dimensionless (engineering shear strain gamma).

const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export interface PlaneStress {
  sx: number;
  sy: number;
  txy: number;
}

/**
 * Stress components on axes rotated by `thetaDeg` counter-clockwise (Mohr transformation):
 *   sx' = (sx+sy)/2 + (sx-sy)/2 cos2t + txy sin2t
 *   sy' = (sx+sy)/2 - (sx-sy)/2 cos2t - txy sin2t
 *   txy' = -(sx-sy)/2 sin2t + txy cos2t
 * Plane stress, any one consistent stress unit.
 */
export function planeStressTransform(sx: number, sy: number, txy: number, thetaDeg: number): PlaneStress {
  const c = Math.cos(2 * rad(thetaDeg));
  const s = Math.sin(2 * rad(thetaDeg));
  const m = (sx + sy) / 2;
  const d = (sx - sy) / 2;
  return { sx: m + d * c + txy * s, sy: m - d * c - txy * s, txy: -d * s + txy * c };
}

export interface PrincipalStresses {
  s1: number;
  s2: number;
  /** Largest in-plane shear stress, (s1 - s2)/2 */
  tauMaxInPlane: number;
  /** Angle from the x axis to the s1 direction, degrees in (-90, 90] */
  angle1: number;
  /** Angle from the x axis to the s2 direction (angle1 - 90 wrapped to (-90, 90]), degrees */
  angle2: number;
}

const wrap90 = (a: number) => {
  let x = a;
  while (x > 90) x -= 180;
  while (x <= -90) x += 180;
  return x;
};

/**
 * Principal stresses of a plane-stress state: s1,2 = (sx+sy)/2 +- sqrt(((sx-sy)/2)^2 + txy^2),
 * with tan 2*theta1 = 2 txy / (sx - sy) taken with atan2 so that the s1 direction is returned.
 */
export function principalStressesPlane(sx: number, sy: number, txy: number): PrincipalStresses {
  const m = (sx + sy) / 2;
  const r = Math.hypot((sx - sy) / 2, txy);
  const a1 = wrap90(deg(Math.atan2(2 * txy, sx - sy)) / 2);
  return { s1: m + r, s2: m - r, tauMaxInPlane: r, angle1: a1, angle2: wrap90(a1 - 90) };
}

/** Von Mises equivalent stress for plane stress: sqrt(sx^2 - sx sy + sy^2 + 3 txy^2). */
export function vonMisesStressPlane(sx: number, sy: number, txy: number): number {
  return Math.sqrt(sx * sx - sx * sy + sy * sy + 3 * txy * txy);
}

/** Von Mises equivalent stress from three principal stresses. */
export function vonMisesStressPrincipal(s1: number, s2: number, s3: number): number {
  return Math.sqrt(0.5 * ((s1 - s2) ** 2 + (s2 - s3) ** 2 + (s3 - s1) ** 2));
}

/** Tresca equivalent stress (twice the maximum shear stress) from three principal stresses: max - min. */
export function trescaStressPrincipal(s1: number, s2: number, s3: number): number {
  return Math.max(s1, s2, s3) - Math.min(s1, s2, s3);
}

/** Tresca equivalent stress for plane stress, the out-of-plane principal stress being zero. */
export function trescaStressPlane(sx: number, sy: number, txy: number): number {
  const p = principalStressesPlane(sx, sy, txy);
  return trescaStressPrincipal(p.s1, p.s2, 0);
}

export interface ThinCylinderInput {
  /** Internal gauge pressure */
  p: number;
  /** Wall thickness */
  t: number;
  /** Mean radius (give radius or diameter) */
  radius?: number;
  /** Mean diameter */
  diameter?: number;
  /** Axial tension carried by the walls in addition to the pressure end load, default 0 */
  axialForce?: number;
  /** Torque about the axis, default 0 */
  torque?: number;
}

export interface ThinCylinderStresses {
  /** Axial stress: p R / (2 t) + F / (2 pi R t) (closed ends) */
  axial: number;
  /** Hoop stress: p R / t */
  hoop: number;
  /** Torsional shear stress: T / (2 pi R^2 t) */
  shear: number;
}

/**
 * Thin-walled closed cylinder (R/t large): membrane stresses from internal pressure,
 * plus an additional axial force and a torque. Radial stress neglected. Pressure and
 * stress in MPa, lengths mm, force N, torque N.mm.
 */
export function thinCylinderStresses(i: ThinCylinderInput): ThinCylinderStresses {
  const R = i.radius ?? (i.diameter != null ? i.diameter / 2 : NaN);
  if (!(R > 0) || !(i.t > 0)) throw new Error("thinCylinderStresses: radius (or diameter) and wall thickness must be positive");
  const area = 2 * Math.PI * R * i.t;
  return {
    axial: (i.p * R) / (2 * i.t) + (i.axialForce ?? 0) / area,
    hoop: (i.p * R) / i.t,
    shear: (i.torque ?? 0) / (area * R),
  };
}

/**
 * Smallest internal pressure at which the von Mises stress of a thin cylinder (axial force and
 * torque held fixed) reaches `yield`. Found by bracketing and bisection on pressure; returns NaN
 * when the stress at zero pressure already exceeds the yield strength or no pressure reaches it.
 */
export function pressureToReachVonMisesYield(i: Omit<ThinCylinderInput, "p"> & { yield: number }): number {
  const vm = (p: number) => {
    const s = thinCylinderStresses({ ...i, p });
    return vonMisesStressPlane(s.axial, s.hoop, s.shear);
  };
  if (vm(0) > i.yield) return NaN;
  let hi = 1;
  while (vm(hi) < i.yield) {
    hi *= 2;
    if (hi > 1e9) return NaN;
  }
  let lo = 0;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    if (vm(mid) < i.yield) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Axial force in a thin tube that produces axial strain `eps` in plain tension (no pressure): F = E eps 2 pi R t. */
export function thinTubeAxialForceFromStrain(E: number, radius: number, t: number, eps: number): number {
  return E * eps * 2 * Math.PI * radius * t;
}

/** Normal strains from plane stress (Hooke, isotropic): ex = (sx - nu sy)/E, ey = (sy - nu sx)/E. */
export function planeStressNormalStrains(sx: number, sy: number, E: number, nu: number): { ex: number; ey: number } {
  return { ex: (sx - nu * sy) / E, ey: (sy - nu * sx) / E };
}

/** Normal strain along a direction `thetaDeg` counter-clockwise from x: e = ex cos^2 + ey sin^2 + gxy sin cos. */
export function strainAlongDirection(ex: number, ey: number, gxy: number, thetaDeg: number): number {
  const t = rad(thetaDeg);
  return ex * Math.cos(t) ** 2 + ey * Math.sin(t) ** 2 + gxy * Math.sin(t) * Math.cos(t);
}

export interface PlaneStrain {
  ex: number;
  ey: number;
  /** Engineering shear strain */
  gxy: number;
}

/**
 * Reduce a three-gauge rosette: find ex, ey and engineering shear strain gxy from three
 * normal-strain readings at angles `anglesDeg` (counter-clockwise from x), by solving
 * e_i = ex cos^2 a_i + ey sin^2 a_i + gxy sin a_i cos a_i. The gauge angles must be distinct modulo 180.
 */
export function rosetteStrains(anglesDeg: [number, number, number], readings: [number, number, number]): PlaneStrain {
  const a = anglesDeg.map((d) => {
    const t = rad(d);
    return [Math.cos(t) ** 2, Math.sin(t) ** 2, Math.sin(t) * Math.cos(t)];
  });
  const det3 = (m: number[][]) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det3(a);
  if (Math.abs(D) < 1e-12) throw new Error("rosetteStrains: gauge directions are not independent");
  const col = (k: number) => det3(a.map((row, i) => row.map((v, j) => (j === k ? readings[i] : v)))) / D;
  return { ex: col(0), ey: col(1), gxy: col(2) };
}
