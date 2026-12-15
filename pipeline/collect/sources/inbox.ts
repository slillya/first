// inbox: files the owner downloaded by hand (sources the collector must not fetch).
// Makes no network requests. Scans <data>/inbox/ and moves each file into the
// content-addressed store with a manifest line (source "inbox"). The licence
// comes from a sidecar "<name>.license.txt" (first line = licence, the rest is
// a note); without one it is "owner-supplied, private".
// NOT LIVE-TESTED in the network sense: there is no service to test; covered by unit tests.
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import type { CollectContext, Connector } from "../types";

export const DEFAULT_INBOX_LICENSE = "owner-supplied, private";
const MODEL_EXT = new Set(["step", "stp", "stl", "scad", "f3d", "fcstd", "obj", "3mf"]);
const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  html: "text/html",
  htm: "text/html",
  txt: "text/plain",
  md: "text/plain",
  json: "application/json",
  csv: "text/csv",
  xml: "application/xml",
  zip: "application/zip",
  stl: "model/stl",
  step: "model/step",
  stp: "model/step",
};

export function parseSidecar(text: string): { license: string; note: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const first = lines.findIndex((l) => l);
  if (first < 0) return { license: DEFAULT_INBOX_LICENSE, note: "" };
  return { license: lines[first], note: lines.slice(first + 1).filter(Boolean).join(" ") };
}

async function listFiles(dir: string, warn: (m: string) => void, base = dir): Promise<string[]> {
  const out: string[] = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return out;
    throw e;
  }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith(".")) continue; // includes the .done folder
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full);
    if (e.isDirectory()) out.push(...(await listFiles(full, warn, base)));
    else if (e.isFile() && e.name.endsWith(".license.txt")) {
      // A sidecar without its file would silently never apply.
      try {
        await fs.access(full.slice(0, -".license.txt".length));
      } catch {
        warn(`orphan licence file with no matching file: ${rel}`);
      }
    } else if (e.isFile()) out.push(full);
    else warn(`skipped ${e.isSymbolicLink() ? "symbolic link" : "non-regular entry"}: ${rel}`);
  }
  return out;
}

export const inbox: Connector = {
  id: "inbox",
  description: "Files the owner placed in <data>/inbox/ by hand; no network",
  standsInFor: "Documents from sources that forbid automated collection, downloaded by the owner",
  licensePosition: "Owner-supplied and private unless a <name>.license.txt sidecar says otherwise",
  liveTested: false,
  async collect(ctx: CollectContext) {
    const dir = path.join(ctx.dataRoot, "inbox");
    const files = await listFiles(dir, (m) => ctx.log.warn(m));
    if (!files.length) ctx.log.info(`inbox is empty (${dir})`);
    for (const file of files) {
      if (ctx.remaining() === 0 && !ctx.dryRun) return;
      const rel = path.relative(dir, file).split(path.sep).join("/");
      const ext = path.extname(file).slice(1).toLowerCase();
      let license = DEFAULT_INBOX_LICENSE;
      let note = "";
      const sidecar = `${file}.license.txt`;
      let hasSidecar = false;
      try {
        const s = parseSidecar(await fs.readFile(sidecar, "utf8"));
        license = s.license;
        note = s.note;
        hasSidecar = true;
      } catch {
        /* no sidecar */
      }
      const entry = await ctx.adoptFile(file, {
        url: `inbox:${rel}`,
        contentType: TYPES[ext] ?? "application/octet-stream",
        license,
        licenseNote: note || (hasSidecar ? "" : "no sidecar file; treated as private"),
        title: path.basename(file),
        kind: MODEL_EXT.has(ext) ? "model" : "raw",
        meta: { inbox: true, originalName: rel },
      });
      if (entry && hasSidecar) {
        // Keep the owner's sidecar, out of the next scan.
        const done = path.join(dir, ".done");
        await fs.mkdir(done, { recursive: true });
        // COPYFILE_EXCL: never overwrite an earlier sidecar; pick a fresh name instead.
        for (let n = 0; ; n++) {
          const dest = path.join(done, `${entry.sha256.slice(0, 12)}${n ? `-${n}` : ""}-${path.basename(sidecar)}`);
          try {
            await fs.copyFile(sidecar, dest, constants.COPYFILE_EXCL);
            break;
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
          }
        }
        await fs.rm(sidecar);
      }
    }
  },
};
