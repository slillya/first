// In-memory search over the bundled seed rules: used by the app and the
// artifact build, where there is no database. Same filter semantics as the store.
import rulesJson from "./seed/rules.json";
import sourcesJson from "./seed/sources.json";
import { type Rule, type RuleFilter, ruleApplies, type SearchHit, type Source } from "./types";
import { queryTerms, tokenize } from "./text";

export const SEED_RULES: Rule[] = (rulesJson as unknown as { rules: Rule[] }).rules.map((r) => ({ ...r, status: "seed" as const }));
export const SEED_SOURCES: Source[] = (sourcesJson as unknown as { sources: Source[] }).sources;

export function seedRule(id: string): Rule | undefined {
  return SEED_RULES.find((r) => r.id === id);
}

export function seedSource(id: string): Source | undefined {
  return SEED_SOURCES.find((s) => s.id === id);
}

const docText = (r: Rule) => `${r.title} ${r.statement} ${r.applies.features.join(" ")} ${r.applies.processes.join(" ")}`;

/** BM25 over a list of rules (k1 1.2, b 0.75), with prefix matching like the FTS5 query. */
export function bm25Rules(rules: Rule[], query: string, limit = 10): SearchHit[] {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const docs = rules.map((r) => tokenize(docText(r)));
  const avg = docs.reduce((a, d) => a + d.length, 0) / (docs.length || 1);
  const matches = (tok: string, term: string) => tok.startsWith(term);
  const df = terms.map((t) => docs.filter((d) => d.some((tok) => matches(tok, t))).length);
  const N = docs.length;
  const hits: SearchHit[] = [];
  docs.forEach((d, i) => {
    let s = 0;
    terms.forEach((t, k) => {
      const tf = d.filter((tok) => matches(tok, t)).length;
      if (!tf) return;
      const idf = Math.log(1 + (N - df[k] + 0.5) / (df[k] + 0.5));
      s += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * d.length) / avg));
    });
    if (s > 0) {
      const r = rules[i];
      hits.push({ kind: "rule", id: r.id, title: r.title, text: r.statement, score: s, source: r.source, status: r.status });
    }
  });
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

export function searchSeedRules(query: string, filter: RuleFilter = {}, limit = 10): SearchHit[] {
  return bm25Rules(
    SEED_RULES.filter((r) => ruleApplies(r, filter)),
    query,
    limit,
  );
}

export function listSeedRules(filter: RuleFilter = {}): Rule[] {
  return SEED_RULES.filter((r) => ruleApplies(r, filter));
}
