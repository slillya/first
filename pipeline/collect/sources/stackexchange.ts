// stackexchange: Engineering and 3D Printing Stack Exchange.
// NOT LIVE-TESTED. Written to the Stack Exchange API v2.3 as documented, from
// general knowledge, and never run against the live service. Tested only
// against synthetic fixture responses served from a local test server.
// Flow per site: /search/advanced (accepted answers, sorted by votes, filter
// "withbody") pages, then /questions/{ids}/answers for the same ids.
import type { CollectContext, Connector } from "../types";

export interface StackExchangeConfig {
  apiBase?: string;
}

export interface SEPage {
  ids: number[];
  hasMore: boolean;
  /** Seconds the API asked us to wait before the next call. */
  backoff: number;
}

export function parseQuestionPage(json: unknown): SEPage {
  const j = json as Record<string, any> | null;
  const items = Array.isArray(j?.items) ? j!.items : [];
  return {
    ids: items.map((i: any) => Number(i.question_id)).filter((n: number) => Number.isFinite(n)),
    hasMore: j?.has_more === true,
    backoff: Math.min(Math.max(Number(j?.backoff ?? 0) || 0, 0), 120), // a hostile value must not stall the run
  };
}

export function createStackExchange(cfg: StackExchangeConfig = {}): Connector {
  const api = cfg.apiBase ?? "https://api.stackexchange.com/2.3";
  return {
    id: "stackexchange",
    description: "Engineering and 3D Printing Stack Exchange: top-voted questions with accepted answers",
    standsInFor: "Expert review and interviews: questions about real designs with voted answers",
    licensePosition: "CC BY-SA (attribution required; per-post license is in the API content_license field)",
    liveTested: false,
    defaultSeeds: [
      { url: "https://engineering.stackexchange.com/", title: "Engineering Stack Exchange", license: "CC-BY-SA-4.0", licenseNote: "Stack Exchange network content license; see per-post content_license", kind: "se-site", query: "engineering", verified: false },
      { url: "https://3dprinting.stackexchange.com/", title: "3D Printing Stack Exchange", license: "CC-BY-SA-4.0", licenseNote: "Stack Exchange network content license; see per-post content_license", kind: "se-site", query: "3dprinting", verified: false },
    ],
    async collect(ctx: CollectContext) {
      const maxPages = Number(ctx.options["max-pages"] ?? 3);
      const pagesize = 50;
      const key = process.env.STACKEXCHANGE_KEY ? `&key=${encodeURIComponent(process.env.STACKEXCHANGE_KEY)}` : "";
      for (const seed of ctx.seeds) {
        const site = seed.query;
        if (!site || !/^[a-z0-9.]+$/.test(site)) {
          ctx.log.warn(`seed ${seed.url} has no valid site name in "query"; skipping`);
          continue;
        }
        const opts = { license: seed.license, licenseNote: seed.licenseNote, accept: "application/json" };
        for (let page = 1; page <= maxPages; page++) {
          const url = `${api}/search/advanced?order=desc&sort=votes&accepted=True&site=${site}&filter=withbody&pagesize=${pagesize}&page=${page}${key}`;
          const out = await ctx.fetch(url, { ...opts, title: `${seed.title} questions page ${page}`, meta: { kind: "questions", site, page } });
          if (!out.body) break;
          let json: unknown;
          try {
            json = JSON.parse(out.body.toString("utf8"));
          } catch {
            ctx.log.warn(`not JSON: ${url}`);
            break;
          }
          const p = parseQuestionPage(json);
          if (p.ids.length) {
            const ids = p.ids.join(";");
            const a = await ctx.fetch(`${api}/questions/${ids}/answers?order=desc&sort=votes&site=${site}&filter=withbody&pagesize=100${key}`, {
              ...opts,
              title: `${seed.title} answers page ${page}`,
              meta: { kind: "answers", site, page, questionIds: p.ids },
            });
            if (a.status === "fetched" && a.body) {
              const back = parseQuestionPage(JSON.parse(a.body.toString("utf8"))).backoff;
              if (back > 0) await ctx.sleep(back * 1000);
            }
          }
          if (p.backoff > 0) await ctx.sleep(p.backoff * 1000);
          if (!p.hasMore) break;
          if (ctx.remaining() === 0 && !ctx.dryRun) return;
        }
      }
    },
  };
}

export const stackexchange = createStackExchange();
