// wikipedia: articles under manufacturing-process categories, via the MediaWiki API.
// NOT LIVE-TESTED. Written to the documented MediaWiki Action API from general
// knowledge (list=categorymembers, prop=extracts|revisions) and never run
// against the live service. Tested only against synthetic fixtures.
// Seeds are category URLs (https://en.wikipedia.org/wiki/Category:Name). Only
// direct page members are fetched, not subcategories.
// Note: Wikimedia asks automated clients to put contact details in the
// User-Agent; this collector deliberately sends none, so use it gently.
import type { CollectContext, Connector } from "../types";

export interface WikipediaConfig {
  apiBase?: string;
}

export function categoryFromUrl(url: string): string | null {
  try {
    const m = /\/wiki\/(Category:[^?#]+)/.exec(new URL(url).pathname);
    return m ? decodeURIComponent(m[1]).replace(/_/g, " ") : null;
  } catch {
    return null;
  }
}

export function parseCategoryMembers(json: unknown): string[] {
  const m = (json as { query?: { categorymembers?: Array<{ title?: string; ns?: number }> } } | null)?.query?.categorymembers;
  if (!Array.isArray(m)) return [];
  return m.filter((x) => x.ns === 0 && typeof x.title === "string").map((x) => x.title!);
}

export function parseExtract(json: unknown): { title: string; text: string; revid?: number } | null {
  const p = (json as { query?: { pages?: any[] } } | null)?.query?.pages?.[0];
  if (!p || p.missing || typeof p.extract !== "string") return null;
  return { title: String(p.title), text: p.extract, revid: p.revisions?.[0]?.revid };
}

export function createWikipedia(cfg: WikipediaConfig = {}): Connector {
  const api = cfg.apiBase ?? "https://en.wikipedia.org/w/api.php";
  return {
    id: "wikipedia",
    description: "Wikipedia article text under manufacturing-process categories (plain-text extracts with revision ids)",
    standsInFor: "Breadth for the manufacturing catalog; a check on its drafted values",
    licensePosition: "CC BY-SA 4.0; attribute the article and revision",
    liveTested: false,
    async collect(ctx: CollectContext) {
      const perCategory = Number(ctx.options["per-category"] ?? 20);
      for (const seed of ctx.seeds) {
        const cat = categoryFromUrl(seed.url);
        if (!cat) {
          ctx.log.warn(`not a Wikipedia category URL: ${seed.url}`);
          continue;
        }
        const listUrl = `${api}?action=query&list=categorymembers&cmtitle=${encodeURIComponent(cat)}&cmtype=page&cmlimit=${perCategory}&format=json&formatversion=2`;
        const list = await ctx.fetch(listUrl, { license: seed.license, licenseNote: seed.licenseNote, accept: "application/json", title: cat, meta: { kind: "category", category: cat } });
        if (!list.body) continue;
        let titles: string[];
        try {
          titles = parseCategoryMembers(JSON.parse(list.body.toString("utf8"))).slice(0, perCategory);
        } catch {
          ctx.log.warn(`not JSON: ${listUrl}`);
          continue;
        }
        for (const t of titles) {
          const url = `${api}?action=query&prop=extracts|revisions&rvprop=ids|timestamp&explaintext=1&redirects=1&titles=${encodeURIComponent(t)}&format=json&formatversion=2`;
          await ctx.fetch(url, { license: seed.license, licenseNote: `Wikipedia article "${t}", ${seed.licenseNote ?? "CC BY-SA 4.0"}`, accept: "application/json", title: t, meta: { kind: "article", category: cat } });
          if (ctx.remaining() === 0 && !ctx.dryRun) return;
        }
      }
    },
  };
}

export const wikipedia = createWikipedia();
