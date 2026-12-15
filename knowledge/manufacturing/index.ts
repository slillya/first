// Catalog index: one static import per process file, so this works in the browser, Vite, vitest and tsx.
// Keep the list sorted; tests/manufacturing.test.ts fails if a file in processes/ is missing here.
// Browser-safe: no Node imports.
import { Catalog, type ProcessEntry } from "./schema";
import { selectFrom, type SelectQuery, type SelectResult } from "./select";
import anodiseTypeIi from "./processes/anodise-type-ii.json";
import carburising from "./processes/carburising.json";
import cncMilling from "./processes/cnc-milling.json";
import fdm from "./processes/fdm.json";
import injectionMoulding from "./processes/injection-moulding.json";
import mjf from "./processes/mjf.json";
import pressBrakeBending from "./processes/press-brake-bending.json";
import sandCasting from "./processes/sand-casting.json";
import sla from "./processes/sla.json";
import sls from "./processes/sls.json";

export const RAW_ENTRIES: unknown[] = [
  anodiseTypeIi,
  carburising,
  cncMilling,
  fdm,
  injectionMoulding,
  mjf,
  pressBrakeBending,
  sandCasting,
  sla,
  sls,
];

let cache: ProcessEntry[] | null = null;

/** All catalog entries, validated against the schema (throws with the zod issues if any entry is invalid). */
export function loadCatalog(): ProcessEntry[] {
  if (!cache) cache = Catalog.parse(RAW_ENTRIES);
  return cache;
}

export function getProcessEntry(id: string): ProcessEntry | undefined {
  return loadCatalog().find((e) => e.id === id);
}

export function byLegacyId(legacyId: string): ProcessEntry | undefined {
  return loadCatalog().find((e) => e.legacyProcessId === legacyId);
}

/** Screen the catalog's primary processes for a part. See select.ts for the rules. */
export function selectProcesses(query: SelectQuery, catalog: ProcessEntry[] = loadCatalog()): SelectResult {
  return selectFrom(catalog, query);
}

export * from "./schema";
export { selectFrom, achievableTolerance, itBand, MATERIAL_ID_CLASS } from "./select";
export type { SelectQuery, SelectResult, Candidate, Rejection } from "./select";
