// Column buckling: Euler and Johnson. Units: mm, N, MPa; slenderness ratio
// dimensionless. K is the effective-length factor (1 pinned-pinned, 0.5
// fixed-fixed, 0.7 fixed-pinned, 2 fixed-free).

/** Radius of gyration r = sqrt(I / A). */
export function radiusOfGyration(I: number, A: number): number {
  return Math.sqrt(I / A);
}

/** Slenderness ratio K L / r. */
export function slendernessRatio(L: number, r: number, K = 1): number {
  return (K * L) / r;
}

/** Euler critical load P_cr = pi^2 E I / (K L)^2 for an elastic column. */
export function eulerCriticalLoad(E: number, I: number, L: number, K = 1): number {
  return (Math.PI ** 2 * E * I) / (K * L) ** 2;
}

/** Euler critical stress sigma_cr = pi^2 E / (K L / r)^2. */
export function eulerCriticalStress(E: number, slenderness: number): number {
  return (Math.PI ** 2 * E) / slenderness ** 2;
}

/**
 * Slenderness ratio at which the Euler curve meets the Johnson parabola (Euler stress = Sy/2):
 * lambda_c = sqrt(2 pi^2 E / Sy).
 */
export function johnsonTransitionSlenderness(E: number, Sy: number): number {
  return Math.sqrt((2 * Math.PI ** 2 * E) / Sy);
}

/** Johnson parabola critical stress for a short column: sigma_cr = Sy - (Sy^2 / (4 pi^2 E)) (K L / r)^2. */
export function johnsonCriticalStress(Sy: number, E: number, slenderness: number): number {
  if (!(slenderness >= 0 && slenderness <= johnsonTransitionSlenderness(E, Sy)))
    throw new Error(`johnsonCriticalStress: slenderness ${slenderness} must be between 0 and the transition value sqrt(2 pi^2 E / Sy) = ${johnsonTransitionSlenderness(E, Sy)}; use Euler above it`);
  return Sy - ((Sy * Sy) / (4 * Math.PI ** 2 * E)) * slenderness ** 2;
}

/**
 * Critical load of a column of area A and second moment I: Johnson for slenderness below the transition,
 * Euler above. Returns the load, the governing stress and which law applied.
 */
export function columnCriticalLoad(i: { E: number; Sy: number; A: number; I: number; L: number; K?: number }): { load: number; stress: number; law: "euler" | "johnson" } {
  const lambda = slendernessRatio(i.L, radiusOfGyration(i.I, i.A), i.K ?? 1);
  if (lambda >= johnsonTransitionSlenderness(i.E, i.Sy)) {
    const s = eulerCriticalStress(i.E, lambda);
    return { load: s * i.A, stress: s, law: "euler" };
  }
  const s = johnsonCriticalStress(i.Sy, i.E, lambda);
  return { load: s * i.A, stress: s, law: "johnson" };
}
