// Seen-before counts wiring, specification 2 and 3.3: the real models handler counts what a connector declared, through the ingestion
// run, and a file seen again from another entry adds a holding only. Fixtures are generated here; nothing touches the network.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Store } from "../pipeline/collect/store";
import { countsMeta } from "../pipeline/collect/sources/open-hardware";
import { syncHoldings } from "../pipeline/counts/build";
import { gitBlobId } from "../pipeline/counts/forks";
import { boxStl } from "../pipeline/counts/testkit";
import { openBundleStore } from "../pipeline/ingest/db";
import { InProcessEngine } from "../pipeline/ingest/engine";
import { ModelAnalyzer } from "../pipeline/ingest/handlers/models";
import { defaultHandlers, runIngest } from "../pipeline/ingest/run";

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

describe("counts through the ingestion run", () => {
  it("counts the entries that declare an origin kind, only those, and once", async () => {
    const dir = await mkdtemp(path.join(process.env.TMPDIR || os.tmpdir(), "counts-ingest-"));
    dirs.push(dir);
    const store = new Store(dir);
    const save = (name: string, body: Uint8Array, extra: Record<string, unknown>) =>
      store.save({ source: "open-hardware", url: `http://x.test/${name}`, body: Buffer.from(body), contentType: "application/octet-stream", license: "CC-BY-4.0", robots: "allowed", status: 200, kind: "model", meta: { kind: "model", ...extra } });
    const same = boxStl(10, 20, 30, "one");
    await save("a.stl", same, countsMeta({ url: "u", title: "t", license: "CC-BY-4.0", verified: false }, "Alice"));
    await save("b.stl", boxStl(11, 21, 31), countsMeta({ url: "u", title: "t", license: "CC-BY-4.0", verified: false, route: "catalogue" }, "Bob"));
    await save("c.stl", boxStl(12, 22, 32), {}); // no origin kind: stored as before, not counted
    await save("d.stl", same, countsMeta({ url: "u", title: "t", license: "CC-BY-4.0", verified: false }, "Carol")); // the same bytes from another origin

    const kb = await openBundleStore(":memory:");
    const handlers = () => defaultHandlers(new ModelAnalyzer(new InProcessEngine()));
    await runIngest({ root: dir, kb, handlers: handlers() });
    const one = async () => ({
      files: (await kb.db.all<{ n: number }>("SELECT COUNT(*) AS n FROM count_files"))[0].n,
      holdings: await kb.db.all<{ origin: string; route: string }>("SELECT origin, route FROM count_holdings ORDER BY origin"),
      models: (await kb.db.all<{ n: number }>("SELECT COUNT(*) AS n FROM models"))[0].n,
    });
    const first = await one();
    expect(first.models).toBe(3); // three distinct files stored
    expect(first.files).toBe(2); // c.stl declared no origin
    // the second entry with the same bytes adds a holding row only, at bundle time
    await syncHoldings(kb.db, await store.readManifest());
    const after = await one();
    expect(after.files).toBe(2);
    expect(after.holdings).toEqual([{ origin: "alice", route: "browse" }, { origin: "bob", route: "catalogue" }, { origin: "carol", route: "browse" }]);
    // a second run changes nothing
    await runIngest({ root: dir, kb, handlers: handlers() });
    await syncHoldings(kb.db, await store.readManifest());
    expect(await one()).toEqual(after);
    await kb.db.close();
  }, 60_000);

  it("keeps the meta a connector records for counts", () => {
    const m = countsMeta({ url: "u", title: "t", license: "CC-BY-4.0", verified: false, sourceClass: "x", process: "cnc" }, "Dana");
    expect(m).toMatchObject({ owner: "Dana", originKind: "author", route: "browse", sourceClass: "x", process: "cnc", domain: "unknown" });
    expect(countsMeta({ url: "u", title: "t", license: "CC-BY-4.0", verified: false, route: "bogus" }, "E").route).toBe("browse");
  });

  it("records the path and blob id of every counted file of a clone that is a fork", async () => {
    const dir = await mkdtemp(path.join(process.env.TMPDIR || os.tmpdir(), "counts-ingest-fork-"));
    dirs.push(dir);
    const clone = path.join(dir, "raw", "open-hardware", "clones", "Fork__proj");
    await mkdir(path.join(clone, "cad"), { recursive: true });
    const bytes = boxStl(13, 23, 33);
    await writeFile(path.join(clone, "cad", "a.stl"), bytes);
    const store = new Store(dir);
    await store.append({
      source: "open-hardware", url: "https://github.com/Fork/proj.git", fetchedAt: new Date().toISOString(), sha256: "0".repeat(64), bytes: 0, contentType: "application/x-git-repository",
      path: "raw/open-hardware/clones/Fork__proj", license: "MIT", licenseNote: "n", robots: "unknown", status: 200,
      meta: { kind: "clone", repo: "proj", head: "h", depth: 1, ...countsMeta({ url: "u", title: "t", license: "MIT", verified: false }, "Fork"), fork: { parent: "Maker/Proj", source: "Maker/Proj", created: "2020-01-01T00:00:00Z", aheadBy: 0, changedPaths: [] } },
    });
    const kb = await openBundleStore(":memory:");
    await runIngest({ root: dir, kb, handlers: defaultHandlers(new ModelAnalyzer(new InProcessEngine())) });
    expect(await kb.db.all("SELECT origin, repo, path, blob FROM count_fork_files")).toEqual([{ origin: "fork", repo: "fork/proj", path: "cad/a.stl", blob: gitBlobId(bytes) }]);
    await kb.db.close();
  }, 60_000);
});
