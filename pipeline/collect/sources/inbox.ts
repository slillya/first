// inbox: files the owner downloaded by hand (sources the collector must not fetch).
// Makes no network requests. Scans <data>/inbox/ and moves each file into the
// content-addressed store with a manifest line (source "inbox"). The licence
// comes from a sidecar "<name>.license.txt" (first line = licence, the rest is
// a note); without one it is "owner-supplied, private".
// NOT LIVE-TESTED in the network sense: there is no service to test; covered by unit tests.
import { promises as fs } from "node:fs";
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

async function listFiles(dir: string): Promise<string[]> {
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
    if (e.isDirectory()) out.push(...(await listFiles(full)));
    else if (e.isFile() && !e.name.endsWith(".license.txt")) out.push(full);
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
    const files = await listFiles(dir);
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
        await fs.rename(sidecar, path.join(done, `${entry.sha256.slice(0, 12)}-${path.basename(sidecar)}`));
      }
    }
  },
};
