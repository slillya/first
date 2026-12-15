// Turns the bytes of a STEP or STL file into one solid for the `import` feature.
// Shared by the worker and Node tests; the caller must have called setOC() first.
import { cast, getOC, importSTEP, makeSolid, measureVolume, type Shape3D } from "replicad";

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
  checkStepSolids(solids);
  if (solids.length === 1) return solids[0];
  // Several solids (an assembly export) are fused into one body. To keep them apart use importStepSolids.
  return solids.slice(1).reduce<Shape3D>((acc, s) => acc.fuse(s), solids[0]);
}

/** The limits and refusal sentences for the solids of a STEP file, shared by importAsset and importStepSolids. */
function checkStepSolids(solids: Shape3D[]): void {
  if (!solids.length) throw new Error("the STEP file contains no solid (only surfaces or curves)");
  if (solids.length > MAX_STEP_SOLIDS) throw new Error(`the STEP file has ${solids.length} separate solids; the limit is ${MAX_STEP_SOLIDS}`);
  const faceCount = solids.reduce((n, s) => n + s.faces.length, 0);
  if (faceCount > MAX_STEP_FACES) throw new Error(`the STEP file has ${faceCount.toLocaleString("en")} faces; the limit is ${MAX_STEP_FACES.toLocaleString("en")}`);
}

export interface ImportedSolid {
  /** In the file's coordinates, not moved, not fused. */
  shape: Shape3D;
  /** Position in the file's order of solids. */
  index: number;
  /** Product or instance name; always null on this kernel build (see ImportedSolids.names). */
  name: string | null;
  /** mm3 */
  volume: number;
  bbox: { min: [number, number, number]; max: [number, number, number] };
}
export interface ImportedSolids {
  solids: ImportedSolid[];
  names: "read" | "not available";
  /** Plain sentences: what was left out or could not be read. */
  notes: string[];
}

/** Number of shapes of one kind that are not inside a shape of the avoided kind. */
function countLoose(wrapped: unknown, find: string, avoid: string): number {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const oc: any = getOC();
  const kinds = oc.TopAbs_ShapeEnum;
  const ex = new oc.TopExp_Explorer(wrapped, kinds[find], kinds[avoid]);
  let n = 0;
  try {
    for (; ex.More(); ex.Next()) n++;
  } finally {
    ex.delete();
  }
  return n;
}

function isValidShape(wrapped: unknown): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const oc: any = getOC();
  const a = new oc.BRepCheck_Analyzer(wrapped, true, false, false);
  try {
    return a.IsValid(wrapped);
  } finally {
    a.delete();
  }
}

/**
 * Every solid of a STEP file on its own, in the file's order and coordinates: nothing is fused, merged, healed
 * or moved (importAsset fuses them into one body). Shells, faces and curves that belong to no solid are left
 * out and a note says how many. The kernel build has no STEPCAFControl_Reader (only the writer), so the product
 * names of the file cannot be read: every name is null.
 */
export async function importStepSolids(data: ArrayBuffer): Promise<ImportedSolids> {
  const shape = await importSTEP(new Blob([data]));
  const solids = shape.solids;
  checkStepSolids(solids);
  const notes: string[] = [];
  const wrapped = shape.wrapped;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const looseShells = countLoose(wrapped, "TopAbs_SHELL", "TopAbs_SOLID");
  const looseFaces = countLoose(wrapped, "TopAbs_FACE", "TopAbs_SOLID");
  const looseEdges = countLoose(wrapped, "TopAbs_EDGE", "TopAbs_FACE");
  const left = [
    looseShells && `${plural(looseShells, "shell")}`,
    looseFaces && `${plural(looseFaces, "face")}`,
    looseEdges && plural(looseEdges, "curve"),
  ].filter(Boolean);
  if (left.length) notes.push(`Left out because they belong to no solid: ${left.join(", ")}.`);
  const out = solids.map((s, index): ImportedSolid => {
    const [min, max] = s.boundingBox.bounds;
    if (!isValidShape(s.wrapped)) notes.push(`Solid ${index} is reported invalid by the kernel; it is returned as it is.`);
    return { shape: s, index, name: null, volume: measureVolume(s), bbox: { min: [...min] as [number, number, number], max: [...max] as [number, number, number] } };
  });
  notes.push("The kernel build cannot read the product names of a STEP file, so no solid has a name.");
  return { solids: out, names: "not available", notes };
}
