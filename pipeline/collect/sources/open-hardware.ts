// open-hardware: open-hardware repositories on GitHub.
// NOT LIVE-TESTED. Written to GitHub's documented REST v3 API from general
// knowledge and never run against the live service. Tested only against
// synthetic fixture responses served from a local test server.
// Fetches per seed repository: repo metadata (license), recursive tree (to list
// CAD files), commits touching the first CAD files, commit details (files
// changed), and issues. With --models, downloads CAD files (only for repos that
// declare a license). With --clone-depth N, also runs `git clone --depth N` (git protocol,
// not routed through the fetcher); the clone is never executed or built.
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { API, cadFilesFromTree, fetchRepoMeta, githubHeaders, licenseKnown, parseJson, parseRepoUrl } from "../github";
import { sha256Hex } from "../store";
import type { CollectContext, Connector, Seed } from "../types";

const run = promisify(execFile);

export interface OpenHardwareConfig {
  apiBase?: string;
  rawBase?: string;
}

/** Commit records worth keeping: message, date, files. Input is a commit detail JSON. */
export function summariseCommit(json: unknown): { sha: string; message: string; date: string; files: string[] } | null {
  const j = json as Record<string, any> | null;
  if (!j || typeof j.sha !== "string") return null;
  return {
    sha: j.sha,
    message: String(j.commit?.message ?? ""),
    date: String(j.commit?.author?.date ?? ""),
    files: Array.isArray(j.files) ? j.files.map((f: any) => String(f.filename)) : [],
  };
}

/** Issues without pull requests (the issues endpoint returns both). */
export function summariseIssues(json: unknown): Array<{ number: number; title: string; body: string; labels: string[]; state: string }> {
  if (!Array.isArray(json)) return [];
  return json
    .filter((i) => i && !i.pull_request)
    .map((i) => ({
      number: Number(i.number),
      title: String(i.title ?? ""),
      body: String(i.body ?? ""),
      labels: Array.isArray(i.labels) ? i.labels.map((l: any) => String(typeof l === "string" ? l : l.name)) : [],
      state: String(i.state ?? ""),
    }));
}

/** The seed's route (browse unless it says catalogue or search:<query>), as the counts expect it. */
const ROUTE = /^(browse|catalogue|search:.+)$/;

/**
 * What the seen-before counts need to know about where a file came from (package 99 part B). The origin is the account (owner), never
 * owner/repo: one author with five repositories is one origin. A repository seed is a list of hand-picked repositories, so it is an
 * author reached by browsing, with a source class that says so.
 */
export function countsMeta(seed: Seed, owner: string): Record<string, unknown> {
  return {
    owner,
    originKind: "author",
    route: typeof seed.route === "string" && ROUTE.test(seed.route) ? seed.route : "browse",
    sourceClass: seed.sourceClass || "open-hardware (hand-picked)",
    process: seed.process || "unknown",
    domain: seed.domain || "unknown",
  };
}

export function createOpenHardware(cfg: OpenHardwareConfig = {}): Connector {
  const api = cfg.apiBase ?? API;
  const rawBase = cfg.rawBase ?? "https://raw.githubusercontent.com";
  return {
    id: "open-hardware",
    description: "Open-hardware GitHub repositories: license, CAD file list, commits touching CAD files, issues",
    standsInFor: "Change history (why a part was changed) and failure reports tied to real parts; proven-in-use models",
    licensePosition: "Per repository license; repos without a declared license are recorded as metadata only",
    liveTested: false,
    async collect(ctx: CollectContext) {
      const headers = githubHeaders();
      const maxModels = Number(ctx.options["max-models"] ?? 5);
      const maxCommitFiles = Number(ctx.options["max-commit-files"] ?? 3);
      for (const seed of ctx.seeds) {
        const r = parseRepoUrl(seed.url);
        if (!r) {
          ctx.log.warn(`not a github.com repository URL: ${seed.url}`);
          continue;
        }
        await collectRepo(ctx, seed, r.owner, r.repo);
        if (ctx.remaining() === 0 && !ctx.dryRun) return;
      }

      async function collectRepo(ctx: CollectContext, seed: Seed, owner: string, repo: string) {
        const { meta, out: repoOut } = await fetchRepoMeta(ctx, api, owner, repo, headers, seed.license);
        if (!meta) return; // dry run, failure or limit
        const spdx = meta.license;
        const license = licenseKnown(spdx) ? spdx : "none-declared";
        const note = `${owner}/${repo}: ${meta.licenseName || "no license declared by the repository"}`;
        const base = { license, licenseNote: note, accept: "application/vnd.github+json", headers };
        const tree = await ctx.fetch(`${api}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(meta.defaultBranch)}?recursive=1`, { ...base, meta: { kind: "tree", owner, repo } });
        const files = cadFilesFromTree(parseJson(tree));
        ctx.log.info(`${owner}/${repo}: ${files.length} CAD files, license ${license}`);

        const fork = await collectFork(ctx, api, owner, repo, meta.defaultBranch, parseJson(repoOut), base);
        if (ctx.options["clone-depth"]) await cloneRepo(ctx, owner, repo, Number(ctx.options["clone-depth"]), license, note, { ...countsMeta(seed, owner), ...(fork ? { fork } : {}) });

        // Commits touching the first few CAD files, then their details (message, date, files).
        const shas = new Set<string>();
        for (const f of files.slice(0, maxCommitFiles)) {
          const list = await ctx.fetch(`${api}/repos/${owner}/${repo}/commits?path=${encodeURIComponent(f)}&per_page=10`, { ...base, meta: { kind: "commits", owner, repo, path: f } });
          const arr = parseJson(list);
          if (Array.isArray(arr)) for (const c of arr) if (typeof c?.sha === "string") shas.add(c.sha);
        }
        for (const sha of [...shas].slice(0, 20)) {
          await ctx.fetch(`${api}/repos/${owner}/${repo}/commits/${sha}`, { ...base, meta: { kind: "commit", owner, repo, sha } });
        }
        await ctx.fetch(`${api}/repos/${owner}/${repo}/issues?state=all&per_page=50`, { ...base, meta: { kind: "issues", owner, repo } });

        if (ctx.options.models) {
          if (!licenseKnown(spdx)) {
            ctx.log.warn(`${owner}/${repo}: no declared license, not downloading models`);
            return;
          }
          for (const f of files.slice(0, maxModels)) {
            const url = `${rawBase}/${owner}/${repo}/${encodeURIComponent(meta.defaultBranch)}/${f.split("/").map(encodeURIComponent).join("/")}`;
            await ctx.fetch(url, { license, licenseNote: note, kind: "model", meta: { kind: "model", repo, path: f, ...countsMeta(seed, owner) } });
          }
        }
      }
    },
  };
}

/**
 * A repository the host marks as a fork (section 10): who its parent and the root of its fork network are, the tree of each of those
 * (one listing, no file downloads), and one three-dot comparison of the parent's default branch with the fork's. Returns what goes into
 * meta.fork of the clone entry, or null for a repository that is not a fork.
 */
async function collectFork(ctx: CollectContext, api: string, owner: string, repo: string, branch: string, repoJson: unknown, base: Record<string, unknown>) {
  const j = repoJson as { fork?: boolean; created_at?: string; parent?: { full_name?: string; default_branch?: string }; source?: { full_name?: string; default_branch?: string } } | null;
  if (!j || j.fork !== true || typeof j.parent?.full_name !== "string") return null;
  const parent = j.parent.full_name;
  const source = typeof j.source?.full_name === "string" ? j.source.full_name : parent;
  const listing = async (full: string, defaultBranch: string | undefined) => {
    const [o, r] = full.split("/");
    await ctx.fetch(`${api}/repos/${o}/${r}/git/trees/${encodeURIComponent(defaultBranch || "main")}?recursive=1`, { ...(base as object), meta: { kind: "tree", owner: o, repo: r, forkNetwork: `${owner}/${repo}` } } as never);
  };
  await listing(parent, j.parent.default_branch);
  if (source.toLowerCase() !== parent.toLowerCase()) await listing(source, j.source?.default_branch);
  const [po] = parent.split("/");
  const cmp = await ctx.fetch(`${api}/repos/${owner}/${repo}/compare/${encodeURIComponent(`${po}:${j.parent.default_branch || "main"}`)}...${encodeURIComponent(`${owner}:${branch}`)}`, { ...(base as object), meta: { kind: "fork-compare", owner, repo } } as never);
  const c = parseJson(cmp) as { ahead_by?: number; files?: { filename?: string }[] } | null;
  const aheadBy = typeof c?.ahead_by === "number" ? c.ahead_by : null;
  // the host cuts its file list off at 300 files: then the paths are unknown, the commits ahead are not
  const listed = Array.isArray(c?.files) ? c!.files!.map((f) => f.filename).filter((x): x is string => typeof x === "string") : null;
  const changedPaths = listed && (c?.files?.length ?? 0) < 300 ? listed : aheadBy === 0 ? [] : null;
  return { parent, source, created: j.created_at ?? "", aheadBy, changedPaths };
}

async function cloneRepo(ctx: CollectContext, owner: string, repo: string, depth: number, license: string, licenseNote: string, counts: Record<string, unknown> = {}) {
  if (!Number.isInteger(depth) || depth < 1) {
    ctx.log.warn("--clone-depth needs a positive integer");
    return;
  }
  const url = `https://github.com/${owner}/${repo}.git`;
  const dir = path.join(ctx.dataRoot, "raw", "open-hardware", "clones", `${owner}__${repo}`);
  if (ctx.dryRun) {
    ctx.log.info(`plan     git clone --depth ${depth} ${url}`);
    return;
  }
  try {
    await fs.access(path.join(dir, ".git"));
    ctx.log.info(`skip     clone ${url} (exists)`);
    return;
  } catch {
    /* not cloned yet */
  }
  await fs.mkdir(path.dirname(dir), { recursive: true });
  try {
    await run("git", ["clone", "--depth", String(depth), "--no-tags", "--", url, dir], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 600_000 });
    const head = (await run("git", ["-C", dir, "rev-parse", "HEAD"])).stdout.trim();
    await ctx.record({
      source: "open-hardware",
      url,
      fetchedAt: new Date().toISOString(),
      sha256: sha256Hex(`${url}@${head}`),
      bytes: 0,
      contentType: "application/x-git-repository",
      path: path.relative(ctx.dataRoot, dir).split(path.sep).join("/"),
      license,
      licenseNote,
      robots: "unknown",
      status: 200,
      meta: { kind: "clone", repo, depth, head, ...counts },
    });
    ctx.log.info(`cloned   ${url} at ${head}`);
  } catch (e) {
    ctx.log.warn(`clone failed for ${url}: ${(e as Error).message.split("\n")[0]}`);
  }
}

export const openHardware = createOpenHardware();
