// The manifest of published keys (benchmark/reference/published-keys.json): for each published problem its id, the sha256 of the
// canonical JSON of its source, statement, givens, asks (answers and tolerances) and keyOrigin, and an audit state. A published key is
// an answer read from a source document; nobody has to believe it until an independent reader has compared it with that document.
//   not-audited  nobody has compared the key with its source (the state of every entry when the manifest is made)
//   confirmed    an independent reader found the source's answer equal to the key
//   differs      an independent reader found the source's answer different from the key
// A calculation is V2 only when a problem whose key is `confirmed` makes the mutant fail. Adding or editing a published problem
// changes its hash, so it needs a change to this file, which is a visible act; the scoreboard is RED until it is made.
// `npx tsx benchmark/reference/published-keys.ts --write` adds entries for new problems and resets the audit of a problem whose hash
// changed; it never sets a state to confirmed or differs (benchmark/reference/audit-import.ts does, from an auditor's file).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Problem } from "../schema";
import { loadProblems, type LoadedFile } from "../runner";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const MANIFEST_FILE = join("benchmark", "reference", "published-keys.json");
export type AuditState = "not-audited" | "confirmed" | "differs";
export interface Audit {
  state: AuditState;
  by: string | null;
  on: string | null;
  note: string;
  sourceSha256?: string;
  /** The page of the source document where the solution was read. */
  page?: number | string;
}
export interface KeyEntry {
  id: string;
  hash: string;
  audit: Audit;
}
export interface Manifest {
  /** What the hash covers. */
  covers: string;
  entries: KeyEntry[];
}
export const COVERS = "sha256 of the canonical JSON (sorted keys, no spaces) of { source, statement, givens, asks, keyOrigin }";

/** Canonical JSON: object keys sorted at every level, no whitespace. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
export function problemHash(p: Problem): string {
  const { source, statement, givens, asks, keyOrigin } = p;
  return createHash("sha256").update(canonical({ source, statement, givens, asks, keyOrigin })).digest("hex");
}

export const publishedOf = (loaded: LoadedFile[]): Problem[] => loaded.flatMap((l) => (l.problem && l.problem.keyOrigin === "published" ? [l.problem] : []));
/** The committed problems (benchmark/problems), never the private folder. */
export const committedProblems = (root: string = ROOT): LoadedFile[] => loadProblems([join(root, "benchmark", "problems")], root);

export function readManifest(root: string = ROOT): Manifest | null {
  const f = join(root, MANIFEST_FILE);
  if (!existsSync(f)) return null;
  try {
    return JSON.parse(readFileSync(f, "utf8")) as Manifest;
  } catch {
    return null;
  }
}

export interface ManifestReport {
  /** Published problems. */
  total: number;
  confirmed: number;
  differs: number;
  notAudited: number;
  /** Each a reason for RED: a published problem missing from the manifest, a changed hash, a manifest entry with no problem, a refused or malformed file. */
  problems: string[];
  /** The audit state of every published problem whose manifest entry matches its hash; others are not-audited. */
  states: Map<string, AuditState>;
  /** Published problems whose key is marked suspect (the source's own solution is wrong): audited as a transcription, never used as a key. */
  suspect: string[];
  /** Of the confirmed keys, those confirmed by evaluating the source's own formula (a printed value was damaged). */
  byEvaluation: number;
  /** The states the grades use: as `states`, but a suspect problem is not-audited, so it gives no V2 and no "checked by a published key". */
  usable: Map<string, AuditState>;
}

export function checkManifest(loaded: LoadedFile[], manifest: Manifest | null): ManifestReport {
  const published = publishedOf(loaded);
  const problems: string[] = [];
  const states = new Map<string, AuditState>();
  if (!manifest || !Array.isArray(manifest.entries)) {
    problems.push(`the manifest of published keys is missing or unreadable (${MANIFEST_FILE}): npx tsx benchmark/reference/published-keys.ts --write`);
    for (const p of published) states.set(p.id, "not-audited");
    return { total: published.length, confirmed: 0, differs: 0, notAudited: published.length, problems, states, suspect: [], byEvaluation: 0, usable: states };
  }
  const byId = new Map<string, KeyEntry>();
  for (const e of manifest.entries) {
    if (byId.has(e.id)) problems.push(`the manifest lists ${e.id} twice`);
    byId.set(e.id, e);
  }
  for (const p of published) {
    const e = byId.get(p.id);
    if (!e) {
      problems.push(`published problem ${p.id} is not in the manifest of published keys`);
      states.set(p.id, "not-audited");
      continue;
    }
    if (e.hash !== problemHash(p)) {
      problems.push(`published problem ${p.id} has changed since the manifest entry was made (hash differs): its audit no longer applies`);
      states.set(p.id, "not-audited");
      continue;
    }
    states.set(p.id, e.audit?.state === "confirmed" || e.audit?.state === "differs" ? e.audit.state : "not-audited");
  }
  const have = new Set(published.map((p) => p.id));
  for (const e of manifest.entries) if (!have.has(e.id)) problems.push(`manifest entry ${e.id} has no published problem`);
  const count = (s: AuditState) => [...states.values()].filter((x) => x === s).length;
  const suspect = published.filter((p) => p.keySuspect).map((p) => p.id).sort();
  const usable = new Map([...states].map(([id, st]) => [id, suspect.includes(id) ? ("not-audited" as AuditState) : st]));
  return { total: published.length, confirmed: count("confirmed"), differs: count("differs"), notAudited: count("not-audited"), problems, states, suspect, byEvaluation: manifest.entries.filter((e) => states.get(e.id) === "confirmed" && /confirmed by evaluating/.test(e.audit?.note ?? "")).length, usable };
}

let memo: Map<string, AuditState> | undefined;
/** The audit states the grades use (memoized per process): a key whose manifest entry does not match, or that is marked suspect, is not-audited. */
export function keyStates(): Map<string, AuditState> {
  return (memo ??= checkManifest(committedProblems(), readManifest()).usable);
}
export const resetKeyStates = () => {
  memo = undefined;
};

function write(): void {
  const loaded = committedProblems();
  const old = readManifest();
  const prev = new Map((old?.entries ?? []).map((e) => [e.id, e]));
  const entries: KeyEntry[] = publishedOf(loaded)
    .map((p): KeyEntry => {
      const hash = problemHash(p);
      const e = prev.get(p.id);
      return e && e.hash === hash ? e : { id: p.id, hash, audit: { state: "not-audited", by: null, on: null, note: e ? "the problem changed since its last audit" : "" } };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(join(ROOT, MANIFEST_FILE), JSON.stringify({ covers: COVERS, entries }, null, 2) + "\n");
  console.log(`wrote ${MANIFEST_FILE}: ${entries.length} published keys`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.includes("--write")) write();
