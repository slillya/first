// Text extraction: Markdown, plain text, HTML and PDF -> blocks of text with a locator.
// Markdown, text and HTML use the nearest heading as locator; PDF uses the page number.
import { readFile } from "node:fs/promises";
import { extname } from "node:path";

export interface Block {
  text: string;
  locator: string | null;
}

export type DocKind = "markdown" | "text" | "html" | "pdf";

export function kindOf(path: string): DocKind {
  const ext = extname(path).toLowerCase();
  if (ext === ".pdf") return "pdf";
  if (ext === ".html" || ext === ".htm" || ext === ".xhtml") return "html";
  if (ext === ".md" || ext === ".markdown") return "markdown";
  if (ext === ".txt" || ext === "") return "text";
  throw new Error(`unsupported file type "${ext}" (use .md, .txt, .html or .pdf)`);
}

const HEADING_MARK = "\u0001";

/** Group lines into sections; each block starts with its heading line and carries it as locator. */
function sections(text: string, headingOf: (line: string) => string | null): Block[] {
  const blocks: Block[] = [];
  let heading: string | null = null;
  let body: string[] = [];
  const flush = () => {
    const t = body.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (t) blocks.push({ text: heading ? `${heading}\n\n${t}` : t, locator: heading });
    body = [];
  };
  let fence = false;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const h = fence ? null : headingOf(line);
    if (h) {
      flush();
      heading = h;
    } else body.push(line);
  }
  flush();
  return blocks;
}

export function markdownBlocks(text: string): Block[] {
  return sections(text, (l) => {
    const m = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(l);
    return m && m[1] ? m[1] : null;
  });
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', deg: "°", plusmn: "±", times: "×" };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Tolerant HTML to text: regex based, so unclosed or malformed tags never throw. */
export function htmlBlocks(html: string): Block[] {
  let s = html.replace(/<!--[\s\S]*?(-->|$)/g, " ").replace(/<!\[CDATA\[[\s\S]*?(\]\]>|$)/g, " ");
  // Drop whole elements that are not content. An unclosed one is dropped to the end of the input.
  for (const tag of ["script", "style", "noscript", "template", "svg", "nav", "footer", "aside", "form", "iframe", "head"])
    s = s.replace(new RegExp(`<${tag}\\b[\\s\\S]*?(?:<\\/${tag}\\s*>|$)`, "gi"), " ");
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)(?:<\/h\1\s*>|(?=<h[1-6]\b)|$)/gi, (_m, _l, inner: string) => `\n\n${HEADING_MARK}${inner.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()}\n\n`);
  s = s.replace(/<\/?(p|div|section|article|main|header|ul|ol|li|dl|dt|dd|table|tr|blockquote|pre|figure|figcaption|br|hr)\b[^>]*>/gi, "\n\n");
  s = s.replace(/<\/(td|th)\s*>/gi, " ").replace(/<[^>]*>/g, "");
  s = decodeEntities(s).replace(/[ \t\f\v ]+/g, " ").replace(/ *\n */g, "\n");
  return sections(s, (l) => (l.startsWith(HEADING_MARK) && l.length > 1 ? l.slice(1) : null));
}

/** Extract PDF text page by page; the locator is the page number. */
export async function pdfBlocks(data: Uint8Array): Promise<Block[]> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const { text } = await extractText(pdf, { mergePages: false });
  const blocks: Block[] = [];
  text.forEach((t, i) => {
    const clean = t.replace(/[ \t]+/g, " ").trim();
    if (clean) blocks.push({ text: clean, locator: `page ${i + 1}` });
  });
  return blocks;
}

export async function extractBlocks(data: Uint8Array | string, kind: DocKind): Promise<Block[]> {
  if (kind === "pdf") {
    if (typeof data === "string") throw new Error("PDF input must be bytes");
    return pdfBlocks(data);
  }
  const text = typeof data === "string" ? data : new TextDecoder("utf-8").decode(data);
  return kind === "html" ? htmlBlocks(text) : markdownBlocks(text);
}

/** Read a local file and return its text blocks in reading order. */
export async function extractText(path: string): Promise<Block[]> {
  return extractBlocks(await readFile(path), kindOf(path));
}
