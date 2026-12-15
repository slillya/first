// Perception: encoders that turn a part into an embedding and named guesses. Pure types: browser-safe.
//
// The perception model names things; it never measures them. Dimensions come from the recognizer and src/eng.
import type { ReviewMesh } from "../review/types";

/** A rendered view: orthographic, of the part normalised into the unit sphere. Row-major, row 0 at the top. */
export interface RenderedView {
  name: string;
  width: number;
  height: number;
  /** Nearness in [0, 1] (1 = nearest point of the unit sphere); 0 where there is no part. */
  depth: Float32Array;
  /** View-space unit normal per pixel (x right, y up, z toward the camera), 3 values per pixel; 0 where empty. */
  normal: Float32Array;
  /** 1 where the part covers the pixel. */
  mask: Uint8Array;
  /** Mesh face id (faceGroups) visible at each pixel, -1 where empty. Lets image-space labels map back to B-rep faces. */
  faceId: Int32Array;
}

export interface PointSample {
  /** xyz per point, normalised into the unit sphere */
  points: Float32Array;
  /** unit normal per point */
  normals: Float32Array;
  /** mesh face id per point (-1 if unknown) */
  faceIds: Int32Array;
}

/** What an encoder can be given. Views and points are produced on demand by prepareInput(). */
export interface EncoderInput {
  mesh: ReviewMesh;
  views?: RenderedView[];
  points?: PointSample;
}

export type Modality = "multiview-image" | "point-cloud" | "brep-faces" | "hand-crafted";

export interface NamedGuess {
  label: string;
  /** Probability-like score in [0, 1]; guesses for one part sum to at most 1. */
  score: number;
}

/** A per-face label from a B-rep or image-space classifier: "hole", "shaft", "cantilever", "thin-wall", "fillet", ... */
export interface FaceLabelGuess {
  faceId: number;
  label: string;
  confidence: number;
}

export interface ModelLicense {
  /** SPDX id or short name. "to confirm" until someone has read the model's license file. */
  license: string;
  /** Where the license should be read. */
  url?: string;
  confirmed: boolean;
}

/**
 * One interface for every kind of shape model:
 *  - multiview image encoders (DINOv2, a JEPA-family image encoder, CLIP or SigLIP vision towers) take views;
 *  - 3D joint-embedding models (Uni3D, OpenShape) take points;
 *  - B-rep face classifiers (AAGNet, BRepFormer) implement labelFaces and may embed nothing (dim 0).
 */
export interface ShapeEncoder {
  readonly id: string;
  readonly modality: Modality;
  /** Embedding length; 0 if the encoder does not embed. */
  readonly dim: number;
  /** What it needs prepared. */
  readonly needs: { views?: boolean; points?: boolean };
  readonly license: ModelLicense;
  /** Unit-length embedding of the whole part. */
  embed(input: EncoderInput): Promise<Float32Array>;
  /** Zero-shot naming against text labels (joint image-text models only). */
  name?(input: EncoderInput, labels: string[]): Promise<NamedGuess[]>;
  /** Per-face labels (face classifiers, or image models with a segmentation head). */
  labelFaces?(input: EncoderInput): Promise<FaceLabelGuess[]>;
}
