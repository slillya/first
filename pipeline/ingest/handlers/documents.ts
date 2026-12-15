// documents: HTML, PDF, plain text and Markdown become a document and chunks.
// The document id is derived from the source and the sha256, so the same download
// always replaces itself. License, source and URL come from the manifest entry.
import { copyFile, mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";
import { safeJoin } from "../../collect/store";
import { ingestDocument } from "../../ingest-docs";
import type { ManifestEntry } from "../../collect/types";
import type { IngestContext, IngestHandler } from "../types";
import { httpUrl, metaKind, pathExt } from "../util";

/** Entries that are API responses or index pages, which other handlers (or none) deal with. */
const API_KINDS = new Set([
  "repo", "tree", "tree-top", "commits", "commit", "issues", "category", "article", "questions", "answers", "ntrs-search",
  "cpsc-recalls", "nhtsa-recalls", "nhtsa-complaints", "zenodo-search", "clone", "model",
]);

type DocExt = "pdf" | "html" | "md" | "txt";

/** The extension the text extractor understands for this entry, or null when it is not a document. */
export function documentExt(e: ManifestEntry): DocExt | null {
  if (API_KINDS.has(metaKind(e))) return null;
  const ct = e.contentType.toLowerCase();
  const ext = pathExt(e.path);
  if (ct.includes("pdf") || ext === "pdf") return "pdf";
  if (ct.includes("html") || ["html", "htm", "xhtml"].includes(ext)) return "html";
  if (ct.includes("markdown") || ["md", "markdown"].includes(ext)) return "md";
  if (ct.startsWith("text/plain") || ext === "txt") return "txt";
  return null;
}

export const documentId = (e: ManifestEntry): string => `${e.source}:${e.sha256.slice(0, 16)}`;

export const documentsHandler: IngestHandler = {
  id: "documents",
  version: 1,
  matches: (e) => documentExt(e) !== null,
  async ingest(ctx: IngestContext, e: ManifestEntry) {
    const ext = documentExt(e)!;
    // ingestDocument reads a file and picks the extractor from its extension, so a file stored
    // under another extension (for example .bin from a generic content type) is copied first.
    let file = await safeJoin(ctx.root, e.path);
    if (pathExt(file) !== ext && !(ext === "html" && ["htm", "xhtml"].includes(pathExt(file)))) {
      const dir = await ctx.tmpDir();
      await mkdir(dir, { recursive: true });
      // A fresh directory and a fixed name: nothing from the manifest takes part in the path.
      file = path.join(await mkdtemp(path.join(dir, "doc-")), `copy.${ext}`);
      await copyFile(await safeJoin(ctx.root, e.path), file);
    }
    const sourceId = await ctx.ensureSource(e.source);
    const r = await ingestDocument(ctx.kb, {
      file,
      title: e.title?.trim() || titleFromUrl(e.url),
      license: e.license,
      id: documentId(e),
      sourceId,
      uri: httpUrl(e.url),
      extractRules: ctx.extractRules,
    });
    ctx.track("documents", documentId(e));
    if (!r.chunks) return { counts: { documents: 1, chunks: 0, candidates: r.candidates }, detail: "no text could be extracted" };
    return { counts: { documents: 1, chunks: r.chunks, candidates: r.candidates } };
  },
};

function titleFromUrl(url: string): string {
  try {
    const u = new URL(url);
    return decodeURIComponent(path.basename(u.pathname) || u.hostname);
  } catch {
    return url;
  }
}
