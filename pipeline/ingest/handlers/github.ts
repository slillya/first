// github: issues and commits saved by the open-hardware connector.
//  - Closed issues that read as failures become external_failures rows (kind "bug report").
//  - Commits become external_changes rows with a reason category from the keyword table below,
//    linked to a corpus model when a listed file is one of the downloaded models.
// Each record also gets a document so its text is searchable.
// The other GitHub responses (repo, tree, commit lists) are index data and are marked skipped.
import { chunkBlocks } from "../../chunk";
import type { ManifestEntry } from "../../collect/types";
import type { Counts, IngestContext, IngestHandler } from "../types";
import { httpUrl, isJson, metaKind, metaStr, parseJsonBody, pick, putDocument, textOf } from "../util";

const INDEX_KINDS = new Set(["repo", "tree", "tree-top", "commits"]);

/** Whole-word alternatives with the usual endings: crack matches crack, cracks, cracked and cracking, but not crackle or wearable. */
const words = (...stems: string[]): RegExp => new RegExp(`\\b(?:${stems.join("|")})(?:s|es|d|ed|ing)?\\b`, "i");

/**
 * Reason categories for a commit message. Engineering judgement, listed here so it can be reviewed and edited.
 * Only the first line of the message is read (the rest is usually a story, not the reason). Words match whole
 * words, so "failsafe", "wearable" and "breakout" are not failures. The strong categories (strength, fit, printability,
 * manufacturability) win when they match. Otherwise housekeeping wins: a commit that renames, fixes a typo or
 * touches the README is not about the part. After that the first remaining category in table order wins, and a message that matches nothing is "unknown".
 */
export const REASON_TABLE: ReadonlyArray<{ category: string; pattern: RegExp }> = [
  { category: "housekeeping", pattern: words("typo", "rename", "cleanup", "clean up", "refactor", "reorgani[sz]e", "readme", "documentation", "docs", "license", "licence", "format", "whitespace", "merge", "initial commit", "bump", "changelog", "gitignore", "comment") },
  { category: "strength-failure", pattern: words("crack", "break", "broke", "broken", "fractur", "fatigue", "fail", "failure", "snapped", "reinforc", "stiffen", "strengthen", "thicken", "thicker", "gusset", "too weak", "weak", "overstress", "yield", "shear", "worn", "wear") },
  { category: "fit-clearance", pattern: words("clearance", "tolerance", "loose", "too tight", "tight", "interference", "press[- ]fit", "slop", "backlash", "undersize", "oversize", "does not fit", "doesn't fit", "fit", "gap", "play", "shrinkage", "shrink") },
  { category: "printability", pattern: words("overhang", "supports? free", "support removal", "bridging", "warp", "layer", "printability", "print orientation", "bed adhesion", "first layer", "nozzle", "infill", "brim") },
  { category: "manufacturability", pattern: words("mold", "mould", "draft", "undercut", "machining", "cnc", "injection", "sink mark", "ejector", "tooling", "milling", "lathe", "weld", "laser cut", "sheet metal") },
  { category: "assembly", pattern: words("assembl[a-z]*", "mount", "screw", "bolt", "nut", "boss", "hole", "align", "latch", "snap[- ]fit", "clip", "hinge", "bracket", "attach", "fasten") },
  { category: "weight-cost", pattern: words("lighter", "weight", "cost", "cheaper", "save material", "less material", "reduce material", "simplif[a-z]*") },
  { category: "dimension-change", pattern: words("resize", "rescale", "scale", "longer", "shorter", "wider", "narrower", "taller", "larger", "smaller", "dimension", "increase", "decrease", "adjust") },
];

const STRONG = ["strength-failure", "fit-clearance", "printability", "manufacturability"];

export function reasonOf(message: string): string {
  const first = message.split("\n").find((l) => l.trim()) ?? "";
  const hit = (category: string): boolean => REASON_TABLE.find((r) => r.category === category)?.pattern.test(first) ?? false;
  // A real failure or design change wins over housekeeping words in the same line ("Fix crack at hinge root; update comment").
  for (const c of STRONG) if (hit(c)) return c;
  if (hit("housekeeping")) return "housekeeping";
  for (const r of REASON_TABLE) if (r.category !== "housekeeping" && r.pattern.test(first)) return r.category;
  return "unknown";
}

/** Words that make a closed issue read as a failure report. */
export const FAILURE_WORDS = /\b(crack|broke|broken|break|fractur|fatigue|fail|snapp?ed|snaps? off|wear|worn|leak|warp|jam|loose|strip|defect|burn|melt|deform|bent|bend|shear|split|crush|too thin|too weak|weak|buckl|wobbl|rattl|vibrat|overheat|short circuit)/i;
const FAILURE_LABELS = /bug|defect|failure|broken|regression|problem/i;

export function readsAsFailure(title: string, body: string, labels: string[]): boolean {
  return labels.some((l) => FAILURE_LABELS.test(l)) || FAILURE_WORDS.test(`${title}\n${body}`);
}

interface Issue {
  number: number;
  title: string;
  body: string;
  labels: string[];
  state: string;
  url: string;
  date: string;
}

export function parseIssues(json: unknown): Issue[] {
  if (!Array.isArray(json)) return [];
  return json
    .filter((i) => i && typeof i === "object" && !(i as Record<string, unknown>).pull_request)
    .map((i) => ({
      number: Number(pick(i, "number")),
      title: textOf(pick(i, "title")),
      body: String(pick(i, "body") ?? "").trim(),
      labels: Array.isArray(pick(i, "labels")) ? (pick(i, "labels") as unknown[]).map((l) => (typeof l === "string" ? l : textOf(pick(l, "name")))).filter(Boolean) : [],
      state: String(pick(i, "state") ?? ""),
      url: String(pick(i, "html_url") ?? ""),
      date: String(pick(i, "closed_at", "created_at") ?? "").slice(0, 10),
    }))
    .filter((i) => Number.isFinite(i.number));
}

const fixCache = new WeakMap<IngestContext, Map<string, Array<{ sha: string; message: string }>>>();

/** Messages of the repository's collected commits, for finding the fix of an issue ("fixes #12"). */
async function commitsOf(ctx: IngestContext, repo: string): Promise<Array<{ sha: string; message: string }>> {
  let cache = fixCache.get(ctx);
  if (!cache) fixCache.set(ctx, (cache = new Map()));
  const hit = cache.get(repo);
  if (hit) return hit;
  const out: Array<{ sha: string; message: string }> = [];
  for (const m of ctx.manifest) {
    if (metaKind(m) !== "commit" || `${metaStr(m, "owner")}/${metaStr(m, "repo")}` !== repo || !m.sha256 || !m.license?.trim()) continue;
    const b = await ctx.store.readBody(m);
    if (!b) continue;
    try {
      const j = JSON.parse(b.toString("utf8"));
      if (typeof j?.sha === "string") out.push({ sha: j.sha, message: String(j.commit?.message ?? "") });
    } catch {
      /* skip */
    }
  }
  cache.set(repo, out);
  return out;
}

async function ingestIssues(ctx: IngestContext, e: ManifestEntry, body: Buffer): Promise<Counts> {
  const owner = metaStr(e, "owner");
  const repo = metaStr(e, "repo");
  const full = `${owner}/${repo}`;
  const counts: Counts = {};
  const commits = await commitsOf(ctx, full);
  const modelPaths = ctx.modelPathsOf(owner, repo);
  for (const i of parseIssues(parseJsonBody(body))) {
    if (i.state !== "closed" || !readsAsFailure(i.title, i.body, i.labels)) continue;
    const id = `gh:${full}#${i.number}`;
    const url = httpUrl(i.url) ?? `https://github.com/${full}/issues/${i.number}`;
    const fix = commits.find((c) => new RegExp(`\\b(fix(es|ed)?|close[sd]?|resolve[sd]?)\\s+#${i.number}\\b`, "i").test(c.message));
    const remedy = fix ? fix.message.split("\n")[0].trim() : "";
    const text = `${i.title}\n${i.body}`.toLowerCase();
    const modelPath = modelPaths.find((p) => text.includes(p.split("/").pop()!.toLowerCase()));
    const modelId = modelPath ? ctx.modelIdFor(owner, repo, modelPath) ?? null : null;
    const component = i.labels.find((l) => !FAILURE_LABELS.test(l)) ?? "";
    const narrative = [i.title, `Repository: ${full}`, i.labels.length ? `Labels: ${i.labels.join(", ")}` : "", i.body, remedy ? `Fixed by: ${remedy}` : ""].filter(Boolean).join("\n\n");
    const c = await putDocument(ctx, e, { id, title: `${full} issue ${i.number}: ${i.title}`, uri: url }, chunkBlocks([{ text: narrative, locator: "bug report" }]));
    await ctx.kb.db.run(
      `INSERT OR REPLACE INTO external_failures (id, source, kind, title, product, component, hazard, remedy, event_date, units_affected, url, license, document_id, model_id)
       VALUES (?, ?, 'bug report', ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
      [id, e.source, i.title, full, component, `${i.title}. ${i.body}`.trim().slice(0, 4000), remedy, i.date, url, e.license, id, modelId],
    );
    ctx.track("external_failures", id);
    counts.failures = (counts.failures ?? 0) + 1;
    counts.documents = (counts.documents ?? 0) + c.documents;
    counts.chunks = (counts.chunks ?? 0) + c.chunks;
  }
  return counts;
}

async function ingestCommit(ctx: IngestContext, e: ManifestEntry, body: Buffer): Promise<Counts> {
  const j = parseJsonBody(body) as Record<string, any> | null;
  if (!j || typeof j.sha !== "string") throw new Error("the commit response has no sha");
  const owner = metaStr(e, "owner");
  const repo = metaStr(e, "repo");
  const full = `${owner}/${repo}`;
  const message = String(j.commit?.message ?? "").trim();
  const date = String(j.commit?.author?.date ?? "");
  const files: string[] = Array.isArray(j.files) ? j.files.map((f: any) => String(f?.filename ?? "")).filter(Boolean) : [];
  const modelId = files.map((f) => ctx.modelIdFor(owner, repo, f)).find((m) => m) ?? null;
  const id = `gh:${full}@${j.sha}`;
  const url = httpUrl(j.html_url) ?? `https://github.com/${full}/commit/${j.sha}`;
  const reason = reasonOf(message);
  const narrative = [message, `Repository: ${full}, revision ${j.sha}${date ? `, ${date}` : ""}`, files.length ? `Files: ${files.join(", ")}` : ""].filter(Boolean).join("\n\n");
  const c = await putDocument(ctx, e, { id, title: `${full} commit ${j.sha.slice(0, 7)}: ${message.split("\n")[0].slice(0, 100)}`, uri: url }, chunkBlocks([{ text: narrative, locator: "commit message" }]));
  await ctx.kb.db.run(
    `INSERT OR REPLACE INTO external_changes (id, source, repository, revision_id, change_date, message, files, reason, url, license, document_id, model_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, e.source, full, j.sha, date, message, JSON.stringify(files), reason, url, e.license, id, modelId],
  );
  ctx.track("external_changes", id);
  return { changes: 1, documents: c.documents, chunks: c.chunks };
}

export const githubHandler: IngestHandler = {
  id: "github",
  version: 1,
  matches: (e) => isJson(e) && (INDEX_KINDS.has(metaKind(e)) || metaKind(e) === "commit" || metaKind(e) === "issues"),
  async ingest(ctx, e, body) {
    const kind = metaKind(e);
    if (INDEX_KINDS.has(kind)) return { counts: {}, status: "skipped", detail: `${kind}: index data only` };
    return { counts: kind === "commit" ? await ingestCommit(ctx, e, body) : await ingestIssues(ctx, e, body) };
  },
};
