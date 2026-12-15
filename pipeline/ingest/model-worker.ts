// Child process that analyses models, so that a model that takes too long can be killed.
// One long-lived process: the STEP kernel starts once inside it. See engine.ts.
import { analyzeBytes, type EngineRequest, openCascadeStepLoader, type StepLoader } from "./analysis";

let kernel: Promise<StepLoader> | null = null;
const stepLoader = (): Promise<StepLoader> => (kernel ??= openCascadeStepLoader());

process.on("message", async (m: EngineRequest & { id: number }) => {
  const result = await analyzeBytes(m, stepLoader);
  process.send!({ id: m.id, result });
});
process.send!({ ready: true });
