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
}
export interface ThinWallFeature { type: "thin-wall"; id: string; thickness: number; area: number; center: Vec3; normal: Vec3; faceIds: number[] }
export type Feature = HoleFeature | ShaftFeature | CantileverFeature | ThinWallFeature;

export interface PartFeatures {
  bbox: { min: Vec3; max: Vec3 };
  thickness: { min: number; minAt: Vec3; median: number };
  features: Feature[];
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
