// Fit wording for a modelled shaft in a hole (or a tab in a slot). Geometry carries no tolerances, so no tolerance
// class is ever assigned: the modelled sizes and clearance are reported, and the ISO 286 preferred hole-basis fits
// whose clearance range at that size contains the modelled clearance are listed as a labelled comparison only.
// One table of fits (ruling A11): every limit comes from the calculation catalog's fits.fit entry through runCalc; the
// list of preferred fits is the fits module's (src/eng/fits PREFERRED_FITS: the catalog has no entry that lists them),
// and so are the band limits below (the catalog has no entry that gives a size's band).
import { runCalc } from "../../eng/catalog";
import { PREFERRED_FITS } from "../../eng/fits";
import { ISO_MAX_SIZE, ISO_UM_NOISE } from "./tolerances";
import type { FitBand, FitComparison, FitKind } from "./types";

const r4 = (x: number) => Number(x.toFixed(4));

const fitCache = new Map<string, { minClearance: number; maxClearance: number; maxInterference: number }>();
/** Limits of a fit at a nominal size, um, from the calculation catalog (fits.fit). */
function fit(size: number, holeCls: string, shaftCls: string): { minClearance: number; maxClearance: number; maxInterference: number } {
  const key = `${size}|${holeCls}|${shaftCls}`;
  let v = fitCache.get(key);
  if (!v) {
    const r = runCalc("fits.fit", { size, holeCls, shaftCls }).results;
    v = { minClearance: r.minClearance.value as number, maxClearance: r.maxClearance.value as number, maxInterference: r.maxInterference.value as number };
    fitCache.set(key, v);
  }
  return v;
}

/**
 * Upper limits of the main ISO 286 size bands, mm (a size belongs to the band "over the previous, up to and including
 * this"). The catalog has no entry for a size's band; these are the bands of its fits.IT table.
 */
const BAND_LIMITS = [3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500];

export function bandOf(size: number): [number, number] | null {
  if (!(size > 0) || size > ISO_MAX_SIZE) return null;
  const i = BAND_LIMITS.findIndex((b) => size <= b);
  return [i === 0 ? 0 : BAND_LIMITS[i - 1], BAND_LIMITS[i]];
}

export function fitKindOf(diametralClearance: number, sizeOnSize: number): FitKind {
  if (Math.abs(diametralClearance) <= sizeOnSize) return "size-on-size";
  return diametralClearance > 0 ? "clearance" : "interference";
}

/**
 * The nominal sizes to compare at: each diameter, and a band limit that lies within the clearance of either (the
 * nominal could be that limit), one per band. Two entries mean the band is not known from the geometry (RA10).
 */
export function nominalSizes(holeDiameter: number, shaftDiameter: number): { size: number; band: [number, number] }[] {
  const c = Math.abs(holeDiameter - shaftDiameter);
  const cand = [holeDiameter, shaftDiameter];
  for (const L of BAND_LIMITS) if (Math.abs(holeDiameter - L) <= c || Math.abs(shaftDiameter - L) <= c) cand.push(L);
  const out: { size: number; band: [number, number] }[] = [];
  for (const s of cand) {
    const b = bandOf(s);
    if (b && !out.some((o) => o.band[1] === b[1])) out.push({ size: s, band: b });
  }
  return out;
}

/** Largest clearance of the loosest preferred clearance fit (H11/c11) at the nominal sizes, um; null outside the tables. */
export function guideLimitUm(holeDiameter: number, shaftDiameter: number): number | null {
  const sizes = nominalSizes(holeDiameter, shaftDiameter);
  if (!sizes.length) return null;
  return Math.max(...sizes.map((s) => fit(s.size, "H11", "c11").maxClearance));
}

/** Largest interference of the preferred fits at the nominal sizes, um; null outside the tables. */
export function pressLimitUm(holeDiameter: number, shaftDiameter: number): number | null {
  const sizes = nominalSizes(holeDiameter, shaftDiameter);
  if (!sizes.length) return null;
  return Math.max(...sizes.flatMap((s) => PREFERRED_FITS.map((p) => fit(s.size, p.hole, p.shaft).maxInterference)));
}

const fmtBand = (b: [number, number]) => (b[0] === 0 ? `up to ${b[1]} mm` : `over ${b[0]} up to ${b[1]} mm`);

/**
 * Compare a modelled hole and shaft diameter (or slot and tab width) with the preferred fits. The comparison names
 * the nominal size it used; when the diameters lie in different ISO bands, or within the clearance of a band limit, it
 * is made in each band and says so.
 */
export function fitComparison(holeDiameter: number, shaftDiameter: number, sizeOnSize: number, feature: "diameter" | "width" = "diameter"): FitComparison {
  const c = holeDiameter - shaftDiameter;
  const kind = fitKindOf(c, sizeOnSize);
  const [hw, sw] = feature === "width" ? ["slot", "tab"] : ["hole", "shaft"];
  const sizes = `${hw} ${r4(holeDiameter)} mm, ${sw} ${r4(shaftDiameter)} mm`;
  const what = feature === "width" ? "width" : "diametral";
  if (kind === "size-on-size")
    return { statement: `modelled size on size (${sizes}): the fit depends on tolerances the file does not carry`, matches: [], size: null, bands: [] };
  const amount = kind === "clearance" ? `${what} clearance ${r4(c)} mm` : `${what} interference ${r4(-c)} mm`;
  const nominal = nominalSizes(holeDiameter, shaftDiameter);
  if (!nominal.length)
    return { statement: `modelled ${amount} (${sizes}); no comparison: the ISO 286 tables cover sizes up to ${ISO_MAX_SIZE} mm`, matches: [], size: null, bands: [] };
  const cum = c * 1000;
  const bands: FitBand[] = nominal.map(({ size, band }) => {
    const matches: FitBand["matches"] = [];
    for (const p of PREFERRED_FITS) {
      const r = fit(size, p.hole, p.shaft);
      if (cum >= r.minClearance - ISO_UM_NOISE && cum <= r.maxClearance + ISO_UM_NOISE) matches.push({ fit: `${p.hole}/${p.shaft}`, name: p.name, minClearanceUm: r.minClearance, maxClearanceUm: r.maxClearance });
    }
    return { size, band, matches };
  });
  const one = (b: FitBand) =>
    b.matches.length
      ? `at nominal ${r4(b.size)} mm (${fmtBand(b.band)}) the ISO 286 preferred hole-basis fits whose clearance range contains ${r4(cum)} um are: ${b.matches.map((m) => `${m.fit} (${m.name}, ${m.minClearanceUm} to ${m.maxClearanceUm} um)`).join(", ")}`
      : `at nominal ${r4(b.size)} mm (${fmtBand(b.band)}) no ISO 286 preferred hole-basis fit has a clearance range containing ${r4(cum)} um`;
  const why = bands.length > 1
    ? " The two sizes lie in different ISO 286 size bands, or within the clearance of a band limit, so the nominal size is not known from the geometry; for comparison only, in each band: "
    : " For comparison only, ";
  const statement = `modelled ${amount} (${sizes}). The geometry carries no tolerances.${why}${bands.map(one).join("; ")}`;
  return { statement, matches: bands.flatMap((b) => b.matches.map((m) => ({ ...m, size: b.size }))), size: bands[0].size, bands };
}
