// The seen-before card (package 99 part B, section 4): for a part the user brings, how often have the standard sizes of its holes
// been seen in what was collected, and what else collected has the same shape. Nothing is computed here that src/counts did not
// already compute at build time: this file reads count_stats rows and words them. The wording of a figure is the estimator's, verbatim.
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import type { SqlDriver, SqlValue } from "../../knowledge/driver";
import { compare, keyRanges, keysAgree, samePart, type Body, type ShapeKey } from "../../src/identity";
import { CALIBRATION_STATEMENT, formatCountKey, identifyHole, unitSystemEvidence, type CountKey } from "../../src/standards";
import type { BodyLoader, FileFormat } from "./bodies";
import { decodeKey } from "./classes";
import { geometryOf } from "./ingest";
import { holeKey, type Geometry } from "./holes";
import { unitSystemOf, type UnitSystem } from "./build";

/** What the worker read from the imported part (the same fields ingestion keeps). */
export interface PartAnalysis {
  format: FileFormat;
  holes: { diameter: number; depth: number; through: boolean }[];
  dims: number[];
  shapeKey: ShapeKey | null;
}

export interface CardOptions {
  /** Override the unit system the evidence gives. */
  unitSystem?: "inch" | "metric";
  /** Most blocks returned (default 20, at most 100). */
  maxKeys?: number;
  /** Compare the part's shape with the collected shapes (default true). */
  matchShape?: boolean;
  /** Body of the imported part, for the comparison. Without it nothing can be confirmed. */
  ownBody?: () => Promise<Body | null>;
  /** Bodies of collected files, from the data folder. */
  bodyOf?: BodyLoader;
  /** Time allowed to the comparisons in total, ms (default 10 000), and the most compare calls (5). */
  compareBudgetMs?: number;
}

export const CARD_CAVEAT = "What has been collected over-represents projects that publish their CAD files and the repositories chosen as seeds; it is not a sample of all parts made.";
export const MESH_NOT_COUNTED = "Holes read from a mesh are not counted yet.";
export const MAX_COMPARES = 5;

/**
 * The structured figure of a block. A published or too-few row carries the figure; a withheld row carries only how often the key was
 * seen (`designs`, `sampleOriginNames`), why nothing more is given, and the counts of what is open. Nothing a share can be worked out
 * from is in a withheld row: no estimate, interval or bounds, no size of the sample, no estimate without the most influential origin.
 * No origin is named anywhere.
 */
export interface StatFigure {
  gate: "published" | "withheld" | "too-few";
  gateReason: "open-author-links" | "questioned-designs" | null;
  /** Designs with the key, and origin names holding it: sightings, not a frequency. */
  designs: number;
  sampleOriginNames: number;
  questionedDesigns: number;
  questionedOrigins: number;
  questionedOnlyOrigins: number;
  openAuthorLinks: number;
  estimate: number | null; lo: number | null; hi: number | null; loWidened: number | null; loAllOrigins: number | null; hiAllOrigins: number | null; essUsed: number | null;
  boundLo: number | null; boundHi: number | null;
  origins: number | null; sampleOrigins: number | null; sampleDesigns: number | null;
  influentialDesigns: number | null; estimateWithout: number | null;
  excludedSearchThisKey: number | null; excludedSearchOtherKeys: number | null; excludedCatalogue: number | null; excludedOwner: number | null; listedInCatalogues: number | null;
  mix: unknown; level: number | null; intervalMethod: string | null; robustTo: string | null; verdict: string | null;
}
export interface CardBlock {
  unitSystem: UnitSystem | null;
  /** The unit system block is for, when the evidence could not say (both are shown, each labelled). */
  label: string | null;
  holes: number;
  countKey: CountKey;
  stat: StatFigure | null;
  chance: { f: number | null; lambda: number | null; h: number | null; n: number | null } | null;
  lines: string[];
}
export interface ShapeMatch { verdict: string; reason: string; resolution: number | null }
export interface Card {
  available: boolean;
  note?: string;
  /** Why nothing is available: no counts built (run the bundle step), the database cannot be read, or it is busy. */
  reason?: "not-built" | "unreadable" | "busy";
  build?: { build_id: number; at: string };
  part?: { geometry: Geometry; unitEvidence: { pInch: number; unitSystem: UnitSystem }; holes: number; keys: number };
  blocks?: CardBlock[];
  shape?: { code: string | null; sentence: string | null; matches: ShapeMatch[]; unconfirmed: number; sameShape: number };
  caveat?: string;
  calibration?: string;
}

const sig2 = (p: number): string => {
  const s = p.toPrecision(2);
  return s.includes("e") ? String(Number(s)) : s;
};
const pct2 = (x: number): string => {
  const v = x * 100;
  if (v === 0) return "0%";
  const s = v.toPrecision(2);
  return `${s.includes("e") ? String(Number(s)) : s}%`;
};

interface Row extends Record<string, unknown> {
  statistic: string; q: number; wording: string; gate: "published" | "withheld" | "too-few"; verdict: string; open_author_links: number;
  designs: number; sample_origin_names: number;
  gate_reason: "open-author-links" | "questioned-designs" | null; questioned_designs: number; questioned_origins: number; questioned_only_origins: number;
}

/** True when the file's header says WAL journal mode. */
function walMode(file: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const b = Buffer.alloc(20);
    return readSync(fd, b, 0, 20, 0) === 20 && b[18] === 2 && b[19] === 2;
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * A read-only driver over an existing database file (the tool never changes the data folder). A database in WAL mode that no writer
 * has open (no -wal or -shm beside it) is read as immutable: an ordinary read-only open would leave those two files behind.
 */
export function readOnlyDriver(file: string): SqlDriver {
  const quiet = walMode(file) && !existsSync(`${file}-wal`) && !existsSync(`${file}-shm`);
  const db = new DatabaseSync(quiet ? `${pathToFileURL(file).href}?immutable=1` : file, { readOnly: true });
  return {
    async exec() { throw new Error("read-only"); },
    async run() { throw new Error("read-only"); },
    async all<T>(sql: string, params: SqlValue[] = []) { return db.prepare(sql).all(...params) as T[]; },
    async close() { db.close(); },
  };
}

/** What a failed first query means: no counts built, a database that cannot be read, or one that is busy. */
export function whyUnavailable(e: unknown): { reason: "not-built" | "unreadable" | "busy"; note: string } {
  const m = e instanceof Error ? e.message : String(e);
  if (/no such table/i.test(m)) return { reason: "not-built", note: "no counts have been built in the data folder yet (run the bundle step after collecting and ingesting files)" };
  if (/locked|busy/i.test(m)) return { reason: "busy", note: `the database is busy (${m}): try again in a moment` };
  return { reason: "unreadable", note: `the database in the data folder cannot be read (${m})` };
}

const figureOf = (r: Record<string, any>): StatFigure => {
  const hide = r.gate === "withheld";
  const keep = <T,>(v: T): T | null => (hide ? null : v);
  return {
    gate: r.gate, gateReason: r.gate_reason ?? null, designs: r.designs, sampleOriginNames: r.sample_origin_names,
    questionedDesigns: r.questioned_designs ?? 0, questionedOrigins: r.questioned_origins ?? 0, questionedOnlyOrigins: r.questioned_only_origins ?? 0, openAuthorLinks: r.open_author_links,
    estimate: keep(r.estimate), lo: keep(r.lo), hi: keep(r.hi), loWidened: keep(r.lo_widened), loAllOrigins: keep(r.lo_all_origins), hiAllOrigins: keep(r.hi_all_origins), essUsed: keep(r.ess_used),
    boundLo: keep(r.bound_lo ?? null), boundHi: keep(r.bound_hi ?? null),
    origins: keep(r.origins), sampleOrigins: keep(r.sample_origins), sampleDesigns: keep(r.sample_designs),
    influentialDesigns: keep(r.influential_designs), estimateWithout: keep(r.estimate_without),
    excludedSearchThisKey: keep(r.excluded_search_this_key), excludedSearchOtherKeys: keep(r.excluded_search_other_keys), excludedCatalogue: keep(r.excluded_catalogue), excludedOwner: keep(r.excluded_owner), listedInCatalogues: keep(r.listed_in_catalogues),
    mix: hide ? null : JSON.parse(r.mix), level: keep(r.level), intervalMethod: keep(r.interval_method), robustTo: keep(r.robust_to), verdict: keep(r.verdict),
  };
};

/** The collected line for a row, by its gate (4.1, line 3 and 4). `prefix` is "Collected: " or the depth prefix. */
function collectedLine(prefix: string, r: Row, chance: Record<string, any> | null, proportion: boolean): string {
  if (r.gate === "withheld") {
    const head = `${prefix.replace(/: $/, "")}: not shown.`;
    const seen = `Seen in ${r.designs} designs from ${r.sample_origin_names} origin names`;
    if (r.gate_reason === "questioned-designs")
      return `${head} ${r.questioned_designs} designs of ${r.questioned_origins} origins are not settled as independent designs (shapes other origins hold too, or fork owners' parts), and settling them could move the figure outside its interval. ${seen} whose designs are settled. These are sightings, not a frequency: no share is given, because it could change.`;
    return `${head} ${r.open_author_links} possible same-author pair(s) among the origins of this figure have not been reviewed, and the interval could be too narrow until they are. ${seen}. These are sightings, not a frequency: no share is given until the pairs are reviewed.`;
  }
  const base = `${prefix}${r.wording}`;
  if (r.gate !== "published" || !proportion || !chance) return base;
  if (chance.chance_n === 0 && chance.chance_f === 0) return `${base} Chance matches: none of these designs has a hole of no standard size, so none can land in this window by chance; the lower end is not widened.`;
  if (chance.chance_f === null || chance.chance_f === undefined) return `${base} Chance matches could not be estimated here; the lower end is shown as 0.`;
  return `${base} Chance matches: a hole of no standard size lands in this ${chance.window} mm window in an estimated ${pct2(chance.chance_f)} of designs (from ${chance.chance_h} of ${chance.chance_n} holes of no standard size in this stratum, within 0.5 mm of it); the lower end of the interval allows for that: ${pct2(chance.lo_widened)} instead of ${pct2(chance.lo)}.`;
}

/** The seen-before card of a part. Reads only; never throws for a part with nothing to say. */
export async function seenBeforeCard(db: SqlDriver, part: PartAnalysis, opts: CardOptions = {}): Promise<Card> {
  let build: { build_id: number; at: string; detail: string } | undefined;
  try {
    [build] = await db.all<{ build_id: number; at: string; detail: string }>("SELECT build_id, at, detail FROM count_builds ORDER BY build_id DESC LIMIT 1");
  } catch (e) {
    return { available: false, ...whyUnavailable(e) };
  }
  if (!build) return { available: false, reason: "not-built", note: whyUnavailable(new Error("no such table")).note };
  const geometry = geometryOf(part.format);
  const pInch = unitSystemEvidence(part.dims);
  const evidence = unitSystemOf(pInch);
  const units: { u: UnitSystem; label: string | null }[] = opts.unitSystem ? [{ u: opts.unitSystem, label: null }] : evidence === "undetermined" ? [{ u: "inch", label: "if designed in inches" }, { u: "metric", label: "if designed in millimetres" }] : [{ u: evidence, label: null }];
  const detail = JSON.parse(build.detail || "{}") as { refused?: Record<string, number> };
  const refused = detail.refused?.[geometry] ?? 0;

  // one block per distinct count key
  const groups = new Map<string, { countKey: CountKey; name: string | null; holes: { diameter: number; depth: number; through: boolean }[] }>();
  for (const h of part.holes) {
    const k = holeKey(h.diameter, geometry);
    const id = k.key?.name ?? (k.countKey.kind === "none" ? `none/${k.countKey.reason}` : `off-size/${k.countKey.kind === "off-size" ? k.countKey.nearest.diameter : ""}`);
    const g = groups.get(id) ?? groups.set(id, { countKey: k.countKey, name: k.key?.name ?? null, holes: [] }).get(id)!;
    g.holes.push(h);
  }
  const ordered = [...groups.entries()].sort((a, b) => b[1].holes.length - a[1].holes.length || (a[0] < b[0] ? -1 : 1)).slice(0, Math.min(100, Math.max(1, opts.maxKeys ?? 20)));

  const blocks: CardBlock[] = [];
  for (const [, g] of ordered) {
    const n = g.holes.length;
    const what = `${n > 1 ? `${n} holes: ` : ""}${formatCountKey(g.countKey)}`;
    if (g.countKey.kind === "none") {
      blocks.push({ unitSystem: null, label: null, holes: n, countKey: g.countKey, stat: null, chance: null, lines: [what, `Not counted: ${g.countKey.reason}.`] });
      continue;
    }
    if (g.countKey.kind === "off-size") {
      const { diameter, distance } = g.countKey.nearest;
      blocks.push({ unitSystem: null, label: null, holes: n, countKey: g.countKey, stat: null, chance: null, lines: [what, `A hole of no standard size (nearest standard size ${diameter} mm, ${distance} mm away); holes of no standard size are not counted by size.`] });
      continue;
    }
    // a guess for the top candidate, from the first hole of the group (solids only: a mesh diameter has no stated spread)
    const guess = (): string | null => {
      if (geometry !== "solid") return null;
      const h = g.holes[0];
      const top = identifyHole({ diameter: h.diameter, unit: "mm", kind: "exact-solid", depth: h.depth, through: h.through, unitEvidence: { inch: pInch } }).candidates[0];
      return top ? `A guess (V0, guessed weights): ${top.key} ${sig2(top.probability)}.` : null;
    };
    for (const { u, label } of units) {
      const stratum = `*|*|*|${u}|*`;
      const rows = await db.all<Row>("SELECT * FROM count_stats WHERE key = ? AND stratum = ? AND geometry = ? ORDER BY statistic, q", [g.name, stratum, geometry]);
      const p = rows.find((r) => r.statistic === "proportion");
      const v = rows.find((r) => r.statistic === "value" && r.q === 0.5);
      const keyRow = (await db.all<{ window: number }>("SELECT window FROM count_keys WHERE key = ?", [g.name]))[0];
      const lines: string[] = [label ? `${what} (${label})` : what];
      const gs = guess();
      if (gs) lines.push(gs);
      if (!p) lines.push("Collected: nothing has been built for this size in this stratum.");
      else {
        const chance = { ...p, window: keyRow?.window ?? g.countKey.window };
        lines.push(collectedLine("Collected: ", p, chance, true));
        if (v) lines.push(collectedLine("Depth of blind holes, in diameters: ", v, null, false));
      }
      blocks.push({
        unitSystem: u, label, holes: n, countKey: g.countKey,
        stat: p ? figureOf(p) : null,
        chance: p && p.gate === "published" ? { f: (p as any).chance_f, lambda: (p as any).chance_lambda, h: (p as any).chance_h, n: (p as any).chance_n } : null,
        lines,
      });
    }
  }

  // the part itself: what collected has the same shape (4.2). Never whose it is.
  let shape: Card["shape"];
  if (opts.matchShape !== false && part.shapeKey) shape = await matchShape(db, part, opts);
  else if (opts.matchShape !== false) shape = { code: null, sentence: null, matches: [], unconfirmed: 0, sameShape: 0 };

  return {
    available: true,
    build: { build_id: build.build_id, at: build.at },
    part: { geometry, unitEvidence: { pInch, unitSystem: evidence }, holes: part.holes.length, keys: groups.size },
    blocks,
    ...(shape ? { shape } : {}),
    caveat: [CARD_CAVEAT, `${refused} files in this stratum could not be read and are not counted.`, ...(geometry === "mesh" ? [MESH_NOT_COUNTED] : [])].join(" "),
    calibration: CALIBRATION_STATEMENT,
  };
}

async function matchShape(db: SqlDriver, part: PartAnalysis, opts: CardOptions): Promise<NonNullable<Card["shape"]>> {
  const key = part.shapeKey!;
  const [acc] = await db.all<{ a: number | null }>("SELECT MAX(accuracy) AS a FROM count_shapes").catch(() => [{ a: 0 }]);
  const range = keyRanges(key, Math.max(acc?.a ?? 0, key.accuracy)).volume;
  const rows = await db.all<{ file_id: number; shape_class: number; key_json: unknown; sha256: string; format: FileFormat }>(
    "SELECT s.file_id, s.shape_class, s.key_json, f.sha256, f.format FROM count_shapes s JOIN count_files f ON f.file_id = s.file_id WHERE s.volume BETWEEN ? AND ? ORDER BY s.file_id",
    [range[0], range[1]],
  ).catch(() => []);
  const byClass = new Map<number, (typeof rows)[number]>();
  for (const r of rows) if (!byClass.has(r.shape_class) && keysAgree(decodeKey(r.key_json), key)) byClass.set(r.shape_class, r);
  const cands = [...byClass.values()];
  const matches: ShapeMatch[] = [];
  const confirmedClasses: number[] = [];
  let compared = 0;
  const own = cands.length && opts.ownBody && opts.bodyOf ? await opts.ownBody() : null;
  if (own && opts.bodyOf) {
    const t0 = Date.now();
    const budget = opts.compareBudgetMs ?? 10_000;
    const maxResolution = Math.max(0.05, 0.002 * own.surface.diag);
    for (const c of cands) {
      if (compared >= MAX_COMPARES || Date.now() - t0 > budget) break;
      const other = await opts.bodyOf({ fileId: c.file_id, sha256: c.sha256, format: c.format });
      if (!other) continue;
      compared++;
      const cmp = compare(other, own);
      if (samePart(cmp, { maxResolution })) {
        confirmedClasses.push(c.shape_class);
        matches.push({ verdict: cmp.verdict, reason: cmp.reason, resolution: cmp.resolution });
      }
    }
  }
  let origins = 0;
  if (confirmedClasses.length) {
    const ids = cands.filter((c) => confirmedClasses.includes(c.shape_class)).map((c) => c.shape_class);
    const members = await db.all<{ origin: string }>(`SELECT DISTINCT h.origin FROM count_holdings h JOIN count_shapes s ON s.file_id = h.file_id WHERE s.shape_class IN (${ids.map(() => "?").join(",")})`, ids);
    origins = members.length;
  }
  const unconfirmed = cands.length - compared;
  const k = matches.length;
  return {
    code: key.code,
    sentence: k ? `The same shape as ${k} collected part${k === 1 ? "" : "s"} from ${origins} origin${origins === 1 ? "" : "s"} (shape only: the same shape is not the same author).` : null,
    matches,
    unconfirmed: Math.max(0, unconfirmed),
    sameShape: cands.length,
  };
}

/** The words of the shape part of the card, line by line. */
export function shapeLines(s: NonNullable<Card["shape"]>): string[] {
  return [
    ...(s.sentence ? [s.sentence] : []),
    ...s.matches.map((m) => `${m.verdict}: ${m.reason}`),
    ...(s.unconfirmed > 0 ? [`${s.unconfirmed} further collected part${s.unconfirmed === 1 ? " has" : "s have"} a matching shape key; not confirmed, because their files are not in the data folder.`] : []),
  ];
}
