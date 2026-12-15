// Bundle-time side of the seen-before counts (package 99 part B, section 3): reads the counts tables, builds one Collection per
// geometry, calls the estimator and writes count_stats, replacing the previous build. Every statistical decision is made in
// src/counts (and src/standards for the windows); this file only arranges rows into the shapes those functions take.
// Round 6 (section 11): it marks the designs whose independence is in question (a shape class several unlinked origins hold,
// a fork network's design of anyone but the root's owner), applies the owner's decisions that settle them, and writes the
// outer bounds and the gate (gateOf) with each row.
import { execFileSync } from "node:child_process";
import type { SqlDriver } from "../../knowledge/driver";
import {
  buildIndex, designChance, gateOf, offSizeDensity, percentile, possibleRepostSites, possiblyOneAuthor, proportion, statRows,
  type ChanceInput, type CollectedDesign, type CollectedOrigin, type Collection, type PossibleLink, type QuestionedReason, type RepostCandidate, type Route, type Sighting,
  type StatRow, type Stratum, type Thresholds,
} from "../../src/counts";
import { countsSql } from "../ingest/db";
import type { ManifestEntry } from "../collect/types";
import type { BodyLoader } from "./bodies";
import { applyForks, type ForkReport } from "./forks";
import { addHolding, holdingOf } from "./ingest";
import { rebuildShapeClasses, shapesSignature } from "./classes";
import { CK_AMBIGUOUS, CK_NONE, CK_OFFSIZE, CK_SIZE, SOLID_OBSERVATION, type Geometry } from "./holes";

export const GEOMETRIES: readonly Geometry[] = ["solid", "mesh"];
export const UNIT_SYSTEMS = ["inch", "metric", "undetermined"] as const;
export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

/** unitSystem of a design from the evidence of its representative file: inch at 0.9 or more, metric at 0.1 or less, else undetermined. */
export const unitSystemOf = (pInch: number | null): UnitSystem => (pInch === null ? "undetermined" : pInch >= 0.9 ? "inch" : pInch <= 0.1 ? "metric" : "undetermined");

/** The route text of the tables as an estimator route. A search is never mapped to a size key: its searched key is the query. */
export function routeOf(text: string): Route {
  if (text === "catalogue") return { kind: "catalogue" };
  if (text === "owner-registry") return { kind: "owner-registry" };
  if (text.startsWith("search:")) return { kind: "search", searchedKey: `query:${text.slice("search:".length)}` };
  return { kind: "browse" };
}

export interface BuildOptions {
  /** Test only: thresholds other than the estimator's defaults (the default run never passes any). */
  thresholds?: Thresholds;
  /** Rebuilds bodies for the shape classes. Without it every file is its own class. */
  bodyOf?: BodyLoader;
  /** Compute the shape classes again even when the stored shapes have not changed since the last build. */
  forceClasses?: boolean;
  /** Case 3 of the fork rule: whether a changed file of a fork is the same part as the parent's file at that path. Without it case 3 never applies (the build fetches nothing). */
  samePartAsParent?: (repo: string, path: string, fileId: number) => boolean;
  now?: () => string;
  log?: (line: string) => void;
}

export interface OpenPair { a: string; b: string; reason: string; evidence: string; count: number }
export interface BuildReport {
  buildId: number;
  rows: number;
  /** Per geometry, per unit system: designs and origins in the collection. */
  strata: { geometry: Geometry; unitSystem: UnitSystem; designs: number; origins: number }[];
  refused: Record<Geometry, number>;
  openPairs: OpenPair[];
  repostCandidates: RepostCandidate[];
  classesChanged: number | null;
  geometriesWithoutRows: Geometry[];
  /** What the fork rule did (section 10). */
  forks: ForkReport;
  /** Section 11: shape classes held by two or more origins that are not one linked group and that no decision settled, with
   * the hash of one file of the class (the handle of a decision) and the origins; for the owner's review. */
  questionedShapes: { geometry: Geometry; sha256: string; origins: string[] }[];
  /** Section 11: designs marked questioned, per geometry and reason. */
  questioned: { geometry: Geometry; reason: QuestionedReason; designs: number }[];
  /** Section 11: decisions of the owner that could not be applied, and why. */
  ignoredDecisions: string[];
}

interface HoldingRow { file_id: number; origin: string; route: string; item_url: string; source_class: string; process: string; domain: string; questioned?: QuestionedReason }
interface Design {
  id: string;
  origin: string;
  files: number[];
  /** The files the design had before a repost copy was folded into it. */
  ownFiles: number[];
  stratum: Stratum;
  routes: Set<string>;
  classes: Set<number>;
  /** Section 11: the design's independence is in question (set from the fork marks, then from shared shapes). */
  questioned?: QuestionedReason;
}

/** The short hash of the last commit that changed src/counts, or "unknown" outside a git working tree. */
export function countsVersion(): string {
  try {
    return execFileSync("git", ["log", "-1", "--format=%h", "--", "src/counts"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], cwd: new URL("../..", import.meta.url) }).trim() || "unknown";
  } catch {
    return "unknown";
  }
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

class Dsu {
  private p = new Map<number, number>();
  find(x: number): number {
    let r = x;
    while ((this.p.get(r) ?? r) !== r) r = this.p.get(r)!;
    this.p.set(x, r);
    return r;
  }
  union(a: number, b: number): void {
    const [x, y] = [this.find(a), this.find(b)];
    if (x !== y) this.p.set(Math.max(x, y), Math.min(x, y));
  }
}

/** Origins merged by same-author reviews (transitively) into groups named grp:<smallest origin name>. Starts from the stored groups. */
export function groupsOf(stored: { origin: string; grp: string }[], reviews: { a: string; b: string; decision: string }[]): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r)!;
    return r;
  };
  const union = (a: string, b: string) => {
    const [x, y] = [find(a), find(b)];
    if (x !== y) parent.set(byText(x, y) < 0 ? y : x, byText(x, y) < 0 ? x : y);
  };
  const byGrp = new Map<string, string[]>();
  for (const g of stored) (byGrp.get(g.grp) ?? byGrp.set(g.grp, []).get(g.grp)!).push(g.origin);
  for (const os of byGrp.values()) for (const o of os.slice(1)) union(os[0], o);
  for (const r of reviews) if (r.decision === "same-author") union(r.a, r.b);
  const members = new Map<string, string[]>();
  for (const o of new Set([...parent.keys(), ...[...parent.values()]])) (members.get(find(o)) ?? members.set(find(o), []).get(find(o))!).push(o);
  const out = new Map<string, string>();
  for (const os of members.values()) {
    if (os.length < 2) continue;
    const grp = `grp:${[...os].sort(byText)[0]}`;
    for (const o of os) out.set(o, grp);
  }
  return out;
}

/**
 * The `different` decisions that a chain of same-author decisions overrules. Same-author is transitive and stands: a and b the same author,
 * b and c the same author, a and c marked different gives one group a, b, c, and the `different` decision is not applied.
 * `chain` is the shortest path of same-author links from a to b.
 */
export function contradictions(stored: { origin: string; grp: string }[], reviews: { a: string; b: string; decision: string }[]): { a: string; b: string; chain: string[] }[] {
  const graph = (withStored: boolean) => {
    const adj = new Map<string, Set<string>>();
    const link = (x: string, y: string) => {
      (adj.get(x) ?? adj.set(x, new Set()).get(x)!).add(y);
      (adj.get(y) ?? adj.set(y, new Set()).get(y)!).add(x);
    };
    if (withStored) {
      const byGrp = new Map<string, string[]>();
      for (const g of stored) (byGrp.get(g.grp) ?? byGrp.set(g.grp, []).get(g.grp)!).push(g.origin);
      for (const os of byGrp.values()) for (const o of os.slice(1)) link(os[0], o);
    }
    for (const r of reviews) if (r.decision === "same-author") link(r.a, r.b);
    return adj;
  };
  // the chain is told in the person's own decisions where they reach, and through the stored groups where they do not
  const graphs = [graph(false), graph(true)];
  const path = (adj: Map<string, Set<string>>, from: string, to: string): string[] | null => {
    const prev = new Map<string, string | null>([[from, null]]);
    const queue = [from];
    for (let i = 0; i < queue.length && !prev.has(to); i++) {
      for (const n of [...(adj.get(queue[i]) ?? [])].sort(byText)) if (!prev.has(n)) { prev.set(n, queue[i]); queue.push(n); }
    }
    if (!prev.has(to)) return null;
    const chain: string[] = [];
    for (let at: string | null = to; at !== null; at = prev.get(at) ?? null) chain.unshift(at);
    return chain;
  };
  const out: { a: string; b: string; chain: string[] }[] = [];
  for (const r of reviews) {
    if (r.decision !== "different") continue;
    const chain = path(graphs[0], r.a, r.b) ?? path(graphs[1], r.a, r.b);
    if (chain) out.push({ a: r.a, b: r.b, chain });
  }
  return out;
}

/**
 * Build the figures and write them. One transaction replaces the previous build. The manifest is not read here: holdings are
 * written by ingestion (and completed from the manifest by syncHoldings before this is called).
 */
export async function buildCounts(db: SqlDriver, opts: BuildOptions = {}): Promise<BuildReport> {
  const log = opts.log ?? (() => {});
  const now = (opts.now ?? (() => new Date().toISOString()))();
  // Every row the build writes itself is derived again from the decisions as they stand: the rows it wrote last time are deleted first.
  // A person's rows are never touched.
  await db.run("DELETE FROM count_link_reviews WHERE reviewer = 'build'");

  // Shape classes: from scratch, in file order, whenever the stored shapes changed since the last build.
  const sig = await shapesSignature(db);
  const [last] = await db.all<{ shapes_signature: string }>("SELECT shapes_signature FROM count_builds ORDER BY build_id DESC LIMIT 1");
  let classesChanged: number | null = null;
  if (opts.bodyOf && (opts.forceClasses || !last || last.shapes_signature !== sig)) {
    classesChanged = await rebuildShapeClasses(db, opts.bodyOf);
    log(`shape classes recomputed: ${classesChanged} file(s) changed class`);
  }

  const files = await db.all<{ file_id: number; sha256: string; geometry: Geometry; status: string; p_inch: number | null; n_offsize: number }>("SELECT file_id, sha256, geometry, status, p_inch, n_offsize FROM count_files ORDER BY file_id");
  const analysed = new Map(files.filter((f) => f.status === "analysed").map((f) => [f.file_id, f]));
  const refused: Record<Geometry, number> = { solid: 0, mesh: 0 };
  for (const f of files) if (f.status !== "analysed") refused[f.geometry]++;
  const shapes = new Map((await db.all<{ file_id: number; shape_class: number; family: string | null }>("SELECT file_id, shape_class, family FROM count_shapes")).map((s) => [s.file_id, s]));
  const storedHoldings = await db.all<HoldingRow>("SELECT file_id, origin, route, item_url, source_class, process, domain FROM count_holdings ORDER BY file_id, origin, route");
  // a file of a fork counts under whoever made it (section 10)
  const forked = await applyForks(db, storedHoldings, new Set(analysed.keys()), (fid) => (shapes.has(fid) ? `c${shapes.get(fid)!.shape_class}` : `f${fid}`), opts.samePartAsParent);
  // ---- the owner's decisions that settle questioned designs (section 11.5) ----
  const ignoredDecisions: string[] = [];
  const authorReviews = new Set((await db.all<{ origin: string }>("SELECT origin FROM count_author_reviews WHERE decision = 'independent-author'")).map((r) => r.origin));
  const shapeReviews = await db.all<{ sha256: string; decision: "owner" | "nobody" | "each"; origin: string | null }>("SELECT sha256, decision, origin FROM count_shape_reviews ORDER BY sha256");
  const storedGroups = await db.all<{ origin: string; grp: string }>("SELECT origin, grp FROM count_groups");
  const linkReviewsAll = await db.all<{ a: string; b: string; decision: "same-author" | "different" }>("SELECT a, b, decision FROM count_link_reviews");
  // same-author is transitive and stands; a `different` decision between two origins it joins is not applied, and is reported with its chain
  const contradicted = contradictions(storedGroups, linkReviewsAll);
  for (const c of contradicted) ignoredDecisions.push(`${c.a} and ${c.b} marked different, not applied: they are the same author through ${c.chain.join(" - ")}`);
  const linkReviewsEarly = linkReviewsAll.filter((r) => !contradicted.some((c) => c.a === r.a && c.b === r.b && r.decision === "different"));
  const groupsEarly = groupsOf(storedGroups, linkReviewsEarly);
  const unitOf = (o: string) => groupsEarly.get(o) ?? o;
  const fileOfSha = new Map(files.map((f) => [f.sha256, f.file_id]));
  const classOfFile = (fid: number): number | null => shapes.get(fid)?.shape_class ?? null;
  const shapeDecision = new Map<number, { decision: "owner" | "nobody" | "each"; origin: string | null; sha256: string }>();
  for (const r of shapeReviews) {
    const fid = fileOfSha.get(r.sha256);
    const cls = fid === undefined ? null : classOfFile(fid);
    if (cls === null) {
      ignoredDecisions.push(`shape ${r.sha256}: no analysed file with a shape has this hash`);
      continue;
    }
    if (shapeDecision.has(cls)) {
      ignoredDecisions.push(`shape ${r.sha256}: its shape class already has a decision (shape ${shapeDecision.get(cls)!.sha256})`);
      continue;
    }
    if (r.decision === "owner" && !forked.holdings.some((h) => analysed.has(h.file_id) && classOfFile(h.file_id) === cls && unitOf(h.origin) === unitOf(r.origin ?? ""))) {
      ignoredDecisions.push(`shape ${r.sha256}: ${r.origin ?? "(no origin)"} holds no file of this shape`);
      continue;
    }
    shapeDecision.set(cls, { decision: r.decision, origin: r.origin, sha256: r.sha256 });
  }
  const holdings: HoldingRow[] = [];
  for (const h of forked.holdings as HoldingRow[]) {
    const cls = classOfFile(h.file_id);
    const dec = cls === null ? undefined : shapeDecision.get(cls);
    // a copy of a shape that is another origin's design, or nobody's: certain, and not counted
    if (dec && (dec.decision === "nobody" || (dec.decision === "owner" && unitOf(h.origin) !== unitOf(dec.origin!)))) continue;
    // the owner says whose it is, or that this origin is an independent author: its fork marks no longer apply
    if (h.questioned && (authorReviews.has(h.origin) || (dec && dec.decision === "owner"))) {
      const { questioned: _q, ...plain } = h;
      holdings.push(plain);
    } else holdings.push(h);
  }
  const holes = await db.all<{ file_id: number; d: number; depth: number; through: number; ck: number; key: string | null; nominal: number | null; window: number | null }>(
    "SELECT h.file_id, h.d, h.depth, h.through, h.ck, k.key, k.nominal, k.window FROM count_holes h LEFT JOIN count_keys k ON k.key_id = h.key_id ORDER BY h.file_id, h.hole",
  );
  const holesOf = new Map<number, typeof holes>();
  for (const h of holes) (holesOf.get(h.file_id) ?? holesOf.set(h.file_id, []).get(h.file_id)!).push(h);
  const keys = await db.all<{ key: string; window: number; nominal: number | null }>("SELECT key, window, nominal FROM count_keys ORDER BY key");
  const originRows = await db.all<{ origin: string; kind: "author" | "site" }>("SELECT origin, kind FROM count_origins ORDER BY origin");
  const entryRows = await db.all<{ origin: string; route: string }>("SELECT origin, route FROM count_origin_entries ORDER BY origin, route");
  const linkReviews = linkReviewsEarly as { a: string; b: string; decision: "same-author" | "different" }[];
  const originReviews = new Map((await db.all<{ origin: string; decision: string }>("SELECT origin, decision FROM count_origin_reviews")).map((r) => [r.origin, r.decision]));
  const groups = groupsEarly;

  const kindOf = new Map(originRows.map((o) => [o.origin, o.kind]));
  for (const o of forked.created) if (!kindOf.has(o)) kindOf.set(o, "author");
  const entriesOf = new Map<string, string[]>();
  for (const e of entryRows) (entriesOf.get(e.origin) ?? entriesOf.set(e.origin, []).get(e.origin)!).push(e.route);
  for (const [origin, routes] of forked.entries) {
    const list = entriesOf.get(origin) ?? entriesOf.set(origin, []).get(origin)!;
    for (const r of [...routes].sort(byText)) if (!list.includes(r)) list.push(r);
  }
  const holdingsOf = new Map<string, HoldingRow[]>(); // by origin
  for (const h of holdings) if (analysed.has(h.file_id)) (holdingsOf.get(h.origin) ?? holdingsOf.set(h.origin, []).get(h.origin)!).push(h);

  const report: BuildReport = { buildId: 0, rows: 0, strata: [], refused, openPairs: [], repostCandidates: [], classesChanged, geometriesWithoutRows: [], forks: forked.report, questionedShapes: [], questioned: [], ignoredDecisions };
  const statRowsOut: { row: StatRow; geometry: Geometry; chance: ChanceNote | null; gate: string; gateReason: string | null }[] = [];
  const newReviews: { a: string; b: string }[] = [];

  for (const geometry of GEOMETRIES) {
    const inGeometry = (fid: number) => analysed.get(fid)?.geometry === geometry;
    // ---- designs: within one origin, files of one shape class (or, for solids, one family hash) ----
    const designs: Design[] = [];
    for (const [origin, hs] of [...holdingsOf].sort((p, q) => byText(p[0], q[0]))) {
      const mine = hs.filter((h) => inGeometry(h.file_id));
      const ids = [...new Set(mine.map((h) => h.file_id))].sort((a, b) => a - b);
      if (!ids.length) continue;
      const dsu = new Dsu();
      const byClass = new Map<string, number>();
      for (const id of ids) {
        dsu.find(id);
        const s = shapes.get(id);
        if (s) {
          const ck = `c${s.shape_class}`;
          if (byClass.has(ck)) dsu.union(byClass.get(ck)!, id);
          else byClass.set(ck, id);
          if (geometry === "solid" && s.family) {
            const fk = `f${s.family}`;
            if (byClass.has(fk)) dsu.union(byClass.get(fk)!, id);
            else byClass.set(fk, id);
          }
        }
      }
      const by = new Map<number, number[]>();
      for (const id of ids) (by.get(dsu.find(id)) ?? by.set(dsu.find(id), []).get(dsu.find(id))!).push(id);
      for (const members of by.values()) {
        const first = mine.find((h) => members.includes(h.file_id))!;
        const own = members.slice().sort((a, b) => a - b);
        // section 11: certain when one of its holdings is; else the reason of its first questioned holding
        const its = mine.filter((h) => members.includes(h.file_id));
        const questioned = its.every((h) => h.questioned) ? its[0].questioned : undefined;
        designs.push({
          id: `${origin}|${own[0]}`, origin, files: own, ownFiles: own,
          stratum: { sourceClass: first.source_class, process: first.process, domain: first.domain, unitSystem: "undetermined", decade: "unknown" },
          routes: new Set(its.map((h) => h.route)),
          classes: new Set(own.flatMap((id) => (shapes.has(id) ? [shapes.get(id)!.shape_class] : []))),
          ...(questioned ? { questioned } : {}),
        });
      }
    }
    // representative file: the most holes, on a tie the lowest file id
    const rep = new Map<string, number>();
    for (const d of designs) {
      let best = d.ownFiles[0];
      for (const id of d.ownFiles) if ((holesOf.get(id)?.length ?? 0) > (holesOf.get(best)?.length ?? 0)) best = id;
      rep.set(d.id, best);
      // each file with a counted hole classifies itself: agreement gives the design that system, disagreement gives undetermined (11.8.1)
      const voters = d.ownFiles.filter((id) => (holesOf.get(id) ?? []).some((h) => h.ck !== CK_NONE));
      const systems = new Set((voters.length ? voters : [best]).map((id) => unitSystemOf(analysed.get(id)!.p_inch)));
      d.stratum.unitSystem = systems.size === 1 ? [...systems][0] : "undetermined";
    }

    // ---- repost sites that a person has confirmed: their copies are folded into the author's design ----
    const siteOrigins = new Set<string>();
    for (const [origin, decision] of originReviews) if (decision === "repost-site") siteOrigins.add(origin);
    const assemble = (fold: boolean) => {
    const own = designs.map((d) => ({ ...d, files: [...d.files], routes: new Set(d.routes) }));
    const authors = own.filter((d) => kindOf.get(d.origin) === "author" && originReviews.get(d.origin) !== "repost-site");
    const folded = new Set<(typeof own)[number]>();
    for (const d of own.filter((x) => fold && siteOrigins.has(x.origin))) {
      for (const cls of [...d.classes].sort((a, b) => a - b)) {
        const cand = authors.filter((a) => a.classes.has(cls));
        if (!cand.length) continue;
        // the author with the most holdings of that class, ties to the lowest origin name
        const count = (o: string) => (holdingsOf.get(o) ?? []).filter((h) => inGeometry(h.file_id) && shapes.get(h.file_id)?.shape_class === cls).length;
        const best = [...new Set(cand.map((c) => c.origin))].sort((p, q) => count(q) - count(p) || byText(p, q))[0];
        const target = cand.filter((c) => c.origin === best).sort((p, q) => byText(p.id, q.id))[0];
        target.files.push(...d.files);
        for (const r of d.routes) target.routes.add(r);
        folded.add(d);
        break;
      }
    }
    const kept = own.filter((d) => !folded.has(d)).sort((a, b) => byText(a.id, b.id));

    // ---- section 11.1: a shape class held by two or more voting units (origins, or a linked group) that no decision settled
    // is questioned for every holder, however many; the fork marks were set above ----
    const holders = new Map<number, Set<string>>();
    for (const d of kept) for (const c of d.classes) (holders.get(c) ?? holders.set(c, new Set()).get(c)!).add(unitOf(d.origin));
    const shared = new Set([...holders].filter(([c, us]) => us.size > 1 && shapeDecision.get(c)?.decision !== "each").map(([c]) => c));
    for (const d of kept) if (!d.questioned && [...d.classes].some((c) => shared.has(c))) d.questioned = "shared-shape";

    // ---- the collection ----
    const originNames = [...new Set(kept.map((d) => d.origin))].sort(byText);
    const origins: CollectedOrigin[] = originNames.map((origin) => {
      const entries = (entriesOf.get(origin) ?? [...new Set((holdingsOf.get(origin) ?? []).map((h) => h.route))]).map(routeOf);
      const group = groups.get(origin);
      return { origin, entries, kind: siteOrigins.has(origin) ? ("site" as const) : (kindOf.get(origin) ?? "author"), ...(group ? { group } : {}) };
    });
    const designRows: CollectedDesign[] = kept.map((d) => ({ design: d.id, origin: d.origin, stratum: d.stratum, routes: [...d.routes].sort(byText).map(routeOf), ...(d.questioned ? { questioned: d.questioned } : {}) }));
    const sightings: Sighting[] = [];
    for (const d of kept) {
      const ownerHoldings = (holdingsOf.get(d.origin) ?? []);
      for (const fid of d.files) {
        const f = analysed.get(fid)!;
        const s = shapes.get(fid);
        const routeText = (ownerHoldings.find((h) => h.file_id === fid) ?? holdings.find((h) => h.file_id === fid))!.route;
        for (const h of holesOf.get(fid) ?? []) {
          if (h.key === null || (h.ck !== CK_SIZE && h.ck !== CK_AMBIGUOUS)) continue;
          sightings.push({
            key: h.key, part: s ? `class:${s.shape_class}` : `file:${fid}`, design: d.id, origin: d.origin, route: routeOf(routeText), stratum: d.stratum, item: f.sha256,
            ...(h.through ? {} : { value: h.depth / h.d }),
          });
        }
      }
    }
    const collection: Collection = { origins, designs: designRows, sightings };
    return { kept, designRows, sightings, collection, shared };
    };
    // The pairs of a confirmed repost site are read before its copies are folded away: they are different authors, and no longer open.
    if (siteOrigins.size) {
      for (const l of possiblyOneAuthor(assemble(false).collection)) {
        if ((siteOrigins.has(l.a) || siteOrigins.has(l.b)) && !linkReviews.some((r) => (r.a === l.a && r.b === l.b) || (r.a === l.b && r.b === l.a)) && !newReviews.some((r) => r.a === l.a && r.b === l.b)) newReviews.push({ a: l.a, b: l.b });
      }
    }
    const { kept, designRows, sightings, collection, shared } = assemble(true);
    for (const reason of ["shared-shape", "fork-design", "stand-in-new-shape"] as const) {
      const n = kept.filter((d) => d.questioned === reason).length;
      if (n) report.questioned.push({ geometry, reason, designs: n });
    }
    for (const c of [...shared].sort((a, b) => a - b)) {
      const ds = kept.filter((d) => d.classes.has(c));
      const fid = Math.min(...ds.flatMap((d) => d.ownFiles.filter((f) => shapes.get(f)?.shape_class === c)));
      report.questionedShapes.push({ geometry, sha256: analysed.get(fid)!.sha256, origins: [...new Set(ds.map((d) => d.origin))].sort(byText) });
    }
    // A geometry with no counted hole gets no rows: meshes are not counted yet (open question Q2), and nothing else could be said.
    const strataCounts = UNIT_SYSTEMS.map((u) => ({ geometry, unitSystem: u, designs: designRows.filter((d) => d.stratum.unitSystem === u).length, origins: new Set(designRows.filter((d) => d.stratum.unitSystem === u).map((d) => groups.get(d.origin) ?? d.origin)).size }));
    report.strata.push(...strataCounts);
    if (!sightings.length) {
      report.geometriesWithoutRows.push(geometry);
      continue;
    }

    // ---- who may be one author; the repost sites; the pairs a person decided ----
    const links = possiblyOneAuthor(collection);
    const reposts = possibleRepostSites(links);
    for (const r of reposts) if (!report.repostCandidates.some((x) => x.origin === r.origin)) report.repostCandidates.push(r);
    // reviews the confirmed repost sites imply: their pairs are different authors, so they no longer count as open
    const implied = newReviews.map((p) => ({ a: p.a, b: p.b, decision: "different" as const }));
    const reviewed = [...linkReviews, ...implied.filter((r) => !linkReviews.some((x) => (x.a === r.a && x.b === r.b) || (x.a === r.b && x.b === r.a)))];
    const index = buildIndex(collection, { reviewedLinks: reviewed, excludeSearchedForOtherKeys: true, ...(opts.thresholds ? { thresholds: opts.thresholds } : {}) });
    for (const [a, b] of index.openCandidates)
      for (const l of links.filter((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a))) if (!report.openPairs.some((x) => x.a === l.a && x.b === l.b && x.reason === l.reason)) report.openPairs.push({ a: l.a, b: l.b, reason: l.reason, evidence: l.evidence, count: l.count });

    // ---- the chance-match allowance (11.8): density cells (source class, unit system; the format is the geometry) formed from the designs of
    // the figure's sample only. A design's n_j is, per shape class, the largest count of holes of no standard size among its files of that
    // class (a tie to the lowest file id), summed over its classes; the density's H and N come from those same files. ----
    const entriesList = (origin: string) => entriesOf.get(origin) ?? [...new Set((holdingsOf.get(origin) ?? []).map((h) => h.route))];
    const inSample = (d: Design): boolean => {
      if (d.questioned) return false;
      const routes = designRows.find((x) => x.design === d.id)!.routes.map((r) => r.kind);
      const entries = entriesList(d.origin);
      if (routes.some((r) => r === "catalogue" || r === "owner-registry") || entries.some((r) => r === "catalogue" || r === "owner-registry")) return false;
      if (entries.every((r) => r.startsWith("search:")) || routes.every((r) => r === "search")) return false;
      return true;
    };
    const cellOf = (d: Design) => `${d.stratum.sourceClass}\u0000${d.stratum.unitSystem}`;
    const offSizeOf = (id: number): number[] => (holesOf.get(id) ?? []).filter((h) => h.ck === CK_OFFSIZE).map((h) => h.d);
    const chosenFiles = (d: Design): number[] => {
      const best = new Map<string, number>();
      for (const id of [...d.files].sort((x, y) => x - y)) {
        const cls = shapes.get(id);
        const k = cls ? `c${cls.shape_class}` : `f${id}`;
        const cur = best.get(k);
        if (cur === undefined || offSizeOf(id).length > offSizeOf(cur).length) best.set(k, id);
      }
      return [...best.values()].sort((x, y) => x - y);
    };
    const nOff = new Map<string, number>();
    const cells = new Map<string, number[]>();
    for (const d of kept) {
      if (!inSample(d)) continue;
      const ds = chosenFiles(d).flatMap(offSizeOf);
      nOff.set(d.id, ds.length);
      (cells.get(cellOf(d)) ?? cells.set(cellOf(d), []).get(cellOf(d))!).push(...ds);
    }

    // ---- one set of figures per key and unit system ----
    for (const k of keys) {
      for (const unitSystem of UNIT_SYSTEMS) {
        const sample = kept.filter((d) => d.stratum.unitSystem === unitSystem && nOff.has(d.id));
        let chance: ChanceInput;
        let note: ChanceNote | null = null;
        if (k.nominal === null) {
          const reason = "a hole of several possible standard sizes has no single size to measure the chance against";
          chance = { notEstimable: reason };
          note = { lambda: null, h: null, n: null, cells: 0, reason };
        } else {
          const perDesign = new Map<string, number>();
          let bad: string | null = null;
          const used = new Map<string, ReturnType<typeof offSizeDensity>>();
          for (const d of sample) {
            const c = cellOf(d);
            const list = cells.get(c) ?? [];
            // no design of this cell has a hole of no standard size: none can land in the window by chance, and the cell adds 0
            if (!list.length) {
              perDesign.set(d.id, 0);
              continue;
            }
            let dens = used.get(c);
            if (!dens) used.set(c, (dens = offSizeDensity({ nominal: k.nominal, window: k.window, offSize: list, kind: SOLID_OBSERVATION.kind, sigma: SOLID_OBSERVATION.sigma, systematic: SOLID_OBSERVATION.systematic })));
            if (!dens.estimable) bad ??= dens.reason;
            else perDesign.set(d.id, designChance(dens.lambda, k.window, nOff.get(d.id)!));
          }
          if (bad !== null) chance = { notEstimable: bad };
          else {
            chance = { perDesign };
            const ds = [...used.values()].flatMap((x) => (x.estimable ? [x] : []));
            const n = ds.reduce((s, x) => s + x.N, 0);
            note = { lambda: n ? ds.reduce((s, x) => s + x.lambda * x.N, 0) / n : 0, h: ds.reduce((s, x) => s + x.H, 0), n, cells: ds.length, reason: null };
          }
          if (bad !== null) note = { lambda: null, h: null, n: null, cells: 0, reason: bad };
        }
        const filter = { unitSystem };
        const p = proportion(index, k.key, filter, { chance });
        const v = percentile(index, k.key, filter, [0.1, 0.5, 0.9]);
        const n = percentile(index, k.key, filter, [0.5, 0.9], { of: "perDesign" });
        for (const [stat, isP] of [[p, true], [v, false], [n, false]] as const) {
          for (const row of statRows(stat)) {
            const g = gateOf(row);
            statRowsOut.push({ row, geometry, chance: isP ? note : null, gate: g.gate, gateReason: g.reason });
          }
        }
      }
    }
  }

  // ---- write: one transaction replaces the previous build ----
  const [prev] = await db.all<{ m: number | null }>("SELECT MAX(build_id) AS m FROM count_builds");
  const buildId = (prev?.m ?? 0) + 1;
  report.buildId = buildId;
  // a database made before round 6 has a count_stats without the bound and gate-reason columns: the table is rebuilt in full by
  // every build, so it is dropped and created again from counts.sql
  const statCols = await db.all<{ name: string }>("SELECT name FROM pragma_table_info('count_stats')");
  if (!statCols.some((c) => c.name === "gate_reason")) {
    await db.run("DROP TABLE IF EXISTS count_stats");
    await db.exec(countsSql());
  }
  await db.exec("BEGIN");
  try {
    for (const r of newReviews) {
      const [a, b] = r.a < r.b ? [r.a, r.b] : [r.b, r.a];
      await db.run("INSERT OR IGNORE INTO count_link_reviews (a, b, decision, reviewer, at, note) VALUES (?, ?, 'different', 'build', ?, 'pair of a confirmed repost site')", [a, b, now]);
    }
    await db.run("DELETE FROM count_stats");
    for (const { row: r, geometry, chance, gate, gateReason } of statRowsOut) {
      await db.run(
        `INSERT INTO count_stats (key, stratum, statistic, q, geometry, sightings, parts, designs, origins, sample_designs, sample_origins, sample_origin_names, ess_kish, ess_used, estimate, lo, hi, lo_all_origins, hi_all_origins,
           influential_origin, influential_designs, estimate_without, verdict, level, interval_method, robust_to, min_designs, min_origins, min_origins_per_tail, exclude_searched_for_other_keys, linked_origins, entry_handling,
           open_author_links, excluded_search_this_key, excluded_search_other_keys, excluded_catalogue, excluded_owner, listed_in_catalogues, mix, wording, chance_f, chance_lambda, chance_h, chance_n, chance_note, lo_widened, gate, build_id,
           gate_reason, bound_lo, bound_hi, questioned_designs, questioned_origins, questioned_only_origins)
         VALUES (${Array(54).fill("?").join(", ")})`,
        [
          r.key, r.stratum, r.statistic, r.q, geometry, r.sightings, r.parts, r.designs, r.origins, r.sampleDesigns, r.sampleOrigins, r.sampleOriginNames, r.essKish, r.essUsed, r.estimate, r.lo, r.hi, r.loAllOrigins, r.hiAllOrigins,
          r.influentialOrigin, r.influentialDesigns, r.estimateWithout, r.verdict, r.level, r.intervalMethod, r.robustTo, r.minDesigns, r.minOrigins, r.minOriginsPerTail, r.excludeSearchedForOtherKeys ? 1 : 0, r.linkedOrigins ? 1 : 0, r.entryHandling,
          r.openAuthorLinks, r.excludedSearchThisKey, r.excludedSearchOtherKeys, r.excludedCatalogue, r.excludedOwner, r.listedInCatalogues, r.mix, r.wording,
          r.chanceF ?? null, chance?.lambda ?? null, chance?.h ?? null, chance?.n ?? null, chance?.reason ?? (chance && chance.cells > 1 ? `averaged over ${chance.cells} density cells (source class and unit system)` : null), r.loWidened ?? null, gate, buildId,
          gateReason, r.boundLo, r.boundHi, r.questionedDesigns, r.questionedOrigins, r.questionedOnlyOrigins,
        ],
      );
    }
    const refusedTotal = refused.solid + refused.mesh;
    await db.run("INSERT INTO count_builds (build_id, at, counts_version, designs, origins, files_refused, shapes_signature, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
      buildId, now, countsVersion(), report.strata.reduce((s, x) => s + x.designs, 0), new Set(holdings.filter((h) => analysed.has(h.file_id)).map((h) => h.origin)).size, refusedTotal, sig,
      JSON.stringify({ strata: report.strata, refused, questionedShapes: report.questionedShapes, questioned: report.questioned, openPairs: report.openPairs, repostCandidates: report.repostCandidates, ignoredDecisions }),
    ]);
    await db.exec("COMMIT");
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
  report.rows = statRowsOut.length;
  for (const p of report.openPairs) log(`open pair for review: ${p.a} and ${p.b} (${p.reason}: ${p.evidence}, ${p.count})`);
  for (const r of report.repostCandidates) log(`repost-site candidate for review: ${r.origin} (shares parts with ${r.copiesFrom.join(", ")})`);
  for (const q of report.questionedShapes) log(`questioned shape for review (${q.geometry}): ${q.sha256} held by ${q.origins.join(", ")}`);
  for (const d of ignoredDecisions) log(`decision not applied: ${d}`);
  return report;
}

interface ChanceNote { lambda: number | null; h: number | null; n: number | null; cells: number; reason: string | null }

/** Holdings the manifest declares for files already stored (a file found again under another entry): added without reading anything. */
export async function syncHoldings(db: SqlDriver, manifest: readonly ManifestEntry[]): Promise<number> {
  const ids = new Map((await db.all<{ file_id: number; sha256: string }>("SELECT file_id, sha256 FROM count_files")).map((f) => [f.sha256, f.file_id]));
  let n = 0;
  for (const e of manifest) {
    const fid = e.sha256 ? ids.get(e.sha256) : undefined;
    if (fid === undefined || e.meta?.kind !== "model") continue;
    const h = holdingOf(e, e.url);
    if (!h) continue;
    await addHolding(db, fid, h);
    n++;
  }
  return n;
}
