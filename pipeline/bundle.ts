// Pack the knowledge database for fast reading and measure it.
//   npm run bundle -- [--data <dir>] [--keep-float] [--ann-threshold N] [--synthetic N]
// Also: --dim N (synthetic vector dimension), --seed N, --ncentroids N, --no-measure.
import { buildBundle, type BundleReport } from "../knowledge/bundle/build";
import { dataPaths, intFlag, parseFlags, strFlag } from "../knowledge/bundle/paths";
import { createSyntheticDatabase } from "../knowledge/bundle/synthetic";
import { mkdirSync } from "node:fs";

const mb = (b: number) => (b / 1048576).toFixed(1) + " MB";

export function formatReport(r: BundleReport): string {
  const lines: string[] = [];
  lines.push("rows");
  for (const [t, n] of Object.entries(r.rows)) lines.push(`  ${t.padEnd(18)}${String(n).padStart(10)}`);
  lines.push("files");
  lines.push(`  ${"dezeigner.sqlite".padEnd(18)}${mb(r.files.sqliteBytes).padStart(10)}`);
  lines.push(`  ${"dezeigner.vec".padEnd(18)}${mb(r.files.vecBytes).padStart(10)}${r.ann.built ? `   inverted-file index, ${r.ann.centroids} lists, nprobe ${r.ann.nprobe ?? "-"}` : "   flat"}`);
  if (r.vectors.count) lines.push(`vectors  ${r.vectors.count} x ${r.vectors.dimension} int8, model ${r.vectors.model}${r.vectors.keptFloat ? ", float blobs kept" : ""}`);
  if (r.timings) {
    const t = r.timings;
    lines.push("timings (median / p95, ms)");
    const row = (name: string, x: { n: number; medianMs: number; p95Ms: number } | null) =>
      lines.push(`  ${name.padEnd(26)}${x ? `${String(x.medianMs).padStart(9)} /${String(x.p95Ms).padStart(9)}   n=${x.n}` : "        not measured"}`);
    row("open (fresh handle)", t.openCold);
    row("rule lookup", t.ruleLookup);
    row("statistics lookup", t.statsLookup);
    row("full-text search", t.fullText);
    row("vector, first use", t.vectorFirstLoad);
    row("vector, brute force", t.vectorBruteForce);
    row("vector, inverted file", t.vectorIvf);
    row("hybrid search", t.hybrid);
    if (t.ivfRecallAt10) lines.push(`  inverted-file recall@10: ${t.ivfRecallAt10.recall} (nprobe ${t.ivfRecallAt10.nprobe}, ${t.ivfRecallAt10.queries} queries)`);
  }
  for (const n of r.notes) lines.push(`note: ${n}`);
  return lines.join("\n");
}

export async function runBundle(argv: string[], log: (s: string) => void = console.log): Promise<number> {
  try {
    const f = parseFlags(argv, ["keep-float", "no-measure"]);
    const paths = dataPaths(strFlag(f, "data"));
    mkdirSync(paths.dir, { recursive: true });
    const synthetic = intFlag(f, "synthetic");
    const seed = intFlag(f, "seed", 1)!;
    if (synthetic) {
      log(`creating a synthetic database of ${synthetic} chunks in ${paths.dir}`);
      const t0 = performance.now();
      await createSyntheticDatabase(paths.db, { chunks: synthetic, dim: intFlag(f, "dim", 384), seed, log: (s) => log(`  ${s}`) });
      log(`created in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
    const report = await buildBundle(paths.db, {
      keepFloat: f["keep-float"] === true,
      annThreshold: intFlag(f, "ann-threshold"),
      ncentroids: intFlag(f, "ncentroids"),
      seed,
      measure: f["no-measure"] !== true,
      reportPath: paths.report,
      vecPath: paths.vec,
      log: (s) => log(`  ${s}`),
    });
    log(formatReport(report));
    log(`report written to ${paths.report}`);
    return 0;
  } catch (e) {
    log(`Error: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runBundle(process.argv.slice(2)).then((code) => process.exit(code));
}
