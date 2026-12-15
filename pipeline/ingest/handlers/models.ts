// models: STL (binary and ASCII) and STEP files go through the recognizer; the model
// and one observation per recognised feature (plus one for the whole part) are stored.
//
// Orientation of a downloaded model is unknown, so the recognizer runs with
// pullDirection and buildDirection null: draft, undercut and overhang analyses are skipped.
// Every failure is caught into models.error and the run goes on. Guards: a size limit and a
// triangle limit (recorded as a reason, nothing is analysed). The STEP kernel starts once, lazily,
// and if it will not start the reason is recorded for each STEP model and STL still works.
import { createRequire } from "node:module";
import path from "node:path";
import { recognize } from "../../../src/review/recognize";
import { parseSTL, segmentMesh } from "../../../src/review/mesh/segment";
import type { Feature, PartFeatures, ReviewMesh } from "../../../src/review/types";
import type { ManifestEntry } from "../../collect/types";
import type { Counts, HandlerResult, IngestContext, IngestHandler } from "../types";
import { pathExt } from "../util";

export type Metrics = Record<string, number | boolean | null>;

/** Reads a STEP file into recognizer input. Injected in tests, defaulting to the OpenCascade kernel. */
export type StepLoader = (data: ArrayBuffer) => Promise<ReviewMesh>;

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
    else if (typeof v === "boolean") out[key] = v ? 1 : 0;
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

/** Triangles in STL bytes without parsing them: from the header when binary, else by counting facets. */
export function stlTriangleCount(bytes: Uint8Array): number {
  if (bytes.byteLength >= 84) {
    const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
    if (84 + n * 50 === bytes.byteLength) return n;
  }
  const text = new TextDecoder().decode(bytes);
  return (text.match(/\bendfacet\b/g) ?? []).length;
}

/** Default STEP loader: starts the OpenCascade kernel once, then reads the file into a tessellated mesh with exact face kinds. */
export async function openCascadeStepLoader(): Promise<StepLoader> {
  const require = createRequire(import.meta.url);
  const [{ setOC }, oc, importer, brep] = await Promise.all([
    import("replicad"),
    import("replicad-opencascadejs"),
    import("../../../src/kernel/importer"),
    import("../../../src/review/brep"),
  ]);
  const init = (oc as unknown as { default: (o: object) => Promise<unknown> }).default;
  setOC((await init({ locateFile: () => require.resolve("replicad-opencascadejs/wasm") })) as never);
  return async (data) => brep.reviewMeshOf(await importer.importAsset("step", data));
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
}

export class ModelAnalyzer {
  private kernel: Promise<StepLoader> | null = null;
  constructor(private loadKernel: () => Promise<StepLoader> = openCascadeStepLoader) {}

  /** Starts the kernel on first use. A failure is kept, so it is not tried again for every STEP file. */
  private stepLoader(): Promise<StepLoader> {
    this.kernel ??= this.loadKernel();
    return this.kernel;
  }

  /** Analyse one model and store it. Never throws for a bad model: the reason goes into models.error. */
  async analyze(ctx: IngestContext, m: ModelInput): Promise<HandlerResult> {
    const format = modelFormat(m.file);
    const base = { id: m.id, source: m.source, uri: m.uri, title: m.title, license: m.license, format };
    const fail = async (error: string, triangles: number | null, status: "error" | "skipped"): Promise<HandlerResult> => {
      await ctx.kb.addModel({ ...base, triangles, error });
      return { counts: { models: 1, model_errors: 1 }, detail: error, status };
    };
    try {
      if (!format) return { counts: {}, status: "skipped", detail: `unsupported model format "${pathExt(m.file) || "none"}" (the recognizer reads STL and STEP)` };
      if (m.bytes.byteLength > ctx.limits.maxModelBytes) return await fail(`skipped: ${m.bytes.byteLength} bytes exceeds the size limit of ${ctx.limits.maxModelBytes}`, null, "skipped");
      let mesh: ReviewMesh;
      let triangles: number;
      if (format === "stl") {
        triangles = stlTriangleCount(m.bytes);
        if (triangles > ctx.limits.maxTriangles) return await fail(`skipped: ${triangles} triangles exceeds the limit of ${ctx.limits.maxTriangles}`, triangles, "skipped");
        const { positions, indices } = parseSTL(m.bytes);
        if (!indices.length) throw new Error("the STL file has no triangles");
        mesh = segmentMesh(positions, indices);
      } else {
        let load: StepLoader;
        try {
          load = await this.stepLoader();
        } catch (e) {
          return await fail(`STEP kernel unavailable: ${msg(e)}`, null, "error");
        }
        const copy = new Uint8Array(m.bytes);
        mesh = await load(copy.buffer);
        triangles = mesh.indices.length / 3;
        if (triangles > ctx.limits.maxTriangles) return await fail(`skipped: ${triangles} triangles exceeds the limit of ${ctx.limits.maxTriangles}`, triangles, "skipped");
      }
      const result = recognize(mesh, { pullDirection: null, buildDirection: null });
      await ctx.kb.addModel({ ...base, triangles, error: null });
      await ctx.kb.addObservation(m.id, "part", partMetrics(result, triangles));
      for (const f of result.features) await ctx.kb.addObservation(m.id, f.type, featureMetrics(f));
      const counts: Counts = { models: 1, observations: 1 + result.features.length };
      return { counts };
    } catch (e) {
      // A failure after addModel (an observation write) is also recorded on the model row.
      return await fail(`analysis failed: ${msg(e)}`, null, "error");
    }
  }
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 300);

export const modelIdOf = (e: { source: string; sha256: string }): string => `${e.source}:${e.sha256.slice(0, 16)}`;

/** Handler factory: tests inject a kernel loader and limits come from the context. */
export function createModelsHandler(analyzer: ModelAnalyzer = new ModelAnalyzer()): IngestHandler & { analyzer: ModelAnalyzer } {
  return {
    id: "models",
    version: 1,
    analyzer,
    matches: (e: ManifestEntry) => e.path.startsWith("models/") || modelFormat(e.path) !== null,
    async ingest(ctx, e, body) {
      const r = await analyzer.analyze(ctx, { id: modelIdOf(e), source: e.source, uri: e.url, title: e.title || path.basename(String(e.meta?.path ?? e.url)), license: e.license, file: e.path, bytes: body });
      return r;
    },
  };
}
