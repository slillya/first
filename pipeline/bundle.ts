// Pack the knowledge database for fast reading and measure it.
//   npm run bundle -- [--data <dir>] [--keep-float] [--ann-threshold N] [--synthetic N --data <dir> [--overwrite]]
//   npm run bundle -- [--data <dir>] --verify      check the vector file against the hash recorded at build time
// The seen-before counts are built first when files have been counted (pipeline/counts); --no-counts leaves that step out.
// Also: --dim N (synthetic vector dimension), --seed N, --ncentroids N, --no-measure.
import { buildBundle, type BundleReport } from "../knowledge/bundle/build";
import { dataPaths, intFlag, parseFlags, strFlag } from "../knowledge/bundle/paths";
import { createSyntheticDatabase } from "../knowledge/bundle/synthetic";
import { existsSync, mkdirSync } from "node:fs";
import { openBundle } from "../knowledge/bundle/reader";
import { runCountsStep } from "./counts/run";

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
      lines.push(`  ${name.padEnd(32)}${x ? `${String(x.medianMs).padStart(9)} /${String(x.p95Ms).padStart(9)}   n=${x.n}` : "        not measured"}`);
    row("open (new handle, warm cache)", t.openFreshHandleWarmFileCache);
    row("rule lookup", t.ruleLookup);
    row("statistics lookup", t.statsLookup);
    row("full-text search", t.fullText);
    row("vector, first use", t.vectorFirstLoad);
    row("vector, brute force", t.vectorBruteForce);
    row("vector, inverted file", t.vectorIvf);
    row("hybrid search", t.hybrid);
    if (t.ivfRecallAt10HeldOutQueries) lines.push(`  inverted-file recall@10, held-out queries: ${t.ivfRecallAt10HeldOutQueries.recall} (nprobe ${t.ivfRecallAt10HeldOutQueries.nprobe}, ${t.ivfRecallAt10HeldOutQueries.queries} queries)`);
  }
  for (const n of r.notes) lines.push(`note: ${n}`);
  return lines.join("\n");
}

export async function runBundle(argv: string[], log: (s: string) => void = console.log): Promise<number> {
  try {
    const f = parseFlags(argv, ["keep-float", "no-measure", "overwrite", "verify", "no-counts"]);
    const paths = dataPaths(strFlag(f, "data"));
    if (f.verify === true) {
      const b = openBundle(paths.db);
      try {
        const v = b.verify();
        log(v.ok ? `ok: ${paths.vec} matches the hash recorded when it was built` : `FAILED: ${v.reason}`);
        return v.ok ? 0 : 1;
      } finally {
        b.close();
      }
    }
    const synthetic = intFlag(f, "synthetic");
    if (synthetic) {
      if (!strFlag(f, "data")) throw new Error("--synthetic needs an explicit --data <dir>, so that it can never replace the default database");
      if (existsSync(paths.db) && f.overwrite !== true) throw new Error(`${paths.db} already exists; pass --overwrite to replace it with synthetic data`);
    }
    mkdirSync(paths.dir, { recursive: true });
    const seed = intFlag(f, "seed", 1)!;
    if (synthetic) {
      log(`creating a synthetic database of ${synthetic} chunks in ${paths.dir}`);
      const t0 = performance.now();
      await createSyntheticDatabase(paths.db, { chunks: synthetic, dim: intFlag(f, "dim", 384), seed, overwrite: f.overwrite === true, log: (s) => log(`  ${s}`) });
      log(`created in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    }
    if (f["no-counts"] !== true) await runCountsStep(paths.dir, paths.db, (s) => log(`  ${s}`));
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
