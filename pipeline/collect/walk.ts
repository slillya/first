// Seed walker shared by connectors whose source is "an editable list of pages".
// Fetches each seed; if the seed has `follow`, also fetches matching same-host
// links found on the page (one level only).
import { extractLinks } from "./html";
import type { CollectContext, Seed } from "./types";

export function isHtml(contentType: string | undefined): boolean {
  return !!contentType && /html/i.test(contentType);
}

export async function walkSeed(ctx: CollectContext, seed: Seed): Promise<void> {
  const out = await ctx.fetch(seed.url, {
    license: seed.license,
    licenseNote: seed.licenseNote ?? seed.note,
    title: seed.title,
    meta: { seed: true, verified: seed.verified },
  });
  if (!seed.follow || !out.body || !isHtml(out.contentType)) return;
  let re: RegExp;
  try {
    re = new RegExp(seed.follow.pattern);
  } catch {
    ctx.log.warn(`bad follow pattern in seed ${seed.url}`);
    return;
  }
  const host = new URL(seed.url).host;
  const links = extractLinks(out.body.toString("utf8"), seed.url)
    .filter((l) => new URL(l).host === host && l !== seed.url && re.test(l))
    .slice(0, seed.follow.max ?? 10);
  for (const link of links) {
    const r = await ctx.fetch(link, {
      license: seed.license,
      licenseNote: seed.licenseNote ?? seed.note,
      meta: { parent: seed.url },
    });
    if (r.status === "limit") return;
  }
}

export async function walkSeeds(ctx: CollectContext): Promise<void> {
  for (const seed of ctx.seeds) {
    await walkSeed(ctx, seed);
    if (ctx.remaining() === 0 && !ctx.dryRun) return;
  }
}
