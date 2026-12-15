// Writes the golden dump: npx tsx tests/fixtures/recognize-golden/generate.ts [name-filter]
// The files in this folder were written by the recognizer before the package-101 speed work, and the golden
// test holds the present code to them. Rerun only on purpose, and say why in the commit. Rewritten since, on
// purpose: the six gen-a-mechanical entries, whose snap arm on the 3 mm plate is now found as a cantilever
// (it was a rib and a thin wall); gen-c-triangles-*, whose lone facets are no longer voids (and, since the mesh gate, are refused as not closed, the refusal describing what is open after healing); and rotated-arm.brep,
// where a two-triangle open shell (volume -0.000) was taken for a void and its faces left out of the undercuts;
// perforated-plate-14.brep.fine, whose four triangles thinner than the healing limit are now repaired (RC14).
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { initKernel } from "../parts";
import { runCase } from "./canonical";
import { goldenCases } from "./models";

const dir = dirname(fileURLToPath(import.meta.url));
const filter = process.argv[2];

await initKernel();
for (const c of goldenCases()) {
  if (filter && !c.name.includes(filter)) continue;
  const t0 = performance.now();
  const rec = await runCase(c);
  const ms = performance.now() - t0;
  writeFileSync(join(dir, `${c.name}.json`), JSON.stringify(rec, null, 1) + "\n");
  const n = rec.part ? (rec.part as { features: unknown[] }).features.length : 0;
  console.log(`${c.name.padEnd(44)} ${String(rec.triangles).padStart(7)} tris ${String(n).padStart(4)} features ${ms.toFixed(0).padStart(7)} ms`);
}
