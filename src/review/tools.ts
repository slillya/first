// Tools Claude uses in a design review. Like src/ai/tools.ts this file holds
// only the input schemas and descriptions, shared by the server (which turns
// them into JSON Schema) and the browser (which validates and runs each call,
// see runner.ts). Nothing here reads the part: the browser supplies it.
import { z } from "zod";

const mm = z.number().finite().positive();

export const ReviewFindingInput = z.object({
  severity: z.enum(["error", "warn", "info"]).describe("error: will fail or cannot be made; warn: likely trouble; info: worth knowing"),
  featureId: z.string().nullable().describe("id of the recognised feature it concerns, from get_features, or null for a whole-part finding"),
  title: z.string().min(3).max(80).describe("Short headline, e.g. \"Hook may snap off at first assembly\""),
  detail: z.string().min(3).max(500).describe("One or two sentences, with numbers that came from a tool result"),
  values: z.record(z.string(), z.number().finite()).describe("The numbers behind it, named, e.g. { strain: 0.031 }. Empty object if none."),
  fix: z.string().min(3).max(400).describe("A concrete change, with the number it should reach"),
  ruleId: z.string().nullable().describe("Rule id returned by search_knowledge or present in an existing finding; otherwise null"),
  source: z.string().nullable().describe("Source id of that rule; otherwise null"),
});

export const ReviewToolInputs = {
  get_features: z.object({}),
  check_snap_fit: z.object({
    length: mm.describe("Cantilever length L from root to hook crest, mm"),
    rootThickness: mm.describe("Thickness t at the root, mm"),
    width: mm.describe("Width b, mm"),
    deflection: mm.describe("Deflection y during assembly (the hook height), mm"),
    profile: z
      .enum(["constant", "taper-thickness", "taper-width"])
      .optional()
      .describe("Section: constant, thickness tapered to half at the tip (taper-thickness), or width tapered to a quarter (taper-width). Default constant."),
    material: z.string().optional().describe("Material id or name; supplies modulus, permissible strain and friction unless given explicitly"),
    modulus: z.number().finite().positive().optional().describe("Young's modulus E in MPa, overrides the material"),
    permissibleStrain: z.number().finite().positive().max(1).optional().describe("Permissible strain as a fraction (0.02 = 2%), overrides the material"),
    friction: z.number().finite().min(0).optional().describe("Friction coefficient mu, overrides the material's value"),
    leadAngleDeg: z.number().finite().min(0).max(90).optional().describe("Lead-in angle from the beam axis, degrees (gives the push-on force)"),
    returnAngleDeg: z.number().finite().min(0).max(90).optional().describe("Return face angle from the beam axis, degrees (90 is a permanent catch; gives the pull-off force)"),
    rootRadius: z.number().finite().min(0).optional().describe("Fillet radius at the root, mm"),
    use: z.enum(["single", "repeated"]).optional().describe("Force the permissible strain for one assembly or for repeated assembly. Default: from the return angle."),
  }),
  check_fit: z.object({
    size: z.number().finite().positive().max(500).describe("Nominal diameter, mm"),
    hole: z.string().optional().describe("Hole tolerance class, e.g. H7"),
    shaft: z.string().optional().describe("Shaft tolerance class, e.g. g6"),
    clearanceMm: z.number().finite().optional().describe("Wanted diametral clearance in mm (negative for interference), instead of hole and shaft"),
  }),
  lookup_material: z.object({ query: z.string().min(1).describe("Material id, name or alias, e.g. abs, PA12, 6061") }),
  lookup_process: z.object({ id: z.string().min(1).describe("Process id, e.g. fdm, im, cnc") }),
  search_knowledge: z.object({
    query: z.string().min(2).describe("What to look for, in plain words, e.g. \"snap hook strain limit\""),
    feature: z.string().optional().describe("Restrict to a feature type: cantilever, hole, shaft, thin-wall, boss, coaxial-pair, rib, inside-corner, void; or an analysis: draft, undercut, overhang"),
    family: z.string().optional().describe("Restrict to a material family: amorphous, semicrystalline, semicrystalline-filled, metal"),
    process: z.string().optional().describe("Restrict to a process id"),
    limit: z.number().int().min(1).max(10).optional().describe("How many rules to return. Default 5."),
  }),
  report_findings: z.object({
    findings: z.array(ReviewFindingInput).min(1).max(12).describe("New findings to show the user. Do not repeat the automatic findings."),
  }),
};

export type ReviewToolName = keyof typeof ReviewToolInputs;

export const REVIEW_TOOL_DESCRIPTIONS: Record<ReviewToolName, string> = {
  get_features:
    "Returns what the app measured on the part: bounding box, minimum and median wall thickness, and every recognised feature with its dimensions in mm and degrees: holes, shafts (pins), snap arms, thin walls, bosses, coaxial pin-in-hole pairs (with their clearance), ribs, inside corners and voids. It also carries the draft, undercut and overhang analyses when they apply to the process, each against a mould pull or print build direction. Long lists are cut to the worst cases (sharpest corners, thinnest ribs, largest voids, least draft) and `leftOut` counts what was dropped. Also returns the chosen material, process, the user's stated use case and the automatic findings already shown. Call this first.",
  check_snap_fit:
    "Cantilever snap-fit calculation: root strain, deflection force, push-on and pull-off force, permissible strain and verdict, shortest length and thickest root that would pass. Use it for any number about a snap arm instead of computing it yourself.",
  check_fit:
    "ISO 286 limits and fits for a nominal size: either a hole and shaft class (H7, g6) or a wanted diametral clearance. Returns the size limits, clearance range in micrometres, fit type, and the nearest preferred fits.",
  lookup_material: "Properties of a material (modulus, yield, permissible snap strain, friction, temperature limit, notes). Returns the available ids if the name is not found.",
  lookup_process: "Limits of a manufacturing process (tolerance, minimum wall, minimum hole, clearances, draft, notes). Returns the available ids if the id is not found.",
  search_knowledge:
    "Search the design-rule library. Returns matching rules with id, title, statement, severity and source. The feature filter takes any recognised feature type (including boss, rib, inside-corner, void, coaxial-pair) or draft, undercut, overhang. Cite a rule or source only by an id this returns.",
  report_findings:
    "Add your findings to the list the user sees, marked as coming from you. Validated; call once with everything you want to add. Do not use it to repeat what the automatic review already found.",
};
