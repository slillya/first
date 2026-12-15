// Forks in the counts build (specification section 10). The rule itself is src/counts/forks.ts (forkFileOrigin, forkNetworkRoles).
// This file records what the rule needs (the fork's parent and root, the trees, the paths and blob ids of the fork's files) and applies
// its answer to the holdings before the collection is assembled: a file of a fork counts under whoever made it.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { SqlDriver } from "../../knowledge/driver";
import type { ManifestEntry } from "../collect/types";
import { forkFileOrigin, forkNetworkRoles, type ForkHolder, type NetworkFile } from "../../src/counts";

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

export interface HoldingLike { file_id: number; origin: string; route: string; item_url: string; source_class: string; process: string; domain: string }

export interface ForkReport {
  /** Forks whose files were attributed. */
  attributed: number;
  /** Forks left under their own owner, because the parent's tree was not recorded. */
  withoutTrees: string[];
  /** Files that count under another origin than the fork's owner. */
  reattributed: number;
  /** Stale revisions, which count nothing. */
  stale: number;
  /** Files folded into another fork's design (comparison unknown). */
  folded: number;
  /** The maker's current files that stand for stale revisions and that nobody has collected (needing a download, which the build does not make). */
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
 * `samePartAsParent` is the answer to case 3 for a file, when the caller has the parent's file at that path (none is fetched here).
 */
export async function applyForks(db: SqlDriver, holdings: readonly HoldingLike[], analysed: ReadonlySet<number>, classOf: (fileId: number) => string, samePartAsParent?: (repo: string, filePath: string, fileId: number) => boolean): Promise<ForkResult> {
  const report: ForkReport = { attributed: 0, withoutTrees: [], reattributed: 0, stale: 0, folded: 0, makerCurrentMissing: [] };
  const out: ForkResult = { holdings: [...holdings], entries: new Map(), created: new Set(), report };
  const forks = await db.all<{ repo: string; origin: string; parent: string; source: string; created: string; ahead_by: number | null; changed_paths: string | null }>("SELECT * FROM count_forks ORDER BY repo");
  if (!forks.length) return out;
  const files = await db.all<{ file_id: number; origin: string; route: string; repo: string; path: string; blob: string }>("SELECT * FROM count_fork_files ORDER BY file_id, repo, path");
  const treeRows = await db.all<{ repo: string; path: string; blob: string }>("SELECT repo, path, blob FROM count_trees");
  const trees = new Map<string, Map<string, string>>();
  for (const t of treeRows) (trees.get(t.repo) ?? trees.set(t.repo, new Map()).get(t.repo)!).set(t.path, t.blob);

  const forkOf = new Map(forks.map((f) => [f.repo, f]));
  const mine = files.filter((f) => forkOf.has(f.repo) && analysed.has(f.file_id));
  // the holdings that exist apart from the fork files: they tell whether a maker is in the collection
  const forkKey = (fid: number, origin: string, route: string) => `${fid}\u0000${origin}\u0000${route}`;
  const taken = new Set<string>();
  const decided: { file: (typeof mine)[number]; fork: (typeof forks)[number]; nf: NetworkFile }[] = [];
  const skipped = new Set<string>();
  for (const f of mine) {
    const fork = forkOf.get(f.repo)!;
    const parentTree = trees.get(fork.parent);
    if (!parentTree) {
      if (!skipped.has(fork.repo)) report.withoutTrees.push(fork.repo);
      skipped.add(fork.repo);
      continue;
    }
    const sourceTree = fork.source !== fork.parent ? trees.get(fork.source) : undefined;
    const holder: ForkHolder = {
      owner: fork.origin,
      parent: { owner: ownerOf(fork.parent), blobs: new Set(parentTree.values()), paths: parentTree },
      ...(sourceTree ? { source: { owner: ownerOf(fork.source), blobs: new Set(sourceTree.values()) } } : {}),
      aheadBy: fork.ahead_by,
      changedPaths: fork.changed_paths ? new Set(JSON.parse(fork.changed_paths) as string[]) : null,
    };
    const attribution = forkFileOrigin({ blob: f.blob, path: f.path, samePartAsParent: samePartAsParent?.(fork.repo, f.path, f.file_id) }, holder);
    const known = fork.ahead_by === 0 || holder.changedPaths != null;
    decided.push({ file: f, fork, nf: { fork: fork.origin, forkCreated: fork.created, comparisonKnown: known, path: f.path, blob: f.blob, shapeClass: classOf(f.file_id), attribution } });
    taken.add(forkKey(f.file_id, f.origin, f.route));
  }
  if (!decided.length) return out;

  // holdings apart from the fork files
  const base = holdings.filter((h) => !taken.has(forkKey(h.file_id, h.origin, h.route)));
  const present = new Set(base.filter((h) => analysed.has(h.file_id)).map((h) => h.origin));
  const result: HoldingLike[] = [...base];
  const addEntry = (origin: string, route: string) => (out.entries.get(origin) ?? out.entries.set(origin, new Set()).get(origin)!).add(route);

  const byNetwork = new Map<string, typeof decided>();
  for (const d of decided) (byNetwork.get(d.fork.source) ?? byNetwork.set(d.fork.source, []).get(d.fork.source)!).push(d);
  for (const group of byNetwork.values()) {
    const { roles, makerCurrent } = forkNetworkRoles(group.map((g) => g.nf));
    for (const m of makerCurrent) report.makerCurrentMissing.push(m);
    const attributed = new Set<string>();
    group.forEach((g, i) => {
      const role = roles[i];
      const h = holdings.find((x) => x.file_id === g.file.file_id && x.origin === g.file.origin && x.route === g.file.route)!;
      attributed.add(g.fork.repo);
      if (role.role === "stale-revision") {
        report.stale++;
      } else if (role.role === "own-design") {
        result.push(h);
        addEntry(g.fork.origin, g.file.route);
      } else if (role.role === "folded") {
        report.folded++;
        result.push({ ...h, origin: role.into });
      } else {
        report.reattributed++;
        const maker = role.origin;
        const makerAbsent = !present.has(maker);
        if (makerAbsent) {
          out.created.add(maker);
          result.push({ ...h, origin: maker, route: "browse" });
          addEntry(maker, "browse");
        }
        result.push({ ...h, origin: maker });
        addEntry(maker, g.file.route);
      }
    });
    report.attributed += attributed.size;
  }
  out.holdings = result;
  report.makerCurrentMissing = [...new Map(report.makerCurrentMissing.map((m) => [`${m.origin}\u0000${m.blob}`, m])).values()];
  return out;
}
