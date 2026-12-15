// Fill embeddings for chunks that have none, through any OpenAI-compatible embeddings endpoint
// (a local Ollama or LM Studio). Resumable; refuses to mix models or dimensions.
//   npm run embed -- --base-url http://localhost:11434/v1 --model nomic-embed-text [--data <dir>] [--batch 32] [--limit N] [--reembed]
//   The API key, if the endpoint needs one, is read from EMBEDDINGS_API_KEY (or OPENAI_API_KEY, or --api-key-env NAME).
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dataPaths, intFlag, parseFlags, strFlag } from "../knowledge/bundle/paths";
import { deleteMeta, ensureBundleTables, getMeta, setMeta } from "../knowledge/bundle/tables";
import { OpenAICompatibleEmbedder } from "../knowledge/embedders/openai-compatible";
import { schemaSql } from "../knowledge/node";
import type { Embedder } from "../knowledge/types";

export interface EmbedIO {
  log?: (s: string) => void;
  /** Use this embedder instead of building one from --base-url. */
  embedder?: Embedder;
  env?: Record<string, string | undefined>;
}

export interface EmbedResult {
  embedded: number;
  remaining: number;
  model: string;
  dimension: number | null;
}

const PENDING = "c.embedding IS NULL AND NOT EXISTS (SELECT 1 FROM chunk_vectors v WHERE v.chunk_id = c.id)";

export async function embedChunks(
  dbPath: string,
  o: { model: string; embedder: Embedder; batch: number; limit?: number; reembed?: boolean; log?: (s: string) => void },
): Promise<EmbedResult> {
  const log = o.log ?? (() => {});
  if (!existsSync(dbPath)) throw new Error(`no database at ${dbPath}; run the ingest step first`);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(schemaSql());
    ensureBundleTables(db);
    const count = (sql: string, ...p: (string | number)[]) => Number((db.prepare(sql).get(...p) as { n: number }).n);

    const metaModel = getMeta(db, "embedding_model");
    const have = count("SELECT COUNT(*) AS n FROM chunks WHERE embedding IS NOT NULL") + count("SELECT COUNT(*) AS n FROM chunk_vectors");
    if (o.reembed) {
      // A marker makes --reembed resumable: a second run with the same model continues instead of wiping again.
      if (getMeta(db, "reembed_in_progress") !== o.model) {
        db.exec("BEGIN");
        db.exec("UPDATE chunks SET embedding = NULL WHERE embedding IS NOT NULL");
        db.exec("DELETE FROM chunk_vectors");
        deleteMeta(db, "embedding_model");
        deleteMeta(db, "dimension");
        setMeta(db, "reembed_in_progress", o.model);
        db.exec("COMMIT");
        log(`cleared ${have} embeddings; re-embedding every chunk with ${o.model}`);
      }
    } else if (have > 0) {
      if (!metaModel) throw new Error("this database holds embeddings but does not record which model made them; pass --reembed to start again with one model");
      if (metaModel !== o.model) throw new Error(`this database was embedded with "${metaModel}", not "${o.model}"; vectors from different models cannot be compared. Pass --reembed to replace them all`);
    }

    const total = count(`SELECT COUNT(*) AS n FROM chunks c WHERE ${PENDING}`);
    const select = db.prepare(`SELECT c.id, c.text FROM chunks c WHERE ${PENDING} AND c.id > ? ORDER BY c.id LIMIT ?`);
    const store = db.prepare("UPDATE chunks SET embedding = ? WHERE id = ?");
    let last = -1, done = 0;
    let dim = getMeta(db, "dimension") ? Number(getMeta(db, "dimension")) : null;
    const cap = o.limit ?? Infinity;
    while (done < cap) {
      const rows = select.all(last, Math.min(o.batch, cap - done)) as { id: number; text: string }[];
      if (!rows.length) break;
      const vecs = await o.embedder.embed(rows.map((r) => r.text || " "));
      if (vecs.length !== rows.length) throw new Error("embedder returned the wrong number of vectors");
      const d = vecs[0].length;
      if (dim != null && d !== dim) throw new Error(`the endpoint returned ${d}-dimensional vectors but this database holds ${dim}-dimensional ones; pass --reembed to replace them all`);
      db.exec("BEGIN");
      try {
        rows.forEach((r, i) => {
          if (vecs[i].length !== d) throw new Error("embedder returned vectors of different lengths");
          store.run(new Uint8Array(vecs[i].buffer, vecs[i].byteOffset, vecs[i].byteLength), r.id);
        });
        if (dim == null) {
          dim = d;
          setMeta(db, "dimension", d);
          setMeta(db, "embedding_model", o.model);
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      last = rows[rows.length - 1].id;
      done += rows.length;
      log(`embedded ${done}/${Math.min(total, cap)}`);
    }
    const remaining = count(`SELECT COUNT(*) AS n FROM chunks c WHERE ${PENDING}`);
    if (remaining === 0 && getMeta(db, "reembed_in_progress")) deleteMeta(db, "reembed_in_progress");
    return { embedded: done, remaining, model: o.model, dimension: dim };
  } finally {
    db.close();
  }
}

export async function runEmbed(argv: string[], io: EmbedIO = {}): Promise<number> {
  const log = io.log ?? console.log;
  try {
    const f = parseFlags(argv, ["reembed"]);
    const model = strFlag(f, "model");
    const baseUrl = strFlag(f, "base-url");
    if (!model || (!baseUrl && !io.embedder)) throw new Error("usage: npm run embed -- --base-url <url> --model <name> [--data <dir>] [--batch N] [--limit N] [--reembed]");
    const batch = intFlag(f, "batch", 32)!;
    if (batch < 1) throw new Error("--batch must be at least 1");
    const embedder = io.embedder ?? new OpenAICompatibleEmbedder({ baseUrl: baseUrl!, model, batchSize: batch, apiKeyEnv: strFlag(f, "api-key-env"), env: io.env });
    const paths = dataPaths(strFlag(f, "data"), io.env);
    const r = await embedChunks(paths.db, { model, embedder, batch, limit: intFlag(f, "limit"), reembed: f.reembed === true, log });
    log(`embedded ${r.embedded} chunks with ${r.model}${r.dimension ? ` (${r.dimension} dimensions)` : ""}; ${r.remaining} still without a vector`);
    return 0;
  } catch (e) {
    log(`Error: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runEmbed(process.argv.slice(2)).then((code) => process.exit(code));
}
