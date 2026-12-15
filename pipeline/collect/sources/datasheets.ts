// datasheets: supplier datasheets and open part libraries (FreeCAD library,
// BOLTS, KiCad 3D packages).
// NOT LIVE-TESTED. Seed-driven. GitHub repository seeds go through the GitHub
// REST API (metadata, license, top-level tree), written to the documented v3
// shapes and never run against the live API; all other seeds are plain pages.
import { API, fetchRepoMeta, githubHeaders, licenseKnown, parseRepoUrl } from "../github";
import { walkSeed } from "../walk";
import type { CollectContext, Connector } from "../types";

export function createDatasheets(cfg: { apiBase?: string } = {}): Connector {
  const api = cfg.apiBase ?? API;
  return {
    id: "datasheets",
    description: "Supplier datasheet pages and open part-library repositories from an editable seed list",
    standsInFor: "Supplier catalogs: materials and standard components",
    licensePosition: "Mixed; recorded per item (repository license for libraries, supplier terms for datasheets)",
    liveTested: false,
    async collect(ctx: CollectContext) {
      const headers = githubHeaders();
      for (const seed of ctx.seeds) {
        const r = seed.kind === "github-repo" ? parseRepoUrl(seed.url) : null;
        if (!r) {
          await walkSeed(ctx, seed);
          continue;
        }
        const { meta } = await fetchRepoMeta(ctx, api, r.owner, r.repo, headers, seed.license);
        if (!meta) continue;
        const license = licenseKnown(meta.license) ? meta.license : "none-declared";
        await ctx.fetch(`${api}/repos/${r.owner}/${r.repo}/git/trees/${encodeURIComponent(meta.defaultBranch)}`, {
          license,
          licenseNote: `${r.owner}/${r.repo}: ${meta.licenseName || "no license declared"}`,
          accept: "application/vnd.github+json",
          headers,
          meta: { kind: "tree-top", owner: r.owner, repo: r.repo },
        });
        if (ctx.remaining() === 0 && !ctx.dryRun) return;
      }
    },
  };
}

export const datasheets = createDatasheets();
