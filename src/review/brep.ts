// Recognizer input from a replicad B-rep: triangles with face labels and exact face kinds.
import type { Shape3D } from "replicad";
import type { FaceKind, ReviewMesh } from "./types";

const KINDS: Record<string, FaceKind> = { PLANE: "plane", CYLINDRE: "cylinder", CONE: "cone", SPHERE: "sphere", TORUS: "torus" };

/** Exact surface type of every face, keyed by the faceId the mesh uses (the face hash code). */
export function faceKindsOf(shape: Shape3D): Record<number, FaceKind> {
  const out: Record<number, FaceKind> = {};
  for (const f of shape.faces) out[f.hashCode] = KINDS[f.geomType] ?? "other";
  return out;
}

/** Same chord tolerance rule as the viewer mesh: 0.1% of the diagonal, between 0.01 and 0.5 mm. */
export function reviewTolerance(shape: Shape3D): { tolerance: number; angularTolerance: number } {
  const [min, max] = shape.boundingBox.bounds;
  const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  return { tolerance: Math.min(0.5, Math.max(0.01, diag * 0.001)), angularTolerance: 0.2 };
}

export function reviewMeshOf(shape: Shape3D, opts = reviewTolerance(shape)): ReviewMesh {
  const m = shape.mesh(opts);
  return {
    positions: new Float32Array(m.vertices),
    indices: new Uint32Array(m.triangles),
    faceGroups: m.faceGroups,
    faceKinds: faceKindsOf(shape),
  };
}
