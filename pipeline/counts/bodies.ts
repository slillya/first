// Bodies rebuilt from stored raw files, for the shape-class rule (package 99 part B, 2.3) and the card (4.2).
// Nothing here fetches anything: bytes come from the data folder only, and a file whose bytes are not there gives no body.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { bodyOfMesh, type Body } from "../../src/identity";
import { parseSTL } from "../../src/review/mesh/segment";
import { parseRepoUrl } from "../collect/github";
import { safeJoin } from "../collect/store";
import type { ManifestEntry } from "../collect/types";
import { openCascadeStepLoader } from "../ingest/analysis";
import { CLONE_DIR } from "../ingest/util";

export type FileFormat = "step" | "stl";
/** A file of the counts tables: enough to find its bytes and read them. */
export interface FileRef { fileId?: number; sha256: string; format: FileFormat }
/** The body of a file, or null when its bytes are not available or it has no body. Never throws for a bad file. */
export type BodyLoader = (file: FileRef, ownBytes?: Uint8Array) => Promise<Body | null>;

let kernel: Promise<unknown> | null = null;
/** Start the STEP kernel in this process, once. */
export function ensureKernel(): Promise<unknown> {
  return (kernel ??= openCascadeStepLoader());
}

/** Body of a file's bytes: an exact solid for STEP, the triangles for STL. null when the file has no body (open, empty, unreadable). */
export async function bodyOfBytes(format: FileFormat, bytes: Uint8Array): Promise<Body | null> {
  try {
    if (format === "stl") {
      const { positions, indices } = parseSTL(bytes);
      return indices.length ? bodyOfMesh({ positions, indices }) : null;
    }
    await ensureKernel();
    const { importAsset } = await import("../../src/kernel/importer");
    const { bodyOfSolid } = await import("../../src/identity/solid");
    const shape = await importAsset("step", new Uint8Array(bytes).buffer);
    return bodyOfSolid(shape);
  } catch {
    return null;
  }
}

/** The loader the pipeline uses: bytes from `bytesOf` (or the file's own bytes when given), then bodyOfBytes. */
export function bodyLoader(bytesOf: (file: FileRef) => Promise<Uint8Array | null>): BodyLoader {
  return async (file, own) => {
    const bytes = own ?? (await bytesOf(file));
    return bytes ? bodyOfBytes(file.format, bytes) : null;
  };
}

const sha256 = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

/**
 * Finds the stored bytes of a file by its content hash. Two places are known: a downloaded model (manifest entry whose
 * path is under models/) and a file of a clone (the holding's address is "<repository>#<path in the working tree>").
 * The bytes found are checked against the hash, so a clone that has moved on gives nothing rather than another file.
 */
export function rawResolver(root: string, manifest: readonly ManifestEntry[], holdingAddresses: (fileId: number | undefined, sha256: string) => Promise<string[]>): (file: FileRef) => Promise<Uint8Array | null> {
  const byHash = new Map<string, string>();
  for (const e of manifest) if (e.sha256 && e.path.startsWith("models/") && !byHash.has(e.sha256)) byHash.set(e.sha256, e.path);
  return async (file) => {
    const tries: string[] = [];
    const known = byHash.get(file.sha256);
    if (known) tries.push(known);
    for (const addr of await holdingAddresses(file.fileId, file.sha256)) {
      const [url, rel] = addr.split("#");
      const r = parseRepoUrl(url ?? "");
      if (!r || !rel) continue;
      tries.push(path.posix.join(CLONE_DIR, `${r.owner}__${r.repo}`, rel));
    }
    for (const rel of tries) {
      try {
        const bytes = await readFile(await safeJoin(root, rel));
        if (sha256(bytes) === file.sha256) return bytes;
      } catch {
        /* not there, or outside the data folder: try the next place */
      }
    }
    return null;
  };
}
