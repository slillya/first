// Forks (package 99 part B, section 10). A fork copies its parent repository; most of its files are the parent author's
// work. Counting a fork's unchanged files under the fork's owner would give one design as many votes as the project has
// forks, and the same-author check would not catch it: a file held by more than three origins is taken for a standard
// part and never reported. So a file is attributed by who made it, not by where it was found.
//
// What decides it first is whether the fork's own commits touched the file: the host's three-dot comparison of the
// parent's default branch with the fork's gives the commits ahead and the paths the fork's commits added or changed since
// the merge base. Today's trees alone cannot decide it, because most forks are stale: the parent may since have revised
// or deleted a part, and the fork's old copy is then in neither tree.
//   0. the comparison is known and the fork did not touch the path (or is 0 commits ahead) -> not the fork owner's:
//      the root's owner if its bytes are a file of the root, else the parent's owner. If its bytes are in neither tree it
//      is a stale revision: it counts nothing, and the maker's current file at that path (if any) stands for it;
//   1. bytes equal to a file of the root of the fork network (the host's "source")  -> the root's owner;
//   2. else bytes equal to a file of the parent                                      -> the parent's owner;
//   3. else changed, but the same part as the parent's file at the same path
//      (identity samePart at the counting resolution)                                 -> the parent's owner;
//   4. else (changed beyond that, or new)                                             -> the fork's owner.
// Cases 1 to 4 apply to the paths the fork did change, and to every file of a fork whose comparison is unknown. Within one
// fork network, case-4 files of forks with an unknown comparison are folded by shape class (forkNetworkRoles), so missing
// comparisons add at most one origin per shape class, never one per fork.
// "Equal bytes" is decided on the host's blob ids from the parent's and the root's file trees, which the collector
// records, so it holds whether or not the parent itself is in the collection. Forks of forks: only the parent and the root
// are compared; a file that came from an intermediate fork is attributed to the fork's owner (case 4), which errs towards
// one extra origin, not towards losing a design.

export interface ForkFile {
  /** The host's content id of the file (git blob sha). */
  blob: string;
  /** Path in the fork's tree; needed when the fork's comparison is known. */
  path?: string;
  /** Changed bytes, but the same part as the parent's file at the same path (identity samePart at the counting resolution). */
  samePartAsParent?: boolean;
}
export interface ForkHolder {
  /** Owner of the fork (an origin name, as for any repository). */
  owner: string;
  /** The fork's parent: its owner, the blob ids of its file tree and, for stale files, its tree as path -> blob id. */
  parent: { owner: string; blobs: ReadonlySet<string>; paths?: ReadonlyMap<string, string> };
  /** The root of the fork network, when the host names one other than the parent. */
  source?: { owner: string; blobs: ReadonlySet<string> };
  /** Commits of the fork not in the parent's default branch; null or absent when unknown. */
  aheadBy?: number | null;
  /** Paths the fork's own commits added or changed since the merge base; null or absent when unknown or cut off. */
  changedPaths?: ReadonlySet<string> | null;
}

export type ForkAttribution = "not-changed-by-fork" | "root-file" | "parent-file" | "same-part-as-parent" | "fork-owner";

export interface ForkFileOrigin {
  origin: string;
  why: ForkAttribution;
  /** Present for a stale revision (case 0, bytes in neither tree): the parent's current blob at that path, or null when
   *  the parent no longer holds the path. The stale file itself counts nothing. */
  stale?: { current: string | null };
}

/** The origin a file of a fork counts under, and why (see the header). */
export function forkFileOrigin(file: ForkFile, fork: ForkHolder): ForkFileOrigin {
  if (!file.blob) throw new Error("a fork's file needs its blob id");
  const untouched = fork.aheadBy === 0 || (fork.changedPaths != null && !fork.changedPaths.has(requirePath(file)));
  if (untouched) {
    if (fork.source && fork.source.blobs.has(file.blob)) return { origin: fork.source.owner, why: "not-changed-by-fork" };
    if (fork.parent.blobs.has(file.blob)) return { origin: fork.parent.owner, why: "not-changed-by-fork" };
    const path = requirePath(file);
    if (!fork.parent.paths) throw new Error(`a stale file (${path}) needs the parent's tree by path`);
    const current = fork.parent.paths.get(path) ?? null;
    const origin = current !== null && fork.source && fork.source.blobs.has(current) ? fork.source.owner : fork.parent.owner;
    return { origin, why: "not-changed-by-fork", stale: { current } };
  }
  if (fork.source && fork.source.blobs.has(file.blob)) return { origin: fork.source.owner, why: "root-file" };
  if (fork.parent.blobs.has(file.blob)) return { origin: fork.parent.owner, why: "parent-file" };
  if (file.samePartAsParent) return { origin: fork.parent.owner, why: "same-part-as-parent" };
  return { origin: fork.owner, why: "fork-owner" };
}

function requirePath(file: ForkFile): string {
  if (!file.path) throw new Error("a fork with a known comparison needs each file's path");
  return file.path;
}

/** One attributed file of one fork network, as forkNetworkRoles takes it. */
export interface NetworkFile {
  /** The fork's owner. */
  fork: string;
  /** When the fork was made (ISO date); orders the fold of unknown comparisons, then the owner name. */
  forkCreated: string;
  /** Whether the fork's comparison was known (changedPaths not null, or aheadBy 0). */
  comparisonKnown: boolean;
  path: string;
  blob: string;
  /** The shape class the collection merges copies by. */
  shapeClass: string;
  attribution: ForkFileOrigin;
}

export type NetworkRole =
  /** an item and a route of the maker's design that holds these bytes */
  | { role: "maker-holding"; origin: string }
  /** a stale revision: counts nothing; the maker's current file at the path (if any) stands for it */
  | { role: "stale-revision"; origin: string; current: string | null }
  /** a design of the fork's owner */
  | { role: "own-design"; origin: string }
  /** an unknown-comparison copy of a shape class another fork of the network already holds: an item of that design */
  | { role: "folded"; origin: string; into: string };

/**
 * The role of each attributed file of one fork network, and the maker files the collection needs (current blobs that
 * stand for stale revisions; the builder fetches each once when the maker is not in the collection).
 */
export function forkNetworkRoles(files: readonly NetworkFile[]): { roles: NetworkRole[]; makerCurrent: { origin: string; blob: string }[] } {
  const roles: NetworkRole[] = new Array(files.length);
  const makerCurrent = new Map<string, { origin: string; blob: string }>();
  const unknownByClass = new Map<string, number[]>();
  files.forEach((f, i) => {
    const a = f.attribution;
    if (a.stale) {
      roles[i] = { role: "stale-revision", origin: a.origin, current: a.stale.current };
      if (a.stale.current !== null) makerCurrent.set(`${a.origin}\u0000${a.stale.current}`, { origin: a.origin, blob: a.stale.current });
    } else if (a.why !== "fork-owner") {
      roles[i] = { role: "maker-holding", origin: a.origin };
    } else if (f.comparisonKnown) {
      roles[i] = { role: "own-design", origin: a.origin };
    } else {
      const list = unknownByClass.get(f.shapeClass) ?? [];
      list.push(i);
      unknownByClass.set(f.shapeClass, list);
    }
  });
  for (const list of unknownByClass.values()) {
    const first = [...list].sort((x, y) => cmp(files[x].forkCreated, files[y].forkCreated) || cmp(files[x].fork, files[y].fork))[0];
    for (const i of list) {
      roles[i] = files[i].fork === files[first].fork
        ? { role: "own-design", origin: files[i].attribution.origin }
        : { role: "folded", origin: files[i].attribution.origin, into: files[first].fork };
    }
  }
  return { roles, makerCurrent: [...makerCurrent.values()] };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------------------------------------------------------------
// Round 5c: path lineage (section 10, amended). forkFileOrigin and forkNetworkRoles above answer "who made these bytes";
// the build now uses forkNetworkLineage below, which answers "is this file the fork owner's own design". Requirement:
// whatever recorded input is missing and whatever the forks did to the maker's files, the origins a fork network adds
// beyond its makers must not grow with the number of forks. A file a fork derived from a maker's file is not an
// independent design (its holes are the maker's decision, copied). In order, for one file of one fork:
//   a. bytes of a file of the root (source)                  -> maker-copy of the root's owner (a holding);
//   b. a path the root's tree holds                          -> maker-variant of the root's owner (counts nothing);
//   c. bytes of a file of the parent                         -> maker-copy of the parent's owner (a holding);
//   d. a path the parent's tree holds                        -> maker-variant of the parent's owner (counts nothing);
//      in c and d, when the root differs from the parent and its tree is not recorded, the root's owner stands in;
//   e. the parent's tree is not recorded                     -> stand-in: a holding of the root's owner;
//   f. the fork's comparison is known and it did not touch the path (a stale revision of a path the maker deleted)
//                                                            -> maker-variant with no current file (counts nothing);
//   g. otherwise (a new path, new bytes): a candidate. Its shape class decides: a class of a maker's file (collected, or
//      copied or stood-in within the network) folds into that maker; a class several forks hold folds into the fork made
//      first (then by owner name); a class no one else holds is the fork owner's own design.
// A maker-variant counts nothing: the maker's current file at that path stands for the design (makerCurrent lists it).
// ---------------------------------------------------------------------------------------------------------------------

/** A repository's tree as path -> blob id, or null when it was not recorded. */
export interface LineageTree { owner: string; paths: ReadonlyMap<string, string> | null }
export interface LineageFork {
  repo: string;
  owner: string;
  /** When the fork was made (ISO date); orders folds, then the owner name. */
  created: string;
  parent: LineageTree;
  /** The root of the network when it differs from the parent. */
  source?: LineageTree;
  aheadBy?: number | null;
  changedPaths?: ReadonlySet<string> | null;
}
export interface LineageFile { fork: LineageFork; path: string; blob: string; shapeClass: string }

export type LineageRole =
  /** the maker's bytes: a holding of the maker's design */
  | { role: "maker-copy"; origin: string }
  /** derived from the maker's file at that path (re-saved, revised, stale): counts nothing; `current` stands for it */
  | { role: "maker-variant"; origin: string; current: string | null }
  /** undecidable (a tree not recorded): a holding of the root's owner, who stands in for the network's makers */
  | { role: "stand-in"; origin: string; missing: "parent-tree" | "source-tree" }
  /** a part the fork owner added that is no copy or variant of anyone's in the network */
  | { role: "own-design"; origin: string }
  /** a new path whose shape class a maker or an earlier fork holds: a holding of that origin's design */
  | { role: "folded"; origin: string; into: string; why: "maker-shape" | "other-fork-shape" };

const blobSets = new WeakMap<ReadonlyMap<string, string>, Set<string>>();
const blobsOf = (paths: ReadonlyMap<string, string>): Set<string> => {
  let s = blobSets.get(paths);
  if (!s) blobSets.set(paths, (s = new Set(paths.values())));
  return s;
};

/** The lineage step (a to f) for one file, or null for a candidate (g). */
function lineageOf(file: LineageFile): Exclude<LineageRole, { role: "own-design" | "folded" }> | null {
  const { fork, path, blob } = file;
  if (!blob || !path) throw new Error("a fork's file needs its path and blob id");
  const distinct = fork.source !== undefined;
  const S = fork.source ?? fork.parent;
  const P = fork.parent;
  if (S.paths) {
    if (blobsOf(S.paths).has(blob)) return { role: "maker-copy", origin: S.owner };
    if (S.paths.has(path)) return { role: "maker-variant", origin: S.owner, current: S.paths.get(path)! };
  }
  const rootMissing = distinct && !S.paths;
  if (P.paths) {
    if (blobsOf(P.paths).has(blob)) return rootMissing ? { role: "stand-in", origin: S.owner, missing: "source-tree" } : { role: "maker-copy", origin: P.owner };
    if (P.paths.has(path)) return { role: "maker-variant", origin: rootMissing ? S.owner : P.owner, current: P.paths.get(path)! };
  } else {
    return { role: "stand-in", origin: S.owner, missing: "parent-tree" };
  }
  const untouched = fork.aheadBy === 0 || (fork.changedPaths != null && !fork.changedPaths.has(path));
  if (untouched) return { role: "maker-variant", origin: rootMissing ? S.owner : P.owner, current: null };
  return null;
}

/**
 * Roles of the files of one fork network (see the round 5c header). `makerShapes` maps the shape classes of the files
 * the network's makers hold in the collection (apart from forks) to the maker's origin.
 */
export function forkNetworkLineage(
  files: readonly LineageFile[],
  makerShapes: ReadonlyMap<string, string> = new Map(),
): { roles: LineageRole[]; makerCurrent: { origin: string; blob: string }[] } {
  const roles: LineageRole[] = new Array(files.length);
  const shapes = new Map(makerShapes);
  const candidates: number[] = [];
  const current = new Map<string, { origin: string; blob: string }>();
  files.forEach((f, i) => {
    const r = lineageOf(f);
    if (!r) return void candidates.push(i);
    roles[i] = r;
    if (r.role === "maker-copy" || r.role === "stand-in") { if (!shapes.has(f.shapeClass)) shapes.set(f.shapeClass, r.origin); }
    else if (r.current !== null) current.set(`${r.origin}\u0000${r.current}`, { origin: r.origin, blob: r.current });
  });
  const byClass = new Map<string, number[]>();
  for (const i of candidates) (byClass.get(files[i].shapeClass) ?? byClass.set(files[i].shapeClass, []).get(files[i].shapeClass)!).push(i);
  for (const [cls, list] of byClass) {
    const maker = shapes.get(cls);
    if (maker !== undefined) {
      for (const i of list) roles[i] = { role: "folded", origin: files[i].fork.owner, into: maker, why: "maker-shape" };
      continue;
    }
    const first = [...list].sort((x, y) => cmp(files[x].fork.created, files[y].fork.created) || cmp(files[x].fork.owner, files[y].fork.owner))[0];
    const owner = files[first].fork.owner;
    for (const i of list) {
      roles[i] = files[i].fork.owner === owner ? { role: "own-design", origin: owner } : { role: "folded", origin: files[i].fork.owner, into: owner, why: "other-fork-shape" };
    }
  }
  return { roles, makerCurrent: [...current.values()] };
}
