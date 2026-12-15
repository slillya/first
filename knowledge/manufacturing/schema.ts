// Manufacturing process catalog: zod schema.
// Browser-safe: imports nothing from Node.
//
// Honesty rules encoded here:
// - Every number is a Quantity that says whether it was verified against a source that was actually read.
//   Values drafted from general engineering knowledge carry verified: false and confidence "typical".
// - A Quantity may only be verified: true if it names the source it was checked against, with a locator.
// - Sources listed on an entry are references to consult, not claims that a value was copied from them,
//   unless role is "value-source" (which requires a fetched URL and an access date).
//
// Units: lengths mm, coating and roughness in micrometres (um), angles in degrees, temperatures in degC.

import { z } from "zod";

export const FAMILIES = [
  "additive",
  "machining",
  "sheet-cutting",
  "bulk-forming",
  "casting",
  "polymer",
  "composites",
  "joining",
  "finishing-coating",
  "heat-treatment",
] as const;
export const Family = z.enum(FAMILIES);
export type Family = z.infer<typeof Family>;

/**
 * What a process does to a part.
 * shaping: makes a whole part (candidates in selectProcesses). cutting: profiles flat stock (candidates for flat parts).
 * operation: works on features of an existing part (drill, ream, grind). stock: makes semi-finished stock (bar, wire).
 */
export const Kind = z.enum(["shaping", "cutting", "operation", "stock", "joining", "surface", "heat-treatment"]);
export type Kind = z.infer<typeof Kind>;

export const MATERIAL_CLASSES = [
  "thermoplastic",
  "thermoset",
  "elastomer",
  "photopolymer",
  "aluminium",
  "magnesium",
  "zinc",
  "copper-alloy",
  "carbon-steel",
  "alloy-steel",
  "stainless",
  "tool-steel",
  "titanium",
  "nickel-alloy",
  "cast-iron",
  "fibre-composite",
  "ceramic",
  "wood",
] as const;
export const MaterialClass = z.enum(MATERIAL_CLASSES);
export type MaterialClass = z.infer<typeof MaterialClass>;

export const UNITS = ["mm", "um", "%", "deg", "degC", "IT", "parts", "ratio", "HRC", "HV", "kg", "fraction", "MPa", "bar"] as const;
export const Unit = z.enum(UNITS);

export const Confidence = z.enum([
  "typical", // drafted from general engineering knowledge; common shop practice; not checked here
  "checked", // compared by a person against a named source (requires verified: true)
]);

export const VerifiedFrom = z.object({
  sourceId: z.string(),
  locator: z.string().min(1), // table, clause or page
  url: z.string().optional(),
  accessed: z.string().optional(), // ISO date
});

/**
 * A number or a range. Ranges are preferred: min..max is the spread a competent shop
 * achieves, typical is the default to design to.
 */
export const Quantity = z
  .object({
    min: z.number().optional(),
    typical: z.number().optional(),
    max: z.number().optional(),
    unit: Unit,
    verified: z.boolean(),
    confidence: Confidence,
    /** Where the figure came from when not verified, e.g. "src/eng/data/processes.json" or "general knowledge". */
    basis: z.string().optional(),
    verifiedFrom: VerifiedFrom.optional(),
    note: z.string().optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (q.min === undefined && q.max === undefined && q.typical === undefined)
      ctx.addIssue({ code: "custom", message: "quantity has no value" });
    if (q.min !== undefined && q.max !== undefined && q.min > q.max)
      ctx.addIssue({ code: "custom", message: `min ${q.min} > max ${q.max}` });
    if (q.typical !== undefined && q.min !== undefined && q.typical < q.min)
      ctx.addIssue({ code: "custom", message: `typical ${q.typical} < min ${q.min}` });
    if (q.typical !== undefined && q.max !== undefined && q.typical > q.max)
      ctx.addIssue({ code: "custom", message: `typical ${q.typical} > max ${q.max}` });
    if (q.verified && !q.verifiedFrom)
      ctx.addIssue({ code: "custom", message: "verified: true needs verifiedFrom (source and locator actually read)" });
    if (!q.verified && q.confidence !== "typical")
      ctx.addIssue({ code: "custom", message: 'unverified values must have confidence "typical"' });
    if (q.verified && q.confidence !== "checked")
      ctx.addIssue({ code: "custom", message: 'verified values must have confidence "checked"' });
  });
export type Quantity = z.infer<typeof Quantity>;

export const Tolerance = z
  .object({
    /** Default (commercial) linear tolerance: +/- max(plusMinusMin, pctOfSize% x size), mm. Same form as processes.json. */
    plusMinusMin: Quantity,
    pctOfSize: Quantity,
    /** Best +/- a capable shop holds on critical dimensions at extra cost, mm. */
    fine: Quantity.optional(),
    note: z.string().optional(),
  })
  .strict();

export const Capability = z
  .object({
    tolerance: Tolerance.optional(),
    /** ISO 286 IT grade range: min = best, max = routine. */
    itGrade: Quantity.optional(),
    /** Surface roughness Ra, um. */
    roughnessRa: Quantity.optional(),
    minWall: Quantity.optional(),
    recommendedWall: Quantity.optional(),
    minFeature: Quantity.optional(),
    minHole: Quantity.optional(),
    /** Diametral gaps between mating features made by this process, mm (processes.json convention). */
    clearance: z.object({ press: Quantity, snug: Quantity, free: Quantity }).strict().optional(),
    draft: z.object({ min: Quantity, recommended: Quantity }).strict().optional(),
    /** Nominal wall range by material id, mm (min..max). */
    wallRangeByMaterial: z.record(z.string(), Quantity).optional(),
    /** Aspect limits, e.g. holeDepthToDiameter, pocketDepthToToolDiameter, ribHeightToWall. */
    aspect: z.record(z.string(), Quantity).optional(),
    /** Other named limits, e.g. maxOverhang, escapeHole, kerf, bendRadiusToThickness. */
    limits: z.record(z.string(), Quantity).optional(),
    /** Part size: largest overall dimension (mm) and, where relevant, stock thickness or mass. */
    size: z
      .object({
        maxDimension: Quantity.optional(),
        minDimension: Quantity.optional(),
        thickness: Quantity.optional(),
        mass: Quantity.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const CostClass = z.enum(["none", "low", "medium", "high", "very-high"]);
export type CostClass = z.infer<typeof CostClass>;
export const LeadTimeClass = z.enum(["days", "1-2 weeks", "2-6 weeks", "6+ weeks"]);
export type LeadTimeClass = z.infer<typeof LeadTimeClass>;

export const Economics = z
  .object({
    toolingCost: CostClass,
    /** Sensible production quantity, parts. */
    volume: Quantity,
    leadTime: LeadTimeClass,
    costDrivers: z.array(z.string()).min(1),
    /** The class judgements above are drafted from general knowledge unless verified. */
    verified: z.boolean(),
    confidence: Confidence,
  })
  .strict();

export const DesignRule = z
  .object({
    id: z.string().regex(/^[a-z0-9.-]+$/),
    statement: z.string().min(10),
    severity: z.enum(["error", "warn", "info"]),
    verified: z.boolean(),
    confidence: Confidence,
  })
  .strict();

export const Defect = z
  .object({
    name: z.string(),
    cause: z.string(),
    mitigation: z.string(), // the design change that prevents it
  })
  .strict();

/** How a coating or surface process changes dimensions. */
export const Coating = z
  .object({
    dimensionalChange: z.enum(["grows", "removes", "negligible"]),
    /** Coating thickness, or material removed per surface for "removes", um. */
    thickness: Quantity.optional(),
    /** Fraction of the thickness that builds outward from the original surface (1 = all outward). */
    outwardFraction: Quantity.optional(),
    uniformity: z.string(),
    masking: z.string().optional(),
    note: z.string().optional(),
  })
  .strict();

export const HeatTreatment = z
  .object({
    temperature: Quantity,
    hardness: Quantity.optional(),
    caseDepth: Quantity.optional(),
    /** Size change (+ grows): % of size for through treatments, um per surface for case treatments; the unit says which. */
    sizeChange: Quantity.optional(),
    distortion: z.string(),
    grindAllowance: Quantity.optional(),
  })
  .strict();

export const Source = z
  .object({
    id: z.string(),
    title: z.string(),
    publisher: z.string().optional(),
    kind: z.enum(["standard", "handbook", "design-guide", "repo-data"]),
    role: z.enum(["reference-to-consult", "value-source"]),
    locator: z.string().optional(),
    url: z.string().optional(),
    accessed: z.string().optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.role === "value-source" && s.kind !== "repo-data" && (!s.url || !s.accessed))
      ctx.addIssue({ code: "custom", message: "a value-source must give the fetched url and access date" });
  });

export const ProcessEntry = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string(),
    family: Family,
    kind: Kind,
    group: z.string(), // sub-group within the family, e.g. "powder bed fusion"
    description: z.string(),
    /** Matching id in src/eng/data/processes.json; those values must agree. */
    legacyProcessId: z.string().optional(),
    /** Matching key in src/eng/data/iso286.json processGrades. */
    iso286Key: z.string().optional(),
    materials: z
      .object({
        classes: z.array(MaterialClass).min(1),
        /** Material ids commonly used (materials.json ids where they exist). */
        ids: z.array(z.string()).optional(),
        /** When true, only the listed ids work (e.g. SLS powders); classes are informational. */
        restrictToIds: z.boolean().optional(),
        note: z.string().optional(),
      })
      .strict(),
    capability: Capability,
    economics: Economics,
    designRules: z.array(DesignRule).min(1),
    defects: z.array(Defect).min(1),
    /** Process ids from this catalog commonly applied afterwards. */
    secondaryOperations: z.array(z.string()),
    coating: Coating.optional(),
    heatTreatment: HeatTreatment.optional(),
    /** Overall trust in the entry. */
    verified: z.boolean(),
    confidence: Confidence,
    sources: z.array(Source).min(1),
    notes: z.string().optional(),
  })
  .strict()
  .superRefine((e, ctx) => {
    if (["shaping", "cutting", "operation", "stock"].includes(e.kind) && !e.capability.tolerance)
      ctx.addIssue({ code: "custom", message: `${e.id}: ${e.kind} entries need capability.tolerance` });
    if ((e.kind === "shaping" || e.kind === "cutting") && !e.capability.size?.maxDimension)
      ctx.addIssue({ code: "custom", message: `${e.id}: shaping/cutting entries need capability.size.maxDimension` });
    if (e.family === "finishing-coating" && !e.coating)
      ctx.addIssue({ code: "custom", message: `${e.id}: finishing/coating entries need a coating block` });
    if (e.family === "heat-treatment" && !e.heatTreatment)
      ctx.addIssue({ code: "custom", message: `${e.id}: heat-treatment entries need a heatTreatment block` });
    const ruleIds = new Set<string>();
    for (const r of e.designRules) {
      if (ruleIds.has(r.id)) ctx.addIssue({ code: "custom", message: `${e.id}: duplicate rule id ${r.id}` });
      ruleIds.add(r.id);
    }
    if (e.verified && e.confidence !== "checked")
      ctx.addIssue({ code: "custom", message: `${e.id}: verified entry must have confidence "checked"` });
  });
export type ProcessEntry = z.infer<typeof ProcessEntry>;

export const Catalog = z.array(ProcessEntry).superRefine((list, ctx) => {
  const ids = new Set(list.map((e) => e.id));
  if (ids.size !== list.length) ctx.addIssue({ code: "custom", message: "duplicate process ids" });
  for (const e of list)
    for (const s of e.secondaryOperations)
      if (!ids.has(s)) ctx.addIssue({ code: "custom", message: `${e.id}: secondary operation ${s} is not in the catalog` });
});
