// Linear vibration: single and two degrees of freedom. SI base units throughout
// (m, kg, s, N, N/m, N.s/m, rad/s, rad) unless a doc comment says Hz or degrees.
// Rotational systems use the same functions with torque, inertia (kg.m2) and torsional stiffness (N.m/rad).

/** Standard gravity, 9.80665 m/s2. */
export const STANDARD_GRAVITY_MPS2 = 9.80665;

/** Angular frequency from frequency: w = 2 pi f (Hz to rad/s). */
export function hertzToRadPerSec(frequencyHz: number): number {
  return 2 * Math.PI * frequencyHz;
}

/** Frequency from angular frequency: f = w / (2 pi) (rad/s to Hz). */
export function radPerSecToHertz(omega: number): number {
  return omega / (2 * Math.PI);
}

/** Acceleration in m/s2 from a multiple of standard gravity: a = n * 9.80665. */
export function accelerationFromGMultiple(multiple: number): number {
  return multiple * STANDARD_GRAVITY_MPS2;
}

/** Frequency ratio r = w_drive / w_n (any one frequency unit; dimensionless). */
export function vibrationFrequencyRatio(driveFrequency: number, naturalFrequency: number): number {
  return driveFrequency / naturalFrequency;
}

/** Undamped natural frequency of a mass on a spring: wn = sqrt(k / m), rad/s. Also sqrt(kt / J) for a torsional system. */
export function sdofNaturalFrequency(stiffness: number, mass: number): number {
  return Math.sqrt(stiffness / mass);
}

/** Damping ratio zeta = c / (2 sqrt(k m)). c in N.s/m, k in N/m, m in kg; dimensionless. */
export function sdofDampingRatio(damping: number, stiffness: number, mass: number): number {
  return damping / (2 * Math.sqrt(stiffness * mass));
}

/** Damped natural frequency wd = wn sqrt(1 - zeta^2) for zeta < 1 (rad/s). */
export function sdofDampedFrequency(naturalFrequency: number, dampingRatio: number): number {
  if (!(dampingRatio >= 0 && dampingRatio < 1)) throw new Error("damped frequency needs 0 <= zeta < 1");
  return naturalFrequency * Math.sqrt(1 - dampingRatio * dampingRatio);
}

/** Ratio of damped to undamped frequency, sqrt(1 - zeta^2), for zeta < 1. Dimensionless. */
export function dampedToUndampedFrequencyRatio(dampingRatio: number): number {
  return sdofDampedFrequency(1, dampingRatio);
}

/** Static deflection of a spring under a load: x = F / k (m, or rad for torque over torsional stiffness). */
export function staticDeflection(load: number, stiffness: number): number {
  return load / stiffness;
}

/** Stiffness that gives a natural frequency wn to a mass m: k = m wn^2 (N/m; N.m/rad for inertia and wn). */
export function stiffnessForNaturalFrequency(mass: number, naturalFrequency: number): number {
  return mass * naturalFrequency * naturalFrequency;
}

export interface FreeResponseConstants {
  /** undamped natural frequency, rad/s */
  naturalFrequency: number;
  /** damped natural frequency, rad/s */
  dampedFrequency: number;
  /** amplitude A of x = A exp(-zeta wn t) cos(wd t - phi), m */
  amplitude: number;
  /** phase phi of the same form, rad, in (-pi, pi] */
  phase: number;
}

/**
 * Underdamped free response from initial conditions, written x(t) = A exp(-zeta wn t) cos(wd t - phi).
 * x(0) = A cos(phi) = x0; xdot(0) = A (-zeta wn cos(phi) + wd sin(phi)) = v0, hence
 * A sin(phi) = (v0 + zeta wn x0) / wd, A = hypot(x0, (v0 + zeta wn x0) / wd), phi = atan2(A sin phi, x0).
 * Mass kg, stiffness N/m, x0 in m, v0 in m/s. Needs 0 <= zeta < 1.
 */
export function sdofFreeResponseFromInitialConditions(mass: number, stiffness: number, dampingRatio: number, x0: number, v0: number): FreeResponseConstants {
  const wn = sdofNaturalFrequency(stiffness, mass);
  const wd = sdofDampedFrequency(wn, dampingRatio);
  const s = (v0 + dampingRatio * wn * x0) / wd;
  return { naturalFrequency: wn, dampedFrequency: wd, amplitude: Math.hypot(x0, s), phase: Math.atan2(s, x0) };
}

/** Dynamic magnification of the steady response to a harmonic force: 1 / sqrt((1 - r^2)^2 + (2 zeta r)^2), r = w / wn. Dimensionless. */
export function dynamicMagnification(frequencyRatio: number, dampingRatio: number): number {
  const r = frequencyRatio;
  return 1 / Math.hypot(1 - r * r, 2 * dampingRatio * r);
}

/** Phase lag of the steady response behind a harmonic force: phi = atan2(2 zeta r, 1 - r^2), rad in [0, pi]. */
export function forcedResponsePhaseLag(frequencyRatio: number, dampingRatio: number): number {
  const r = frequencyRatio;
  return Math.atan2(2 * dampingRatio * r, 1 - r * r);
}

export interface ForcedResponse {
  /** steady-state amplitude, same unit as the static deflection (m or rad) */
  amplitude: number;
  /** phase lag behind the force, rad */
  phaseLag: number;
  magnification: number;
}

/**
 * Steady-state response of a damped single-degree-of-freedom system to a harmonic force of amplitude F0
 * (or a torque): X = (F0 / k) / sqrt((1 - r^2)^2 + (2 zeta r)^2), phase lag atan2(2 zeta r, 1 - r^2).
 * Takes the static deflection F0 / k (m, or rad for torsion) and the frequency ratio r = w / wn.
 */
export function sdofForcedResponse(staticDeflectionAmount: number, dampingRatio: number, frequencyRatio: number): ForcedResponse {
  const magnification = dynamicMagnification(frequencyRatio, dampingRatio);
  return { amplitude: staticDeflectionAmount * magnification, phaseLag: forcedResponsePhaseLag(frequencyRatio, dampingRatio), magnification };
}

/**
 * Motion transmissibility for base (support) motion, or force transmissibility for a force on an isolated mass:
 * Tr = sqrt(1 + (2 zeta r)^2) / sqrt((1 - r^2)^2 + (2 zeta r)^2). Equals 1 at r = 0 and at r = sqrt(2) for any zeta. Dimensionless.
 */
export function transmissibility(frequencyRatio: number, dampingRatio: number): number {
  const a = 2 * dampingRatio * frequencyRatio;
  return Math.sqrt(1 + a * a) / Math.hypot(1 - frequencyRatio * frequencyRatio, a);
}

export interface IsolationResult {
  frequencyRatio: number;
  /** amplitude ratio of machine to floor motion */
  transmissibility: number;
  /** steady-state response frequency (equals the floor frequency for a linear system), same unit as the input */
  responseFrequency: number;
}

/** Steady response of a mass on a spring and damper to sinusoidal support motion: ratio r = f_drive / f_n, transmissibility, and the response at the drive frequency. Frequencies in any one unit. */
export function baseMotionIsolation(driveFrequency: number, naturalFrequency: number, dampingRatio: number): IsolationResult {
  const r = driveFrequency / naturalFrequency;
  return { frequencyRatio: r, transmissibility: transmissibility(r, dampingRatio), responseFrequency: driveFrequency };
}

export interface IsolatorFrequencies {
  /** natural frequency, Hz */
  naturalFrequencyHz: number;
  /** natural frequency, rad/s */
  naturalAngularFrequency: number;
  frequencyRatio: number;
}

/**
 * Natural frequency of an undamped isolator that cuts the transmitted motion by `attenuationDb` decibels at the drive frequency:
 * Tr = 10^(-dB/20) = 1 / (r^2 - 1), so r = sqrt(1 + 1 / Tr) and fn = f_drive / r. Drive frequency in Hz.
 */
export function undampedIsolatorFrequency(driveFrequencyHz: number, attenuationDb: number): IsolatorFrequencies {
  const tr = Math.pow(10, -attenuationDb / 20);
  const r = Math.sqrt(1 + 1 / tr);
  const fn = driveFrequencyHz / r;
  return { naturalFrequencyHz: fn, naturalAngularFrequency: hertzToRadPerSec(fn), frequencyRatio: r };
}

/** Steady-state amplitude at resonance (w = wn): X = F0 / (2 zeta k). */
export function resonantAmplitude(forceAmplitude: number, stiffness: number, dampingRatio: number): number {
  return forceAmplitude / (2 * dampingRatio * stiffness);
}

export interface ResonantDrive {
  /** displacement amplitude, m */
  displacement: number;
  /** force amplitude, N */
  force: number;
}

/**
 * Drive needed at resonance for a given acceleration amplitude a: X = a / wn^2, F = 2 zeta k X = 2 zeta m a.
 * Mass kg, wn rad/s, acceleration m/s2; displacement m, force N.
 */
export function resonantDriveForAcceleration(mass: number, naturalFrequency: number, dampingRatio: number, accelerationAmplitude: number): ResonantDrive {
  const x = accelerationAmplitude / (naturalFrequency * naturalFrequency);
  return { displacement: x, force: 2 * dampingRatio * stiffnessForNaturalFrequency(mass, naturalFrequency) * x };
}

/** Largest acceleration a body resting on a surface can follow before it slips: a = mu g (m/s2). g in m/s2. */
export function maxAccelerationBeforeSlip(frictionCoefficient: number, gravity: number): number {
  return frictionCoefficient * gravity;
}

export interface SlipLimitedDrive {
  /** largest acceleration amplitude before the upper body slips, in multiples of g */
  maxAccelerationInG: number;
  /** that acceleration amplitude, m/s2 */
  accelerationAmplitude: number;
  /** force amplitude at the combined natural frequency that produces it, N */
  forceAmplitude: number;
}

/**
 * A body of mass m resting by friction (coefficient mu) on a driven body of mass M carried on a spring k with damping ratio zeta
 * (overall, for both together). The upper body slips once the acceleration amplitude exceeds mu g, so a_max = mu g.
 * Driven at the combined natural frequency wn = sqrt(k / (m + M)): X = a / wn^2 and F = 2 zeta k X.
 * Masses kg, k N/m, g m/s2; force N.
 */
export function slipLimitedResonantDrive(upperMass: number, lowerMass: number, stiffness: number, dampingRatio: number, frictionCoefficient: number, gravity: number): SlipLimitedDrive {
  const a = maxAccelerationBeforeSlip(frictionCoefficient, gravity);
  const wn = sdofNaturalFrequency(stiffness, upperMass + lowerMass);
  return { maxAccelerationInG: a / gravity, accelerationAmplitude: a, forceAmplitude: 2 * dampingRatio * stiffness * (a / (wn * wn)) };
}

/** Logarithmic decrement from the damping ratio: delta = 2 pi zeta / sqrt(1 - zeta^2), zeta < 1. */
export function logarithmicDecrementFromDampingRatio(dampingRatio: number): number {
  if (!(dampingRatio >= 0 && dampingRatio < 1)) throw new Error("dampingRatio must satisfy 0 <= zeta < 1");
  return (2 * Math.PI * dampingRatio) / Math.sqrt(1 - dampingRatio * dampingRatio);
}

/** Damping ratio from the logarithmic decrement: zeta = delta / sqrt(4 pi^2 + delta^2). Inverse of logarithmicDecrementFromDampingRatio. */
export function dampingRatioFromLogarithmicDecrement(delta: number): number {
  return delta / Math.sqrt(4 * Math.PI * Math.PI + delta * delta);
}

/**
 * Ratio of two peaks `cycles` periods apart (later over earlier) in the free decay of an underdamped system:
 * exp(-cycles * delta) = exp(-2 pi n zeta / sqrt(1 - zeta^2)).
 */
export function peakRatioAfterCycles(dampingRatio: number, cycles: number): number {
  return Math.exp(-cycles * logarithmicDecrementFromDampingRatio(dampingRatio));
}

/** Speed of a body of mass M after ejecting mass m at speed v (momentum from rest): V = m v / M. Ejected mass is not subtracted from M. m/s. */
export function recoilSpeed(ejectedMass: number, ejectedSpeed: number, bodyMass: number): number {
  return (ejectedMass * ejectedSpeed) / bodyMass;
}

/** Torsional stiffness from a static test: kt = F * arm / rotation (N, m, rad give N.m/rad). */
export function torsionalStiffnessFromStaticLoad(force: number, arm: number, rotation: number): number {
  return (force * arm) / rotation;
}

/** Mass moment of inertia from stiffness and natural frequency: J = k / wn^2 (kg.m2 from N.m/rad and rad/s; kg from N/m). */
export function inertiaFromNaturalFrequency(stiffness: number, naturalFrequency: number): number {
  return stiffness / (naturalFrequency * naturalFrequency);
}

export interface ModalProperties {
  naturalFrequency: number;
  dampingRatio: number;
}

/** Natural frequency (rad/s) and damping ratio of one decoupled mode from its modal mass M, stiffness K and damping C: wn = sqrt(K/M), zeta = C / (2 sqrt(K M)). */
export function modalFrequencyAndDamping(modalMass: number, modalStiffness: number, modalDamping: number): ModalProperties {
  return { naturalFrequency: sdofNaturalFrequency(modalStiffness, modalMass), dampingRatio: sdofDampingRatio(modalDamping, modalStiffness, modalMass) };
}

export interface TwoDofModes {
  /** natural frequencies, rad/s, ascending */
  omega1: number;
  omega2: number;
  /** second coordinate over first for each mode (mode shape normalised to a first coordinate of 1) */
  shapeRatio1: number;
  shapeRatio2: number;
}

/**
 * Undamped two-degree-of-freedom eigenproblem (K - w^2 M) u = 0 for symmetric M and K (SI).
 * With lambda = w^2: det(K - lambda M) = 0 is a quadratic a lambda^2 + b lambda + c = 0 with
 * a = m11 m22 - m12^2, b = -(k11 m22 + k22 m11 - 2 k12 m12), c = k11 k22 - k12^2.
 * The shape ratio u2/u1 comes from the better-conditioned row of (K - lambda M).
 * Requires positive definite M and K; throws otherwise.
 */
export function twoDofUndampedModes(m11: number, m12: number, m22: number, k11: number, k12: number, k22: number): TwoDofModes {
  const a = m11 * m22 - m12 * m12;
  const b = -(k11 * m22 + k22 * m11 - 2 * k12 * m12);
  const c = k11 * k22 - k12 * k12;
  if (!(a > 0) || !(c > 0) || !(m11 > 0) || !(k11 > 0)) throw new Error("mass and stiffness matrices must be positive definite");
  const disc = Math.sqrt(Math.max(0, b * b - 4 * a * c));
  // numerically stable roots
  const q = -0.5 * (b + Math.sign(b || 1) * disc);
  const l1raw = q / a;
  const l2raw = c / q;
  const [l1, l2] = l1raw <= l2raw ? [l1raw, l2raw] : [l2raw, l1raw];
  const ratio = (lam: number) => {
    const r1 = [k11 - lam * m11, k12 - lam * m12];
    const r2 = [k12 - lam * m12, k22 - lam * m22];
    const row = Math.abs(r1[1]) + Math.abs(r1[0]) >= Math.abs(r2[1]) + Math.abs(r2[0]) ? r1 : r2;
    return row[1] === 0 ? Infinity : -row[0] / row[1];
  };
  return { omega1: Math.sqrt(l1), omega2: Math.sqrt(l2), shapeRatio1: ratio(l1), shapeRatio2: ratio(l2) };
}

/**
 * Small-swing modes of a uniform rod (mass m, length L) hinged at its end on a cart (mass M) tied to a wall by a spring k.
 * Coordinates x (cart, m) and theta (rod from the vertical, rad); linearised equations
 * (M + m) x'' + (m L / 2) theta'' + k x = 0 and (m L^2 / 3) theta'' + (m L / 2) x'' + (m g L / 2) theta = 0.
 * Shape ratio is rod angle in rad per metre of cart travel. SI units, no damping.
 */
export function cartWithHingedRodModes(cartMass: number, rodMass: number, rodLength: number, springStiffness: number, gravity: number): TwoDofModes {
  return twoDofUndampedModes(
    cartMass + rodMass,
    (rodMass * rodLength) / 2,
    (rodMass * rodLength * rodLength) / 3,
    springStiffness,
    0,
    (rodMass * gravity * rodLength) / 2,
  );
}
