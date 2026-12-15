// `collect doctor`: reports on the data folder, disk space, proxy settings and
// seed lists. With online=true it also asks each source's first host for
// robots.txt (and nothing else). It downloads no content.
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { denyReason, Fetcher, userAgentFromEnv } from "./fetcher";
import { loadSeeds } from "./runner";
import { connectors } from "./sources";
import type { Logger } from "./types";

export type Level = "ok" | "warn" | "fail";
export interface Check {
  level: Level;
  name: string;
  detail: string;
}

async function nearestExisting(p: string): Promise<string> {
  let cur = path.resolve(p);
  for (;;) {
    try {
      await fs.access(cur);
      return cur;
    } catch {
      const up = path.dirname(cur);
      if (up === cur) return cur;
      cur = up;
    }
  }
}

export async function runDoctor(opts: { root: string; online?: boolean; env?: NodeJS.ProcessEnv; fetcher?: Fetcher }): Promise<Check[]> {
  const env = opts.env ?? process.env;
  const checks: Check[] = [];
  const add = (level: Level, name: string, detail: string) => checks.push({ level, name, detail });

  // Data folder
  const existing = await nearestExisting(opts.root);
  const exists = existing === path.resolve(opts.root);
  try {
    await fs.access(existing, constants.W_OK);
    add(exists ? "ok" : "warn", "data folder", exists ? `${opts.root} exists and is writable` : `${opts.root} does not exist yet; it will be created under ${existing}`);
  } catch {
    add("fail", "data folder", `${existing} is not writable`);
  }
  try {
    const st = await fs.statfs(existing);
    const free = st.bavail * st.bsize;
    const gb = (free / 1024 ** 3).toFixed(1);
    add(free < 1024 ** 3 ? "fail" : free < 5 * 1024 ** 3 ? "warn" : "ok", "free space", `${gb} GB free`);
  } catch (e) {
    add("warn", "free space", `could not read: ${(e as Error).message}`);
  }

  // Proxy and TLS settings Node needs
  const [major, minor] = process.versions.node.split(".").map(Number);
  add(major >= 22 && (major > 22 || minor >= 21) ? "ok" : "warn", "node", `${process.version} (built-in fetch with env proxy support needs 22.21 or newer)`);
  const proxy = env.HTTPS_PROXY || env.https_proxy;
  if (proxy) {
    const useEnv = env.NODE_USE_ENV_PROXY === "1";
    add("ok", "proxy", `HTTPS_PROXY is set; ${useEnv ? "NODE_USE_ENV_PROXY=1 is set" : "the CLI re-launches itself with NODE_USE_ENV_PROXY=1"}`);
    const ca = env.NODE_EXTRA_CA_CERTS;
    if (ca) {
      try {
        await fs.access(ca);
        add("ok", "proxy CA", `NODE_EXTRA_CA_CERTS file exists`);
      } catch {
        add("fail", "proxy CA", `NODE_EXTRA_CA_CERTS points at a missing file: ${ca}`);
      }
    } else add("warn", "proxy CA", "NODE_EXTRA_CA_CERTS is not set; a TLS-inspecting proxy will fail verification");
  } else add("ok", "proxy", "no proxy configured; direct connections");
  if (env.DEZEIGNER_CONTACT) {
    try {
      userAgentFromEnv(env);
      add("ok", "contact", "DEZEIGNER_CONTACT is set (appended to the User-Agent)");
    } catch (e) {
      add("fail", "contact", (e as Error).message);
    }
  } else add("ok", "contact", "DEZEIGNER_CONTACT is not set (generic User-Agent)");
  add(
    "ok",
    "private addresses",
    proxy
      ? "behind a proxy the proxy resolves names, so the local check only refuses literal private addresses and internal names, not names that resolve to private addresses"
      : "literal private addresses, internal names and names that resolve to private addresses are refused (DNS answers are checked before connecting, not pinned)",
  );

  // Seed lists
  const firstHosts: Array<{ id: string; url: string }> = [];
  for (const c of connectors) {
    try {
      const seeds = await loadSeeds(c);
      const bad: string[] = [];
      for (const s of seeds) {
        try {
          const u = new URL(s.url);
          if (!s.title || !s.license) bad.push(`${s.url}: missing title or license`);
          const why = denyReason(u.hostname);
          if (why) bad.push(`${s.url}: denylisted (${why})`);
        } catch {
          bad.push(`${s.url}: not a URL`);
        }
      }
      if (bad.length) add("fail", `seeds ${c.id}`, bad.join("; "));
      else add(seeds.length || c.id === "inbox" ? "ok" : "warn", `seeds ${c.id}`, `${seeds.length} seeds parse`);
      if (seeds[0]) firstHosts.push({ id: c.id, url: seeds[0].url });
    } catch (e) {
      add("fail", `seeds ${c.id}`, `cannot parse: ${(e as Error).message}`);
    }
  }

  if (opts.online) {
    const fetcher = opts.fetcher ?? new Fetcher({ env });
    for (const h of firstHosts) {
      const host = new URL(h.url).host;
      try {
        const d = await fetcher.checkRobots(h.url);
        add(d === "disallowed" ? "warn" : "ok", `robots ${h.id}`, `${host}: ${d === "unknown" ? "no robots.txt (no restrictions)" : d === "allowed" ? "robots.txt reachable, path allowed" : "robots.txt disallows the path or is unreachable"}`);
      } catch (e) {
        add("fail", `robots ${h.id}`, `${host}: ${(e as Error).message}`);
      }
    }
  }
  return checks;
}

export function printChecks(checks: Check[], log: Logger): number {
  for (const c of checks) log.info(`${c.level.toUpperCase().padEnd(4)} ${c.name.padEnd(22)} ${c.detail}`);
  const fails = checks.filter((c) => c.level === "fail").length;
  log.info(`${checks.length} checks, ${fails} failed, ${checks.filter((c) => c.level === "warn").length} warnings`);
  return fails ? 1 : 0;
}
