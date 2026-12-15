// Provenance: every sighting of an item (same bytes) with its source, address and license.
// The item is stored once. The effective license class of an item is the most restrictive class of its sightings.
import type { SqlDriver } from "../../knowledge/driver";
import { type LicenseClass, licenseClass, mostRestrictive } from "../../knowledge/license";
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
