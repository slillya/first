// nasa: NASA Technical Reports Server (NTRS), plus seed pages for NASA
// technical standards and Lessons Learned.
// NOT LIVE-TESTED. Written to the NTRS public API as remembered from general
// knowledge (GET /api/citations/search, results[].downloads[].links) and never
// run against the live service. Tested only against synthetic fixtures.
// Seeds of kind "ntrs-search" carry the search words in "query"; other seeds
// are fetched as plain pages.
import { walkSeed } from "../walk";
import type { CollectContext, Connector } from "../types";

export interface NasaConfig {
  ntrsBase?: string;
}

export interface NtrsHit {
  id: string;
  title: string;
  /** Candidate document URLs, relative or absolute. */
  files: string[];
  distribution: string;
  copyright: string;
}

export function parseNtrsSearch(json: unknown): NtrsHit[] {
  const results = (json as { results?: unknown[] } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results.map((r: any) => {
    const files: string[] = [];
    for (const d of Array.isArray(r.downloads) ? r.downloads : []) {
      const l = d?.links;
      const link = l?.pdf ?? l?.original ?? (typeof d?.url === "string" ? d.url : undefined);
      if (typeof link === "string") files.push(link);
    }
    return {
      id: String(r.id),
      title: String(r.title ?? ""),
      files,
      distribution: String(r.distribution ?? ""),
      copyright: String(r.copyright?.determination ?? ""),
    };
  });
}

/** Only fetch the document itself when NTRS marks it public and not copyrighted. */
export function ntrsFetchable(h: NtrsHit): boolean {
  return /public/i.test(h.distribution) && /government work|public domain|not protected|public use/i.test(h.copyright) && !/^copyright$/i.test(h.copyright.trim());
}

export function createNasa(cfg: NasaConfig = {}): Connector {
  const base = cfg.ntrsBase ?? "https://ntrs.nasa.gov";
  return {
    id: "nasa",
    description: "NASA Technical Reports Server search results and public documents; NASA standards and lessons-learned seed pages",
    standsInFor: "Standards and handbooks; failure lessons",
    licensePosition: "Mostly US public domain; NTRS copyright determination is recorded per item and non-public or copyrighted items keep metadata only",
    liveTested: false,
    async collect(ctx: CollectContext) {
      const perQuery = Number(ctx.options["per-query"] ?? 5);
      for (const seed of ctx.seeds) {
        if (seed.kind !== "ntrs-search") {
          await walkSeed(ctx, seed);
          continue;
        }
        if (!seed.query) continue;
        const url = `${base}/api/citations/search?q=${encodeURIComponent(seed.query)}&page.size=${perQuery}`;
        const out = await ctx.fetch(url, { license: seed.license, licenseNote: seed.licenseNote, accept: "application/json", title: seed.title, meta: { kind: "ntrs-search", query: seed.query } });
        if (!out.body) continue;
        let json: unknown;
        try {
          json = JSON.parse(out.body.toString("utf8"));
        } catch {
          ctx.log.warn(`not JSON: ${url}`);
          continue;
        }
        for (const hit of parseNtrsSearch(json).slice(0, perQuery)) {
          if (!ntrsFetchable(hit)) {
            ctx.log.info(`metadata only (${hit.distribution || "?"}, ${hit.copyright || "?"}): NTRS ${hit.id}`);
            continue;
          }
          if (hit.files[0]) {
            const doc = new URL(hit.files[0], base).href;
            await ctx.fetch(doc, { license: "US-Government-Work", licenseNote: `NTRS ${hit.id}: ${hit.copyright}`, title: hit.title, meta: { kind: "ntrs-document", ntrsId: hit.id } });
          }
          if (ctx.remaining() === 0 && !ctx.dryRun) return;
        }
      }
    },
  };
}

export const nasa = createNasa();
