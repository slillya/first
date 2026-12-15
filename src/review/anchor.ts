// Where to put the marker for a finding, and which display faces to light up.
// Tolerant of feature types it does not know: any Vec3 named center, at,
// rootCenter or minAt will do.
import type { Finding, PartFeatures, Vec3 } from "./types";

const isVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));

export interface Anchor {
  point: Vec3;
  /** Present only when the faces are display-mesh ids */
  faceIds?: number[];
}

export function anchorOf(finding: Finding, pf: PartFeatures | null, displayFaceIds: boolean): Anchor | null {
  if (!pf) return null;
  const f = finding.featureId ? pf.features.find((x) => x.id === finding.featureId) : undefined;
  if (!f) return isVec3(pf.thickness?.minAt) ? { point: pf.thickness.minAt } : null;
  const rec = f as unknown as Record<string, unknown>;
  let point: Vec3 | null = null;
  if (f.type === "cantilever") {
    point = f.rootCenter.map((v, i) => (v + f.tipCenter[i]) / 2) as Vec3;
  } else {
    for (const k of ["center", "at", "rootCenter", "minAt"]) if (isVec3(rec[k])) {
      point = rec[k] as Vec3;
      break;
    }
  }
  if (!point) return null;
  const ids = rec.faceIds;
  const faceIds = displayFaceIds && Array.isArray(ids) && ids.every((x) => typeof x === "number") ? (ids as number[]) : undefined;
  return { point, ...(faceIds?.length ? { faceIds } : {}) };
}
