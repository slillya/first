// GitHub REST helpers shared by open-hardware and datasheets.
// Written to the documented REST v3 shapes; not run against the live API.
import type { CollectContext, FetchOutcome } from "./types";

export const CAD_EXT = [".step", ".stp", ".stl", ".scad", ".f3d", ".fcstd"];

export function parseRepoUrl(url: string): { owner: string; repo: string } | null {
  try {
    const u = new URL(url);
    if (u.hostname !== "github.com") return null;
    const [owner, repo] = u.pathname.split("/").filter(Boolean);
    if (!owner || !repo) return null;
    return { owner, repo: repo.replace(/\.git$/, "") };
  } catch {
    return null;
  }
}

export function githubHeaders(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const h: Record<string, string> = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
  if (env.GITHUB_TOKEN) h.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  return h;
}

export interface RepoMeta {
  fullName: string;
  defaultBranch: string;
  /** SPDX id, "NOASSERTION", or "" when GitHub reports no license. */
  license: string;
  licenseName: string;
  description: string;
}

export function parseRepoMeta(json: unknown): RepoMeta | null {
  const j = json as Record<string, any> | null;
  if (!j || typeof j.full_name !== "string") return null;
  return {
    fullName: j.full_name,
    defaultBranch: typeof j.default_branch === "string" ? j.default_branch : "main",
    license: j.license?.spdx_id ?? "",
    licenseName: j.license?.name ?? "",
    description: typeof j.description === "string" ? j.description : "",
  };
}

export function cadFilesFromTree(json: unknown): string[] {
  const tree = (json as { tree?: Array<{ path?: string; type?: string }> } | null)?.tree;
  if (!Array.isArray(tree)) return [];
  return tree
    .filter((t) => t.type === "blob" && typeof t.path === "string" && CAD_EXT.some((e) => t.path!.toLowerCase().endsWith(e)))
    .map((t) => t.path!);
}

export function licenseKnown(spdx: string): boolean {
  return !!spdx && spdx !== "NOASSERTION" && spdx !== "null";
}

export const API = "https://api.github.com";

export function parseJson(out: FetchOutcome): unknown {
  if (!out.body) return null;
  try {
    return JSON.parse(out.body.toString("utf8"));
  } catch {
    return null;
  }
}

/** Fetch repo metadata through the API; the caller decides what else to do. */
export async function fetchRepoMeta(ctx: CollectContext, api: string, owner: string, repo: string, headers: Record<string, string>, license: string): Promise<{ meta: RepoMeta | null; out: FetchOutcome }> {
  const out = await ctx.fetch(`${api}/repos/${owner}/${repo}`, { license, accept: "application/vnd.github+json", headers, meta: { kind: "repo", owner, repo } });
  return { meta: parseRepoMeta(parseJson(out)), out };
}
