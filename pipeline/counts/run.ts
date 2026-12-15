// The counts step of the bundle command: complete the holdings from the manifest, recompute the shape classes when the stored shapes
// changed, build the figures, and write the build log (open same-author pairs and repost-site candidates, for a person to decide).
import { existsSync } from "node:fs";
import { Store } from "../collect/store";
import type { ManifestEntry } from "../collect/types";
import { openBundleStore } from "../ingest/db";
import { bodyLoader, rawResolver } from "./bodies";
import { syncForks } from "./forks";
import { reconcileWithManifest } from "./reconcile";
import { buildCounts, syncHoldings, type BuildOptions, type BuildReport } from "./build";

export interface CountsStepResult { ran: boolean; report?: BuildReport }

/** Run the counts build over a bundle database. Does nothing when no file has been counted yet. */
export async function runCountsStep(dataDir: string, dbFile: string, log: (s: string) => void = () => {}, opts: BuildOptions = {}): Promise<CountsStepResult> {
  if (!existsSync(dbFile)) return { ran: false };
  const kb = await openBundleStore(dbFile);
  try {
    const [n] = await kb.db.all<{ n: number }>("SELECT COUNT(*) AS n FROM count_files");
    const [built] = await kb.db.all<{ n: number }>("SELECT COUNT(*) AS n FROM count_builds");
    if (!n.n && !built.n) return { ran: false };
    let manifest: ManifestEntry[] = [];
    let manifestRead = false;
    try {
      manifest = await new Store(dataDir).readManifest();
      manifestRead = manifest.length > 0;
    } catch {
      /* no manifest in this data folder: holdings written at ingestion stand, and shape classes keep what ingestion gave them */
    }
    if (manifestRead) {
      const gone = await reconcileWithManifest(kb.db, manifest);
      if (gone.holdings) log(`counts tables follow the manifest: ${gone.holdings} holding(s), ${gone.files} file(s), ${gone.origins} origin(s) and ${gone.keys} key(s) of entries no longer in it removed`);
    }
    const forks = await syncForks(kb.db, dataDir, manifest);
    if (forks) log(`forks recorded from the manifest: ${forks}`);
    const added = await syncHoldings(kb.db, manifest);
    if (added) log(`holdings completed from the manifest: ${added} entr${added === 1 ? "y" : "ies"} checked`);
    const addresses = async (_id: number | undefined, sha: string): Promise<string[]> =>
      (await kb.db.all<{ item_url: string }>("SELECT h.item_url FROM count_holdings h JOIN count_files f ON f.file_id = h.file_id WHERE f.sha256 = ?", [sha])).map((r) => r.item_url).filter(Boolean);
    const report = await buildCounts(kb.db, { bodyOf: bodyLoader(rawResolver(dataDir, manifest, addresses)), log, ...opts });
    log(`counts: ${report.rows} figure rows (build ${report.buildId}), ${report.openPairs.length} open pair(s), ${report.repostCandidates.length} repost-site candidate(s)`);
    return { ran: true, report };
  } finally {
    await kb.db.close();
  }
}
