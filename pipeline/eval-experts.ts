// npm run eval:experts -- [--data judgements.json] [--seed 42] [--parts 400] [--noise 0.05] [--held-out 0.3] [--json]
//
// Scores reviewer findings against held-out expert judgements: precision, recall and severity agreement per expert,
// with and without case-base precedent, plus pairwise agreement and every disagreement between experts.
// With no --data it runs on synthetic judgements (src/expert/synthetic.ts), which are invented, not engineering data.
//
// --data file format (JSON): { "system": SystemReview[], "reviews": ExpertReview[], "features"?: [{ partId, features: PartFeatureContext[] }] }
// (types in src/expert/types.ts and src/expert/precedent.ts).

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { evaluate, formatReport, type EvalInput } from "../src/expert/evaluate";
import { syntheticDataset } from "../src/expert/synthetic";

const { values } = parseArgs({
  options: {
    data: { type: "string" },
    seed: { type: "string", default: "42" },
    parts: { type: "string", default: "400" },
    noise: { type: "string", default: "0.05" },
    "held-out": { type: "string", default: "0.3" },
    json: { type: "boolean", default: false },
  },
});

let input: EvalInput;
let label: string;
if (values.data) {
  input = JSON.parse(readFileSync(values.data, "utf8")) as EvalInput;
  if (!Array.isArray(input.system) || !Array.isArray(input.reviews)) throw new Error(`${values.data}: expected { system: [], reviews: [] }`);
  label = values.data;
} else {
  input = syntheticDataset({ seed: Number(values.seed), parts: Number(values.parts), noise: Number(values.noise) });
  label = `synthetic judgements (seed ${values.seed}; invented experts, not engineering data)`;
}

const report = evaluate(input, { heldOutFraction: Number(values["held-out"]) });
if (values.json) console.log(JSON.stringify({ data: label, ...report }, null, 2));
else {
  console.log(`Expert agreement on ${label}\n`);
  console.log(formatReport(report));
}
