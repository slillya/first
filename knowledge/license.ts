// License classes for collected material. Pure: safe to import anywhere.
// The class is what later export steps filter on. Restricted material is still
// ingested for private reference, and the class says it must not be redistributed.

export type LicenseClass = "public-domain" | "open" | "open-noncommercial" | "restricted" | "unknown";

const clean = (s: string): string => s.toLowerCase().replace(/[\s_]+/g, "-").replace(/[()]/g, "");

// Order matters: the first rule that matches wins. Non-commercial and restricted
// terms are tested before the open ones, because "CC-BY-NC-4.0" contains "cc-by".
const RULES: Array<[LicenseClass, RegExp]> = [
  ["restricted", /all-rights-reserved|copyrighted|proprietary|private-reference|none-declared|no-license|unlicensed|restricted|^copyright($|[^a-z])|copyright-protected|^ntrs-copyright|not-for-redistribution/],
  ["open-noncommercial", /(^|[-/])nc([-/.]|$)|non-?commercial|research-(use-)?only|research-use|academic-use|educational-use-only/],
  ["public-domain", /public-domain|^cc0|^pdm|^unlicense|us-gov(ernment)?-work|^us-gov$|u\.?s\.?-government|^nasa-public|not-protected-by-us-copyright/],
  ["open", /^cc-by|^mit($|-)|^apache|^bsd|^isc$|^zlib|^gpl|^lgpl|^agpl|^mpl|^epl|^cern-ohl|^tapr-ohl|^solderpad|^ofl|^odbl|^odc-|^artistic|^boost|^bsl-|^open-?(source|license)|^cc-?sa|creative-commons-attribution|^wtfpl|^ccby/],
];

/** Classify a license string as recorded in the manifest (an SPDX id or a note such as "US-Government-Work"). */
export function licenseClass(license: string | null | undefined): LicenseClass {
  const s = clean((license ?? "").trim());
  if (!s) return "unknown";
  for (const [cls, re] of RULES) if (re.test(s)) return cls;
  return "unknown";
}

/** Material that may be quoted and redistributed in an export. */
export const isExportable = (cls: LicenseClass): boolean => cls === "public-domain" || cls === "open";
