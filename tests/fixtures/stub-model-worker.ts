// Stand-in for pipeline/ingest/model-worker.ts in the engine tests: a time-out or a kill must not depend on how
// fast the recognizer is. A binary STL whose 80-byte header starts with "STUB:HANG" gets no answer (the process
// stays idle); one starting with "STUB:BUSY" keeps the process busy in a loop for a minute. Anything else is
// analysed for real, exactly as the real worker does.
import { analyzeBytes, type EngineRequest, openCascadeStepLoader, type StepLoader } from "../../pipeline/ingest/analysis";

let kernel: Promise<StepLoader> | null = null;
const stepLoader = (): Promise<StepLoader> => (kernel ??= openCascadeStepLoader());

process.on("message", async (m: EngineRequest & { id: number }) => {
  const head = Buffer.from(new Uint8Array(m.bytes).subarray(0, 9)).toString("latin1");
  if (head === "STUB:HANG") return;
  if (head === "STUB:BUSY") {
    const end = Date.now() + 60_000;
    while (Date.now() < end);
    return;
  }
  const result = await analyzeBytes(m, stepLoader);
  process.send!({ id: m.id, result });
});
process.send!({ ready: true });
