// Assembly analysis (plan package 36). Kernel-free parts: types, tolerances, kinematics, fit wording.
// Kernel parts (call setOC() first): analyzeAssembly, partsFromStep.
export * from "./types";
export { THRESHOLDS, DEFAULT_CONTACT_TOL, tolerancesFor, type Tolerances } from "./tolerances";
export { bandOf, fitComparison, fitKindOf, guideLimitUm, nominalSizes, pressLimitUm } from "./fitwording";
export { analyzeSystem, classify, pairFreedom, JOINT_READING_ASSUMPTIONS, FASTENED_READING_ASSUMPTIONS, type Frame, type KinMate, type MateGeom, type Reading } from "./kinematics";
export { analyzeAssembly, candidatePairs, partsFromStep, LIMITS, type AnalyzeOptions, type AssemblyPart } from "./analyze";
export type { Hint } from "./geometry";
