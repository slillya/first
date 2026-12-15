// repos: repositories cloned by the open-hardware connector (--clone-depth).
// For now the CAD files in the working tree are treated as models, exactly like downloaded ones.
// The history of each file is left to a later package (design history from git): see walkFileHistory.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { ManifestEntry } from "../../collect/types";
import type { Counts, IngestContext, IngestHandler } from "../types";
import { metaKind } from "../util";
import { type ModelAnalyzer, modelFormat } from "./models";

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

export function createReposHandler(analyzer: ModelAnalyzer): IngestHandler {
  return {
    id: "repos",
    version: 1,
    matches: (e: ManifestEntry) => metaKind(e) === "clone",
    async ingest(ctx, e) {
      const dir = path.join(ctx.root, e.path);
      const files = await cadFiles(dir);
      const counts: Counts = { repositories: 1 };
      const full = (e.url.replace(/\.git$/, "").split("/").slice(-2).join("/")) || e.url;
      for (const rel of files.slice(0, MAX_FILES)) {
        const bytes = await readFile(path.join(dir, rel));
        const id = `${e.source}:${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}`;
        const known = await ctx.kb.db.all<{ error: string | null }>("SELECT error FROM models WHERE id = ?", [id]);
        if (known.length && !known[0].error && !ctx.force) {
          counts.models_known = (counts.models_known ?? 0) + 1;
          continue;
        }
        const r = await analyzer.analyze(ctx, { id, source: e.source, uri: `${e.url}#${rel}`, title: `${full}/${rel}`, license: e.license, file: rel, bytes });
        for (const [k, v] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + v;
      }
      await walkFileHistory(ctx, dir, files);
      return { counts, detail: files.length > MAX_FILES ? `only the first ${MAX_FILES} of ${files.length} CAD files were analysed` : `${files.length} CAD files in the working tree` };
    },
  };
}
