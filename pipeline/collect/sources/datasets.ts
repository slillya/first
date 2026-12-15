// datasets: research datasets (ABC, Fusion 360 Gallery, MFCAD, Thingi10K) and
// Zenodo search for open test and measurement data.
// NOT LIVE-TESTED. Every dataset is opt-in by name (--only abc,thingi10k) and
// needs --accept-license, because several are research or non-commercial only.
// Entries in seeds/datasets.json carry a "dataset" id; the connector fetches
// the entries of the chosen datasets. Large archives need --max-mb. Zenodo
// seeds (kind "zenodo-search") use the Zenodo REST API as remembered from
// general knowledge (GET /api/records?q=...); not run against the live service.
import type { CollectContext, Connector } from "../types";

export const DATASET_POSITIONS: Record<string, string> = {
  abc: "ABC dataset: models come from Onshape public documents; research use, check the dataset terms on its site before any other use",
  fusion360: "Fusion 360 Gallery: Autodesk research dataset, non-commercial research terms; do not use commercially without checking",
  mfcad: "MFCAD: academic dataset for machining-feature recognition; check the repository's stated terms before use",
  thingi10k: "Thingi10K: models keep their individual Thingiverse licenses (mixed, some non-commercial); per-model license is in the dataset metadata",
  zenodo: "Zenodo: each record carries its own license; only records with an open license are downloaded",
};

export interface ZenodoFile {
  name: string;
  url: string;
  size: number;
}

export function parseZenodoSearch(json: unknown): Array<{ id: string; title: string; license: string; files: ZenodoFile[] }> {
  const hits = (json as { hits?: { hits?: any[] } } | null)?.hits?.hits;
  if (!Array.isArray(hits)) return [];
  return hits.map((h) => ({
    id: String(h.id),
    title: String(h.metadata?.title ?? h.title ?? ""),
    license: String(h.metadata?.license?.id ?? ""),
    files: (Array.isArray(h.files) ? h.files : [])
      .map((f: any) => ({ name: String(f.key ?? f.filename ?? ""), url: String(f.links?.self ?? ""), size: Number(f.size ?? 0) }))
      .filter((f: ZenodoFile) => f.url),
  }));
}

const OPEN_ZENODO = /^(cc0|cc-by|cc-by-sa|cc-by-4\.0|cc-by-sa-4\.0|mit|apache|bsd|odc|pddl|cc-zero)/i;

export function createDatasets(cfg: { zenodoBase?: string } = {}): Connector {
  const zenodo = cfg.zenodoBase ?? "https://zenodo.org";
  return {
    id: "datasets",
    description: "Research datasets (ABC, Fusion 360 Gallery, MFCAD, Thingi10K) and Zenodo search; opt-in by name",
    standsInFor: "Model corpus; inspection and test results",
    licensePosition: "Per dataset; several are research or non-commercial only, so each is opt-in and needs --accept-license",
    liveTested: false,
    optIn: true,
    async collect(ctx: CollectContext) {
      const onlyOpt = ctx.options.only;
      const only = typeof onlyOpt === "string" ? onlyOpt.split(",").map((s) => s.trim()).filter(Boolean) : [];
      if (!only.length) {
        ctx.log.info("datasets are opt-in. Choose with --only <name[,name]>:");
        for (const [k, v] of Object.entries(DATASET_POSITIONS)) ctx.log.info(`  ${k}: ${v}`);
        return;
      }
      const unknown = only.filter((o) => !(o in DATASET_POSITIONS));
      if (unknown.length) {
        ctx.log.error(`unknown dataset(s): ${unknown.join(", ")}. Known: ${Object.keys(DATASET_POSITIONS).join(", ")}`);
        return;
      }
      for (const name of only) ctx.log.info(`license position for ${name}: ${DATASET_POSITIONS[name]}`);
      if (!ctx.options["accept-license"] && !ctx.dryRun) {
        ctx.log.error("not downloading: pass --accept-license to confirm you have read the license positions above");
        return;
      }
      const maxMb = Number(ctx.options["max-mb"] ?? 50);
      const maxBytes = maxMb * 1024 * 1024;
      for (const name of only) {
        const seeds = ctx.seeds.filter((s) => s.dataset === name);
        if (!seeds.length) ctx.log.warn(`no seeds for dataset ${name} in seeds/datasets.json`);
        for (const seed of seeds) {
          const licenseNote = `${seed.licenseNote ?? seed.note ?? ""} | ${DATASET_POSITIONS[name]}`.replace(/^ \| /, "");
          if (seed.kind === "zenodo-search" && seed.query) {
            const url = `${zenodo}/api/records?q=${encodeURIComponent(seed.query)}&type=dataset&size=${Math.min(ctx.remaining(), 5)}`;
            const out = await ctx.fetch(url, { license: seed.license, licenseNote, accept: "application/json", title: seed.title, meta: { kind: "zenodo-search", dataset: name, query: seed.query } });
            if (!out.body) continue;
            let recs: ReturnType<typeof parseZenodoSearch>;
            try {
              recs = parseZenodoSearch(JSON.parse(out.body.toString("utf8")));
            } catch {
              ctx.log.warn(`not JSON: ${url}`);
              continue;
            }
            for (const rec of recs) {
              if (!OPEN_ZENODO.test(rec.license)) {
                ctx.log.info(`skip zenodo ${rec.id}: license "${rec.license || "unknown"}" is not open`);
                continue;
              }
              for (const f of rec.files.filter((x) => x.size <= maxBytes).slice(0, 3)) {
                await ctx.fetch(f.url, { license: rec.license, licenseNote: `Zenodo record ${rec.id}`, title: `${rec.title} / ${f.name}`, maxBytes, meta: { kind: "zenodo-file", dataset: name, record: rec.id } });
              }
            }
            continue;
          }
          await ctx.fetch(seed.url, { license: seed.license, licenseNote, title: seed.title, maxBytes, meta: { kind: "dataset", dataset: name, verified: seed.verified } });
          if (ctx.remaining() === 0 && !ctx.dryRun) return;
        }
      }
    },
  };
}

export const datasets = createDatasets();
