// recalls: CPSC recall and NHTSA recall or complaint API responses. One external_failures
// row and one document holding the narrative, per record.
// The record shapes are written to the documented APIs and checked only on synthetic
// fixtures. Field names are matched case-insensitively and missing fields are left empty.
import { createHash } from "node:crypto";
import { chunkBlocks } from "../../chunk";
import type { ManifestEntry } from "../../collect/types";
import type { Counts, IngestContext, IngestHandler } from "../types";
import { httpUrl, isJson, metaKind, parseJsonBody, pick, putDocument, slug, textOf } from "../util";

const RECALL_KINDS = new Set(["cpsc-recalls", "nhtsa-recalls", "nhtsa-complaints"]);

export interface FailureRecord {
  id: string;
  kind: "recall" | "complaint";
  title: string;
  product: string;
  component: string;
  hazard: string;
  remedy: string;
  date: string;
  units: number | null;
  url: string;
  narrative: string;
}

/** Records of a response: CPSC returns a top-level array, NHTSA an object with `results`. */
export function recordsOf(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  const r = (json as { results?: unknown } | null)?.results;
  return Array.isArray(r) ? r : [];
}

export function normDate(v: unknown): string {
  const s = textOf(v);
  if (!s) return "";
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (iso) return iso[1];
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const ms = /^\/Date\((\d+)/.exec(s);
  if (ms) return new Date(Number(ms[1])).toISOString().slice(0, 10);
  return s;
}

/** First whole number in a phrase like "About 12,000 units", or null. */
export function unitsOf(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return Math.round(v);
  const m = /(\d[\d,]*)/.exec(textOf(v));
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function toFailure(rec: unknown, entry: ManifestEntry): FailureRecord | null {
  if (!rec || typeof rec !== "object") return null;
  const fallbackId = createHash("sha256").update(JSON.stringify(rec)).digest("hex").slice(0, 12);
  if (pick(rec, "odiNumber")) {
    const products = pick(rec, "products");
    const p0 = Array.isArray(products) ? (products[0] as Record<string, unknown>) : undefined;
    const product = p0 ? [pick(p0, "productYear"), pick(p0, "productMake"), pick(p0, "productModel")].map(textOf).filter(Boolean).join(" ") : "";
    const summary = textOf(pick(rec, "summary"));
    const id = `nhtsa-complaint:${textOf(pick(rec, "odiNumber"))}`;
    return {
      id, kind: "complaint", title: `NHTSA complaint ${textOf(pick(rec, "odiNumber"))}: ${product || textOf(pick(rec, "components"))}`.trim(),
      product, component: textOf(pick(rec, "components")), hazard: summary, remedy: "",
      date: normDate(pick(rec, "dateOfIncident", "dateComplaintFiled")), units: null, url: entry.url,
      narrative: [`Complaint: ${summary}`, `Component: ${textOf(pick(rec, "components"))}`, `Crash: ${textOf(pick(rec, "crash"))}  Fire: ${textOf(pick(rec, "fire"))}  Injuries: ${textOf(pick(rec, "numberOfInjuries"))}  Deaths: ${textOf(pick(rec, "numberOfDeaths"))}`].join("\n"),
    };
  }
  if (pick(rec, "NHTSACampaignNumber")) {
    const campaign = textOf(pick(rec, "NHTSACampaignNumber"));
    const product = [pick(rec, "ModelYear"), pick(rec, "Make"), pick(rec, "Model")].map(textOf).filter(Boolean).join(" ");
    const consequence = textOf(pick(rec, "Consequence"));
    const summary = textOf(pick(rec, "Summary"));
    const remedy = textOf(pick(rec, "Remedy"));
    return {
      id: `nhtsa:${campaign}:${slug(product) || fallbackId}`, kind: "recall", title: `NHTSA recall ${campaign}: ${textOf(pick(rec, "Component"))}`.trim(),
      product, component: textOf(pick(rec, "Component")), hazard: consequence || summary, remedy,
      date: normDate(pick(rec, "ReportReceivedDate")), units: unitsOf(pick(rec, "PotentialNumberofUnitsAffected")),
      url: `https://www.nhtsa.gov/recalls?nhtsaId=${encodeURIComponent(campaign)}`,
      narrative: [`Summary: ${summary}`, `Consequence: ${consequence}`, `Remedy: ${remedy}`, `Notes: ${textOf(pick(rec, "Notes"))}`].join("\n"),
    };
  }
  // CPSC style
  const rid = textOf(pick(rec, "RecallID", "RecallNumber"));
  if (!rid && !pick(rec, "Title")) return null;
  const products = pick(rec, "Products");
  const product = textOf(Array.isArray(products) ? products.map((p) => pick(p, "Name")) : products);
  const hazard = textOf(pick(rec, "Hazards"));
  const injuries = textOf(pick(rec, "Injuries"));
  const remedy = textOf(pick(rec, "Remedies")) || textOf(pick(rec, "RemedyOptions"));
  const units = Array.isArray(products) ? products.map((p) => unitsOf(pick(p, "NumberOfUnits"))).find((n) => n != null) ?? null : null;
  const description = textOf(pick(rec, "Description"));
  return {
    id: `cpsc:${rid || fallbackId}`, kind: "recall", title: textOf(pick(rec, "Title")) || `CPSC recall ${rid}`,
    product, component: textOf(Array.isArray(products) ? products.map((p) => pick(p, "Type")) : ""), hazard, remedy,
    date: normDate(pick(rec, "RecallDate")), units, url: textOf(pick(rec, "URL")) || entry.url,
    narrative: [`Description: ${description}`, `Hazard: ${hazard}`, `Injuries: ${injuries}`, `Remedy: ${remedy}`].join("\n"),
  };
}

export const recallsHandler: IngestHandler = {
  id: "recalls",
  version: 1,
  // The connector tags CPSC and NHTSA hosts. Any other host (a mirror, a test server) is tagged
  // "other", so the source id decides too and the record shape is sniffed.
  matches: (e) => isJson(e) && (RECALL_KINDS.has(metaKind(e)) || e.source === "recalls"),
  async ingest(ctx: IngestContext, e: ManifestEntry, body: Buffer) {
    const records = recordsOf(parseJsonBody(body));
    const counts: Counts = {};
    let bad = 0;
    for (const rec of records) {
      const f = toFailure(rec, e);
      if (!f) {
        bad++;
        continue;
      }
      const text = [f.title, f.product && `Product: ${f.product}`, f.component && `Component: ${f.component}`, f.date && `Date: ${f.date}`, f.narrative].filter(Boolean).join("\n");
      const chunks = chunkBlocks([{ text, locator: f.kind }]);
      const c = await putDocument(ctx, e, { id: f.id, title: f.title, uri: f.url }, chunks);
      await ctx.kb.db.run(
        `INSERT OR REPLACE INTO external_failures (id, source, kind, title, product, component, hazard, remedy, event_date, units_affected, url, license, document_id, model_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [f.id, e.source, f.kind, f.title, f.product, f.component, f.hazard, f.remedy, f.date, f.units, httpUrl(f.url) ?? httpUrl(e.url), e.license, f.id],
      );
      ctx.track("external_failures", f.id);
      counts.failures = (counts.failures ?? 0) + 1;
      counts.documents = (counts.documents ?? 0) + c.documents;
      counts.chunks = (counts.chunks ?? 0) + c.chunks;
    }
    return { counts, detail: bad ? `${bad} records without an id or title were not stored` : undefined };
  },
};
