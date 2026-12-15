// Runs the recognizer on a kernel solid. Shared by the worker and Node tests.
import type { Shape3D } from "replicad";
import { reviewMeshOf, reviewTolerance } from "./brep";
import { recognize, type RecognizeOptions } from "./recognize";
import { segmentMesh } from "./mesh/segment";
import type { PartFeatures } from "./types";

/**
 * With `segmented` the solid is tessellated and its faces are found again by
 * fitting (an imported STL is one B-rep face per facet, so exact face kinds
 * say nothing). Otherwise the exact B-rep faces are used, and the returned
 * faceIds are the same ids the display mesh uses.
 */
export function analyzeShape(shape: Shape3D, segmented: boolean, options?: RecognizeOptions): PartFeatures {
  if (!segmented) return recognize(reviewMeshOf(shape), options);
  const m = shape.mesh(reviewTolerance(shape));
  return recognize(segmentMesh(new Float32Array(m.vertices), new Uint32Array(m.triangles)), options);
}
