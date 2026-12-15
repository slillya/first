// Revision letters and lifecycle rules. Pure: safe in the browser.
import type { LifecycleState } from "./types";

/** Revision letters per ASME Y14.35 practice: I, O, Q, S, X and Z are not used. */
export const REV_LETTERS = "ABCDEFGHJKLMNPRTUVWY";

/** 1 -> A, 20 -> Y, 21 -> AA, 22 -> AB ... (bijective base 20 over REV_LETTERS). */
export function revLetter(seq: number): string {
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`revision sequence must be a positive integer, got ${seq}`);
  const n = REV_LETTERS.length;
  let s = "";
  let x = seq;
  while (x > 0) {
    x -= 1;
    s = REV_LETTERS[x % n] + s;
    x = Math.floor(x / n);
  }
  return s;
}

export const TRANSITIONS: Record<LifecycleState, LifecycleState[]> = {
  draft: ["in_review"],
  in_review: ["draft", "released"],
  released: ["obsolete"],
  obsolete: [],
};

export function canTransition(from: LifecycleState, to: LifecycleState): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Whether measured lies within nominal + [tolMinus, tolPlus] (signed deviations). */
export function inTolerance(nominal: number, tolMinus: number, tolPlus: number, measured: number): boolean {
  const eps = 1e-9 * Math.max(1, Math.abs(nominal));
  return measured >= nominal + tolMinus - eps && measured <= nominal + tolPlus + eps;
}
