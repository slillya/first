// Part identity (plan section 9.6): shape keys, tolerant lookup, confirmation,
// Family, Likeness and the assembly key. This barrel holds the kernel-free core;
// exact solids go through ./solid (replicad).
export { IdentityInputError, MAX_COORD, surfaceFromMesh, type Surface } from "./surface";
export { bodyOfMesh, shapeKeyOfMesh, type Body, type MeshOptions } from "./body";
export { keyErrors, keyRanges, keysAgree, scaleFreeAgree, displayCode, type FaceEntry, type KeyErrors, type KeyRanges, type ShapeKey } from "./key";
export { ShapeIndex, type Candidate } from "./lookup";
export { compare, mapBtoA, CHANGED_SHARE, type Comparison, type FaceChange, type FaceChanges, type Verdict } from "./compare";
export { familyHash, type FaceGraph } from "./family";
export { likenessDistance, LIKENESS_BINS } from "./likeness";
export { assemblyKey, sameAssembly, type AssemblyChild, type AssemblyKey, type Placement } from "./assembly";
