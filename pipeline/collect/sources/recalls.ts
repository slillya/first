// recalls: CPSC recall API and NHTSA recalls and complaints API.
// NOT LIVE-TESTED. Written to the documented APIs from general knowledge and
// never run against the live services. Tested only against synthetic fixtures.
// Seeds are complete API URLs (the owner picks products, dates and vehicles).
import type { CollectContext, Connector } from "../types";

export function recallKind(url: string): string {
  const u = new URL(url);
  if (u.hostname.endsWith("saferproducts.gov")) return "cpsc-recalls";
  if (u.hostname === "api.nhtsa.gov") return u.pathname.includes("complaints") ? "nhtsa-complaints" : "nhtsa-recalls";
  return "other";
}

/** Number of records in a response (CPSC: top-level array; NHTSA: results). */
export function countRecords(json: unknown): number {
  if (Array.isArray(json)) return json.length;
  const r = (json as { results?: unknown[] } | null)?.results;
  return Array.isArray(r) ? r.length : 0;
}

export const recalls: Connector = {
  id: "recalls",
  description: "CPSC and NHTSA recall and complaint API responses, one file per seed query",
  standsInFor: "Quality and field failures",
  licensePosition: "US government data, public domain",
  liveTested: false,
  async collect(ctx: CollectContext) {
    for (const seed of ctx.seeds) {
      const out = await ctx.fetch(seed.url, {
        license: seed.license,
        licenseNote: seed.licenseNote ?? seed.note,
        title: seed.title,
        accept: "application/json",
        meta: { kind: recallKind(seed.url), verified: seed.verified },
      });
      if (out.body) {
        try {
          ctx.log.info(`  ${countRecords(JSON.parse(out.body.toString("utf8")))} records`);
        } catch {
          ctx.log.warn(`  response is not JSON: ${seed.url}`);
        }
      }
      if (ctx.remaining() === 0 && !ctx.dryRun) return;
    }
  },
};
