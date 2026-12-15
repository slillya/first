// A body ready for lookup and confirmation: its shape key, the surface used to
// confirm a match (with its accuracy), and caches for the search structures.
import type { FaceKind, ReviewMesh } from "../review/types";
import { ClosestPoint } from "./closest";
import { DistanceGrid } from "./field";
import { makeKey, type FaceEntry, type ShapeKey } from "./key";
import { d2Histogram } from "./likeness";
import { curvatureIntegral, maxRadius, polyhedronProps, surfaceFromMesh, type MassProps, type RawMesh, type Surface } from "./surface";

/** What is known about one face of the confirmation surface. */
export interface FaceMeta {
  kind: FaceKind | null;
  radius: number | null;
}

export interface Body {
  key: ShapeKey;
  /** Surface the confirmation measures on */
  surface: Surface;
  /** Per face index of the surface, when the source has faces */
  faces: FaceMeta[];
  /** Lazily built search structures (not part of the identity) */
  cache: { closest?: ClosestPoint; grid?: DistanceGrid };
}

export function closestOf(b: Body): ClosestPoint {
  return (b.cache.closest ??= new ClosestPoint(b.surface));
}

export function gridOf(b: Body): DistanceGrid {
  return (b.cache.grid ??= new DistanceGrid(b.surface));
}

/** RMS distance between two random surface points, from the surface second moment (likeness normaliser). */
export function rmsPairDistance(props: MassProps): number {
  const t = props.surfaceSecond[0] + props.surfaceSecond[4] + props.surfaceSecond[8];
  return Math.sqrt((2 * t) / props.area);
}

/** Key of a validated surface from its triangles alone (the mesh form). */
export function keyOfSurface(s: Surface): ShapeKey {
  const props = polyhedronProps(s);
  return makeKey({
    props,
    exact: false,
    accuracy: s.accuracy,
    numeric: 1e-12,
    curvature: curvatureIntegral(s),
    rmax: maxRadius(s, props.centroid),
    histogram: d2Histogram(s, rmsPairDistance(props)),
  });
}

export interface MeshOptions {
  /**
   * Largest deviation of the mesh from the true surface, mm (for a tessellation: its chord tolerance).
   * When absent it is estimated from the facets (surface.ts, estimateChordError).
   */
  accuracy?: number;
}

/** Shape key of a mesh (review mesh, STL triangles). Throws IdentityInputError on bad input. */
export function shapeKeyOfMesh(mesh: ReviewMesh | RawMesh, opts: MeshOptions = {}): ShapeKey {
  return keyOfSurface(surfaceFromMesh(mesh, opts));
}

/** Body of a mesh: the key and the same triangles as the confirmation surface. */
export function bodyOfMesh(mesh: ReviewMesh | RawMesh, opts: MeshOptions = {}): Body {
  const surface = surfaceFromMesh(mesh, opts);
  return {
    key: keyOfSurface(surface),
    surface,
    faces: surface.faceKinds.map((kind) => ({ kind, radius: null })),
    cache: {},
  };
}

export type { FaceEntry };
