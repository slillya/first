// Press (interference) fit between a hub and a shaft, thick-walled cylinder (Lame) theory.
// Units: mm, MPa, N. delta is diametral interference.

export interface PressFitInput {
  /** Nominal interface diameter */
  d: number;
  /** Hub outer diameter */
  dOuter: number;
  /** Shaft bore diameter; 0 for a solid shaft */
  dInner?: number;
  /** Diametral interference */
  delta: number;
  /** Hub (outer member) modulus and Poisson's ratio */
  Eo: number;
  vo: number;
  /** Shaft (inner member) modulus and Poisson's ratio */
  Ei: number;
  vi: number;
  /** Engagement length, for the push force */
  L?: number;
  /** Friction coefficient, for the push force */
  mu?: number;
}

export interface PressFitResult {
  /** Interface pressure, MPa */
  p: number;
  /** Hub bore hoop stress (tensile), MPa */
  hubHoop: number;
  /** Hub bore radial stress, MPa (= -p) */
  hubRadial: number;
  /** Von Mises at the hub bore from hoop and radial stress (plane stress), MPa */
  hubVonMises: number;
  /** Axial push force, N (null without L and mu) */
  pushForce: number | null;
}

export function pressFit(inp: PressFitInput): PressFitResult {
  const { d, dOuter: do_, delta } = inp;
  const di = inp.dInner ?? 0;
  if (!(do_ > d)) throw new Error("hub outer diameter must exceed the interface diameter");
  if (!(di < d)) throw new Error("shaft bore must be smaller than the interface diameter");
  const outer = (1 / inp.Eo) * ((do_ * do_ + d * d) / (do_ * do_ - d * d) + inp.vo);
  const inner = (1 / inp.Ei) * ((d * d + di * di) / (d * d - di * di) - inp.vi);
  const p = delta / (d * (outer + inner));
  const hubHoop = (p * (do_ * do_ + d * d)) / (do_ * do_ - d * d);
  const hubRadial = -p;
  const hubVonMises = Math.sqrt(hubHoop * hubHoop - hubHoop * hubRadial + hubRadial * hubRadial);
  const pushForce = inp.L != null && inp.mu != null ? inp.mu * p * Math.PI * d * inp.L : null;
  return { p, hubHoop, hubRadial, hubVonMises, pushForce };
}
