// Runs the review tools in the browser against the measured part. Pure over
import type { z } from "zod";
// the context it is given, so Node tests can drive it without the UI.
import { analyzeSnap, friction, getMaterial, getProcess, MATERIALS, nearestPreferredFit, PREFERRED_FITS, PROCESSES, fit, permissibleStrain, type SnapInput } from "../eng";
import { searchSeedRules, seedRule, seedSource } from "../../knowledge/seed-search";
import { ReviewToolInputs, type ReviewToolName } from "./tools";
import type { Finding, PartFeatures } from "./types";

export interface ReviewToolContext {
  features: PartFeatures | null;
  material: string | null;
  process: string | null;
  useCase: string;
  /** The deterministic findings on screen */
  findings: Finding[];
  /** Findings accepted from report_findings, already tagged and given ids */
  addFindings(f: Finding[]): void;
}

export type ToolOutcome = { content: string; isError?: boolean };

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Numbers to 3 decimals, faceIds dropped (they mean nothing to Claude). */
function rounded(v: unknown): unknown {
  if (typeof v === "number") return r3(v);
  if (Array.isArray(v)) return v.map((x) => rounded(x));
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (k === "faceIds" ? [] : [[k, rounded(x)]])));
  return v;
}

const ok = (v: unknown): ToolOutcome => ({
  content: JSON.stringify(v, (_k, x) => (typeof x === "number" && !Number.isFinite(x) ? (Number.isNaN(x) ? "nan" : x > 0 ? "infinite" : "-infinite") : x)),
});
const fail = (message: string): ToolOutcome => ({ content: message, isError: true });

function snapFit(i: z.infer<typeof ReviewToolInputs.check_snap_fit>): ToolOutcome {
  const mat = i.material ? getMaterial(i.material) : undefined;
  if (i.material && !mat) return fail(`Unknown material "${i.material}". Ids: ${MATERIALS.map((m) => m.id).join(", ")}`);
  const E = i.modulus ?? mat?.E;
  if (E == null) return fail("Give a material or a modulus.");
  const mu = i.friction ?? (mat ? friction(mat) : undefined);
  if (mu == null) return fail("Give a material or a friction coefficient.");
  let permissible: SnapInput["permissible"];
  if (i.permissibleStrain != null) permissible = { single: i.permissibleStrain, repeated: i.permissibleStrain };
  else if (mat) permissible = { single: permissibleStrain(mat, "single"), repeated: permissibleStrain(mat, "repeated") };
  // "use" pins both entries to the chosen kind, so the verdict follows it whatever the return angle.
  if (i.use && mat && i.permissibleStrain == null) {
    const v = permissibleStrain(mat, i.use);
    permissible = { single: v, repeated: v };
  }
  return ok(
    analyzeSnap({
      L: i.length,
      b: i.width,
      t: i.rootThickness,
      y: i.deflection,
      E,
      mu,
      section: i.profile,
      leadAngleDeg: i.leadAngleDeg,
      returnAngleDeg: i.returnAngleDeg,
      permissible,
      rootRadius: i.rootRadius,
    }),
  );
}

function fitLimits(size: number, f: ReturnType<typeof fit>) {
  const mmOf = (um: number) => r3(size + um / 1000);
  return {
    hole: { class: f.hole.cls, min: mmOf(f.hole.lower), max: mmOf(f.hole.upper) },
    shaft: { class: f.shaft.cls, min: mmOf(f.shaft.lower), max: mmOf(f.shaft.upper) },
    clearanceUm: { min: f.minClearance, max: f.maxClearance },
    kind: f.kind,
  };
}

function checkFit(i: z.infer<typeof ReviewToolInputs.check_fit>): ToolOutcome {
  const byClass = i.hole != null && i.shaft != null;
  if (!byClass && i.clearanceMm == null) return fail("Give either hole and shaft classes, or clearanceMm.");
  const f = byClass ? fit(i.size, i.hole!, i.shaft!) : null;
  const wantedUm = f ? (f.minClearance + f.maxClearance) / 2 : i.clearanceMm! * 1000;
  const near = PREFERRED_FITS.map((p) => {
    const x = fit(i.size, p.hole, p.shaft);
    return { name: p.name, use: p.use, ...fitLimits(i.size, x), distance: Math.abs((x.minClearance + x.maxClearance) / 2 - wantedUm) };
  })
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 3)
    .map(({ distance: _d, ...rest }) => rest);
  return ok({
    size: i.size,
    ...(f ? fitLimits(i.size, f) : { wantedClearanceUm: wantedUm, nearest: nearestPreferredFit(i.size, wantedUm).name }),
    nearestPreferredFits: near,
  });
}

/** What get_features returns, and what the first message of a review turn carries. */
export function featuresPayload(ctx: ReviewToolContext) {
  return {
    part: rounded(ctx.features),
    material: ctx.material ? (getMaterial(ctx.material)?.id ?? ctx.material) : null,
    process: ctx.process,
    useCase: ctx.useCase || null,
    automaticFindings: rounded(ctx.findings.map(({ id, severity, featureId, title, detail, values, fix, ruleId, source }) => ({ id, severity, featureId, title, detail, values, fix, ruleId, source }))),
  };
}

export function runReviewTool(name: string, input: unknown, ctx: ReviewToolContext): ToolOutcome {
  if (!(name in ReviewToolInputs)) return fail(`Unknown tool "${name}"`);
  const parsed = ReviewToolInputs[name as ReviewToolName].safeParse(input);
  if (!parsed.success)
    return fail(`Invalid input: ${parsed.error.issues.slice(0, 6).map((x) => `${x.path.join(".") || "(root)"}: ${x.message}`).join("; ")}`);
  try {
    switch (name as ReviewToolName) {
      case "get_features":
        return ok(featuresPayload(ctx));
      case "check_snap_fit":
        return snapFit(parsed.data as z.infer<typeof ReviewToolInputs.check_snap_fit>);
      case "check_fit":
        return checkFit(parsed.data as z.infer<typeof ReviewToolInputs.check_fit>);
      case "lookup_material": {
        const m = getMaterial((parsed.data as { query: string }).query);
        return ok(m ?? { found: false, available: MATERIALS.map((x) => x.id) });
      }
      case "lookup_process": {
        const p = getProcess((parsed.data as { id: string }).id);
        return ok(p ?? { found: false, available: PROCESSES.map((x) => x.id) });
      }
      case "search_knowledge": {
        const q = parsed.data as z.infer<typeof ReviewToolInputs.search_knowledge>;
        const hits = searchSeedRules(q.query, { feature: q.feature, family: q.family, process: q.process }, q.limit ?? 5);
        return ok({
          rules: hits.map((h) => {
            const rule = seedRule(h.id);
            return { id: h.id, title: h.title, statement: h.text, severity: rule?.severity ?? null, sourceId: h.source, sourceTitle: h.source ? (seedSource(h.source)?.title ?? null) : null };
          }),
        });
      }
      case "report_findings": {
        const { findings } = parsed.data as z.infer<typeof ReviewToolInputs.report_findings>;
        const notes: string[] = [];
        const known = new Set((ctx.features?.features ?? []).map((f) => f.id));
        const out: Finding[] = findings.map((f, n) => {
          let { ruleId, source, featureId } = f;
          // A citation Claude could not have got from the library is dropped rather than shown as fact.
          if (ruleId && !seedRule(ruleId) && !ctx.findings.some((x) => x.ruleId === ruleId)) {
            notes.push(`finding ${n + 1}: unknown ruleId "${ruleId}" removed`);
            ruleId = null;
          }
          if (source && !seedSource(source)) {
            notes.push(`finding ${n + 1}: unknown source "${source}" removed`);
            source = null;
          }
          if (featureId && !known.has(featureId)) {
            notes.push(`finding ${n + 1}: no feature "${featureId}", shown as a whole-part finding`);
            featureId = null;
          }
          return { ...f, ruleId, source, featureId, id: `claude:${n + 1}` };
        });
        ctx.addFindings(out);
        return ok({ accepted: out.length, ...(notes.length ? { notes } : {}) });
      }
    }
  } catch (e) {
    return fail(e instanceof Error ? e.message : "The calculation failed");
  }
}
