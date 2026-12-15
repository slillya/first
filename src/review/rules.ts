// PartFeatures x material x process -> Finding[], with the numbers attached.
// Every number comes from src/eng (formulas and data files); every finding names
// the seed rule and source behind it. Pure: runs in the browser and in Node.
import { axialForce, deflectionForce, friction, getMaterial, getProcess, isSelfLocking, matchClearanceHole, type Material, permissibleStrain, type Process, type ProfileStation, RELEASABLE_BELOW_DEG, rootKt, SCREWS, SECTION_C, strainForProfile, strainVerdict } from "../eng";
import { defaultScrewSeries } from "../eng/processes";
import { seedRule } from "../../knowledge/seed-search";
import type {
  BossFeature, CantileverFeature, CoaxialPairFeature, Finding, HoleFeature, InsideCornerFeature, PartFeatures, RibFeature, ThinWallFeature, Vec3, VoidFeature,
} from "./types";

export interface ReviewContext {
  /** Material id, name or alias (materials.json) */
  material: string;
  /** Process id (processes.json) */
  process: string;
  /** Material of the mating part for snap-fit friction; default the same material. "steel" for a steel mate. */
  matingMaterial?: string | "steel";
  /**
   * Mould pull direction the part was analysed with (recognize's pullDirection). Omitted: whatever the analysis used.
   * null: the draft and undercut rules are not applied. A direction that differs from the analysis is reported, not used.
   */
  pullDirection?: Vec3 | null;
  /** Print build direction, as pullDirection, for the overhang rule. */
  buildDirection?: Vec3 | null;
}

/**
 * Judgement calls not fixed by the plan, kept in one place for review.
 */
/** strainVerdict (src/eng/snapfit.ts) calls a strain marginal from this fraction of the permissible strain. */
export const MARGINAL_FROM = 0.8;

export const RULE_SETTINGS = {
  /** Strain ratio at which lengthen-first and taper advice is added. */
  adviseAtRatio: 0.8,
  /** Wall variation limit for im.uniform-wall (plan: about 25%). */
  uniformWall: 0.25,
  /** Matching tolerance for a tap-drill hole, mm. */
  tapDrillTol: 0.05,
  /** Edge-distance check uses the part bounding box, so it can only miss, never invent, a close edge. */
  edgeFactor: 2,
  /** im.boss: the screw-diameter check (OD 2 to 2.5 x d) runs only when the hole is within this of a tap-drill size, mm. */
  bossTapDrillTol: 0.05,
  /** fdm.overhang: downward faces smaller than this (mm^2) are ignored; slicers print tiny overhangs without support. */
  minOverhangArea: 1,
  /** Slack when comparing measured values with process limits (measurement is rounded to 4 decimals). */
  limitSlack: 1e-3,
};

const fmt = (v: number, d = 2) => (Number.isFinite(v) ? Number(v.toFixed(d)).toString() : "infinite");
/**
 * A bound printed in a fix must still pass the check it came from, so a lower
 * bound is rounded up and an upper bound down, at the displayed precision.
 * (The tiny guard keeps a value that is already exact from stepping a place.)
 */
export const roundUp = (v: number, d = 2) => Math.ceil(v * 10 ** d - 1e-9) / 10 ** d;
export const roundDown = (v: number, d = 2) => Math.floor(v * 10 ** d + 1e-9) / 10 ** d;
const fmtUp = (v: number, d = 2) => (Number.isFinite(v) ? Number(roundUp(v, d).toFixed(d)).toString() : "infinite");
const fmtDown = (v: number, d = 2) => (Number.isFinite(v) ? Number(roundDown(v, d).toFixed(d)).toString() : "infinite");
const pct = (v: number) => `${fmt(v * 100, 2)}%`;

/**
 * `key` makes the id unique when one rule gives several whole-part findings. A null ruleId is a finding no seed
 * rule covers yet (reported as such); it carries no source.
 */
function finding(ruleId: string | null, featureId: string | null, f: Omit<Finding, "id" | "ruleId" | "source" | "featureId">, key?: string): Finding {
  const rule = ruleId ? seedRule(ruleId) : undefined;
  return { id: `${ruleId ?? "review"}:${key ?? featureId ?? "part"}`, featureId, ruleId, source: rule?.source ?? null, ...f };
}

const xyz = (c: Vec3) => ({ x: c[0], y: c[1], z: c[2] });

/**
 * Strain along one arm at a hook deflection y: the measured profile (thickness and width at each station, a through
 * window taking its width out between its ends) integrated exactly by strainForProfile, the same way for every arm.
 * Without a profile, the root and tip thickness at the measured width make a two-station profile.
 */
function armStrain(c: CantileverFeature, y: number): { strain: number; at: number; root: number; C: number; label: string } {
  const L = c.length;
  let st: ProfileStation[] = (c.profile?.length ?? 0) >= 2
    ? c.profile!.map((p) => ({ s: p.s, t: p.thickness, b: p.width }))
    : [{ s: 0, t: c.thicknessRoot, b: c.width }, { s: L, t: c.thicknessTip, b: c.widthTip ?? c.width }];
  const w = c.window;
  if (w && w.width > 0 && w.length > 0) {
    // A step in width at each end of the window, as a ramp over a negligible length.
    const e = 1e-6 * L, s0 = w.start, s1 = w.start + w.length;
    const at = (s: number) => {
      const i = Math.max(1, st.findIndex((p) => p.s >= s));
      const a = st[i - 1], b = st[Math.min(i, st.length - 1)];
      const f = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0;
      return { s, t: a.t + f * (b.t - a.t), b: a.b + f * (b.b - a.b) };
    };
    const cuts = [s0 - e, s0, s1, s1 + e].filter((s) => s > 0 && s < L);
    const all = [...st, ...cuts.map(at)].sort((p, q) => p.s - q.s).filter((p, i, a) => i === 0 || p.s - a[i - 1].s > e / 2);
    st = all.map((p) => ({ ...p, b: p.s >= s0 && p.s <= s1 ? Math.max(1e-6, p.b - w.width) : p.b }));
  }
  const r = strainForProfile(st, y);
  const tapered = Math.abs(c.thicknessTip - c.thicknessRoot) > 0.01 * c.thicknessRoot || (c.widthTip != null && c.widthTip < 0.99 * c.width);
  const label = `${w ? "measured profile with a window" : tapered ? "measured taper" : "constant section"}, C ${fmt(r.C, 3)}`;
  return { strain: r.strainMax, at: r.sMax, root: r.strainRoot, C: r.C, label };
}

const permissibleText = (eps: number, mat: Material) => `the permissible strain of ${pct(eps)} for ${mat.name} (a design limit)`;
const overText = "risk of whitening, permanent set or cracking at assembly";

/**
 * `undercut`: from the undercut analysis, the trapped area on this arm (null: none, the hook can be moulded straight).
 * Undefined when no analysis ran: then every moulded hook is flagged, as the seed rule states.
 *
 * What is printed depends on what the recogniser knows (CantileverFeature.certainty and form):
 *  - a clear snap arm (free on three sides, L/t >= 3, a hook with a lead-in ramp) gets the strain verdict: error over
 *    the permissible strain, warning within 20% of it;
 *  - a doubtful hooked arm (a lip with no ramp, L/b < 0.5 or L/t < 3) gets one conditional info line and nothing at
 *    warning or error level: it may be a stop or a shelf;
 *  - a hook-less arm gets no strain verdict: only how far it can deflect at the permissible strain, at info level;
 *    a plate standing on a wall (between a rib and a spring finger, DEFINITIONS in recognize.ts) also gets its rib
 *    reading at info level. The sink rule (thickness over 60% of the wall it stands on) applies to every form.
 */
export function snapFindings(c: CantileverFeature, mat: Material, proc: Process | undefined, mating: ReviewContext["matingMaterial"], undercut?: { area: number } | null): Finding[] {
  const out: Finding[] = [];
  const t = c.thicknessRoot;
  const L = c.length;
  const mu = mating === "steel" ? friction(mat, "steel") : friction(mat, mating ? getMaterial(mating) ?? null : null);
  const permissible = { single: permissibleStrain(mat, "single"), repeated: permissibleStrain(mat, "repeated") };
  const clear = !!c.hook && (c.certainty ?? "clear") === "clear";
  const form = c.form ?? (c.hook ? "snap-arm" : "spring-finger");
  const what = c.hook ? "arm" : form === "plate" ? "plate" : "finger";

  if (c.hook) {
    const y = c.hook.height;
    const ra = c.hook.returnAngleDeg;
    const use: "single" | "repeated" = ra != null && ra >= RELEASABLE_BELOW_DEG ? "single" : "repeated";
    const eps = permissible[use];
    const k = armStrain(c, y);
    const ratio = k.strain / eps;
    // Strain is proportional to y and to t at a fixed shape, and to 1/L^2 when the arm is stretched. The fix aims
    // out of the band the arm is in (RC17): an over-strained arm to the limit (ratio 1), a marginal one below the
    // marginal band (ratio MARGINAL_FROM); an arm within the limit needs nothing, so its values are its own. Scaled
    // from the measured arm by at least 1, a length is never below L, a thickness or a hook never above t or y.
    const target = ratio > 1 ? 1 : MARGINAL_FROM;
    const scale = Math.max(1, ratio / target);
    const minLength = L * Math.sqrt(scale) * (1 + 1e-9), maxThickness = (t / scale) * (1 - 1e-9), yMax = (y / scale) * (1 - 1e-9);
    const meets = ratio > 1 ? "meets the limit" : `brings the strain under ${fmt(100 * MARGINAL_FROM)}% of the limit, out of the marginal band`;
    const P = deflectionForce(c.width, t, mat.E, k.root, L);
    const W = c.hook.leadAngleDeg == null ? null : axialForce(P, mu, c.hook.leadAngleDeg);
    const retention = ra == null ? null : axialForce(P, mu, ra);
    const selfLocking = ra != null && isSelfLocking(mu, ra);
    const values: Record<string, number> = {
      strain: k.strain, strainAt: k.at, rootStrain: k.root, C: k.C, permissibleStrain: eps, strainRatio: ratio, deflectionForce: P,
      length: L, width: c.width, thickness: t, deflection: y, minLength, maxThickness, maxDeflection: yMax, E: mat.E, mu,
    };
    if (W != null) values.matingForce = W;
    if (retention != null && Number.isFinite(retention)) values.retentionForce = retention;
    const useText = use === "repeated" ? "repeated use (releasable or unknown return angle)" : "a single, permanent assembly";
    const where = k.at > 1e-6 ? ` ${fmt(k.at)} mm from the root` : " at the root";
    if (!clear) {
      const doubt = c.doubts?.length ? ` (${c.doubts.join("; ")})` : "";
      const noun = c.hook.leadAngleDeg == null || (c.doubts ?? []).some((d) => d.startsWith("no lead-in")) ? "lip" : "arm";
      out.push(
        finding("snap.strain", c.id, {
          severity: "info",
          title: "Possible snap arm",
          detail:
            ratio > 1
              ? `If this ${noun} has to deflect by its ${fmt(y)} mm height to assemble, the strain would be ${pct(k.strain)}${where}, over ${permissibleText(eps, mat)} for ${useText}: ratio ${fmt(ratio)}. If it is a stop or a shelf, ignore this${doubt}.`
              : `If this ${noun} has to deflect by its ${fmt(y)} mm height to assemble, the strain would be ${pct(k.strain)}${where}, within ${permissibleText(eps, mat)} for ${useText}: ratio ${fmt(ratio)}. If it is a stop or a shelf, ignore this${doubt}.`,
          values,
          fix: ratio > 1 ? `If it deflects: lengthen to >= ${fmtUp(minLength, 1)} mm, or thin it to <= ${fmtDown(maxThickness, 2)} mm, or lower the lip to <= ${fmtDown(yMax, 2)} mm.` : "None needed.",
        }),
      );
    } else {
      const head = `Strain ${pct(k.strain)}${where} at ${fmt(y)} mm hook deflection (L ${fmt(L)} mm, t ${fmt(t)} mm, ${k.label})`;
      const core = `${head} against ${permissibleText(eps, mat)} for ${useText}: ratio ${fmt(ratio)}.`;
      const fix = `Lengthen to >= ${fmtUp(minLength, 1)} mm, or thin the root to <= ${fmtDown(maxThickness, 2)} mm, or cut the hook to <= ${fmtDown(yMax, 2)} mm.`;
      const verdict = strainVerdict(ratio);
      if (verdict === "over-strained")
        out.push(finding("snap.strain", c.id, { severity: "error", title: "Snap tab over-strained", detail: `${head}: over ${permissibleText(eps, mat)} for ${useText}: ${overText} (ratio ${fmt(ratio)}).`, values, fix }));
      else if (verdict === "marginal")
        out.push(finding("snap.strain", c.id, { severity: "warn", title: "Snap tab strain marginal", detail: `${core} Within 20% of the limit.`, values, fix }));
      else out.push(finding("snap.strain", c.id, { severity: "info", title: "Snap tab strain within limit", detail: core, values, fix: "None needed." }));

      if (ratio >= RULE_SETTINGS.adviseAtRatio) {
        out.push(
          finding("snap.lengthen-first", c.id, {
            severity: "info",
            title: "Lengthen before thinning",
            detail: `Strain falls with 1/L^2 but force with t^3: lengthening to ${fmtUp(minLength, 1)} mm ${meets} without making the arm weaker.`,
            values: { minLength, length: L },
            fix: `Lengthen the arm to >= ${fmtUp(minLength, 1)} mm (the root can move into the wall with a U-slot).`,
          }),
        );
        if (k.C < SECTION_C["taper-thickness"] * 0.95) {
          const tapered = (t * y) / (SECTION_C["taper-thickness"] * L * L);
          out.push(
            finding("snap.taper", c.id, {
              severity: "info",
              title: "Taper the arm",
              detail: `Tapering the thickness to half at the tip would cut the root strain to ${pct(tapered)} (ratio ${fmt(tapered / eps)}).`,
              values: { taperedStrain: tapered, taperedRatio: tapered / eps },
              fix: `Taper from ${fmt(t)} mm at the root to ${fmt(t / 2)} mm at the hook.`,
            }),
          );
        }
      }
      if (W != null && W > 40)
        out.push(
          finding("snap.mating-force", c.id, {
            severity: "info",
            title: "High mating force",
            detail: `Push-on force about ${fmt(W, 1)} N (deflection force ${fmt(P, 1)} N, mu ${mu}, lead ${fmt(c.hook.leadAngleDeg!, 1)} deg); finger assembly is comfortable under roughly 40 N.`,
            values: { matingForce: W, deflectionForce: P },
            fix: "Lower the lead angle toward 25-35 deg, lengthen or thin the arm.",
          }),
        );
      if (c.hook.leadAngleDeg != null && c.hook.leadAngleDeg > 45)
        out.push(
          finding("snap.lead-angle", c.id, {
            severity: "warn",
            title: "Steep lead-in angle",
            detail: `Lead angle ${fmt(c.hook.leadAngleDeg, 1)} deg; mating force rises steeply above about 45 deg${W != null ? ` (now ${fmt(W, 1)} N)` : ""}.`,
            values: { leadAngleDeg: c.hook.leadAngleDeg, ...(W != null ? { matingForce: W } : {}) },
            fix: "Use a 25-35 deg lead-in.",
          }),
        );
    }
    if (ra != null) {
      const kind = selfLocking ? (ra >= 90 ? "permanent (90 deg return)" : `self-locking (tan ${fmt(ra, 1)} deg >= 1/mu = ${fmt(1 / mu)})`) : "releasable";
      out.push(
        finding("snap.return-angle", c.id, {
          severity: "info",
          title: selfLocking ? "Permanent snap" : "Releasable snap",
          detail: `Return angle ${fmt(ra, 1)} deg: ${kind}; retention force ${retention === Infinity ? "unlimited until the hook or arm fails" : `${fmt(retention!, 1)} N`}.`,
          values: { returnAngleDeg: ra, ...(Number.isFinite(retention!) ? { retentionForce: retention! } : {}) },
          fix: selfLocking ? "Use a 35-45 deg return if it must come apart." : "Steepen the return angle if it must hold harder.",
        }),
      );
    }
  } else {
    // No hook: no strain verdict, only how far it can deflect.
    const eps = permissible.repeated;
    const k = armStrain(c, 1);
    const yMax = eps / k.strain;
    out.push(
      finding("snap.strain", c.id, {
        severity: "info",
        title: form === "plate" ? "Plate standing on a wall: as a spring" : "Spring finger without a hook",
        detail: `No hook found, so nothing shows how far it deflects. Read as a spring, at ${pct(eps)} (repeated use, ${mat.name}) this ${what} can deflect at most ${fmt(yMax, 2)} mm at ${fmt(L)} mm (L ${fmt(L)}, b ${fmt(c.width)}, t ${fmt(t)} mm).`,
        values: { maxDeflection: yMax, permissibleStrain: eps, length: L, thickness: t, width: c.width },
        fix: `If it deflects in use, keep the deflection under ${fmt(yMax, 2)} mm.`,
      }),
    );
    if (form === "plate" && c.baseThickness)
      out.push(
        finding("im.rib", c.id, {
          severity: "info",
          title: "Plate standing on a wall: as a rib",
          detail: `Read as a rib, it is ${fmt(L)} mm high on a ${fmt(c.baseThickness)} mm wall (${fmt(L / c.baseThickness, 2)} x the wall; ribs are usually kept to 3 x) and ${fmt(t)} mm thick (${pct(t / c.baseThickness)} of the wall; 40-60% is usual).`,
          values: { height: L, thickness: t, wallThickness: c.baseThickness },
          fix: "None if it is a spring; as a rib, keep it under 3 x the wall high.",
        }),
      );
  }
  // Sink marks opposite any plate thicker than 60% of the wall it stands on (moulded parts).
  if (proc?.id === "im" && c.baseThickness && t / c.baseThickness > 0.6 + RULE_SETTINGS.limitSlack)
    out.push(
      finding("im.rib", c.id, {
        severity: "warn",
        title: "Sink mark opposite the root",
        detail: `The ${what} is ${fmt(t)} mm thick at its root, ${pct(t / c.baseThickness)} of the ${fmt(c.baseThickness)} mm wall it stands on (over 60%: sink marks opposite it).`,
        values: { thickness: t, wallThickness: c.baseThickness, thicknessRatio: t / c.baseThickness },
        fix: `Thin the root to <= ${fmtDown(0.6 * c.baseThickness)} mm, or core it out.`,
      }),
    );

  // Root fillet: only where the arm meets thicker material (a protruding arm); a U-slot tab of wall thickness has no step.
  if (!c.inWall) {
    const r = c.rootRadius ?? 0;
    if (r / t < 0.25) {
      const kt = r > 0 ? rootKt(r, t) : null;
      out.push(
        finding("snap.root-radius", c.id, {
          severity: clear ? "warn" : "info",
          title: r > 0 ? "Small root fillet" : "Sharp root",
          detail: `Root radius ${fmt(r, 2)} mm is r/t = ${fmt(r / t, 2)} (below 0.25)${kt ? `; stress concentration about Kt ${fmt(kt, 2)} (approximate)` : ", a stress raiser"}${clear ? "" : " if it is loaded in bending"}.`,
          values: { rootRadius: r, rOverT: r / t, ...(kt ? { Kt: kt } : {}) },
          fix: `Fillet the root with r >= ${fmtUp(0.5 * t, 2)} mm (0.5 t).`,
        }),
      );
    }
  }
  if (L / t < 5 && c.hook)
    out.push(
      finding("snap.short-beam", c.id, {
        severity: "info",
        title: "Short arm: results approximate",
        detail: `L/t = ${fmt(L / t, 1)} is below 5, where beam theory under-predicts deflection and root compliance matters.`,
        values: { lOverT: L / t },
        fix: "Treat strain and force as approximate, or lengthen the arm.",
      }),
    );
  if (proc?.id === "fdm")
    out.push(
      finding("snap.fdm-orientation", c.id, {
        severity: clear ? "warn" : "info",
        title: "Print the arm along its length",
        detail: `Layers must run along the ${what} (axis ${c.axis.map((v) => fmt(v, 2)).join(", ")}); across layers strength is 40-70% of in-plane and failure is brittle${clear ? "" : ", if it is loaded in bending"}.`,
        values: {},
        fix: "Orient the part so the arm lies flat on the bed, or along the print plane.",
      }),
    );
  // An undercut area of 0 along a known pull means the hook releases along it: no line (RC19).
  if (proc?.id === "im" && c.hook && undercut !== null && !(undercut && !(undercut.area > 0)))
    out.push(
      finding("snap.im-undercut", c.id, {
        severity: "info",
        title: "Hook is an undercut",
        detail: undercut
          ? `${fmt(undercut.area, 1)} mm^2 of this arm and hook can be released by neither mould half along the pull; it needs a pass-through window in the wall under it, or a side action in the tool.`
          : "A moulded hook needs a pass-through window in the wall under it, or a side action in the tool.",
        values: undercut ? { undercutArea: undercut.area } : {},
        fix: "Add a window under the hook in the line of draw.",
      }),
    );
  return out;
}

/** Nominal wall: area-weighted median of the thin walls, else the median sampled thickness. */
export function nominalWall(walls: ThinWallFeature[], pf: PartFeatures): number {
  if (!walls.length) return pf.thickness.median;
  const sorted = walls.slice().sort((a, b) => a.thickness - b.thickness);
  const total = sorted.reduce((a, w) => a + w.area, 0);
  let acc = 0;
  return sorted.find((w) => (acc += w.area) >= total / 2)!.thickness;
}

const isRibWall = (w: ThinWallFeature, ribFaces: Set<number>) => w.faceIds.length > 0 && w.faceIds.every((id) => ribFaces.has(id));

/** `ribs`: walls that are ribs are left to im.rib, not compared with the nominal wall. */
export function wallFindings(walls: ThinWallFeature[], mat: Material, proc: Process | undefined, ribs: RibFeature[] = []): Finding[] {
  const out: Finding[] = [];
  if (!proc) return out;
  for (const w of walls) {
    if (w.thickness < proc.minWall)
      out.push(
        finding("wall.min", w.id, {
          severity: "error",
          title: "Wall too thin to make",
          detail: `Wall ${fmt(w.thickness)} mm is under the ${proc.name} minimum of ${proc.minWall} mm.`,
          values: { thickness: w.thickness, minWall: proc.minWall },
          fix: `Thicken to >= ${proc.recommendedWall} mm (recommended) and at least ${proc.minWall} mm.`,
        }),
      );
    else if (w.thickness < proc.recommendedWall)
      out.push(
        finding("wall.recommended", w.id, {
          severity: "warn",
          title: "Wall below recommended thickness",
          detail: `Wall ${fmt(w.thickness)} mm is under the ${proc.name} recommended ${proc.recommendedWall} mm.`,
          values: { thickness: w.thickness, recommendedWall: proc.recommendedWall },
          fix: `Thicken to >= ${proc.recommendedWall} mm.`,
        }),
      );
    const range = proc.id === "im" ? proc.wallRange?.[mat.id] : undefined;
    if (range && (w.thickness < range[0] || w.thickness > range[1]))
      out.push(
        finding("im.wall-range", w.id, {
          severity: "warn",
          title: "Wall outside the moulding range",
          detail: `Wall ${fmt(w.thickness)} mm is outside ${range[0]}-${range[1]} mm for ${mat.name}.`,
          values: { thickness: w.thickness, min: range[0], max: range[1] },
          fix: `Keep the nominal wall within ${range[0]}-${range[1]} mm.`,
        }),
      );
  }
  const ribFaces = new Set(ribs.flatMap((r) => r.faceIds));
  const plain = walls.filter((w) => !isRibWall(w, ribFaces));
  if (proc.id === "im" && plain.length > 1) {
    const sorted = plain.slice().sort((a, b) => a.thickness - b.thickness);
    const total = sorted.reduce((a, w) => a + w.area, 0);
    let acc = 0;
    const nominal = sorted.find((w) => (acc += w.area) >= total / 2)!.thickness;
    for (const w of plain) {
      const dev = Math.abs(w.thickness - nominal) / nominal;
      if (dev > RULE_SETTINGS.uniformWall)
        out.push(
          finding("im.uniform-wall", w.id, {
            severity: "warn",
            title: "Non-uniform wall",
            detail: `Wall ${fmt(w.thickness)} mm differs from the nominal ${fmt(nominal)} mm by ${pct(dev)}; keep within about 25%.`,
            values: { thickness: w.thickness, nominal, variation: dev },
            fix: `Bring it toward ${fmt(nominal)} mm, with a gradual transition.`,
          }),
        );
    }
  }
  return out;
}

export function holeFindings(holes: HoleFeature[], pf: PartFeatures, mat: Material, proc: Process | undefined): Finding[] {
  const out: Finding[] = [];
  for (const h of holes) {
    if (proc?.id === "fdm" && h.diameter < proc.minHole)
      out.push(
        finding("fdm.hole", h.id, {
          severity: "info",
          title: "Hole below printable minimum",
          detail: `Hole d ${fmt(h.diameter)} mm is under the ${proc.minHole} mm FDM minimum; printed holes also come out 0.1-0.3 mm undersize.`,
          values: { diameter: h.diameter, minHole: proc.minHole },
          fix: "Enlarge it, or print a pilot and drill to size.",
        }),
      );
    const clear = matchClearanceHole(h.diameter);
    if (clear && h.through) {
      const want = defaultScrewSeries(proc?.id ?? null);
      if (clear.series !== want && !(want === "medium" && clear.series === "fine"))
        out.push(
          finding("fit.screw-clearance", h.id, {
            severity: "info",
            title: `${clear.screw.size} clearance hole`,
            detail: `d ${fmt(h.diameter)} mm matches the ISO 273 ${clear.series} series for ${clear.screw.size}; the ${want} series (${clear.screw[want]} mm) suits ${proc?.name ?? "this process"}.`,
            values: { diameter: h.diameter, recommended: clear.screw[want] },
            fix: `Make it ${clear.screw[want]} mm.`,
          }),
        );
      // Edge distance against the bounding box, for holes along a box axis.
      const ax = h.axis.findIndex((v) => Math.abs(Math.abs(v) - 1) < 1e-6);
      if (ax >= 0) {
        let edge = Infinity;
        for (let k = 0; k < 3; k++) if (k !== ax) edge = Math.min(edge, h.center[k] - pf.bbox.min[k], pf.bbox.max[k] - h.center[k]);
        const need = RULE_SETTINGS.edgeFactor * clear.screw.d;
        if (edge < need)
          out.push(
            finding("fastener.edge", h.id, {
              severity: "warn",
              title: "Fastener hole near an edge",
              detail: `${clear.screw.size} hole centre is ${fmt(edge)} mm from the edge; keep at least 2 d = ${fmtUp(need)} mm.`,
              values: { edgeDistance: edge, required: need },
              fix: `Move the hole in to >= ${fmtUp(need)} mm from the edge.`,
            }),
          );
      }
    }
    // Tapped holes: a blind hole at a tap-drill size.
    const tapped = !h.through ? SCREWS.find((s) => Math.abs(s.tapDrill - h.diameter) <= RULE_SETTINGS.tapDrillTol) : undefined;
    if (tapped) {
      const factor = mat.family !== "metal" ? 2 : mat.id.startsWith("al-") ? 1.5 : 1;
      const need = factor * tapped.d;
      if (h.depth < need)
        out.push(
          finding("fastener.engagement", h.id, {
            severity: "warn",
            title: "Short thread engagement",
            detail: `${tapped.size} tapped hole ${fmt(h.depth)} mm deep; ${mat.name} needs about ${factor} x d = ${fmtUp(need)} mm of engagement.`,
            values: { depth: h.depth, required: need },
            fix: `Deepen to >= ${fmtUp(need)} mm, or use an insert.`,
          }),
        );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Package 25: bosses, same-part pairs, ribs, corners, draft, undercuts, overhangs, voids

export function bossFindings(bosses: BossFeature[], nominal: number, proc: Process | undefined): Finding[] {
  const out: Finding[] = [];
  if (proc?.id !== "im") return out;
  for (const b of bosses) {
    const limit = 0.6 * nominal;
    if (b.wall > limit + RULE_SETTINGS.limitSlack)
      out.push(
        finding("im.boss", b.id, {
          severity: "warn",
          title: "Thick boss wall",
          detail: `Boss wall ${fmt(b.wall)} mm (OD ${fmt(b.outerDiameter)}, hole ${fmt(b.holeDiameter)} mm) is over 60% of the ${fmt(nominal)} mm nominal wall (${fmtDown(limit)} mm); expect sink marks opposite it.`,
          values: { wall: b.wall, nominalWall: nominal, maxWall: limit, outerDiameter: b.outerDiameter, holeDiameter: b.holeDiameter },
          fix: `Reduce the OD to <= ${fmtDown(b.holeDiameter + 2 * limit)} mm, or core it out, and tie it to the walls with ribs.`,
        }),
      );
    const screw = SCREWS.find((s) => Math.abs(s.tapDrill - b.holeDiameter) <= RULE_SETTINGS.bossTapDrillTol);
    if (screw) {
      const r = b.outerDiameter / screw.d;
      if (r < 2 - RULE_SETTINGS.limitSlack || r > 2.5 + RULE_SETTINGS.limitSlack)
        out.push(
          finding("im.boss", b.id, {
            severity: "info",
            title: r < 2 ? "Screw boss too slim" : "Screw boss oversized",
            detail: `Hole ${fmt(b.holeDiameter)} mm suits ${screw.size}; the boss OD ${fmt(b.outerDiameter)} mm is ${fmt(r)} x d, against about 2 to 2.5 x d for a screw boss.`,
            values: { outerDiameter: b.outerDiameter, screwDiameter: screw.d, ratio: r },
            fix: `Make the OD ${fmt(2 * screw.d, 1)} to ${fmt(2.5 * screw.d, 1)} mm.`,
          }, `${b.id}:od`),
        );
    }
  }
  return out;
}

export function pairFindings(pairs: CoaxialPairFeature[], proc: Process | undefined): Finding[] {
  const out: Finding[] = [];
  if (!proc || !["fdm", "sla", "sls", "mjf"].includes(proc.id)) return out;
  const { snug, free } = proc.clearance;
  for (const p of pairs) {
    const c = p.clearance;
    if (c >= free - RULE_SETTINGS.limitSlack) continue;
    const fused = c < snug - RULE_SETTINGS.limitSlack;
    out.push(
      finding("print.clearance", p.id, {
        severity: fused ? "error" : "warn",
        title: fused ? "Printed joint will fuse" : "Printed joint will bind",
        detail: `Pin d ${fmt(p.shaftDiameter)} mm in hole d ${fmt(p.holeDiameter)} mm has ${fmt(c, 3)} mm diametral clearance; ${proc.name} needs ${free} mm to move freely${fused ? `, and below ${snug} mm the parts fuse` : ""}.`,
        values: { clearance: c, free, snug, holeDiameter: p.holeDiameter, shaftDiameter: p.shaftDiameter },
        fix: `Open the hole to >= ${fmtUp(p.shaftDiameter + free, 3)} mm, or thin the pin to <= ${fmtDown(p.holeDiameter - free, 3)} mm.`,
      }),
    );
  }
  return out;
}

export function ribFindings(ribs: RibFeature[], proc: Process | undefined): Finding[] {
  const out: Finding[] = [];
  if (proc?.id !== "im") return out;
  for (const r of ribs) {
    const w = r.wallThickness;
    if (!(w > 0)) continue;
    const ratio = r.thickness / w;
    const problems: string[] = [];
    const fixes: string[] = [];
    if (ratio > 0.6 + RULE_SETTINGS.limitSlack) {
      problems.push(`thickness ${fmt(r.thickness)} mm is ${pct(ratio)} of the ${fmt(w)} mm wall (over 60%: sink marks)`);
      fixes.push(`thin it to ${fmtUp(0.4 * w)}-${fmtDown(0.6 * w)} mm`);
    } else if (ratio < 0.4 - RULE_SETTINGS.limitSlack) {
      problems.push(`thickness ${fmt(r.thickness)} mm is ${pct(ratio)} of the ${fmt(w)} mm wall (under 40%: hard to fill)`);
      fixes.push(`thicken it to ${fmtUp(0.4 * w)}-${fmtDown(0.6 * w)} mm`);
    }
    if (r.height > 3 * w + RULE_SETTINGS.limitSlack) {
      problems.push(`height ${fmt(r.height)} mm is over 3 x the wall (${fmtDown(3 * w)} mm)`);
      fixes.push(`lower it to <= ${fmtDown(3 * w)} mm or use two shorter ribs`);
    }
    if (r.spacing != null && r.spacing < 2 * w - RULE_SETTINGS.limitSlack) {
      problems.push(`spacing ${fmt(r.spacing)} mm to the next rib is under 2 x the wall (${fmtUp(2 * w)} mm)`);
      fixes.push(`space the ribs >= ${fmtUp(2 * w)} mm apart`);
    }
    if (!problems.length) continue;
    out.push(
      finding("im.rib", r.id, {
        severity: "warn",
        title: "Rib proportions",
        detail: `Rib ${problems.join("; ")}.`,
        values: { thickness: r.thickness, height: r.height, wallThickness: w, thicknessRatio: ratio, ...(r.spacing != null ? { spacing: r.spacing } : {}) },
        fix: `${fixes.join("; ")}.`.replace(/^./, (c) => c.toUpperCase()),
      }),
    );
  }
  return out;
}

/** One finding for all inside corners under r = 0.5 t, located at the worst one. */
export function cornerFindings(corners: InsideCornerFeature[], proc: Process | undefined): Finding[] {
  if (proc?.id !== "im") return [];
  const bad = corners.filter((c) => c.wallThickness > 0 && c.radius < 0.5 * c.wallThickness - RULE_SETTINGS.limitSlack);
  if (!bad.length) return [];
  const worst = bad.slice().sort((a, b) => a.radius / a.wallThickness - b.radius / b.wallThickness || b.length - a.length)[0];
  const sharp = bad.filter((c) => c.radius === 0).length;
  return [
    finding("im.corner", worst.id, {
      severity: "warn",
      title: sharp ? "Sharp inside corners" : "Small inside radii",
      detail: `${bad.length} inside corner${bad.length > 1 ? "s" : ""} ${bad.length > 1 ? "have" : "has"} less than half the wall as radius (${sharp} sharp); the worst is r ${fmt(worst.radius)} mm at a ${fmt(worst.wallThickness)} mm wall. Sharp corners concentrate stress and disturb flow.`,
      values: { corners: bad.length, sharp, radius: worst.radius, wallThickness: worst.wallThickness, required: 0.5 * worst.wallThickness },
      fix: `Radius inside corners to >= half the wall (${fmtUp(0.5 * worst.wallThickness)} mm here).`,
    }),
  ];
}

/** Whether the analysis direction agrees with the one in the context. Pull is a line (sign ignored); build is not. */
function sameDirection(a: Vec3, b: Vec3, line: boolean): boolean {
  const la = Math.hypot(...a), lb = Math.hypot(...b);
  if (!(la > 0 && lb > 0)) return false;
  const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb);
  return (line ? Math.abs(c) : c) > 1 - 1e-6;
}

function directionNote(what: "pull" | "build", used: Vec3, wanted: Vec3): Finding {
  return finding(null, null, {
    severity: "info",
    title: what === "pull" ? "Draft and undercuts not checked" : "Overhangs not checked",
    detail: `The part was analysed with ${what} direction (${used.map((v) => fmt(v, 3)).join(", ")}), not the chosen (${wanted.map((v) => fmt(v, 3)).join(", ")}).`,
    values: {},
    fix: "Analyse the part again with the chosen direction.",
  }, `${what}-direction`);
}

export function draftFindings(pf: PartFeatures, proc: Process | undefined): Finding[] {
  const d = pf.draft;
  if (proc?.id !== "im" || !d || !proc.draft) return [];
  const { min, recommended } = proc.draft;
  const out: Finding[] = [];
  const pull = d.pull.map((v) => fmt(v, 3)).join(", ");
  const under = d.faces.filter((f) => f.draftDeg < min - RULE_SETTINGS.limitSlack);
  const low = d.faces.filter((f) => f.draftDeg >= min - RULE_SETTINGS.limitSlack && f.draftDeg < recommended - RULE_SETTINGS.limitSlack);
  const summary = (fs: typeof d.faces) => {
    const area = fs.reduce((a, f) => a + f.area, 0);
    const worst = fs.reduce((a, f) => (f.draftDeg < a.draftDeg || (f.draftDeg === a.draftDeg && f.area > a.area) ? f : a));
    return { area, worst };
  };
  if (under.length) {
    const { area, worst } = summary(under);
    out.push(
      finding("im.draft", null, {
        severity: "warn",
        title: "Faces without draft",
        detail: `${under.length} face${under.length > 1 ? "s" : ""} (${fmt(area, 0)} mm^2) along the pull (${pull}) have under ${min} deg of draft; the least is ${fmt(worst.draftDeg, 2)} deg. They scuff or stick on ejection.`,
        values: { faces: under.length, area, minDraftDeg: worst.draftDeg, requiredDeg: min, recommendedDeg: recommended, ...xyz(worst.center) },
        fix: `Draft them >= ${min} deg, ${recommended} deg recommended (more for textured faces).`,
      }, "under-min"),
    );
  }
  if (low.length) {
    const { area, worst } = summary(low);
    out.push(
      finding("im.draft", null, {
        severity: "info",
        title: "Draft below recommended",
        detail: `${low.length} face${low.length > 1 ? "s" : ""} (${fmt(area, 0)} mm^2) have ${min} to ${recommended} deg of draft; the least is ${fmt(worst.draftDeg, 2)} deg.`,
        values: { faces: low.length, area, minDraftDeg: worst.draftDeg, recommendedDeg: recommended, ...xyz(worst.center) },
        fix: `Use ${recommended} deg where the design allows.`,
      }, "below-recommended"),
    );
  }
  return out;
}

/** Undercut area per cantilever, and the undercut faces on no cantilever. */
function undercutsByArm(pf: PartFeatures): { perArm: Map<string, number>; loose: { area: number; center: Vec3 }[] } {
  const perArm = new Map<string, number>();
  const loose: { area: number; center: Vec3 }[] = [];
  const arms = pf.features.filter((f): f is CantileverFeature => f.type === "cantilever");
  for (const u of pf.undercuts?.faces ?? []) {
    const arm = arms.find((a) => a.faceIds.includes(u.faceId));
    if (arm) perArm.set(arm.id, (perArm.get(arm.id) ?? 0) + u.area);
    else loose.push(u);
  }
  return { perArm, loose };
}

export function looseUndercutFindings(loose: { area: number; center: Vec3 }[], proc: Process | undefined): Finding[] {
  if (proc?.id !== "im" || !loose.length) return [];
  const area = loose.reduce((a, f) => a + f.area, 0);
  const big = loose.reduce((a, f) => (f.area > a.area ? f : a));
  return [
    finding("im.undercut", null, {
      severity: "warn",
      title: "Undercut",
      detail: `${fmt(area, 1)} mm^2 of surface on ${loose.length} face${loose.length > 1 ? "s" : ""} can be released by neither mould half along the pull; it needs a side action or a pass-through core.`,
      values: { area, faces: loose.length, ...xyz(big.center) },
      fix: "Open the trapped surface in the line of draw, or accept a side action in the tool.",
    }, "undercut"),
  ];
}

export function overhangFindings(pf: PartFeatures, proc: Process | undefined): Finding[] {
  const o = pf.overhangs;
  if (proc?.id !== "fdm" || !o || proc.maxOverhangDeg == null) return [];
  const out: Finding[] = [];
  const limit = proc.maxOverhangDeg;
  const bridge = proc.maxBridge ?? 0;
  o.faces.forEach((f, k) => {
    if (f.area < RULE_SETTINGS.minOverhangArea || f.angleDeg <= limit + RULE_SETTINGS.limitSlack) return;
    const isBridge = f.span != null && f.span <= bridge + RULE_SETTINGS.limitSlack;
    out.push(
      finding("fdm.overhang", null, {
        severity: isBridge ? "info" : "warn",
        title: isBridge ? "Bridge" : f.span != null ? "Unsupported ceiling" : "Steep overhang",
        detail: isBridge
          ? `A flat ceiling ${fmt(f.span!)} mm across (${fmt(f.area, 0)} mm^2) prints as a bridge up to ${bridge} mm, if it is supported along both long edges.`
          : f.span != null
            ? `A flat ceiling ${fmt(f.span)} mm across (${fmt(f.area, 0)} mm^2) is wider than the ${bridge} mm FDM bridge limit; it needs support.`
            : `${fmt(f.area, 0)} mm^2 faces down at ${fmt(f.angleDeg, 1)} deg from vertical, past the ${limit} deg FDM limit; it needs support.`,
        values: { angleDeg: f.angleDeg, area: f.area, maxOverhangDeg: limit, ...(f.span != null ? { span: f.span, maxBridge: bridge } : {}), ...xyz(f.center) },
        fix: isBridge ? "None needed if both ends are supported." : `Add support, chamfer it to <= ${limit} deg from vertical, or reorient the part.`,
      }, `face-${k + 1}`),
    );
  });
  return out;
}

export function escapeFindings(voids: VoidFeature[], proc: Process | undefined): Finding[] {
  if (!proc || !["sls", "mjf", "sla"].includes(proc.id) || proc.escapeHole == null) return [];
  return voids.map((v) =>
    finding("print.escape", v.id, {
      severity: "info",
      title: "Enclosed void traps material",
      detail: `A closed cavity of ${fmt(v.volume, 0)} mm^3 will stay full of ${proc.id === "sla" ? "uncured resin" : "unfused powder"}.`,
      values: { volume: v.volume, escapeHole: proc.escapeHole!, ...xyz(v.center) },
      fix: `Add an escape hole of d >= ${proc.escapeHole} mm into it, or make it solid.`,
    }),
  );
}

/** All deterministic findings for a part. */
export function reviewPart(pf: PartFeatures, ctx: ReviewContext): Finding[] {
  const mat = getMaterial(ctx.material);
  if (!mat) throw new Error(`unknown material "${ctx.material}"`);
  const proc = getProcess(ctx.process);
  const out: Finding[] = [];
  const of = <T extends PartFeatures["features"][number]["type"]>(t: T) => pf.features.filter((f) => f.type === t) as Extract<PartFeatures["features"][number], { type: T }>[];

  // Direction analyses: used only when present, wanted, and made along the direction the context names.
  let pullOk = !!pf.draft && ctx.pullDirection !== null;
  if (pullOk && ctx.pullDirection && !sameDirection(pf.draft!.pull, ctx.pullDirection, true)) {
    if (proc?.id === "im") out.push(directionNote("pull", pf.draft!.pull, ctx.pullDirection));
    pullOk = false;
  }
  let buildOk = !!pf.overhangs && ctx.buildDirection !== null;
  if (buildOk && ctx.buildDirection && !sameDirection(pf.overhangs!.build, ctx.buildDirection, false)) {
    if (proc?.id === "fdm") out.push(directionNote("build", pf.overhangs!.build, ctx.buildDirection));
    buildOk = false;
  }
  const undercuts = pullOk && pf.undercuts ? undercutsByArm(pf) : null;

  for (const f of of("cantilever")) {
    // With an analysis, a hook is flagged only if its arm has trapped surface; with none (or a direction the user
    // set aside), the seed rule's blanket statement applies.
    const u = undercuts ? (undercuts.perArm.has(f.id) ? { area: undercuts.perArm.get(f.id)! } : null) : ctx.pullDirection === null ? null : undefined;
    out.push(...snapFindings(f, mat, proc, ctx.matingMaterial, u));
  }
  const walls = of("thin-wall");
  const ribs = of("rib");
  out.push(...wallFindings(walls, mat, proc, ribs));
  out.push(...holeFindings(of("hole"), pf, mat, proc));
  const ribFaces = new Set(ribs.flatMap((r) => r.faceIds));
  const nominal = nominalWall(walls.filter((w) => !isRibWall(w, ribFaces)), pf);
  out.push(...bossFindings(of("boss"), nominal, proc));
  out.push(...pairFindings(of("coaxial-pair"), proc));
  out.push(...ribFindings(ribs, proc));
  out.push(...cornerFindings(of("inside-corner"), proc));
  if (pullOk) out.push(...draftFindings(pf, proc));
  if (undercuts) out.push(...looseUndercutFindings(undercuts.loose, proc));
  if (buildOk) out.push(...overhangFindings(pf, proc));
  out.push(...escapeFindings(of("void"), proc));
  if (["pa6", "pa12", "pa66-gf30"].includes(mat.id))
    out.push(
      finding("fit.moisture", null, {
        severity: "info",
        title: "Nylon swells with moisture",
        detail: `${mat.name} grows roughly 0.5% linear at 50% RH; fits and clearances move with it.`,
        values: {},
        fix: "Allow for swelling in clearances, or condition parts before checking them.",
      }),
    );
  const order = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}
