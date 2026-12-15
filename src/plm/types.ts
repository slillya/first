// PLM record types. Pure: safe to import from the browser bundle.
import type { Finding, PartFeatures } from "../review/types";

export type ItemKind = "part" | "assembly" | "purchased";
export type LifecycleState = "draft" | "in_review" | "released" | "obsolete";
export type Severity = "error" | "warn" | "info";
export type ChangeReason =
  | "design-error"
  | "manufacturability"
  | "cost"
  | "performance"
  | "quality"
  | "field-failure"
  | "supplier"
  | "customer"
  | "regulatory"
  | "other";
export type DispositionKind = "agree" | "disagree" | "severity-changed" | "added";

export interface Item {
  id: string;
  number: string;
  name: string;
  kind: ItemKind;
  description: string | null;
  supplier: string | null;
  supplierPartNumber: string | null;
  createdBy: string;
  createdAt: string;
}

/** The content of a revision: frozen once the revision leaves draft. */
export interface RevisionContent {
  document?: unknown;
  geometryHash?: string | null;
  features?: PartFeatures | null;
  material?: string | null;
  process?: string | null;
  finish?: string | null;
  /** kg */
  mass?: number | null;
}

export interface Revision {
  id: string;
  itemId: string;
  rev: string;
  seq: number;
  state: LifecycleState;
  previousRevisionId: string | null;
  document: unknown;
  geometryHash: string | null;
  features: PartFeatures | null;
  material: string | null;
  process: string | null;
  finish: string | null;
  mass: number | null;
  createdBy: string;
  createdAt: string;
  releasedBy: string | null;
  releasedAt: string | null;
}

export interface BomLineInput {
  childItemId: string;
  childRevisionId?: string | null;
  quantity: number;
  findNumber?: number | null;
  note?: string | null;
}
export interface BomLine extends Required<BomLineInput> {
  id: number;
  parentRevisionId: string;
}

export interface WhereUsedEntry {
  /** 1 = direct parent, 2 = grandparent, ... */
  level: number;
  parentItemId: string;
  parentNumber: string;
  parentRevisionId: string;
  parentRev: string;
  parentState: LifecycleState;
  /** The item this level uses (the queried item at level 1). */
  childItemId: string;
  quantity: number;
}

export interface Change {
  id: string;
  number: string;
  itemId: string;
  fromRevisionId: string;
  toRevisionId: string;
  reasonCategory: ChangeReason;
  description: string;
  requestedBy: string;
  createdAt: string;
}

export interface Review {
  id: string;
  revisionId: string;
  reviewer: string;
  kind: "automated" | "expert";
  findings: Finding[];
  summary: string | null;
  createdAt: string;
}

export interface DispositionInput {
  reviewId: string;
  findingId?: string | null;
  featureId?: string | null;
  featureType?: string | null;
  ruleId?: string | null;
  disposition: DispositionKind;
  originalSeverity?: Severity | null;
  /** The expert's severity; null when the expert says there is no issue. */
  severity?: Severity | null;
  title?: string | null;
  reason: string;
  fix?: string | null;
  measured?: Record<string, number>;
  expert: string;
}
export interface Disposition extends Required<Omit<DispositionInput, "measured">> {
  id: string;
  revisionId: string;
  measured: Record<string, number>;
  createdAt: string;
}

export interface ManufacturingRecordInput {
  vendor: string;
  process?: string | null;
  quantity?: number | null;
  unitCost?: number | null;
  toolingCost?: number | null;
  currency?: string | null;
  leadTimeDays?: number | null;
  dfmFeedback?: string | null;
  recordedBy: string;
}
export interface ManufacturingRecord extends Required<ManufacturingRecordInput> {
  id: string;
  revisionId: string;
  createdAt: string;
}

export interface InspectionInput {
  featureId?: string | null;
  characteristic: string;
  nominal: number;
  /** Signed lower deviation, e.g. -0.05 */
  tolMinus: number;
  /** Signed upper deviation, e.g. +0.05 */
  tolPlus: number;
  measured: number;
  unit?: string;
  process?: string | null;
  machine?: string | null;
  lot?: string | null;
  instrument?: string | null;
  inspector: string;
}
export interface Inspection extends Required<InspectionInput> {
  id: string;
  revisionId: string;
  inTolerance: boolean;
  createdAt: string;
}

export interface TestInput {
  featureId?: string | null;
  name: string;
  method?: string | null;
  result: "pass" | "fail" | "info";
  value?: number | null;
  unit?: string | null;
  lowerLimit?: number | null;
  upperLimit?: number | null;
  notes?: string | null;
  testedBy: string;
}
export interface TestRecord extends Required<TestInput> {
  id: string;
  revisionId: string;
  createdAt: string;
}

export interface FailureInput {
  featureId?: string | null;
  origin: "field" | "ncr" | "test" | "fmea" | "other";
  mode: string;
  cause?: string | null;
  correctiveAction?: string | null;
  severity?: Severity | null;
  count?: number;
  reportedBy: string;
}
export interface Failure extends Required<FailureInput> {
  id: string;
  revisionId: string;
  createdAt: string;
}

export interface AuditEntry {
  seq: number;
  at: string;
  actor: string;
  action: string;
  entity: string;
  entityId: string;
  itemId: string | null;
  detail: Record<string, unknown>;
}

/** Everything recorded about an item, revision by revision. */
export interface ItemHistory {
  item: Item;
  revisions: (Revision & {
    bom: BomLine[];
    reviews: Review[];
    dispositions: Disposition[];
    manufacturing: ManufacturingRecord[];
    inspections: Inspection[];
    tests: TestRecord[];
    failures: Failure[];
  })[];
  changes: Change[];
  audit: AuditEntry[];
}
