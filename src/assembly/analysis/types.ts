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
  /** Index of the instance group (parts confirmed to be the same part) */
  instanceGroup: number;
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
}

export interface Interference {
  volume: number;
  bbox: Box3;
  centroid: Vec3;
  /** Set when one part lies wholly inside the other: the index of the inner part */
  containedPart: number | null;
}

export interface Distance {
  value: number;
  /** Closest point on part a and on part b */
  pointA: Vec3;
  pointB: Vec3;
  /** What the closest points lie on, for touching pairs: face, edge or vertex of each part */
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
}

export type Contact = PlanarContact | CylindricalContact;

export type FitKind = "clearance" | "size-on-size" | "interference";

export interface FitComparison {
  /** Text for the reader: always says the comparison is with geometry that carries no tolerances */
  statement: string;
  /** ISO 286 preferred hole-basis fits whose clearance range at this size contains the modelled clearance */
  matches: { fit: string; name: string; minClearanceUm: number; maxClearanceUm: number }[];
  /** Nominal size used for the table look-up, mm */
  size: number | null;
}

/** A cylinder inside a cylindrical hole on the same axis. */
export interface ShaftInHole {
  shaftPart: number;
  holePart: number;
  axis: Axis;
  shaftDiameter: number;
  holeDiameter: number;
  /** Hole minus shaft diameter; negative is interference */
  diametralClearance: number;
  radialClearance: number;
  kind: FitKind;
  /** Axial length over which both cylinders overlap */
  engagedLength: number;
  /** Axial range of the engagement along the axis direction, from the axis point */
  engagedRange: [number, number];
  /** Whether a planar contact between the two parts stops the shaft moving along +axis and along -axis */
  stop: { plus: boolean; minus: boolean };
  /**
   * guide: a fit that locates the shaft (a coaxial mate); pass-through: coaxial but with a radial gap above the
   * guiding limit; bearing: a ring pair with flush faces and a wide gap, read as a rolling bearing whose rolling
   * elements are not modelled (an assumption, stated).
   */
  role: "guide" | "pass-through" | "bearing";
  fit: FitComparison;
}

export type MateType = "planar" | "coaxial" | "bearing";

export interface Mate {
  type: MateType;
  a: number;
  b: number;
  /** planar: the contact normal (outward of a) and a point; coaxial and bearing: the axis */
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
  | "revolute"
  | "prismatic"
  | "cylindrical"
  | "screw"
  | "planar"
  | "spherical"
  | "translation"
  | "free"
  | "other";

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
  /** Number of motions free both ways */
  dof: number;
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

export type PairStatus = "interference" | "contained" | "contact" | "edge-or-point-contact" | "clearance";

export interface PairReport {
  a: number;
  b: number;
  status: PairStatus;
  interference: Interference | null;
  distance: Distance | null;
  contacts: Contact[];
  fits: ShaftInHole[];
  mates: Mate[];
  /** Freedom of b relative to a from the mates of this pair alone */
  freedom: Freedom;
  timeMs: number;
}

export interface RigidGroup {
  index: number;
  parts: number[];
  /** Why the members are joined: fixed by interference, assumed fastened size-on-size fits, clamped contacts */
  basis: string[];
}

export interface GroupJoint {
  groupA: number;
  groupB: number;
  /** Freedom of group b relative to group a in the whole mechanism */
  freedom: Freedom;
}

export interface KinematicsReport {
  /** Assumptions the motion analysis rests on */
  assumptions: string[];
  rigidGroups: RigidGroup[];
  joints: GroupJoint[];
  /** Connected sets of parts skipped because they exceed the size limit */
  skipped: { parts: number[]; reason: string }[];
}

export interface AssemblyReport {
  parts: PartInfo[];
  instances: InstanceGroup[];
  pairSearch: { method: string; margin: number; candidates: number; allPairs: number; timeMs: number };
  pairs: PairReport[];
  mates: Mate[];
  kinematics: KinematicsReport;
  limits: string[];
  timings: Record<string, number>;
}
