// Part identity (plan section 9.6): shape keys, tolerant lookup, confirmation,
// Family, Likeness and the assembly key. This barrel holds the kernel-free core;
// exact solids go through ./solid (replicad).
export { IdentityInputError, MAX_COORD, surfaceFromMesh, type Surface } from "./surface";
export { bodyOfMesh, shapeKeyOfMesh, type Body, type MeshOptions } from "./body";
export { keyDifferences, keyErrors, keyRanges, keysAgree, scaleFreeAgree, displayCode, type FaceEntry, type KeyDifference, type KeyErrors, type KeyRanges, type ShapeKey } from "./key";
export { ShapeIndex, type Candidate } from "./lookup";
export { compare, collectionMatchSentence, mapBtoA, matchSentence, placementFree, widthsOf, type MatchPlace, type PlacementFree, samePart, CHANGED_SHARE, CHANGED_RELATIVE, EDGE_FACTOR, EDGE_SHARE, SETTLED_SHARE, ESTIMATE_LIMIT, type Comparison, type ResolutionBasis, type FaceChange, type FaceChanges, type Verdict } from "./compare";
export { familyHash, type FaceGraph } from "./family";
export { likenessDistance, LIKENESS_BINS } from "./likeness";
export { assemblyKey, compareAssemblies, sameAssembly, type AssemblyComparison, type AssemblyChild, type AssemblyKey, type Placement } from "./assembly";
