import type { Shape3D } from "replicad";
import { realEdgeGroups } from "./evaluate";
import type { MeshData } from "./protocol";

// No worker or DOM dependencies, so Node tests can import it.
export function meshOf(shape: Shape3D): MeshData {
  const [min, max] = shape.boundingBox.bounds;
  const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  const opts = { tolerance: Math.min(0.5, Math.max(0.01, diag * 0.001)), angularTolerance: 0.2 };
  const m = shape.mesh(opts);
  const e = shape.meshEdges(opts);
  const edgeGroups = realEdgeGroups(shape, e.edgeGroups);
  return {
    positions: new Float32Array(m.vertices),
    normals: new Float32Array(m.normals),
    indices: new Uint32Array(m.triangles),
    faceGroups: m.faceGroups,
    lines: new Float32Array(e.lines),
    edgeGroups,
  };
}
