// Turns the bytes of a STEP or STL file into one solid for the `import` feature.
// Shared by the worker and Node tests; the caller must have called setOC() first.
import { cast, getOC, importSTEP, makeSolid, type Shape3D } from "replicad";

export type AssetFormat = "step" | "stl";

/** An STL becomes one B-rep face per triangle; about 2000 triangles take 1.5 s to import and mesh, 8000 take 17 s. */
export const MAX_STL_TRIANGLES = 5000;
const MAX_STEP_SOLIDS = 64;

const MAX_STEP_FACES = 20_000;
export { MAX_STEP_FACES };

const startsWithSolid = (b: Uint8Array) => {
  let i = 0;
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) i = 3; // UTF-8 byte order mark
  while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d)) i++;
  return new TextDecoder("latin1").decode(b.subarray(i, i + 5)).toLowerCase() === "solid";
};

/**
 * Triangle count of an STL, counted strictly so the limit cannot be slipped past. A binary STL has the header
 * count n and is at least 84 + 50 n bytes; the larger of n and what the size allows is the count, because the
 * kernel's reader goes by the file. An ASCII STL must start with "solid" and is counted by its vertex lines
 * divided by three, as the parser reads it. A file that is both, or neither, is refused.
 */
export function stlTriangles(data: ArrayBuffer): number {
  const bytes = new Uint8Array(data);
  const binaryCount = bytes.byteLength >= 84 ? new DataView(data).getUint32(80, true) : -1;
  const binaryFits = binaryCount >= 1 && bytes.byteLength >= 84 + binaryCount * 50;
  const solid = startsWithSolid(bytes);
  let asciiVertices = 0;
  if (solid) {
    const text = new TextDecoder("latin1").decode(bytes);
    asciiVertices = (text.match(/\bvertex\s+\S+\s+\S+\s+\S+/g) ?? []).length;
  }
  const asciiTris = Math.floor(asciiVertices / 3);
  if (binaryFits && asciiTris > 0) throw new Error("the STL file is ambiguous: it has both a binary triangle count and ASCII facets");
  if (binaryFits) return Math.max(binaryCount, Math.floor((bytes.byteLength - 84) / 50));
  if (solid && asciiTris > 0) return asciiTris;
  return 0;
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
    if (faces.length > MAX_STL_TRIANGLES) throw new Error(`the STL has ${faces.length.toLocaleString("en")} triangles; the limit is ${MAX_STL_TRIANGLES.toLocaleString("en")}. Simplify the mesh first, or use a STEP file`);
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
  const faceCount = solids.reduce((n, s) => n + s.faces.length, 0);
  if (faceCount > MAX_STEP_FACES) throw new Error(`the STEP file has ${faceCount.toLocaleString("en")} faces; the limit is ${MAX_STEP_FACES.toLocaleString("en")}`);
  if (solids.length === 1) return solids[0];
  // Several solids (an assembly export) are fused into one body.
  return solids.slice(1).reduce<Shape3D>((acc, s) => acc.fuse(s), solids[0]);
}
