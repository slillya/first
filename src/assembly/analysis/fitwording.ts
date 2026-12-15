// Fit wording for a modelled shaft in a hole. Geometry carries no tolerances, so no tolerance class is ever
// assigned: the modelled sizes and clearance are reported, and the ISO 286 preferred hole-basis fits whose
// clearance range at that size contains the modelled clearance are listed as a labelled comparison only.
// Uses the calculation catalog read-only (runCalc, fits domain).
import { runCalc } from "../../eng/catalog";
import { PREFERRED_FITS } from "../../eng/fits";
import { SIZE_ON_SIZE } from "./tolerances";
import type { FitComparison, FitKind } from "./types";

const r4 = (x: number) => Number(x.toFixed(4));

export function fitKindOf(diametralClearance: number): FitKind {
  if (Math.abs(diametralClearance) <= SIZE_ON_SIZE) return "size-on-size";
  return diametralClearance > 0 ? "clearance" : "interference";
}

/**
 * Compare a modelled hole and shaft diameter with the preferred fits. The table size is the smaller of the two
 * diameters (the hole basis puts the hole's lower limit at the nominal size and clearance fits put the shaft
 * below it); a diameter on a band boundary of the table can therefore land in the lower band.
 */
export function fitComparison(holeDiameter: number, shaftDiameter: number): FitComparison {
  const c = holeDiameter - shaftDiameter;
  const kind = fitKindOf(c);
  const sizes = `hole ${r4(holeDiameter)} mm, shaft ${r4(shaftDiameter)} mm`;
  if (kind === "size-on-size")
    return { statement: `modelled size on size (${sizes}): the fit depends on tolerances the file does not carry`, matches: [], size: null };
  const size = Math.min(holeDiameter, shaftDiameter);
  const what = kind === "clearance" ? `diametral clearance ${r4(c)} mm` : `diametral interference ${r4(-c)} mm`;
  if (!(size > 0) || size > 500)
    return { statement: `modelled ${what} (${sizes}); no comparison: the ISO 286 tables stop at 500 mm`, matches: [], size: null };
  const cum = c * 1000;
  const matches: FitComparison["matches"] = [];
  for (const p of PREFERRED_FITS) {
    const r = runCalc("fits.fit", { size, holeCls: p.hole, shaftCls: p.shaft }).results;
    const lo = r.minClearance.value as number, hi = r.maxClearance.value as number;
    if (cum >= lo - 1e-9 && cum <= hi + 1e-9) matches.push({ fit: `${p.hole}/${p.shaft}`, name: p.name, minClearanceUm: lo, maxClearanceUm: hi });
  }
  const list = matches.map((m) => `${m.fit} (${m.name}, ${m.minClearanceUm} to ${m.maxClearanceUm} um)`).join(", ");
  const statement =
    `modelled ${what} (${sizes}). The geometry carries no tolerances; for comparison only, ` +
    (matches.length
      ? `the ISO 286 preferred hole-basis fits at ${r4(size)} mm whose clearance range contains ${r4(cum)} um are: ${list}`
      : `no ISO 286 preferred hole-basis fit at ${r4(size)} mm has a clearance range containing ${r4(cum)} um`);
  return { statement, matches, size };
}
