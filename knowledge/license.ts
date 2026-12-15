// License classes for collected material. Pure: safe to import anywhere.
// The class is what later export steps filter on. Restricted material is still
// ingested for private reference, and the class says it must not be redistributed.

export type LicenseClass = "public-domain" | "open" | "open-noncommercial" | "restricted" | "unknown";

const clean = (s: string): string => s.toLowerCase().replace(/[\s_]+/g, "-").replace(/[()]/g, "");

/** A Creative Commons address (https://creativecommons.org/licenses/by-nc/4.0/ and the public domain ones) as an id such as "cc-by-nc-4.0". */
function fromCreativeCommonsUrl(s: string): string | null {
  const m = /creativecommons\.org\/(licenses|publicdomain)\/([a-z-]+)(?:\/(\d+(?:\.\d+)?))?/i.exec(s);
  if (!m) return null;
  const kind = m[2].toLowerCase();
  if (m[1].toLowerCase() === "publicdomain") return kind === "zero" ? "cc0-1.0" : kind === "mark" ? "pdm-1.0" : null;
  return `cc-${kind}${m[3] ? `-${m[3]}` : ""}`;
}

// Order matters: the first rule that matches wins. No-derivatives, non-commercial and restricted
// terms are tested before the open ones, because "CC-BY-NC-4.0" contains "cc-by".
// Each pattern is tested on the cleaned text and on a compact form with every separator removed,
// so "CC BY-NC-SA", "cc-by-nc-sa" and "CCBYNCSA" are the same license.
// Words that turn an otherwise open-looking text into a restriction or a denial. They are tested first.
const NEGATED = /(^|-)(not|no|non|never|without|except|excluding|prohibited|forbidden)(-|$)|commons-?clause|noncommercial-use|commercial-use-(prohibited|forbidden|restricted)/;
const NEGATED_COMPACT = /commonsclause/;

const RULES: Array<[LicenseClass, RegExp, RegExp?]> = [
  ["restricted", /all-rights-reserved|copyrighted|proprietary|private-reference|none-declared|no-license|unlicensed|restricted|^copyright($|[^a-z])|copyright-protected|^ntrs-copyright|not-for-redistribution/],
  // No derivatives: the observations and passages made from the material are derivatives, so it cannot be exported.
  ["restricted", /(^|[-/])nd([-/.]|$)|no-?deriv/, /^ccby(nc)?(sa)?nd|noderiv/],
  ["open-noncommercial", /(^|[-/])nc([-/.]|$)|non-?commercial|research-(use-)?only|research-use|academic-use|educational-use-only/, /^ccby?nc|noncommercial|researchonly/],
  ["public-domain", /public-domain|^cc0|^pdm|^unlicense|us-gov(ernment)?-work|^us-gov$|u\.?s\.?-government|^nasa-public|not-protected-by-us-copyright/, /^cc0|publicdomain/],
  ["open", /^cc-by|^mit($|-)|^apache|^bsd|^isc$|^zlib|^gpl|^lgpl|^agpl|^mpl|^epl|^cern-ohl|^tapr-ohl|^solderpad|^ofl|^odbl|^odc-|^artistic|^boost|^bsl-|^open-?(source|license)|^cc-?sa|creative-commons-attribution|^attribution|^wtfpl/, /^ccby|^ccsa/],
];

/** Classify a license string as recorded in the manifest (an SPDX id, a Creative Commons address or a note such as "US-Government-Work"). */
export function licenseClass(license: string | null | undefined): LicenseClass {
  const raw = (license ?? "").trim();
  if (!raw) return "unknown";
  const s = clean(fromCreativeCommonsUrl(raw) ?? raw);
  const compact = s.replace(/[^a-z0-9]/g, "");
  // "Not public domain", "attribution required, no commercial use", "... with Commons Clause": never looser than "restricted".
  // The recognised non-commercial spellings (CC-BY-NC, "non-commercial") are classed by their own rules below.
  const negatable = s.replace(/not-protected-by-(us|u\.s\.)-copyright/g, "");
  if (!/(^|[-/])nc([-/.]|$)|non-?commercial/.test(s) && (NEGATED.test(negatable) || NEGATED_COMPACT.test(compact))) return /commons-?clause|commercial/.test(s) ? "open-noncommercial" : "unknown";
  for (const [cls, re, reCompact] of RULES) if (re.test(s) || (reCompact && reCompact.test(compact))) return cls;
  return "unknown";
}

/** Material that may be quoted and redistributed in an export. */
export const isExportable = (cls: LicenseClass): boolean => cls === "public-domain" || cls === "open";

/** From least to most restrictive. Unknown counts as nearly restricted: nobody has said it may be shared. */
const ORDER: LicenseClass[] = ["public-domain", "open", "open-noncommercial", "unknown", "restricted"];

/** The most restrictive of several classes (the effective class of material seen under several licenses). "unknown" for none. */
export function mostRestrictive(classes: LicenseClass[]): LicenseClass {
  let worst = -1;
  for (const c of classes) worst = Math.max(worst, ORDER.indexOf(c));
  return worst < 0 ? "unknown" : ORDER[worst];
}

/** The license string among these whose class is the most restrictive (the first one on a tie). Empty strings are ignored. */
export function mostRestrictiveLicense(licenses: string[]): string {
  const list = licenses.map((l) => l.trim()).filter(Boolean);
  let best = list[0] ?? "";
  for (const l of list) if (ORDER.indexOf(licenseClass(l)) > ORDER.indexOf(licenseClass(best))) best = l;
  return best;
}
