// Plastic flow and limit states of ductile metals. Units: mm, N, MPa; strain
// dimensionless (true or equivalent plastic strain).

/** Elastic load capacity of a bar in tension: P = sigma_y A. */
export function elasticTensionCapacity(sigmaY: number, area: number): number {
  return sigmaY * area;
}

/** Equivalent plastic strain of plane-strain rolling from thickness t0 to t: (2/sqrt 3) ln(t0/t). */
export function planeStrainRollingEquivalentStrain(t0: number, t: number): number {
  return (2 / Math.sqrt(3)) * Math.log(t0 / t);
}

/** Work-hardened flow strength sigma_y (1 + e/c)^n. */
export function powerLawFlowStrength(sigmaY: number, e: number, c: number, n: number): number {
  return sigmaY * (1 + e / c) ** n;
}

/** Linear hardening flow strength sigma_0 + H e. */
export function linearHardeningFlowStrength(sigma0: number, H: number, e: number): number {
  return sigma0 + H * e;
}

/**
 * Greatest thickness t (at most t0) of a plane-strain cold-rolled bar of width w, flow strength
 * sigma_y (1 + e/c)^n with e the plane-strain rolling strain, that can still carry `load` without yielding:
 * the largest t with flow strength(t) * t * w >= load. Scanned downward from t0 on a fine grid
 * (the capacity can fall again at large reductions) then bisected. NaN if no thickness qualifies.
 */
export function maxRolledThicknessForLoad(i: { t0: number; w: number; sigmaY: number; c: number; n: number; load: number }): number {
  const cap = (t: number) => powerLawFlowStrength(i.sigmaY, planeStrainRollingEquivalentStrain(i.t0, t), i.c, i.n) * t * i.w;
  const steps = 20000;
  let prev = i.t0;
  if (cap(prev) >= i.load) return prev;
  for (let k = 1; k <= steps; k++) {
    const t = i.t0 * (1 - k / (steps + 1));
    if (cap(t) >= i.load) {
      let lo = t; // meets the load
      let hi = prev; // does not
      for (let j = 0; j < 200; j++) {
        const mid = (lo + hi) / 2;
        if (cap(mid) >= i.load) lo = mid;
        else hi = mid;
      }
      return lo;
    }
    prev = t;
  }
  return NaN;
}

/**
 * Largest starting diameter of a cylindrical compression specimen that a machine of capacity `loadLimit`
 * can squash to `finalHeightRatio` of its height (rigid-plastic, linear hardening sigma_0 + H e, e = ln(h0/h),
 * constant volume, no friction). The load peaks at the end, when the area is A0 / ratio:
 * F = (sigma_0 + H e) (pi d0^2 / 4) / ratio, solved for d0. mm for loadLimit in N.
 */
export function maxCompressionSpecimenDiameter(i: { sigma0: number; H: number; finalHeightRatio: number; loadLimit: number }): number {
  const e = Math.log(1 / i.finalHeightRatio);
  const flow = linearHardeningFlowStrength(i.sigma0, i.H, e);
  return Math.sqrt((4 * i.loadLimit * i.finalHeightRatio) / (Math.PI * flow));
}

/** Elastic load capacity of a flat bar of thickness t and width w: P = sigma_y t w. */
export function rectangularBarElasticCapacity(sigmaY: number, t: number, w: number): number {
  return sigmaY * t * w;
}
