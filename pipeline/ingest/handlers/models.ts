// models: STL (binary and ASCII) and STEP files go through the recognizer; the model
// and one observation per recognised feature (plus one for the whole part) are stored.
//
// Orientation of a downloaded model is unknown, so the recognizer runs with
// pullDirection and buildDirection null: draft, undercut and overhang analyses are skipped.
// Every failure is caught into models.error and the run goes on. Guards: a size limit and a
// triangle limit (recorded as a reason, nothing is analysed). The STEP kernel starts once, lazily,
// and if it will not start the reason is recorded for each STEP model and STL still works.
import path from "node:path";
import type { Feature, PartFeatures } from "../../../src/review/types";
import type { ManifestEntry } from "../../collect/types";
import { type AnalysisEngine, InProcessEngine } from "../engine";
import { stlTriangleCount } from "../analysis";
import { type BodyLoader, bodyLoader, rawResolver } from "../../counts/bodies";
import { type Holding, holdingOf, recordCounts } from "../../counts/ingest";
import type { Counts, HandlerResult, IngestContext, IngestHandler } from "../types";
import { httpUrl, pathExt } from "../util";

export { stlTriangleCount };
export type { StepLoader } from "../analysis";

/** Version of the model analysis. Bump it when the metrics change: models are then analysed again. */
export const MODEL_VERSION = 3;

/** Only licenses that allow the file to be used at all: no unknown, undeclared or all-rights-reserved model is analysed. */
export const MODEL_LICENSE_CLASSES = ["public-domain", "open", "open-noncommercial"] as const;

export type Metrics = Record<string, number | boolean | null>;

const STL_EXT = new Set(["stl"]);
const STEP_EXT = new Set(["step", "stp"]);
export const modelFormat = (file: string): "stl" | "step" | null => {
  const ext = pathExt(file);
  return STL_EXT.has(ext) ? "stl" : STEP_EXT.has(ext) ? "step" : null;
};

const round = (v: number, d = 4): number => Math.round(v * 10 ** d) / 10 ** d;
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Numeric and boolean fields of an object, one level of nesting flattened (hook.height -> hookHeight). Vectors, ids and lists are left out. */
function flatten(o: Record<string, unknown>, prefix = "", out: Metrics = {}): Metrics {
  for (const [k, v] of Object.entries(o)) {
    if (k === "id" || k === "type" || k === "faceIds") continue;
    const key = prefix ? prefix + k[0].toUpperCase() + k.slice(1) : k;
    if (fin(v)) out[key] = round(v);
    else if (typeof v === "boolean") out[key] = v;
    else if (v && typeof v === "object" && !Array.isArray(v) && !prefix) flatten(v as Record<string, unknown>, key, out);
  }
  return out;
}

const ratio = (out: Metrics, name: string, a: unknown, b: unknown): void => {
  if (fin(a) && fin(b) && b > 1e-9) out[name] = round(a / b);
};

/**
 * Metrics of one recognised feature. Every numeric field is stored under its own name, so a
 * feature type the recognizer gains later is stored without any change here. Ratios that
 * the rules and statistics use are added for the types known today.
 */
export function featureMetrics(f: Feature): Metrics {
  const o = f as unknown as Record<string, unknown>;
  const m = flatten(o);
  switch (f.type) {
    case "hole":
      ratio(m, "depthOverDiameter", o.depth, o.diameter);
      break;
    case "shaft":
      ratio(m, "lengthOverDiameter", o.length, o.diameter);
      break;
    case "cantilever":
      ratio(m, "lengthOverRootThickness", o.length, o.thicknessRoot);
      ratio(m, "widthOverRootThickness", o.width, o.thicknessRoot);
      ratio(m, "tipOverRootThickness", o.thicknessTip, o.thicknessRoot);
      if (f.rootRadius != null) ratio(m, "rootRadiusOverThickness", f.rootRadius, o.thicknessRoot);
      if (f.hook) ratio(m, "hookHeightOverThickness", f.hook.height, o.thicknessRoot);
      break;
    case "boss":
      ratio(m, "holeDepthOverDiameter", o.holeDepth, o.holeDiameter);
      ratio(m, "wallOverHoleDiameter", o.wall, o.holeDiameter);
      ratio(m, "heightOverOuterDiameter", o.height, o.outerDiameter);
      break;
    case "rib":
      ratio(m, "heightOverThickness", o.height, o.thickness);
      ratio(m, "thicknessOverWall", o.thickness, o.wallThickness);
      break;
    case "inside-corner":
      ratio(m, "radiusOverWall", o.radius, o.wallThickness);
      break;
    case "coaxial-pair":
      ratio(m, "clearanceOverHoleDiameter", o.clearance, o.holeDiameter);
      break;
    default:
      break;
  }
  return m;
}

/** The part-level observation: sorted bounding-box sizes, wall statistics and feature counts. */
export function partMetrics(r: PartFeatures, triangles: number): Metrics {
  const size = [0, 1, 2].map((i) => r.bbox.max[i] - r.bbox.min[i]).sort((a, b) => a - b);
  const m: Metrics = { triangles, sizeMin: round(size[0]), sizeMid: round(size[1]), sizeMax: round(size[2]), featureCount: r.features.length };
  m.diagonal = round(Math.hypot(size[0], size[1], size[2]));
  m.wallMin = fin(r.thickness.min) ? round(r.thickness.min) : null;
  m.wallMedian = fin(r.thickness.median) ? round(r.thickness.median) : null;
  ratio(m, "wallMinOverSizeMax", r.thickness.min, size[2]);
  ratio(m, "wallMedianOverSizeMax", r.thickness.median, size[2]);
  ratio(m, "sizeMaxOverSizeMin", size[2], size[0]);
  const walls = r.features.filter((f) => f.type === "thin-wall");
  m.thinWallCount = walls.length;
  if (walls.length) {
    const t = walls.map((w) => (w as { thickness: number }).thickness).sort((a, b) => a - b);
    m.thinWallMin = round(t[0]);
    m.thinWallMedian = round(t[Math.floor((t.length - 1) / 2)]);
    m.thinWallArea = round(walls.reduce((a, w) => a + (w as { area: number }).area, 0));
  }
  const byType = new Map<string, number>();
  for (const f of r.features) byType.set(f.type, (byType.get(f.type) ?? 0) + 1);
  for (const [t, n] of [...byType].sort()) m[`count_${t.replace(/[^a-z0-9]+/gi, "_")}`] = n;
  return m;
}

export interface ModelInput {
  id: string;
  source: string;
  uri: string;
  title: string;
  license: string;
  /** File name or path, for the format. */
  file: string;
  bytes: Uint8Array;
  /** Content hash of the bytes. With `counts` it is what the seen-before counts key the file by. */
  sha256?: string;
  /** Where the connector says the file was found. Without it the file is stored as before and nothing is counted (package 99 part B). */
  counts?: Holding | null;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 300);

export class ModelAnalyzer {
  private loaders = new WeakMap<IngestContext, BodyLoader>();

  /**
   * `timeoutMs` is the time budget of one model, for engines that can stop an analysis.
   * `bodyOf` rebuilds bodies for the shape classes of the seen-before counts; by default it reads the stored raw files of the data folder.
   */
  constructor(
    readonly engine: AnalysisEngine = new InProcessEngine(),
    readonly timeoutMs = 30_000,
    readonly bodyOf?: BodyLoader,
  ) {}

  private loaderFor(ctx: IngestContext): BodyLoader {
    if (this.bodyOf) return this.bodyOf;
    let l = this.loaders.get(ctx);
    if (!l) {
      const addresses = async (fileId: number | undefined, sha: string): Promise<string[]> =>
        (await ctx.kb.db.all<{ item_url: string }>("SELECT h.item_url FROM count_holdings h JOIN count_files f ON f.file_id = h.file_id WHERE f.sha256 = ?", [sha])).map((r) => r.item_url).filter(Boolean);
      l = bodyLoader(rawResolver(ctx.root, ctx.manifest, addresses));
      this.loaders.set(ctx, l);
    }
    return l;
  }

  /** The counts rows of a model the recogniser refused (limit, time, memory, error): a row with the reason, no holes, no shape. */
  private async countRefused(ctx: IngestContext, m: ModelInput, format: "stl" | "step" | null, reason: string): Promise<void> {
    if (!m.counts || !m.sha256 || !format) return;
    await recordCounts(ctx.kb.db, { sha256: m.sha256, format, ok: false, reason }, m.counts, { force: ctx.force });
  }

  close(): Promise<void> {
    return this.engine.close();
  }

  /** True when the model was analysed (or deliberately skipped) by this version of the analysis. */
  async known(ctx: IngestContext, id: string): Promise<boolean> {
    const r = await ctx.kb.db.all("SELECT 1 AS x FROM model_analysis WHERE model_id = ? AND handler_version = ? AND status IN ('ok', 'skipped')", [id, MODEL_VERSION]);
    return r.length > 0;
  }

  /**
   * Write the model. The observations go in first and the analysis marker last, so a crash in between
   * leaves a model that is analysed again, never one that looks finished and is empty. A model that is already
   * stored keeps its first source, address, title and license: later sightings only add provenance rows.
   */
  private async store(ctx: IngestContext, m: ModelInput, format: string | null, triangles: number | null, error: string | null, observations: Array<[string, Metrics]>, status: "ok" | "skipped" | "timeout" | "memory" | null): Promise<void> {
    const db = ctx.kb.db;
    await db.run("DELETE FROM observations WHERE model_id = ?", [m.id]);
    for (const [type, metrics] of observations) await ctx.kb.addObservation(m.id, type, metrics);
    await db.run(
      `INSERT INTO models (id, source, uri, title, license, format, triangles, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET format = excluded.format, triangles = excluded.triangles, error = excluded.error, analyzed_at = datetime('now')`,
      [m.id, m.source, httpUrl(m.uri), m.title, m.license, format, triangles, error],
    );
    ctx.track("models", m.id);
    await db.run("DELETE FROM model_analysis WHERE model_id = ?", [m.id]);
    if (status) await db.run("INSERT INTO model_analysis (model_id, handler_version, status) VALUES (?, ?, ?)", [m.id, MODEL_VERSION, status]);
  }

  /** Analyse one model and store it. Never throws for a bad model: the reason goes into models.error. */
  async analyze(ctx: IngestContext, m: ModelInput): Promise<HandlerResult> {
    const format = modelFormat(m.file);
    const skipped = async (error: string, triangles: number | null): Promise<HandlerResult> => {
      await this.store(ctx, m, format, triangles, error, [], "skipped");
      await this.countRefused(ctx, m, format, error);
      return { counts: { models: 1, model_errors: 1 }, detail: error, status: "skipped" };
    };
    const retryable = async (kind: "timeout" | "memory", error: string): Promise<HandlerResult> => {
      await this.store(ctx, m, format, null, error, [], kind);
      await this.countRefused(ctx, m, format, error);
      return { counts: { models: 1, model_errors: 1 }, detail: error, status: kind };
    };
    const failed = async (error: string, triangles: number | null): Promise<HandlerResult> => {
      await this.store(ctx, m, format, triangles, error, [], null);
      await this.countRefused(ctx, m, format, error);
      return { counts: { models: 1, model_errors: 1 }, detail: error, status: "error" };
    };
    try {
      if (!format) return { counts: {}, status: "skipped", detail: `unsupported model format "${pathExt(m.file) || "none"}" (the recognizer reads STL and STEP)` };
      return await this.run(ctx, m, format, skipped, failed, retryable);
    } catch (e) {
      try {
        return await failed(`analysis failed: ${msg(e)}`, null);
      } catch (e2) {
        return { counts: {}, status: "error", detail: `analysis failed and the failure could not be stored: ${msg(e2)}` };
      }
    }
  }

  private async run(
    ctx: IngestContext,
    m: ModelInput,
    format: "stl" | "step",
    skipped: (e: string, t: number | null) => Promise<HandlerResult>,
    failed: (e: string, t: number | null) => Promise<HandlerResult>,
    retryable: (kind: "timeout" | "memory", e: string) => Promise<HandlerResult>,
  ): Promise<HandlerResult> {
    if (m.bytes.byteLength > ctx.limits.maxModelBytes) return skipped(`skipped: ${m.bytes.byteLength} bytes exceeds the size limit of ${ctx.limits.maxModelBytes}`, null);
    const r = await this.engine.analyze({ format, bytes: m.bytes, maxTriangles: ctx.limits.maxTriangles, timeLimitMs: ctx.limits.timeLimitMs ?? this.timeoutMs }, ctx.limits.timeLimitMs ?? this.timeoutMs);
    if (!r.ok) {
      if (r.kind === "limit") return skipped(`skipped: ${r.message}`, r.triangles ?? null);
      if (r.kind === "timeout") return retryable("timeout", `skipped: ${r.message}`);
      if (r.kind === "memory") return retryable("memory", `skipped: ${r.message}`);
      if (r.kind === "kernel") return failed(`STEP kernel unavailable: ${r.message}`, null);
      return failed(`analysis failed: ${r.message}`, null);
    }
    const obs: Array<[string, Metrics]> = [["part", partMetrics(r.part, r.triangles)], ...r.part.features.map((f): [string, Metrics] => [f.type, featureMetrics(f)])];
    await this.store(ctx, m, format, r.triangles, null, obs, "ok");
    const counts: Counts = { models: 1, observations: obs.length };
    if (m.counts && m.sha256) {
      const w = await recordCounts(ctx.kb.db, { sha256: m.sha256, format, ok: true, holes: r.holes, dims: r.dims, shapeKey: r.shapeKey, bytes: m.bytes }, m.counts, { force: ctx.force, bodyOf: this.loaderFor(ctx) });
      if (w.written) counts.count_files = 1;
    }
    return { counts, detail: `${r.triangles} triangles, analysed in ${r.seconds} s` };
  }

  /** A file that is not read at all, for example because it is over the size limit. */
  async skipUnread(ctx: IngestContext, m: Omit<ModelInput, "bytes">, reason: string): Promise<HandlerResult> {
    await this.store(ctx, { ...m, bytes: new Uint8Array() }, modelFormat(m.file), null, reason, [], "skipped");
    await this.countRefused(ctx, { ...m, bytes: new Uint8Array() }, modelFormat(m.file), reason);
    return { counts: { models: 1, model_errors: 1 }, detail: reason, status: "skipped" };
  }
}

export const modelIdOf = (e: { source: string; sha256: string }): string => `${e.source}:${e.sha256.slice(0, 16)}`;

/** Handler factory: tests inject an engine, and limits come from the context. */
export function createModelsHandler(analyzer: ModelAnalyzer = new ModelAnalyzer()): IngestHandler & { analyzer: ModelAnalyzer } {
  return {
    id: "models",
    version: MODEL_VERSION,
    analyzer,
    licenseClasses: [...MODEL_LICENSE_CLASSES],
    matches: (e: ManifestEntry) => e.path.startsWith("models/") || modelFormat(e.path) !== null,
    async ingest(ctx, e, body) {
      // A downloaded model is counted under the origin its entry declares (meta.originKind); entries that declare none are stored as before.
      return analyzer.analyze(ctx, { id: modelIdOf(e), source: e.source, uri: e.url, title: e.title || path.basename(String(e.meta?.path ?? e.url)), license: e.license, file: e.path, bytes: body, sha256: e.sha256, counts: holdingOf(e, e.url) });
    },
  };
}
