// The counts tables follow the manifest (package 99 part B, round 2). The ingestion run's purge does not know the count tables: when a
// collected entry goes away, its holdings, and the files that no holding is left for, would stay and keep being counted. The counts step
// calls this before it builds, so that every stored row is one that the manifest as it stands would have produced. A person's decisions
// (the review tables) are never touched.
import type { SqlDriver } from "../../knowledge/driver";
import type { ManifestEntry } from "../collect/types";

export interface Reconciled { holdings: number; files: number; origins: number; keys: number }

/** Delete the holdings whose entry is no longer in the manifest, then what only they kept alive. */
export async function reconcileWithManifest(db: SqlDriver, manifest: readonly ManifestEntry[]): Promise<Reconciled> {
  const models = new Set<string>();
  const clones = new Set<string>();
  for (const e of manifest) {
    if (e.meta?.kind === "model") models.add(e.url);
    else if (e.meta?.kind === "clone") clones.add(e.url);
  }
  const valid = (itemUrl: string): boolean => {
    if (itemUrl === "") return true;
    if (models.has(itemUrl)) return true;
    const i = itemUrl.indexOf("#");
    return i >= 0 && clones.has(itemUrl.slice(0, i));
  };
  const out: Reconciled = { holdings: 0, files: 0, origins: 0, keys: 0 };
  const rows = await db.all<{ file_id: number; origin: string; route: string; item_url: string }>("SELECT file_id, origin, route, item_url FROM count_holdings");
  const gone = rows.filter((r) => !valid(r.item_url));
  await db.exec("BEGIN");
  try {
    for (const r of gone) await db.run("DELETE FROM count_holdings WHERE file_id = ? AND origin = ? AND route = ?", [r.file_id, r.origin, r.route]);
    out.holdings = gone.length;
    await db.run("DELETE FROM count_fork_files WHERE NOT EXISTS (SELECT 1 FROM count_holdings h WHERE h.file_id = count_fork_files.file_id AND h.origin = count_fork_files.origin AND h.route = count_fork_files.route)");
    const orphans = await db.all<{ file_id: number }>("SELECT file_id FROM count_files WHERE file_id NOT IN (SELECT file_id FROM count_holdings)");
    for (const f of orphans) {
      for (const t of ["count_holes", "count_shapes", "count_fork_files", "count_files"]) await db.run(`DELETE FROM ${t} WHERE file_id = ?`, [f.file_id]);
    }
    out.files = orphans.length;
    const [k] = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM count_keys WHERE key_id NOT IN (SELECT DISTINCT key_id FROM count_holes WHERE key_id IS NOT NULL)");
    await db.run("DELETE FROM count_keys WHERE key_id NOT IN (SELECT DISTINCT key_id FROM count_holes WHERE key_id IS NOT NULL)");
    out.keys = k.n;
    const [o] = await db.all<{ n: number }>("SELECT COUNT(*) AS n FROM count_origins WHERE origin NOT IN (SELECT origin FROM count_holdings)");
    await db.run("DELETE FROM count_origin_entries WHERE origin NOT IN (SELECT origin FROM count_holdings)");
    await db.run("DELETE FROM count_origins WHERE origin NOT IN (SELECT origin FROM count_holdings)");
    out.origins = o.n;
    // the fork rows are written again from the manifest by the next step
    await db.run("DELETE FROM count_forks");
    await db.run("DELETE FROM count_trees");
    await db.exec("COMMIT");
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
  return out;
}
