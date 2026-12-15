// The one place the assembly analysis touches part identity (src/identity, read-only). Used: bodyOfSolid and
// unifiedSolid (the kernel side, ./solid), and from the public barrel keysAgree, displayCode and compare.
// Instances are grouped only when the comparison confirms "identical"; a key match alone is listed as unconfirmed.
import type { Shape3D } from "replicad";
import { compare, displayCode, keysAgree, type Body } from "../../identity";
import { bodyOfSolid, unifiedSolid } from "../../identity/solid";
import type { InstanceGroup, Placement, Vec3 } from "./types";

/** Faces on one surface merged (exporters split faces differently); falls back to the input when unsafe. */
export function unified(shape: Shape3D): Shape3D {
  return unifiedSolid(shape);
}

const IDENTITY: Placement = { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] };

export interface InstanceResult {
  groups: InstanceGroup[];
  groupOf: number[];
  placements: Placement[];
  codes: (string | null)[];
}

/** Group parts that are the same part (confirmed by geometry), with each member's placement relative to the first. */
export function instanceGroups(shapes: Shape3D[]): InstanceResult {
  const bodies: (Body | null)[] = shapes.map((s) => {
    try {
      return bodyOfSolid(s);
    } catch {
      return null;
    }
  });
  const groups: InstanceGroup[] = [];
  const groupOf = new Array<number>(shapes.length).fill(-1);
  const placements: Placement[] = shapes.map(() => IDENTITY);
  const codes = bodies.map((b) => (b ? displayCode(b.key) : null));
  for (let i = 0; i < shapes.length; i++) {
    const bi = bodies[i];
    let placed = false;
    if (bi) {
      for (const g of groups) {
        const ref = bodies[g.parts[0]];
        if (!ref || !keysAgree(ref.key, bi.key)) continue;
        const c = compare(ref, bi, { faces: false });
        if (c.verdict === "identical" && c.transform) {
          const R = c.transform.rotation, t = c.transform.translation, cb = c.transform.centroidB;
          // x_ref = R (x_b - cb) + t  =>  x_b = R^T (x_ref - t) + cb
          const Rt = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
          const Rtt: Vec3 = [Rt[0] * t[0] + Rt[1] * t[1] + Rt[2] * t[2], Rt[3] * t[0] + Rt[4] * t[1] + Rt[5] * t[2], Rt[6] * t[0] + Rt[7] * t[1] + Rt[8] * t[2]];
          placements[i] = { rotation: Rt, translation: [cb[0] - Rtt[0], cb[1] - Rtt[1], cb[2] - Rtt[2]] };
          g.parts.push(i);
          g.basis = "confirmed-identical";
          g.maxDeviation = Math.max(g.maxDeviation, c.maxDistance);
          groupOf[i] = g.index;
          placed = true;
          break;
        }
        if (c.verdict === "opposite-hand") g.mirrored.push(i);
        else g.unconfirmed.push({ part: i, verdict: c.verdict, reason: c.reason });
      }
    }
    if (!placed) {
      groupOf[i] = groups.length;
      groups.push({ index: groups.length, parts: [i], code: codes[i], basis: "single", maxDeviation: 0, unconfirmed: [], mirrored: [] });
    }
  }
  return { groups, groupOf, placements, codes };
}
