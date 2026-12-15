// Content-addressed raw store and append-only manifest.
//   <root>/raw/<source>/<sha256>.<ext>
//   <root>/models/<sha256>.<ext>
//   <root>/manifest.jsonl
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { SUCCESS, type ManifestEntry } from "./types";

export function dataRoot(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.DEZEIGNER_DATA || "./data");
}

const EXT_BY_TYPE: Record<string, string> = {
  "text/html": "html",
  "application/xhtml+xml": "html",
  "application/json": "json",
  "text/plain": "txt",
  "text/csv": "csv",
  "text/xml": "xml",
  "application/xml": "xml",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "model/stl": "stl",
  "model/step": "step",
  "application/sla": "stl",
  "model/obj": "obj",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/svg+xml": "svg",
};

export function extFor(contentType: string, url: string): string {
  const fromType = EXT_BY_TYPE[contentType.toLowerCase()];
  let fromUrl = "";
  try {
    const m = /\.([a-z0-9]{1,6})$/i.exec(new URL(url).pathname);
    if (m) fromUrl = m[1].toLowerCase();
  } catch {
    /* ignore */
  }
  // A recognisable file extension in the URL is more specific than a generic type.
  if (fromUrl && (!fromType || contentType === "application/octet-stream" || contentType === "text/plain")) return fromUrl;
  if (fromType) return fromType;
  if (contentType.endsWith("+json")) return "json";
  return fromUrl || "bin";
}

/**
 * Resolve a manifest path against the data root and return its real path. Refuses an empty or absolute
 * path, a NUL, and anything that ends outside the root once symbolic links are followed. Throws with the reason.
 * The file must exist (the real path of a missing file cannot be taken).
 */
export async function safeJoin(root: string, rel: string): Promise<string> {
  if (typeof rel !== "string" || !rel) throw new Error("the manifest entry has no path");
  if (rel.includes("\0") || path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) throw new Error(`refused path "${rel.slice(0, 80)}": not relative to the data folder`);
  const realRoot = await fs.realpath(root);
  let real: string;
  try {
    real = await fs.realpath(path.resolve(realRoot, rel));
  } catch {
    throw new Error(`the raw file ${rel} is missing`);
  }
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) throw new Error(`refused path "${rel.slice(0, 80)}": it leaves the data folder`);
  return real;
}

export function sha256Hex(b: Buffer | string): string {
  return createHash("sha256").update(b).digest("hex");
}

function safeSource(s: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(s)) throw new Error(`bad source id: ${s}`);
  return s;
}

export interface SaveInput {
  source: string;
  url: string;
  body: Buffer;
  contentType: string;
  license: string;
  licenseNote?: string;
  robots: ManifestEntry["robots"];
  status: number;
  title?: string;
  meta?: Record<string, unknown>;
  kind?: "raw" | "model";
}

export class Store {
  readonly manifestPath: string;
  private index: Map<string, ManifestEntry> | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(public readonly root: string) {
    this.manifestPath = path.join(root, "manifest.jsonl");
  }

  private key(source: string, url: string): string {
    return `${source}\n${url}`;
  }

  /** Read every manifest entry; a torn or malformed line is skipped, never fatal. */
  async readManifest(): Promise<ManifestEntry[]> {
    let text: string;
    try {
      text = await fs.readFile(this.manifestPath, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    const out: ManifestEntry[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line);
        if (o && typeof o.source === "string" && typeof o.url === "string") out.push(o as ManifestEntry);
      } catch {
        /* torn line from an interrupted write */
      }
    }
    return out;
  }

  private async load(): Promise<Map<string, ManifestEntry>> {
    if (!this.index) {
      this.index = new Map();
      for (const e of await this.readManifest()) {
        if (SUCCESS(e.status)) this.index.set(this.key(e.source, e.url), e);
      }
    }
    return this.index;
  }

  /** The manifest's success entry for this URL, if any. */
  async lookup(source: string, url: string): Promise<ManifestEntry | undefined> {
    return (await this.load()).get(this.key(source, url));
  }

  /** The stored file of an entry, or undefined when it is missing or its path leaves the data root (see safeJoin). */
  async readBody(entry: ManifestEntry): Promise<Buffer | undefined> {
    try {
      return await fs.readFile(await safeJoin(this.root, entry.path));
    } catch {
      return undefined;
    }
  }

  /** Atomic write: temp file in the target directory, then rename. */
  async writeAtomic(file: string, body: Buffer): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      await fs.writeFile(tmp, body);
      await fs.rename(tmp, file);
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
  }

  /** Append one manifest line. Appends are serialised so lines never interleave. */
  async append(entry: ManifestEntry): Promise<void> {
    const line = JSON.stringify(entry) + "\n";
    const run = async () => {
      await fs.mkdir(this.root, { recursive: true });
      let prefix = "";
      try {
        const fh = await fs.open(this.manifestPath, "r");
        try {
          const { size } = await fh.stat();
          if (size > 0) {
            const b = Buffer.alloc(1);
            await fh.read(b, 0, 1, size - 1);
            // A previous run died mid-line: start on a fresh line.
            if (b[0] !== 0x0a) prefix = "\n";
          }
        } finally {
          await fh.close();
        }
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      await fs.appendFile(this.manifestPath, prefix + line);
      if (SUCCESS(entry.status)) (await this.load()).set(this.key(entry.source, entry.url), entry);
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  /** Directory for in-flight downloads; same file system as the store so the final move is a rename. */
  get tmpDir(): string {
    return path.join(this.root, "tmp");
  }

  async hashFile(file: string): Promise<{ sha256: string; bytes: number }> {
    const h = createHash("sha256");
    let bytes = 0;
    for await (const chunk of createReadStream(file)) {
      h.update(chunk as Buffer);
      bytes += (chunk as Buffer).length;
    }
    return { sha256: h.digest("hex"), bytes };
  }

  /**
   * Move an existing file into the content-addressed store and append its manifest line.
   * The source file is consumed (renamed, or copied then removed across devices).
   */
  async saveFile(input: Omit<SaveInput, "body"> & { file: string; sha256?: string; bytes?: number }): Promise<ManifestEntry> {
    const source = safeSource(input.source);
    const { sha256: sha, bytes } = input.sha256 && input.bytes !== undefined ? { sha256: input.sha256, bytes: input.bytes } : await this.hashFile(input.file);
    const ext = extFor(input.contentType, input.url);
    const rel = input.kind === "model" ? path.posix.join("models", `${sha}.${ext}`) : path.posix.join("raw", source, `${sha}.${ext}`);
    const abs = path.join(this.root, rel);
    let exists = true;
    try {
      await fs.access(abs);
    } catch {
      exists = false;
    }
    if (exists) await fs.rm(input.file, { force: true });
    else {
      await fs.mkdir(path.dirname(abs), { recursive: true });
      try {
        await fs.rename(input.file, abs);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
        const tmp = `${abs}.${randomBytes(4).toString("hex")}.tmp`;
        await fs.copyFile(input.file, tmp);
        await fs.rename(tmp, abs);
        await fs.rm(input.file, { force: true });
      }
    }
    const entry: ManifestEntry = {
      source,
      url: input.url,
      fetchedAt: new Date().toISOString(),
      sha256: sha,
      bytes,
      contentType: input.contentType,
      path: rel,
      license: input.license,
      licenseNote: input.licenseNote ?? "",
      robots: input.robots,
      status: input.status,
      ...(input.title ? { title: input.title } : {}),
      ...(input.meta ? { meta: input.meta } : {}),
    };
    await this.append(entry);
    return entry;
  }

  /** Store the body (content-addressed) and append its manifest line. */
  async save(input: SaveInput): Promise<ManifestEntry> {
    const source = safeSource(input.source);
    const sha = sha256Hex(input.body);
    const ext = extFor(input.contentType, input.url);
    const rel = input.kind === "model" ? path.posix.join("models", `${sha}.${ext}`) : path.posix.join("raw", source, `${sha}.${ext}`);
    const abs = path.join(this.root, rel);
    try {
      await fs.access(abs);
    } catch {
      await this.writeAtomic(abs, input.body);
    }
    const entry: ManifestEntry = {
      source,
      url: input.url,
      fetchedAt: new Date().toISOString(),
      sha256: sha,
      bytes: input.body.length,
      contentType: input.contentType,
      path: rel,
      license: input.license,
      licenseNote: input.licenseNote ?? "",
      robots: input.robots,
      status: input.status,
      ...(input.title ? { title: input.title } : {}),
      ...(input.meta ? { meta: input.meta } : {}),
    };
    await this.append(entry);
    return entry;
  }

  /** Record a fetch that stored nothing (failure or refusal). */
  async saveFailure(input: Omit<SaveInput, "body" | "contentType"> & { contentType?: string }): Promise<ManifestEntry> {
    const entry: ManifestEntry = {
      source: safeSource(input.source),
      url: input.url,
      fetchedAt: new Date().toISOString(),
      sha256: "",
      bytes: 0,
      contentType: input.contentType ?? "",
      path: "",
      license: input.license,
      licenseNote: input.licenseNote ?? "",
      robots: input.robots,
      status: input.status,
      ...(input.title ? { title: input.title } : {}),
      ...(input.meta ? { meta: input.meta } : {}),
    };
    await this.append(entry);
    return entry;
  }
}
