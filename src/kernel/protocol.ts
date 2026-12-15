import type { RecognizeOptions } from "../review/recognize";
import type { PartFeatures } from "../review/types";
import type { Feature } from "../model/schema";
import type { BodyInfo, FeatureStatus } from "./evaluate";

export type { BodyInfo, FeatureStatus };

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  /** Triangle indices; faceGroups index into this array. */
  indices: Uint32Array;
  faceGroups: { start: number; count: number; faceId: number }[];
  /** Flat xyz of segment endpoint pairs; edgeGroups count vertices, not floats. */
  lines: Float32Array;
  edgeGroups: { start: number; count: number; edgeId: number }[];
}

/** Bytes of an imported file; sent once per blob id, the worker keeps the solid. */
export interface AssetData {
  format: "step" | "stl";
  data: ArrayBuffer;
}

export type KernelRequest =
  | { id: number; kind: "init" }
  | { id: number; kind: "eval"; features: Feature[]; assets?: Record<string, AssetData> }
  | { id: number; kind: "export"; format: "step" | "stl" }
  /** `options` goes straight to recognize(), so new recognizer settings need no protocol change. */
  | { id: number; kind: "analyze"; options?: RecognizeOptions };

export type KernelResponse =
  | { id: number; kind: "init" }
  | { id: number; kind: "eval"; status: Record<string, FeatureStatus>; body: BodyInfo | null; mesh: MeshData | null }
  | { id: number; kind: "export"; data: ArrayBuffer }
  /** `displayFaceIds` is false for imported STL, where faceIds are segment numbers, not ids in the display mesh. */
  | { id: number; kind: "analyze"; features: PartFeatures; displayFaceIds: boolean }
  | { id: number; kind: "error"; message: string };

export interface EvalOutcome {
  status: Record<string, FeatureStatus>;
  body: BodyInfo | null;
  mesh: MeshData | null;
}
