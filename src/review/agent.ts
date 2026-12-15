// The Claude half of a review: one turn through the shared request loop, with
// the review tools running here in the browser against what the panel shows.
import type Anthropic from "@anthropic-ai/sdk";
import { aiBusy, beginTurn, endTurn, runLoop } from "../ai/agent";
import { doc } from "../model/store";
import { viewport } from "../view/Viewport";
import { featuresPayload, runReviewTool, type ReviewToolContext } from "./runner";
import { autoFindings, chosen, claudeError, claudeFindings, claudeNote, claudeRan, reviewFeatures, reviewPhase } from "./state";

export const claudeBusy = aiBusy;

function context(): ReviewToolContext {
  const { material, process } = chosen();
  return {
    features: reviewFeatures.value,
    material,
    process,
    useCase: doc.value.useCase ?? "",
    findings: autoFindings.value,
    addFindings(f) {
      const base = claudeFindings.value.length;
      claudeFindings.value = [...claudeFindings.value, ...f.map((x, i) => ({ ...x, id: `claude:${base + i + 1}` }))];
    },
  };
}

export async function askClaude() {
  if (aiBusy.value || reviewPhase.value !== "ready") return;
  const ctx = context();
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  const shot = viewport()?.snapshot();
  if (shot?.data) {
    content.push({ type: "image", source: { type: "base64", media_type: shot.mediaType, data: shot.data } });
    content.push({ type: "text", text: "Screenshot of the user's current view of the part." });
  }
  content.push({
    type: "text",
    text: `<review>\n${JSON.stringify(featuresPayload(ctx))}\n</review>\nReview this part. The material, process, use case, measured features and automatic findings are above; get_features returns the same.`,
  });
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content }];
  claudeError.value = "";
  const ctrl = beginTurn();
  try {
    const r = await runLoop(messages, ctrl.signal, { mode: "review", runTool: async (n, i) => runReviewTool(n, i, ctx), labels: ["Checking…", "Reviewing…"] });
    if (r.failed) claudeError.value = r.reply;
    else claudeNote.value = r.reply || (claudeFindings.value.length ? "" : "Nothing to add to the automatic review.");
    claudeRan.value = true;
  } catch (e) {
    if (ctrl.signal.aborted) claudeError.value = "Stopped.";
    else if (e instanceof TypeError) claudeError.value = "Couldn't reach the server. Check your connection.";
    else claudeError.value = e instanceof Error ? e.message : "Something went wrong talking to Claude.";
  } finally {
    endTurn();
  }
}
