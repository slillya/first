import { z } from "zod";
import spec from "./spec.json";
import { knownUnits } from "./units";

export const SUBTOPIC_IDS: string[] = spec.sections.flatMap((s) => s.subtopics.map((t) => t.id));

const unit = z.string().refine((u) => knownUnits().includes(u), { message: "unknown unit" });

/** Hosts a published key may cite. A published key names a source that can be fetched: an https URL on one of these hosts. */
export const PUBLISHED_HOSTS: string[] = ["ocw.mit.edu"];
const isHttp = (u: string) => /^https?:\/\//i.test(u.trim());
/** The host of an https URL, or null when it is not one. */
export function httpsHost(u: string): string | null {
  try {
    const url = new URL(u.trim());
    return url.protocol === "https:" && !url.username && !url.password ? url.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

export const SourceSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  url: z.string().min(1),
  license: z.string().min(1),
  locator: z.string().min(1),
});

/** A given is a number with a unit, or a text label (a tolerance class, a section name) with unit "1". */
export const GivenSchema = z.object({
  value: z.union([z.number(), z.string()]),
  unit,
});

export const AskSchema = z.object({
  quantity: z.string().min(1),
  unit,
  answer: z.number(),
  /** Relative tolerance on the key. */
  tolerance: z.number().positive().default(0.02),
});

/** A value in a solver argument map: a given's name, a number or boolean, or {literal}. A string that is not a given's name is a text literal. */
const ArgValue = z.union([z.string(), z.number(), z.boolean(), z.object({ literal: z.union([z.string(), z.number(), z.boolean()]) })]);

/** Which field of the solver result answers an ask: a dotted path, optionally with the unit the function reports in. */
const PickValue = z.union([z.string(), z.object({ path: z.string(), unit })]);

export const SolverSchema = z.object({
  /** Name of an exported src/eng function or of a solver registered in benchmark/solvers.ts. */
  fn: z.string().min(1),
  args: z.record(z.string(), ArgValue).default({}),
  pick: z.record(z.string(), PickValue),
});

export const ProblemSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/, "lower-case id with letters, digits, . _ -"),
    topic: z.string().refine((t) => SUBTOPIC_IDS.includes(t), { message: "topic is not a sub-topic id in spec.json" }),
    source: SourceSchema,
    statement: z.string().min(1),
    givens: z.record(z.string(), GivenSchema),
    asks: z.array(AskSchema).min(1),
    solver: SolverSchema.optional(),
    /** Stated, never assumed. published: answer read from a fetched, cited source (an https URL on a listed host and a locator); plan-reference: value quoted in the build plan, source not fetched; original: problem and answer both ours. The last two carry no URL they were not read from. */
    keyOrigin: z.enum(["published", "plan-reference", "original"]),
    keySuspect: z.object({ reason: z.string().min(1) }).optional(),
    notes: z.string().optional(),
  })
  .superRefine((p, ctx) => {
    const qs = p.asks.map((a) => a.quantity);
    if (new Set(qs).size !== qs.length) ctx.addIssue({ code: "custom", message: "ask quantities must be unique" });
    // a private problem (a book you own, never committed) is exempt from the source rules below
    if (p.source.license.trim().toLowerCase() !== "private") {
      if (p.keyOrigin === "published") {
        const host = httpsHost(p.source.url);
        if (host === null || !PUBLISHED_HOSTS.includes(host)) ctx.addIssue({ code: "custom", path: ["source", "url"], message: `a published key must cite an https URL on one of ${PUBLISHED_HOSTS.join(", ")}; "${p.source.url}" is not one` });
        if (p.source.locator.trim().length < 3) ctx.addIssue({ code: "custom", path: ["source", "locator"], message: "a published key must give a locator (a problem number, a page) that finds the answer in the source" });
      } else if (isHttp(p.source.url)) ctx.addIssue({ code: "custom", path: ["source", "url"], message: `a ${p.keyOrigin} key must not carry a URL it was not read from (use "none")` });
    }
    if (p.solver) for (const q of qs) if (!(q in p.solver.pick)) ctx.addIssue({ code: "custom", message: `solver.pick has no entry for "${q}"` });
  });

export type Problem = z.infer<typeof ProblemSchema>;
export type ProblemInput = z.input<typeof ProblemSchema>;
export type Ask = z.infer<typeof AskSchema>;
