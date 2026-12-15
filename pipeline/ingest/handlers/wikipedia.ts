// wikipedia: one document per article, from the plain-text extract of a MediaWiki
// API response. The document URL is the page at its revision (oldid), which is
// the attribution CC BY-SA asks for. A newer revision of the same article replaces the older one.
import { parseExtract } from "../../collect/sources/wikipedia";
import { createHash } from "node:crypto";
import type { ManifestEntry } from "../../collect/types";
import type { IngestContext, IngestHandler } from "../types";
import { isJson, metaKind, parseJsonBody, putMarkdown, slug, wikiToMarkdown } from "../util";

export function articleUrl(apiUrl: string, title: string, revid?: number): string {
  const u = new URL(apiUrl);
  const page = `${u.origin}/wiki/${encodeURIComponent(title.replace(/ /g, "_")).replace(/%2F/g, "/")}`;
  return revid ? `${page}?oldid=${revid}` : page;
}

export const wikipediaHandler: IngestHandler = {
  id: "wikipedia",
  version: 2,
  matches: (e) => isJson(e) && ["article", "category"].includes(metaKind(e)),
  async ingest(ctx: IngestContext, e: ManifestEntry, body: Buffer) {
    if (metaKind(e) === "category") return { counts: {}, status: "skipped", detail: "category listing: index data only" };
    const a = parseExtract(parseJsonBody(body));
    if (!a) return { counts: {}, status: "skipped", detail: "the page is missing or has no extract" };
    if (!a.text.trim()) return { counts: {}, status: "skipped", detail: "empty extract" };
    const uri = articleUrl(e.url, a.title, a.revid);
    const counts = await putMarkdown(
      ctx,
      e,
      { id: `wikipedia:${slug(a.title)}-${createHash("sha256").update(a.title).digest("hex").slice(0, 8)}`, title: `${a.title} (Wikipedia${a.revid ? `, revision ${a.revid}` : ""})`, uri },
      `# ${a.title}\n\n${wikiToMarkdown(a.text)}`,
    );
    return { counts };
  },
};
