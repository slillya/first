// The guard for the owner's real data (the shop profile now; the private inbox and the parts registry later).
// The repository is public: a file that holds real owner data must never lie inside it, and never inside any other git working tree
// (a second clone, a worktree), because a working tree is something that gets committed and pushed.
//
// The rule, for a file that is not marked "fictitious": true:
//   - its path, both as written (made absolute) and by its real path (every link followed), lies under no git working tree: no
//     ancestor directory holds a ".git" entry (a directory, or a file as in a git worktree), and it is not under the root of this
//     repository, taken as written and by its own real path (the root rule also covers a copy of the tree that has no ".git");
//   - the file has no second hard link (a second name could sit in a repository);
//   - nothing changed between the check before the read and the check after it (same real path, same file).
// A file marked fictitious is exempt: a fixture inside the repository is the whole point of the mark.
// What the rule cannot see (stated limits):
//   - a working tree whose git directory is kept elsewhere (for instance a ".git" removed, or a worktree set up so that no ".git"
//     entry exists in any ancestor directory) is not detected;
//   - the folder of a bare repository is not a working tree (nothing there is committed from it) and is not refused;
//   - bind mounts and other mounts of a directory inside a repository are not seen (the real path of a file there is the mount's
//     path, outside any ".git").
// A copy of the file made by hand is a copy.
// Nothing here puts the file's content, key or path into a message: only numbers (line and column) and the error code.
import { closeSync, existsSync, fstatSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const FOLD_CASE = process.platform === "darwin" || process.platform === "win32";
const fold = (s: string): string => (FOLD_CASE ? s.toLowerCase() : s);
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const realOf = (p: string): string | undefined => {
  try {
    return realpathSync(p);
  } catch {
    return undefined;
  }
};
const lies = (file: string, root: string): boolean => {
  const rel = relative(fold(root), fold(file));
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
};
/** True when some ancestor directory of `file` holds a ".git" entry (directory or file). */
const underGitDirectory = (file: string): boolean => {
  for (let d = dirname(file); ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) return true;
    if (dirname(d) === d) return false;
  }
};

/** Whether the path lies inside this repository or any git working tree, by its written form or its real path. */
export function insideGitWorkingTree(file: string): boolean {
  const roots = [REPO_ROOT];
  const realRoot = realOf(REPO_ROOT);
  if (realRoot !== undefined && realRoot !== REPO_ROOT) roots.push(realRoot);
  const forms = [resolve(file)];
  const real = realOf(file);
  if (real !== undefined && real !== forms[0]) forms.push(real);
  return forms.some((f) => underGitDirectory(f) || roots.some((r) => lies(f, r)));
}

export type OwnerPathRefusal = "inside-git-working-tree" | "second-name" | "changed-while-reading";
export type OwnerPathVerdict = { ok: true } | { ok: false; reason: OwnerPathRefusal; message: string };
const MESSAGES: Record<OwnerPathRefusal, string> = {
  "inside-git-working-tree": "the file is inside a git working tree; real owner data must live outside any repository, for instance on the DezeignerV1 drive under owner/",
  "second-name": "the file has a second name; keep real owner data as a single file on the data drive",
  "changed-while-reading": "the file changed while it was being read",
};
const refuse = (reason: OwnerPathRefusal): OwnerPathVerdict => ({ ok: false, reason, message: MESSAGES[reason] });

/** May this path hold real owner data? Outside every git working tree (by real path), no second hard link; a file marked
 * fictitious is exempt. (For a file that is read, use readOwnerJson: it checks before and after the read.) */
export function mayHoldRealOwnerData(path: string, options: { fictitious?: boolean } = {}): OwnerPathVerdict {
  if (options.fictitious === true) return { ok: true };
  if (insideGitWorkingTree(path)) return refuse("inside-git-working-tree");
  try {
    if (statSync(path).nlink > 1) return refuse("second-name");
  } catch {
    /* a file that cannot be examined cannot be read either; readOwnerJson reports that */
  }
  return { ok: true };
}

export type OwnerRead =
  | { ok: true; value: unknown; fictitious: boolean; verdict: OwnerPathVerdict; insideTree: boolean }
  | { ok: false; failure: "unreadable"; errorCode: string }
  | { ok: false; failure: "syntax"; line?: number; column?: number };

/** Offset of the first syntax error of a JSON text (RFC 8259), or undefined when the text is valid. Iterative: no depth limit. */
export function firstJsonErrorOffset(t: string): number | undefined {
  const n = t.length;
  let i = 0;
  const ws = (): void => {
    while (i < n && (t[i] === " " || t[i] === "\t" || t[i] === "\n" || t[i] === "\r")) i++;
  };
  /** End of the string starting at i, or the negative of the offset of its first error. */
  const str = (s: number): number => {
    let j = s + 1;
    for (;;) {
      if (j >= n) return -n - 1;
      const c = t.charCodeAt(j);
      if (c === 0x22) return j + 1;
      if (c < 0x20) return -j - 1;
      if (c === 0x5c) {
        const e = t[j + 1];
        if (e === "u") {
          if (!/^[0-9a-fA-F]{4}$/.test(t.slice(j + 2, j + 6))) return -(j + 2) - 1;
          j += 6;
        } else if (e !== undefined && '"\\/bfnrt'.includes(e)) j += 2;
        else return -(j + 1) - 1;
      } else j++;
    }
  };
  const num = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const stack: string[] = [];
  let state: "VALUE" | "KEY" | "COLON" | "AFTER" = "VALUE";
  for (;;) {
    ws();
    if (state === "VALUE") {
      const c = t[i];
      if (c === "{") {
        stack.push("{");
        i++;
        ws();
        if (t[i] === "}") {
          i++;
          stack.pop();
          state = "AFTER";
        } else state = "KEY";
      } else if (c === "[") {
        stack.push("[");
        i++;
        ws();
        if (t[i] === "]") {
          i++;
          stack.pop();
          state = "AFTER";
        } else state = "VALUE";
      } else if (c === '"') {
        const e = str(i);
        if (e < 0) return -e - 1;
        i = e;
        state = "AFTER";
      } else {
        num.lastIndex = i;
        const m = num.exec(t);
        if (m) i += m[0].length;
        else if (t.startsWith("true", i)) i += 4;
        else if (t.startsWith("false", i)) i += 5;
        else if (t.startsWith("null", i)) i += 4;
        else return i;
        state = "AFTER";
      }
    } else if (state === "KEY") {
      if (t[i] !== '"') return i;
      const e = str(i);
      if (e < 0) return -e - 1;
      i = e;
      state = "COLON";
    } else if (state === "COLON") {
      if (t[i] !== ":") return i;
      i++;
      state = "VALUE";
    } else {
      if (stack.length === 0) return i < n ? i : undefined;
      const c = t[i];
      const top = stack[stack.length - 1];
      if (c === ",") {
        i++;
        state = top === "{" ? "KEY" : "VALUE";
      } else if ((top === "{" && c === "}") || (top === "[" && c === "]")) {
        i++;
        stack.pop();
      } else return i;
    }
  }
}

/** Line and column (1-based) of the character at `pos`. */
export function lineColumn(text: string, pos: number): { line: number; column: number } {
  let line = 1;
  let last = -1;
  for (let i = text.indexOf("\n"); i !== -1 && i < pos; i = text.indexOf("\n", i + 1)) {
    line++;
    last = i;
  }
  return { line, column: pos - last };
}

/** `hooks.betweenChecks` is the tests' seam and nothing under src passes it: it is called once, after the file has been read and
 * before the checks that follow the read, so that a test can change the world at exactly that moment (create a ".git" in an
 * ancestor, replace the file) and see the second checks refuse.
 *
 * Read and parse a JSON file that may hold real owner data. The path is examined before the file is opened and again after it
 * was read, and the opened file must still be the file the path names. A leading byte-order mark is not content and is removed.
 * A syntax error is reported by line and column only. The result never carries the file's content except in `value`;
 * `verdict` says whether the file may hold real data (it is ok for a file marked "fictitious": true). */
export function readOwnerJson(path: string, hooks: { betweenChecks?: () => void } = {}): OwnerRead {
  const insideBefore = insideGitWorkingTree(path);
  const realBefore = realOf(path);
  let text: string;
  let nlink = 1;
  let identity: string;
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const st = fstatSync(fd);
    nlink = st.nlink;
    identity = `${st.dev}:${st.ino}`;
    text = readFileSync(fd, "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { ok: false, failure: "unreadable", errorCode: typeof code === "string" ? code : "unknown" };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  hooks.betweenChecks?.();
  const insideAfter = insideGitWorkingTree(path);
  let changed = realOf(path) !== realBefore;
  try {
    const now = statSync(path);
    if (`${now.dev}:${now.ino}` !== identity) changed = true;
  } catch {
    changed = true;
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    const at = firstJsonErrorOffset(text);
    return at === undefined ? { ok: false, failure: "syntax" } : { ok: false, failure: "syntax", ...lineColumn(text, at) };
  }
  const fictitious = isRecord(value) && value.fictitious === true;
  const insideTree = insideBefore || insideAfter;
  const verdict: OwnerPathVerdict = fictitious ? { ok: true } : insideTree ? refuse("inside-git-working-tree") : nlink > 1 ? refuse("second-name") : changed ? refuse("changed-while-reading") : { ok: true };
  return { ok: true, value, fictitious, verdict, insideTree };
}
