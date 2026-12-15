// Takes an auditor's results file into the manifest of published keys:
//   npx tsx benchmark/reference/audit-import.ts <results.json> [--by <name>] [--on <YYYY-MM-DD>] [--dry]
// The file is an array of { id, state, sourceUrl, sourceSha256, page, values: [{ ask, key, source, unit, agrees }], note } with state one of
// confirmed, confirmed-by-evaluation, differs, locator-not-found, source-unreachable, no-solution-in-source.
// Refused, with nothing written: an id the manifest does not know; a problem whose current hash is not the manifest's (it changed since
// the manifest entry was made); a result whose key values differ from the problem's current answers (it changed since the audit); a
// state it does not know; a confirmed or differs result with no source hash.
// Written for each result: audit.state (confirmed and confirmed-by-evaluation give confirmed; differs gives differs; the three states
// that mean the reader could not compare leave not-audited, with the reason in the note), by, on, note and sourceSha256.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MANIFEST_FILE, committedProblems, problemHash, readManifest, type Audit, type Manifest } from "./published-keys";
import type { Problem } from "../schema";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export interface AuditResult {
  id: string;
  state: string;
  sourceUrl?: string;
  sourceSha256?: string;
  page?: unknown;
  values?: { ask: string; key: number; source: number; unit?: string; agrees: boolean }[];
  note?: string;
}
/** Short notes in our own words where the audit found a slip in the source that stays inside the tolerance (the key stands). */
export const NOTES: Record<string, string> = {
  "1050-ps9-w10x60-shear-stress": "the source's web term uses a slightly wrong lever arm; the corrected value is 0.3% lower, inside the 2% tolerance; the key stands.",
  "2002-quiz2-fatigue-life-actual-range": "the source's arithmetic carries small slips (0.5% and 0.8%), inside the 2% tolerance; the key stands.",
  "2003-ps10-vibration-isolation-table": "the source's table value is 1.1% above the exact value, inside the 2% tolerance; the key stands.",
  "2003-ps10-cart-rod-two-dof": "one printed coefficient of the source is slightly off; the printed roots and mode shapes are right; the key stands.",
  "2002-hw6-fatigue-life-stress": "a printed line of the source has a unit slip; the printed result is right; the key stands.",
};
const STATES = ["confirmed", "confirmed-by-evaluation", "differs", "locator-not-found", "source-unreachable", "no-solution-in-source"];

/** The manifest after the results are taken in, or the reasons for refusing (nothing is changed on a refusal). */
export function importAudit(manifest: Manifest, problems: Problem[], results: AuditResult[], by: string, on: string): { manifest?: Manifest; refused: string[] } {
  const refused: string[] = [];
  const byId = new Map(manifest.entries.map((e) => [e.id, e]));
  const prob = new Map(problems.map((p) => [p.id, p]));
  const next = new Map<string, Audit>();
  for (const r of results) {
    const e = byId.get(r.id);
    if (!e) {
      refused.push(`${r.id}: not in the manifest of published keys`);
      continue;
    }
    const p = prob.get(r.id);
    if (!p) {
      refused.push(`${r.id}: no published problem of that id`);
      continue;
    }
    if (e.hash !== problemHash(p)) refused.push(`${r.id}: the problem has changed since the manifest entry was made (hash differs)`);
    if (!STATES.includes(r.state)) {
      refused.push(`${r.id}: unknown state "${r.state}"`);
      continue;
    }
    for (const v of r.values ?? []) {
      const ask = p.asks.find((a) => a.quantity === v.ask);
      if (!ask) refused.push(`${r.id}: the audit compared an ask "${v.ask}" that the problem does not have`);
      else if (!(Math.abs(ask.answer - v.key) <= 1e-9 * Math.max(1, Math.abs(ask.answer)))) refused.push(`${r.id}: the key audited for "${v.ask}" was ${v.key}; the problem now says ${ask.answer} (changed since the audit)`);
    }
    const compared = r.state === "confirmed" || r.state === "confirmed-by-evaluation" || r.state === "differs";
    if (compared && !r.sourceSha256) refused.push(`${r.id}: a ${r.state} result must carry the sha256 of the source it was compared with`);
    const state: Audit["state"] = r.state === "differs" ? "differs" : compared ? "confirmed" : "not-audited";
    const reason = compared ? "" : `audit: ${r.state}. `;
    // the note is ours: the auditor's text is not copied (it may quote the document); only the state, the source's hash and the page are taken
    const own = [NOTES[r.id], compared ? "" : `audit: ${r.state}.`, r.state === "confirmed-by-evaluation" ? "confirmed by evaluating the source's own formula: one printed value has its decimal point dropped." : "", p.keySuspect ? "the printed solution is wrong; see keySuspect." : ""].filter(Boolean).join(" ");
    next.set(r.id, { state, by, on, note: own, ...(r.sourceSha256 ? { sourceSha256: r.sourceSha256 } : {}), ...(r.page !== undefined && (typeof r.page === "number" || typeof r.page === "string") ? { page: r.page } : {}) });
  }
  if (refused.length) return { refused };
  return { refused, manifest: { ...manifest, entries: manifest.entries.map((e) => (next.has(e.id) ? { ...e, audit: next.get(e.id)! } : e)) } };
}

function main(): void {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--by" && args[args.indexOf(a) - 1] !== "--on");
  const opt = (n: string, d: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
  if (!file) {
    console.error("usage: npx tsx benchmark/reference/audit-import.ts <results.json> [--by <name>] [--on <YYYY-MM-DD>] [--dry]");
    process.exit(2);
  }
  const manifest = readManifest(ROOT);
  if (!manifest) {
    console.error(`no manifest at ${MANIFEST_FILE}`);
    process.exit(2);
  }
  const results = JSON.parse(readFileSync(file, "utf8")) as AuditResult[];
  const problems = committedProblems(ROOT).flatMap((l) => (l.problem ? [l.problem] : []));
  const r = importAudit(manifest, problems, results, opt("--by", "independent audit"), opt("--on", new Date().toISOString().slice(0, 10)));
  if (!r.manifest) {
    for (const m of r.refused) console.error(`refused: ${m}`);
    console.error("nothing written");
    process.exit(1);
  }
  const counts: Record<string, number> = {};
  for (const e of r.manifest.entries) counts[e.audit.state] = (counts[e.audit.state] ?? 0) + 1;
  if (!args.includes("--dry")) writeFileSync(join(ROOT, MANIFEST_FILE), JSON.stringify(r.manifest, null, 2) + "\n");
  console.log(`${args.includes("--dry") ? "dry run: " : ""}imported ${results.length} results into ${MANIFEST_FILE}: ${Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(", ")}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
