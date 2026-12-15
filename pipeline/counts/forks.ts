// Forks in the counts build (specification section 10). The rule itself is src/counts/forks.ts (forkFileOrigin, forkNetworkRoles).
// This file records what the rule needs (the fork's parent and root, the trees, the paths and blob ids of the fork's files) and applies
// its answer to the holdings before the collection is assembled. Rounds 5c and 5d: path lineage (forkNetworkLineage): a file a fork derived
// from a maker's file is the maker's, and the origins a network adds beyond its makers do not grow with the number of forks.
// Round 6 (section 11): a holding the rule gives to anyone but the network's root owner (a fork owner's own part, a part of a
// parent that holds bytes the root does not, a fold into either) is marked questioned ("fork-design"): it is not in any
// figure until the owner decides that origin is an independent author. A stand-in holding is certain, except when the root's
// owner is in the collection and does not hold the stand-in's shape class itself ("stand-in-new-shape").
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { SqlDriver } from "../../knowledge/driver";
import type { ManifestEntry } from "../collect/types";
import { forkNetworkLineage, type LineageFile, type LineageFork, type LineageTree, type QuestionedReason } from "../../src/counts";

/** What the collector records on a fork's clone entry (meta.fork). */
export interface ForkMeta {
  parent: string;
  source: string;
  created: string;
  aheadBy: number | null;
  changedPaths: string[] | null;
}

/** The host's content id of a file: the SHA-1 of "blob <size>", a NUL byte and the bytes. */
export const gitBlobId = (bytes: Uint8Array): string => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

const lc = (s: string): string => s.trim().toLowerCase();
const ownerOf = (repo: string): string => lc(repo.split("/")[0] ?? "");

/** The fork declaration of a manifest entry, or null. */
export function forkMetaOf(meta: Record<string, unknown> | undefined): ForkMeta | null {
  const f = meta?.fork as Record<string, unknown> | undefined;
  if (!f || typeof f.parent !== "string" || !f.parent.includes("/")) return null;
  const source = typeof f.source === "string" && f.source.includes("/") ? f.source : f.parent;
  const paths = Array.isArray(f.changedPaths) ? f.changedPaths.filter((x): x is string => typeof x === "string") : null;
  return { parent: lc(f.parent), source: lc(source), created: typeof f.created === "string" ? f.created : "", aheadBy: typeof f.aheadBy === "number" ? f.aheadBy : null, changedPaths: paths };
}

/** The repository a clone entry holds, as owner/repo in lower case, or null. */
export function repoOfEntry(e: { meta?: Record<string, unknown> }): string | null {
  const m = e.meta ?? {};
  return typeof m.owner === "string" && typeof m.repo === "string" ? lc(`${m.owner}/${m.repo}`) : null;
}

/** Record that a counted file is a file of a fork, with its path and blob id. */
export async function addForkFile(db: SqlDriver, fileId: number, origin: string, route: string, repo: string, filePath: string, blob: string): Promise<void> {
  await db.run("INSERT OR IGNORE INTO count_fork_files (file_id, origin, route, repo, path, blob) VALUES (?, ?, ?, ?, ?, ?)", [fileId, origin, route, repo, filePath, blob]);
}

/** The blobs of a git tree listing as the host gives it. */
export function treeEntries(json: unknown): { path: string; blob: string }[] {
  const t = (json as { tree?: { path?: unknown; type?: unknown; sha?: unknown }[] } | null)?.tree;
  if (!Array.isArray(t)) return [];
  return t.filter((x) => x.type === "blob" && typeof x.path === "string" && typeof x.sha === "string").map((x) => ({ path: x.path as string, blob: x.sha as string }));
}

/**
 * Write the fork rows from the clone entries of the manifest and the tree listings of the parents and roots they name.
 * The trees are read from the data folder; nothing is fetched. Returns the number of forks recorded.
 */
export async function syncForks(db: SqlDriver, root: string, manifest: readonly ManifestEntry[]): Promise<number> {
  const forks = new Map<string, { origin: string; f: ForkMeta }>();
  for (const e of manifest) {
    if (e.meta?.kind !== "clone") continue;
    const f = forkMetaOf(e.meta);
    const repo = repoOfEntry(e);
    if (f && repo) forks.set(repo, { origin: ownerOf(repo), f });
  }
  for (const [repo, { origin, f }] of forks) {
    await db.run("INSERT OR REPLACE INTO count_forks (repo, origin, parent, source, created, ahead_by, changed_paths) VALUES (?, ?, ?, ?, ?, ?, ?)", [repo, origin, f.parent, f.source, f.created, f.aheadBy, f.changedPaths ? JSON.stringify([...f.changedPaths].sort()) : null]);
  }
  const needed = new Set([...forks.values()].flatMap(({ f }) => [f.parent, f.source]));
  for (const e of manifest) {
    if (e.meta?.kind !== "tree") continue;
    const repo = repoOfEntry(e);
    if (!repo || !needed.has(repo) || !e.path) continue;
    let json: unknown;
    try {
      json = JSON.parse((await readFile(path.join(root, e.path))).toString("utf8"));
    } catch {
      continue;
    }
    await db.run("DELETE FROM count_trees WHERE repo = ?", [repo]);
    for (const t of treeEntries(json)) await db.run("INSERT OR REPLACE INTO count_trees (repo, path, blob) VALUES (?, ?, ?)", [repo, t.path, t.blob]);
  }
  return forks.size;
}

export interface HoldingLike {
  file_id: number; origin: string; route: string; item_url: string; source_class: string; process: string; domain: string;
  /** Section 11: set on a holding the fork rule made whose independence is in question. */
  questioned?: QuestionedReason;
}

export interface ForkReport {
  /** Forks whose files were attributed. */
  attributed: number;
  /** Forks whose parent's tree was not recorded: their files went to the root's owner as a stand-in (fetch the tree). */
  withoutTrees: string[];
  /** Forks of a root other than the parent whose root tree was not recorded: the root's owner stood in for the parent's files. */
  withoutSourceTrees: string[];
  /** Files that count under another origin than the fork's owner (copies, stand-ins and folds). */
  reattributed: number;
  /** Files that count nothing: re-saved, changed or stale versions of a maker's file at a maker's path. */
  stale: number;
  /** Files given to the root's owner because a tree was missing. */
  standIn: number;
  /** Section 11: holdings the rule made that are questioned (a fork owner's or a parent's design, a stand-in of a new shape). */
  questioned: number;
  /** New-path files folded into a maker's or an earlier fork's design by shape class. */
  folded: number;
  /** The maker's current files that stand for variants and that nobody collected: the maker is not in the collection and no
   *  fork holds those bytes. Until the collector fetches them (a follow-up that reads this list), nothing counts for that path. */
  makerCurrentMissing: { origin: string; blob: string }[];
}

export interface ForkResult {
  holdings: HoldingLike[];
  /** Routes to add to the entry routes of an origin. */
  entries: Map<string, Set<string>>;
  /** Origins the attribution created (makers that are not in the collection): all authors. */
  created: Set<string>;
  report: ForkReport;
}

/**
 * Apply the fork rule to the holdings. `analysed` holds the files that were read; `classOf` gives a file's shape class.
 * The last parameter is kept for the build's call and is not used: path lineage replaced the download of case 3.
 */
export async function applyForks(db: SqlDriver, holdings: readonly HoldingLike[], analysed: ReadonlySet<number>, classOf: (fileId: number) => string, _samePartAsParent?: (repo: string, filePath: string, fileId: number) => boolean): Promise<ForkResult> {
  const report: ForkReport = { attributed: 0, withoutTrees: [], withoutSourceTrees: [], reattributed: 0, stale: 0, standIn: 0, questioned: 0, folded: 0, makerCurrentMissing: [] };
  const out: ForkResult = { holdings: [...holdings], entries: new Map(), created: new Set(), report };
  const forks = await db.all<{ repo: string; origin: string; parent: string; source: string; created: string; ahead_by: number | null; changed_paths: string | null }>("SELECT * FROM count_forks ORDER BY repo");
  if (!forks.length) return out;
  const files = await db.all<{ file_id: number; origin: string; route: string; repo: string; path: string; blob: string }>("SELECT * FROM count_fork_files ORDER BY file_id, repo, path");
  const treeRows = await db.all<{ repo: string; path: string; blob: string }>("SELECT repo, path, blob FROM count_trees");
  const trees = new Map<string, Map<string, string>>();
  for (const t of treeRows) (trees.get(t.repo) ?? trees.set(t.repo, new Map()).get(t.repo)!).set(t.path, t.blob);
  const treeOf = new Map<string, LineageTree>();
  const tree = (repo: string): LineageTree => treeOf.get(repo) ?? treeOf.set(repo, { owner: ownerOf(repo), paths: trees.get(repo) ?? null, repo }).get(repo)!;

  const forkOf = new Map<string, LineageFork>();
  for (const f of forks) {
    forkOf.set(f.repo, {
      repo: f.repo, owner: f.origin, created: f.created, parent: tree(f.parent),
      ...(f.source !== f.parent ? { source: tree(f.source) } : {}),
      aheadBy: f.ahead_by, changedPaths: f.changed_paths ? new Set(JSON.parse(f.changed_paths) as string[]) : null,
    });
  }
  const sourceOf = new Map(forks.map((f) => [f.repo, f.source]));
  const mine = files.filter((f) => forkOf.has(f.repo) && analysed.has(f.file_id));
  if (!mine.length) return out;
  const forkKey = (fid: number, origin: string, route: string) => `${fid}\u0000${origin}\u0000${route}`;
  const taken = new Set(mine.map((f) => forkKey(f.file_id, f.origin, f.route)));
  // holdings apart from the fork files: they tell whether a maker is in the collection, and its shape classes
  const base = holdings.filter((h) => !taken.has(forkKey(h.file_id, h.origin, h.route)));
  const present = new Set(base.filter((h) => analysed.has(h.file_id)).map((h) => h.origin));
  const forkBlobs = new Set(mine.map((f) => f.blob));
  // family hashes of solids (the build merges one family into one design within an origin; across a network it marks a variant)
  const familyOf = new Map((await db.all<{ file_id: number; family: string | null }>("SELECT s.file_id, s.family FROM count_shapes s JOIN count_files f ON f.file_id = s.file_id WHERE f.geometry = 'solid' AND s.family IS NOT NULL")).map((r) => [r.file_id, r.family]));
  const forkOwners = new Set(forks.map((f) => f.origin));
  const result: HoldingLike[] = [...base];
  const addEntry = (origin: string, route: string) => (out.entries.get(origin) ?? out.entries.set(origin, new Set()).get(origin)!).add(route);
  const holdingOf = new Map(holdings.map((h) => [forkKey(h.file_id, h.origin, h.route), h]));
  const asHolding = (g: (typeof mine)[number], origin: string, questioned?: QuestionedReason) => {
    const h = holdingOf.get(forkKey(g.file_id, g.origin, g.route))!;
    if (!present.has(origin) && !forkOwners.has(origin) && !out.created.has(origin)) {
      out.created.add(origin);
      addEntry(origin, "browse");
    }
    const { questioned: _q, ...plain } = h;
    result.push({ ...plain, origin, ...(questioned ? { questioned } : {}) });
    addEntry(origin, g.route);
  };

  const byNetwork = new Map<string, typeof mine>();
  for (const f of mine) {
    const s = sourceOf.get(f.repo)!;
    (byNetwork.get(s) ?? byNetwork.set(s, []).get(s)!).push(f);
  }
  const missingCurrent = new Map<string, { origin: string; blob: string }>();
  for (const [network, group] of [...byNetwork].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    // the network's root owner: the only origin whose designs the network gives for certain (section 11.1)
    const rootOwner = ownerOf(network);
    const rootClasses = new Set(base.filter((h) => h.origin === rootOwner && analysed.has(h.file_id)).map((h) => classOf(h.file_id)));
    const makers = new Set<string>();
    for (const g of group) {
      const fk = forkOf.get(g.repo)!;
      makers.add(fk.parent.owner);
      if (fk.source) makers.add(fk.source.owner);
    }
    const makerShapes = new Map<string, string>();
    const makerFamilies = new Map<string, string>();
    for (const h of base) {
      if (!makers.has(h.origin) || !analysed.has(h.file_id)) continue;
      if (!makerShapes.has(classOf(h.file_id))) makerShapes.set(classOf(h.file_id), h.origin);
      const fam = familyOf.get(h.file_id);
      if (fam && !makerFamilies.has(fam)) makerFamilies.set(fam, h.origin);
    }
    const lf: LineageFile[] = group.map((g) => ({ fork: forkOf.get(g.repo)!, path: g.path, blob: g.blob, shapeClass: classOf(g.file_id), family: familyOf.get(g.file_id) ?? null }));
    const { roles, makerCurrent } = forkNetworkLineage(lf, makerShapes, makerFamilies);
    const attributed = new Set<string>();
    group.forEach((g, i) => {
      const r = roles[i];
      attributed.add(g.repo);
      if (r.role === "maker-variant") report.stale++;
      else if (r.role === "own-design") {
        report.questioned++;
        asHolding(g, r.origin, "fork-design");
      }
      else {
        report.reattributed++;
        if (r.role === "stand-in") {
          report.standIn++;
          const list = r.missing === "parent-tree" ? report.withoutTrees : report.withoutSourceTrees;
          if (!list.includes(g.repo)) list.push(g.repo);
        }
        if (r.role === "folded") report.folded++;
        const to = r.role === "folded" ? r.into : r.origin;
        const q: QuestionedReason | undefined = to !== rootOwner ? "fork-design"
          : r.role === "stand-in" && present.has(rootOwner) && !rootClasses.has(classOf(g.file_id)) ? "stand-in-new-shape" : undefined;
        if (q) report.questioned++;
        asHolding(g, to, q);
      }
    });
    for (const m of makerCurrent) if (!present.has(m.origin) && !forkBlobs.has(m.blob)) missingCurrent.set(`${m.origin}\u0000${m.blob}`, m);
    report.attributed += attributed.size;
  }
  out.holdings = result;
  report.makerCurrentMissing = [...missingCurrent.values()];
  return out;
}
