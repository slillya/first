// The one place the assembly analysis reads the standards tables (package 98, src/standards, read-only): what a
// modelled diameter can be. countKeyOf lists the roles a diameter has in the tables (a tap drill of a thread, a
// clearance hole for a screw, a thread cut at its major diameter); threadByKey gives the thread's major diameter.
// No thread size is tabulated here.
import { countKeyOf, threadByKey, THREADS, type SizeRole } from "../../standards";

const r4 = (x: number) => Number(x.toFixed(4)).toString();

function rolesOf(diameter: number): SizeRole[] {
  try {
    const k = countKeyOf({ diameter, unit: "mm", kind: "exact-solid" });
    if (k.kind === "size") return k.roles;
    if (k.kind === "ambiguous") return k.sizes.flatMap((s) => s.roles);
  } catch {
    // a diameter the tables cannot take (out of range): no role
  }
  return [];
}

const designation = (d: string) => d.replace(/^(M[\d.]+)x([\d.]+)$/, "$1 x $2");

/**
 * A screw drawn as a plain cylinder at its thread's major diameter in a hole drawn at that thread's tap-drill size.
 * Returns the matching threads (several when the tables give one tap drill for more than one thread).
 */
export function threadDrawnPlain(holeDiameter: number, shaftDiameter: number, sizeOnSize: number): { designations: string[]; text: string } | null {
  const hits: string[] = [];
  for (const r of rolesOf(holeDiameter)) {
    if (!r.key.startsWith("thread-internal/") || !/tap drill/.test(r.label)) continue;
    const t = threadByKey(r.key);
    if (t && Math.abs(t.D - shaftDiameter) <= sizeOnSize) hits.push(designation(t.designation));
  }
  if (!hits.length) return null;
  return { designations: hits, text: `thread drawn plain (${hits.join(" or ")}: shank ${r4(shaftDiameter)}, hole ${r4(holeDiameter)})` };
}

/** A hole at a listed clearance-hole size for a screw of the shaft's diameter: the note, or null. */
export function clearanceHoleNote(holeDiameter: number, shaftDiameter: number, sizeOnSize: number): string | null {
  const hits: string[] = [];
  for (const r of rolesOf(holeDiameter)) {
    if (!r.key.startsWith("clearance-hole/")) continue;
    const nominal = r.key.split("/")[2];
    // the screw's major diameter: from the threads table, any thread of that nominal size
    const label = r.label.replace(/^an? /, "");
    const majors = THREADS.filter((t) => t.nominal === nominal).map((t) => t.D);
    if (!majors.some((D) => Math.abs(D - shaftDiameter) <= sizeOnSize)) continue;
    hits.push(label);
  }
  if (!hits.length) return null;
  return `${r4(holeDiameter)} mm is a listed clearance-hole size: ${hits.join(", or ")}`;
}

/** A size-on-size pair at a thread's major diameter: it could be a thread drawn at its major diameter. */
export function majorDiameterNote(diameter: number): string | null {
  const hits = rolesOf(diameter).filter((r) => r.key.startsWith("thread-internal/") && /major diameter/.test(r.label)).map((r) => designation(threadByKey(r.key)?.designation ?? r.key));
  if (!hits.length) return null;
  return `${r4(diameter)} mm is also the major diameter of ${hits.join(", ")}: it could be a thread drawn at its major diameter`;
}
