// The MCP server: tool list, calculations, knowledge tools without a bundle, part review and its path rules,
// and that the stdio server writes nothing but protocol messages to stdout.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../server/mcp/server";
import { callTool, createTools, type ToolEnv } from "../server/mcp/tools";
import * as F from "./fixtures/parts";

const root = mkdtempSync(join(tmpdir(), "mcp-test-"));
const dataDir = join(root, "data");
const otherDir = join(root, "other");
const env: ToolEnv = { dataDir, workDir: process.cwd(), maxFileBytes: 5 * 1024 * 1024 };
let client: Client;

beforeAll(async () => {
  mkdirSync(dataDir);
  mkdirSync(otherDir);
  await F.initKernel();
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(env).connect(a);
  client = new Client({ name: "test", version: "1" });
  await client.connect(b);
}, 60_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function call(name: string, args: Record<string, unknown>) {
  const r = (await client.callTool({ name, arguments: args })) as { content: { type: string; text: string }[]; isError?: boolean };
  expect(r.content[0].type).toBe("text");
  return { isError: r.isError === true, data: JSON.parse(r.content[0].text) as Record<string, any> };
}

describe("tool list", () => {
  it("lists the 13 tools, each with a JSON Schema", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["bench_run", "calc_describe", "calc_run", "calc_search", "kb_rules", "kb_search", "kb_stats", "material_get", "material_list", "part_review", "process_get", "process_search", "unit_convert"],
    );
    for (const t of tools) {
      expect(t.description?.length, t.name).toBeGreaterThan(20);
      expect(t.inputSchema.type).toBe("object");
    }
  });
});

describe("calculations", () => {
  it("calc_run reproduces the snap-fit reference strain of 4.219% for the 1.5 x 8 mm ABS tab with a 1.2 mm hook", async () => {
    const r = await call("calc_run", { id: "snapfit.strainAtRoot", args: { t: 1.5, y: 1.2, L: 8 } });
    expect(r.isError).toBe(false);
    expect(r.data.results.value.value).toBeCloseTo(0.0421875, 9);
    expect(r.data.results.value.unit).toBe("1");
    expect(r.data.inputs.t).toEqual({ value: 1.5, unit: "mm" });
    expect(r.data.keyed).toBe("plan-reference");
  });

  it("an unknown id is a tool error with suggestions", async () => {
    const r = await call("calc_run", { id: "snapfit.strainAtRot", args: {} });
    expect(r.isError).toBe(true);
    expect(r.data.suggestions).toContain("snapfit.strainAtRoot");
    expect(r.data.error).toMatch(/unknown calculation/);
  });

  it("a bad call lists every argument with its unit; a thrown range error reaches the caller as a tool error", async () => {
    const missing = await call("calc_run", { id: "snapfit.strainAtRoot", args: { t: 1.5 } });
    expect(missing.isError).toBe(true);
    expect(missing.data.error).toMatch(/L \[mm\]/);
    const range = await call("calc_run", { id: "machineelements.wahlFactor", args: { springIndex: 0.5 } });
    expect(range.isError).toBe(true);
    expect(range.data.error).toMatch(/failed:/);
  });

  it("search, describe and unit_convert", async () => {
    const s = await call("calc_search", { query: "snap fit strain" });
    expect(s.data.calcs.map((c: { id: string }) => c.id)).toContain("snapfit.strainAtRoot");
    const d = await call("calc_describe", { id: "snapfit.strainAtRoot" });
    expect(d.data.example.expect.value).toBeCloseTo(0.0421875, 9);
    expect((await call("unit_convert", { value: 1, from: "in", to: "mm" })).data.result).toBeCloseTo(25.4, 9);
    const bad = await call("unit_convert", { value: 1, from: "mm", to: "N" });
    expect(bad.isError).toBe(true);
    expect((await call("calc_run", { id: "snapfit.strainAtRoot", args: {}, extra: 1 })).isError).toBe(true);
  });
});

describe("knowledge and catalogs", () => {
  it("kb_rules works with no bundle and says where it answered from", async () => {
    const r = await call("kb_rules", { feature: "cantilever" });
    expect(r.isError).toBe(false);
    expect(r.data.mode).toBe("seed-only");
    expect(r.data.note).toMatch(/no knowledge bundle/);
    expect(r.data.rules.length).toBeGreaterThan(0);
    for (const rule of r.data.rules) expect(rule).toHaveProperty("status");
    const byMaterial = await call("kb_rules", { material: "abs", process: "im" });
    expect(byMaterial.data.count).toBeGreaterThan(0);
  });

  it("kb_search answers from seed rules without a bundle; kb_stats reports no bundle", async () => {
    const r = await call("kb_search", { query: "snap hook strain limit" });
    expect(r.data.mode).toBe("seed-only");
    expect(r.data.rules.length).toBeGreaterThan(0);
    expect(r.data.passages).toEqual([]);
    expect((await call("kb_stats", { featureType: "cantilever" })).data.available).toBe(false);
  });

  it("process and material tools keep the unverified markers and report unknown ids", async () => {
    const s = await call("process_search", { query: "injection moulding" });
    expect(s.data.processes[0]).toHaveProperty("verified");
    const g = await call("process_get", { id: s.data.processes[0].id });
    expect(g.data.entry.id).toBe(s.data.processes[0].id);
    expect((await call("process_get", { id: "nope" })).isError).toBe(true);
    expect((await call("material_list", {})).data.materials.length).toBeGreaterThan(5);
    expect((await call("material_get", { id: "ABS" })).data.material.id).toBe("abs");
    expect((await call("material_get", { id: "unobtainium" })).isError).toBe(true);
  });

  it("bench_run returns the table as JSON", async () => {
    const r = await call("bench_run", {});
    expect(r.data.totals.problems).toBeGreaterThan(0);
    expect(r.data.totals.failed).toBe(0);
  });
});

describe("part_review", () => {
  it("returns features and findings for an STL written from a fixture", async () => {
    const shape = F.hookedArm({ L: 8, b: 6, t: 1.5, H: 1.2, leadDeg: 30, returnDeg: 90 });
    const stl = Buffer.from(await shape.blobSTL({ tolerance: 0.02, angularTolerance: 0.15 }).arrayBuffer());
    const file = join(dataDir, "tab.stl");
    writeFileSync(file, stl);
    const r = await call("part_review", { path: file, material: "abs", process: "im" });
    expect(r.isError, JSON.stringify(r.data).slice(0, 300)).toBe(false);
    expect(r.data.file.format).toBe("stl");
    expect(r.data.part.features.some((f: { type: string }) => f.type === "cantilever")).toBe(true);
    expect(r.data.findingCount).toBeGreaterThan(0);
    expect(r.data.findings.some((f: { ruleId: string }) => f.ruleId === "snap.strain")).toBe(true);
    const bare = await call("part_review", { path: file });
    expect(bare.data.findingCount).toBe(0);
    expect(bare.data.note).toMatch(/material and process/);
  }, 60_000);

  it("refuses paths outside the allowed folders, wrong types, missing files and symlinks that leave", async () => {
    writeFileSync(join(otherDir, "x.stl"), "solid x\nendsolid x\n");
    writeFileSync(join(dataDir, "notes.txt"), "hello");
    symlinkSync(join(otherDir, "x.stl"), join(dataDir, "link.stl"));
    const tools = createTools({ ...env, workDir: dataDir });
    for (const p of [join(otherDir, "x.stl"), "../other/x.stl", "/etc/passwd", join(dataDir, "notes.txt"), join(dataDir, "missing.stl"), join(dataDir, "link.stl")]) {
      const r = await callTool(tools, "part_review", { path: p });
      expect(r.isError, p).toBe(true);
      expect(JSON.parse(r.text).error, p).toMatch(/refused/);
    }
  });

  it("refuses a file over the size limit", async () => {
    writeFileSync(join(dataDir, "big.stl"), Buffer.alloc(2048));
    const r = await callTool(createTools({ ...env, maxFileBytes: 1024 }), "part_review", { path: join(dataDir, "big.stl") });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/limit/);
  });
});

describe("stdio server", () => {
  it("writes nothing but protocol messages to stdout", async () => {
    const child = spawn(join(process.cwd(), "node_modules/.bin/tsx"), ["server/mcp/server.ts"], { cwd: process.cwd(), env: { ...process.env, DEZEIGNER_DATA: dataDir }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    const send = (m: object) => child.stdin.write(JSON.stringify(m) + "\n");
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "calc_run", arguments: { id: "snapfit.strainAtRoot", args: { t: 1.5, y: 1.2, L: 8 } } } });
    send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "part_review", arguments: { path: join(dataDir, "tab.stl"), material: "abs", process: "im" } } });
    const deadline = Date.now() + 50_000;
    while (!/"id":4/.test(out) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    child.kill();
    const lines = out.split("\n").filter((l) => l.trim());
    expect(lines.length).toBeGreaterThanOrEqual(4);
    for (const l of lines) {
      const m = JSON.parse(l);
      expect(m.jsonrpc).toBe("2.0");
    }
    expect(JSON.parse(lines.find((l) => /"id":4/.test(l))!).result.isError).toBeUndefined();
    expect(err).toMatch(/ready/);
  }, 60_000);
});
