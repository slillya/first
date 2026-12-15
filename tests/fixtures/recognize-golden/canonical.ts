// Canonical form of recognizer output for the golden dump, and the comparison used by the golden test.
import { createHash } from "node:crypto";
import { recognize } from "../../../src/review/recognize";
import { segmentMesh } from "../../../src/review/mesh/segment";
import type { PartFeatures, ReviewMesh } from "../../../src/review/types";
import { type GoldenCase, inputHash, triangleCount } from "./models";

export interface GoldenRecord {
  name: string;
  triangles: number;
  input: string;
  /** For soups: the segmentation (face count and a hash of the regrouped mesh) */
  segmentation: { faces: number; hash: string } | null;
  part: unknown;
}

const sig = (x: number) => (Number.isFinite(x) ? Number(x.toPrecision(12)) : x);

/** Numbers to 12 significant figures, faceIds sorted, features and listed faces sorted by a stable key. */
export function canonical(part: PartFeatures): unknown {
  const walk = (v: unknown, key?: string): unknown => {
    if (typeof v === "number") return sig(v);
    if (Array.isArray(v)) {
      const a = v.map((x) => walk(x));
      if (key === "faceIds") (a as number[]).sort((x, y) => x - y);
      return a;
    }
    if (v && typeof v === "object") {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) o[k] = walk((v as Record<string, unknown>)[k], k);
      return o;
    }
    return v;
  };
  const c = walk(part) as Record<string, unknown> & { features: Record<string, unknown>[] };
  c.features = c.features.slice().sort((a, b) => featureKey(a).localeCompare(featureKey(b)));
  for (const k of ["draft", "undercuts", "overhangs"]) {
    const d = c[k] as { faces: { faceId: number }[] } | undefined;
    if (d) d.faces = d.faces.slice().sort((x, y) => x.faceId - y.faceId);
  }
  return c;
}

/** Type, then every field except ids, with numbers to 6 figures so last-digit noise does not reorder. */
export function featureKey(f: Record<string, unknown>): string {
  const coarse = (v: unknown): unknown =>
    typeof v === "number" ? Number(v.toPrecision(6)) : Array.isArray(v) ? v.map(coarse) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !/^(id|shaftId|holeId)$/.test(k)).map(([k, x]) => [k, coarse(x)])) : v;
  return `${f.type}|${JSON.stringify(coarse(f))}`;
}

export function segmentationHash(m: ReviewMesh): string {
  const h = createHash("sha256");
  h.update(new Uint8Array(m.indices.buffer, m.indices.byteOffset, m.indices.byteLength));
  h.update(JSON.stringify(m.faceGroups));
  return h.digest("hex").slice(0, 16);
}

export async function runCase(c: GoldenCase, budget?: { deadlineMs?: number }): Promise<GoldenRecord> {
  const input = await c.make();
  let mesh: ReviewMesh;
  let segmentation: GoldenRecord["segmentation"] = null;
  if (input.kind === "soup") {
    mesh = segmentMesh(input.positions, input.indices, budget as never);
    segmentation = { faces: mesh.faceGroups.length, hash: segmentationHash(mesh) };
  } else mesh = input.mesh;
  const part = recognize(mesh, { ...c.options, ...(budget ?? {}) } as never);
  return { name: c.name, triangles: triangleCount(input), input: inputHash(input), segmentation, part: canonical(part) };
}

/** Differences between two canonical records: numbers within 1e-9 relative (1e-9 absolute near zero). */
export function diff(expected: unknown, actual: unknown, path = "", out: string[] = []): string[] {
  if (out.length > 20) return out;
  if (typeof expected === "number" && typeof actual === "number") {
    const tol = Math.max(1e-9, 1e-9 * Math.abs(expected));
    if (!(Math.abs(expected - actual) <= tol) && !(Number.isNaN(expected) && Number.isNaN(actual)) && expected !== actual) out.push(`${path}: ${expected} -> ${actual}`);
    return out;
  }
  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual)) out.push(`${path}: array expected on both sides`);
    else {
      if (expected.length !== actual.length) out.push(`${path}: length ${expected.length} -> ${actual.length}`);
      for (let i = 0; i < Math.min(expected.length, actual.length); i++) diff(expected[i], actual[i], `${path}[${i}]`, out);
    }
    return out;
  }
  if (expected && typeof expected === "object" && actual && typeof actual === "object") {
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    for (const k of keys) diff((expected as Record<string, unknown>)[k], (actual as Record<string, unknown>)[k], `${path}.${k}`, out);
    return out;
  }
  if (expected !== actual) out.push(`${path}: ${JSON.stringify(expected)} -> ${JSON.stringify(actual)}`);
  return out;
}
