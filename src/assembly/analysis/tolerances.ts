// Every tolerance and threshold of the assembly analysis, with its reason. Lengths in mm, angles in radians.
// None is tuned to a fixture: each follows from the kernel's precision, a derived bound or a stated convention.

/**
 * Two surfaces closer than this touch; a distance above it is a clearance. The kernel's own precision is 1e-7 mm
 * and a solid read from STEP carries face tolerances up to about 1e-5 mm; a rigid motion of a part 1 m across
 * moves its coordinates by about 1e-13 mm in double precision. 1e-4 mm sits a factor of ten above the largest of
 * these and a factor of twenty below the smallest gap the analysis must call open (0.002 mm, the negative control).
 */
export const CONTACT_TOL = 1e-4;

/**
 * Two directions are parallel (and two axes coaxial) within this angle. It is CONTACT_TOL over 100 mm, so a
 * misalignment at this angle moves a point at 100 mm from the pivot by no more than the contact tolerance.
 */
export const ANGLE_TOL = 1e-6;

/** Two axes are the same line when the distance between them is at most this (the contact tolerance). */
export const AXIS_TOL = CONTACT_TOL;

/**
 * A face overlap smaller than this area is no contact (an edge or a point touches). 1e-6 mm2 is a square 1 um on
 * a side, below any physical contact patch and far above the area of the degenerate faces a boolean returns
 * when two faces meet along a line (zero to about 1e-12 mm2).
 */
export const MIN_CONTACT_AREA = 1e-6;

/**
 * A common volume above this is an interference. 1e-6 mm3 is a cube 0.01 mm on a side; the boolean's own noise on
 * touching solids is zero (no solid is returned) or below 1e-12 mm3.
 */
export const MIN_INTERFERENCE_VOLUME = 1e-6;

/**
 * A part whose common volume with another is this share of its own volume or more is contained in the other.
 * The kernel's volume integrals are good to about 1e-10 relative; 1e-6 leaves margin.
 */
export const CONTAINED_SHARE = 1 - 1e-6;

/**
 * A shaft and a hole are size on size when the two diameters differ by no more than twice the contact tolerance
 * (each radius may carry one contact tolerance).
 */
export const SIZE_ON_SIZE = 2 * CONTACT_TOL;

/**
 * Design convention: a shaft in a coaxial hole guides (is a kinematic constraint) when the radial gap is at most
 * this share of the shaft radius. The loosest clearance holes for metric fasteners leave a radial gap of about a
 * fifth of the bolt radius; a gap larger than a quarter is a pass-through, not a locating fit, and is reported
 * as coaxial without being taken as a mate.
 */
export const GUIDE_GAP_SHARE = 0.25;

/** A shaft must be engaged in a hole over more than this length (the contact tolerance) to count as a fit. */
export const MIN_ENGAGEMENT = CONTACT_TOL;

/**
 * Candidate pairs: bounding boxes are grown by this margin (mm) before the overlap test, so every pair closer than
 * the margin is examined exactly. Pairs farther apart are not reported. The kernel's boxes already enclose the
 * part (they may be larger than it, never smaller).
 */
export const DEFAULT_PAIR_MARGIN = 2;

/** Kinematics: relative rank threshold of the constraint matrices (rows are scaled to order one). */
export const RANK_TOL = 1e-9;

/** Kinematics: a joint is revolute rather than a screw when its pitch is below this length (the contact tolerance). */
export const PITCH_TOL = CONTACT_TOL;

/**
 * The motion analysis of a connected set of parts is a dense linear problem of 6 unknowns per part; above this many
 * parts in one connected set it is skipped (stated in the report) rather than left to run for minutes.
 */
export const KINEMATICS_MAX_PARTS = 80;

/** Points sampled on each edge of a contact patch for the contact constraints (the patch's corners and outline). */
export const PATCH_SAMPLES_PER_EDGE = 8;

export interface ThresholdRow {
  name: string;
  value: number;
  unit: string;
  reason: string;
}

/** The table above as data, for reports. */
export const THRESHOLDS: ThresholdRow[] = [
  { name: "CONTACT_TOL", value: CONTACT_TOL, unit: "mm", reason: "10x above kernel and STEP face tolerances, 20x below the 0.002 mm gap that must read as open" },
  { name: "ANGLE_TOL", value: ANGLE_TOL, unit: "rad", reason: "contact tolerance over 100 mm" },
  { name: "AXIS_TOL", value: AXIS_TOL, unit: "mm", reason: "same as the contact tolerance" },
  { name: "MIN_CONTACT_AREA", value: MIN_CONTACT_AREA, unit: "mm2", reason: "1 um square: below any real patch, above boolean noise for line contact" },
  { name: "MIN_INTERFERENCE_VOLUME", value: MIN_INTERFERENCE_VOLUME, unit: "mm3", reason: "0.01 mm cube; boolean noise on touching solids is below 1e-12" },
  { name: "CONTAINED_SHARE", value: CONTAINED_SHARE, unit: "1", reason: "volume integrals good to 1e-10 relative" },
  { name: "SIZE_ON_SIZE", value: SIZE_ON_SIZE, unit: "mm", reason: "one contact tolerance on each radius" },
  { name: "GUIDE_GAP_SHARE", value: GUIDE_GAP_SHARE, unit: "1", reason: "convention: loosest fastener clearance holes leave about 0.2 of the radius; wider is a pass-through" },
  { name: "MIN_ENGAGEMENT", value: MIN_ENGAGEMENT, unit: "mm", reason: "same as the contact tolerance" },
  { name: "DEFAULT_PAIR_MARGIN", value: DEFAULT_PAIR_MARGIN, unit: "mm", reason: "pairs farther apart are not examined (an option)" },
  { name: "RANK_TOL", value: RANK_TOL, unit: "1", reason: "relative pivot threshold on rows scaled to order one" },
  { name: "PITCH_TOL", value: PITCH_TOL, unit: "mm", reason: "same as the contact tolerance" },
  { name: "KINEMATICS_MAX_PARTS", value: KINEMATICS_MAX_PARTS, unit: "parts", reason: "dense 6N problem; larger connected sets are skipped and reported" },
  { name: "PATCH_SAMPLES_PER_EDGE", value: PATCH_SAMPLES_PER_EDGE, unit: "points", reason: "outline of a contact patch; a curved outline is replaced by its inscribed polygon" },
];
