// Knowledge-base CLI.
//   npm run kb:init                       create knowledge/kb.sqlite and load the seed rules and sources
//   npm run kb:search -- "latch too stiff" [--feature cantilever] [--process fdm] [--family amorphous] [--candidates] [--limit 10]
//   npm run kb:stats [-- --feature cantilever]
//   npm run kb:review -- list | promote <ruleId> [--note ...] | reject <ruleId> [--note ...]
// Options: --db <path> to use another file.
import { DEFAULT_DB, openLocalStore } from "../knowledge/node";
import type { KnowledgeStore } from "../knowledge/store";

export interface Args {
  _: string[];
  [k: string]: string | boolean | string[];
}

export function parseArgs(argv: string[]): Args {
  const out: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next != null && !next.startsWith("--")) {
        out[key] = next;
        i++;
      } else out[key] = true;
    } else out._.push(a);
  }
  return out;
}

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

export async function runKb(argv: string[], log: (s: string) => void = console.log): Promise<number> {
  const args = parseArgs(argv);
  const [cmd, ...rest] = args._;
  const dbPath = str(args.db) ?? DEFAULT_DB;
  let store: KnowledgeStore | null = null;
  try {
    if (cmd === "init") {
      store = await openLocalStore(dbPath, { seed: true });
      const c = await store.counts();
      log(`Knowledge base ready at ${dbPath}: ${c.rules} rules, ${c.sources} sources, ${c.chunks} chunks, ${c.observations} observations.`);
      return 0;
    }
    store = await openLocalStore(dbPath);
    if (cmd === "search") {
      const query = rest.join(" ");
      if (!query) throw new Error('usage: kb:search -- "query" [--feature f] [--process p] [--family f] [--candidates]');
      const hits = await store.search(query, {
        limit: Number(str(args.limit) ?? 10),
        filter: { feature: str(args.feature), process: str(args.process), family: str(args.family), includeCandidates: args.candidates === true },
      });
      if (!hits.length) log("No results.");
      for (const h of hits)
        log(`${h.score.toFixed(4)}  [${h.kind}${h.status ? `:${h.status}` : ""}] ${h.id}  ${h.title}${h.source ? `  (${h.source}${h.locator ? `, ${h.locator}` : ""})` : ""}\n         ${h.text.slice(0, 160)}`);
      return 0;
    }
    if (cmd === "stats") {
      const c = await store.counts();
      log(Object.entries(c).map(([k, v]) => `${k}: ${v}`).join("\n"));
      const types = str(args.feature) ? [str(args.feature)!] : Object.keys(c).filter((k) => k.startsWith("observations.")).map((k) => k.slice(13));
      for (const t of types) {
        log(`\n${t}`);
        log("  metric                 n      min      p10      p50      p90      max");
        for (const s of await store.stats(t))
          log(
            `  ${s.metric.padEnd(18)} ${String(s.n).padStart(5)} ${[s.min, s.p10, s.p50, s.p90, s.max].map((v) => v.toFixed(3).padStart(8)).join(" ")}`,
          );
      }
      return 0;
    }
    if (cmd === "review") {
      const [action, id] = rest;
      if (!action || action === "list") {
        const cands = await store.listRules({ statuses: ["candidate"] });
        if (!cands.length) log("No candidate rules waiting for review.");
        for (const r of cands)
          log(`${r.id}  [${r.severity}] ${r.title}\n  ${r.statement}\n  quote: "${r.quote ?? ""}"\n  source: ${r.source ?? r.documentId ?? "?"} ${r.locator ?? ""}\n`);
        return 0;
      }
      if (!id || !["promote", "reject"].includes(action)) throw new Error("usage: kb:review -- list | promote <ruleId> | reject <ruleId> [--note text]");
      await store.setRuleStatus(id, action === "promote" ? "verified" : "rejected", str(args.note));
      log(`${id}: ${action === "promote" ? "verified" : "rejected"}`);
      return 0;
    }
    throw new Error(`unknown command "${cmd ?? ""}" (init, search, stats, review)`);
  } catch (e) {
    log(`Error: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    await store?.db.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runKb(process.argv.slice(2)).then((code) => process.exit(code));
}
