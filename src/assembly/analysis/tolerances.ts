// Every tolerance and threshold of the assembly analysis, with its reason, and the table of them (THRESHOLDS).
// Lengths in mm, angles in radians. None is tuned to a case: each follows from the kernel's precision, the noise of
// a STEP round trip, a table of the fits module, a ruling of the review, or numerical analysis of the solver.
// The other files of src/assembly/analysis hold no bare numeric tolerance (a test scans them).

/**
 * Default contact tolerance: two surfaces closer than this touch, two radii that differ by less are one radius.
 * The kernel's own precision is 1e-7 mm; a STEP round trip moves placements by about 1e-5 mm (measured by the
 * reviewer on a file written in inches and read back); 0.1 um is below any clearance a drawing can call for. An option
 * (contactTol); the limits below derive from it.
 */
export const DEFAULT_CONTACT_TOL = 1e-4;

/** The kernel's precision (Precision::Confusion), mm: below this two points are one for the kernel itself. */
export const KERNEL_PRECISION = 1e-7;

/**
 * When the smallest cylinder radius or the smallest part is below this many contact tolerances, fits whose clearance
 * is a small share of the size can no longer be told from size on size: the report says so (review ruling RA5).
 */
export const SMALL_MODEL_FACTOR = 1000;

/**
 * The face-merged copy of a part (used only to read its surfaces) is used when its volume equals the raw volume
 * within this share (review ruling RA1); the kernel's volume integrals agree to about 1e-10 relative on one solid.
 */
export const UNIFY_VOLUME_SHARE = 1e-9;

/**
 * An overlap volume below this share of the two parts' volumes is integration noise, not a solid: the kernel's volume
 * integrals are good to about 1e-10 relative, so V(A) + V(B) - V(A fused with B) of two parts that only touch comes
 * out at that order. A numerical floor only; whether an overlap is an interference is decided by its depth.
 */
export const VOLUME_NOISE_SHARE = 1e-9;

/** A part whose overlap with another is at least (1 - this) of its own volume lies wholly inside it (integrals good to 1e-10). */
export const CONTAINED_SLACK = 1e-6;

/**
 * An overlap is accounted for by the fits of the pair (a thread drawn plain, a press fit) when its volume is no larger
 * than the fits' own overlap volumes by more than this share (volume integrals agree to about 1e-10 relative).
 */
export const VOLUME_MATCH_SHARE = 1e-6;

/** A decision whose measured value lies within this factor of its threshold (either side) is listed as borderline (ruling RA5). */
export const BORDERLINE_FACTOR = 3;

/**
 * Candidate pairs: bounding boxes are grown by this margin (mm) before the overlap test, so every pair closer than the
 * margin is examined exactly. Pairs farther apart are not reported. An option.
 */
export const DEFAULT_PAIR_MARGIN = 2;

/**
 * Time limit per pair (ms), an option. Measured: a pair of the fixtures or of plain blocks takes 1 to 50 ms; the
 * largest single pair measured, a plate with 900 holes on a comb of 900 pins, took 30 s (common 13.5 s, the volume
 * cross-check 13.6 s; the distance step is skipped for touching parts, ruling RA9). Sixty seconds is twice that and a
 * thousand times the common pair; a pair that needs more is reported as incomplete rather than left to hold the whole
 * analysis.
 */
export const DEFAULT_PAIR_TIME_LIMIT_MS = 60_000;

/**
 * The motion analysis of a connected set of parts is a dense linear problem with 6 unknowns per part; above this many
 * parts in one connected set it is skipped (stated in the report) rather than left to run for minutes.
 */
export const KINEMATICS_MAX_PARTS = 80;

/**
 * Repeated parts (ruling A10) count as one part at the identity package's counting resolution (compare.ts, samePart):
 * the larger of IDENTITY_RESOLUTION_MIN and IDENTITY_RESOLUTION_SHARE of the part's diagonal. The mesh behind each key
 * is made at IDENTITY_MESH_SHARE of that resolution. The comparison states its resolution as the measured distance
 * plus the sum of the two accuracies, and two meshes of one surface lie within that sum of each other, so the stated
 * resolution is at most twice the sum: with each mesh at a quarter, it is at most the counting resolution. (Round 3
 * first used a half, which left the stated resolution above it whenever the measured distance was not zero: two
 * gears turned half a tooth apart were then not grouped.)
 */
export const IDENTITY_RESOLUTION_MIN = 0.05;
export const IDENTITY_RESOLUTION_SHARE = 0.002;
export const IDENTITY_MESH_SHARE = 0.25;

/**
 * The face merge (used to read surfaces) is dropped when it raised the shape's tolerance more than this many times
 * (and beyond the contact tolerance): such a merge moved an edge off its faces (seen on a sphere read from STEP, where
 * the merged rim came out 3.4 mm off), which the volume check alone may not show.
 */
export const UNIFY_TOL_GROWTH = 10;

/** Points sampled on each edge of a contact patch for the contact constraints (the patch's outline). */
export const PATCH_SAMPLES_PER_EDGE = 8;

/**
 * Curved contact patches (spheres, cones) are also sampled at the vertices of a coarse mesh; its chord deviation is
 * this share of the patch's size and its angular deflection MESH_ANGLE: the points only need to span the patch.
 */
export const MESH_SIZE_SHARE = 0.1;
export const MESH_ANGLE = 0.35;

/**
 * Mobility under perturbation: every joint position is moved by a seeded random vector of this share of the model's
 * size (its half diagonal), directions kept. It is large against the rank threshold (1e-9 relative), so a rank that
 * depends on exact alignment changes visibly, and small against the geometry (0.1 percent), so the joint layout is the
 * same mechanism. Three trials, the smallest mobility kept (ruling RA7).
 */
export const NEARBY_SHARE = 1e-3;
export const NEARBY_TRIALS = 3;
export const NEARBY_SEED = 36;

/**
 * Upper limit of the first size band of ISO 286 (mm): every size up to it shares one set of tolerances. When the
 * typical feature of an assembly (the median of its part diagonals, hole diameters and slot widths) lies in that band,
 * the report asks for the units to be checked: a model in inches read as millimetres is 25.4 times too small and lands
 * there, where the fits can no longer follow the size (ruling A8).
 */
export const ISO_FIRST_BAND_MM = 3;

/** Sizes of the ISO 286 tables (mm): fits are compared, and clearance fits classified, only within (0, 500]. */
export const ISO_MAX_SIZE = 500;

/** Table sums of the fits module are whole micrometres; this much (um) absorbs floating-point noise in a comparison. */
export const ISO_UM_NOISE = 1e-9;

// ----- numerical tolerances of the motion analysis (dimensionless: rows and twists are scaled to order one) -----

/** Relative pivot threshold for ranks and null spaces (double precision leaves about 1e-13 on rows of order one). */
export const RANK_TOL = 1e-9;
/** Gram-Schmidt: a vector whose remainder is below this share of the largest input is dependent. */
export const ORTHO_TOL = 1e-9;
/** Completing an orthonormal basis: a unit vector whose remainder is below this is in the span already. */
export const COMPLEMENT_TOL = 1e-6;
/** Simplex: entries below this are zero for the pivot choice (tableau entries are of order one). */
export const LP_PIVOT_TOL = 1e-10;
/** Simplex: two ratios closer than this tie (Bland's rule then picks the lowest index, which prevents cycling). */
export const LP_TIE_TOL = 1e-12;
/** Simplex: an artificial variable left above this at the end means no feasible point. */
export const LP_ARTIFICIAL_TOL = 1e-7;
/** Simplex: a solution is checked in the original inequalities, each allowed this much (relative) violation. */
export const LP_CHECK_TOL = 1e-6;
/**
 * Simplex: when round-off defeats Bland's rule on a degenerate problem (the iteration limit is reached), the problem is
 * solved again with each inequality relaxed by a distinct amount up to this, which removes the degeneracy; a thousand
 * times below LP_CHECK_TOL, so the answer is still checked in the unrelaxed inequalities.
 */
export const LP_PERTURB = 1e-9;
/** Two twists of order one are the same motion when no component differs by more than this. */
export const TWIST_SAME_TOL = 1e-7;
/** Two unit directions are parallel (or perpendicular) when their dot product is within this of 1 (or of 0). */
export const DIRECTION_TOL = 1e-6;
/** A twist's angular part is zero (a pure translation) when below this share of its linear part. */
export const ANGULAR_ZERO = 1e-7;
/** Sign convention: the first component of a unit direction above this decides its sign. */
export const SIGN_TOL = 1e-9;
/** Numbers printed below this are printed as 0 (they are round-off of a value that is zero by construction). */
export const PRINT_ZERO = 5e-7;
/** A 3 x 3 determinant (of a normal matrix) below this is singular (entries of order one). */
export const DET_TOL = 1e-12;

// ----- tolerances that derive from the contact tolerance -----

export interface Tolerances {
  /** Touching: distance, plane offset, radius agreement, axis offset over a length */
  contact: number;
  /** A shaft and a hole are size on size when the diameters differ by at most this (one contact tolerance per radius) */
  sizeOnSize: number;
  /** A contact patch must be wider than this (2 x area / perimeter) to be a patch, not a line or a point */
  patchWidth: number;
  /** A shaft must be engaged in a hole over more than this length to be in it */
  engagement: number;
  /** A joint is a screw rather than revolute when its pitch exceeds this (mm per radian) */
  pitch: number;
  /** Points of a contact outline closer than this are one point */
  dedupe: number;
  /** Below this smallest radius or part size the report warns that small fits cannot be told from size on size */
  smallModel: number;
}

/** The tolerances for a contact tolerance (default DEFAULT_CONTACT_TOL). */
export function tolerancesFor(contactTol = DEFAULT_CONTACT_TOL): Tolerances {
  if (!(contactTol > 0) || !Number.isFinite(contactTol)) throw new Error(`contactTol must be a positive length in mm (got ${contactTol})`);
  return {
    contact: contactTol,
    sizeOnSize: 2 * contactTol,
    patchWidth: contactTol,
    engagement: contactTol,
    pitch: contactTol,
    dedupe: contactTol / 10,
    smallModel: SMALL_MODEL_FACTOR * contactTol,
  };
}

export interface ThresholdRow {
  name: string;
  value: number | string;
  unit: string;
  reason: string;
}

/** Every threshold above as data, for reports. */
export const THRESHOLDS: ThresholdRow[] = [
  { name: "DEFAULT_CONTACT_TOL", value: DEFAULT_CONTACT_TOL, unit: "mm", reason: "kernel 1e-7 mm; STEP round trip about 1e-5 mm; 0.1 um is below any drawn clearance (option contactTol)" },
  { name: "sizeOnSize", value: "2 x contactTol", unit: "mm", reason: "one contact tolerance on each radius" },
  { name: "patchWidth", value: "contactTol", unit: "mm", reason: "a patch no wider than the contact tolerance cannot be told from a line or a point" },
  { name: "engagement", value: "contactTol", unit: "mm", reason: "a shaft must enter a hole by more than the contact tolerance" },
  { name: "pitch", value: "contactTol", unit: "mm/rad", reason: "a screw motion with a smaller pitch cannot be told from a turn" },
  { name: "dedupe", value: "contactTol / 10", unit: "mm", reason: "outline points closer than a tenth of the contact tolerance are one point" },
  { name: "SMALL_MODEL_FACTOR", value: SMALL_MODEL_FACTOR, unit: "1", reason: "model smaller than 1000 contact tolerances: small fits read as size on size (ruling RA5)" },
  { name: "KERNEL_PRECISION", value: KERNEL_PRECISION, unit: "mm", reason: "the kernel's own point tolerance" },
  { name: "UNIFY_VOLUME_SHARE", value: UNIFY_VOLUME_SHARE, unit: "1", reason: "face-merged copy used for surfaces only when its volume agrees (ruling RA1)" },
  { name: "VOLUME_NOISE_SHARE", value: VOLUME_NOISE_SHARE, unit: "1", reason: "volume integrals good to 1e-10 relative; a numerical floor, not the interference test" },
  { name: "CONTAINED_SLACK", value: CONTAINED_SLACK, unit: "1", reason: "volume integrals good to 1e-10 relative" },
  { name: "VOLUME_MATCH_SHARE", value: VOLUME_MATCH_SHARE, unit: "1", reason: "an overlap no larger than its fits' overlap volumes is accounted for by them" },
  { name: "BORDERLINE_FACTOR", value: BORDERLINE_FACTOR, unit: "1", reason: "decisions within this factor of their threshold are listed (ruling RA5)" },
  { name: "guide limit", value: "max clearance of H11/c11", unit: "um", reason: "loosest preferred clearance fit at the size (fits module); wider does not locate (ruling RA3)" },
  { name: "press-fit limit", value: "max interference of the preferred fits", unit: "um", reason: "largest interference of the fits module's preferred fits at the size (ruling RA2)" },
  { name: "DEFAULT_PAIR_MARGIN", value: DEFAULT_PAIR_MARGIN, unit: "mm", reason: "pairs farther apart are not examined (option margin)" },
  { name: "DEFAULT_PAIR_TIME_LIMIT_MS", value: DEFAULT_PAIR_TIME_LIMIT_MS, unit: "ms", reason: "four times the slowest pair measured (about 15 s); option pairTimeLimitMs" },
  { name: "KINEMATICS_MAX_PARTS", value: KINEMATICS_MAX_PARTS, unit: "parts", reason: "dense 6N problem; larger connected sets are skipped and reported" },
  { name: "PATCH_SAMPLES_PER_EDGE", value: PATCH_SAMPLES_PER_EDGE, unit: "points", reason: "outline of a contact patch; a curved outline becomes its inscribed polygon" },
  { name: "MESH_SIZE_SHARE", value: MESH_SIZE_SHARE, unit: "1", reason: "sample points spanning a curved patch" },
  { name: "MESH_ANGLE", value: MESH_ANGLE, unit: "rad", reason: "sample points spanning a curved patch" },
  { name: "NEARBY_SHARE", value: NEARBY_SHARE, unit: "1", reason: "joint perturbation: far above the rank threshold, 0.1 percent of the size (ruling RA7)" },
  { name: "NEARBY_TRIALS", value: NEARBY_TRIALS, unit: "trials", reason: "ruling RA7: three seeded trials, smallest kept" },
  { name: "NEARBY_SEED", value: NEARBY_SEED, unit: "1", reason: "fixed seed: the same model gives the same report" },
  { name: "IDENTITY_RESOLUTION_MIN", value: IDENTITY_RESOLUTION_MIN, unit: "mm", reason: "repeated parts are one part at the identity package's counting resolution (its floor)" },
  { name: "IDENTITY_RESOLUTION_SHARE", value: IDENTITY_RESOLUTION_SHARE, unit: "1", reason: "the same resolution as a share of the part's diagonal" },
  { name: "IDENTITY_MESH_SHARE", value: IDENTITY_MESH_SHARE, unit: "1", reason: "the key's mesh at a quarter of the resolution: the stated resolution (measured distance plus both accuracies) is at most twice the sum of the accuracies" },
  { name: "UNIFY_TOL_GROWTH", value: UNIFY_TOL_GROWTH, unit: "1", reason: "a face merge that raises the shape's tolerance tenfold moved an edge off its faces" },
  { name: "ISO_FIRST_BAND_MM", value: ISO_FIRST_BAND_MM, unit: "mm", reason: "first size band of ISO 286: a typical feature there asks for the units to be checked (an inch model read as mm lands there)" },
  { name: "ISO_MAX_SIZE", value: ISO_MAX_SIZE, unit: "mm", reason: "range of the ISO 286 tables" },
  { name: "ISO_UM_NOISE", value: ISO_UM_NOISE, unit: "um", reason: "floating-point noise on whole-micrometre table sums" },
  { name: "RANK_TOL", value: RANK_TOL, unit: "1", reason: "relative pivot threshold on rows scaled to order one" },
  { name: "ORTHO_TOL", value: ORTHO_TOL, unit: "1", reason: "dependent vectors in Gram-Schmidt" },
  { name: "COMPLEMENT_TOL", value: COMPLEMENT_TOL, unit: "1", reason: "completing an orthonormal basis" },
  { name: "LP_PIVOT_TOL", value: LP_PIVOT_TOL, unit: "1", reason: "simplex pivot entries of order one" },
  { name: "LP_TIE_TOL", value: LP_TIE_TOL, unit: "1", reason: "simplex ratio ties (Bland's rule)" },
  { name: "LP_ARTIFICIAL_TOL", value: LP_ARTIFICIAL_TOL, unit: "1", reason: "simplex: infeasible when the artificial variable stays above this" },
  { name: "LP_CHECK_TOL", value: LP_CHECK_TOL, unit: "1", reason: "simplex solution checked in the original inequalities" },
  { name: "LP_PERTURB", value: LP_PERTURB, unit: "1", reason: "simplex retried with distinct small relaxations when degenerate cycling reaches the iteration limit" },
  { name: "TWIST_SAME_TOL", value: TWIST_SAME_TOL, unit: "1", reason: "two scaled twists are one motion" },
  { name: "DIRECTION_TOL", value: DIRECTION_TOL, unit: "1", reason: "unit directions parallel or perpendicular" },
  { name: "ANGULAR_ZERO", value: ANGULAR_ZERO, unit: "1", reason: "a twist with no angular part is a translation" },
  { name: "SIGN_TOL", value: SIGN_TOL, unit: "1", reason: "sign convention of a direction" },
  { name: "PRINT_ZERO", value: PRINT_ZERO, unit: "1", reason: "round-off printed as 0" },
  { name: "DET_TOL", value: DET_TOL, unit: "1", reason: "singular 3 x 3 normal matrix" },
];
