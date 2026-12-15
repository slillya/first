// part_seen_before: the seen-before card of a part file (package 99 part B, sections 4 and 5). The tool definition is in tools.ts, which
// reads and checks the file exactly as part_review does and runs this through the same queue; this file reads the part's holes and
// shape with the ingestion analysis and words the card from the counts tables in the data folder. It never writes to the data folder.
import { existsSync } from "node:fs";
import { dataPaths } from "../../knowledge/bundle/paths";
import { Store } from "../../pipeline/collect/store";
import type { ManifestEntry } from "../../pipeline/collect/types";
import { type AnalysisEngine } from "../../pipeline/ingest/engine";
import { bodyLoader, bodyOfBytes, rawResolver } from "../../pipeline/counts/bodies";
import { type CardOptions, seenBeforeCard, readOnlyDriver, shapeLines, whyUnavailable } from "../../pipeline/counts/card";

export interface SeenBeforeEnv {
  dataDir: string;
  /** The same limits part_review has. */
  timeoutMs: number;
  maxTriangles: number;
  engine: AnalysisEngine;
}

export type SeenBeforeResult = { ok: true; body: Record<string, unknown> } | { ok: false; error: string; extra: Record<string, unknown> };

export async function seenBefore(env: SeenBeforeEnv, part: { bytes: Uint8Array; name: string; format: "step" | "stl" }, opts: Pick<CardOptions, "unitSystem" | "maxKeys" | "matchShape">): Promise<SeenBeforeResult> {
  const file = dataPaths(env.dataDir, {}).db;
  if (!existsSync(file)) return { ok: true, body: { available: false, reason: "not-built", note: "no data folder with a built database was found, so nothing collected can be shown (run the bundle step)" } };
  const r = await env.engine.analyze({ format: part.format, bytes: part.bytes, maxTriangles: env.maxTriangles, timeLimitMs: env.timeoutMs }, env.timeoutMs);
  if (!r.ok) {
    const timedOut = r.kind === "timeout";
    return { ok: false, error: `could not read ${part.name}: ${r.message}`, extra: timedOut ? { timedOut: true } : {} };
  }
  let db;
  try {
    db = readOnlyDriver(file);
  } catch (e) {
    return { ok: true, body: { available: false, ...whyUnavailable(e) } };
  }
  try {
    let manifest: ManifestEntry[] = [];
    try {
      manifest = await new Store(env.dataDir).readManifest();
    } catch {
      /* no manifest: collected files cannot be compared, and the card says so */
    }
    const addresses = async (_id: number | undefined, sha: string): Promise<string[]> =>
      (await db!.all<{ item_url: string }>("SELECT h.item_url FROM count_holdings h JOIN count_files f ON f.file_id = h.file_id WHERE f.sha256 = ?", [sha])).map((x) => x.item_url).filter(Boolean);
    const card = await seenBeforeCard(db, { format: part.format, holes: r.holes, dims: r.dims, shapeKey: r.shapeKey }, {
      ...opts,
      ownBody: () => bodyOfBytes(part.format, part.bytes),
      bodyOf: bodyLoader(rawResolver(env.dataDir, manifest, addresses)),
      compareBudgetMs: 10_000,
    });
    if (!card.available) return { ok: true, body: { available: false, reason: card.reason, note: card.note } };
    return { ok: true, body: { ...card, ...(card.shape ? { shape: { ...card.shape, lines: shapeLines(card.shape) } } : {}) } };
  } finally {
    await db.close();
  }
}
