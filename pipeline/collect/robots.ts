// Small robots.txt parser (RFC 9309 semantics): user-agent groups, Allow and
// Disallow with longest-match precedence (Allow wins ties), * and $ in
// patterns, Crawl-delay.

export interface RobotsRule {
  allow: boolean;
  pattern: string;
}
export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
  crawlDelay?: number;
}

export function parseRobots(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let cur: RobotsGroup | null = null;
  let lastWasAgent = false;
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n|\r/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === "allow" || key === "disallow") {
      // An empty Disallow means "allow everything"; it adds no rule.
      if (value) cur.rules.push({ allow: key === "allow", pattern: value });
    } else if (key === "crawl-delay") {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) cur.crawlDelay = n;
    }
  }
  return groups;
}

/** Product token of a User-Agent string: "name/1.0 (x)" gives "name". */
export function productToken(userAgent: string): string {
  return userAgent.split(/[\s/]/)[0].toLowerCase();
}

/** Merge the groups that apply to this agent: the longest matching agent name wins, else "*". */
export function groupFor(groups: RobotsGroup[], userAgent: string): RobotsGroup {
  const token = productToken(userAgent);
  let best = -1;
  for (const g of groups) {
    for (const a of g.agents) {
      if (a !== "*" && a && token.includes(a)) best = Math.max(best, a.length);
    }
  }
  const wanted = (a: string) => (best >= 0 ? a !== "*" && a.length === best && token.includes(a) : a === "*");
  const merged: RobotsGroup = { agents: [], rules: [] };
  for (const g of groups) {
    if (!g.agents.some(wanted)) continue;
    merged.rules.push(...g.rules);
    if (g.crawlDelay !== undefined) merged.crawlDelay = g.crawlDelay;
  }
  return merged;
}

function patternToRegex(pattern: string): RegExp {
  let anchored = false;
  let p = pattern;
  if (p.endsWith("$")) {
    anchored = true;
    p = p.slice(0, -1);
  }
  const src = p
    .split("*")
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp("^" + src + (anchored ? "$" : ""));
}

/** pathAndQuery is e.g. "/a/b?x=1". The /robots.txt path itself is always allowed. */
export function isAllowed(group: RobotsGroup, pathAndQuery: string): boolean {
  if (pathAndQuery === "/robots.txt") return true;
  let bestLen = -1;
  let allowed = true;
  for (const r of group.rules) {
    if (!patternToRegex(r.pattern).test(pathAndQuery)) continue;
    const len = r.pattern.length;
    if (len > bestLen || (len === bestLen && r.allow)) {
      bestLen = len;
      allowed = r.allow;
    }
  }
  return allowed;
}
