// Document ingestion CLI.
//   npm run kb:ingest -- <file> --title <t> --license <l> [--source-id <id>] [--uri <url>] [--id <docId>] [--db <path>] [--extract-rules [--model <m>]]
// Reads .md, .txt, .html or .pdf, chunks it and stores it. --license is required (provenance is mandatory).
// Re-ingesting the same document id replaces its chunks. Candidate rules are stored as "candidate", never trusted.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { DEFAULT_DB, openLocalStore } from "../knowledge/node";
import type { KnowledgeStore } from "../knowledge/store";
import { type Chunk, chunkBlocks } from "./chunk";
import { extractBlocks, kindOf } from "./extract-text";
import { anthropicClient, extractCandidateRules, type ModelClient } from "./extract-rules";
import { type Args, parseArgs } from "./kb";

export interface IngestInput {
  /** Path of a .md, .txt, .html or .pdf file. */
  file: string;
  title: string;
  /** Required: provenance is mandatory. */
  license: string;
  /** Document id; default is a slug of the title. Same id = replace. */
  id?: string;
  sourceId?: string | null;
  uri?: string | null;
  /** When set, ask the model for candidate rules and store them with status "candidate". */
  extractRules?: ModelClient;
}

export interface IngestResult {
  documentId: string;
  chunks: number;
  candidates: number;
  /** Candidates the model proposed that were dropped (quote not verbatim, or malformed reply). */
  dropped: number;
}

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "document";

export async function ingestDocument(store: KnowledgeStore, input: IngestInput): Promise<IngestResult> {
  if (!input.license?.trim())
    throw new Error("a license is required: every ingested document must carry its provenance (for example --license CC-BY-4.0, or the terms it was obtained under)");
  if (!input.title?.trim()) throw new Error("a title is required");
  const data = new Uint8Array(await readFile(input.file));
  const blocks = await extractBlocks(data, kindOf(input.file));
  const chunks: Chunk[] = chunkBlocks(blocks);
  const documentId = input.id ?? slug(input.title);
  // addDocument deletes the document's old chunks first, so re-ingesting replaces them.
  await store.addDocument(
    {
      id: documentId,
      title: input.title,
      uri: input.uri ?? null,
      sourceId: input.sourceId ?? null,
      license: input.license,
      sha256: createHash("sha256").update(data).digest("hex"),
    },
    chunks,
  );

  let candidates = 0;
  let dropped = 0;
  if (input.extractRules) {
    const found = await extractCandidateRules(chunks, input.extractRules, { onDrop: () => dropped++ });
    for (const c of found) {
      const id = `cand.${documentId}.${createHash("sha256").update(c.statement).digest("hex").slice(0, 10)}`;
      // Never overwrite a rule a reviewer has already promoted or rejected.
      if (await store.getRule(id)) continue;
      await store.upsertRule({
        id,
        title: c.title,
        statement: c.statement,
        applies: c.applies,
        severity: c.severity,
        source: input.sourceId ?? null,
        confidence: "extracted",
        status: "candidate",
        quote: c.quote,
        locator: c.locator,
        documentId,
      });
      candidates++;
    }
  }
  return { documentId, chunks: chunks.length, candidates, dropped };
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

export async function runIngest(argv: string[], log: (s: string) => void = console.log): Promise<number> {
  const args: Args = parseArgs(argv);
  let store: KnowledgeStore | null = null;
  try {
    const file = args._[0];
    if (!file) throw new Error("usage: kb:ingest -- <file> --title <t> --license <l> [--source-id <id>] [--uri <url>] [--id <docId>] [--db <path>] [--extract-rules] [--model <m>]");
    const license = str(args.license);
    if (!license?.trim())
      throw new Error("--license is required: every ingested document must carry its provenance (for example --license CC-BY-4.0, or the terms it was obtained under). Nothing was ingested.");
    const title = str(args.title) ?? basename(file, extname(file));
    const client = args["extract-rules"] ? anthropicClient({ model: str(args.model) }) : undefined;
    store = await openLocalStore(str(args.db) ?? DEFAULT_DB); // no embedder is configured here: search is full-text only
    const r = await ingestDocument(store, { file, title, license, id: str(args.id), sourceId: str(args["source-id"]), uri: str(args.uri), extractRules: client });
    log(`Ingested "${title}" as ${r.documentId}: ${r.chunks} chunks${client ? `, ${r.candidates} candidate rules (${r.dropped} dropped)` : ""}.`);
    if (r.candidates) log("Review them with: npm run kb:review -- list");
    return 0;
  } catch (e) {
    log(`Error: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    await store?.db.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runIngest(process.argv.slice(2)).then((code) => process.exit(code));
}
