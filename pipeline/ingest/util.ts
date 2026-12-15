// Small helpers shared by the handlers.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ChunkInput } from "../../knowledge/store";
import { htmlBlocks, markdownBlocks } from "../extract-text";
import { ingestDocument } from "../ingest-docs";
import type { ManifestEntry } from "../collect/types";
import type { Counts, IngestContext } from "./types";

export const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

/** Kind of item the connector recorded (meta.kind), or "". */
export const metaKind = (e: ManifestEntry): string => (typeof e.meta?.kind === "string" ? e.meta.kind : "");
export const metaStr = (e: ManifestEntry, k: string): string => (typeof e.meta?.[k] === "string" ? (e.meta[k] as string) : "");

export const isJson = (e: ManifestEntry): boolean => /json/i.test(e.contentType) || e.path.toLowerCase().endsWith(".json");

export function parseJsonBody(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new Error("the saved response is not valid JSON");
  }
}

/** Folder (under the data root) where the open-hardware connector puts its clones. Written to match that connector. */
export const CLONE_DIR = "raw/open-hardware/clones";

/** An address worth storing: http or https only (a javascript: or file: address is dropped). */
export function httpUrl(u: unknown): string | null {
  if (typeof u !== "string") return null;
  try {
    const p = new URL(u.trim()).protocol;
    return p === "http:" || p === "https:" ? u.trim() : null;
  } catch {
    return null;
  }
}

export const pathExt = (p: string): string => path.extname(p).toLowerCase().replace(/^\./, "");

/** Sum counts into the first argument. */
export function addCounts(into: Counts, more: Counts): Counts {
  for (const [k, v] of Object.entries(more)) into[k] = (into[k] ?? 0) + v;
  return into;
}

/** Case-insensitive field lookup on a record, for APIs that vary their capitalisation. */
export function pick(o: unknown, ...names: string[]): unknown {
  if (!o || typeof o !== "object") return undefined;
  const rec = o as Record<string, unknown>;
  for (const n of names) {
    if (n in rec && rec[n] != null && rec[n] !== "") return rec[n];
  }
  const lower = new Map(Object.keys(rec).map((k) => [k.toLowerCase(), k]));
  for (const n of names) {
    const k = lower.get(n.toLowerCase());
    if (k && rec[k] != null && rec[k] !== "") return rec[k];
  }
  return undefined;
}

/** Text of a field that may be a string, a number, or a list of strings or {Name} objects. */
export function textOf(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v.replace(/\s+/g, " ").trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join("; ");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return textOf(pick(o, "Name", "name", "Option", "option", "title", "Description", "description") ?? "");
  }
  return "";
}

/** HTML (as Stack Exchange and issue bodies carry it) to plain text. Markup is dropped, never executed. */
export function htmlToText(html: string): string {
  return htmlBlocks(html).map((b) => b.text).join("\n\n").trim();
}

/** Wikipedia plain-text extracts mark sections as "== Name ==": turn them into Markdown headings. */
export function wikiToMarkdown(text: string): string {
  return text.replace(/^\s*(={2,6})\s*(.*?)\s*\1\s*$/gm, (_m, eq: string, t: string) => `${"#".repeat(Math.min(6, eq.length))} ${t}`);
}

/** Store a document made of ready chunks (no chunker). Replaces an older document with the same id. */
export async function putDocument(
  ctx: IngestContext,
  entry: ManifestEntry,
  doc: { id: string; title: string; uri?: string | null; license?: string },
  chunks: ChunkInput[],
): Promise<Counts> {
  const sourceId = await ctx.ensureSource(entry.source);
  await ctx.kb.addDocument({ id: doc.id, title: doc.title, uri: httpUrl(doc.uri ?? entry.url), sourceId, license: doc.license ?? entry.license, sha256: entry.sha256 }, chunks);
  ctx.track("documents", doc.id);
  return { documents: 1, chunks: chunks.length };
}

/** Store Markdown text through the shared document pipeline (chunking, and candidate rules when asked). */
export async function putMarkdown(
  ctx: IngestContext,
  entry: ManifestEntry,
  doc: { id: string; title: string; uri?: string | null; license?: string },
  markdown: string,
): Promise<Counts> {
  const dir = await ctx.tmpDir();
  const file = path.join(dir, `${slug(doc.id) || "doc"}-${Math.random().toString(36).slice(2, 8)}.md`);
  await mkdir(dir, { recursive: true });
  await writeFile(file, markdown);
  const sourceId = await ctx.ensureSource(entry.source);
  const r = await ingestDocument(ctx.kb, { file, title: doc.title, license: doc.license ?? entry.license, id: doc.id, sourceId, uri: httpUrl(doc.uri ?? entry.url), extractRules: ctx.extractRules });
  ctx.track("documents", doc.id);
  return { documents: 1, chunks: r.chunks, candidates: r.candidates };
}

export { markdownBlocks };
