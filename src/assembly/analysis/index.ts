// Assembly analysis (plan package 36). Kernel-free parts: types, tolerances, kinematics, fit wording.
// Kernel parts (call setOC() first): analyzeAssembly, partsFromStep.
export * from "./types";
export { THRESHOLDS } from "./tolerances";
export { fitComparison, fitKindOf } from "./fitwording";
export { analyzeSystem, classify, pairFreedom, KINEMATIC_ASSUMPTIONS, type Frame, type KinMate } from "./kinematics";
export { analyzeAssembly, candidatePairs, partsFromStep, LIMITS, type AnalyzeOptions, type AssemblyPart } from "./analyze";
