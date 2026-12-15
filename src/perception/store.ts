// Embeddings per revision, similar-part search and the expert cases of similar parts.
// Uses the knowledge-base SQL driver (same database as the PLM and expert stores). No Node imports.
// The table is created here so the perception package stays self-contained.

import type { SqlDriver } from "../../knowledge/driver";
import { cosine } from "./similarity";
import type { NamedGuess } from "./types";

export const PERCEPTION_SCHEMA = `
CREATE TABLE IF NOT EXISTS perception_embeddings (
  revision_id TEXT NOT NULL,
  encoder_id TEXT NOT NULL,
  dim INTEGER NOT NULL,
  vector BLOB NOT NULL,
  names TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  PRIMARY KEY (revision_id, encoder_id)
)`;

const toBlob = (v: Float32Array) => new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
const fromBlob = (b: unknown): Float32Array => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b as ArrayBuffer);
  return new Float32Array(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength));
};

export interface SimilarPart {
  revisionId: string;
  score: number;
  names: NamedGuess[];
}

export class PerceptionStore {
  constructor(
    readonly db: SqlDriver,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  async init(): Promise<void> {
    await this.db.run(PERCEPTION_SCHEMA);
  }

  /** Store (or replace) a revision's embedding from one encoder. Embeddings are derived data, so replacing is allowed. */
  async put(revisionId: string, encoderId: string, vector: Float32Array, names: NamedGuess[] = []): Promise<void> {
    await this.db.run(
      `INSERT INTO perception_embeddings (revision_id, encoder_id, dim, vector, names, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(revision_id, encoder_id) DO UPDATE SET dim = excluded.dim, vector = excluded.vector, names = excluded.names, created_at = excluded.created_at`,
      [revisionId, encoderId, vector.length, toBlob(vector), JSON.stringify(names), this.now()],
    );
  }

  async get(revisionId: string, encoderId: string): Promise<{ vector: Float32Array; names: NamedGuess[] } | null> {
    const rows = await this.db.all<{ vector: unknown; names: string }>("SELECT vector, names FROM perception_embeddings WHERE revision_id = ? AND encoder_id = ?", [revisionId, encoderId]);
    return rows.length ? { vector: fromBlob(rows[0].vector), names: JSON.parse(rows[0].names) } : null;
  }

  /** Most similar revisions by cosine, for one encoder (embeddings from different encoders are never compared). */
  async similar(query: Float32Array | string, encoderId: string, k = 5): Promise<SimilarPart[]> {
    let q: Float32Array;
    let exclude: string | null = null;
    if (typeof query === "string") {
      const got = await this.get(query, encoderId);
      if (!got) throw new Error(`no ${encoderId} embedding for revision ${query}`);
      q = got.vector;
      exclude = query;
    } else q = query;
    const rows = await this.db.all<{ revision_id: string; vector: unknown; names: string; dim: number }>(
      "SELECT revision_id, vector, names, dim FROM perception_embeddings WHERE encoder_id = ?",
      [encoderId],
    );
    return rows
      .filter((r) => r.revision_id !== exclude && Number(r.dim) === q.length)
      .map((r) => ({ revisionId: r.revision_id, score: cosine(q, fromBlob(r.vector)), names: JSON.parse(r.names) as NamedGuess[] }))
      .sort((a, b) => b.score - a.score || a.revisionId.localeCompare(b.revisionId))
      .slice(0, k);
  }

  /**
   * Expert cases recorded on the most similar revisions (requires the expert_cases table from knowledge/plm.sql).
   * This is how "find similar parts and their expert cases" works: shape similarity picks the parts, the cases
   * carry the judgements.
   */
  async casesOfSimilar(query: Float32Array | string, encoderId: string, k = 5) {
    const parts = await this.similar(query, encoderId, k);
    if (!parts.length) return [];
    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT id, revision_id, feature_type, rule_id, verdict, title, reason, fix, expert FROM expert_cases WHERE revision_id IN (${parts.map(() => "?").join(",")}) ORDER BY created_at, id`,
      parts.map((p) => p.revisionId),
    );
    return parts.map((p) => ({ ...p, cases: rows.filter((r) => r.revision_id === p.revisionId) }));
  }
}
