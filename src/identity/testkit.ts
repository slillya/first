// Kernel-side helpers for the identity acceptance tests: random rigid motions
// applied in the kernel, STEP write and read (millimetres or inches), and an
// STL-like triangle soup. Kernel-specific (replicad); call setOC() first.
import { exportSTEP, getOC, importSTEP, type Shape3D } from "replicad";
import type { RawMesh } from "./surface";
import type { Body } from "./body";
import { compare, type Comparison } from "./compare";

/** The verdicts that say "the same part": identical (exact) or the same within the stated resolution (mesh). */
export const isSame = (r: Comparison) => r.verdict === "identical" || r.verdict === "same-within-tolerance";
import type { ShapeKey } from "./key";
import type { Vec3 } from "../review/types";

export interface Motion {
  axis: Vec3;
  /** degrees */
  angle: number;
  translation: Vec3;
}

/** A random rigid motion: axis uniform on the sphere, any angle, translation up to 250 mm per axis. */
export function randomMotion(r: () => number): Motion {
  const z = 2 * r() - 1, phi = 2 * Math.PI * r(), q = Math.sqrt(1 - z * z);
  return {
    axis: [q * Math.cos(phi), q * Math.sin(phi), z],
    angle: 360 * r(),
    translation: [500 * r() - 250, 500 * r() - 250, 500 * r() - 250],
  };
}

/** The shape moved in the kernel (a new shape; its tessellation is made afresh). */
export function moved(shape: Shape3D, m: Motion): Shape3D {
  return shape.clone().rotate(m.angle, [0, 0, 0], m.axis).translate(m.translation);
}

/**
 * Write the shape to STEP in the given unit and read it back (the reader converts to millimetres).
 * The writer leaves its unit in the kernel's global settings, so both are set back to millimetres.
 */
export async function stepRoundTrip(shape: Shape3D, unit: "MM" | "INCH"): Promise<Shape3D> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const oc: any = getOC();
  let blob: Blob;
  try {
    blob = exportSTEP([{ shape: shape.clone(), name: "part" }], { unit, modelUnit: "MM" });
  } finally {
    oc.Interface_Static.SetCVal("xstep.cascade.unit", "MM");
    oc.Interface_Static.SetCVal("write.step.unit", "MM");
  }
  return (await importSTEP(blob)) as Shape3D;
}

/** Text of a STEP file written in the given unit (to check that the unit really is in the file). */
export async function stepText(shape: Shape3D, unit: "MM" | "INCH"): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const oc: any = getOC();
  try {
    return await exportSTEP([{ shape: shape.clone(), name: "part" }], { unit, modelUnit: "MM" }).text();
  } finally {
    oc.Interface_Static.SetCVal("xstep.cascade.unit", "MM");
    oc.Interface_Static.SetCVal("write.step.unit", "MM");
  }
}

/**
 * An STL-like mesh of the shape: the kernel's tessellation at the given chord tolerance, as a triangle soup
 * (three vertices of its own per triangle), float32 coordinates and no face labels, as an STL file holds it.
 */
export function stlLike(shape: Shape3D, chord: number, angle = 0.5): RawMesh {
  const m = shape.mesh({ tolerance: chord, angularTolerance: angle });
  const nT = m.triangles.length / 3;
  const positions = new Float32Array(nT * 9);
  for (let t = 0; t < nT; t++)
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[3 * t + k];
      positions[9 * t + 3 * k] = m.vertices[3 * v];
      positions[9 * t + 3 * k + 1] = m.vertices[3 * v + 1];
      positions[9 * t + 3 * k + 2] = m.vertices[3 * v + 2];
    }
  const indices = new Uint32Array(nT * 3);
  for (let i = 0; i < indices.length; i++) indices[i] = i;
  return { positions, indices };
}

/** Small statistics helpers for the reports printed by the tests. */
export const maxOf = (xs: number[]) => xs.reduce((a, b) => Math.max(a, b), -Infinity);
export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

/** Outcome of looking up and confirming copies of known solids. */
export interface FoundReport {
  copies: number;
  /** Copies whose original was not among the lookup candidates */
  missedLookup: string[];
  /** Copies whose original was a candidate but the comparison did not say the same (identical, or the same within its resolution for a mesh) */
  notConfirmed: string[];
  /** Copies confirmed the same as a candidate other than their original */
  wrongIdentical: string[];
  /** Largest measured difference and largest ratio of difference to tolerance among confirmed copies */
  maxDistance: number;
  maxRatio: number;
  /** Largest number of lookup candidates for one copy */
  maxCandidates: number;
  /** Milliseconds: key of the copy, lookup, confirmation (medians and maxima) */
  keyMs: number[];
  lookupMs: number[];
  confirmMs: number[];
}

export function emptyReport(): FoundReport {
  return { copies: 0, missedLookup: [], notConfirmed: [], wrongIdentical: [], maxDistance: 0, maxRatio: 0, maxCandidates: 0, keyMs: [], lookupMs: [], confirmMs: [] };
}

/**
 * Look up a copy in the index and confirm it against every candidate. The copy must be confirmed the same as its
 * original (identical for exact solids, the same within its resolution for a mesh) and as nothing else (other
 * fixtures are distinct by construction).
 */
export function lookupAndConfirm(
  report: FoundReport,
  index: { candidates(k: ShapeKey): { id: string }[] },
  bodies: Map<string, Body>,
  originalId: string,
  label: string,
  makeCopy: () => Body,
): void {
  let t = performance.now();
  const copy = makeCopy();
  report.keyMs.push(performance.now() - t);
  t = performance.now();
  const cands = index.candidates(copy.key);
  report.lookupMs.push(performance.now() - t);
  report.copies++;
  report.maxCandidates = Math.max(report.maxCandidates, cands.length);
  if (!cands.some((c) => c.id === originalId)) report.missedLookup.push(label);
  for (const c of cands) {
    t = performance.now();
    const r = compare(bodies.get(c.id)!, copy, { faces: false });
    if (c.id === originalId) report.confirmMs.push(performance.now() - t);
    if (c.id === originalId) {
      if (!isSame(r)) report.notConfirmed.push(`${label}: ${r.verdict} (${r.reason})`);
      else {
        report.maxDistance = Math.max(report.maxDistance, r.maxDistance);
        report.maxRatio = Math.max(report.maxRatio, r.tolerance > 0 ? r.maxDistance / r.tolerance : 0);
      }
    } else if (isSame(r)) report.wrongIdentical.push(`${label} ~ ${c.id} (${r.verdict})`);
  }
  // A copy whose original was missed by the lookup is still compared with it, so the report shows both failures.
  if (!cands.some((c) => c.id === originalId)) {
    const r = compare(bodies.get(originalId)!, copy, { faces: false });
    if (!isSame(r)) report.notConfirmed.push(`${label}: ${r.verdict} (${r.reason})`);
  }
}

export function formatReport(name: string, r: FoundReport): string {
  const ms = (xs: number[]) => `median ${median(xs).toFixed(0)} / max ${maxOf(xs).toFixed(0)} ms`;
  return [
    `${name}: ${r.copies} copies; missed by lookup ${r.missedLookup.length}; not confirmed ${r.notConfirmed.length}; wrongly the same ${r.wrongIdentical.length}`,
    `  largest difference ${r.maxDistance.toFixed(4)} mm, largest difference / tolerance ${r.maxRatio.toFixed(3)}, most candidates ${r.maxCandidates}`,
    `  key ${ms(r.keyMs)}; lookup ${ms(r.lookupMs)}; confirmation ${ms(r.confirmMs)}`,
    ...r.missedLookup.map((x) => `  missed: ${x}`),
    ...r.notConfirmed.map((x) => `  not confirmed: ${x}`),
    ...r.wrongIdentical.map((x) => `  wrongly the same: ${x}`),
  ].join("\n");
}
