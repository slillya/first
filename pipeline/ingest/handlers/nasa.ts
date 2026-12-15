// nasa: NASA Technical Reports Server search responses. One document per record,
// from its abstract. The license carries the record's own copyright determination:
// records NTRS marks as public and not copyrighted are public domain (US-Government-Work),
// all others keep NTRS's determination and fall into the restricted class.
// The report PDFs the connector downloaded go through the documents handler.
import { parseNtrsSearch, ntrsFetchable } from "../../collect/sources/nasa";
import type { ManifestEntry } from "../../collect/types";
import type { Counts, IngestContext, IngestHandler } from "../types";
import { isJson, metaKind, parseJsonBody, pick, putMarkdown, textOf } from "../util";

export function recordLicense(h: { distribution: string; copyright: string }, ntrsFetchableFlag: boolean): string {
  if (ntrsFetchableFlag) return "US-Government-Work";
  const c = h.copyright.trim();
  return `NTRS-copyright: ${c || "undetermined"}${h.distribution ? ` (distribution ${h.distribution})` : ""}`;
}

export const nasaHandler: IngestHandler = {
  id: "nasa",
  version: 1,
  matches: (e) => isJson(e) && metaKind(e) === "ntrs-search",
  async ingest(ctx: IngestContext, e: ManifestEntry, body: Buffer) {
    const json = parseJsonBody(body);
    const raw = (json as { results?: unknown[] } | null)?.results ?? [];
    const hits = parseNtrsSearch(json);
    const origin = new URL(e.url).origin;
    const counts: Counts = {};
    let noAbstract = 0;
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const abstract = textOf(pick(raw[i], "abstract"));
      if (!abstract) {
        noAbstract++;
        continue;
      }
      const license = recordLicense(h, ntrsFetchable(h));
      const date = textOf(pick(raw[i], "distributionDate", "submittedDate", "created"));
      const md = [`# ${h.title}`, `NTRS record ${h.id}${date ? `, ${date.slice(0, 10)}` : ""}. Copyright determination: ${h.copyright || "none given"}.`, `## Abstract\n\n${abstract}`].join("\n\n");
      const c = await putMarkdown(ctx, e, { id: `ntrs:${h.id}`, title: h.title || `NTRS ${h.id}`, uri: `${origin}/citations/${h.id}`, license }, md);
      for (const [k, v] of Object.entries(c)) counts[k] = (counts[k] ?? 0) + v;
    }
    return { counts, detail: noAbstract ? `${noAbstract} records had no abstract` : undefined };
  },
};
