// Chunker: blocks of text with locators -> overlapping chunks of roughly 800 tokens.
// Pure and deterministic. Tokens are estimated as characters / 4.
import type { Block } from "./extract-text";

export interface Chunk {
  text: string;
  locator: string | null;
}

export interface ChunkOptions {
  /** Target chunk size in estimated tokens. */
  tokens?: number;
  /** Overlap between consecutive chunks in estimated tokens. */
  overlapTokens?: number;
}

export const estimateTokens = (s: string): number => Math.ceil(s.length / 4);

interface Unit {
  text: string;
  locator: string | null;
  /** Separator to put before this unit when it follows another in a chunk. */
  sep: string;
}

/** A short line with no sentence punctuation: treat as a heading that must stay with the next text. */
const isHeadingLike = (p: string): boolean => !p.includes("\n") && p.length <= 100 && !/[.!?:;,]$/.test(p);

const SENTENCE_END = /(?<=[.!?])\s+(?=["'(\[]?[A-Z0-9])/;

/** Split text longer than `max` at word boundaries (last resort when there is no sentence break). */
function hardSplit(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(" ", max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

function toUnits(blocks: Block[], max: number): Unit[] {
  const units: Unit[] = [];
  for (const b of blocks) {
    const paras = b.text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    let pendingHeading: string | null = null;
    paras.forEach((para, pi) => {
      const sep = units.length === 0 ? "" : pi === 0 ? "\n\n" : "\n\n";
      if (isHeadingLike(para) && pi < paras.length - 1) {
        pendingHeading = pendingHeading ? `${pendingHeading}\n\n${para}` : para;
        return;
      }
      const lead = pendingHeading ? `${pendingHeading}\n\n` : "";
      pendingHeading = null;
      const sentences = para.split(SENTENCE_END).flatMap((s) => hardSplit(s, max));
      sentences.forEach((s, si) => {
        // The heading rides with the first sentence of the paragraph that follows it.
        units.push({ text: si === 0 ? lead + s : s, locator: b.locator, sep: si === 0 ? sep : " " });
      });
    });
    if (pendingHeading) units.push({ text: pendingHeading, locator: b.locator, sep: units.length === 0 ? "" : "\n\n" });
  }
  return units;
}

export function chunkBlocks(blocks: Block[], opts: ChunkOptions = {}): Chunk[] {
  const max = (opts.tokens ?? 800) * 4;
  const overlap = (opts.overlapTokens ?? 100) * 4;
  // A heading glued to a sentence can exceed max slightly; keep room for it.
  const units = toUnits(blocks, Math.floor(max * 0.9));
  const chunks: Chunk[] = [];
  const len = (us: Unit[]) => us.reduce((n, u, i) => n + (i ? u.sep.length : 0) + u.text.length, 0);
  const render = (us: Unit[]) => us.map((u, i) => (i ? u.sep : "") + u.text).join("");

  let cur: Unit[] = [];
  let fresh = 0; // units in `cur` that are new (not overlap)
  for (const u of units) {
    if (cur.length && len([...cur, u]) > max) {
      chunks.push({ text: render(cur), locator: cur[0].locator });
      // Carry trailing units as overlap, as long as they stay near the overlap budget.
      const carry: Unit[] = [];
      for (let i = cur.length - 1; i > 0; i--) {
        if (len([cur[i], ...carry]) > overlap * 1.5) break;
        carry.unshift(cur[i]);
        if (len(carry) >= overlap) break;
      }
      // Keep the next chunk within bounds even with a big incoming unit.
      while (carry.length && len([...carry, u]) > max) carry.shift();
      cur = carry;
      fresh = 0;
    }
    cur.push(u);
    fresh++;
  }
  if (cur.length && fresh > 0) chunks.push({ text: render(cur), locator: cur[0].locator });
  return chunks;
}
