// stackexchange: questions with an accepted answer become a qa_pairs row and a
// document with two chunks (question, accepted answer). Markup is stripped, authors
// and the link are kept as attribution (CC BY-SA requires them).
// The collector saves questions and their answers as two separate responses of
// the same site and page. The answers response is the one that is ingested, and it
// is paired with the questions response next to it in the manifest.
import { mostRestrictiveLicense } from "../../../knowledge/license";
import type { ManifestEntry } from "../../collect/types";
import type { Counts, IngestContext, IngestHandler } from "../types";
import { htmlToText, httpUrl, isJson, metaKind, metaStr, parseJsonBody, pick, putDocument } from "../util";

interface Q {
  id: number;
  title: string;
  body: string;
  score: number | null;
  tags: string[];
  link: string;
  author: string;
  acceptedId: number | null;
  license: string;
}
interface A {
  id: number;
  questionId: number;
  body: string;
  score: number | null;
  accepted: boolean;
  link: string;
  author: string;
  license: string;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const items = (json: unknown): unknown[] => (Array.isArray((json as { items?: unknown })?.items) ? ((json as { items: unknown[] }).items) : []);
/** The API HTML-encodes titles and author names. */
const plain = (s: unknown): string => htmlToText(String(s ?? "")).replace(/\s+/g, " ").trim();

export function parseQuestions(json: unknown): Q[] {
  return items(json).flatMap((i): Q[] => {
    const id = num(pick(i, "question_id"));
    if (id == null) return [];
    const owner = pick(i, "owner") as Record<string, unknown> | undefined;
    return [
      {
        id,
        title: plain(pick(i, "title")),
        body: String(pick(i, "body") ?? ""),
        score: num(pick(i, "score")),
        tags: Array.isArray(pick(i, "tags")) ? (pick(i, "tags") as unknown[]).map(String) : [],
        link: String(pick(i, "link") ?? ""),
        author: plain(owner?.display_name ?? ""),
        acceptedId: num(pick(i, "accepted_answer_id")),
        license: String(pick(i, "content_license") ?? ""),
      },
    ];
  });
}

export function parseAnswers(json: unknown): A[] {
  return items(json).flatMap((i): A[] => {
    const id = num(pick(i, "answer_id"));
    const qid = num(pick(i, "question_id"));
    if (id == null || qid == null) return [];
    const owner = pick(i, "owner") as Record<string, unknown> | undefined;
    return [{ id, questionId: qid, body: String(pick(i, "body") ?? ""), score: num(pick(i, "score")), accepted: pick(i, "is_accepted") === true, link: String(pick(i, "link") ?? ""), author: plain(owner?.display_name ?? ""), license: String(pick(i, "content_license") ?? "") }];
  });
}

export const stackexchangeHandler: IngestHandler = {
  id: "stackexchange",
  version: 2,
  matches: (e) => isJson(e) && ["questions", "answers"].includes(metaKind(e)),
  async ingest(ctx: IngestContext, e: ManifestEntry, body: Buffer) {
    if (metaKind(e) === "questions") return { counts: {}, status: "skipped", detail: "question page: ingested together with its answers page" };
    const site = metaStr(e, "site");
    if (!/^[a-z0-9.]+$/.test(site)) throw new Error(`answers page has no valid site name in its metadata: "${site}"`);
    const answers = parseAnswers(parseJsonBody(body));
    // The questions response saved for the same site and page.
    const page = e.meta?.page;
    const qEntry = [...ctx.manifest].reverse().find((m) => m.source === e.source && metaKind(m) === "questions" && metaStr(m, "site") === site && m.meta?.page === page && m.sha256 && m.license?.trim());
    const qBody = qEntry ? await ctx.store.readBody(qEntry) : undefined;
    if (!qBody) return { counts: {}, status: "skipped", detail: "the matching questions page is not in the manifest, or has no license" };
    const questions = parseQuestions(parseJsonBody(qBody));

    const counts: Counts = {};
    for (const q of questions) {
      const accepted = answers.find((a) => a.questionId === q.id && (a.accepted || a.id === q.acceptedId));
      if (!accepted) continue;
      const qText = htmlToText(q.body);
      const aText = htmlToText(accepted.body);
      if (!qText || !aText) continue;
      const id = `se:${site}:${q.id}`;
      const url = httpUrl(q.link) ?? `https://${site}.stackexchange.com/questions/${q.id}`;
      // Each post carries its own license in the API data. Use the most restrictive of the two posts, else the manifest's.
      const license = mostRestrictiveLicense([q.license, accepted.license]) || e.license;
      const attribution = [
        `Question by ${q.author || "an unnamed user"}`,
        `accepted answer by ${accepted.author || "an unnamed user"}`,
        `${site} Stack Exchange`,
        `source ${url}`,
        httpUrl(accepted.link) ? `answer ${accepted.link}` : "",
        license,
      ]
        .filter(Boolean)
        .join(", ");
      const c = await putDocument(
        ctx,
        e,
        { id, title: q.title || `Question ${q.id}`, uri: url, license },
        [
          { text: `Question: ${q.title}\n\n${qText}`, locator: "question" },
          { text: `Accepted answer\n\n${aText}`, locator: "accepted answer" },
        ],
      );
      await ctx.kb.db.run(
        `INSERT OR REPLACE INTO qa_pairs (id, site, question_id, title, score, answer_score, tags, url, license, attribution, document_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, site, q.id, q.title, q.score, accepted.score, JSON.stringify(q.tags), url, license, attribution, id],
      );
      ctx.track("qa_pairs", id);
      counts.qa_pairs = (counts.qa_pairs ?? 0) + 1;
      counts.documents = (counts.documents ?? 0) + c.documents;
      counts.chunks = (counts.chunks ?? 0) + c.chunks;
    }
    return { counts, detail: counts.qa_pairs ? undefined : "no question on this page has an accepted answer" };
  },
};
