// Provenance: every sighting of an item (same bytes) with its source, address and license.
// The item is stored once. The effective license class of an item is the most restrictive class of its sightings.
import type { SqlDriver } from "../../knowledge/driver";
import { type LicenseClass, licenseClass, mostRestrictive, mostRestrictiveLicense } from "../../knowledge/license";
import { parseRepoUrl } from "../collect/github";
import type { ManifestEntry } from "../collect/types";
import { metaStr } from "./util";

/** The author, owner or repository the manifest names for an item, or "". */
export function originOf(e: ManifestEntry): string {
  const owner = metaStr(e, "owner");
  const repo = metaStr(e, "repo");
  if (owner && repo) return `${owner}/${repo}`;
  const named = metaStr(e, "origin") || metaStr(e, "author") || owner;
  if (named) return named;
  const r = parseRepoUrl(e.url); // a clone entry is the repository's own address
  return r ? `${r.owner}/${r.repo}` : "";
}

/** Record a sighting. True when it is new. */
export async function recordProvenance(db: SqlDriver, e: ManifestEntry, extra?: { url?: string; origin?: string }): Promise<boolean> {
  const r = await db.run("INSERT OR IGNORE INTO provenance (sha256, source, url, license, origin, first_seen) VALUES (?, ?, ?, ?, ?, ?)", [
    e.sha256,
    e.source,
    extra?.url ?? e.url,
    e.license ?? "",
    extra?.origin ?? originOf(e),
    e.fetchedAt || new Date().toISOString(),
  ]);
  return r.changes > 0;
}

/** The most restrictive license class among everything recorded for these bytes. */
export async function effectiveLicenseClass(db: SqlDriver, sha256: string): Promise<LicenseClass> {
  const rows = await db.all<{ license: string }>("SELECT license FROM provenance WHERE sha256 = ?", [sha256]);
  return mostRestrictive(rows.map((r) => licenseClass(r.license)));
}

const LICENSED_TABLES = ["documents", "models", "qa_pairs", "external_failures", "external_changes"] as const;

/**
 * Make the stored license of everything an item produced at least as strict as the strictest license it was ever seen
 * under. Passages take the license of their document, so search hits follow. A license is only ever made stricter.
 * Every sighting stays in the provenance table.
 */
export async function applyEffectiveLicense(db: SqlDriver, sha256: string): Promise<void> {
  const seen = (await db.all<{ license: string }>("SELECT license FROM provenance WHERE sha256 = ?", [sha256])).map((r) => r.license);
  if (seen.length < 2) return;
  const rows = await db.all<{ table_name: string; row_id: string }>("SELECT DISTINCT table_name, row_id FROM ingested_rows WHERE sha256 = ?", [sha256]);
  for (const r of rows) {
    if (!(LICENSED_TABLES as readonly string[]).includes(r.table_name)) continue;
    const [cur] = await db.all<{ license: string }>(`SELECT license FROM ${r.table_name} WHERE id = ?`, [r.row_id]);
    if (!cur) continue;
    const next = mostRestrictiveLicense([cur.license, ...seen]);
    if (next !== cur.license) await db.run(`UPDATE ${r.table_name} SET license = ? WHERE id = ?`, [next, r.row_id]);
  }
}
