// Forks (package 99 part B, section 10). A fork copies its parent repository; most of its files are the parent author's
// work. Counting a fork's unchanged files under the fork's owner would give one design as many votes as the project has
// forks, and the same-author check would not catch it: a file held by more than three origins is taken for a standard
// part and never reported. So a file is attributed by who made it, not by where it was found:
//   1. bytes equal to a file of the root of the fork network (the host's "source")  -> the root's owner;
//   2. else bytes equal to a file of the parent                                      -> the parent's owner;
//   3. else changed, but the same part as the parent's file at the same path
//      (identity samePart at the counting resolution)                                 -> the parent's owner;
//   4. else (changed beyond that, or new)                                             -> the fork's owner.
// "Equal bytes" is decided on the host's blob ids from the parent's and the root's file trees, which the collector
// records, so it holds whether or not the parent itself is in the collection. The attributed file is then a holding (an
// item and a route) of that owner's design, merged by shape class like any copy; the fork adds no design of its own.
// Forks of forks: only the parent and the root are compared (intermediate forks are not fetched); a file that came from
// an intermediate fork is attributed to the fork's owner (rule 4), which errs towards one extra origin, not towards losing
// a design.

export interface ForkFile {
  /** The host's content id of the file (git blob sha). */
  blob: string;
  /** Changed bytes, but the same part as the parent's file at the same path (identity samePart at the counting resolution). */
  samePartAsParent?: boolean;
}
export interface ForkHolder {
  /** Owner of the fork (an origin name, as for any repository). */
  owner: string;
  /** The fork's parent: its owner and the blob ids of its file tree. */
  parent: { owner: string; blobs: ReadonlySet<string> };
  /** The root of the fork network, when the host names one other than the parent. */
  source?: { owner: string; blobs: ReadonlySet<string> };
}

export type ForkAttribution = "root-file" | "parent-file" | "same-part-as-parent" | "fork-owner";

/** The origin a file of a fork counts under, and why (see the header). */
export function forkFileOrigin(file: ForkFile, fork: ForkHolder): { origin: string; why: ForkAttribution } {
  if (!file.blob) throw new Error("a fork's file needs its blob id");
  if (fork.source && fork.source.blobs.has(file.blob)) return { origin: fork.source.owner, why: "root-file" };
  if (fork.parent.blobs.has(file.blob)) return { origin: fork.parent.owner, why: "parent-file" };
  if (file.samePartAsParent) return { origin: fork.parent.owner, why: "same-part-as-parent" };
  return { origin: fork.owner, why: "fork-owner" };
}
