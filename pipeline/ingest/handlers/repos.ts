// repos: repositories cloned by the open-hardware connector (--clone-depth).
// For now the CAD files in the working tree are treated as models, exactly like downloaded ones.
// The history of each file is left to a later package (design history from git): see walkFileHistory.
// A clone is a folder the collector made under CLONE_DIR. Nothing outside that folder is read, and
// symbolic links are never followed.
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { safeJoin } from "../../collect/store";
import type { ManifestEntry } from "../../collect/types";
import { addForkFile, forkMetaOf, gitBlobId, repoOfEntry } from "../../counts/forks";
import { addHolding, holdingOf, storedFile } from "../../counts/ingest";
import { recordProvenance } from "../provenance";
import type { Counts, IngestContext, IngestHandler } from "../types";
import { CLONE_DIR, metaKind } from "../util";
import { MODEL_LICENSE_CLASSES, type ModelAnalyzer, MODEL_VERSION, modelFormat } from "./models";

/** Most CAD files taken from one clone in one run. */
const MAX_FILES = 500;

async function cadFiles(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const d of await readdir(path.join(dir, rel), { withFileTypes: true })) {
    if (d.name === ".git" || d.isSymbolicLink()) continue;
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) out.push(...(await cadFiles(dir, r)));
    else if (d.isFile() && modelFormat(d.name)) out.push(r);
  }
  return out.sort();
}

/**
 * PLACE FOR PACKAGE 26 (design history from git).
 * A later package walks `git log --follow` of each CAD file in `repoDir`, analyses every version
 * with the recognizer, and stores what changed between versions with the commit message as the
 * stated reason. Nothing is done here yet: the clone is only read at its current checkout.
 */
export async function walkFileHistory(_ctx: IngestContext, _repoDir: string, _files: string[]): Promise<Counts> {
  return {};
}

/** The real folder of a clone entry, or an error. The entry must say it is a clone and its path must lie inside the clone folder. */
export async function cloneDir(root: string, e: ManifestEntry): Promise<string> {
  const rel = e.path.replace(/\\/g, "/");
  if (metaKind(e) !== "clone" || !rel.startsWith(`${CLONE_DIR}/`)) throw new Error(`refused: "${rel.slice(0, 80)}" is not a clone folder under ${CLONE_DIR}`);
  const dir = await safeJoin(root, rel);
  const clones = await safeJoin(root, CLONE_DIR);
  if (!dir.startsWith(clones + path.sep)) throw new Error(`refused: "${rel.slice(0, 80)}" leaves the clone folder`);
  if (!(await stat(dir)).isDirectory()) throw new Error(`refused: "${rel.slice(0, 80)}" is not a folder`);
  return dir;
}

export function createReposHandler(analyzer: ModelAnalyzer): IngestHandler {
  return {
    id: "repos",
    version: MODEL_VERSION,
    licenseClasses: [...MODEL_LICENSE_CLASSES],
    matches: (e: ManifestEntry) => metaKind(e) === "clone",
    async ingest(ctx, e) {
      const dir = await cloneDir(ctx.root, e);
      const files = await cadFiles(dir);
      const counts: Counts = { repositories: 1 };
      // a fork's files are recorded with their path and blob id, so the build can say who made each (section 10)
      const forkRepo = forkMetaOf(e.meta) ? repoOfEntry(e) : null;
      const full = e.url.replace(/\.git$/, "").split("/").slice(-2).join("/") || e.url;
      const add = (r: { counts: Counts }) => {
        for (const [k, v] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + v;
      };
      for (const rel of files.slice(0, MAX_FILES)) {
        const file = path.join(dir, rel);
        const info = await lstat(file);
        if (!info.isFile()) continue;
        const fileUrl = `${e.url}#${rel}`;
        // Where the seen-before counts say this file was found: the clone entry's own declaration (origin, route, strata).
        const holding = holdingOf(e, fileUrl);
        const input = { source: e.source, uri: fileUrl, title: `${full}/${rel}`, license: e.license, file: rel, counts: holding };
        // Over the size limit: say so without reading the file.
        if (info.size > ctx.limits.maxModelBytes) {
          const id = `${e.source}:${createHash("sha256").update(`${fileUrl}:${info.size}`).digest("hex").slice(0, 16)}`;
          add(await analyzer.skipUnread(ctx, { ...input, id, sha256: `unread:${id.slice(e.source.length + 1)}` }, `skipped: ${info.size} bytes exceeds the size limit of ${ctx.limits.maxModelBytes}`));
          continue;
        }
        const bytes = await readFile(file);
        const sha = createHash("sha256").update(bytes).digest("hex");
        const id = `${e.source}:${sha.slice(0, 16)}`;
        // Every sighting is kept, even when the model itself is already stored (from a download, or from another repository).
        await recordProvenance(ctx.kb.db, { ...e, sha256: sha }, { url: fileUrl });
        if (!ctx.force && (await analyzer.known(ctx, id))) {
          counts.models_known = (counts.models_known ?? 0) + 1;
          // The same bytes found again, here or in another repository: the file is not read again, the holding is added.
          const have = holding ? await storedFile(ctx.kb.db, sha) : null;
          if (holding && have) await addHolding(ctx.kb.db, have.fileId, holding);
          if (holding && have && forkRepo) await addForkFile(ctx.kb.db, have.fileId, holding.origin, holding.route, forkRepo, rel, gitBlobId(bytes));
          continue;
        }
        add(await analyzer.analyze(ctx, { ...input, id, bytes, sha256: sha }));
        if (holding && forkRepo) {
          const have = await storedFile(ctx.kb.db, sha);
          if (have) await addForkFile(ctx.kb.db, have.fileId, holding.origin, holding.route, forkRepo, rel, gitBlobId(bytes));
        }
      }
      await walkFileHistory(ctx, dir, files);
      return { counts, detail: files.length > MAX_FILES ? `only the first ${MAX_FILES} of ${files.length} CAD files were analysed` : `${files.length} CAD files in the working tree` };
    },
  };
}
