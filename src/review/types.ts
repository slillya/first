// Contract between the recognizer, the rule engine, the review tools and the UI.
// Lengths in mm, angles in degrees. Directions are unit vectors in part coordinates.

export type Vec3 = [number, number, number];
export type FaceKind = "plane" | "cylinder" | "cone" | "sphere" | "torus" | "other";

/** Recognizer input. Same layout as kernel MeshData, plus optional exact face kinds from the B-rep. */
export interface ReviewMesh {
  positions: Float32Array;
  indices: Uint32Array;
  /** start and count are in index entries (3 per triangle), as the kernel produces them */
  faceGroups: { start: number; count: number; faceId: number }[];
  faceKinds?: Record<number, FaceKind>; // absent for STL: infer by fitting
  /** Repairs made to the mesh before it was segmented (winding made consistent, inside-out turned), in words */
  notes?: string[];
  /** When given, positions are relative to this point (kept in double precision): part coordinates far from the origin lose nothing to single precision */
  origin?: Vec3;
}

export interface HoleFeature { type: "hole"; id: string; diameter: number; depth: number; through: boolean; axis: Vec3; center: Vec3; faceIds: number[] }
export interface ShaftFeature { type: "shaft"; id: string; diameter: number; length: number; axis: Vec3; center: Vec3; faceIds: number[] }
/**
 * A cantilever beam of rectangular section.
 * - length: from the root to the load point, which is the hook crest (its rootward end) when there is a hook, else the free end.
 * - axis: unit vector from root to tip. bendNormal: thickness direction, pointing to the hook side; the arm deflects the other way.
 * - thicknessRoot / thicknessTip: thickness at the root and at the load point (linear fit along the beam, hook excluded).
 * - hook.height: how far the hook stands above the beam face, which is the deflection during assembly.
 * - lead and return angles are measured from the beam axis (Bayer's convention): 90 degrees is a square, permanent return face.
 */
export interface CantileverFeature {
  type: "cantilever"; id: string;
  length: number; width: number; thicknessRoot: number; thicknessTip: number;
  rootCenter: Vec3; tipCenter: Vec3; axis: Vec3; bendNormal: Vec3;
  inWall: boolean;            // U-slot tab cut in a wall, versus a protruding arm
  rootRadius: number | null;  // fillet at the root, null if sharp
  hook: { height: number; leadAngleDeg: number | null; returnAngleDeg: number | null } | null;
  faceIds: number[];
  /** Width at the load point when the arm narrows toward its tip (width is then the root width) */
  widthTip?: number;
  /** A through window in the arm: start from the root along the axis, its length and its width */
  window?: { start: number; length: number; width: number } | null;
  /**
   * Thickness and width at stations from the root (s = 0) to the load point (s = length), at least 9. Between
   * stations both vary linearly. The thickness at a station is measured where the arm can be measured (past the
   * root fillet, short of the hook) and is the straight-line fit of those measurements elsewhere.
   */
  profile?: { s: number; thickness: number; width: number }[];
  /**
   * What the arm is (see DEFINITIONS in recognize.ts): a snap arm has a hook; a hook-less arm is a spring finger
   * when it is long and slender, else a plate standing on a wall that could be a rib or a spring.
   */
  form?: "snap-arm" | "spring-finger" | "plate";
  /** Thickness of the wall the arm stands on, measured along the axis behind the root; null in a wall or on a block */
  baseThickness?: number | null;
  /** "clear" or "doubtful", with the reasons for doubt (hooked arms; hook-less arms are always doubtful as snaps) */
  certainty?: "clear" | "doubtful";
  doubts?: string[];
}
export interface ThinWallFeature { type: "thin-wall"; id: string; thickness: number; area: number; center: Vec3; normal: Vec3; faceIds: number[] }
/** A pin or post with a coaxial hole in it (a screw boss). The shaft and hole are also reported on their own. */
export interface BossFeature {
  type: "boss"; id: string;
  outerDiameter: number; holeDiameter: number;
  /** Radial wall, (outer - hole) / 2 */
  wall: number;
  height: number; holeDepth: number;
  axis: Vec3; center: Vec3;
  shaftId: string; holeId: string;
  faceIds: number[];
}
/** A pin inside a hole of the same part (print-in-place joint), with the diametral clearance between them. */
export interface CoaxialPairFeature {
  type: "coaxial-pair"; id: string;
  holeDiameter: number; shaftDiameter: number;
  /** Diametral clearance, hole - shaft (negative is interference) */
  clearance: number;
  /** Axial length over which the pin is inside the hole */
  overlap: number;
  axis: Vec3; center: Vec3;
  shaftId: string; holeId: string;
  faceIds: number[];
}
/** A thin plate standing on a wall face. */
export interface RibFeature {
  type: "rib"; id: string;
  thickness: number;
  /** From the wall face it stands on to its top */
  height: number;
  length: number;
  /** Thickness of the wall the rib stands on */
  wallThickness: number;
  /** Centre-to-centre distance to the nearest parallel rib on the same wall, null if none */
  spacing: number | null;
  normal: Vec3; center: Vec3;
  faceIds: number[];
}
/** A concave edge between two flat faces: radius 0 when sharp, else the fillet radius. */
export interface InsideCornerFeature {
  type: "inside-corner"; id: string;
  radius: number;
  /** Thinner of the two walls meeting at the corner */
  wallThickness: number;
  length: number;
  center: Vec3;
  faceIds: number[];
}
/** A fully enclosed cavity (an inner shell of the mesh). */
export interface VoidFeature { type: "void"; id: string; volume: number; center: Vec3; bbox: { min: Vec3; max: Vec3 }; faceIds: number[] }

export type Feature =
  | HoleFeature | ShaftFeature | CantileverFeature | ThinWallFeature
  | BossFeature | CoaxialPairFeature | RibFeature | InsideCornerFeature | VoidFeature;

/** Faces nearly parallel to the mould pull direction, with their draft angle. */
export interface DraftAnalysis {
  pull: Vec3;
  /** Faces with draft below `listBelowDeg` (planar faces, and cylinders or cones coaxial with the pull) */
  listBelowDeg: number;
  faces: { faceId: number; draftDeg: number; area: number; center: Vec3 }[];
}
/** Surface that neither mould half can release when moving along +pull or -pull. */
export interface UndercutAnalysis {
  pull: Vec3;
  faces: { faceId: number; area: number; center: Vec3 }[];
  totalArea: number;
}
/** Downward-facing surface against a print build direction, not on the build plate. */
export interface OverhangAnalysis {
  build: Vec3;
  /** Faces steeper than this from vertical are listed; the rules apply the process limit */
  listAboveDeg: number;
  faces: {
    faceId: number;
    /** Angle of the worst part of the face from vertical: 90 is a flat ceiling */
    angleDeg: number;
    area: number;
    center: Vec3;
    /** For a flat ceiling: its narrowest span, which is what a bridge must cross */
    span: number | null;
  }[];
}

export interface PartFeatures {
  bbox: { min: Vec3; max: Vec3 };
  thickness: { min: number; minAt: Vec3; median: number };
  features: Feature[];
  /** Present when the recognizer was given (or defaulted) a mould pull direction */
  draft?: DraftAnalysis;
  undercuts?: UndercutAnalysis;
  /** Present when the recognizer was given (or defaulted) a print build direction */
  overhangs?: OverhangAnalysis;
  /** Repairs made to the mesh before the analysis (winding made consistent, inside-out turned), in words */
  notes?: string[];
  /** What the recognizer does not look for: designs that may be present but are never reported */
  limits?: string[];
}

export interface Finding {
  id: string;
  severity: "error" | "warn" | "info";
  featureId: string | null;
  title: string;              // "Snap tab over-strained"
  detail: string;             // one or two sentences with the numbers
  values: Record<string, number>; // strain, permissible, force, ...
  fix: string;                // concrete change: "lengthen to >= 14.2 mm or thin to <= 1.3 mm"
  ruleId: string | null;      // seed rule or KB rule behind it
  source: string | null;      // citation id
}
