// Judgements on the held-out hits of the exam-integrity scan (tests/exam-integrity.test.ts), and the planted-sentence blind spot.
// A new held-out hit is not added to either list by the test: it fails until the lead judges it.
export interface JudgedHit {
  /** "<entry>::<item>::<rule>::<matched values and fields>", as the scan prints it. */
  key: string;
  judgedBy: "lead";
  on: string;
  reason: string;
}

/** Held-out hits waiting for the lead's judgement. Empty. */
export const HELDOUT_UNREVIEWED: string[] = [];

export const HELDOUT_JUDGED: JudgedHit[] = [
  {"key": "process_get:aluminium-extrusion::322-ps6-inglis-crack-tip::c::20000@.economics.volume.typical", "judgedBy": "lead", "on": "2026-12-15", "reason": "a round production quantity of 20000 parts against a dimensionless stress ratio of 20001; different quantities that fall inside the 1e-3 window"},
  {"key": "process_get:cold-heading::322-ps6-inglis-crack-tip::c::20000@.economics.volume.min", "judgedBy": "lead", "on": "2026-12-15", "reason": "a round production quantity of 20000 parts against a dimensionless stress ratio of 20001; different quantities that fall inside the 1e-3 window"},
  {"key": "process_get:deep-drawing::322-ps6-inglis-crack-tip::c::20000@.economics.volume.typical", "judgedBy": "lead", "on": "2026-12-15", "reason": "a round production quantity of 20000 parts against a dimensionless stress ratio of 20001; different quantities that fall inside the 1e-3 window"},
  {"key": "process_get:laser-cutting::322-ps6-inglis-crack-tip::c::20000@.economics.volume.max", "judgedBy": "lead", "on": "2026-12-15", "reason": "a round production quantity of 20000 parts against a dimensionless stress ratio of 20001; different quantities that fall inside the 1e-3 window"},
  {"key": "process_get:rotational-moulding::322-ps6-inglis-crack-tip::c::20000@.economics.volume.max", "judgedBy": "lead", "on": "2026-12-15", "reason": "a round production quantity of 20000 parts against a dimensionless stress ratio of 20001; different quantities that fall inside the 1e-3 window"},
  {"key": "sections.squareBendingShapeFactors::2004f07-ps5-motor-velocity-servo::b::0.707107@example.expect.firstYieldMomentRatio,2@example.expect.shapeFactorDiamond", "judgedBy": "lead", "on": "2026-12-15", "reason": "1/sqrt(2) = 0.70710678 is a universal constant: here the first-yield ratio of a square bent across its diagonal, there a damping ratio; the other matches are the integer 2"},
  {"key": "sections.squareBendingShapeFactors::2004f07-ps5-motor-velocity-servo::c::0.707107@example.expect.firstYieldMomentRatio", "judgedBy": "lead", "on": "2026-12-15", "reason": "1/sqrt(2) = 0.70710678 is a universal constant: here the first-yield ratio of a square bent across its diagonal, there a damping ratio; the other matches are the integer 2"},
];

/**
 * Items whose planted summary sentence (givens and answers with their units, in the item's own units) is not flagged. Every number of
 * these items is dimensionless with fewer than three significant digits (1, 2, 0.4, 1.5, 0.667): a bare number of that length is not
 * looked for in text, because it would meet every small number; the scan reads such values only in fields that declare a unit.
 * Stated, not closed.
 */
export const EXPECTED_SENTENCE_MISSES: Record<"frozen" | "heldout", string[]> = {
  frozen: ["1050-ps5-rigid-beam-two-springs", "2007-exam1-motor-larger-armature", "2007-exam1a-motor-double-windings"],
  heldout: [],
};

/** The lines the scoreboard prints about the scan; `frozen` and `heldout` are the numbers of items in the two exam sets. */
export function integrityLines(frozen: number, heldout: number): string[] {
  const m = EXPECTED_SENTENCE_MISSES;
  return [
    `held-out hits judged by the lead as coincidences: ${HELDOUT_JUDGED.length}; unreviewed: ${HELDOUT_UNREVIEWED.length}`,
    `a sentence copying an item whose numbers are all short and without units would not be found: ${m.frozen.length} of ${frozen} published items${m.frozen.length ? ` (${m.frozen.join(", ")})` : ""}, ${m.heldout.length} of ${heldout} held-out${m.heldout.length ? ` (${m.heldout.join(", ")})` : ""}`,
  ];
}
