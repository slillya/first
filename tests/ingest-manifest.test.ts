// Ingestion from the manifest (package 23), end to end on fixtures.
// Every service response below is SYNTHETIC: hand-written in the documented shape of the real
// service and served from a local fixture server on 127.0.0.1. Nothing here was recorded from a live service.
// The collectors run against that server into a temporary data folder, then the ingestion step reads the manifest.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { licenseClass } from "../knowledge/license";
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
import { reasonOf } from "../pipeline/ingest/handlers/github";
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
    const [d] = await all<{ uri: string; license: string }>("SELECT uri, license FROM documents WHERE id = ?", ["wikipedia:milling-machining"]);
    expect(d.uri).toBe(`${base}/wiki/Milling_(machining)?oldid=77`);
    expect(d.license).toBe("CC-BY-SA-4.0");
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

  it("a hit lets a caller see title and source id, but the store's SearchHit has no URL or license field", async () => {
    const hit = await find(LONG_WORD);
    expect(Object.keys(hit).sort()).toEqual(["id", "kind", "locator", "score", "source", "text", "title"]);
  });
});

describe("question and answer, failure and change rows", () => {
  it("only questions with an accepted answer become qa_pairs, with a two-chunk document and attribution", async () => {
    const rows = await all<Record<string, any>>("SELECT * FROM qa_pairs");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "se:3dprinting:11", site: "3dprinting", question_id: 11, score: 7, answer_score: 12, license: "CC-BY-SA-4.0", document_id: "se:3dprinting:11" });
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
    (await all<{ metrics: string }>("SELECT o.metrics FROM observations o JOIN models m ON m.id = o.model_id WHERE o.feature_type = ? AND m.uri LIKE ?", [type, modelLike])).map((r) => JSON.parse(r.metrics) as Record<string, number>);

  it("a binary STL plate: its two holes with diameters, depths and depth over diameter", async () => {
    const holes = (await metricRows("hole", "%Plate.STL")).sort((a, b) => b.diameter - a.diameter);
    expect(holes).toHaveLength(2);
    expect(holes[0].diameter).toBeCloseTo(6, 1);
    expect(holes[0].through).toBe(1);
    expect(holes[0].depthOverDiameter).toBeCloseTo(1, 1);
    expect(holes[1].diameter).toBeCloseTo(5, 1);
    expect(holes[1].depth).toBeCloseTo(3, 1);
    expect(holes[1].through).toBe(0);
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
    expect(c.inWall).toBe(0);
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
    expect(m).toEqual({ module: 1.5, teeth: 24, helical: 1, nestedDepth: 2.25 });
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
      expect(r.handler_version).toBe(1);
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
    const s = await runIngest({ root: dir, kb: db, handlers: defaultHandlers(new ModelAnalyzer(loader)) });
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
