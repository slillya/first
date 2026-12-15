// Runs the recognizer on a kernel solid. Shared by the worker and Node tests.
import type { Shape3D } from "replicad";
import { reviewMeshOf, reviewTolerance } from "./brep";
import { RecognizeTimeoutError } from "./budget";
import { recognize, type RecognizeOptions } from "./recognize";
import { segmentMesh } from "./mesh/segment";
import type { PartFeatures } from "./types";

/**
 * With `segmented` the solid is tessellated and its faces are found again by
 * fitting (an imported STL is one B-rep face per facet, so exact face kinds
 * say nothing). Otherwise the exact B-rep faces are used, and the returned
 * faceIds are the same ids the display mesh uses.
 *
 * `budgetMs` and `deadline` cover the whole call: one deadline is fixed on entry and shared by meshing,
 * segmentation and recognition, and a RecognizeTimeoutError names the stage that ran out. Meshing is done by
 * the kernel in one step that cannot be interrupted: the clock is looked at when it returns, so a slow
 * tessellation is caught only once it has finished. For a hard limit, run analyzeShape in a worker and stop the
 * worker. No partial result is ever returned: the call either finishes or throws.
 */
export function analyzeShape(shape: Shape3D, segmented: boolean, options?: RecognizeOptions): PartFeatures {
  const { budgetMs, deadline: given, ...rest } = options ?? {};
  const startedAt = Date.now();
  if (budgetMs != null && !(budgetMs >= 0)) throw new Error("budgetMs must be a non-negative number");
  if (given != null && !Number.isFinite(given)) throw new Error("deadline must be a finite time in milliseconds");
  let deadline: number | undefined = given;
  if (budgetMs != null) deadline = Math.min(deadline ?? Infinity, startedAt + budgetMs);
  const limits = deadline == null ? {} : { deadline, startedAt };
  const meshed = (stage: string) => {
    if (deadline == null) return;
    const now = Date.now();
    if (now > deadline) throw new RecognizeTimeoutError(stage, Math.max(0, deadline - startedAt), now - startedAt);
  };

  if (!segmented) {
    const mesh = reviewMeshOf(shape);
    meshed("meshing the solid");
    return recognize(mesh, { ...rest, ...limits });
  }
  const m = shape.mesh(reviewTolerance(shape));
  meshed("meshing the solid");
  const counter = rest.counter;
  const mesh = segmentMesh(new Float32Array(m.vertices), new Uint32Array(m.triangles), { ...limits, counter });
  return recognize(mesh, { ...rest, ...limits });
}
