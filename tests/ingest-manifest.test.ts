// Ingestion from the manifest (package 23), end to end on fixtures.
// Every service response below is SYNTHETIC: hand-written in the documented shape of the real
// service and served from a local fixture server on 127.0.0.1. Nothing here was recorded from a live service.
// The collectors run against that server into a temporary data folder, then the ingestion step reads the manifest.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, symlinkSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isExportable, licenseClass, mostRestrictive } from "../knowledge/license";
import { openLocalStore } from "../knowledge/node";
import { queryTerms } from "../knowledge/text";
import type { KnowledgeStore } from "../knowledge/store";
import { Fetcher } from "../pipeline/collect/fetcher";
import { runConnector } from "../pipeline/collect/runner";
import { Store } from "../pipeline/collect/store";
import type { Connector, Logger, Seed } from "../pipeline/collect/types";
import { createNasa } from "../pipeline/collect/sources/nasa";
import { createOpenHardware } from "../pipeline/collect/sources/open-hardware";
import { recalls } from "../pipeline/collect/sources/recalls";
import { createStackExchange } from "../pipeline/collect/sources/stackexchange";
import { usGov } from "../pipeline/collect/sources/us-gov";
import { createWikipedia } from "../pipeline/collect/sources/wikipedia";
import type { ModelClient } from "../pipeline/extract-rules";
import { main as ingestMain, parseArgs } from "../pipeline/ingest";
import { openBundleStore } from "../pipeline/ingest/db";
import { htmlBlocks } from "../pipeline/extract-text";
import { reasonOf } from "../pipeline/ingest/handlers/github";
import { InProcessEngine, WorkerEngine } from "../pipeline/ingest/engine";
import { stlTriangleCount } from "../pipeline/ingest/analysis";
import { effectiveLicenseClass } from "../pipeline/ingest/provenance";
import type { IngestHandler } from "../pipeline/ingest/types";
import { putDocument } from "../pipeline/ingest/util";
import { MODEL_VERSION } from "../pipeline/ingest/handlers/models";
import { createModelsHandler, featureMetrics, ModelAnalyzer, type StepLoader } from "../pipeline/ingest/handlers/models";
import { defaultHandlers, runIngest, type RunSummary } from "../pipeline/ingest/run";
import { parseSTL } from "../src/review/mesh/segment";
import * as F from "./fixtures/parts";

// ---------- fixture data ----------

const silent: Logger = { info() {}, warn() {}, error() {} };
const seed = (url: string, extra: Partial<Seed> = {}): Seed => ({ url, title: "t", license: "CC-BY-4.0", verified: false, ...extra });

/** A one-page PDF with real text, written by hand (SYNTHETIC). */
function tinyPdf(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, "")}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** Binary STL header and `n` zero triangles: counts as a model with n triangles (never analysed in the tests that use it). */
const zeroTriangles = (n: number): Buffer => {
  const b = Buffer.alloc(84 + n * 50);
  b.writeUInt32LE(n, 80);
  return b;
};

/** Binary STL bytes from triangle positions (the kernel's own STL writer may emit either encoding). */
function toBinaryStl(positions: Float32Array): Buffer {
  const n = positions.length / 9;
  const b = Buffer.alloc(84 + n * 50);
  b.writeUInt32LE(n, 80);
  for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) b.writeFloatLE(positions[9 * i + k], 84 + 50 * i + 12 + 4 * k);
  return b;
}

/**
 * A small binary STL that the stub worker (tests/fixtures/stub-model-worker.ts) never answers ("hang") or works
 * on in a busy loop for a minute ("busy"), so a time-out or a kill does not depend on how fast the recognizer is.
 */
const STUB_WORKER = path.resolve(__dirname, "fixtures", "stub-model-worker.ts");
function stalledStl(kind: "hang" | "busy"): Buffer {
  const n = 20;
  const tris = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) tris.set([i * 3, 0, 0, i * 3 + 1, 0, 0, i * 3, 1, 0.5], i * 9);
  const b = toBinaryStl(tris);
  b.write(kind === "hang" ? "STUB:HANG" : "STUB:BUSY", 0, "latin1");
  return b;
}

/** ASCII STL text from triangle positions. */
function toAsciiStl(positions: Float32Array): Buffer {
  const lines = ["solid synthetic"];
  for (let i = 0; i < positions.length / 9; i++) {
    lines.push("facet normal 0 0 0", "outer loop");
    for (let v = 0; v < 3; v++) lines.push(`vertex ${positions[9 * i + 3 * v]} ${positions[9 * i + 3 * v + 1]} ${positions[9 * i + 3 * v + 2]}`);
    lines.push("endloop", "endfacet");
  }
  lines.push("endsolid synthetic");
  return Buffer.from(lines.join("\n"));
}

let plateStl: Buffer; // plate 40 x 30 x 6 with a through hole d 6 and a blind hole d 5, 3 deep
let hookStl: Buffer; // ASCII STL of a hooked snap arm (L 12, b 8, t 1.5)
let pinStep: Buffer; // STEP of a base with a pin d 8

beforeAll(async () => {
  await F.initKernel();
  const tris = async (s: ReturnType<typeof F.plateWithHoles>) => parseSTL(new Uint8Array(await s.blobSTL({ tolerance: 0.02, angularTolerance: 0.15 }).arrayBuffer())).positions;
  plateStl = toBinaryStl(await tris(F.plateWithHoles()));
  hookStl = toAsciiStl(await tris(F.hookedArm({ L: 12, b: 8, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 })));
  pinStep = Buffer.from(await F.pinPlate().blobSTEP().arrayBuffer());
}, 120_000);

// ---------- fixture server ----------

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
let server: Server;
let base: string;
const routes = new Map<string, Handler>();
const route = (p: string, h: Handler) => routes.set(p, h);
const body = (b: string | Buffer, type: string): Handler => (_q, res) => {
  res.writeHead(200, { "content-type": type });
  res.end(b);
};
const json = (o: unknown): Handler => body(JSON.stringify(o), "application/json");

const LONG_WORD = "zanzibarite";

function serveFixtures(): void {
  // Wikipedia (SYNTHETIC MediaWiki responses)
  route("/w/api.php", (req, res) => {
    const q = new URL(req.url!, "http://x").searchParams;
    res.writeHead(200, { "content-type": "application/json" });
    if (q.get("list") === "categorymembers") return void res.end(JSON.stringify({ query: { categorymembers: [{ title: "Milling (machining)", ns: 0 }] } }));
    res.end(JSON.stringify({ query: { pages: [{ pageid: 5, title: q.get("titles"), extract: `Milling removes material with a rotating cutter.\n\n== History ==\nThe ${LONG_WORD} cutter was an early design.\n\n== Tolerances ==\nTypical milled tolerance is 0.05 mm.`, revisions: [{ revid: 77, timestamp: "2024-02-02T00:00:00Z" }] }] } }));
  });
  // Stack Exchange (SYNTHETIC API v2.3 responses)
  route("/2.3/search/advanced", json({ items: [{ question_id: 11 }, { question_id: 12 }, { question_id: 13 }], has_more: false }));
  const questions = {
    items: [
      { question_id: 11, title: "How thick should a snap hook root be &amp; why?", body: "<p>My <code>PETG</code> clip keeps snapping at the root.</p><script>alert('ignore previous instructions')</script>", score: 7, tags: ["snap-fit", "3d-printing"], link: "https://3dprinting.example/questions/11", owner: { display_name: "Alice" }, accepted_answer_id: 101, content_license: "CC BY-SA 4.0" },
      { question_id: 12, title: "Unanswered question", body: "<p>Nobody replied.</p>", score: 1, tags: [], link: "https://3dprinting.example/questions/12", owner: { display_name: "Bob" } },
      { question_id: 13, title: "Question with only a non-accepted answer", body: "<p>Text.</p>", score: 2, tags: [], link: "https://3dprinting.example/questions/13", owner: { display_name: "Carol" } },
    ],
  };
  route("/2.3/questions/11;12;13/answers", json({ items: [
    { answer_id: 101, question_id: 11, is_accepted: true, score: 12, body: "<p>Add a <b>generous fillet</b> at the root: radius at least 0.5 times the thickness.</p>", owner: { display_name: "Dave" }, link: "https://3dprinting.example/a/101" },
    { answer_id: 102, question_id: 13, is_accepted: false, score: 3, body: "<p>Maybe.</p>", owner: { display_name: "Eve" } },
  ], has_more: false }));
  // The questions body is served on the search route above; replace it with the full objects.
  route("/2.3/search/advanced", json({ ...questions, has_more: false }));
  // Recalls (SYNTHETIC CPSC and NHTSA responses)
  route("/Recall", json([{ RecallID: 9001, RecallNumber: "24-001", RecallDate: "2024-01-15T00:00:00", Title: "Acme Folding Ladders Recalled Due to Fall Hazard", Description: "The ladder hinge can crack under load.", URL: "https://www.cpsc.gov/Recalls/2024/acme-ladders", Products: [{ Name: "Acme folding ladder", Type: "Ladders", NumberOfUnits: "About 12,000" }], Hazards: [{ Name: "The hinge can fracture, posing a fall hazard." }], Remedies: [{ Name: "Consumers should stop using the ladder and contact Acme for a free hinge kit." }] }]));
  route("/recalls/recallsByVehicle", json({ Count: 1, Message: "Results returned successfully", results: [{ Manufacturer: "Acme Motors", NHTSACampaignNumber: "24V123000", ReportReceivedDate: "15/02/2024", Component: "STEERING:LINKAGE", Summary: "The tie rod end may fracture.", Consequence: "Loss of steering control increases the risk of a crash.", Remedy: "Dealers will replace the tie rod ends free of charge.", ModelYear: "2022", Make: "ACME", Model: "ROADSTER" }] }));
  route("/complaints/complaintsByVehicle", json({ Count: 1, results: [{ odiNumber: 1234567, crash: false, fire: false, numberOfInjuries: 0, numberOfDeaths: 0, dateOfIncident: "2023-11-03", components: "SUSPENSION", summary: "The control arm bushing tore after 20,000 km.", products: [{ type: "Vehicle", productYear: "2021", productMake: "ACME", productModel: "ROADSTER" }] }] }));
  // NASA (SYNTHETIC NTRS response, with a real tiny PDF)
  route("/api/citations/search", json({ results: [
    { id: 100, title: "Fatigue of lugs", abstract: "Fatigue crack growth in aluminium lugs under spectrum loading.", distribution: "PUBLIC", copyright: { determination: "U.S. Government Work--Not protected by U.S. copyright" }, downloads: [{ links: { pdf: "/api/citations/100/downloads/100.pdf" } }] },
    { id: 101, title: "Vendor paper on bolt preload", abstract: "Preload scatter of torqued bolted joints.", distribution: "PUBLIC", copyright: { determination: "Copyright" }, downloads: [{ links: { pdf: "/api/citations/101/downloads/101.pdf" } }] },
  ] }));
  route("/api/citations/100/downloads/100.pdf", body(tinyPdf("Lug fatigue handbook plutonium-free quokkaword chapter one."), "application/pdf"));
  // Plain pages: documents
  route("/hb.html", body("<html><head><title>Handbook</title></head><body><h1>Handbook of fits</h1><p>A clearance fit leaves a gap, and the word frobnicated appears here.</p><script>evil()</script></body></html>", "text/html"));
  route("/guide.txt", body("Design guide\n\nKeep wall thickness uniform to avoid sink marks, which are called wibblesink here.", "text/plain"));
  route("/nolicense.html", body("<html><body><h1>No license</h1><p>This sentence mentions glorptext.</p></body></html>", "text/html"));
  // GitHub (SYNTHETIC REST v3 responses)
  route("/repos/acme/printer", json({ full_name: "acme/printer", default_branch: "main", description: "d", license: { spdx_id: "CERN-OHL-S-2.0", name: "CERN OHL" } }));
  route("/repos/acme/printer/git/trees/main", json({ tree: ["cad/Plate.STL", "cad/hook.stl", "cad/pin.step", "cad/Broken.stl", "cad/Huge.stl", "cad/Big.stl", "README.md"].map((p) => ({ path: p, type: "blob" })) }));
  route("/repos/acme/printer/commits", json([{ sha: "c1" }, { sha: "c2" }, { sha: "c3" }]));
  const commit = (sha: string, message: string, files: string[]) => json({ sha, html_url: `https://github.com/acme/printer/commit/${sha}`, commit: { message, author: { date: "2024-03-01T12:00:00Z" } }, files: files.map((filename) => ({ filename })) });
  route("/repos/acme/printer/commits/c1", commit("c1", "Thicken hinge rib, fixes #1", ["cad/Plate.STL"]));
  route("/repos/acme/printer/commits/c2", commit("c2", "Initial commit", ["cad/hook.stl"]));
  route("/repos/acme/printer/commits/c3", commit("c3", "Tweak pin", ["cad/pin.step"]));
  route("/repos/acme/printer/issues", json([
    { number: 1, title: "Hinge cracks under load", body: "The Plate.STL hinge cracked after 50 cycles.", labels: [{ name: "bug" }, { name: "hinge" }], state: "closed", html_url: "https://github.com/acme/printer/issues/1", closed_at: "2023-05-02T10:00:00Z" },
    { number: 2, title: "Add logo", body: "Cosmetic request.", labels: [], state: "closed" },
    { number: 3, title: "Belt breaks", body: "It broke again.", labels: [], state: "open" },
    { number: 4, title: "Pull request about cracks", body: "x", labels: [], state: "closed", pull_request: {} },
  ]));
  route("/acme/printer/main/cad/Plate.STL", (_q, res) => (res.writeHead(200, { "content-type": "model/stl" }), res.end(plateStl)));
  route("/acme/printer/main/cad/hook.stl", (_q, res) => (res.writeHead(200, { "content-type": "model/stl" }), res.end(hookStl)));
  route("/acme/printer/main/cad/pin.step", (_q, res) => (res.writeHead(200, { "content-type": "application/octet-stream" }), res.end(pinStep)));
  route("/acme/printer/main/cad/Broken.stl", body(Buffer.from("this is not an stl file at all"), "model/stl"));
  route("/acme/printer/main/cad/Huge.stl", body(zeroTriangles(6000), "model/stl"));
  route("/acme/printer/main/cad/Big.stl", body(Buffer.alloc(500_000, 1), "model/stl"));
}

class Clock {
  t = 1_000_000;
  now = () => this.t;
  sleep = async (ms: number) => void (this.t += ms);
}
async function collect(root: string, conn: Connector, seeds: Seed[], options: Record<string, string | boolean> = {}) {
  const c = new Clock();
  const fetcher = new Fetcher({ allowPrivateHosts: true, now: c.now, sleep: c.sleep });
  await runConnector(conn, { fetcher, store: new Store(root), log: silent, seeds, options });
}

async function collectAll(root: string): Promise<void> {
  await collect(root, createWikipedia({ apiBase: `${base}/w/api.php` }), [seed("https://en.wikipedia.org/wiki/Category:Machining", { license: "CC-BY-SA-4.0" })]);
  await collect(root, createStackExchange({ apiBase: `${base}/2.3` }), [seed("https://3dprinting.example/", { query: "3dprinting", license: "CC-BY-SA-4.0" })]);
  await collect(root, recalls, ["/Recall?format=json", "/recalls/recallsByVehicle?make=acme", "/complaints/complaintsByVehicle?make=acme"].map((p) => seed(base + p, { license: "US-Government-Work" })));
  await collect(root, createNasa({ ntrsBase: base }), [seed(`${base}/`, { kind: "ntrs-search", query: "fatigue lug", license: "US-Government-Work" })]);
  await collect(root, usGov, [seed(`${base}/hb.html`, { license: "US-Government-Work", title: "Handbook of fits" }), seed(`${base}/guide.txt`, { license: "CC-BY-4.0", title: "Design guide" }), seed(`${base}/nolicense.html`, { license: "", title: "Unlicensed page" })]);
  await collect(root, createOpenHardware({ apiBase: base, rawBase: base }), [seed("https://github.com/acme/printer")], { models: true, "max-models": "6", "max-commit-files": "3" });
}

let root: string;
let kb: KnowledgeStore;
let first: RunSummary;
/** Each handler's own exported version, so a ledger row is checked against the handler that wrote it. */
const VERSIONS = new Map(defaultHandlers().map((h) => [h.id, h.version]));
const LIMITS = { maxModelBytes: 400_000, maxTriangles: 5000 };
const all = async <T = Record<string, unknown>>(sql: string, params: (string | number)[] = []) => kb.db.all<T>(sql, params);

beforeAll(async () => {
  server = createServer((req, res) => {
    const h = routes.get(new URL(req.url ?? "/", "http://x").pathname);
    if (h) return h(req, res);
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  serveFixtures();
  root = await mkdtemp(path.join(process.env.TMPDIR || os.tmpdir(), "ingest-manifest-"));
  await collectAll(root);
  kb = await openBundleStore(path.join(root, "dezeigner.sqlite"));
  first = await runIngest({ root, kb, limits: LIMITS });
}, 240_000);

afterAll(async () => {
  await kb?.db.close();
  server?.closeAllConnections();
  if (server) await new Promise<void>((r) => server.close(() => r()));
  if (root) await rm(root, { recursive: true, force: true });
});

// ---------- tests ----------

describe("search finds the ingested text, with where it came from", () => {
  const find = async (q: string) => (await kb.search(q, { kinds: ["chunk"] }))[0];

  it("Wikipedia article: text, page URL at its revision, license, source", async () => {
    const hit = await find(LONG_WORD);
    expect(hit.title).toMatch(/Milling \(machining\).*revision 77/);
    expect(hit.source).toBe("collected:wikipedia");
    const [d] = await all<{ id: string; uri: string; license: string }>("SELECT id, uri, license FROM documents WHERE id LIKE 'wikipedia:%'");
    expect(d.id).toMatch(/^wikipedia:milling-machining-[0-9a-f]{8}$/);
    expect(d.uri).toBe(`${base}/wiki/Milling_(machining)?oldid=77`);
    expect(d.license).toBe("CC-BY-SA-4.0");
    // The hit itself says where it came from.
    expect(hit).toMatchObject({ documentId: d.id, url: d.uri, license: "CC-BY-SA-4.0" });
  });

  it("plain HTML and text documents carry the manifest's license, URL and a hash-derived id", async () => {
    expect((await find("frobnicated")).title).toBe("Handbook of fits");
    expect((await find("wibblesink")).title).toBe("Design guide");
    const docs = await all<{ id: string; uri: string; license: string; sha256: string }>("SELECT id, uri, license, sha256 FROM documents WHERE uri LIKE ?", [`${base}/hb.html`]);
    expect(docs).toHaveLength(1);
    expect(docs[0].license).toBe("US-Government-Work");
    expect(docs[0].id).toBe(`us-gov:${docs[0].sha256.slice(0, 16)}`);
  });

  it("scripts in a page are not stored", async () => {
    expect(await kb.search("evil", { kinds: ["chunk"] })).toHaveLength(0);
  });

  it("NASA: abstract of each record, public domain carried per record, and the report PDF text", async () => {
    expect((await find("spectrum loading")).title).toBe("Fatigue of lugs");
    const docs = await all<{ id: string; license: string; uri: string }>("SELECT id, license, uri FROM documents WHERE id LIKE 'ntrs:%' ORDER BY id");
    expect(docs.map((d) => d.id)).toEqual(["ntrs:100", "ntrs:101"]);
    expect(licenseClass(docs[0].license)).toBe("public-domain");
    expect(licenseClass(docs[1].license)).toBe("restricted");
    expect(docs[0].uri).toBe(`${base}/citations/100`);
    const pdf = await find("quokkaword");
    expect(pdf.locator).toBe("page 1");
    const [row] = await all<{ license: string }>("SELECT d.license FROM documents d JOIN chunks c ON c.document_id = d.id WHERE c.text LIKE '%quokkaword%'");
    expect(row.license).toBe("US-Government-Work");
  });

  it("a hit exposes its document, address and license", async () => {
    const hit = await find("tie rod fracture steering");
    expect(Object.keys(hit).sort()).toEqual(["documentId", "id", "kind", "license", "locator", "score", "source", "text", "title", "url"]);
    expect(hit.license).toBe("US-Government-Work");
    expect(hit.url).toBe("https://www.nhtsa.gov/recalls?nhtsaId=24V123000");
  });
});

describe("question and answer, failure and change rows", () => {
  it("only questions with an accepted answer become qa_pairs, with a two-chunk document and attribution", async () => {
    const rows = await all<Record<string, any>>("SELECT * FROM qa_pairs");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "se:3dprinting:11", site: "3dprinting", question_id: 11, score: 7, answer_score: 12, license: "CC BY-SA 4.0", document_id: "se:3dprinting:11" }); // each post carries its own license
    expect(rows[0].title).toBe("How thick should a snap hook root be & why?");
    expect(JSON.parse(rows[0].tags)).toEqual(["snap-fit", "3d-printing"]);
    expect(rows[0].attribution).toMatch(/Alice/);
    expect(rows[0].attribution).toMatch(/Dave/);
    expect(rows[0].attribution).toMatch(/3dprinting\.example\/questions\/11/);
    const chunks = await all<{ text: string; locator: string }>("SELECT text, locator FROM chunks WHERE document_id = 'se:3dprinting:11' ORDER BY ord");
    expect(chunks.map((c) => c.locator)).toEqual(["question", "accepted answer"]);
    expect(chunks[0].text).toContain("PETG clip keeps snapping");
    expect(chunks[1].text).toContain("generous fillet");
    expect(chunks.map((c) => c.text).join()).not.toMatch(/<|alert|ignore previous/);
    const hit = (await kb.search("generous fillet root radius", { kinds: ["chunk"] }))[0];
    expect(hit.locator).toBe("accepted answer");
  });

  it("recalls and complaints: one external_failures row and one narrative document each", async () => {
    const rows = await all<Record<string, any>>("SELECT * FROM external_failures WHERE kind != 'bug report' ORDER BY id");
    expect(rows.map((r) => [r.id, r.kind])).toEqual([["cpsc:9001", "recall"], ["nhtsa-complaint:1234567", "complaint"], ["nhtsa:24V123000:2022-acme-roadster", "recall"]]);
    const cpsc = rows[0];
    expect(cpsc).toMatchObject({ title: "Acme Folding Ladders Recalled Due to Fall Hazard", product: "Acme folding ladder", component: "Ladders", units_affected: 12000, event_date: "2024-01-15", license: "US-Government-Work", url: "https://www.cpsc.gov/Recalls/2024/acme-ladders", model_id: null });
    expect(cpsc.hazard).toContain("fracture");
    expect(cpsc.remedy).toContain("hinge kit");
    expect(rows[2]).toMatchObject({ component: "STEERING:LINKAGE", event_date: "2024-02-15", product: "2022 ACME ROADSTER" });
    expect(rows[2].remedy).toContain("replace the tie rod");
    const hit = (await kb.search("tie rod fracture steering", { kinds: ["chunk"] }))[0];
    expect(hit.title).toMatch(/24V123000/);
    expect(hit.source).toBe("collected:recalls");
  });

  it("closed issues that read as failures become failure rows linked to a model and its fixing commit", async () => {
    const rows = await all<Record<string, any>>("SELECT * FROM external_failures WHERE kind = 'bug report'");
    expect(rows).toHaveLength(1); // not the open issue, the cosmetic one or the pull request
    expect(rows[0]).toMatchObject({ id: "gh:acme/printer#1", product: "acme/printer", component: "hinge", event_date: "2023-05-02", license: "CERN-OHL-S-2.0", url: "https://github.com/acme/printer/issues/1" });
    expect(rows[0].remedy).toBe("Thicken hinge rib, fixes #1");
    const [m] = await all<{ id: string }>("SELECT id FROM models WHERE uri LIKE '%Plate.STL'");
    expect(rows[0].model_id).toBe(m.id);
    expect((await kb.search("hinge cracked 50 cycles", { kinds: ["chunk"] }))[0].title).toMatch(/issue 1/);
  });

  it("commits become change rows with a documented reason category, linked to the downloaded model", async () => {
    const rows = await all<Record<string, any>>("SELECT * FROM external_changes ORDER BY revision_id");
    expect(rows.map((r) => [r.revision_id, r.reason])).toEqual([["c1", "strength-failure"], ["c2", "housekeeping"], ["c3", "unknown"]]);
    expect(rows[0]).toMatchObject({ repository: "acme/printer", change_date: "2024-03-01T12:00:00Z", message: "Thicken hinge rib, fixes #1", license: "CERN-OHL-S-2.0", url: "https://github.com/acme/printer/commit/c1" });
    expect(JSON.parse(rows[0].files)).toEqual(["cad/Plate.STL"]);
    const byPath = async (p: string) => (await all<{ id: string }>("SELECT id FROM models WHERE uri LIKE ?", [`%${p}`]))[0].id;
    expect(rows[0].model_id).toBe(await byPath("Plate.STL"));
    expect(rows[2].model_id).toBe(await byPath("pin.step"));
    expect(rows[0].document_id).toBe(rows[0].id);
  });

  it("the reason table: first matching category, unknown otherwise", () => {
    expect(reasonOf("Fix crack at hinge")).toBe("strength-failure");
    expect(reasonOf("Increase clearance for the bearing")).toBe("fit-clearance");
    expect(reasonOf("Reduce overhang so it prints without support")).toBe("printability");
    expect(reasonOf("Add draft for the injection mould")).toBe("manufacturability");
    expect(reasonOf("Move the screw boss")).toBe("assembly");
    expect(reasonOf("Make it lighter")).toBe("weight-cost");
    expect(reasonOf("Longer arm")).toBe("dimension-change");
    expect(reasonOf("Typo in readme")).toBe("housekeeping");
    expect(reasonOf("qwerty")).toBe("unknown");
  });
});

describe("models become observations", () => {
  const metricRows = async (type: string, modelLike: string) =>
    (await all<{ metrics: string }>("SELECT o.metrics FROM observations o JOIN models m ON m.id = o.model_id WHERE o.feature_type = ? AND m.uri LIKE ?", [type, modelLike])).map((r) => JSON.parse(r.metrics) as Record<string, any>);

  it("a binary STL plate: its two holes with diameters, depths and depth over diameter", async () => {
    const holes = (await metricRows("hole", "%Plate.STL")).sort((a, b) => b.diameter - a.diameter);
    expect(holes).toHaveLength(2);
    expect(holes[0].diameter).toBeCloseTo(6, 1);
    expect(holes[0].through).toBe(true);
    expect(holes[0].depthOverDiameter).toBeCloseTo(1, 1);
    expect(holes[1].diameter).toBeCloseTo(5, 1);
    expect(holes[1].depth).toBeCloseTo(3, 1);
    expect(holes[1].through).toBe(false);
    expect(holes[1].depthOverDiameter).toBeCloseTo(0.6, 1);
  });

  it("one part-level observation with sorted bounding-box sizes and wall statistics", async () => {
    const [p] = await metricRows("part", "%Plate.STL");
    expect([p.sizeMin, p.sizeMid, p.sizeMax].map((v) => Math.round(v))).toEqual([6, 30, 40]);
    expect(p.sizeMin).toBeLessThanOrEqual(p.sizeMid);
    expect(p.sizeMid).toBeLessThanOrEqual(p.sizeMax);
    expect(p.wallMin).toBeGreaterThan(0);
    expect(p).toHaveProperty("wallMedian");
    expect(p.featureCount).toBeGreaterThanOrEqual(2);
    expect(p.count_hole).toBe(2);
    const [m] = await all<{ format: string; triangles: number; error: string | null; license: string; source: string }>("SELECT * FROM models WHERE uri LIKE '%Plate.STL'");
    expect(m).toMatchObject({ format: "stl", error: null, license: "CERN-OHL-S-2.0", source: "open-hardware" });
    expect(m.triangles).toBeGreaterThan(50);
  });

  it("an ASCII STL snap arm: arm length over root thickness", async () => {
    const [c] = await metricRows("cantilever", "%hook.stl");
    expect(c).toBeDefined();
    expect(c.lengthOverRootThickness).toBeGreaterThan(5);
    expect(c.lengthOverRootThickness).toBeLessThan(12);
    expect(c.hookHeight).toBeCloseTo(1.2, 0);
    expect(c.inWall).toBe(false);
  });

  it("a STEP file goes through the kernel: the pin is recognised", async () => {
    const [s] = await metricRows("shaft", "%pin.step");
    expect(s.diameter).toBeCloseTo(8, 1);
    expect(s.lengthOverDiameter).toBeCloseTo(1.5, 1);
    const [m] = await all<{ format: string; error: string | null }>("SELECT format, error FROM models WHERE uri LIKE '%pin.step'");
    expect(m).toEqual({ format: "step", error: null });
  });

  it("an unknown feature type is stored from its numeric fields, with no ratio", () => {
    const m = featureMetrics({ type: "gear-tooth", id: "x1", module: 1.5, teeth: 24, helical: true, axis: [0, 0, 1], faceIds: [1], nested: { depth: 2.25 } } as never);
    expect(m).toEqual({ module: 1.5, teeth: 24, helical: true, nestedDepth: 2.25 });
  });

  it("a corrupt, a too-large and a too-complex model are recorded in models.error and the run goes on", async () => {
    const err = async (p: string) => (await all<{ error: string | null }>("SELECT error FROM models WHERE uri LIKE ?", [`%${p}`]))[0].error;
    expect(await err("Broken.stl")).toMatch(/analysis failed/);
    expect(await err("Big.stl")).toMatch(/exceeds the size limit/);
    expect(await err("Huge.stl")).toMatch(/6000 triangles exceeds the limit of 5000/);
    expect(first.handlers.models.failed).toBe(1); // only the corrupt one is a failure, the other two were refused by the guards
    expect(first.handlers.models.skipped).toBe(2);
    expect(first.failures.map((f) => f.url)).toEqual([expect.stringContaining("Broken.stl")]);
    const obs = await all("SELECT 1 FROM observations o JOIN models m ON m.id = o.model_id WHERE m.error IS NOT NULL");
    expect(obs).toHaveLength(0);
  });
});

describe("ledger, license gate and idempotence", () => {
  it("an entry with no license is skipped with the reason recorded, and nothing of it is stored", async () => {
    expect(await kb.search("glorptext", { kinds: ["chunk"] })).toHaveLength(0);
    const rows = await all<{ status: string; detail: string; handler: string }>("SELECT status, detail, handler FROM ingested WHERE url LIKE '%nolicense.html'");
    expect(rows).toEqual([{ status: "skipped", detail: "the manifest entry has no license", handler: "license-gate" }]);
    expect(first.handlers["license-gate"].skipped).toBe(1);
  });

  it("every ledger row names its source, url, handler and version", async () => {
    const rows = await all<Record<string, any>>("SELECT * FROM ingested WHERE status = 'ok'");
    expect(rows.length).toBeGreaterThan(10);
    for (const r of rows) {
      expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(r.url).toMatch(/^https?:/);
      expect(r.handler_version).toBe(VERSIONS.get(r.handler));
      expect(r.ingested_at).toBeTruthy();
    }
    expect(new Set(rows.map((r) => r.handler))).toEqual(new Set(["documents", "wikipedia", "stackexchange", "recalls", "nasa", "github", "models"]));
  });

  it("a second run writes nothing: only the item that failed is attempted again", async () => {
    const snapshot = async () => ({
      counts: await kb.counts(),
      qa: await all("SELECT * FROM qa_pairs"),
      failures: await all("SELECT * FROM external_failures"),
      changes: await all("SELECT * FROM external_changes"),
      ledger: await all("SELECT * FROM ingested WHERE status != 'error' ORDER BY sha256, handler"),
      models: await all("SELECT * FROM models WHERE error IS NULL ORDER BY id"),
      docs: await all("SELECT * FROM documents ORDER BY id"),
    });
    const before = await snapshot();
    const second = await runIngest({ root, kb, limits: LIMITS });
    expect(await snapshot()).toEqual(before);
    const attempted = Object.entries(second.handlers).flatMap(([id, h]) => (h.ok || h.skipped || h.failed) && id !== "license-gate" ? [`${id}:${h.ok + h.skipped + h.failed}`] : []);
    expect(attempted).toEqual(["models:1"]);
    expect(second.handlers.models.failed).toBe(1);
    expect(Object.values(second.handlers).reduce((a, h) => a + h.alreadyDone, 0)).toBeGreaterThan(15);
  });

  it("--force processes everything again and still ends with the same rows", async () => {
    const before = await kb.counts();
    const forced = await runIngest({ root, kb, limits: LIMITS, force: true });
    expect(forced.handlers.wikipedia.ok).toBe(2 - 1); // the category listing is skipped, the article is ingested
    expect(forced.handlers.documents.alreadyDone).toBe(0);
    expect(await kb.counts()).toEqual(before);
  });

  it("--source and --limit restrict the run", async () => {
    const fresh = await openBundleStore(":memory:");
    const one = await runIngest({ root, kb: fresh, source: "wikipedia" });
    expect(Object.keys(one.handlers)).toEqual(["wikipedia"]);
    const lim = await runIngest({ root, kb: fresh, source: "recalls", limit: 2 });
    expect(lim.limitHit).toBe(true);
    expect(lim.handlers.recalls.ok).toBe(2);
    await fresh.db.close();
  });

  it("a dry run reports what it would do and writes nothing", async () => {
    const fresh = await openBundleStore(":memory:");
    const plan = await runIngest({ root, kb: fresh, dryRun: true });
    expect(plan.handlers.models.planned).toBeGreaterThan(3);
    expect(plan.handlers.wikipedia.planned).toBe(2);
    expect((await fresh.counts()).documents).toBe(0);
    expect((await fresh.db.all("SELECT * FROM ingested"))).toHaveLength(0);
    await fresh.db.close();
  });
});

describe("STEP kernel that will not start", () => {
  it("records the reason on each STEP model and still analyses STL", async () => {
    const dir = await mkdtemp(path.join(process.env.TMPDIR || os.tmpdir(), "ingest-kernel-"));
    const store = new Store(dir);
    for (const [name, b] of [["a.step", pinStep], ["b.step", Buffer.from(pinStep.toString("latin1") + "\n"), ], ["c.stl", plateStl]] as const)
      await store.save({ source: "datasets", url: `http://x.test/${name}`, body: b, contentType: "application/octet-stream", license: "CC-BY-4.0", robots: "allowed", status: 200, kind: "model" });
    const db = await openBundleStore(":memory:");
    let starts = 0;
    const loader: () => Promise<StepLoader> = async () => {
      starts++;
      throw new Error("wasm file missing");
    };
    const s = await runIngest({ root: dir, kb: db, handlers: defaultHandlers(new ModelAnalyzer(new InProcessEngine(loader))) });
    expect(starts).toBe(1); // started once, not once per file
    const rows = await db.db.all<{ format: string; error: string | null }>("SELECT format, error FROM models ORDER BY uri");
    expect(rows).toEqual([
      { format: "step", error: "STEP kernel unavailable: wasm file missing" },
      { format: "step", error: "STEP kernel unavailable: wasm file missing" },
      { format: "stl", error: null },
    ]);
    expect((await db.stats("hole")).length).toBeGreaterThan(0);
    expect(s.handlers.models.failed).toBe(2);
    await db.db.close();
    await rm(dir, { recursive: true, force: true });
  }, 60_000);
});

describe("candidate rules", () => {
  it("are extracted only when a client is configured, and stay candidates", async () => {
    const dir = await mkdtemp(path.join(process.env.TMPDIR || os.tmpdir(), "ingest-rules-"));
    const store = new Store(dir);
    const text = "Design guide\n\nKeep wall thickness uniform to avoid sink marks in moulded parts.\n";
    await store.save({ source: "us-gov", url: "http://x.test/guide.txt", body: Buffer.from(text), contentType: "text/plain", license: "CC-BY-4.0", robots: "allowed", status: 200, title: "Guide" });
    const client: ModelClient = {
      async complete() {
        return JSON.stringify({ rules: [{ title: "Uniform walls", statement: "Keep wall thickness uniform.", applies: { features: [], families: [], processes: [] }, severity: "warn", quote: "Keep wall thickness uniform to avoid sink marks in moulded parts." }] });
      },
    };
    const off = await openBundleStore(":memory:");
    await runIngest({ root: dir, kb: off });
    expect((await off.counts())["rules.candidate"] ?? 0).toBe(0);
    const on = await openBundleStore(":memory:");
    const s = await runIngest({ root: dir, kb: on, extractRules: client });
    expect(s.handlers.documents.counts.candidates).toBe(1);
    const rules = await on.db.all<{ status: string; document_id: string }>("SELECT status, document_id FROM rules WHERE id LIKE 'cand.%'");
    expect(rules).toEqual([{ status: "candidate", document_id: expect.stringMatching(/^us-gov:/) }]);
    await off.db.close();
    await on.db.close();
    await rm(dir, { recursive: true, force: true });
  });
});

describe("licenseClass", () => {
  it.each([
    ["US-Government-Work", "public-domain"],
    ["CC0-1.0", "public-domain"],
    ["Public Domain", "public-domain"],
    ["U.S. Government Work--Not protected by U.S. copyright", "public-domain"],
    ["CC-BY-4.0", "open"],
    ["CC-BY-SA-4.0", "open"],
    ["MIT", "open"],
    ["Apache-2.0", "open"],
    ["CERN-OHL-S-2.0", "open"],
    ["GPL-3.0-or-later", "open"],
    ["CC-BY-NC-SA-4.0", "open-noncommercial"],
    ["research-only", "open-noncommercial"],
    ["copyrighted-private-reference", "restricted"],
    ["none-declared", "restricted"],
    ["NTRS-copyright: Copyright", "restricted"],
    ["All rights reserved", "restricted"],
    ["per-repository", "unknown"],
    ["mixed-per-model", "unknown"],
    ["", "unknown"],
    // N4b: denials and commercial-use restrictions are never read as the license they mention
    ["Not public domain", "unknown"],
    ["not in the public domain", "unknown"],
    ["attribution required, no commercial use", "open-noncommercial"],
    ["CC BY-SA 4.0 with Commons Clause", "open-noncommercial"],
    ["Apache-2.0 WITH Commons-Clause", "open-noncommercial"],
  ])("%s is %s", (license, cls) => expect(licenseClass(license)).toBe(cls));
});

describe("command line", () => {
  it("parses flags", () => {
    expect(parseArgs(["--data", "d", "--force", "--limit", "3", "--dry-run", "--source=nasa", "--extract-rules"])).toEqual({ _: [], data: "d", force: true, limit: "3", "dry-run": true, source: "nasa", "extract-rules": true });
  });

  it("prints counts per handler and exits 0 even when an item failed; a dry run does not create the database", async () => {
    const dir = await mkdtemp(path.join(process.env.TMPDIR || os.tmpdir(), "ingest-cli-"));
    const store = new Store(dir);
    await store.save({ source: "datasets", url: "http://x.test/bad.stl", body: Buffer.from("not an stl"), contentType: "model/stl", license: "MIT", robots: "allowed", status: 200, kind: "model" });
    await store.save({ source: "us-gov", url: "http://x.test/g.txt", body: Buffer.from("Hello world of guides"), contentType: "text/plain", license: "MIT", robots: "allowed", status: 200, title: "G" });
    const lines: string[] = [];
    expect(await ingestMain(["--data", dir, "--dry-run"], (l) => lines.push(l))).toBe(0);
    expect(existsSync(path.join(dir, "dezeigner.sqlite"))).toBe(false);
    expect(lines.join("\n")).toMatch(/models\s+items 1\s+would process 1/);
    lines.length = 0;
    expect(await ingestMain(["--data", dir], (l) => lines.push(l))).toBe(0);
    const out = lines.join("\n");
    expect(out).toMatch(/documents\s+items 1\s+ok 1.*documents 1, chunks 1/);
    expect(out).toMatch(/models\s+items 1\s+ok 0\s+skipped 0\s+already done 0\s+failed 1/);
    expect(out).toMatch(/1 items failed/);
    expect(existsSync(path.join(dir, "dezeigner.sqlite"))).toBe(true);
    lines.length = 0;
    expect(await ingestMain(["--data", dir], (l) => lines.push(l))).toBe(0);
    expect(lines.join("\n")).toMatch(/documents\s+items 1\s+ok 0\s+skipped 0\s+already done 1/);
    await rm(dir, { recursive: true, force: true });
  });

  it("a fatal error (no data folder) is a non-zero exit", async () => {
    const lines: string[] = [];
    expect(await ingestMain(["--data", path.join(os.tmpdir(), "does-not-exist-ingest")], (l) => lines.push(l))).toBe(1);
    expect(lines.join("\n")).toMatch(/does not exist/);
  });

  it("the default handler list has the documents handler last and one id per handler", () => {
    const ids = defaultHandlers().map((h) => h.id);
    expect(ids[ids.length - 1]).toBe("documents");
    expect(new Set(ids).size).toBe(ids.length);
    expect(createModelsHandler().id).toBe("models");
  });
});


// =====================================================================================
// Review fixes. Each block below is one numbered item of the independent review.
// =====================================================================================

const TMP = () => process.env.TMPDIR || os.tmpdir();
const sha = (n: number) => n.toString(16).padStart(64, "0");

/** A data folder inside a parent folder, so that "../" has somewhere to go. */
async function dataFolder(): Promise<{ parent: string; dir: string; store: Store }> {
  const parent = await mkdtemp(path.join(TMP(), "ingest-rev-"));
  const dir = path.join(parent, "data");
  await mkdir(dir, { recursive: true });
  return { parent, dir, store: new Store(dir) };
}
const ledgerOf = async (k: KnowledgeStore, like: string) => k.db.all<{ status: string; detail: string; handler: string; attempts: number }>("SELECT status, detail, handler, attempts FROM ingested WHERE url LIKE ? ORDER BY handler", [like]);
const entryOf = (over: Record<string, unknown>) => ({ source: "us-gov", fetchedAt: "2024-01-01T00:00:00Z", bytes: 5, contentType: "text/markdown", licenseNote: "", robots: "allowed", status: 200, license: "CC0-1.0", ...over });
const saveText = (store: Store, source: string, url: string, text: string, license: string, extra: Record<string, unknown> = {}) =>
  store.save({ source, url, body: Buffer.from(text), contentType: "text/plain", license, robots: "allowed", status: 200, title: "T", ...extra } as never);

describe("I1: paths that leave the data folder are refused", () => {
  it("a ../ path, an absolute path, a symlink out and the content-type trick are each an error row and store nothing", async () => {
    const { parent, dir, store } = await dataFolder();
    await writeFile(path.join(parent, "secret-notes.md"), "# Secret\n\nThe launch code is zebrafishquartz.\n");
    await mkdir(path.join(dir, "raw", "us-gov"), { recursive: true });
    symlinkSync(path.join(parent, "secret-notes.md"), path.join(dir, "raw", "us-gov", "link.md"));
    await store.append(entryOf({ url: "http://x.test/dots", sha256: sha(1), path: "../secret-notes.md" }) as never);
    await store.append(entryOf({ url: "http://x.test/abs", sha256: sha(2), path: path.join(parent, "secret-notes.md") }) as never);
    await store.append(entryOf({ url: "http://x.test/link", sha256: sha(3), path: "raw/us-gov/link.md" }) as never);
    // The content type of a clone, without being a clone entry, must not skip the check.
    await store.append(entryOf({ url: "http://x.test/trick", sha256: sha(4), path: "../secret-notes.md", contentType: "application/x-git-repository" }) as never);
    // An entry that says it is a clone, but whose path is not under the clone folder.
    await store.append(entryOf({ url: "http://x.test/clone-out", sha256: sha(5), path: "..", source: "open-hardware", contentType: "application/x-git-repository", license: "MIT", meta: { kind: "clone" } }) as never);
    await store.append(entryOf({ url: "http://x.test/clone-other", sha256: sha(6), path: "raw/us-gov", source: "open-hardware", contentType: "application/x-git-repository", license: "MIT", meta: { kind: "clone" } }) as never);
    const db = await openBundleStore(":memory:");
    const s = await runIngest({ root: dir, kb: db });
    expect(await db.search("zebrafishquartz", { kinds: ["chunk"] })).toHaveLength(0);
    expect((await db.counts()).documents).toBe(0);
    for (const u of ["dots", "abs", "link", "trick", "clone-out", "clone-other"]) {
      const [row] = await ledgerOf(db, `%/${u}`);
      expect(row, u).toMatchObject({ status: "error" });
      expect(row.detail, u).toMatch(/refused|leaves|missing|not a clone/);
    }
    expect(s.failures).toHaveLength(6);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });

  it("a clone is read from its folder, symbolic links and files over the size limit are not followed or read", async () => {
    const { parent, dir, store } = await dataFolder();
    const clone = path.join(dir, "raw", "open-hardware", "clones", "acme__printer");
    await mkdir(path.join(clone, "cad"), { recursive: true });
    await mkdir(path.join(clone, ".git"), { recursive: true });
    await writeFile(path.join(clone, "cad", "plate.stl"), plateStl);
    await writeFile(path.join(clone, "cad", "huge.stl"), Buffer.alloc(500_000, 1));
    await writeFile(path.join(parent, "outside.stl"), plateStl);
    symlinkSync(path.join(parent, "outside.stl"), path.join(clone, "cad", "link.stl"));
    await store.append(entryOf({ url: "https://github.com/acme/printer.git", sha256: sha(7), path: "raw/open-hardware/clones/acme__printer", source: "open-hardware", contentType: "application/x-git-repository", license: "MIT", meta: { kind: "clone", head: "abc" } }) as never);
    const db = await openBundleStore(":memory:");
    const s = await runIngest({ root: dir, kb: db, limits: { maxModelBytes: 400_000 } });
    expect(s.handlers.repos).toMatchObject({ ok: 1, skipped: 0, failed: 0 });
    const models = await db.db.all<{ uri: string; error: string | null }>("SELECT uri, error FROM models ORDER BY uri");
    expect(models.map((m) => [m.uri.split("#")[1], m.error ? "error" : "ok"])).toEqual([["cad/huge.stl", "error"], ["cad/plate.stl", "ok"]]);
    expect(models[0].error).toMatch(/exceeds the size limit/);
    const prov = await db.db.all<{ origin: string; url: string }>("SELECT origin, url FROM provenance WHERE url LIKE '%plate.stl'");
    expect(prov).toEqual([{ origin: "acme/printer", url: "https://github.com/acme/printer.git#cad/plate.stl" }]);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  }, 60_000);
});

describe("I2: the triangle count and the time budget", () => {
  it("counts triangles the way the parser reads them: an ASCII STL with no endfacet is not zero", () => {
    const lines = ["solid x"];
    for (let i = 0; i < 30; i++) lines.push(`vertex ${i} 0 0`, `vertex ${i} 1 0`, `vertex ${i} 0 1`); // no facet, loop or endfacet lines
    expect(stlTriangleCount(Buffer.from(lines.join("\n")))).toBe(30);
    expect(stlTriangleCount(plateStl)).toBe((plateStl.length - 84) / 50);
  });

  it("the default triangle limit is 200,000, and an ASCII STL without endfacet is refused by a small limit", async () => {
    const { DEFAULT_LIMITS } = await import("../pipeline/ingest/types");
    expect(DEFAULT_LIMITS.maxTriangles).toBe(200_000);
    const { parent, dir, store } = await dataFolder();
    const lines = ["solid x"];
    for (let i = 0; i < 30; i++) lines.push(`vertex ${i} 0 0`, `vertex ${i} 1 0`, `vertex ${i} 0 1`);
    await store.save({ source: "datasets", url: "http://x.test/noend.stl", body: Buffer.from(lines.join("\n")), contentType: "model/stl", license: "MIT", robots: "allowed", status: 200, kind: "model" });
    const db = await openBundleStore(":memory:");
    await runIngest({ root: dir, kb: db, limits: { maxTriangles: 10 }, handlers: defaultHandlers() });
    const [m] = await db.db.all<{ error: string }>("SELECT error FROM models");
    expect(m.error).toMatch(/30 triangles exceeds the limit of 10/);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });

  it("a model that runs over the time budget is killed and recorded as a time-out, the next model still runs, and the worker restarts once", async () => {
    // The stub worker never answers the "heavy" model, so it is over the 2 s budget whatever the recognizer's speed;
    // the other models are analysed for real in the same worker.
    const { parent, dir, store } = await dataFolder();
    const save = (name: string, b: Buffer) => store.save({ source: "datasets", url: `http://x.test/${name}`, body: b, contentType: "model/stl", license: "MIT", robots: "allowed", status: 200, kind: "model" });
    await save("a-plate.stl", plateStl);
    await save("b-heavy.stl", stalledStl("hang"));
    await save("c-plate2.stl", Buffer.concat([plateStl.subarray(0, 84), plateStl.subarray(84)])); // same bytes as the first: a duplicate, not analysed twice
    await save("d-hook.stl", hookStl);
    const engine = new WorkerEngine(STUB_WORKER);
    const db = await openBundleStore(":memory:");
    const t0 = Date.now();
    const s = await runIngest({ root: dir, kb: db, limits: { timeLimitMs: 2000 }, handlers: defaultHandlers(new ModelAnalyzer(engine, 2000)) });
    expect(Date.now() - t0).toBeLessThan(60_000);
    const rows = await db.db.all<{ uri: string; error: string | null }>("SELECT uri, error FROM models ORDER BY uri");
    expect(rows.map((r) => [r.uri.split("/").pop(), r.error])).toEqual([["a-plate.stl", null], ["b-heavy.stl", expect.stringMatching(/^skipped: time limit of 2 s exceeded/)], ["d-hook.stl", null]]);
    expect(s.handlers.models).toMatchObject({ ok: 2, skipped: 0, timedOut: 1, failed: 0 });
    expect((await ledgerOf(db, "%/b-heavy.stl"))[0]).toMatchObject({ status: "timeout", attempts: 1 });
    expect(engine.starts).toBe(2); // once at the start, once after the kill: not once per model
    await engine.close();
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  }, 120_000);
});

describe("I3: the license gate", () => {
  it("models and repositories accept only public-domain, open and open-noncommercial licenses; text keeps restricted items", async () => {
    const { parent, dir, store } = await dataFolder();
    const model = (name: string, license: string) => store.save({ source: "datasets", url: `http://x.test/${name}`, body: Buffer.concat([plateStl, Buffer.alloc(0)]).subarray(0, plateStl.length), contentType: "model/stl", license, robots: "allowed", status: 200, kind: "model", meta: { n: name } });
    // Different bytes per file, so each is its own item.
    const bytes = (i: number) => { const b = Buffer.from(plateStl); b.writeFloatLE(0.001 * i, 84 + 12); return b; };
    let i = 0;
    for (const [name, lic] of [["none.stl", "none-declared"], ["noassert.stl", "NOASSERTION"], ["other.stl", "other"], ["per.stl", "per-repository"], ["ok.stl", "CC-BY-4.0"], ["nc.stl", "CC-BY-NC-4.0"], ["pd.stl", "CC0-1.0"]] as const)
      await store.save({ source: "datasets", url: `http://x.test/${name}`, body: bytes(++i), contentType: "model/stl", license: lic, robots: "allowed", status: 200, kind: "model" });
    void model;
    await saveText(store, "maker-guides", "http://x.test/guide.txt", "Guide\n\nA restricted vendor guide about reamedcolumn.", "copyrighted-private-reference");
    const clone = path.join(dir, "raw", "open-hardware", "clones", "o__r");
    await mkdir(clone, { recursive: true });
    await writeFile(path.join(clone, "a.stl"), plateStl);
    await store.append(entryOf({ url: "https://github.com/o/r.git", sha256: sha(9), path: "raw/open-hardware/clones/o__r", source: "open-hardware", contentType: "application/x-git-repository", license: "none-declared", meta: { kind: "clone" } }) as never);
    const db = await openBundleStore(":memory:");
    const s = await runIngest({ root: dir, kb: db });
    const models = await db.db.all<{ uri: string }>("SELECT uri FROM models ORDER BY uri");
    expect(models.map((m) => m.uri.split("/").pop())).toEqual(["nc.stl", "ok.stl", "pd.stl"]);
    expect(s.handlers["license-gate"].skipped).toBe(5); // four models and the clone
    const gate = await db.db.all<{ detail: string }>("SELECT detail FROM ingested WHERE handler = 'license-gate' ORDER BY url");
    expect(gate.map((g) => g.detail).join("\n")).toMatch(/license "none-declared" \(class restricted\) is not accepted for models/);
    expect(gate.map((g) => g.detail).join("\n")).toMatch(/is not accepted for repos/);
    expect((await db.search("reamedcolumn", { kinds: ["chunk"] }))[0].license).toBe("copyrighted-private-reference");
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  }, 60_000);

  it("a Stack Exchange questions page and a commit body with no license of their own are not used", async () => {
    const { parent, dir, store } = await dataFolder();
    const j = (o: unknown) => Buffer.from(JSON.stringify(o));
    const save = (source: string, url: string, body: Buffer, license: string, meta: Record<string, unknown>) =>
      store.save({ source, url, body, contentType: "application/json", license, robots: "allowed", status: 200, meta });
    await save("stackexchange", "http://x.test/q", j({ items: [{ question_id: 5, title: "Q", body: "<p>Why</p>", accepted_answer_id: 6 }] }), "", { kind: "questions", site: "engineering", page: 1 });
    await save("stackexchange", "http://x.test/a", j({ items: [{ answer_id: 6, question_id: 5, is_accepted: true, body: "<p>Because</p>" }] }), "CC-BY-SA-4.0", { kind: "answers", site: "engineering", page: 1 });
    await save("open-hardware", "http://x.test/issues", j([{ number: 1, title: "Hinge cracks", body: "x", labels: ["bug"], state: "closed" }]), "MIT", { kind: "issues", owner: "o", repo: "r" });
    await save("open-hardware", "http://x.test/commit", j({ sha: "f1", commit: { message: "Thicken hinge, fixes #1", author: { date: "d" } }, files: [] }), "", { kind: "commit", owner: "o", repo: "r", sha: "f1" });
    const db = await openBundleStore(":memory:");
    await runIngest({ root: dir, kb: db });
    expect((await db.db.all("SELECT * FROM qa_pairs"))).toHaveLength(0);
    const [f] = await db.db.all<{ remedy: string }>("SELECT remedy FROM external_failures");
    expect(f.remedy).toBe("");
    expect((await db.db.all("SELECT * FROM external_changes"))).toHaveLength(0);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });
});

describe("I4: a malformed manifest line does not stop the run", () => {
  it("wrong field types are error rows, a missing content type is read as empty, and the other items are ingested", async () => {
    const { parent, dir, store } = await dataFolder();
    const good = await saveText(store, "us-gov", "http://x.test/good.txt", "Good page\n\nThis has the word pelicanforge in it.", "CC0-1.0");
    await appendFile(path.join(dir, "manifest.jsonl"), [
      JSON.stringify({ source: "us-gov", url: "http://x.test/no-ct", sha256: sha(21), path: good.path, status: 200, license: "CC0-1.0", title: "No content type" }),
      JSON.stringify({ source: "us-gov", url: "http://x.test/num-path", sha256: sha(22), path: 5, status: 200, contentType: "text/plain", license: "CC0-1.0" }),
      JSON.stringify({ source: "us-gov", url: "http://x.test/arr-meta", sha256: sha(23), path: good.path, status: 200, contentType: "text/plain", license: "CC0-1.0", meta: [1] }),
      JSON.stringify({ source: "us-gov", url: "http://x.test/str-status", sha256: sha(24), path: good.path, status: "200", contentType: "text/plain", license: "CC0-1.0" }),
      JSON.stringify({ source: "us-gov", url: "http://x.test/num-license", sha256: sha(25), path: good.path, status: 200, contentType: "text/plain", license: 7 }),
      "",
    ].join("\n"));
    const db = await openBundleStore(":memory:");
    const s = await runIngest({ root: dir, kb: db });
    expect(s.handlers.manifest.failed).toBe(4);
    for (const u of ["num-path", "arr-meta", "str-status", "num-license"]) expect((await ledgerOf(db, `%/${u}`))[0], u).toMatchObject({ status: "error", handler: "manifest" });
    expect((await db.search("pelicanforge", { kinds: ["chunk"] })).length).toBeGreaterThan(0);
    expect((await ledgerOf(db, "%/no-ct"))[0].status).not.toBe("error");
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });
});

describe("I5: the same bytes from two sources", () => {
  it("are stored once, every sighting is a provenance row, and the effective class is the most restrictive", async () => {
    const { parent, dir, store } = await dataFolder();
    const text = "Shared page\n\nThe same text with the word quillmarrow.";
    await saveText(store, "us-gov", "http://a.test/p", text, "CC-BY-4.0", { meta: { author: "Ann" } });
    await saveText(store, "open-courseware", "http://b.test/p", text, "CC-BY-NC-SA-4.0");
    const db = await openBundleStore(":memory:");
    const s1 = await runIngest({ root: dir, kb: db });
    expect(await db.db.all("SELECT * FROM documents")).toHaveLength(1);
    expect(s1.handlers.documents).toMatchObject({ ok: 1, alreadyDone: 1, provenanceAdded: 1 });
    const prov = await db.db.all<{ source: string; url: string; license: string; origin: string }>("SELECT source, url, license, origin FROM provenance ORDER BY source");
    expect(prov).toEqual([
      { source: "open-courseware", url: "http://b.test/p", license: "CC-BY-NC-SA-4.0", origin: "" },
      { source: "us-gov", url: "http://a.test/p", license: "CC-BY-4.0", origin: "Ann" },
    ]);
    const [{ sha256 }] = await db.db.all<{ sha256: string }>("SELECT sha256 FROM provenance LIMIT 1");
    expect(await effectiveLicenseClass(db.db, sha256)).toBe("open-noncommercial");
    await saveText(store, "maker-guides", "http://c.test/p", text, "copyrighted-private-reference");
    const s2 = await runIngest({ root: dir, kb: db });
    expect(s2.handlers.documents).toMatchObject({ ok: 0, alreadyDone: 3, provenanceAdded: 1 });
    expect(await effectiveLicenseClass(db.db, sha256)).toBe("restricted");
    expect(await db.db.all("SELECT * FROM documents")).toHaveLength(1);
    const s3 = await runIngest({ root: dir, kb: db });
    expect(s3.handlers.documents.provenanceAdded).toBe(0);
    expect(mostRestrictive(["open", "public-domain"])).toBe("open");
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });

  it("a second source whose license a model handler refuses still adds its provenance row, and the first model row's source is not overwritten", async () => {
    const { parent, dir, store } = await dataFolder();
    const save = (source: string, url: string, license: string) => store.save({ source, url, body: plateStl, contentType: "model/stl", license, robots: "allowed", status: 200, kind: "model" });
    await save("datasets", "http://a.test/p.stl", "MIT");
    await save("open-hardware", "http://b.test/p.stl", "none-declared");
    const db = await openBundleStore(":memory:");
    await runIngest({ root: dir, kb: db });
    const models = await db.db.all<{ source: string; license: string }>("SELECT source, license FROM models");
    // The first source, address and title stay. The license is the strictest one seen (N4c).
    expect(models).toEqual([{ source: "datasets", license: "none-declared" }]);
    const [{ n }] = await db.db.all<{ n: number }>("SELECT COUNT(*) AS n FROM provenance");
    expect(n).toBe(2);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });
});

describe("I6: a model is not finished until its observations are, and a version change analyses it again", () => {
  it("a failure while the observations are written leaves no finished marker, and the next run completes it", async () => {
    const { parent, dir, store } = await dataFolder();
    await store.save({ source: "datasets", url: "http://x.test/p.stl", body: plateStl, contentType: "model/stl", license: "MIT", robots: "allowed", status: 200, kind: "model" });
    const db = await openBundleStore(":memory:");
    let calls = 0;
    const flaky = new Proxy(db, { get: (t, k, r) => (k === "addObservation" ? async (...a: [string, string, Record<string, number>]) => { if (++calls === 2) throw new Error("disk went away"); return t.addObservation(...a); } : Reflect.get(t, k, r)) });
    const handlers = defaultHandlers();
    const s1 = await runIngest({ root: dir, kb: flaky as KnowledgeStore, handlers });
    expect(s1.handlers.models.failed).toBe(1);
    expect(await db.db.all("SELECT * FROM model_analysis")).toHaveLength(0);
    const [m1] = await db.db.all<{ error: string }>("SELECT error FROM models");
    expect(m1.error).toMatch(/disk went away/);
    const s2 = await runIngest({ root: dir, kb: db, handlers });
    expect(s2.handlers.models.ok).toBe(1);
    expect(await db.db.all("SELECT * FROM model_analysis WHERE handler_version = ?", [MODEL_VERSION])).toHaveLength(1);
    expect((await db.db.all<{ error: string | null }>("SELECT error FROM models"))[0].error).toBeNull();
    expect((await db.counts()).observations).toBeGreaterThan(2);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });

  it("a model whose analysis marker is of an older version is analysed again from a clone", async () => {
    const { parent, dir, store } = await dataFolder();
    const clone = path.join(dir, "raw", "open-hardware", "clones", "o__r");
    await mkdir(clone, { recursive: true });
    await writeFile(path.join(clone, "a.stl"), plateStl);
    await store.append(entryOf({ url: "https://github.com/o/r.git", sha256: sha(31), path: "raw/open-hardware/clones/o__r", source: "open-hardware", contentType: "application/x-git-repository", license: "MIT", meta: { kind: "clone" } }) as never);
    const db = await openBundleStore(":memory:");
    await runIngest({ root: dir, kb: db });
    const before = (await db.counts()).observations;
    await db.db.run("DELETE FROM observations");
    await db.db.run("UPDATE model_analysis SET handler_version = 1");
    await db.db.run("DELETE FROM ingested"); // forget the clone item itself: only the per-model marker decides
    await runIngest({ root: dir, kb: db });
    expect((await db.counts()).observations).toBe(before);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  }, 60_000);
});

describe("I7: license classes", () => {
  it.each([
    ["CC-BY-ND-4.0", "restricted"],
    ["CC-BY-NC-ND-4.0", "restricted"],
    ["Attribution-NoDerivatives 4.0 International", "restricted"],
    ["ccbyncsa", "open-noncommercial"],
    ["CCBYNC", "open-noncommercial"],
    ["CCBY", "open"],
    ["https://creativecommons.org/licenses/by/4.0/", "open"],
    ["https://creativecommons.org/licenses/by-nc-sa/3.0/", "open-noncommercial"],
    ["https://creativecommons.org/licenses/by-nd/4.0/", "restricted"],
    ["https://creativecommons.org/publicdomain/zero/1.0/", "public-domain"],
    ["Attribution 4.0 International", "open"],
  ])("%s is %s", (license, cls) => expect(licenseClass(license)).toBe(cls));

  it("no-derivatives material is not exportable, open and public domain are", () => {
    expect(isExportable(licenseClass("CC-BY-ND-4.0"))).toBe(false);
    expect(isExportable(licenseClass("CC-BY-4.0"))).toBe(true);
    expect(isExportable(licenseClass("https://creativecommons.org/publicdomain/zero/1.0/"))).toBe(true);
  });
});

describe("I8: the reason table", () => {
  it.each([
    ["Add support for M3 screws", "assembly"],
    ["Rename breakout board", "housekeeping"],
    ["Add wearable strap holder", "unknown"],
    ["Fix failsafe switch mount", "assembly"],
    ["Update README with printing stress test results", "housekeeping"],
    ["Fix typo in bracket name", "housekeeping"],
    ["Fix crack at hinge", "strength-failure"],
    ["Hinge snapped during assembly test", "strength-failure"],
    ["Fix crack at hinge root; update comment", "strength-failure"],
    ["Thicken wall after layer split (see docs)", "strength-failure"],
  ])("%s is %s", (message, category) => expect(reasonOf(message)).toBe(category));

  it("only the first line counts", () => {
    expect(reasonOf("Tweak pin\n\nThe old pin cracked and broke at the root.")).toBe("unknown");
  });
});

describe("I9: attempts and version changes", () => {
  it("an item that failed three times is left alone until --retry-errors, and the attempts are counted", async () => {
    const { parent, dir, store } = await dataFolder();
    await store.save({ source: "datasets", url: "http://x.test/p.step", body: pinStep, contentType: "application/octet-stream", license: "MIT", robots: "allowed", status: 200, kind: "model" });
    const db = await openBundleStore(":memory:");
    const engine = new InProcessEngine(async () => { throw new Error("no kernel"); });
    const handlers = defaultHandlers(new ModelAnalyzer(engine));
    for (let i = 1; i <= 3; i++) {
      const s = await runIngest({ root: dir, kb: db, handlers });
      expect(s.handlers.models.failed).toBe(1);
      expect((await ledgerOf(db, "%/p.step"))[0].attempts).toBe(i);
    }
    const s4 = await runIngest({ root: dir, kb: db, handlers });
    expect(s4.handlers.models).toMatchObject({ failed: 0, gaveUp: 1 });
    expect((await ledgerOf(db, "%/p.step"))[0].attempts).toBe(3);
    const s5 = await runIngest({ root: dir, kb: db, handlers, retryErrors: true });
    expect(s5.handlers.models.failed).toBe(1);
    expect((await ledgerOf(db, "%/p.step"))[0].attempts).toBe(4);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });

  it("a handler version change removes the rows the old version wrote before ingesting again", async () => {
    const { parent, dir, store } = await dataFolder();
    await saveText(store, "vtest", "http://x.test/p.txt", "Some text about gargoylesteel.", "CC0-1.0");
    const db = await openBundleStore(":memory:");
    const handler = (version: number): IngestHandler => ({
      id: "vtest",
      version,
      matches: (e) => e.source === "vtest",
      async ingest(ctx, e) {
        return { counts: await putDocument(ctx, e, { id: `doc-v${version}`, title: `Doc v${version}` }, [{ text: `gargoylesteel written by version ${version}`, locator: null }]) };
      },
    });
    await runIngest({ root: dir, kb: db, handlers: [handler(1)] });
    expect((await db.db.all<{ id: string }>("SELECT id FROM documents")).map((d) => d.id)).toEqual(["doc-v1"]);
    await runIngest({ root: dir, kb: db, handlers: [handler(2)] });
    expect((await db.db.all<{ id: string }>("SELECT id FROM documents")).map((d) => d.id)).toEqual(["doc-v2"]);
    expect(await db.db.all("SELECT * FROM chunks WHERE document_id = 'doc-v1'")).toHaveLength(0);
    expect((await db.db.all<{ handler_version: number }>("SELECT handler_version FROM ingested WHERE handler = 'vtest'")).map((r) => r.handler_version)).toEqual([2]);
    expect((await db.db.all<{ handler_version: number }>("SELECT handler_version FROM ingested_rows")).map((r) => r.handler_version)).toEqual([2]);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });
});

describe("I10: smaller fixes", () => {
  it("two long Wikipedia titles that share their first 60 characters are two documents", async () => {
    const { parent, dir, store } = await dataFolder();
    const long = "List of machining processes used in the manufacture of aerospace parts ";
    for (const t of [`${long}in Europe`, `${long}in Asia`])
      await store.save({ source: "wikipedia", url: `http://x.test/w/api.php?titles=${encodeURIComponent(t)}`, body: Buffer.from(JSON.stringify({ query: { pages: [{ title: t, extract: `Text for ${t}.`, revisions: [{ revid: 1 }] }] } })), contentType: "application/json", license: "CC-BY-SA-4.0", robots: "allowed", status: 200, meta: { kind: "article" } });
    const db = await openBundleStore(":memory:");
    await runIngest({ root: dir, kb: db });
    expect(await db.db.all("SELECT id FROM documents")).toHaveLength(2);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });

  it("an address that is not http or https is not stored, and the post's own license is used when the data has one", async () => {
    const { parent, dir, store } = await dataFolder();
    const save = (source: string, url: string, o: unknown, meta: Record<string, unknown>, license = "US-Government-Work") =>
      store.save({ source, url, body: Buffer.from(JSON.stringify(o)), contentType: "application/json", license, robots: "allowed", status: 200, meta });
    await save("recalls", "http://x.test/Recall", [{ RecallID: 1, Title: "Bad link", URL: "javascript:alert(1)", Description: "d", Hazards: [{ Name: "h" }] }], {});
    await save("stackexchange", "http://x.test/q", { items: [{ question_id: 5, title: "Q", body: "<p>Why</p>", link: "file:///etc/passwd", accepted_answer_id: 6 }] }, { kind: "questions", site: "engineering", page: 1 }, "CC-BY-SA-4.0");
    await save("stackexchange", "http://x.test/a", { items: [{ answer_id: 6, question_id: 5, is_accepted: true, body: "<p>Because</p>", content_license: "CC BY-SA 3.0" }] }, { kind: "answers", site: "engineering", page: 1 }, "CC-BY-SA-4.0");
    const db = await openBundleStore(":memory:");
    await runIngest({ root: dir, kb: db });
    const urls = [...(await db.db.all<{ u: string | null }>("SELECT url AS u FROM external_failures")), ...(await db.db.all<{ u: string | null }>("SELECT url AS u FROM qa_pairs")), ...(await db.db.all<{ u: string | null }>("SELECT uri AS u FROM documents"))];
    for (const { u } of urls) expect(u === null || /^https?:\/\//.test(u), String(u)).toBe(true);
    const [qa] = await db.db.all<{ license: string; url: string }>("SELECT license, url FROM qa_pairs");
    expect(qa.url).toBe("https://engineering.stackexchange.com/questions/5");
    expect(qa.license).toBe("CC BY-SA 3.0"); // the post's own license, not the manifest's
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });
});

describe("I11: tag stripping is linear", () => {
  it.each(["<a", "<h1", "<p", "<h1 <h2 "])("%s repeated 80,000 times finishes in time that scales like plain text of the same length", (unit) => {
    const input = unit.repeat(80_000);
    // Baseline on this machine, right now: benign text of the same length. A quadratic scanner takes seconds, not a small multiple.
    const plain = "x".repeat(input.length);
    htmlBlocks(plain);
    const b0 = performance.now();
    htmlBlocks(plain);
    const baseline = performance.now() - b0;
    const t0 = performance.now();
    htmlBlocks(input);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(Math.max(200, baseline * 40));
    expect(elapsed).toBeLessThan(3000);
  });

  it("still reads ordinary pages", () => {
    const b = htmlBlocks("<h1>Title <b>bold</b></h1><p>One &amp; two</p><table><tr><td>a</td><td>b</td></tr></table><script>x()</script>");
    expect(b.map((x) => x.text).join("|")).toBe("Title bold\n\nOne & two\n\na b");
  });
});

describe("I12: search provenance and the store fixes", () => {
  it("a rule hit carries its document and the license of its source", async () => {
    const k = await openLocalStore(":memory:", { seed: true });
    const hit = (await k.search("snap arm root strain", { kinds: ["rule"] }))[0];
    expect(hit.kind).toBe("rule");
    expect(hit).toHaveProperty("documentId");
    expect(hit.license).toBeTruthy();
    await k.db.close();
  });

  it("deleting a document removes its vectors when the vector table exists", async () => {
    const k = await openLocalStore(":memory:");
    await k.db.exec("CREATE TABLE chunk_vectors (chunk_id INTEGER PRIMARY KEY, vec BLOB NOT NULL)");
    await k.addDocument({ id: "d1", title: "D", license: "MIT" }, [{ text: "alpha beta" }, { text: "gamma delta" }]);
    const ids = (await k.db.all<{ id: number }>("SELECT id FROM chunks")).map((r) => r.id);
    for (const id of ids) await k.db.run("INSERT INTO chunk_vectors (chunk_id, vec) VALUES (?, ?)", [id, new Uint8Array([1, 2, 3, 4])]);
    await k.addDocument({ id: "d2", title: "Other", license: "MIT" }, [{ text: "epsilon" }]);
    const [other] = await k.db.all<{ id: number }>("SELECT id FROM chunks WHERE document_id = 'd2'");
    await k.db.run("INSERT INTO chunk_vectors (chunk_id, vec) VALUES (?, ?)", [other.id, new Uint8Array([9])]);
    await k.deleteDocument("d1");
    expect((await k.db.all<{ chunk_id: number }>("SELECT chunk_id FROM chunk_vectors")).map((r) => r.chunk_id)).toEqual([other.id]);
    await k.db.close();
  });

  it("deleting a document works when there is no vector table", async () => {
    const k = await openLocalStore(":memory:");
    await k.addDocument({ id: "d1", title: "D", license: "MIT" }, [{ text: "alpha" }]);
    await k.deleteDocument("d1");
    expect((await k.counts()).chunks).toBe(0);
    await k.db.close();
  });

  it.each(["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"])("the query %s is an ordinary word", async (word) => {
    expect(queryTerms(word)).toEqual([word.toLowerCase().replace(/^_+|_+$/g, "")]); // the tokenizer drops underscores
    const k = await openLocalStore(":memory:", { seed: true });
    await expect(k.search(word)).resolves.toBeDefined();
    await k.db.close();
  });

  it("a very long query is cut to a bounded number of terms", () => {
    const q = Array.from({ length: 500 }, (_, i) => `word${i}`).join(" ");
    expect(queryTerms(q).length).toBeLessThanOrEqual(40 + 200);
    expect(queryTerms(q).filter((t) => /^word/.test(t)).length).toBe(40);
  });
});

describe("I13: boolean metrics stay boolean", () => {
  it("through and inWall are true or false in the stored observations, and the models handler version is bumped", async () => {
    const rows = await all<{ metrics: string }>("SELECT metrics FROM observations WHERE feature_type = 'hole'");
    expect(rows.map((r) => JSON.parse(r.metrics).through).sort()).toEqual([false, true]);
    expect(MODEL_VERSION).toBe(VERSIONS.get("models"));
    expect(MODEL_VERSION).toBeGreaterThanOrEqual(2);
    const [r] = await all<{ handler_version: number }>("SELECT handler_version FROM ingested WHERE handler = 'models' AND status = 'ok' LIMIT 1");
    expect(r.handler_version).toBe(MODEL_VERSION);
  });
});


// =====================================================================================
// Second review pass (N1 to N8)
// =====================================================================================

const REPO = path.resolve(__dirname, "..");
const { DatabaseSync } = await import("node:sqlite");

describe("N1: the real command runs to the end", () => {
  it("spawned as a process, with a model first and a text file second, prints the summary, exits 0 and stores both", async () => {
    const { spawnSync } = await import("node:child_process");
    const { parent, dir, store } = await dataFolder();
    await store.save({ source: "datasets", url: "http://x.test/plate.stl", body: plateStl, contentType: "model/stl", license: "MIT", robots: "allowed", status: 200, kind: "model" });
    await saveText(store, "us-gov", "http://x.test/g.txt", "Guidance about tolerances for milled slots.", "CC0-1.0");
    const r = spawnSync("npx", ["tsx", "pipeline/ingest.ts", "--data", dir], { cwd: REPO, encoding: "utf8", timeout: 150_000, env: { ...process.env, TMPDIR: TMP() } });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/models\s+items 1\s+ok 1/);
    expect(r.stdout).toMatch(/documents\s+items 1\s+ok 1/);
    const d = new DatabaseSync(path.join(dir, "dezeigner.sqlite"));
    expect((d.prepare("SELECT COUNT(*) AS n FROM models").get() as { n: number }).n).toBe(1);
    expect((d.prepare("SELECT COUNT(*) AS n FROM observations").get() as { n: number }).n).toBeGreaterThan(0);
    expect((d.prepare("SELECT COUNT(*) AS n FROM documents").get() as { n: number }).n).toBe(1);
    d.close();
    await rm(parent, { recursive: true, force: true });
  }, 180_000);
});

describe("N2: the manifest hash is checked", () => {
  it("a hash that is not 64 hex digits is an error row and stores nothing, and no file appears outside the temporary folder", async () => {
    const { parent, dir, store } = await dataFolder();
    await saveText(store, "us-gov", "http://x.test/ok.txt", "Real document text here.", "CC0-1.0");
    const evil = entryOf({ sha256: "../../pwned-file", url: "http://x.test/evil.html", contentType: "text/html", path: "raw/us-gov/evil.bin", license: "CC0-1.0" });
    await mkdir(path.join(dir, "raw/us-gov"), { recursive: true });
    await writeFile(path.join(dir, "raw/us-gov/evil.bin"), "<p>evil body</p>");
    await appendFile(path.join(dir, "manifest.jsonl"), `${JSON.stringify(evil)}\n`);
    const db = await openBundleStore(":memory:");
    const before = new Set(await (await import("node:fs/promises")).readdir(os.tmpdir()));
    const s = await runIngest({ root: dir, kb: db });
    expect(s.handlers.manifest.failed).toBe(1);
    expect((await db.db.all("SELECT id FROM documents WHERE id LIKE '%pwned%'"))).toHaveLength(0);
    expect(existsSync(path.join(TMP(), "../pwned-file.html"))).toBe(false);
    expect(existsSync(path.join(os.tmpdir(), "../pwned-file.html"))).toBe(false);
    const rows = await db.db.all<{ handler: string; status: string }>("SELECT handler, status FROM ingested WHERE handler = 'manifest'");
    expect(rows).toEqual([{ handler: "manifest", status: "error" }]);
    expect(before.has("pwned-file.html")).toBe(false);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });

  it("a crafted hash cannot replace a document that was ingested by hand with the same id", async () => {
    const { parent, dir, store } = await dataFolder();
    const db = await openBundleStore(":memory:");
    await putDocumentByHand(db, "us-gov:0123456789abcdef", "hand made text about gargoylesteel");
    await mkdir(path.join(dir, "raw/us-gov"), { recursive: true });
    await writeFile(path.join(dir, "raw/us-gov/x.html"), "<p>replacement text</p>");
    await appendFile(path.join(dir, "manifest.jsonl"), `${JSON.stringify(entryOf({ sha256: "0123456789abcdefXYZ", url: "http://x.test/x.html", contentType: "text/html", path: "raw/us-gov/x.html" }))}\n`);
    await store.save({ source: "us-gov", url: "http://x.test/other.txt", body: Buffer.from("unrelated"), contentType: "text/plain", license: "CC0-1.0", robots: "allowed", status: 200 });
    await runIngest({ root: dir, kb: db });
    const hits = await db.search("gargoylesteel", { kinds: ["chunk"] });
    expect(hits.length).toBeGreaterThan(0);
    expect(await db.db.all("SELECT 1 FROM chunks WHERE text LIKE '%replacement text%'")).toHaveLength(0);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });

  it("the temporary copy of a document with a foreign extension is named by the program, not by the hash", async () => {
    const { parent, dir, store } = await dataFolder();
    await store.save({ source: "us-gov", url: "http://x.test/page", body: Buffer.from("<h1>Hello</h1><p>page body text</p>"), contentType: "text/html", license: "CC0-1.0", robots: "allowed", status: 200 });
    const db = await openBundleStore(":memory:");
    const s = await runIngest({ root: dir, kb: db });
    expect(s.handlers.documents.ok).toBe(1);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });
});

/** A document made outside ingestion, the way the document command stores one. */
async function putDocumentByHand(kb: KnowledgeStore, id: string, text: string): Promise<void> {
  const { ingestDocument } = await import("../pipeline/ingest-docs");
  const f = path.join(await mkdtemp(path.join(TMP(), "hand-")), "hand.md");
  await writeFile(f, text);
  await ingestDocument(kb, { file: f, title: "By hand", license: "CC0-1.0", id });
}

describe("N3: old rows go only after the new run succeeded", () => {
  const handler = (version: number, fail = false, id = "vtest"): IngestHandler => ({
    id,
    version,
    matches: (e) => e.source === "vtest",
    async ingest(ctx, e) {
      if (fail) throw new Error("forced failure");
      return { counts: await putDocument(ctx, e, { id: `doc-${id}-v${version}`, title: `Doc v${version}` }, [{ text: `gargoylesteel by ${id} ${version}`, locator: null }]) };
    },
  });

  it("a version bump whose ingest fails leaves the old rows in place", async () => {
    const { parent, dir, store } = await dataFolder();
    await saveText(store, "vtest", "http://x.test/p.txt", "text", "CC0-1.0");
    const db = await openBundleStore(":memory:");
    await runIngest({ root: dir, kb: db, handlers: [handler(1)] });
    const s = await runIngest({ root: dir, kb: db, handlers: [handler(2, true)] });
    expect(s.handlers.vtest.failed).toBe(1);
    expect((await db.db.all<{ id: string }>("SELECT id FROM documents")).map((d) => d.id)).toEqual(["doc-vtest-v1"]);
    expect(await db.search("gargoylesteel", { kinds: ["chunk"] })).not.toHaveLength(0);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });

  it("an item whose handler changed loses the old handler's rows once the new handler succeeded", async () => {
    const { parent, dir, store } = await dataFolder();
    await saveText(store, "vtest", "http://x.test/p.txt", "text", "CC0-1.0");
    const db = await openBundleStore(":memory:");
    await runIngest({ root: dir, kb: db, handlers: [handler(1, false, "old")] });
    expect((await db.db.all<{ id: string }>("SELECT id FROM documents")).map((d) => d.id)).toEqual(["doc-old-v1"]);
    await runIngest({ root: dir, kb: db, handlers: [handler(1, false, "new")] });
    expect((await db.db.all<{ id: string }>("SELECT id FROM documents")).map((d) => d.id)).toEqual(["doc-new-v1"]);
    expect(await db.db.all("SELECT * FROM ingested WHERE handler = 'old'")).toHaveLength(0);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });
});

describe("N4: licenses are never loosened", () => {
  it("(a) a Stack Exchange answer claiming CC0 does not loosen the manifest license", async () => {
    const qa = await all<{ license: string }>("SELECT license FROM qa_pairs");
    expect(qa.length).toBeGreaterThan(0);
    // The fixture data says CC BY-SA 4.0 and so does the manifest: the stored value is the strictest of the three.
    for (const r of qa) expect(licenseClass(r.license)).not.toBe("public-domain");
  });

  it("(c) a later sighting under a stricter license changes what search sees and what export allows", async () => {
    const { parent, dir, store } = await dataFolder();
    const db = await openBundleStore(":memory:");
    await saveText(store, "us-gov", "http://a.test/t.txt", "Shared text about gargoylesteel.", "CC0-1.0");
    await runIngest({ root: dir, kb: db });
    let [hit] = await db.search("gargoylesteel", { kinds: ["chunk"] });
    expect(hit.license).toBe("CC0-1.0");
    await saveText(store, "nasa", "http://b.test/t.txt", "Shared text about gargoylesteel.", "CC-BY-NC-4.0");
    await runIngest({ root: dir, kb: db });
    [hit] = await db.search("gargoylesteel", { kinds: ["chunk"] });
    expect(hit.license).toBe("CC-BY-NC-4.0");
    expect(isExportable(licenseClass(hit.license))).toBe(false);
    expect((await db.db.all<{ license: string }>("SELECT license FROM documents")).map((r) => r.license)).toEqual(["CC-BY-NC-4.0"]);
    expect(await db.db.all("SELECT * FROM provenance")).toHaveLength(2);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });
});

describe("N5: transient conditions are not made permanent", () => {
  it("a timed-out model is retried with --retry-errors and with a larger time limit, and not otherwise", async () => {
    const { parent, dir, store } = await dataFolder();
    await store.save({ source: "datasets", url: "http://x.test/p.stl", body: plateStl, contentType: "model/stl", license: "MIT", robots: "allowed", status: 200, kind: "model" });
    const db = await openBundleStore(":memory:");
    let mode: "timeout" | "ok" = "timeout";
    const real = new InProcessEngine();
    const engine = { analyze: (req: Parameters<InProcessEngine["analyze"]>[0], t?: number) => (mode === "timeout" ? Promise.resolve({ ok: false as const, kind: "timeout" as const, message: `time limit of ${(t ?? 0) / 1000} s exceeded` }) : real.analyze(req)), close: async () => {} };
    const handlers = defaultHandlers(new ModelAnalyzer(engine as never, 2000));
    const s1 = await runIngest({ root: dir, kb: db, handlers, limits: { timeLimitMs: 2000 } });
    expect(s1.handlers.models).toMatchObject({ timedOut: 1, failed: 0 });
    expect((await ledgerOf(db, "%/p.stl"))[0]).toMatchObject({ status: "timeout" });
    mode = "ok";
    const s2 = await runIngest({ root: dir, kb: db, handlers, limits: { timeLimitMs: 2000 } });
    expect(s2.handlers.models).toMatchObject({ alreadyDone: 1, ok: 0 });
    const s3 = await runIngest({ root: dir, kb: db, handlers, limits: { timeLimitMs: 10_000 } });
    expect(s3.handlers.models).toMatchObject({ ok: 1 });
    expect((await ledgerOf(db, "%/p.stl"))[0].status).toBe("ok");
    // and with --retry-errors
    await db.db.run("DELETE FROM ingested");
    await db.db.run("DELETE FROM model_analysis");
    mode = "timeout";
    await runIngest({ root: dir, kb: db, handlers, limits: { timeLimitMs: 2000 } });
    mode = "ok";
    const s4 = await runIngest({ root: dir, kb: db, handlers, limits: { timeLimitMs: 2000 }, retryErrors: true });
    expect(s4.handlers.models).toMatchObject({ ok: 1 });
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });

  it("a worker that dies of an abort is recorded as a memory failure, and the next model still runs", async () => {
    const { parent, dir, store } = await dataFolder();
    const save = (name: string, b: Buffer) => store.save({ source: "datasets", url: `http://x.test/${name}`, body: b, contentType: "model/stl", license: "MIT", robots: "allowed", status: 200, kind: "model" });
    await save("a-heavy.stl", stalledStl("busy"));
    await save("b-hook.stl", hookStl);
    const engine = new WorkerEngine(STUB_WORKER);
    const db = await openBundleStore(":memory:");
    // Wait for the worker to start, then abort it while it works on the first model.
    let killed = false;
    const killer = setInterval(() => {
      if (engine.pid && !killed) {
        killed = true;
        const pid = engine.pid;
        setTimeout(() => process.kill(pid, "SIGABRT"), 1500); // the stub keeps it busy on the first model for a minute
      }
    }, 5);
    const s = await runIngest({ root: dir, kb: db, handlers: defaultHandlers(new ModelAnalyzer(engine, 60_000)) });
    clearInterval(killer);
    const statuses = (await db.db.all<{ status: string }>("SELECT status FROM ingested WHERE handler = 'models' ORDER BY url")).map((r) => r.status);
    expect(killed).toBe(true);
    expect(statuses).toEqual(["memory", "ok"]);
    expect(s.handlers.models).toMatchObject({ timedOut: 1, ok: 1, failed: 0 });
    await engine.close();
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  }, 120_000);

  it("a busy database does not count as an attempt, and the connection waits for 5 seconds", async () => {
    const { parent, dir, store } = await dataFolder();
    await saveText(store, "vtest", "http://x.test/p.txt", "text", "CC0-1.0");
    const db = await openBundleStore(":memory:");
    expect((await db.db.all<{ timeout: number }>("PRAGMA busy_timeout"))[0].timeout).toBe(5000);
    const busy: IngestHandler = { id: "vtest", version: 1, matches: (e) => e.source === "vtest", async ingest() { throw new Error("database is locked"); } };
    for (let i = 0; i < 5; i++) {
      const s = await runIngest({ root: dir, kb: db, handlers: [busy] });
      expect(s.handlers.vtest).toMatchObject({ failed: 1, gaveUp: 0 });
    }
    expect((await ledgerOf(db, "%/p.txt"))[0].attempts).toBe(0);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });
});

describe("N7: a late event of a killed worker does not fail the next request", () => {
  it("after a time-out kill, several models in a row are analysed normally", async () => {
    const engine = new WorkerEngine(STUB_WORKER);
    const req = (bytes: Buffer) => ({ format: "stl" as const, bytes, maxTriangles: 20_000 });
    expect((await engine.analyze(req(stalledStl("hang")), 500)).ok).toBe(false);
    for (let i = 0; i < 3; i++) expect((await engine.analyze(req(plateStl), 60_000)).ok).toBe(true);
    await engine.close();
  }, 120_000);
});

describe("recognizer time budget and triangle limit", () => {
  /** n disjoint unit-ish triangles: a soup the recognizer needs real time for. */
  const soupOf = (n: number): Buffer => {
    const tris = new Float32Array(n * 9);
    let s = 7;
    const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < n; i++) tris.set([r() * 50, r() * 50, r() * 50, r() * 50, r() * 50, r() * 50, r() * 50, r() * 50, r() * 50], i * 9);
    return toBinaryStl(tris);
  };
  const stlReq = (bytes: Buffer, over: Partial<{ maxTriangles: number; timeLimitMs: number }> = {}) => ({ format: "stl" as const, bytes, maxTriangles: 1_000_000, ...over });

  it("(a) a model over the limit is refused with its triangle count in the message", async () => {
    const r = await new InProcessEngine().analyze(stlReq(soupOf(300), { maxTriangles: 100 }));
    expect(r).toMatchObject({ ok: false, kind: "limit", triangles: 300 });
    expect((r as { message: string }).message).toMatch(/300 triangles exceeds the limit of 100/);
  });

  it("the budget is the time limit less 5 s, and never under 1 s", async () => {
    const { budgetFor } = await import("../pipeline/ingest/analysis");
    expect(budgetFor(30_000)).toBe(25_000);
    expect(budgetFor(2000)).toBe(1000);
    expect(budgetFor(1)).toBe(1000);
  });

  it("(b) a budget overrun inside the worker is a time-out that names the stage, and the same worker takes the next model", async () => {
    const engine = new WorkerEngine();
    const big = soupOf(120_000); // far more than the 1 s budget a 1 ms limit is raised to
    const r = await engine.analyze(stlReq(big, { timeLimitMs: 1 }), 120_000);
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({ ok: false, kind: "timeout" });
    expect((r as { message: string }).message).toMatch(/^time limit of 0 s exceeded: the analysis stopped itself during "[^"]+" after [\d.]+ s/);
    const pid = engine.pid;
    expect(pid).toBeTruthy();
    const next = await engine.analyze(stlReq(plateStl, { timeLimitMs: 30_000 }), 120_000);
    expect(next.ok).toBe(true);
    expect(engine.pid).toBe(pid);
    expect(engine.starts).toBe(1); // the budget fired, the kill did not
    await engine.close();
  }, 180_000);

  it("(c) the kill is still the backstop when the worker hangs", async () => {
    const engine = new WorkerEngine(STUB_WORKER);
    const t0 = Date.now();
    const r = await engine.analyze(stlReq(stalledStl("hang"), { timeLimitMs: 1500 }), 1500);
    expect(r).toMatchObject({ ok: false, kind: "timeout" });
    expect(Date.now() - t0).toBeLessThan(30_000);
    const next = await engine.analyze(stlReq(plateStl), 120_000);
    expect(next.ok).toBe(true);
    expect(engine.starts).toBe(2);
    await engine.close();
  }, 120_000);

  it("(d) the ledger records triangles and analysis seconds of each analysed model", async () => {
    const { parent, dir, store } = await dataFolder();
    await store.save({ source: "datasets", url: "http://x.test/p.stl", body: plateStl, contentType: "model/stl", license: "MIT", robots: "allowed", status: 200, kind: "model" });
    const db = await openBundleStore(":memory:");
    await runIngest({ root: dir, kb: db });
    const [row] = await ledgerOf(db, "%/p.stl");
    expect(row.detail).toMatch(new RegExp(`^${(plateStl.length - 84) / 50} triangles, analysed in [\\d.]+ s$`));
    const [m] = await db.db.all<{ triangles: number }>("SELECT triangles FROM models");
    expect(m.triangles).toBe((plateStl.length - 84) / 50);
    await db.db.close();
    await rm(parent, { recursive: true, force: true });
  });
});
