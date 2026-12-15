// Fixtures for the tests of the seen-before counts wiring: files that are boxes (closed meshes, so they have real shape keys and
// bodies without the STEP kernel), with the holes the test says they have. Nothing here touches the network or real data.
import { createHash } from "node:crypto";
import { bodyOfMesh, shapeKeyOfMesh } from "../../src/identity";
import { unitSystemEvidence } from "../../src/standards";
import type { KnowledgeStore } from "../../knowledge/store";
import { openBundleStore } from "../ingest/db";
import type { BodyLoader, FileFormat } from "./bodies";
import { type CountsFile, type Holding, recordCounts } from "./ingest";

/** An empty in-memory database with every table of the collected data and of the counts. */
export const openMemoryDb = (): Promise<KnowledgeStore> => openBundleStore(":memory:");

/** Binary STL bytes of a box with the given sizes. `tag` goes into the 80-byte header: it changes the file's hash and nothing else. */
export function boxStl(a: number, b: number, c: number, tag = ""): Uint8Array {
  const v = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => [x * a, y * b, z * c])));
  const q = (i: number, j: number, k: number, l: number) => [[i, j, k], [i, k, l]];
  const faces = [q(0, 2, 3, 1), q(4, 5, 7, 6), q(0, 1, 5, 4), q(2, 6, 7, 3), q(0, 4, 6, 2), q(1, 3, 7, 5)].flat();
  const buf = new Uint8Array(84 + 50 * faces.length);
  const dv = new DataView(buf.buffer);
  buf.set(new TextEncoder().encode(tag).subarray(0, 80), 0);
  dv.setUint32(80, faces.length, true);
  faces.forEach((f, i) => {
    const o = 84 + 50 * i;
    const [p, r, s] = f.map((k) => v[k]);
    const n = [(r[1] - p[1]) * (s[2] - p[2]) - (r[2] - p[2]) * (s[1] - p[1]), (r[2] - p[2]) * (s[0] - p[0]) - (r[0] - p[0]) * (s[2] - p[2]), (r[0] - p[0]) * (s[1] - p[1]) - (r[1] - p[1]) * (s[0] - p[0])];
    const len = Math.hypot(...n) || 1;
    [...n.map((x) => x / len), ...p, ...r, ...s].forEach((x, j) => dv.setFloat32(o + 4 * j, x, true));
  });
  return buf;
}

export const sha256Of = (b: Uint8Array | string): string => createHash("sha256").update(b).digest("hex");

export interface FakeSpec {
  /** Box sizes: two files with the same sizes are the same part. */
  box: [number, number, number];
  /** Header text: files with the same box and different tags are the same part with different hashes. */
  tag?: string;
  /** Hole diameters in mm. A hole is through unless it has a depth. */
  holes?: (number | { d: number; depth: number })[];
  /** The dimensions the unit system is judged from. */
  dims?: number[];
  format?: FileFormat;
  /** A family hash to give the key (designs whose files share it are one design). */
  family?: string;
}

/** The counts input of a fake file and its bytes. */
export function fakeFile(spec: FakeSpec): { file: CountsFile; bytes: Uint8Array } {
  const bytes = boxStl(...spec.box, spec.tag ?? "");
  const key = shapeKeyOfMesh({ positions: stlPositions(bytes), indices: undefined });
  const holes = (spec.holes ?? []).map((h) => (typeof h === "number" ? { diameter: h, depth: 10, through: true } : { diameter: h.d, depth: h.depth, through: false }));
  const dims = spec.dims ?? [...spec.box];
  return { bytes, file: { sha256: sha256Of(bytes), format: spec.format ?? "step", ok: true, holes, dims, shapeKey: spec.family ? { ...key, family: spec.family } : key, bytes } };
}

function stlPositions(bytes: Uint8Array): Float32Array {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(80, true);
  const out = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) for (let j = 0; j < 9; j++) out[9 * i + j] = dv.getFloat32(84 + 50 * i + 12 + 4 * j, true);
  return out;
}

/** A body loader over bytes held in memory (by hash): the files of a test are STL boxes whatever their format column says. */
export function memoryBodies(store: Map<string, Uint8Array>): BodyLoader {
  return async (f, own) => {
    const bytes = own ?? store.get(f.sha256);
    if (!bytes) return null;
    return bodyOfMesh({ positions: stlPositions(bytes) });
  };
}

export const holding = (origin: string, extra: Partial<Holding> = {}): Holding => ({
  origin, originKind: "author", source: "test", route: "browse", itemUrl: `https://example.test/${origin}`, sourceClass: "unknown", process: "unknown", domain: "unknown", ...extra,
});

/** Write one fake file under a holding, with the shape classes of the memory bodies. Returns the file id. */
export async function addFake(kb: KnowledgeStore, bodies: Map<string, Uint8Array>, spec: FakeSpec, h: Holding): Promise<number> {
  const { file, bytes } = fakeFile(spec);
  bodies.set(file.sha256, bytes);
  const r = await recordCounts(kb.db, file, h, { bodyOf: memoryBodies(bodies) });
  return r.fileId;
}

/** The unit system the evidence gives a part with these dimensions (what the tables will say). */
export const pInchOf = (dims: number[]): number => unitSystemEvidence(dims);
