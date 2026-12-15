// Cantilever snap-fit with a rectangular section, after Bayer, "Snap-Fit
// Joints for Plastics: A Design Guide". Units: mm, N, MPa, degrees.

export type Section = "constant" | "taper-thickness" | "taper-width";

/**
 * Geometry factor C in eps = t*y / (C*Q*L^2):
 * constant section 2/3, thickness tapered to half at the tip 4(4 ln 2 - 2.5) = 1.090355,
 * width tapered to a quarter at the tip (8/27)(1.5 + ln 4) = 0.855198 (the unit-load integral of the tapered beam).
 * The Bayer guide rounds these to 1.09 and 0.86.
 */
export const SECTION_C: Record<Section, number> = { constant: 2 / 3, "taper-thickness": 4 * (4 * Math.LN2 - 2.5), "taper-width": (8 / 27) * (1.5 + Math.log(4)) };

/** Root-compliance magnification, elastic-foundation estimate after O'Donnell (1960). Approximate. */
export function rootCompliance(t: number, L: number): number {
  return 1 + 1.33 * (t / L);
}

/**
 * Root stress concentration, Peterson stepped flat bar in bending with D/d = 3.
 * Advisory only and approximate for a tab on a wall. Clamped to >= 1. Returns Infinity when the radius or the thickness is zero or less.
 */
export function rootKt(r: number, t: number): number {
  if (!(r > 0) || !(t > 0)) return Infinity;
  return Math.max(1, 0.9072 * Math.pow(r / t, -1 / 3));
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Root strain for tip deflection y. */
export function strainAtRoot(t: number, y: number, L: number, section: Section = "constant", Q = 1): number {
  return (t * y) / (SECTION_C[section] * Q * L * L);
}

/** Thickness that gives strain eps at deflection y (root thickness for tapered sections). */
export function thicknessForStrain(eps: number, y: number, L: number, section: Section = "constant", Q = 1): number {
  return (eps * SECTION_C[section] * Q * L * L) / y;
}

/** Shortest arm that keeps strain at or below eps (rigid root, Q = 1, which is conservative). */
export function minLengthForStrain(eps: number, t: number, y: number, section: Section = "constant"): number {
  return Math.sqrt((t * y) / (SECTION_C[section] * eps));
}

/** Deflection force at the tip: P = (b*t^2/6) * E*eps / L. */
export function deflectionForce(b: number, t: number, E: number, eps: number, L: number): number {
  return ((b * t * t) / 6) * ((E * eps) / L);
}

/**
 * Axial force to push a hook over a ramp of angle `angleDeg` with friction mu:
 * W = P * (mu + tan a) / (1 - mu*tan a). Infinite when mu*tan a >= 1 (self-locking)
 * or the angle is 90 degrees.
 */
export function axialForce(P: number, mu: number, angleDeg: number): number {
  if (angleDeg >= 90) return Infinity;
  const ta = Math.tan(rad(angleDeg));
  if (mu * ta >= 1) return Infinity;
  return (P * (mu + ta)) / (1 - mu * ta);
}

export function isSelfLocking(mu: number, returnAngleDeg: number): boolean {
  return returnAngleDeg >= 90 || mu * Math.tan(rad(returnAngleDeg)) >= 1;
}

export type Verdict = "ok" | "marginal" | "over-strained";

export function strainVerdict(ratio: number): Verdict {
  if (ratio > 1) return "over-strained";
  if (ratio >= 0.8) return "marginal";
  return "ok";
}

/** Return angles below this are treated as releasable (repeated use). */
export const RELEASABLE_BELOW_DEG = 80;

export interface SnapInput {
  /** Arm length from root to the hook contact line, mm */
  L: number;
  /** Width at the root, mm */
  b: number;
  /** Thickness at the root, mm */
  t: number;
  /** Tip deflection during assembly (hook height), mm */
  y: number;
  /** Modulus (secant modulus at the design strain where known), MPa */
  E: number;
  mu: number;
  section?: Section;
  leadAngleDeg?: number | null;
  returnAngleDeg?: number | null;
  /** Permissible strain for single and repeated use */
  permissible?: { single: number; repeated: number };
  /** Apply the approximate root-compliance factor Q = 1 + 1.33 t/L (default false: rigid root, conservative for strain) */
  rootCompliance?: boolean;
  /** Fillet radius at the root, mm; null or 0 for sharp */
  rootRadius?: number | null;
}

export interface SnapResult {
  section: Section;
  C: number;
  Q: number;
  strain: number;
  /** Deflection force at the tip, N */
  P: number;
  /** Mating (push-on) force, N; null when no lead angle */
  W: number | null;
  /** Retention (pull-off) force, N; Infinity when self-locking; null when no return angle */
  retention: number | null;
  selfLocking: boolean;
  /** "single" for a permanent hook, "repeated" when releasable or unknown */
  use: "single" | "repeated";
  permissibleStrain: number | null;
  strainRatio: number | null;
  verdict: Verdict | null;
  /** Shortest length that meets the permissible strain at this thickness and deflection (Q = 1) */
  minLength: number | null;
  /** Thickest root that meets the permissible strain at this length and deflection (Q = 1) */
  maxThickness: number | null;
  /** Root stress concentration (advisory) */
  Kt: number | null;
  /** L/t below 5: beam theory under-predicts deflection, results approximate */
  shortBeam: boolean;
}

export function analyzeSnap(inp: SnapInput): SnapResult {
  const section = inp.section ?? "constant";
  const C = SECTION_C[section];
  const Q = inp.rootCompliance ? rootCompliance(inp.t, inp.L) : 1;
  const strain = strainAtRoot(inp.t, inp.y, inp.L, section, Q);
  const P = deflectionForce(inp.b, inp.t, inp.E, strain, inp.L);
  const lead = inp.leadAngleDeg ?? null;
  const ret = inp.returnAngleDeg ?? null;
  const W = lead == null ? null : axialForce(P, inp.mu, lead);
  const retention = ret == null ? null : axialForce(P, inp.mu, ret);
  const selfLocking = ret != null && isSelfLocking(inp.mu, ret);
  const releasable = ret == null || ret < RELEASABLE_BELOW_DEG;
  const use = releasable ? "repeated" : "single";
  const permissible = inp.permissible ? inp.permissible[use] : null;
  const ratio = permissible ? strain / permissible : null;
  return {
    section,
    C,
    Q,
    strain,
    P,
    W,
    retention,
    selfLocking,
    use,
    permissibleStrain: permissible,
    strainRatio: ratio,
    verdict: ratio == null ? null : strainVerdict(ratio),
    minLength: permissible ? minLengthForStrain(permissible, inp.t, inp.y, section) : null,
    maxThickness: permissible ? thicknessForStrain(permissible, inp.y, inp.L, section) : null,
    Kt: inp.rootRadius != null && inp.rootRadius > 0 ? rootKt(inp.rootRadius, inp.t) : null,
    shortBeam: inp.L / inp.t < 5,
  };
}

/** One station of a cantilever's measured profile: distance from the root, thickness and width there, all mm. */
export interface ProfileStation {
  s: number;
  t: number;
  b: number;
}

export interface ProfileStrain {
  /** Largest outer-fibre strain along the arm (fraction) */
  strainMax: number;
  /** Where it occurs, mm from the root */
  sMax: number;
  /** Outer-fibre strain at the root (fraction) */
  strainRoot: number;
  /** C = y t_root / (eps_root L^2): the geometry factor of the classical formula eps = t y / (C L^2) for this profile */
  C: number;
  /** L = the last station's s, mm */
  L: number;
}

/**
 * Integral over [0, h] of (D - u)^2 / ((b0 + q u) (t0 + p u)^3) du, exact for a segment on which thickness and width
 * both vary linearly (t = t0 + p u, b = b0 + q u, both positive on the segment). Closed forms (partial fractions);
 * where a closed form would cancel badly (a rate nearly zero, or b/t nearly constant) the integrand is expanded in a
 * series whose terms fall at least 20-fold each, summed to below rounding, and integrated term by term.
 */
function segmentIntegral(D: number, h: number, t0: number, p: number, b0: number, q: number): number {
  const N = 16; // series terms: each at most 0.05 of the last, so 0.05^16 ~ 2e-21 relative
  const smallP = Math.abs(p) * h <= 0.05 * Math.min(t0, t0 + p * h);
  const smallQ = Math.abs(q) * h <= 0.05 * Math.min(b0, b0 + q * h);
  // Polynomial helpers in u (coefficients, lowest first).
  const mul = (a: number[], b: number[], deg = Infinity) => {
    const r = new Array(Math.min(a.length + b.length - 1, deg + 1)).fill(0);
    for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length && i + j < r.length; j++) r[i + j] += a[i] * b[j];
    return r;
  };
  const integ = (c: number[]) => c.reduce((acc, ci, k) => acc + (ci * h ** (k + 1)) / (k + 1), 0);
  // (D - u)^2
  const P2 = [D * D, -2 * D, 1];
  // 1/(t0 + p u)^3 = t0^-3 sum_k C(k+2, 2) (-p/t0)^k u^k ; 1/(b0 + q u) = b0^-1 sum_k (-q/b0)^k u^k
  const invT3 = () => Array.from({ length: N + 1 }, (_, k) => (((k + 1) * (k + 2)) / 2) * (-p / t0) ** k / t0 ** 3);
  const invB = () => Array.from({ length: N + 1 }, (_, k) => (-q / b0) ** k / b0);
  /** Divide the polynomial c by (a0 + a1 u): quotient and remainder (a1 != 0). */
  const divLin = (c: number[], a0: number, a1: number): [number[], number] => {
    const n = c.length - 1;
    if (n < 1) return [[], c[0] ?? 0];
    const qq = new Array(n).fill(0);
    let carry = c[n];
    for (let k = n - 1; k >= 0; k--) {
      qq[k] = carry / a1;
      carry = c[k] - a0 * qq[k];
    }
    return [qq, carry];
  };
  if (smallP && smallQ) return integ(mul(mul(P2, invT3(), N + 2), invB(), N + 2));
  if (smallP) {
    // polynomial / (b0 + q u): quotient integrated, remainder gives a logarithm
    const [Q, R] = divLin(mul(P2, invT3(), N + 2), b0, q);
    return integ(Q) + (R / q) * Math.log1p((q * h) / b0);
  }
  if (smallQ) {
    // polynomial / (t0 + p u)^3 by three divisions: P = ((Q3 l + R3) l + R2) l + R1
    const [Q1, R1] = divLin(mul(P2, invB(), N + 2), t0, p);
    const [Q2, R2] = divLin(Q1, t0, p);
    const [Q3, R3] = divLin(Q2, t0, p);
    const l0 = t0, l1 = t0 + p * h;
    return integ(Q3) + (R3 / p) * Math.log(l1 / l0) + (R2 / p) * (1 / l0 - 1 / l1) + (R1 / (2 * p)) * (1 / (l0 * l0) - 1 / (l1 * l1));
  }
  // Both vary. With v = t0 + p u: du = dv/p, D - u = (K - v)/p, b = alpha + beta v.
  const K = t0 + p * D, beta = q / p, alpha = b0 - beta * t0;
  const v0 = t0, v1 = t0 + p * h;
  const vMin = Math.min(v0, v1);
  const F = (fn: (v: number) => number) => (fn(v1) - fn(v0)) / p ** 3;
  if (Math.abs(alpha) <= 0.05 * Math.abs(beta) * vMin) {
    // b nearly proportional to t: 1/(alpha + beta v) = (1/(beta v)) sum_k (-alpha/(beta v))^k; every power of v is <= -2.
    const pw = (n: number, v: number) => v ** (1 - n) / (1 - n);
    return F((v) => {
      let s = 0;
      for (let k = 0; k <= N; k++) s += ((-alpha / beta) ** k / beta) * (K * K * pw(4 + k, v) - 2 * K * pw(3 + k, v) + pw(2 + k, v));
      return s;
    });
  }
  // Partial fractions of g(v)/v^3 with g = (K - v)^2/(alpha + beta v): A/v^3 + B/v^2 + C/v + E/(alpha + beta v).
  const A = (K * K) / alpha;
  const B = (-2 * K - (K * K * beta) / alpha) / alpha;
  const C = (1 + (K * beta) / alpha) ** 2 / alpha;
  const vs = -alpha / beta;
  const E = (K - vs) ** 2 / vs ** 3;
  return F((v) => -A / (2 * v * v) - B / v + C * Math.log(Math.abs(v)) + (E / beta) * Math.log(Math.abs(alpha + beta * v)));
}

/**
 * Strain along a rectangular cantilever with a measured profile, loaded at its tip (s = L, the last station) so that
 * the tip deflects by y: Euler-Bernoulli with a rigid root. Thickness and width vary linearly between stations.
 *   y = F int_0^L (L - x)^2 / (E I(x)) dx,  I = b t^3 / 12
 *   eps(x) = F (L - x) t(x) / (2 E I(x)) = 6 F (L - x) / (E b(x) t(x)^2)
 * E cancels: F/E = y / int (L - x)^2 / I dx. The integral is exact for the piecewise-linear profile, and the largest
 * strain is found exactly (on each segment, (L - x)/(b t^2) has at most one interior stationary point, a root of a
 * quadratic). Constant section: eps_root = 1.5 t y / L^2, C = 2/3.
 * stations: s strictly increasing from 0, mm; t, b > 0, mm. y: tip deflection, mm. Results are fractions (0.01 = 1%).
 */
export function strainForProfile(stations: ProfileStation[], y: number): ProfileStrain {
  if (stations.length < 2) throw new Error("strainForProfile: at least two stations (root and tip) are needed");
  if (stations[0].s !== 0) throw new Error("strainForProfile: the first station must be at the root, s = 0");
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    if (!(st.t > 0) || !(st.b > 0)) throw new Error(`strainForProfile: station ${i} needs a positive thickness and width`);
    if (i > 0 && !(st.s > stations[i - 1].s)) throw new Error("strainForProfile: stations must be in strictly increasing s");
  }
  const L = stations[stations.length - 1].s;
  let J = 0; // int (L - x)^2 / (b t^3) dx ; I = b t^3 / 12, so int (L-x)^2/I = 12 J
  for (let i = 0; i + 1 < stations.length; i++) {
    const a = stations[i], c = stations[i + 1];
    const h = c.s - a.s;
    J += segmentIntegral(L - a.s, h, a.t, (c.t - a.t) / h, a.b, (c.b - a.b) / h);
  }
  const FoverE = y / (12 * J);
  const eps = (x: number, t: number, b: number) => (6 * FoverE * (L - x)) / (b * t * t);
  const strainRoot = eps(0, stations[0].t, stations[0].b);
  let strainMax = strainRoot, sMax = 0;
  for (let i = 0; i + 1 < stations.length; i++) {
    const a = stations[i], c = stations[i + 1];
    const h = c.s - a.s, p = (c.t - a.t) / h, q = (c.b - a.b) / h;
    const cand = [h];
    // d/du ln((D - u)/(b t^2)) = 0  <=>  -b t - q (D - u) t - 2 p (D - u) b = 0, with D = L - a.s; a quadratic in u.
    const D = L - a.s;
    // b t = (b0 + q u)(t0 + p u); (D - u) t = (D - u)(t0 + p u); (D - u) b = (D - u)(b0 + q u)
    // u^2 terms: -qp (from -b t), +qp (from -q (D - u) t), +2pq (from -2p (D - u) b)
    const c2 = 2 * p * q;
    const c1 = -(a.b * p + q * a.t) - q * (D * p - a.t) - 2 * p * (D * q - a.b);
    const c0 = -a.b * a.t - q * D * a.t - 2 * p * D * a.b;
    if (Math.abs(c2) > 1e-300) {
      const disc = c1 * c1 - 4 * c2 * c0;
      if (disc >= 0) {
        const r = Math.sqrt(disc);
        const qq = -0.5 * (c1 + Math.sign(c1 || 1) * r);
        if (qq !== 0) cand.push(qq / c2, c0 / qq);
      }
    } else if (c1 !== 0) cand.push(-c0 / c1);
    for (const u of cand) {
      if (!(u > 0 && u <= h)) continue;
      const e = eps(a.s + u, a.t + p * u, a.b + q * u);
      if (e > strainMax * (1 + 1e-12)) {
        strainMax = e;
        sMax = a.s + u;
      }
    }
  }
  return { strainMax, sMax, strainRoot, C: (y * stations[0].t) / (strainRoot * L * L), L };
}
