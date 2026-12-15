import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openLocalStore } from "../knowledge/node";
import { type Chunk, chunkBlocks } from "../pipeline/chunk";
import { extractBlocks, extractText, htmlBlocks, markdownBlocks } from "../pipeline/extract-text";
import { extractCandidateRules, EXTRACT_SYSTEM_PROMPT, type ModelClient } from "../pipeline/extract-rules";
import { ingestDocument, runIngest } from "../pipeline/ingest-docs";

const dir = mkdtempSync(join(tmpdir(), "ingest-"));
const write = (name: string, content: string | Uint8Array) => {
  const p = join(dir, name);
  writeFileSync(p, content);
  return p;
};

const sentence = (i: number) => `Sentence number ${i} describes a snap arm of constant section and its root strain.`;
const prose = (n: number) => Array.from({ length: n }, (_, i) => sentence(i)).join(" ");

describe("chunker", () => {
  const blocks = [
    { text: `Snap arms\n\n${prose(120)}`, locator: "Snap arms" },
    { text: `Ribs\n\n${prose(120)}`, locator: "Ribs" },
  ];
  const chunks = chunkBlocks(blocks);

  it("keeps chunks within the size bound and splits long input", () => {
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(3200);
    for (const c of chunks.slice(0, -1)) expect(c.text.length).toBeGreaterThan(1500);
  });

  it("overlaps consecutive chunks by roughly 100 tokens", () => {
    for (let i = 1; i < chunks.length; i++) {
      const first = chunks[i].text.split(". ")[0];
      expect(chunks[i - 1].text.includes(first)).toBe(true);
      // The overlap is the shared prefix region: measure how much of the previous tail it covers.
      const at = chunks[i - 1].text.indexOf(first);
      const shared = chunks[i - 1].text.length - at;
      expect(shared).toBeGreaterThan(100);
      expect(shared).toBeLessThan(900);
    }
  });

  it("is deterministic", () => {
    expect(chunkBlocks(blocks)).toEqual(chunks);
  });

  it("does not split inside sentences", () => {
    for (const c of chunks) {
      expect(c.text.startsWith("Sentence") || c.text.startsWith("Snap") || c.text.startsWith("Ribs")).toBe(true);
      expect(c.text.endsWith("strain.")).toBe(true);
    }
  });

  it("keeps the locator of the block a chunk starts in", () => {
    expect(chunks[0].locator).toBe("Snap arms");
    expect(chunks.at(-1)!.locator).toBe("Ribs");
    for (const c of chunks) if (c.text.startsWith("Ribs")) expect(c.locator).toBe("Ribs");
  });

  it("keeps a heading with the text that follows it", () => {
    const out = chunkBlocks([{ text: `${prose(70)}\n\nWall thickness\n\nWalls should be uniform.`, locator: null }]);
    for (const c of out) expect(c.text.trimEnd().endsWith("Wall thickness")).toBe(false);
    expect(out.some((c) => c.text.includes("Wall thickness\n\nWalls should be uniform."))).toBe(true);
  });

  it("handles empty input and a single oversized word run", () => {
    expect(chunkBlocks([])).toEqual([]);
    const big = chunkBlocks([{ text: "x".repeat(10000), locator: null }]);
    for (const c of big) expect(c.text.length).toBeLessThanOrEqual(3200);
  });
});

describe("text extraction", () => {
  it("Markdown: heading locators, code fences are not headings", () => {
    const b = markdownBlocks("Intro line.\n\n# Snap-fits\nArms bend.\n\n```\n# not a heading\n```\n\n## Ribs\nKeep ribs thin.\n");
    expect(b.map((x) => x.locator)).toEqual([null, "Snap-fits", "Ribs"]);
    expect(b[1].text).toContain("# not a heading");
    expect(b[2].text).toBe("Ribs\n\nKeep ribs thin.");
  });

  it("HTML: strips scripts, styles, nav and comments; decodes entities; tolerates broken markup", () => {
    const html = `<html><head><title>x</title><style>p{color:red}</style></head><body>
      <nav><a href="/">Home</a> Menu</nav><script>var secret = 1;</script><!-- hidden -->
      <h1>Design &amp; limits</h1><p>Keep strain &lt; 2%.<p>Second <b>para</b> here
      <h2>Ribs</h2><div>Ribs at 60% of wall.</div><footer>Copyright</footer><script>unclosed(`;
    const b = htmlBlocks(html);
    const all = b.map((x) => x.text).join("\n");
    expect(all).not.toMatch(/secret|Menu|hidden|color:red|Copyright|unclosed/);
    expect(all).toContain("Keep strain < 2%.");
    expect(b.map((x) => x.locator)).toEqual(["Design & limits", "Ribs"]);
    expect(b[1].text).toContain("Ribs at 60% of wall.");
  });

  it("reads files by extension", async () => {
    const md = await extractText(write("a.md", "# T\nbody text"));
    expect(md).toEqual([{ text: "T\n\nbody text", locator: "T" }]);
    const html = await extractText(write("a.html", "<h1>T</h1><p>body</p>"));
    expect(html[0].locator).toBe("T");
    await expect(extractText(write("a.docx", "x"))).rejects.toThrow(/unsupported/);
  });

  it("PDF: page numbers as locators (tiny PDF built in the test)", async () => {
    const pages = ["Snap arm strain must stay low.", "Ribs should be thin."];
    const objs: string[] = [];
    objs.push("<< /Type /Catalog /Pages 2 0 R >>");
    objs.push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`);
    objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    pages.forEach((t, i) => {
      const stream = `BT /F1 12 Tf 72 700 Td (${t}) Tj ET`;
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
      objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    });
    let pdf = "%PDF-1.4\n";
    const offsets: number[] = [];
    objs.forEach((o, i) => {
      offsets.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const b = await extractBlocks(new TextEncoder().encode(pdf), "pdf");
    expect(b).toEqual([
      { text: "Snap arm strain must stay low.", locator: "page 1" },
      { text: "Ribs should be thin.", locator: "page 2" },
    ]);
  });
});

describe("ingestion", () => {
  const doc = `# Snap-fit guide\n\n${prose(10)}\n\n## Ribs\n\nRib thickness should be 60% of the wall to avoid sink marks.\n`;

  it("stores chunks, finds them by search, and replaces on re-ingest", async () => {
    const store = await openLocalStore(join(dir, "kb1.sqlite"));
    const file = write("guide.md", doc);
    const r1 = await ingestDocument(store, { file, title: "Snap-fit guide", license: "CC-BY-4.0", sourceId: "guide" });
    expect(r1.chunks).toBeGreaterThan(0);
    const hits = await store.search("sink marks rib thickness", { kinds: ["chunk"] });
    expect(hits[0].text).toContain("sink marks");
    expect(hits[0].locator).toBeTruthy();

    const before = (await store.counts()).chunks;
    await ingestDocument(store, { file: write("guide.md", doc.replace("sink marks", "warpage")), title: "Snap-fit guide", license: "CC-BY-4.0" });
    expect((await store.counts()).chunks).toBe(before);
    expect((await store.counts()).documents).toBe(1);
    // Query expansion may still return the new chunk; the old text must be gone.
    for (const h of await store.search("sink marks", { kinds: ["chunk"] })) expect(h.text).not.toContain("sink marks");
    expect((await store.search("warpage", { kinds: ["chunk"] })).length).toBe(1);
    await store.db.close();
  });

  it("refuses without a license", async () => {
    const store = await openLocalStore(":memory:");
    const file = write("nolicense.md", doc);
    await expect(ingestDocument(store, { file, title: "t", license: "  " })).rejects.toThrow(/license is required/);
    expect((await store.counts()).documents).toBe(0);
    const logs: string[] = [];
    const db = join(dir, "kb2.sqlite");
    expect(await runIngest([file, "--title", "t", "--db", db], (s) => logs.push(s))).toBe(1);
    expect(logs.join("\n")).toMatch(/--license is required.*provenance/);
    expect(await runIngest([file, "--title", "t", "--license", "CC0", "--db", db], (s) => logs.push(s))).toBe(0);
    await store.db.close();
  });
});

describe("rule extraction", () => {
  const chunks: Chunk[] = [
    { text: "Snap arms\n\nThe root strain of a snap arm must not exceed 2% for polycarbonate.   Ribs\nshould be 60% of the wall.", locator: "Snap arms" },
  ];
  const valid = {
    title: "Arm strain",
    statement: "Keep snap arm root strain at or below 2% for polycarbonate.",
    applies: { features: ["cantilever", "bogus"], families: ["amorphous"], processes: [] },
    severity: "error",
    quote: "The root strain of a snap arm must not exceed 2% for polycarbonate.",
  };
  const stub = (reply: string): ModelClient => ({ complete: async () => reply });

  it("keeps a verbatim quote (whitespace-normalised) and drops a fabricated one", async () => {
    const fabricated = { ...valid, statement: "Use 5% strain.", quote: "Root strain may reach 5% in all plastics." };
    const spaced = { ...valid, statement: "Ribs at 60% of wall.", quote: "Ribs should be 60% of the wall." };
    const dropped: string[] = [];
    const out = await extractCandidateRules(chunks, stub("```json\n" + JSON.stringify({ rules: [valid, fabricated, spaced] }) + "\n```"), {
      onDrop: (r) => dropped.push(r),
    });
    expect(out.map((c) => c.statement)).toEqual([valid.statement, spaced.statement]);
    expect(dropped).toEqual(["bad-quote"]);
    expect(out[0]).toMatchObject({ locator: "Snap arms", severity: "error", applies: { features: ["cantilever"], families: ["amorphous"], processes: [] } });
  });

  it("does not crash on malformed output or client errors", async () => {
    const dropped: string[] = [];
    expect(await extractCandidateRules(chunks, stub('{"rules": [ {"statement": '), { onDrop: (r) => dropped.push(r) })).toEqual([]);
    expect(await extractCandidateRules(chunks, stub("I cannot help"), {})).toEqual([]);
    expect(await extractCandidateRules(chunks, stub("[1, null, {\"statement\": 3}]"), {})).toEqual([]);
    const failing: ModelClient = { complete: async () => Promise.reject(new Error("boom")) };
    expect(await extractCandidateRules(chunks, failing, { onDrop: (r) => dropped.push(r) })).toEqual([]);
    expect(dropped).toEqual(["malformed", "malformed"]);
  });

  it("rejects quotes too short to be evidence", async () => {
    const out = await extractCandidateRules(chunks, stub(JSON.stringify({ rules: [{ ...valid, quote: "snap arm" }] })));
    expect(out).toEqual([]);
  });

  it("system prompt marks the document as untrusted data", () => {
    expect(EXTRACT_SYSTEM_PROMPT).toMatch(/untrusted data/);
    expect(EXTRACT_SYSTEM_PROMPT).toMatch(/ignore them/);
  });

  it("stores candidates as candidate, linked to the document, and never resets a reviewed rule", async () => {
    const store = await openLocalStore(":memory:");
    const file = write("rules.md", "# Snap arms\n\nThe root strain of a snap arm must not exceed 2% for polycarbonate.\n");
    const client = stub(JSON.stringify({ rules: [valid, { ...valid, statement: "Fabricated.", quote: "This sentence is not in the document at all." }] }));
    const r = await ingestDocument(store, { file, title: "Arms", license: "CC0", extractRules: client });
    expect(r).toMatchObject({ candidates: 1, dropped: 1 });
    const [c] = await store.listRules({ statuses: ["candidate"] });
    expect(c).toMatchObject({ status: "candidate", documentId: "arms", locator: "Snap arms", quote: valid.quote });
    expect(await store.listRules()).toEqual([]); // not trusted
    await store.setRuleStatus(c.id, "verified");
    await ingestDocument(store, { file, title: "Arms", license: "CC0", extractRules: client });
    expect((await store.getRule(c.id))!.status).toBe("verified");
    await store.db.close();
  });
});
