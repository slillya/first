// KnowledgeStore: structured rule lookup, hybrid text search (BM25 + cosine,
// fused by reciprocal rank) and corpus statistics, over any SqlDriver.
// No Node imports here: it also runs in a Worker over D1.
import type { SqlDriver, SqlValue } from "./driver";
import { type Embedder, type Rule, type RuleFilter, ruleApplies, type RuleStatus, type SearchHit, type Source, statusesOf } from "./types";
import { cosine, ftsQuery, rrf } from "./text";

interface RuleRow {
  id: string;
  title: string;
  statement: string;
  applies_features: string;
  applies_families: string;
  applies_processes: string;
  check_expr: string | null;
  severity: Rule["severity"];
  source_id: string | null;
  confidence: string | null;
  status: RuleStatus;
  quote: string | null;
  locator: string | null;
  document_id: string | null;
  review_note: string | null;
  embedding: Uint8Array | null;
}

const toRule = (r: RuleRow): Rule => ({
  id: r.id,
  title: r.title,
  statement: r.statement,
  applies: { features: JSON.parse(r.applies_features), families: JSON.parse(r.applies_families), processes: JSON.parse(r.applies_processes) },
  check: r.check_expr,
  severity: r.severity,
  source: r.source_id,
  confidence: r.confidence,
  status: r.status,
  quote: r.quote,
  locator: r.locator,
  documentId: r.document_id,
  reviewNote: r.review_note,
});

const toBlob = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
const fromBlob = (b: Uint8Array | ArrayBuffer | null): Float32Array | null => {
  if (!b) return null;
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  return new Float32Array(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength));
};

export interface ChunkInput {
  text: string;
  locator?: string | null;
}

export interface DocumentInput {
  id: string;
  title: string;
  uri?: string | null;
  sourceId?: string | null;
  license: string;
  sha256?: string | null;
}

export interface ModelInput {
  id: string;
  source: string;
  uri?: string | null;
  title?: string | null;
  license: string;
  format?: string | null;
  triangles?: number | null;
  error?: string | null;
}

export interface MetricStats {
  metric: string;
  n: number;
  min: number;
  p10: number;
  p50: number;
  p90: number;
  max: number;
}

export interface SearchOptions {
  filter?: RuleFilter;
  limit?: number;
  /** Which kinds to search; default both rules and chunks. */
  kinds?: ("rule" | "chunk")[];
}

/** Nearest-rank percentile of a sorted array. */
export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const k = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[k];
}

export class KnowledgeStore {
  constructor(
    readonly db: SqlDriver,
    readonly embedder: Embedder | null = null,
  ) {}

  /** Create tables. Pass the text of knowledge/schema.sql. */
  async init(schemaSql: string): Promise<void> {
    await this.db.exec(schemaSql);
  }

  // ---- sources and rules -------------------------------------------------

  async upsertSource(s: Source): Promise<void> {
    await this.db.run(
      `INSERT INTO sources (id, title, publisher, year, url, license) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, publisher = excluded.publisher, year = excluded.year, url = excluded.url, license = excluded.license`,
      [s.id, s.title, s.publisher ?? null, s.year ?? null, s.url ?? null, s.license],
    );
  }

  async listSources(): Promise<Source[]> {
    return this.db.all<Source>("SELECT id, title, publisher, year, url, license FROM sources ORDER BY id");
  }

  async upsertRule(r: Rule): Promise<void> {
    let emb: Uint8Array | null = null;
    if (this.embedder) emb = toBlob((await this.embedder.embed([`${r.title}. ${r.statement}`]))[0]);
    const params: SqlValue[] = [
      r.id,
      r.title,
      r.statement,
      JSON.stringify(r.applies.features),
      JSON.stringify(r.applies.families),
      JSON.stringify(r.applies.processes),
      r.check ?? null,
      r.severity,
      r.source ?? null,
      r.confidence ?? null,
      r.status ?? "seed",
      r.quote ?? null,
      r.locator ?? null,
      r.documentId ?? null,
      r.reviewNote ?? null,
      emb,
    ];
    await this.db.run(
      `INSERT INTO rules (id, title, statement, applies_features, applies_families, applies_processes, check_expr, severity, source_id, confidence, status, quote, locator, document_id, review_note, embedding)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, statement = excluded.statement, applies_features = excluded.applies_features,
         applies_families = excluded.applies_families, applies_processes = excluded.applies_processes, check_expr = excluded.check_expr,
         severity = excluded.severity, source_id = excluded.source_id, confidence = excluded.confidence, status = excluded.status,
         quote = excluded.quote, locator = excluded.locator, document_id = excluded.document_id, review_note = excluded.review_note,
         embedding = excluded.embedding, updated_at = datetime('now')`,
      params,
    );
    await this.db.run("DELETE FROM rules_fts WHERE id = ?", [r.id]);
    await this.db.run("INSERT INTO rules_fts (id, title, statement, tags) VALUES (?, ?, ?, ?)", [
      r.id,
      r.title,
      r.statement,
      [...r.applies.features, ...r.applies.processes, ...r.applies.families].join(" "),
    ]);
  }

  /** Load the curated seed rules and sources. */
  async seed(rules: Rule[], sources: Source[]): Promise<void> {
    for (const s of sources) await this.upsertSource(s);
    // Re-seeding keeps a reviewer's verdict on a seed rule (for example a rejection).
    for (const r of rules) await this.upsertRule({ ...r, status: (await this.getRule(r.id))?.status ?? r.status ?? "seed" });
  }

  async getRule(id: string): Promise<Rule | null> {
    const rows = await this.db.all<RuleRow>("SELECT * FROM rules WHERE id = ?", [id]);
    return rows.length ? toRule(rows[0]) : null;
  }

  /** Rules that apply to a feature / family / process. Candidates and rejected rules are excluded unless asked for. */
  async listRules(filter: RuleFilter = {}): Promise<Rule[]> {
    const statuses = statusesOf(filter);
    const rows = await this.db.all<RuleRow>(`SELECT * FROM rules WHERE status IN (${statuses.map(() => "?").join(",")}) ORDER BY id`, statuses);
    return rows.map(toRule).filter((r) => ruleApplies(r, filter));
  }

  /** Promote or reject a rule (kb:review). */
  async setRuleStatus(id: string, status: RuleStatus, note?: string): Promise<void> {
    const r = await this.db.run("UPDATE rules SET status = ?, review_note = COALESCE(?, review_note), updated_at = datetime('now') WHERE id = ?", [
      status,
      note ?? null,
      id,
    ]);
    if (!r.changes) throw new Error(`no rule "${id}"`);
  }

  // ---- documents and chunks ---------------------------------------------

  async addDocument(doc: DocumentInput, chunks: ChunkInput[]): Promise<number> {
    if (!doc.license?.trim()) throw new Error("a document needs an explicit license to be ingested");
    await this.deleteDocument(doc.id);
    await this.db.run("INSERT INTO documents (id, title, uri, source_id, license, sha256) VALUES (?, ?, ?, ?, ?, ?)", [
      doc.id,
      doc.title,
      doc.uri ?? null,
      doc.sourceId ?? null,
      doc.license,
      doc.sha256 ?? null,
    ]);
    const vectors = this.embedder && chunks.length ? await this.embedder.embed(chunks.map((c) => c.text)) : null;
    for (let i = 0; i < chunks.length; i++) {
      const r = await this.db.run("INSERT INTO chunks (document_id, ord, text, locator, embedding) VALUES (?, ?, ?, ?, ?)", [
        doc.id,
        i,
        chunks[i].text,
        chunks[i].locator ?? null,
        vectors ? toBlob(vectors[i]) : null,
      ]);
      await this.db.run("INSERT INTO chunks_fts (rowid, text) VALUES (?, ?)", [r.lastRowId, chunks[i].text]);
    }
    return chunks.length;
  }

  async deleteDocument(id: string): Promise<void> {
    const old = await this.db.all<{ id: number; text: string }>("SELECT id, text FROM chunks WHERE document_id = ?", [id]);
    // The bundle step keeps quantised vectors in chunk_vectors: drop this document's, or they would point at chunks that no longer exist.
    const hasVectors = await this.db.all("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'chunk_vectors'");
    if (hasVectors.length) await this.db.run("DELETE FROM chunk_vectors WHERE chunk_id IN (SELECT id FROM chunks WHERE document_id = ?)", [id]);
    for (const c of old) await this.db.run("INSERT INTO chunks_fts (chunks_fts, rowid, text) VALUES ('delete', ?, ?)", [c.id, c.text]);
    await this.db.run("DELETE FROM chunks WHERE document_id = ?", [id]);
    await this.db.run("DELETE FROM documents WHERE id = ?", [id]);
  }

  // ---- search -------------------------------------------------------------

  private async ruleHits(query: string, filter: RuleFilter, qvec: Float32Array | null, limit: number): Promise<SearchHit[]> {
    const allowed = new Map((await this.listRules(filter)).map((r) => [r.id, r]));
    const sourceLicense = new Map((await this.db.all<{ id: string; license: string }>("SELECT id, license FROM sources")).map((r) => [r.id, r.license]));
    const lists: string[][] = [];
    const fts = ftsQuery(query);
    if (fts) {
      const rows = await this.db.all<{ id: string }>("SELECT id FROM rules_fts WHERE rules_fts MATCH ? ORDER BY bm25(rules_fts) LIMIT 200", [fts]);
      lists.push(rows.map((r) => r.id).filter((id) => allowed.has(id)));
    }
    if (qvec) {
      const rows = await this.db.all<{ id: string; embedding: Uint8Array | null }>("SELECT id, embedding FROM rules WHERE embedding IS NOT NULL");
      lists.push(
        rows
          .filter((r) => allowed.has(r.id))
          .map((r) => ({ id: r.id, s: cosine(qvec, fromBlob(r.embedding)!) }))
          .sort((a, b) => b.s - a.s)
          .slice(0, 50)
          .map((r) => r.id),
      );
    }
    const fused = rrf(lists);
    return [...fused.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id, score]) => {
        const r = allowed.get(id)!;
        return { kind: "rule" as const, id, title: r.title, text: r.statement, score, source: r.source, status: r.status, documentId: r.documentId ?? null, license: r.source ? sourceLicense.get(r.source) ?? null : null };
      });
  }

  private async chunkHits(query: string, qvec: Float32Array | null, limit: number): Promise<SearchHit[]> {
    const lists: string[][] = [];
    const fts = ftsQuery(query);
    if (fts) {
      const rows = await this.db.all<{ rowid: number }>("SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY bm25(chunks_fts) LIMIT 200", [fts]);
      lists.push(rows.map((r) => String(r.rowid)));
    }
    if (qvec) {
      // Brute-force cosine: fine to about 100k chunks; production can move vectors to a vector index.
      const rows = await this.db.all<{ id: number; embedding: Uint8Array | null }>("SELECT id, embedding FROM chunks WHERE embedding IS NOT NULL");
      lists.push(
        rows
          .map((r) => ({ id: String(r.id), s: cosine(qvec, fromBlob(r.embedding)!) }))
          .sort((a, b) => b.s - a.s)
          .slice(0, 50)
          .map((r) => r.id),
      );
    }
    const fused = [...rrf(lists).entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
    if (!fused.length) return [];
    const rows = await this.db.all<{ id: number; text: string; locator: string | null; title: string; source_id: string | null; document_id: string; uri: string | null; license: string }>(
      `SELECT c.id, c.text, c.locator, c.document_id, d.title, d.source_id, d.uri, d.license FROM chunks c JOIN documents d ON d.id = c.document_id WHERE c.id IN (${fused.map(() => "?").join(",")})`,
      fused.map(([id]) => Number(id)),
    );
    const byId = new Map(rows.map((r) => [String(r.id), r]));
    return fused
      .filter(([id]) => byId.has(id))
      .map(([id, score]) => {
        const r = byId.get(id)!;
        return { kind: "chunk" as const, id, title: r.title, text: r.text, score, source: r.source_id ?? r.document_id, locator: r.locator, documentId: r.document_id, url: r.uri, license: r.license };
      });
  }

  /** Hybrid search over rules and reference chunks, ranked by fused score. */
  async search(query: string, opts: SearchOptions = {}): Promise<SearchHit[]> {
    const limit = opts.limit ?? 10;
    const kinds = opts.kinds ?? ["rule", "chunk"];
    const qvec = this.embedder ? (await this.embedder.embed([query]))[0] : null;
    const hits: SearchHit[] = [];
    if (kinds.includes("rule")) hits.push(...(await this.ruleHits(query, opts.filter ?? {}, qvec, limit)));
    if (kinds.includes("chunk")) hits.push(...(await this.chunkHits(query, qvec, limit)));
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  // ---- corpus -------------------------------------------------------------

  async addModel(m: ModelInput): Promise<void> {
    if (!m.license?.trim()) throw new Error("a model needs a license to be added to the corpus");
    await this.db.run("DELETE FROM observations WHERE model_id = ?", [m.id]);
    await this.db.run(
      `INSERT INTO models (id, source, uri, title, license, format, triangles, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET source = excluded.source, uri = excluded.uri, title = excluded.title, license = excluded.license,
         format = excluded.format, triangles = excluded.triangles, error = excluded.error, analyzed_at = datetime('now')`,
      [m.id, m.source, m.uri ?? null, m.title ?? null, m.license, m.format ?? null, m.triangles ?? null, m.error ?? null],
    );
  }

  async addObservation(modelId: string, featureType: string, metrics: Record<string, number | boolean | null>): Promise<void> {
    await this.db.run("INSERT INTO observations (model_id, feature_type, metrics) VALUES (?, ?, ?)", [modelId, featureType, JSON.stringify(metrics)]);
  }

  /** Distribution of each numeric metric for a feature type: min, p10, p50, p90, max. */
  async stats(featureType: string): Promise<MetricStats[]> {
    const keys = await this.db.all<{ key: string }>(
      "SELECT DISTINCT j.key AS key FROM observations o, json_each(o.metrics) j WHERE o.feature_type = ? AND j.type IN ('integer', 'real') ORDER BY j.key",
      [featureType],
    );
    const out: MetricStats[] = [];
    for (const { key } of keys) {
      const rows = await this.db.all<{ v: number }>(
        "SELECT json_extract(metrics, ?) AS v FROM observations WHERE feature_type = ? AND json_type(metrics, ?) IN ('integer', 'real') ORDER BY v",
        [`$.${key}`, featureType, `$.${key}`],
      );
      const vs = rows.map((r) => r.v);
      out.push({ metric: key, n: vs.length, min: vs[0], p10: percentile(vs, 10), p50: percentile(vs, 50), p90: percentile(vs, 90), max: vs[vs.length - 1] });
    }
    return out;
  }

  /** Share of observations of a feature type whose metric lies in [lo, hi]. */
  async shareWithin(featureType: string, metric: string, lo: number, hi: number): Promise<{ n: number; share: number }> {
    const path = `$.${metric}`;
    const rows = await this.db.all<{ n: number; k: number }>(
      "SELECT COUNT(*) AS n, SUM(CASE WHEN json_extract(metrics, ?) BETWEEN ? AND ? THEN 1 ELSE 0 END) AS k FROM observations WHERE feature_type = ? AND json_type(metrics, ?) IN ('integer', 'real')",
      [path, lo, hi, featureType, path],
    );
    const n = Number(rows[0]?.n ?? 0);
    return { n, share: n ? Number(rows[0].k ?? 0) / n : 0 };
  }

  async counts(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const t of ["sources", "rules", "documents", "chunks", "models", "observations", "feedback"]) {
      const r = await this.db.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`);
      out[t] = Number(r[0].n);
    }
    const byStatus = await this.db.all<{ status: string; n: number }>("SELECT status, COUNT(*) AS n FROM rules GROUP BY status");
    for (const r of byStatus) out[`rules.${r.status}`] = Number(r.n);
    const byType = await this.db.all<{ feature_type: string; n: number }>("SELECT feature_type, COUNT(*) AS n FROM observations GROUP BY feature_type");
    for (const r of byType) out[`observations.${r.feature_type}`] = Number(r.n);
    return out;
  }

  // ---- feedback -------------------------------------------------------------

  async addFeedback(findingId: string, ruleId: string | null, verdict: "accept" | "reject", note?: string): Promise<void> {
    await this.db.run("INSERT INTO feedback (finding_id, rule_id, verdict, note) VALUES (?, ?, ?, ?)", [findingId, ruleId, verdict, note ?? null]);
  }

  async feedbackByRule(): Promise<{ rule_id: string | null; accept: number; reject: number }[]> {
    return this.db.all(
      "SELECT rule_id, SUM(verdict = 'accept') AS accept, SUM(verdict = 'reject') AS reject FROM feedback GROUP BY rule_id ORDER BY rule_id",
    );
  }
}
