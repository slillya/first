// Kernel-free types of the assembly analysis (plan package 36). Lengths in mm, areas in mm2, volumes in mm3.
export type Vec3 = [number, number, number];

export interface Box3 {
  min: Vec3;
  max: Vec3;
}

export interface Axis {
  /** A point on the axis */
  point: Vec3;
  /** Unit direction */
  direction: Vec3;
}

/** Rigid placement: world = rotation * local + translation (rotation row-major 3x3). */
export interface Placement {
  rotation: number[];
  translation: Vec3;
}

export interface PartInfo {
  index: number;
  name: string;
  volume: number;
  area: number;
  centroid: Vec3;
  bbox: Box3;
  /** "solid", or what else the part is (a face, a shell, a compound of n solids): see the limits */
  shapeKind: string;
  /** Index of the instance group (parts confirmed to be the same part); null when grouping was not run */
  instanceGroup: number | null;
  /** Placement relative to the first instance of its group (identity for the first, or when not grouped) */
  placement: Placement;
}

export interface InstanceGroup {
  index: number;
  /** Part indices, first one is the reference instance */
  parts: number[];
  /** Short display code of the shape key */
  code: string | null;
  /** How membership was established */
  basis: "confirmed-identical" | "single";
  /** Largest surface deviation of a member from the reference, mm (from the identity comparison) */
  maxDeviation: number;
  /** Other parts whose keys agree but whose comparison did not confirm identity, with the verdict */
  unconfirmed: { part: number; verdict: string; reason: string }[];
  /** Parts that are mirror images of this group's reference */
  mirrored: number[];
  /** How each member after the first was confirmed: a translate on the exact faces, or the identity comparison */
  confirmedBy: { part: number; by: "translation of the exact faces" | "identity comparison" }[];
}

/** An explanation of an overlap that the evidence supports, with the evidence. */
export interface OverlapReading {
  reading: "thread drawn plain" | "press fit as modelled" | "ring of round section" | "ring wholly inside" | "no reading";
  text: string;
  evidence: string;
}

export interface Interference {
  volume: number;
  /**
   * Thickness of the overlap: for a cylinder in a hole half the negative diametral clearance, in general 2 V / A of the
   * common solid (a slab of thickness t gives t). The overlap is an interference when this exceeds the contact tolerance.
   */
  depth: number;
  /**
   * Which depth (ruling A9): "radial (fit)": half the negative diametral clearance of a shaft in a hole, the thickness
   * across the wall (the interference on the diameter is twice it); "radial (ball in socket)": ball radius less socket
   * radius; "2V/A": twice the volume over the area of the overlap, the thickness of a flat overlap less its rim, half the
   * penetration of a shallow spherical cap.
   */
  depthKind: "radial (fit)" | "radial (ball in socket)" | "2V/A";
  /** How the depth was found, in words */
  depthBasis: string;
  /** Null when the common solid could not be built (the volume then comes from the fused volume) */
  bbox: Box3 | null;
  centroid: Vec3 | null;
  /** Set when one part lies wholly inside the other: the index of the inner part */
  containedPart: number | null;
  /** What the overlap may be */
  readings: OverlapReading[];
  /** How the volume was found, when not by the common solid */
  note?: string;
}

export interface Distance {
  value: number;
  /** Closest point on part a and on part b */
  pointA: Vec3;
  pointB: Vec3;
  /** What the closest points lie on: face, edge or vertex of each part */
  supportA: string;
  supportB: string;
}

export interface PlanarContact {
  kind: "planar";
  /** Outward normal of part a's face: part b may move along it, not against it */
  normal: Vec3;
  /** A point of the contact plane (the patch centroid) */
  point: Vec3;
  area: number;
  /** Gap between the two planes along the normal (negative: they overlap by that much), within the contact tolerance */
  gap: number;
  /** Outline points of the patch (used for the contact constraints) */
  outline: Vec3[];
}

export interface CylindricalContact {
  kind: "cylindrical";
  axis: Axis;
  radius: number;
  area: number;
  /** Part whose surface is the convex one (the shaft) */
  shaft: number;
  /** How the area was found */
  areaBasis: string;
}

/** A ball in a socket or a cone in a seat: matching surfaces of revolution, read by sampled points of the patch. */
export interface SurfaceContact {
  kind: "spherical" | "conical";
  /** spherical: the centre; conical: the axis */
  centre?: Vec3;
  axis?: Axis;
  radius?: number;
  halfAngle?: number;
  area: number;
  /** Part whose surface is the convex one */
  inner: number;
  /** Sampled points of the patch with the outward normal of part a's surface there */
  samples: { point: Vec3; normal: Vec3 }[];
}

export type Contact = PlanarContact | CylindricalContact | SurfaceContact;

export type FitKind = "clearance" | "size-on-size" | "interference";

export interface FitBand {
  /** Nominal size used for the table look-up, mm */
  size: number;
  /** The ISO 286 band of that size: over the first up to and including the second, mm */
  band: [number, number];
  matches: { fit: string; name: string; minClearanceUm: number; maxClearanceUm: number }[];
}

export interface FitComparison {
  /** Text for the reader: always says the comparison is with geometry that carries no tolerances */
  statement: string;
  /** ISO 286 preferred hole-basis fits whose clearance range contains the modelled clearance (each with the size used) */
  matches: { fit: string; name: string; minClearanceUm: number; maxClearanceUm: number; size: number }[];
  /** Nominal size of the first (or only) band compared, mm */
  size: number | null;
  /** Every band compared: two when the diameters lie in different bands or within the clearance of a band limit */
  bands: FitBand[];
}

/** What decides a size-on-size or interference fit, when anything does. */
export interface FitDecision {
  by: "press fit as modelled" | "thread drawn plain" | "caller's hint";
  /** fixed: holds rigidly; joint: turns and slides unless stopped */
  holds: "fixed" | "joint";
  text: string;
}

/** A cylinder inside a cylindrical hole: the shaft's axis lies inside the hole over the engaged length. */
export interface ShaftInHole {
  shaftPart: number;
  holePart: number;
  /** The hole's axis */
  axis: Axis;
  shaftDiameter: number;
  holeDiameter: number;
  /** Hole minus shaft diameter; negative is interference */
  diametralClearance: number;
  radialClearance: number;
  kind: FitKind;
  /** Axial length over which both cylinders overlap */
  engagedLength: number;
  /** Axial range of the engagement along the hole's axis, from its axis point */
  engagedRange: [number, number];
  /** Largest offset of the shaft's axis from the hole's over the engagement, mm */
  eccentricity: number;
  /** Angle between the two axes, rad */
  tilt: number;
  /** Smallest radial gap over the engagement (negative: the shaft overlaps the wall by that much on one side) */
  smallestGap: number;
  /** Whether a planar contact between the two parts stops the shaft moving along +axis and along -axis */
  stop: { plus: boolean; minus: boolean };
  /**
   * guide: locates the shaft (a coaxial mate); pass-through: clearance above the guide limit, no constraint on position;
   * bearing: a ring pair with flush faces and a wide gap, read as a rolling bearing (an assumption, stated);
   * not-classified: a clearance fit outside the size range of the ISO 286 tables.
   */
  role: "guide" | "pass-through" | "bearing" | "not-classified";
  /** For a clearance fit: the guide limit used (largest clearance of H11/c11 at the size), um; null outside the tables */
  guideLimitUm: number | null;
  /** For an interference fit: the press-fit limit used (largest interference of the preferred fits at the size), um */
  pressLimitUm: number | null;
  fit: FitComparison;
  /** What decides the fit (press fit, thread, hint); null when nothing does */
  decided: FitDecision | null;
  /** Notes: a listed clearance-hole size, a thread's major diameter, play not located */
  notes: string[];
}

/** Two opposite faces of one part (a tab, a key, a slider) between two facing faces of the other (a slot). */
export interface WidthFit {
  tabPart: number;
  slotPart: number;
  /** Normal of the slot walls */
  normal: Vec3;
  tabWidth: number;
  slotWidth: number;
  /** Slot minus tab width */
  clearance: number;
  role: "guide" | "pass-through" | "not-classified";
  guideLimitUm: number | null;
  fit: FitComparison;
  /** Outline points of the overlap of each tab face with its wall (for the constraint rows) */
  outline: Vec3[];
}

export type MateType = "planar" | "coaxial" | "bearing" | "width" | "spherical" | "conical" | "fixed";

export interface Mate {
  type: MateType;
  a: number;
  b: number;
  /** planar and width: the normal (planar: outward of a) and a point; coaxial, bearing, conical: the axis */
  normal?: Vec3;
  point?: Vec3;
  axis?: Axis;
  /** coaxial: the fit kind */
  fit?: FitKind;
  area?: number;
  /** Plain statement with numbers */
  text: string;
  /** Set when the mate rests on an assumption rather than on geometry alone */
  assumption?: string;
}

export type FreedomKind =
  | "fixed"
  | "resting"
  | "revolute"
  | "prismatic"
  | "cylindrical"
  | "screw"
  | "planar"
  | "spherical"
  | "translation"
  | "free"
  | "other"
  | "undetermined";

/** A motion one way only: a unilateral contact can open. */
export interface OneSided {
  kind: "translation" | "rotation" | "general";
  /** Translation direction, or rotation axis direction */
  direction: Vec3;
  /** For a rotation: a point on the axis */
  point?: Vec3;
  text: string;
}

export interface Freedom {
  kind: FreedomKind;
  /** Number of motions free both ways; null when not determined */
  dof: number | null;
  axis?: Axis;
  /** planar: the plane normal */
  normal?: Vec3;
  /** translation: the directions */
  directions?: Vec3[];
  pitch?: number;
  /** Motions possible one way only (held by a contact on one side) */
  oneSided: OneSided[];
  text: string;
}

export type PairStatus = "interference" | "contained" | "contact" | "edge-or-point-contact" | "clearance" | "not-determined";

/** A decision that fell within a factor of 3 of its threshold. */
export interface Borderline {
  what: string;
  value: number;
  threshold: number;
  /** Which side it fell on, in words */
  side: string;
}

export interface PairReport {
  a: number;
  b: number;
  status: PairStatus;
  /** Why the status is not-determined, or what touches when no contact is classified */
  reason?: string;
  interference: Interference | null;
  /** Null when not computed (the parts overlap or a contact was found: the distance is zero) */
  distance: Distance | null;
  contacts: Contact[];
  fits: ShaftInHole[];
  widthFits: WidthFit[];
  mates: Mate[];
  /** Freedom of b relative to a from the mates of this pair alone (in the report's reading) */
  freedom: Freedom;
  borderline: Borderline[];
  /** Other findings on the pair (cylinder pairings set aside, and why) */
  notes: string[];
  /** Steps not run, or stopped, because the pair's time limit was reached: the pair is then not determined (ruling A1) */
  incomplete: string[];
  /** Steps that ran past the limit: a kernel operation that cannot be interrupted, with how long it took and how far past */
  overran: string[];
  timeMs: number;
}

export interface RigidGroup {
  index: number;
  parts: number[];
  /** Why the members are joined */
  basis: string[];
}

export interface GroupJoint {
  groupA: number;
  groupB: number;
  /** Freedom of group b relative to group a in the whole mechanism */
  freedom: Freedom;
}

/** One connected set of parts (parts linked by mates or touching) and its mobility. */
export interface ConnectedSet {
  parts: number[];
  /**
   * Independent motions possible both ways, beyond the rigid motion of the whole set. Null when not analysed, and null
   * whenever a pair of the set is not determined: then mobilityRange holds the range (ruling A7).
   */
  mobility: number | null;
  /** With open (not determined) pairs: mobility with them all rigid, and with them all free; null otherwise */
  mobilityRange: [number, number] | null;
  /** Of those, motions that only turn a round part about its own axis (moves nothing else) */
  idle: { part: number; text: string }[];
  /** Constraint rows minus rank: the sum of each pair's constraints, less what they constrain together */
  redundant: number | null;
  /** Smallest mobility after moving every joint position slightly (seeded, directions kept) */
  mobilityNearby: number | null;
  nearby: { size: number; trials: number; why: string };
  /** Relations in this set that are not determined (open pairs): touching or overlapping but not classified, or cut short */
  notDetermined: string[];
  /** Parts that do not move at the pose drawn although the mechanism moves (a singular pose: ruling A2) */
  singular: string[];
  /** The rigid groups if the open pairs held rigidly, when they differ from rigidGroups; null otherwise */
  rigidIfOpenHold: number[][] | null;
  text: string;
}

export interface UndecidedFit {
  shaftPart: number;
  holePart: number;
  axis: Axis;
  diameter: number;
  text: string;
}

export interface KinematicsReport {
  /** The reading of size-on-size fits used for the groups and joints below */
  reading: "joint" | "fastened";
  /** Assumptions the motion analysis rests on */
  assumptions: string[];
  rigidGroups: RigidGroup[];
  joints: GroupJoint[];
  sets: ConnectedSet[];
  /** Parts that touch nothing */
  unconnected: number[];
  /** Joints with no motion both ways but motion one way (a part resting on another) */
  restingContacts: number;
  /** Size-on-size fits that geometry cannot decide (running fit, press fit or thread) */
  undecided: UndecidedFit[];
  /** The other reading in short, when undecided fits exist */
  otherReading: { reading: "joint" | "fastened"; rigidGroups: number[][]; mobility: (number | null)[]; mobilityRange: ([number, number] | null)[]; text: string } | null;
  /** Connected sets skipped because they exceed the size limit */
  skipped: { parts: number[]; reason: string }[];
}

/** What became of one of the caller's hints (ruling A3). */
export interface HintReport {
  part: number;
  role: string;
  /** applied to at least one fit; overruled by the geometry on every fit it concerns; unused: no such part or no fit; not-determined: a pair of the part was cut short */
  status: "applied" | "overruled" | "unused" | "not-determined";
  /** Per fit, what the hint did and why */
  text: string[];
}

export interface AssemblyReport {
  /** Units and the contact tolerance assumed (ruling A8) */
  units: { length: "mm"; contactTol: number; text: string };
  /** Each of the caller's hints, answered */
  hints: HintReport[];
  parts: PartInfo[];
  instances: InstanceGroup[];
  pairSearch: { method: string; margin: number; candidates: number; allPairs: number; timeMs: number };
  /** Work done to group repeated parts: parts meshed for a key, identity comparisons, members confirmed as translates */
  identityWork: { meshed: number; compared: number; byTranslation: number } | null;
  pairs: PairReport[];
  mates: Mate[];
  kinematics: KinematicsReport;
  /** Tolerances used */
  tolerances: { contact: number; sizeOnSize: number };
  limits: string[];
  timings: Record<string, number>;
}
