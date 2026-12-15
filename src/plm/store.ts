// PLM store on the knowledge-base SQL driver (node:sqlite locally, D1 in production).
// No Node imports: the same class runs in Node and in a Worker. Read the schema text with src/plm/node.ts
// in Node, or bundle knowledge/plm.sql as text for a Worker.
//
// Immutability is enforced twice: here, with clear errors, and by triggers in knowledge/plm.sql as a backstop.
// The driver has no transactions (D1 has none across calls), so multi-step writes are ordered so that a
// failure part-way leaves a state that is still legal.

import type { SqlDriver, SqlValue } from "../../knowledge/driver";
import type { Finding, PartFeatures } from "../review/types";
import { canTransition, inTolerance, revLetter } from "./revisions";
import { splitSql } from "./sql";
import type {
  AuditEntry,
  BomLine,
  BomLineInput,
  Change,
  ChangeReason,
  Disposition,
  DispositionInput,
  Failure,
  FailureInput,
  Inspection,
  InspectionInput,
  Item,
  ItemHistory,
  ItemKind,
  LifecycleState,
  ManufacturingRecord,
  ManufacturingRecordInput,
  Review,
  Revision,
  RevisionContent,
  TestInput,
  TestRecord,
  WhereUsedEntry,
} from "./types";

export class PlmError extends Error {
  constructor(
    readonly code: "not-found" | "frozen" | "transition" | "conflict" | "invalid",
    message: string,
  ) {
    super(message);
    this.name = "PlmError";
  }
}

export interface PlmOptions {
  now?: () => string;
  newId?: () => string;
}

type Row = Record<string, unknown>;
const json = (v: unknown) => JSON.stringify(v ?? null);
const parse = <T>(v: unknown, fallback: T): T => (typeof v === "string" && v.length ? (JSON.parse(v) as T) : fallback);
const str = (v: unknown) => (v == null ? null : String(v));
const num = (v: unknown) => (v == null ? null : Number(v));

export class PlmStore {
  private readonly now: () => string;
  private readonly newId: () => string;

  constructor(
    readonly db: SqlDriver,
    opts: PlmOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date().toISOString());
    this.newId = opts.newId ?? (() => crypto.randomUUID());
  }

  /** Create tables and triggers. Pass the text of knowledge/plm.sql. Statements run one at a time so triggers survive on D1. */
  async init(schemaSql: string): Promise<void> {
    for (const stmt of splitSql(schemaSql)) await this.db.run(stmt);
  }

  // ---- audit ------------------------------------------------------------------

  private async audit(actor: string, action: string, entity: string, entityId: string, itemId: string | null, detail: Record<string, unknown> = {}) {
    await this.db.run("INSERT INTO plm_audit (at, actor, action, entity, entity_id, item_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?)", [
      this.now(),
      actor,
      action,
      entity,
      entityId,
      itemId,
      json(detail),
    ]);
  }

  async auditLog(itemId?: string): Promise<AuditEntry[]> {
    const rows = itemId
      ? await this.db.all<Row>("SELECT * FROM plm_audit WHERE item_id = ? ORDER BY seq", [itemId])
      : await this.db.all<Row>("SELECT * FROM plm_audit ORDER BY seq");
    return rows.map((r) => ({
      seq: Number(r.seq),
      at: String(r.at),
      actor: String(r.actor),
      action: String(r.action),
      entity: String(r.entity),
      entityId: String(r.entity_id),
      itemId: str(r.item_id),
      detail: parse(r.detail, {}),
    }));
  }

  /** Audit entry for writes made by other stores on the same database (the expert store). */
  async recordAudit(actor: string, action: string, entity: string, entityId: string, itemId: string | null, detail: Record<string, unknown> = {}) {
    await this.audit(actor, action, entity, entityId, itemId, detail);
  }

  // ---- items and revisions ----------------------------------------------------

  /** Create an item and its first revision (A, draft). */
  async createItem(
    input: { number: string; name: string; kind: ItemKind; description?: string; supplier?: string; supplierPartNumber?: string },
    actor: string,
    initial: RevisionContent = {},
  ): Promise<{ item: Item; revision: Revision }> {
    if (!input.number.trim()) throw new PlmError("invalid", "item number is required");
    if (await this.findItem(input.number)) throw new PlmError("conflict", `item number ${input.number} already exists`);
    const id = this.newId();
    const at = this.now();
    await this.db.run(
      "INSERT INTO plm_items (id, number, name, kind, description, supplier, supplier_part_number, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, input.number, input.name, input.kind, input.description ?? null, input.supplier ?? null, input.supplierPartNumber ?? null, actor, at],
    );
    await this.audit(actor, "item.create", "item", id, id, { number: input.number, kind: input.kind });
    const revision = await this.insertRevision(id, 1, null, initial, actor);
    return { item: (await this.getItem(id))!, revision };
  }

  private async insertRevision(itemId: string, seq: number, previousId: string | null, c: RevisionContent, actor: string): Promise<Revision> {
    const id = this.newId();
    await this.db.run(
      `INSERT INTO plm_revisions (id, item_id, rev, seq, state, previous_revision_id, document, geometry_hash, features, material, process, finish, mass, created_by, created_at)
       VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        itemId,
        revLetter(seq),
        seq,
        previousId,
        c.document === undefined ? null : json(c.document),
        c.geometryHash ?? null,
        c.features ? json(c.features) : null,
        c.material ?? null,
        c.process ?? null,
        c.finish ?? null,
        c.mass ?? null,
        actor,
        this.now(),
      ],
    );
    await this.audit(actor, "revision.create", "revision", id, itemId, { rev: revLetter(seq), previous: previousId });
    return (await this.getRevision(id))!;
  }

  async getItem(id: string): Promise<Item | null> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_items WHERE id = ?", [id]);
    return rows.length ? toItem(rows[0]) : null;
  }

  async findItem(number: string): Promise<Item | null> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_items WHERE number = ?", [number]);
    return rows.length ? toItem(rows[0]) : null;
  }

  async listItems(): Promise<Item[]> {
    return (await this.db.all<Row>("SELECT * FROM plm_items ORDER BY number")).map(toItem);
  }

  async getRevision(id: string): Promise<Revision | null> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_revisions WHERE id = ?", [id]);
    return rows.length ? toRevision(rows[0]) : null;
  }

  private async mustRevision(id: string): Promise<Revision> {
    const r = await this.getRevision(id);
    if (!r) throw new PlmError("not-found", `no revision ${id}`);
    return r;
  }

  async listRevisions(itemId: string): Promise<Revision[]> {
    return (await this.db.all<Row>("SELECT * FROM plm_revisions WHERE item_id = ? ORDER BY seq", [itemId])).map(toRevision);
  }

  async latestRevision(itemId: string): Promise<Revision | null> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_revisions WHERE item_id = ? ORDER BY seq DESC LIMIT 1", [itemId]);
    return rows.length ? toRevision(rows[0]) : null;
  }

  /** The released revision of an item, if any (at most one is released at a time). */
  async releasedRevision(itemId: string): Promise<Revision | null> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_revisions WHERE item_id = ? AND state = 'released' ORDER BY seq DESC LIMIT 1", [itemId]);
    return rows.length ? toRevision(rows[0]) : null;
  }

  /** Change the content of a draft revision. Anything that has left draft is frozen. */
  async updateDraft(revisionId: string, patch: RevisionContent, actor: string): Promise<Revision> {
    const r = await this.mustRevision(revisionId);
    if (r.state !== "draft") throw new PlmError("frozen", `revision ${r.rev} is ${r.state}; start a change to create the next revision`);
    const sets: string[] = [];
    const params: SqlValue[] = [];
    const put = (col: string, v: SqlValue) => {
      sets.push(`${col} = ?`);
      params.push(v);
    };
    if (patch.document !== undefined) put("document", json(patch.document));
    if (patch.geometryHash !== undefined) put("geometry_hash", patch.geometryHash);
    if (patch.features !== undefined) put("features", patch.features ? json(patch.features) : null);
    if (patch.material !== undefined) put("material", patch.material);
    if (patch.process !== undefined) put("process", patch.process);
    if (patch.finish !== undefined) put("finish", patch.finish);
    if (patch.mass !== undefined) put("mass", patch.mass);
    if (sets.length) {
      await this.db.run(`UPDATE plm_revisions SET ${sets.join(", ")} WHERE id = ?`, [...params, revisionId]);
      await this.audit(actor, "revision.update", "revision", revisionId, r.itemId, { fields: Object.keys(patch) });
    }
    return (await this.getRevision(revisionId))!;
  }

  private async transition(revisionId: string, to: LifecycleState, actor: string, extra: Record<string, unknown> = {}): Promise<Revision> {
    const r = await this.mustRevision(revisionId);
    if (!canTransition(r.state, to)) throw new PlmError("transition", `revision ${r.rev}: ${r.state} -> ${to} is not allowed`);
    if (to === "released") {
      await this.db.run("UPDATE plm_revisions SET state = 'released', released_by = ?, released_at = ? WHERE id = ?", [actor, this.now(), revisionId]);
    } else {
      await this.db.run("UPDATE plm_revisions SET state = ? WHERE id = ?", [to, revisionId]);
    }
    await this.audit(actor, `revision.${to}`, "revision", revisionId, r.itemId, { from: r.state, rev: r.rev, ...extra });
    return (await this.getRevision(revisionId))!;
  }

  submitForReview(revisionId: string, actor: string) {
    return this.transition(revisionId, "in_review", actor);
  }

  returnToDraft(revisionId: string, actor: string, reason: string) {
    return this.transition(revisionId, "draft", actor, { reason });
  }

  /**
   * Release a revision that is in review. An assembly can only be released when every BOM child has a released
   * revision (or the pinned child revision is released). The previously released revision becomes obsolete.
   */
  async release(revisionId: string, actor: string): Promise<Revision> {
    const r = await this.mustRevision(revisionId);
    if (r.state !== "in_review") throw new PlmError("transition", `revision ${r.rev} is ${r.state}; submit it for review before release`);
    for (const line of await this.getBom(revisionId)) {
      const ok = line.childRevisionId
        ? (await this.getRevision(line.childRevisionId))?.state === "released"
        : (await this.releasedRevision(line.childItemId)) !== null;
      if (!ok) {
        const child = await this.getItem(line.childItemId);
        throw new PlmError("invalid", `BOM child ${child?.number ?? line.childItemId} has no released revision`);
      }
    }
    const previous = await this.releasedRevision(r.itemId);
    // Release first, then obsolete the previous one: a failure in between leaves two released, never none.
    const released = await this.transition(revisionId, "released", actor);
    if (previous && previous.id !== revisionId) await this.transition(previous.id, "obsolete", actor, { supersededBy: r.rev });
    return released;
  }

  obsolete(revisionId: string, actor: string) {
    return this.transition(revisionId, "obsolete", actor);
  }

  // ---- changes ----------------------------------------------------------------

  /**
   * Open an engineering change: the latest revision must be released; the next revision is created as a draft
   * with the same content and BOM, linked to the change record.
   */
  async startChange(
    input: { itemId: string; reasonCategory: ChangeReason; description: string; requestedBy: string; number?: string },
  ): Promise<{ change: Change; revision: Revision }> {
    const latest = await this.latestRevision(input.itemId);
    if (!latest) throw new PlmError("not-found", `no item ${input.itemId}`);
    if (latest.state !== "released")
      throw new PlmError("conflict", `latest revision ${latest.rev} is ${latest.state}; a change starts from a released revision`);
    if (!input.description.trim()) throw new PlmError("invalid", "a change needs a description");
    const number = input.number ?? (await this.nextChangeNumber());
    const revision = await this.insertRevision(input.itemId, latest.seq + 1, latest.id, latest, input.requestedBy);
    const lines = await this.getBom(latest.id);
    for (const l of lines) await this.insertBomLine(revision.id, l);
    const id = this.newId();
    await this.db.run(
      `INSERT INTO plm_changes (id, number, item_id, from_revision_id, to_revision_id, reason_category, description, requested_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, number, input.itemId, latest.id, revision.id, input.reasonCategory, input.description, input.requestedBy, this.now()],
    );
    await this.audit(input.requestedBy, "change.create", "change", id, input.itemId, { number, from: latest.rev, to: revision.rev, reason: input.reasonCategory });
    return { change: (await this.listChanges(input.itemId)).find((c) => c.id === id)!, revision };
  }

  private async nextChangeNumber(): Promise<string> {
    const rows = await this.db.all<{ n: number }>("SELECT COUNT(*) AS n FROM plm_changes");
    return `ECO-${String(Number(rows[0].n) + 1).padStart(4, "0")}`;
  }

  async listChanges(itemId: string): Promise<Change[]> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_changes WHERE item_id = ? ORDER BY created_at, number", [itemId]);
    return rows.map((r) => ({
      id: String(r.id),
      number: String(r.number),
      itemId: String(r.item_id),
      fromRevisionId: String(r.from_revision_id),
      toRevisionId: String(r.to_revision_id),
      reasonCategory: r.reason_category as ChangeReason,
      description: String(r.description),
      requestedBy: String(r.requested_by),
      createdAt: String(r.created_at),
    }));
  }

  // ---- BOM and where-used -----------------------------------------------------

  private async insertBomLine(parentRevisionId: string, l: BomLineInput) {
    await this.db.run(
      "INSERT INTO plm_bom_lines (parent_revision_id, child_item_id, child_revision_id, quantity, find_number, note) VALUES (?, ?, ?, ?, ?, ?)",
      [parentRevisionId, l.childItemId, l.childRevisionId ?? null, l.quantity, l.findNumber ?? null, l.note ?? null],
    );
  }

  /** Replace the BOM of a draft assembly revision. Rejects cycles and unknown children. */
  async setBom(revisionId: string, lines: BomLineInput[], actor: string): Promise<BomLine[]> {
    const r = await this.mustRevision(revisionId);
    if (r.state !== "draft") throw new PlmError("frozen", `revision ${r.rev} is ${r.state}; its BOM is frozen`);
    const item = (await this.getItem(r.itemId))!;
    if (item.kind !== "assembly" && lines.length) throw new PlmError("invalid", `${item.number} is a ${item.kind}; only assemblies have a BOM`);
    for (const l of lines) {
      if (!(l.quantity > 0)) throw new PlmError("invalid", "BOM quantity must be positive");
      if (!(await this.getItem(l.childItemId))) throw new PlmError("not-found", `no item ${l.childItemId}`);
      if (l.childRevisionId) {
        const cr = await this.getRevision(l.childRevisionId);
        if (!cr || cr.itemId !== l.childItemId) throw new PlmError("invalid", `revision ${l.childRevisionId} is not a revision of ${l.childItemId}`);
      }
      if (l.childItemId === r.itemId) throw new PlmError("invalid", "an assembly cannot contain itself");
      const above = await this.whereUsed(r.itemId);
      if (above.some((w) => w.parentItemId === l.childItemId)) throw new PlmError("invalid", "BOM cycle: the child already uses this assembly");
    }
    await this.db.run("DELETE FROM plm_bom_lines WHERE parent_revision_id = ?", [revisionId]);
    for (const l of lines) await this.insertBomLine(revisionId, l);
    await this.audit(actor, "bom.set", "revision", revisionId, r.itemId, { lines: lines.length });
    return this.getBom(revisionId);
  }

  async getBom(revisionId: string): Promise<BomLine[]> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_bom_lines WHERE parent_revision_id = ? ORDER BY find_number, id", [revisionId]);
    return rows.map((r) => ({
      id: Number(r.id),
      parentRevisionId: String(r.parent_revision_id),
      childItemId: String(r.child_item_id),
      childRevisionId: str(r.child_revision_id),
      quantity: Number(r.quantity),
      findNumber: num(r.find_number),
      note: str(r.note),
    }));
  }

  /**
   * Where an item is used: every parent revision whose BOM contains it, then their parents, up to maxDepth levels.
   * Pass states to restrict to, for example, released parents only.
   */
  async whereUsed(itemId: string, opts: { maxDepth?: number; states?: LifecycleState[] } = {}): Promise<WhereUsedEntry[]> {
    const maxDepth = opts.maxDepth ?? 20;
    const rows = await this.db.all<Row>(
      `WITH RECURSIVE wu(level, child_item_id, parent_revision_id, quantity) AS (
         SELECT 1, b.child_item_id, b.parent_revision_id, b.quantity FROM plm_bom_lines b WHERE b.child_item_id = ?
         UNION
         SELECT wu.level + 1, r.item_id, b.parent_revision_id, b.quantity
           FROM wu JOIN plm_revisions r ON r.id = wu.parent_revision_id
                   JOIN plm_bom_lines b ON b.child_item_id = r.item_id
          WHERE wu.level < ?
       )
       SELECT wu.level, wu.child_item_id, wu.quantity, r.id AS parent_revision_id, r.rev, r.seq, r.state, i.id AS parent_item_id, i.number
         FROM wu JOIN plm_revisions r ON r.id = wu.parent_revision_id JOIN plm_items i ON i.id = r.item_id
        ORDER BY wu.level, i.number, r.seq`,
      [itemId, maxDepth],
    );
    const out: WhereUsedEntry[] = rows.map((r) => ({
      level: Number(r.level),
      parentItemId: String(r.parent_item_id),
      parentNumber: String(r.number),
      parentRevisionId: String(r.parent_revision_id),
      parentRev: String(r.rev),
      parentState: r.state as LifecycleState,
      childItemId: String(r.child_item_id),
      quantity: Number(r.quantity),
    }));
    return opts.states ? out.filter((w) => opts.states!.includes(w.parentState)) : out;
  }

  // ---- reviews and dispositions ------------------------------------------------

  async addReview(revisionId: string, input: { reviewer: string; kind: "automated" | "expert"; findings?: Finding[]; summary?: string }): Promise<Review> {
    const r = await this.mustRevision(revisionId);
    const id = this.newId();
    await this.db.run("INSERT INTO plm_reviews (id, revision_id, reviewer, kind, findings, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [
      id,
      revisionId,
      input.reviewer,
      input.kind,
      json(input.findings ?? []),
      input.summary ?? null,
      this.now(),
    ]);
    await this.audit(input.reviewer, "review.create", "review", id, r.itemId, { kind: input.kind, findings: input.findings?.length ?? 0 });
    return (await this.listReviews(revisionId)).find((x) => x.id === id)!;
  }

  async listReviews(revisionId: string): Promise<Review[]> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_reviews WHERE revision_id = ? ORDER BY created_at, id", [revisionId]);
    return rows.map((r) => ({
      id: String(r.id),
      revisionId: String(r.revision_id),
      reviewer: String(r.reviewer),
      kind: r.kind as Review["kind"],
      findings: parse<Finding[]>(r.findings, []),
      summary: str(r.summary),
      createdAt: String(r.created_at),
    }));
  }

  /** Record what an expert decided about one finding, or a finding they added. Append-only. */
  async addDisposition(input: DispositionInput): Promise<Disposition> {
    const rows = await this.db.all<Row>("SELECT revision_id FROM plm_reviews WHERE id = ?", [input.reviewId]);
    if (!rows.length) throw new PlmError("not-found", `no review ${input.reviewId}`);
    const revisionId = String(rows[0].revision_id);
    if (!input.expert.trim()) throw new PlmError("invalid", "a disposition needs the expert's name");
    if (!input.reason.trim()) throw new PlmError("invalid", "a disposition needs a reason");
    switch (input.disposition) {
      case "agree":
        if (!input.findingId) throw new PlmError("invalid", "agree needs the finding id");
        break;
      case "disagree":
        if (!input.findingId) throw new PlmError("invalid", "disagree needs the finding id");
        if (input.severity) throw new PlmError("invalid", "disagree means no issue: leave severity empty, or use severity-changed");
        break;
      case "severity-changed":
        if (!input.findingId || !input.severity || !input.originalSeverity || input.severity === input.originalSeverity)
          throw new PlmError("invalid", "severity-changed needs the finding id, the original severity and a different new severity");
        break;
      case "added":
        if (!input.severity || !input.title) throw new PlmError("invalid", "an added finding needs a severity and a title");
        break;
    }
    const id = this.newId();
    const severity = input.disposition === "agree" ? (input.severity ?? input.originalSeverity ?? null) : (input.severity ?? null);
    await this.db.run(
      `INSERT INTO plm_dispositions (id, review_id, revision_id, finding_id, feature_id, feature_type, rule_id, disposition, original_severity, severity, title, reason, fix, measured, expert, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.reviewId,
        revisionId,
        input.findingId ?? null,
        input.featureId ?? null,
        input.featureType ?? null,
        input.ruleId ?? null,
        input.disposition,
        input.originalSeverity ?? null,
        severity,
        input.title ?? null,
        input.reason,
        input.fix ?? null,
        json(input.measured ?? {}),
        input.expert,
        this.now(),
      ],
    );
    const rev = (await this.getRevision(revisionId))!;
    await this.audit(input.expert, "disposition.create", "disposition", id, rev.itemId, { disposition: input.disposition, ruleId: input.ruleId ?? null });
    return (await this.listDispositions({ revisionId })).find((d) => d.id === id)!;
  }

  async listDispositions(filter: { revisionId?: string; ruleId?: string; expert?: string } = {}): Promise<Disposition[]> {
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (filter.revisionId) (where.push("revision_id = ?"), params.push(filter.revisionId));
    if (filter.ruleId) (where.push("rule_id = ?"), params.push(filter.ruleId));
    if (filter.expert) (where.push("expert = ?"), params.push(filter.expert));
    const rows = await this.db.all<Row>(`SELECT * FROM plm_dispositions ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at, id`, params);
    return rows.map(toDisposition);
  }

  // ---- manufacturing, inspection, test, failure records ---------------------

  async addManufacturing(revisionId: string, m: ManufacturingRecordInput): Promise<ManufacturingRecord> {
    const r = await this.mustRevision(revisionId);
    const id = this.newId();
    await this.db.run(
      `INSERT INTO plm_manufacturing (id, revision_id, vendor, process, quantity, unit_cost, tooling_cost, currency, lead_time_days, dfm_feedback, recorded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, revisionId, m.vendor, m.process ?? null, m.quantity ?? null, m.unitCost ?? null, m.toolingCost ?? null, m.currency ?? null, m.leadTimeDays ?? null, m.dfmFeedback ?? null, m.recordedBy, this.now()],
    );
    await this.audit(m.recordedBy, "manufacturing.create", "manufacturing", id, r.itemId, { vendor: m.vendor });
    return (await this.listManufacturing(revisionId)).find((x) => x.id === id)!;
  }

  async listManufacturing(revisionId: string): Promise<ManufacturingRecord[]> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_manufacturing WHERE revision_id = ? ORDER BY created_at, id", [revisionId]);
    return rows.map((r) => ({
      id: String(r.id),
      revisionId: String(r.revision_id),
      vendor: String(r.vendor),
      process: str(r.process),
      quantity: num(r.quantity),
      unitCost: num(r.unit_cost),
      toolingCost: num(r.tooling_cost),
      currency: str(r.currency),
      leadTimeDays: num(r.lead_time_days),
      dfmFeedback: str(r.dfm_feedback),
      recordedBy: String(r.recorded_by),
      createdAt: String(r.created_at),
    }));
  }

  async addInspection(revisionId: string, x: InspectionInput): Promise<Inspection> {
    const r = await this.mustRevision(revisionId);
    if (x.tolMinus > x.tolPlus) throw new PlmError("invalid", "tolMinus must not exceed tolPlus (signed deviations)");
    const ok = inTolerance(x.nominal, x.tolMinus, x.tolPlus, x.measured);
    const id = this.newId();
    await this.db.run(
      `INSERT INTO plm_inspections (id, revision_id, feature_id, characteristic, nominal, tol_minus, tol_plus, measured, unit, in_tolerance, process, machine, lot, instrument, inspector, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, revisionId, x.featureId ?? null, x.characteristic, x.nominal, x.tolMinus, x.tolPlus, x.measured, x.unit ?? "mm", ok ? 1 : 0, x.process ?? null, x.machine ?? null, x.lot ?? null, x.instrument ?? null, x.inspector, this.now()],
    );
    await this.audit(x.inspector, "inspection.create", "inspection", id, r.itemId, { characteristic: x.characteristic, inTolerance: ok });
    return (await this.listInspections(revisionId)).find((i) => i.id === id)!;
  }

  async listInspections(revisionId: string): Promise<Inspection[]> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_inspections WHERE revision_id = ? ORDER BY created_at, id", [revisionId]);
    return rows.map((r) => ({
      id: String(r.id),
      revisionId: String(r.revision_id),
      featureId: str(r.feature_id),
      characteristic: String(r.characteristic),
      nominal: Number(r.nominal),
      tolMinus: Number(r.tol_minus),
      tolPlus: Number(r.tol_plus),
      measured: Number(r.measured),
      unit: String(r.unit),
      inTolerance: Number(r.in_tolerance) === 1,
      process: str(r.process),
      machine: str(r.machine),
      lot: str(r.lot),
      instrument: str(r.instrument),
      inspector: String(r.inspector),
      createdAt: String(r.created_at),
    }));
  }

  async addTest(revisionId: string, t: TestInput): Promise<TestRecord> {
    const r = await this.mustRevision(revisionId);
    const id = this.newId();
    await this.db.run(
      `INSERT INTO plm_tests (id, revision_id, feature_id, name, method, result, value, unit, lower_limit, upper_limit, notes, tested_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, revisionId, t.featureId ?? null, t.name, t.method ?? null, t.result, t.value ?? null, t.unit ?? null, t.lowerLimit ?? null, t.upperLimit ?? null, t.notes ?? null, t.testedBy, this.now()],
    );
    await this.audit(t.testedBy, "test.create", "test", id, r.itemId, { name: t.name, result: t.result });
    return (await this.listTests(revisionId)).find((x) => x.id === id)!;
  }

  async listTests(revisionId: string): Promise<TestRecord[]> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_tests WHERE revision_id = ? ORDER BY created_at, id", [revisionId]);
    return rows.map((r) => ({
      id: String(r.id),
      revisionId: String(r.revision_id),
      featureId: str(r.feature_id),
      name: String(r.name),
      method: str(r.method),
      result: r.result as TestRecord["result"],
      value: num(r.value),
      unit: str(r.unit),
      lowerLimit: num(r.lower_limit),
      upperLimit: num(r.upper_limit),
      notes: str(r.notes),
      testedBy: String(r.tested_by),
      createdAt: String(r.created_at),
    }));
  }

  async addFailure(revisionId: string, f: FailureInput): Promise<Failure> {
    const r = await this.mustRevision(revisionId);
    const id = this.newId();
    await this.db.run(
      `INSERT INTO plm_failures (id, revision_id, feature_id, origin, mode, cause, corrective_action, severity, count, reported_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, revisionId, f.featureId ?? null, f.origin, f.mode, f.cause ?? null, f.correctiveAction ?? null, f.severity ?? null, f.count ?? 1, f.reportedBy, this.now()],
    );
    await this.audit(f.reportedBy, "failure.create", "failure", id, r.itemId, { mode: f.mode, origin: f.origin });
    return (await this.listFailures(revisionId)).find((x) => x.id === id)!;
  }

  async listFailures(revisionId: string): Promise<Failure[]> {
    const rows = await this.db.all<Row>("SELECT * FROM plm_failures WHERE revision_id = ? ORDER BY created_at, id", [revisionId]);
    return rows.map((r) => ({
      id: String(r.id),
      revisionId: String(r.revision_id),
      featureId: str(r.feature_id),
      origin: r.origin as Failure["origin"],
      mode: String(r.mode),
      cause: str(r.cause),
      correctiveAction: str(r.corrective_action),
      severity: str(r.severity) as Failure["severity"],
      count: Number(r.count),
      reportedBy: String(r.reported_by),
      createdAt: String(r.created_at),
    }));
  }

  // ---- history ----------------------------------------------------------------

  /** Full history of an item: every revision with its BOM, reviews, dispositions and records, plus changes and audit. */
  async history(itemId: string): Promise<ItemHistory> {
    const item = await this.getItem(itemId);
    if (!item) throw new PlmError("not-found", `no item ${itemId}`);
    const revisions = [];
    for (const r of await this.listRevisions(itemId)) {
      revisions.push({
        ...r,
        bom: await this.getBom(r.id),
        reviews: await this.listReviews(r.id),
        dispositions: await this.listDispositions({ revisionId: r.id }),
        manufacturing: await this.listManufacturing(r.id),
        inspections: await this.listInspections(r.id),
        tests: await this.listTests(r.id),
        failures: await this.listFailures(r.id),
      });
    }
    return { item, revisions, changes: await this.listChanges(itemId), audit: await this.auditLog(itemId) };
  }
}

function toItem(r: Row): Item {
  return {
    id: String(r.id),
    number: String(r.number),
    name: String(r.name),
    kind: r.kind as ItemKind,
    description: str(r.description),
    supplier: str(r.supplier),
    supplierPartNumber: str(r.supplier_part_number),
    createdBy: String(r.created_by),
    createdAt: String(r.created_at),
  };
}

function toRevision(r: Row): Revision {
  return {
    id: String(r.id),
    itemId: String(r.item_id),
    rev: String(r.rev),
    seq: Number(r.seq),
    state: r.state as LifecycleState,
    previousRevisionId: str(r.previous_revision_id),
    document: parse<unknown>(r.document, null),
    geometryHash: str(r.geometry_hash),
    features: parse<PartFeatures | null>(r.features, null),
    material: str(r.material),
    process: str(r.process),
    finish: str(r.finish),
    mass: num(r.mass),
    createdBy: String(r.created_by),
    createdAt: String(r.created_at),
    releasedBy: str(r.released_by),
    releasedAt: str(r.released_at),
  };
}

export function toDisposition(r: Row): Disposition {
  return {
    id: String(r.id),
    reviewId: String(r.review_id),
    revisionId: String(r.revision_id),
    findingId: str(r.finding_id),
    featureId: str(r.feature_id),
    featureType: str(r.feature_type),
    ruleId: str(r.rule_id),
    disposition: r.disposition as Disposition["disposition"],
    originalSeverity: str(r.original_severity) as Disposition["originalSeverity"],
    severity: str(r.severity) as Disposition["severity"],
    title: str(r.title),
    reason: String(r.reason),
    fix: str(r.fix),
    measured: parse<Record<string, number>>(r.measured, {}),
    expert: String(r.expert),
    createdAt: String(r.created_at),
  };
}
