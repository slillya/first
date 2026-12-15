// A person's decisions about the seen-before counts (package 99 part B, 3.4), written to the review tables:
//   tsx pipeline/counts/review.ts [--data <dir>] [--reviewer <name>] --pair <a> <b> same-author|different
//   tsx pipeline/counts/review.ts [--data <dir>] [--reviewer <name>] --origin <o> repost-site|not-repost-site
// (the package script is "counts:review": npm run counts:review -- --pair a b same-author). A same-author decision also writes
// the group: its id is grp: and the smaller origin name, merged transitively. The figures are built again by the next bundle step.
import { dataPaths } from "../../knowledge/bundle/paths";
import type { SqlDriver } from "../../knowledge/driver";
import { openBundleStore } from "../ingest/db";
import { groupsOf } from "./build";

export type Review =
  | { kind: "pair"; a: string; b: string; decision: "same-author" | "different" }
  | { kind: "origin"; origin: string; decision: "repost-site" | "not-repost-site" };

/** Write one decision. A pair is stored with its smaller name first; a decision about the same pair replaces the earlier one. */
export async function applyReview(db: SqlDriver, r: Review, who: { reviewer: string; at: string; note?: string }): Promise<void> {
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
    } else throw new Error(`unexpected argument "${a}"`);
  }
  if (!review) throw new Error("give --pair a b same-author|different or --origin o repost-site|not-repost-site");
  return { review, ...(data ? { data } : {}), reviewer };
}

export async function runReview(argv: string[], log: (s: string) => void = console.log): Promise<number> {
  try {
    const { review, data, reviewer } = parseReviewArgs(argv);
    const kb = await openBundleStore(dataPaths(data).db);
    try {
      await applyReview(kb.db, review, { reviewer: reviewer || process.env.USER || "", at: new Date().toISOString() });
    } finally {
      await kb.db.close();
    }
    log(review.kind === "pair" ? `recorded: ${review.a} and ${review.b}: ${review.decision}` : `recorded: ${review.origin}: ${review.decision}`);
    return 0;
  } catch (e) {
    log(`Error: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runReview(process.argv.slice(2)).then((code) => process.exit(code));
}
