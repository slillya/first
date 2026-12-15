// Seen-before counts wiring, specification 4 and 5: the card read from the hand-case tables, and the tool without data.
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { KnowledgeStore } from "../knowledge/store";
import { buildCounts } from "../pipeline/counts/build";
import { CARD_CAVEAT, MESH_NOT_COUNTED, seenBeforeCard, type PartAnalysis } from "../pipeline/counts/card";
import { addFake, holding, memoryBodies, openMemoryDb } from "../pipeline/counts/testkit";
import { CALIBRATION_STATEMENT } from "../src/standards";
import { callTool, createTools, type ToolEnv } from "../server/mcp/tools";

const small = { minDesigns: 4, minOrigins: 2, minOriginsPerTail: 0.4 };
const KEY = "hole-size/5.1054";
const DIMS = [25.4, 12.7, 6.35, 50.8, 3.175, 76.2];
const filler = [7.7777, 7.7777, 7.7777, 7.7777, 7.7777, 12.3456, 12.3456, 12.3456, 12.3456, 12.3456];
const designs = [
  ["A", true], ["A", true], ["A", false], ["B", true], ["C", false], ["C", false], ["C", true], ["D", true], ["D", false],
] as const;

async function world(thresholds?: typeof small): Promise<KnowledgeStore> {
  const kb = await openMemoryDb();
  const bodies = new Map<string, Uint8Array>();
  let i = 0;
  for (const [origin, key] of designs) {
    i++;
    await addFake(kb, bodies, { box: [20 + i, 30 + 2 * i, 40 + 3 * i], holes: [...(key ? [5.1054] : []), ...filler], dims: DIMS }, holding(origin, { route: "browse" }));
  }
  await buildCounts(kb.db, { ...(thresholds ? { thresholds } : {}), bodyOf: memoryBodies(bodies) });
  return kb;
}

const part = (holes: number[], dims = DIMS, format: "step" | "stl" = "step"): PartAnalysis => ({ format, holes: holes.map((d) => ({ diameter: d, depth: 10, through: true })), dims, shapeKey: null });

describe("the card", () => {
  let kb: KnowledgeStore;
  beforeAll(async () => {
    kb = await world(small);
  });

  it("words the worked example, one block per key, with the caveat and the calibration once", async () => {
    const card = await seenBeforeCard(kb.db, part([5.1054, 5.1054, 7.7777, 20.1234]), { matchShape: false });
    expect(card.available).toBe(true);
    expect(card.part?.unitEvidence.unitSystem).toBe("inch");
    const b = card.blocks!;
    expect(b.map((x) => x.holes)).toEqual([2, 1, 1]);
    const first = b[0];
    expect(first.lines[0].startsWith("2 holes: ")).toBe(true);
    expect(first.lines.some((l) => l.startsWith("A guess (V0, guessed weights): "))).toBe(true);
    const coll = first.lines.find((l) => l.startsWith("Collected: "))!;
    expect(coll).toMatch(/^Collected: /);
    expect(first.stat?.gate).toBe("published");
    expect(first.stat?.estimate).toBeCloseTo(0.625, 9);
    expect(first.chance).toMatchObject({ h: 0, n: 90 });
    expect(first.lines.some((l) => l.includes(" Chance matches: a hole of no standard size lands in this 0.003 mm window in an estimated 0.11% of designs (from 0 of 90 holes"))).toBe(true);
    // a hole of no standard size, and one far from any
    expect(b.some((x) => x.countKey.kind === "off-size" && x.lines[1].includes("holes of no standard size are not counted by size"))).toBe(true);
    expect(card.caveat).toContain(CARD_CAVEAT);
    expect(card.caveat).toContain("0 files in this stratum could not be read and are not counted.");
    expect(card.calibration).toBe(CALIBRATION_STATEMENT);
  });

  it("says too few under the default thresholds, and nothing for a size nobody has", async () => {
    const dflt = await world();
    const card = await seenBeforeCard(dflt.db, part([5.1054]), { matchShape: false });
    const line = card.blocks![0].lines.find((l) => l.startsWith("Collected: "))!;
    expect(line).toContain("too few independent sightings (9 designs from 4 origins; a figure needs 30 designs from 10 origins)");
    expect(card.blocks![0].stat?.gate).toBe("too-few");
  });

  it("shows both unit systems, labelled, when the dimensions do not say", async () => {
    const card = await seenBeforeCard(kb.db, part([5.1054], [25.4, 12.7, 6.35]), { matchShape: false });
    expect(card.blocks!.map((x) => x.label)).toEqual(["if designed in inches", "if designed in millimetres"]);
  });

  it("does not count a mesh", async () => {
    const card = await seenBeforeCard(kb.db, part([5.1054], DIMS, "stl"), { matchShape: false });
    expect(card.caveat).toContain(MESH_NOT_COUNTED);
  });

  it("limits the blocks", async () => {
    const card = await seenBeforeCard(kb.db, part([5.1054, 7.7777, 12.3456]), { matchShape: false, maxKeys: 1 });
    expect(card.blocks).toHaveLength(1);
  });

  it("says so when nothing has been built", async () => {
    const empty = await openMemoryDb();
    const card = await seenBeforeCard(empty.db, part([5.1054]));
    expect(card.available).toBe(false);
  });
});

describe("the tool", () => {
  const root = mkdtempSync(join(tmpdir(), "counts-tool-"));
  const dataDir = join(root, "data");
  mkdirSync(dataDir);
  const env: ToolEnv = { dataDir, workDir: root, maxFileBytes: 5 * 1024 * 1024, reviewTimeoutMs: 60_000, maxStlTriangles: 200_000 };
  it("is registered and says available:false without a built database", async () => {
    const tools = createTools(env);
    expect(tools.map((t) => t.name)).toContain("part_seen_before");
    writeFileSync(join(root, "a.stl"), "solid a\nendsolid a\n");
    const r = await callTool(tools, "part_seen_before", { path: join(root, "a.stl") });
    expect(JSON.parse(r.text).available).toBe(false);
  });
  it("refuses paths and types as part_review does", async () => {
    const tools = createTools(env);
    writeFileSync(join(root, "n.txt"), "x");
    for (const p of ["/etc/passwd", join(root, "n.txt"), join(root, "missing.stl")]) {
      const r = await callTool(tools, "part_seen_before", { path: p });
      expect(r.isError, p).toBe(true);
    }
  });
});
