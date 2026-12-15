// A person's decisions about the seen-before counts (package 99 part B, 3.4), written to the review tables:
//   tsx pipeline/counts/review.ts [--data <dir>] [--reviewer <name>] --pair <a> <b> same-author|different
//   tsx pipeline/counts/review.ts [--data <dir>] [--reviewer <name>] --origin <o> repost-site|not-repost-site
//   tsx pipeline/counts/review.ts [--data <dir>] [--reviewer <name>] --author <o> independent-author|clear
//   tsx pipeline/counts/review.ts [--data <dir>] [--reviewer <name>] --shape <sha256> owner <origin>|nobody|each|clear
//   tsx pipeline/counts/review.ts [--data <dir>] --list
// Each decision writes or deletes exactly one row. --list prints what the last build left open and what deciding each would change.
// (the package script is "counts:review": npm run counts:review -- --pair a b same-author). A same-author decision also writes
// the group: its id is grp: and the smaller origin name, merged transitively. The figures are built again by the next bundle step.
import { dataPaths } from "../../knowledge/bundle/paths";
import type { SqlDriver } from "../../knowledge/driver";
import { openBundleStore } from "../ingest/db";
import { groupsOf } from "./build";

export type Review =
  | { kind: "pair"; a: string; b: string; decision: "same-author" | "different" }
  | { kind: "origin"; origin: string; decision: "repost-site" | "not-repost-site" }
  | { kind: "author"; origin: string; decision: "independent-author" | "clear" }
  | { kind: "shape"; sha256: string; decision: "owner" | "nobody" | "each" | "clear"; origin?: string }
  | { kind: "list" };

/** Write one decision. A pair is stored with its smaller name first; a decision about the same pair replaces the earlier one. */
export async function applyReview(db: SqlDriver, r: Review, who: { reviewer: string; at: string; note?: string }): Promise<void> {
  if (r.kind === "list") return;
  if (r.kind === "author") {
    if (r.decision === "clear") await db.run("DELETE FROM count_author_reviews WHERE origin = ?", [r.origin]);
    else await db.run("INSERT OR REPLACE INTO count_author_reviews (origin, decision, reviewer, at) VALUES (?, ?, ?, ?)", [r.origin, r.decision, who.reviewer, who.at]);
    return;
  }
  if (r.kind === "shape") {
    if (r.decision === "clear") await db.run("DELETE FROM count_shape_reviews WHERE sha256 = ?", [r.sha256]);
    else await db.run("INSERT OR REPLACE INTO count_shape_reviews (sha256, decision, origin, reviewer, at) VALUES (?, ?, ?, ?, ?)", [r.sha256, r.decision, r.decision === "owner" ? r.origin ?? null : null, who.reviewer, who.at]);
    return;
  }
  if (r.kind === "origin") {
    await db.run("INSERT OR REPLACE INTO count_origin_reviews (origin, decision, reviewer, at) VALUES (?, ?, ?, ?)", [r.origin, r.decision, who.reviewer, who.at]);
    return;
  }
  if (r.a === r.b) throw new Error("a pair needs two different origins");
  const [a, b] = r.a < r.b ? [r.a, r.b] : [r.b, r.a];
  await db.run("INSERT OR REPLACE INTO count_link_reviews (a, b, decision, reviewer, at, note) VALUES (?, ?, ?, ?, ?, ?)", [a, b, r.decision, who.reviewer, who.at, who.note ?? ""]);
  // groups follow the same-author decisions that are still standing, merged transitively
  const reviews = await db.all<{ a: string; b: string; decision: string }>("SELECT a, b, decision FROM count_link_reviews");
  const groups = groupsOf([], reviews);
  await db.run("DELETE FROM count_groups");
  for (const [origin, grp] of [...groups].sort((x, y) => (x[0] < y[0] ? -1 : 1))) await db.run("INSERT INTO count_groups (origin, grp) VALUES (?, ?)", [origin, grp]);
}

export function parseReviewArgs(argv: string[]): { review: Review; data?: string; reviewer: string } {
  let data: string | undefined;
  let reviewer = "";
  let review: Review | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--data") data = argv[++i];
    else if (a === "--reviewer") reviewer = argv[++i] ?? "";
    else if (a === "--pair") {
      const [x, y, d] = [argv[++i], argv[++i], argv[++i]];
      if (!x || !y || (d !== "same-author" && d !== "different")) throw new Error("--pair needs two origin names and same-author or different");
      review = { kind: "pair", a: x, b: y, decision: d };
    } else if (a === "--origin") {
      const [o, d] = [argv[++i], argv[++i]];
      if (!o || (d !== "repost-site" && d !== "not-repost-site")) throw new Error("--origin needs an origin name and repost-site or not-repost-site");
      review = { kind: "origin", origin: o, decision: d };
    } else if (a === "--author") {
      const [o, d] = [argv[++i], argv[++i]];
      if (!o || (d !== "independent-author" && d !== "clear")) throw new Error("--author needs an origin name and independent-author or clear");
      review = { kind: "author", origin: o, decision: d };
    } else if (a === "--shape") {
      const [h, d] = [argv[++i], argv[++i]];
      if (!h || !/^[0-9a-f]{64}$/.test(h)) throw new Error("--shape needs the sha256 of a file of the shape (64 hex digits)");
      if (d === "owner") {
        const o = argv[++i];
        if (!o) throw new Error("--shape <sha256> owner needs the origin whose design it is");
        review = { kind: "shape", sha256: h, decision: "owner", origin: o };
      } else if (d === "nobody" || d === "each" || d === "clear") review = { kind: "shape", sha256: h, decision: d };
      else throw new Error("--shape needs owner <origin>, nobody, each or clear");
    } else if (a === "--list") review = { kind: "list" };
    else throw new Error(`unexpected argument "${a}"`);
  }
  if (!review) throw new Error("give --pair, --origin, --author, --shape or --list (see the header of this file)");
  return { review, ...(data ? { data } : {}), reviewer };
}

/** What the last build left open, and what deciding each would change. */
export async function listOpen(db: SqlDriver): Promise<string[]> {
  const [b] = await db.all<{ build_id: number; detail: string }>("SELECT build_id, detail FROM count_builds ORDER BY build_id DESC LIMIT 1");
  if (!b) return ["no counts have been built yet"];
  const d = JSON.parse(b.detail || "{}") as { questionedShapes?: { geometry: string; sha256: string; origins: string[] }[]; openPairs?: { a: string; b: string; reason: string; evidence: string; count: number }[]; repostCandidates?: { origin: string; copiesFrom: string[] }[]; ignoredDecisions?: string[] };
  const out: string[] = [`last build: ${b.build_id}`];
  for (const q of d.questionedShapes ?? []) {
    out.push(`questioned shape (${q.geometry}) ${q.sha256}, held by ${q.origins.join(", ")}:`);
    out.push(`  owner <origin>: the designs of the other holders count nothing, and the owner's design counts`);
    out.push(`  nobody: a part nobody here designed, counted for none of the ${q.origins.length} holders`);
    out.push(`  each: every one of the ${q.origins.length} holders designed it independently, and each design counts`);
  }
  for (const p of d.openPairs ?? []) {
    out.push(`open author link: ${p.a} and ${p.b} (${p.reason}: ${p.evidence}, ${p.count}):`);
    out.push(`  same-author: the two count as one voter, so the figure has one voter fewer`);
    out.push(`  different: the figures that were withheld for this pair are published`);
  }
  for (const r of d.repostCandidates ?? []) out.push(`repost-site candidate: ${r.origin} (shares parts with ${r.copiesFrom.join(", ")}): repost-site folds its copies into the authors' designs`);
  for (const i of d.ignoredDecisions ?? []) out.push(`decision not applied: ${i}`);
  if (out.length === 1) out.push("nothing is open");
  return out;
}

export async function runReview(argv: string[], log: (s: string) => void = console.log): Promise<number> {
  try {
    const { review, data, reviewer } = parseReviewArgs(argv);
    const kb = await openBundleStore(dataPaths(data).db);
    if (review.kind === "list") {
      try {
        for (const l of await listOpen(kb.db)) log(l);
      } finally {
        await kb.db.close();
      }
      return 0;
    }
    try {
      await applyReview(kb.db, review, { reviewer: reviewer || process.env.USER || "", at: new Date().toISOString() });
    } finally {
      await kb.db.close();
    }
    log(review.kind === "pair" ? `recorded: ${review.a} and ${review.b}: ${review.decision}` : review.kind === "shape" ? `recorded: shape ${review.sha256}: ${review.decision}${review.origin ? ` ${review.origin}` : ""}` : `recorded: ${review.origin}: ${review.decision}`);
    return 0;
  } catch (e) {
    log(`Error: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runReview(process.argv.slice(2)).then((code) => process.exit(code));
}
