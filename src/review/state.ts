// State of the review panel: what was measured, the findings, and the Claude
// turn. The measuring and the rules run with no network; only askClaude needs it.
import { signal } from "@preact/signals";
import { getMaterial, getProcess } from "../eng";
import { kernel } from "../kernel/client";
import { DIRECTION_VECTORS, type DirectionId } from "../model/schema";
import { asm, bodyInfo, doc, evalStatus, kernelError, kernelPhase, setPartProps } from "../model/store";
import { viewport } from "../view/Viewport";
import { anchorOf } from "./anchor";
import { reviewPart } from "./rules";
import type { Finding, PartFeatures, Vec3 } from "./types";

export type ReviewPhase = "idle" | "measuring" | "ready" | "nosolid" | "error";

export const reviewOpen = signal(false);
export const reviewPhase = signal<ReviewPhase>("idle");
export const reviewMessage = signal("");
export const reviewFeatures = signal<PartFeatures | null>(null);
/** False for an imported STL: the recogniser's face ids are not ids in the display mesh. */
export const reviewFaceIdsAreDisplay = signal(true);
export const autoFindings = signal<Finding[]>([]);
export const claudeFindings = signal<Finding[]>([]);
export const claudeNote = signal("");
export const claudeError = signal("");
export const claudeRan = signal(false);
export const focusedId = signal<string | null>(null);
/** null until /api/status has answered */
export const claudeConfigured = signal<boolean | null>(null);

const LAST_KEY = "napkin.review.last";

function readLast(): { material?: string; process?: string } {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}") as { material?: string; process?: string };
  } catch {
    return {};
  }
}

function remember(patch: { material?: string; process?: string }) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ ...readLast(), ...patch }));
  } catch {
    // Without storage the choice just is not remembered.
  }
}

/** The part's own choice, else the one made last on any part. */
export function chosen(): { material: string | null; process: string | null } {
  const last = readLast();
  const m = doc.value.material ?? last.material;
  const p = doc.value.process ?? last.process;
  return { material: m && getMaterial(m) ? getMaterial(m)!.id : null, process: p && getProcess(p) ? getProcess(p)!.id : null };
}

/** Processes the directions mean something for: a mould is pulled, a print is built up. */
export const MOULDING = ["im"];
export const PRINTING = ["fdm", "sla", "sls", "mjf"];

export const directions = (): { pull: DirectionId; build: DirectionId } => ({ pull: doc.value.pullDirection ?? "+Z", build: doc.value.buildDirection ?? "+Z" });

/** Recogniser and rule settings for a process: a direction that does not apply is null (skipped). */
export function analysisSettings(process: string | null): { pullDirection?: Vec3 | null; buildDirection?: Vec3 | null } {
  if (!process) return {};
  const d = directions();
  return {
    pullDirection: MOULDING.includes(process) ? DIRECTION_VECTORS[d.pull] : null,
    buildDirection: PRINTING.includes(process) ? DIRECTION_VECTORS[d.build] : null,
  };
}

export const choosePull = (id: DirectionId) => setPartProps({ pullDirection: id });
export const chooseBuild = (id: DirectionId) => setPartProps({ buildDirection: id });

export function chooseMaterial(id: string) {
  remember({ material: id });
  setPartProps({ material: id });
}
export function chooseProcess(id: string) {
  remember({ process: id });
  setPartProps({ process: id });
}

let seq = 0;

export function clearFocus() {
  focusedId.value = null;
  viewport()?.setReviewFocus(null);
}

export function focusFinding(f: Finding | null) {
  if (!f || focusedId.value === f.id) return clearFocus();
  focusedId.value = f.id;
  const a = anchorOf(f, reviewFeatures.value, reviewFaceIdsAreDisplay.value);
  viewport()?.setReviewFocus(a);
}

export function openReview() {
  reviewOpen.value = true;
  void checkClaude();
}

export function closeReview() {
  reviewOpen.value = false;
  seq++;
  clearFocus();
}

async function checkClaude() {
  try {
    const r = await fetch("/api/status");
    claudeConfigured.value = r.ok ? !!((await r.json()) as { configured?: boolean }).configured : false;
  } catch {
    claudeConfigured.value = false;
  }
}

/** Measure the solid, then apply the rules for the chosen material and process. */
export async function runReview() {
  const mine = ++seq;
  clearFocus();
  claudeFindings.value = [];
  claudeNote.value = "";
  claudeError.value = "";
  claudeRan.value = false;
  const done = (phase: ReviewPhase, message = "") => {
    if (mine !== seq) return;
    reviewPhase.value = phase;
    reviewMessage.value = message;
    if (phase !== "ready") {
      reviewFeatures.value = null;
      autoFindings.value = [];
    }
  };
  if (asm.value) return done("nosolid", "Open a part to review it. Assemblies are not reviewed yet.");
  if (kernelPhase.value === "failed") return done("error", kernelError.value || "The CAD kernel failed, so the part could not be measured.");
  if (kernelPhase.value === "loading" || !bodyInfo.value) {
    if (kernelPhase.value === "loading") {
      reviewPhase.value = "measuring";
      return;
    }
    const bad = doc.value.features.find((f) => evalStatus.value[f.id] && !evalStatus.value[f.id].ok);
    if (bad) return done("error", `${bad.name ?? bad.id} did not build: ${(evalStatus.value[bad.id] as { error: string }).error}`);
    return done("nosolid", "There is no solid to review yet. Build or import a part first.");
  }
  reviewPhase.value = "measuring";
  try {
    const { material, process } = chosen();
    const settings = analysisSettings(process);
    const r = await kernel.analyze(settings);
    if (mine !== seq) return;
    reviewFeatures.value = r.features;
    reviewFaceIdsAreDisplay.value = r.displayFaceIds;
    autoFindings.value = material && process ? reviewPart(r.features, { material, process, ...settings }) : [];
    reviewPhase.value = "ready";
    reviewMessage.value = "";
  } catch (e) {
    done("error", e instanceof Error ? e.message : "The part could not be measured.");
  }
}
