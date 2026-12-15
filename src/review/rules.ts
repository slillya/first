// PartFeatures x material x process -> Finding[], with the numbers attached.
// Every number comes from src/eng (formulas and data files); every finding names
// the seed rule and source behind it. Pure: runs in the browser and in Node.
import { analyzeSnap, friction, getMaterial, getProcess, matchClearanceHole, type Material, permissibleStrain, type Process, rootKt, SCREWS, type Section, SECTION_C } from "../eng";
import { defaultScrewSeries } from "../eng/processes";
import { seedRule } from "../../knowledge/seed-search";
import type { CantileverFeature, Finding, HoleFeature, PartFeatures, ThinWallFeature } from "./types";

export interface ReviewContext {
  /** Material id, name or alias (materials.json) */
  material: string;
  /** Process id (processes.json) */
  process: string;
  /** Material of the mating part for snap-fit friction; default the same material. "steel" for a steel mate. */
  matingMaterial?: string | "steel";
}

/**
 * Judgement calls not fixed by the plan, kept in one place for review.
 */
export const RULE_SETTINGS = {
  /** Treat an arm as "thickness tapered to half" (C = 1.09) when tip/root is within this band; otherwise constant (C = 2/3, conservative). */
  taperBand: [0.45, 0.55] as [number, number],
  /** Strain ratio at which lengthen-first and taper advice is added. */
  adviseAtRatio: 0.8,
  /** Wall variation limit for im.uniform-wall (plan: about 25%). */
  uniformWall: 0.25,
  /** Matching tolerance for a tap-drill hole, mm. */
  tapDrillTol: 0.05,
  /** Edge-distance check uses the part bounding box, so it can only miss, never invent, a close edge. */
  edgeFactor: 2,
};

const fmt = (v: number, d = 2) => (Number.isFinite(v) ? Number(v.toFixed(d)).toString() : "infinite");
const pct = (v: number) => `${fmt(v * 100, 2)}%`;

function finding(ruleId: string, featureId: string | null, f: Omit<Finding, "id" | "ruleId" | "source" | "featureId">): Finding {
  const rule = seedRule(ruleId);
  return { id: `${ruleId}:${featureId ?? "part"}`, featureId, ruleId, source: rule?.source ?? null, ...f };
}

/** Section used for the snap-fit formula, from the measured root and tip thickness. */
export function sectionOf(c: CantileverFeature): Section {
  const r = c.thicknessTip / c.thicknessRoot;
  return r >= RULE_SETTINGS.taperBand[0] && r <= RULE_SETTINGS.taperBand[1] ? "taper-thickness" : "constant";
}

export function snapFindings(c: CantileverFeature, mat: Material, proc: Process | undefined, mating: ReviewContext["matingMaterial"]): Finding[] {
  const out: Finding[] = [];
  const section = sectionOf(c);
  const C = SECTION_C[section];
  const t = c.thicknessRoot;
  const L = c.length;
  const mu = mating === "steel" ? friction(mat, "steel") : friction(mat, mating ? getMaterial(mating) ?? null : null);
  const permissible = { single: permissibleStrain(mat, "single"), repeated: permissibleStrain(mat, "repeated") };

  if (c.hook) {
    const s = analyzeSnap({
      L,
      b: c.width,
      t,
      y: c.hook.height,
      E: mat.E,
      mu,
      section,
      leadAngleDeg: c.hook.leadAngleDeg,
      returnAngleDeg: c.hook.returnAngleDeg,
      permissible,
      rootRadius: c.rootRadius,
    });
    const ratio = s.strainRatio!;
    const yMax = (s.permissibleStrain! * C * L * L) / t;
    const values: Record<string, number> = {
      strain: s.strain,
      permissibleStrain: s.permissibleStrain!,
      strainRatio: ratio,
      deflectionForce: s.P,
      length: L,
      width: c.width,
      thickness: t,
      deflection: c.hook.height,
      minLength: s.minLength!,
      maxThickness: s.maxThickness!,
      maxDeflection: yMax,
      E: mat.E,
      mu,
    };
    if (s.W != null) values.matingForce = s.W;
    if (s.retention != null) values.retentionForce = s.retention;
    const useText = s.use === "repeated" ? `${pct(s.permissibleStrain!)} permissible for repeated use (releasable or unknown return angle)` : `${pct(s.permissibleStrain!)} permissible for a single, permanent assembly`;
    const core = `Root strain ${pct(s.strain)} at ${fmt(c.hook.height)} mm hook deflection (L ${fmt(L)} mm, t ${fmt(t)} mm, ${section === "constant" ? "constant section" : "thickness tapered to half"}) against ${useText} for ${mat.name}: ratio ${fmt(ratio)}.`;
    const fix = `Lengthen to >= ${fmt(s.minLength!, 1)} mm, or thin the root to <= ${fmt(s.maxThickness!, 2)} mm, or cut the hook to <= ${fmt(yMax, 2)} mm.`;
    if (s.verdict === "over-strained")
      out.push(finding("snap.strain", c.id, { severity: "error", title: "Snap tab over-strained", detail: `${core} It will crack or set on assembly.`, values, fix }));
    else if (s.verdict === "marginal")
      out.push(finding("snap.strain", c.id, { severity: "warn", title: "Snap tab strain marginal", detail: `${core} Within 20% of the limit.`, values, fix }));
    else
      out.push(finding("snap.strain", c.id, { severity: "info", title: "Snap tab strain within limit", detail: core, values, fix: "None needed." }));

    if (ratio >= RULE_SETTINGS.adviseAtRatio) {
      out.push(
        finding("snap.lengthen-first", c.id, {
          severity: "info",
          title: "Lengthen before thinning",
          detail: `Strain falls with 1/L^2 but force with t^3: lengthening to ${fmt(s.minLength!, 1)} mm meets the limit without making the tab weaker.`,
          values: { minLength: s.minLength!, length: L },
          fix: `Lengthen the arm to >= ${fmt(s.minLength!, 1)} mm (the root can move into the wall with a U-slot).`,
        }),
      );
      if (section === "constant") {
        const tapered = (t * c.hook.height) / (SECTION_C["taper-thickness"] * L * L);
        out.push(
          finding("snap.taper", c.id, {
            severity: "info",
            title: "Taper the arm",
            detail: `Tapering the thickness to half at the tip would cut the root strain to ${pct(tapered)} (ratio ${fmt(tapered / s.permissibleStrain!)}).`,
            values: { taperedStrain: tapered, taperedRatio: tapered / s.permissibleStrain! },
            fix: `Taper from ${fmt(t)} mm at the root to ${fmt(t / 2)} mm at the hook.`,
          }),
        );
      }
    }
    if (s.W != null && s.W > 40)
      out.push(
        finding("snap.mating-force", c.id, {
          severity: "info",
          title: "High mating force",
          detail: `Push-on force about ${fmt(s.W, 1)} N (deflection force ${fmt(s.P, 1)} N, mu ${mu}, lead ${fmt(c.hook.leadAngleDeg!, 1)} deg); finger assembly is comfortable under roughly 40 N.`,
          values: { matingForce: s.W, deflectionForce: s.P },
          fix: "Lower the lead angle toward 25-35 deg, lengthen or thin the arm.",
        }),
      );
    if (c.hook.leadAngleDeg != null && c.hook.leadAngleDeg > 45)
      out.push(
        finding("snap.lead-angle", c.id, {
          severity: "warn",
          title: "Steep lead-in angle",
          detail: `Lead angle ${fmt(c.hook.leadAngleDeg, 1)} deg; mating force rises steeply above about 45 deg${s.W != null ? ` (now ${fmt(s.W, 1)} N)` : ""}.`,
          values: { leadAngleDeg: c.hook.leadAngleDeg, ...(s.W != null ? { matingForce: s.W } : {}) },
          fix: "Use a 25-35 deg lead-in.",
        }),
      );
    if (c.hook.returnAngleDeg != null) {
      const ra = c.hook.returnAngleDeg;
      const kind = s.selfLocking ? (ra >= 90 ? "permanent (90 deg return)" : `self-locking (tan ${fmt(ra, 1)} deg >= 1/mu = ${fmt(1 / mu)})`) : "releasable";
      out.push(
        finding("snap.return-angle", c.id, {
          severity: "info",
          title: s.selfLocking ? "Permanent snap" : "Releasable snap",
          detail: `Return angle ${fmt(ra, 1)} deg: ${kind}; retention force ${s.retention === Infinity ? "unlimited until the hook or arm fails" : `${fmt(s.retention!, 1)} N`}.`,
          values: { returnAngleDeg: ra, ...(Number.isFinite(s.retention!) ? { retentionForce: s.retention! } : {}) },
          fix: s.selfLocking ? "Use a 35-45 deg return if it must come apart." : "Steepen the return angle if it must hold harder.",
        }),
      );
    }
  } else {
    const eps = permissibleStrain(mat, "repeated");
    const yMax = (eps * C * L * L) / t;
    out.push(
      finding("snap.strain", c.id, {
        severity: "info",
        title: "Cantilever without a hook",
        detail: `No hook found, so the assembly deflection is unknown. At ${pct(eps)} (repeated use, ${mat.name}) this arm can deflect at most ${fmt(yMax, 2)} mm at ${fmt(L)} mm.`,
        values: { maxDeflection: yMax, permissibleStrain: eps, length: L, thickness: t },
        fix: `Keep the working deflection under ${fmt(yMax, 2)} mm.`,
      }),
    );
  }

  // Root fillet: only where the arm meets thicker material (a protruding arm); a U-slot tab of wall thickness has no step.
  if (!c.inWall) {
    const r = c.rootRadius ?? 0;
    if (r / t < 0.25) {
      const kt = r > 0 ? rootKt(r, t) : null;
      out.push(
        finding("snap.root-radius", c.id, {
          severity: "warn",
          title: r > 0 ? "Small root fillet" : "Sharp root",
          detail: `Root radius ${fmt(r, 2)} mm is r/t = ${fmt(r / t, 2)} (below 0.25)${kt ? `; stress concentration about Kt ${fmt(kt, 2)} (approximate)` : ", a stress raiser"}.`,
          values: { rootRadius: r, rOverT: r / t, ...(kt ? { Kt: kt } : {}) },
          fix: `Fillet the root with r >= ${fmt(0.5 * t, 2)} mm (0.5 t).`,
        }),
      );
    }
  }
  if (L / t < 5)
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
        severity: "warn",
        title: "Print the arm along its length",
        detail: `Layers must run along the arm (axis ${c.axis.map((v) => fmt(v, 2)).join(", ")}); across layers strength is 40-70% of in-plane and failure is brittle.`,
        values: {},
        fix: "Orient the part so the arm lies flat on the bed, or along the print plane.",
      }),
    );
  if (proc?.id === "im" && c.hook)
    out.push(
      finding("snap.im-undercut", c.id, {
        severity: "info",
        title: "Hook is an undercut",
        detail: "A moulded hook needs a pass-through window in the wall under it, or a side action in the tool.",
        values: {},
        fix: "Add a window under the hook in the line of draw.",
      }),
    );
  return out;
}

export function wallFindings(walls: ThinWallFeature[], mat: Material, proc: Process | undefined): Finding[] {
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
  if (proc.id === "im" && walls.length > 1) {
    // Nominal wall: area-weighted median.
    const sorted = walls.slice().sort((a, b) => a.thickness - b.thickness);
    const total = sorted.reduce((a, w) => a + w.area, 0);
    let acc = 0;
    const nominal = sorted.find((w) => (acc += w.area) >= total / 2)!.thickness;
    for (const w of walls) {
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
              detail: `${clear.screw.size} hole centre is ${fmt(edge)} mm from the edge; keep at least 2 d = ${fmt(need)} mm.`,
              values: { edgeDistance: edge, required: need },
              fix: `Move the hole in to >= ${fmt(need)} mm from the edge.`,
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
            detail: `${tapped.size} tapped hole ${fmt(h.depth)} mm deep; ${mat.name} needs about ${factor} x d = ${fmt(need)} mm of engagement.`,
            values: { depth: h.depth, required: need },
            fix: `Deepen to >= ${fmt(need)} mm, or use an insert.`,
          }),
        );
    }
  }
  return out;
}

/** All deterministic findings for a part. */
export function reviewPart(pf: PartFeatures, ctx: ReviewContext): Finding[] {
  const mat = getMaterial(ctx.material);
  if (!mat) throw new Error(`unknown material "${ctx.material}"`);
  const proc = getProcess(ctx.process);
  const out: Finding[] = [];
  for (const f of pf.features) if (f.type === "cantilever") out.push(...snapFindings(f, mat, proc, ctx.matingMaterial));
  out.push(...wallFindings(pf.features.filter((f): f is ThinWallFeature => f.type === "thin-wall"), mat, proc));
  out.push(...holeFindings(pf.features.filter((f): f is HoleFeature => f.type === "hole"), pf, mat, proc));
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
