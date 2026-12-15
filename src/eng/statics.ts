// Statics of rigid bodies: friction on an incline and a rigid beam on springs.
// Units: any consistent force and length system unless a doc comment says
// otherwise; angles in degrees.

const rad = (deg: number) => (deg * Math.PI) / 180;

/**
 * Horizontal force F, as a multiple of the block weight W, that holds a block
 * on a rough incline of angle theta (friction coefficient mu, Coulomb, limiting).
 * Equilibrium along and normal to the plane with F acting horizontally into the slope:
 *   start motion up the slope:  F/W = (sin t + mu cos t) / (cos t - mu sin t)
 *   just prevent sliding down:  F/W = (sin t - mu cos t) / (cos t + mu sin t)
 * `startUp` is Infinity when mu*tan(t) >= 1 (the block cannot be pushed up; tested with a 1e-12 tolerance on cos t - mu sin t).
 * `holdDown` is negative when the block stays put without any force (mu >= tan t).
 * Dimensionless result.
 */
export function inclineHorizontalForceRatio(mu: number, angleDeg: number): { startUp: number; holdDown: number } {
  const s = Math.sin(rad(angleDeg));
  const c = Math.cos(rad(angleDeg));
  const denUp = c - mu * s;
  return {
    startUp: denUp <= 1e-12 ? Infinity : (s + mu * c) / denUp,
    holdDown: (s - mu * c) / (c + mu * s),
  };
}

export interface RigidBeamSpringResult {
  /** Rotation about the pin, rad (small angle, positive in the direction of the load) */
  rotation: number;
  /** Force in each spring, same order as the input (positive: spring pushes the beam up against the load) */
  springForces: number[];
  /** Pin reaction against the load direction (positive up when the load is down) */
  pinReaction: number;
  /** Largest bending moment magnitude in the beam */
  maxMoment: number;
}

/**
 * Rigid weightless beam pinned at x = 0, carrying one point load `load` at
 * `loadPos`, supported by linear springs at the given positions.
 * Small rotation theta: spring i deflects theta*x_i and pushes with k_i*theta*x_i.
 * Moment about the pin: P*xP = theta * sum(k_i x_i^2). Vertical equilibrium gives the
 * pin reaction R = P - sum(F_i). The bending moment M(x) = R x - P <x - xP> - sum F_i <x - x_i>
 * is piecewise linear, so its extreme magnitude occurs at the load or a spring.
 * Units: any consistent set (force, length, stiffness = force/length); rotation in rad.
 */
export function rigidBeamPinnedOnSprings(load: number, loadPos: number, springs: { pos: number; k: number }[]): RigidBeamSpringResult {
  if (springs.length === 0) throw new Error("rigidBeamPinnedOnSprings: at least one spring is required");
  const stiff = springs.reduce((a, s) => a + s.k * s.pos * s.pos, 0);
  if (!(stiff > 0)) throw new Error("rigidBeamPinnedOnSprings: spring stiffness about the pin must be positive");
  const theta = (load * loadPos) / stiff;
  const forces = springs.map((s) => s.k * theta * s.pos);
  const R = load - forces.reduce((a, f) => a + f, 0);
  const moment = (x: number) =>
    R * x - load * Math.max(0, x - loadPos) - springs.reduce((a, s, i) => a + forces[i] * Math.max(0, x - s.pos), 0);
  const stations = [loadPos, ...springs.map((s) => s.pos)];
  const maxMoment = Math.max(...stations.map((x) => Math.abs(moment(x))));
  return { rotation: theta, springForces: forces, pinReaction: R, maxMoment };
}

/**
 * rigidBeamPinnedOnSprings with the load and the springs placed at fractions of the span L
 * (0 at the pin, 1 at the far end), each spring having its own stiffness.
 */
export function rigidBeamPinnedOnSpringsAtFractions(load: number, L: number, loadFraction: number, springs: { fraction: number; k: number }[]): RigidBeamSpringResult {
  return rigidBeamPinnedOnSprings(load, loadFraction * L, springs.map((s) => ({ pos: s.fraction * L, k: s.k })));
}
