// Turns the bytes of a STEP or STL file into one solid for the `import` feature.
// Shared by the worker and Node tests; the caller must have called setOC() first.
import { cast, getOC, importSTEP, makeSolid, type Shape3D } from "replicad";

export type AssetFormat = "step" | "stl";

/** An STL becomes one B-rep face per triangle; about 2000 triangles take 1.5 s to import and mesh, 8000 take 17 s. */
export const MAX_STL_TRIANGLES = 5000;
const MAX_STEP_SOLIDS = 64;

function stlTriangles(data: ArrayBuffer): number {
  if (data.byteLength >= 84) {
    const n = new DataView(data).getUint32(80, true);
    if (data.byteLength === 84 + n * 50) return n; // binary
  }
  const text = new TextDecoder().decode(new Uint8Array(data));
  return (text.match(/\bendfacet\b/g) ?? []).length;
}

/**
 * replicad's importSTL assumes the reader returns a shell and fails with a raw
 * OpenCascade exception on current builds, so sew the triangles ourselves.
 */
function stlToSolid(data: ArrayBuffer): Shape3D {
  const oc = getOC();
  const name = `import${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}.stl`;
  oc.FS.writeFile(`/${name}`, new Uint8Array(data));
  const reader = new oc.StlAPI_Reader();
  const read = new oc.TopoDS_Shape();
  try {
    if (!reader.Read(read, name)) throw new Error("the STL file could not be read");
    const faces = cast(read).faces;
    if (!faces.length) throw new Error("the STL file has no triangles");
    const sewn = makeSolid(faces);
    // Merge the coplanar triangles so flat faces are one face again.
    const unify = new oc.ShapeUpgrade_UnifySameDomain(sewn.wrapped, true, true, false);
    unify.Build();
    const merged = cast(unify.Shape());
    unify.delete();
    return merged.solids[0] ?? sewn;
  } catch (e) {
    if (e instanceof Error) throw e;
    throw new Error("the STL does not enclose a solid (the mesh must be closed)");
  } finally {
    oc.FS.unlink(`/${name}`);
    reader.delete();
    read.delete();
  }
}

export async function importAsset(format: AssetFormat, data: ArrayBuffer): Promise<Shape3D> {
  if (format === "stl") {
    const tris = stlTriangles(data);
    if (tris === 0) throw new Error("the STL file has no triangles");
    if (tris > MAX_STL_TRIANGLES)
      throw new Error(`the STL has ${tris.toLocaleString("en")} triangles; the limit is ${MAX_STL_TRIANGLES.toLocaleString("en")}. Simplify the mesh first, or use a STEP file`);
    return stlToSolid(data);
  }
  const shape = await importSTEP(new Blob([data]));
  const solids = shape.solids;
  if (!solids.length) throw new Error("the STEP file contains no solid (only surfaces or curves)");
  if (solids.length > MAX_STEP_SOLIDS) throw new Error(`the STEP file has ${solids.length} separate solids; the limit is ${MAX_STEP_SOLIDS}`);
  if (solids.length === 1) return solids[0];
  // Several solids (an assembly export) are fused into one body.
  return solids.slice(1).reduce<Shape3D>((acc, s) => acc.fuse(s), solids[0]);
}
