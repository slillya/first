// Seeded generator of a realistic test database: engineering sentences from a vocabulary, spread over
// licensed documents; unit vectors drawn around cluster centres so nearest-neighbour recall means
// something; observations with known distributions. Node only.
import { existsSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { openLocalStore } from "../node";
import { rng } from "./ivf";
import { ensureBundleTables, setMeta } from "./tables";

export interface SyntheticOptions {
  chunks: number;
  /** Embedding dimension. Default 384. */
  dim?: number;
  seed?: number;
  /** Number of documents. Default chunks / 40. */
  documents?: number;
  /** Number of topic clusters for vectors and word choice. Default max(8, sqrt(chunks) / 2). */
  clusters?: number;
  /** Length of the noise added to a unit cluster centre. Default 0.8: neighbours within a cluster have cosine near 0.6. */
  noise?: number;
  /** Observations to generate. Default chunks / 2. */
  observations?: number;
  /** Store embeddings as float32 blobs in chunks (what an embedder leaves behind). Default true. */
  withVectors?: boolean;
  /** Fill the chunk full-text index. Default true; false leaves it for the bundle step. */
  fts?: boolean;
  /** Name recorded as the embedding model when vectors are made. Default "synthetic-384". */
  model?: string;
  /** Replace an existing database at the path. Default false: an existing file is an error. */
  overwrite?: boolean;
  log?: (s: string) => void;
}

export interface SyntheticResult {
  chunks: number;
  documents: number;
  observations: number;
  models: number;
  dim: number;
  clusters: number;
}

/** Known distributions, for tests: feature type -> metric -> description. */
export const SYNTHETIC_OBSERVATIONS = {
  hole: { diameter: "lognormal(ln 6, 0.5)", depth: "uniform(1, 40)", through: "boolean, true with p = 0.6" },
  shaft: { diameter: "uniform(2, 30)", length: "uniform(10, 200)" },
  cantilever: { length: "normal(15, 4) above 1", thicknessRoot: "uniform(0.8, 3)", inWall: "boolean, true with p = 0.3", hookHeight: "uniform(0.2, 2), present in 60%" },
  "thin-wall": { thickness: "lognormal(ln 1.5, 0.4)", area: "exponential, mean 400" },
} as const;

const LICENSES = ["CC-BY-4.0", "CC-BY-SA-4.0", "public-domain", "CC-BY-NC-SA-4.0", "private-reference"];
const SOURCES = ["nasa-ntrs", "us-gov-handbooks", "openstax", "mit-ocw", "libretexts", "wikipedia", "stackexchange", "maker-guides", "cpsc-recalls", "open-hardware"];

const BASE_WORDS =
  "wall thickness rib boss fillet radius draft angle undercut snap cantilever hook strain stress modulus yield fatigue creep tolerance clearance interference press fit shaft hole bore thread engagement fastener screw bolt washer nut rivet weld braze solder adhesive bond gasket seal bearing bushing gear spline key keyway pin dowel spring damper flange gusset bracket housing cover lid hinge latch clip tab slot groove channel pocket chamfer countersink counterbore tap drill ream bore mill turn lathe cnc casting forging extrusion stamping bending sheet laser waterjet injection mould mold gate runner sprue vent ejector shrink warp sink void weldline anneal temper quench harden carburize nitride anodize plate passivate coating paint powder aluminium steel stainless titanium brass bronze copper nylon abs polycarbonate acetal polypropylene pla petg resin filament layer infill support overhang bridge bed nozzle orientation anisotropy density mass inertia torque load force moment shear tension compression buckling deflection stiffness safety factor margin vibration resonance thermal expansion conductivity corrosion galvanic wear abrasion lubrication friction roughness finish datum gdt flatness concentricity runout inspection gauge fixture jig assembly sequence access clearance serviceability".split(
    " ",
  );

function vocabulary(size: number, rand: () => number): string[] {
  const cons = "bcdfghjklmnprstvwz";
  const vow = "aeiou";
  const out = [...BASE_WORDS];
  const seen = new Set(out);
  while (out.length < size) {
    const syl = 2 + Math.floor(rand() * 3);
    let w = "";
    for (let i = 0; i < syl; i++) w += cons[Math.floor(rand() * cons.length)] + vow[Math.floor(rand() * vow.length)];
    if (rand() < 0.4) w += cons[Math.floor(rand() * cons.length)];
    if (!seen.has(w)) {
      seen.add(w);
      out.push(w);
    }
  }
  return out;
}

function gaussian(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

function centres(dim: number, clusters: number, seed: number): Float32Array {
  const rand = rng(seed ^ 0x51ed);
  const c = new Float32Array(clusters * dim);
  for (let k = 0; k < clusters; k++) {
    let n2 = 0;
    for (let d = 0; d < dim; d++) {
      const g = gaussian(rand);
      c[k * dim + d] = g;
      n2 += g * g;
    }
    const inv = 1 / Math.sqrt(n2);
    for (let d = 0; d < dim; d++) c[k * dim + d] *= inv;
  }
  return c;
}

function vectorAround(c: Float32Array, k: number, dim: number, noise: number, rand: () => number): Float32Array {
  const v = new Float32Array(dim);
  let n2 = 0;
  const s = noise / Math.sqrt(dim);
  for (let d = 0; d < dim; d++) {
    v[d] = c[k * dim + d] + gaussian(rand) * s;
    n2 += v[d] * v[d];
  }
  const inv = 1 / Math.sqrt(n2);
  for (let d = 0; d < dim; d++) v[d] *= inv;
  return v;
}

/** Query vectors drawn from the same clusters as a synthetic database made with the same dim, seed, clusters and noise. */
export function syntheticQueryVectors(n: number, o: { dim?: number; seed?: number; clusters: number; noise?: number }): Float32Array[] {
  const dim = o.dim ?? 384;
  const seed = o.seed ?? 1;
  const c = centres(dim, o.clusters, seed);
  const rand = rng(seed ^ 0x7777);
  return Array.from({ length: n }, () => vectorAround(c, Math.floor(rand() * o.clusters), dim, o.noise ?? 0.8, rand));
}

export function syntheticClusters(chunks: number): number {
  return Math.max(8, Math.round(Math.sqrt(chunks) / 2));
}

export async function createSyntheticDatabase(dbPath: string, o: SyntheticOptions): Promise<SyntheticResult> {
  const N = o.chunks;
  const dim = o.dim ?? 384;
  const seed = o.seed ?? 1;
  const noise = o.noise ?? 0.8;
  const clusters = o.clusters ?? syntheticClusters(N);
  const docs = Math.max(1, o.documents ?? Math.ceil(N / 40));
  const log = o.log ?? (() => {});
  if (existsSync(dbPath) && !o.overwrite) throw new Error(`${dbPath} already exists; pass overwrite to replace it`);
  for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(dbPath + suffix, { force: true });
  const store = await openLocalStore(dbPath, { seed: true });
  await store.db.close();

  const rand = rng(seed);
  const vocab = vocabulary(20000, rng(seed ^ 0x1234));
  const topics: string[][] = Array.from({ length: clusters }, (_, k) => {
    const r = rng(seed * 7919 + k);
    return Array.from({ length: 14 }, () => vocab[Math.floor(r() * 600)]);
  });
  const cen = o.withVectors === false ? null : centres(dim, clusters, seed);
  const word = (k: number) => (rand() < 0.5 ? topics[k][Math.floor(rand() * 14)] : vocab[Math.floor(vocab.length * rand() ** 3)]);
  const sentence = (k: number) => {
    const n = 10 + Math.floor(rand() * 13);
    const w: string[] = [];
    for (let i = 0; i < n; i++) w.push(word(k));
    return w[0][0].toUpperCase() + w[0].slice(1) + " " + w.slice(1).join(" ") + ".";
  };

  const db = new DatabaseSync(dbPath);
  try {
    const insSource = db.prepare("INSERT OR IGNORE INTO sources (id, title, publisher, year, url, license) VALUES (?, ?, ?, ?, ?, ?)");
    SOURCES.forEach((s, i) => insSource.run(s, `Synthetic source ${s}`, "Synthetic", 2000 + i, `https://example.org/${s}`, LICENSES[i % LICENSES.length]));
    const insDoc = db.prepare("INSERT INTO documents (id, title, uri, source_id, license, sha256) VALUES (?, ?, ?, ?, ?, ?)");
    const insChunk = db.prepare("INSERT INTO chunks (document_id, ord, text, locator, embedding) VALUES (?, ?, ?, ?, ?)");
    const insFts = db.prepare("INSERT INTO chunks_fts (rowid, text) VALUES (?, ?)");
    const docCluster: number[] = [];
    const perDoc = N / docs;
    let chunkNo = 0;
    db.exec("BEGIN");
    for (let d = 0; d < docs; d++) {
      const k = Math.floor(rand() * clusters);
      docCluster.push(k);
      const si = Math.floor(rand() * SOURCES.length);
      insDoc.run(`doc-${d}`, `${topics[k][0]} ${topics[k][1]} handbook, part ${d}`, `https://example.org/${SOURCES[si]}/doc-${d}`, SOURCES[si], LICENSES[si % LICENSES.length], null);
      const end = d === docs - 1 ? N : Math.round((d + 1) * perDoc);
      for (let ord = 0; chunkNo < end; ord++, chunkNo++) {
        const ck = rand() < 0.7 ? k : Math.floor(rand() * clusters);
        const text = sentence(ck) + (rand() < 0.5 ? " " + sentence(ck) : "");
        const emb = cen ? new Uint8Array(vectorAround(cen, ck, dim, noise, rand).buffer) : null;
        const r = insChunk.run(`doc-${d}`, ord, text, `p.${1 + (ord >> 2)}`, emb);
        if (o.fts !== false) insFts.run(Number(r.lastInsertRowid), text);
        if (chunkNo % 5000 === 4999) {
          db.exec("COMMIT");
          db.exec("BEGIN");
          log(`chunks ${chunkNo + 1}/${N}`);
        }
      }
    }
    db.exec("COMMIT");
    if (cen) {
      ensureBundleTables(db);
      setMeta(db, "embedding_model", o.model ?? `synthetic-${dim}`);
      setMeta(db, "dimension", dim);
    }

    // Corpus: models and observations with known distributions.
    const nObs = o.observations ?? Math.floor(N / 2);
    const nModels = Math.max(1, Math.ceil(nObs / 6));
    const insModel = db.prepare("INSERT INTO models (id, source, uri, title, license, format, triangles) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const insObs = db.prepare("INSERT INTO observations (model_id, feature_type, metrics) VALUES (?, ?, ?)");
    const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
    const uni = (a: number, b: number) => a + (b - a) * rand();
    const logn = (mu: number, sd: number) => Math.exp(mu + sd * gaussian(rand));
    db.exec("BEGIN");
    for (let m = 0; m < nModels; m++) insModel.run(`model-${m}`, SOURCES[m % SOURCES.length], `https://example.org/models/${m}`, `Model ${m}`, LICENSES[m % LICENSES.length], "stl", 2000 + Math.floor(rand() * 90000));
    for (let i = 0; i < nObs; i++) {
      const t = rand();
      let type: string;
      let metrics: Record<string, number | boolean | null>;
      if (t < 0.4) {
        type = "hole";
        metrics = { diameter: r4(logn(Math.log(6), 0.5)), depth: r4(uni(1, 40)), through: rand() < 0.6 };
      } else if (t < 0.6) {
        type = "shaft";
        metrics = { diameter: r4(uni(2, 30)), length: r4(uni(10, 200)) };
      } else if (t < 0.8) {
        type = "cantilever";
        metrics = { length: r4(Math.max(1, 15 + 4 * gaussian(rand))), thicknessRoot: r4(uni(0.8, 3)), inWall: rand() < 0.3, rootRadius: rand() < 0.75 ? r4(uni(0.1, 1.5)) : null };
        if (rand() < 0.6) metrics.hookHeight = r4(uni(0.2, 2));
      } else {
        type = "thin-wall";
        metrics = { thickness: r4(logn(Math.log(1.5), 0.4)), area: r4(-400 * Math.log(Math.max(rand(), 1e-12))) };
      }
      insObs.run(`model-${Math.floor(rand() * nModels)}`, type, JSON.stringify(metrics));
      if (i % 20000 === 19999) {
        db.exec("COMMIT");
        db.exec("BEGIN");
      }
    }
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  return { chunks: N, documents: docs, observations: o.observations ?? Math.floor(N / 2), models: Math.max(1, Math.ceil((o.observations ?? Math.floor(N / 2)) / 6)), dim, clusters };
}
