// Query normalisation shared by the SQLite store and the in-memory seed search:
// tokenising, stop words and a small domain synonym map, so a designer's words
// ("latch too stiff") reach rules written in handbook terms (snap, strain, force).

const STOP = new Set(
  "a an and are as at be but by can do does for from has have how i if in into is it its my of on or our so than that the their then there these this to too very was we what when where which while why will with would should could not no is".split(
    " ",
  ),
);

/** Each key expands to itself plus the listed terms. Lower case, single words. */
export const SYNONYMS: Record<string, string[]> = {
  latch: ["snap", "hook", "cantilever", "arm"],
  clip: ["snap", "hook", "cantilever", "arm"],
  catch: ["snap", "hook"],
  tab: ["snap", "cantilever", "arm"],
  snap: ["cantilever", "hook", "arm"],
  hook: ["snap", "arm"],
  finger: ["snap", "arm"],
  stiff: ["stiffness", "force", "strain", "thickness", "lengthen"],
  stiffer: ["stiffness", "force", "strain"],
  rigid: ["stiffness", "force"],
  hard: ["force", "mating"],
  fragile: ["strain", "break", "thin"],
  break: ["strain", "crack", "fragile"],
  breaks: ["strain", "crack"],
  snapped: ["strain", "crack"],
  crack: ["strain", "stress", "radius"],
  cracks: ["strain", "stress", "radius"],
  weak: ["strain", "thin", "strength"],
  flimsy: ["thin", "wall"],
  thin: ["wall", "thickness"],
  thick: ["wall", "thickness", "uniform"],
  wall: ["thickness"],
  printable: ["print", "fdm", "wall", "overhang"],
  print: ["fdm", "printed", "printing"],
  printed: ["fdm", "print"],
  "3d": ["print", "fdm"],
  mould: ["moulded", "injection", "molded", "mold"],
  mold: ["moulded", "injection", "mould"],
  molding: ["moulded", "injection"],
  moulding: ["moulded", "injection"],
  loose: ["clearance", "fit"],
  tight: ["clearance", "fit", "interference", "press"],
  bind: ["clearance", "fuse"],
  binds: ["clearance", "fuse"],
  jam: ["clearance", "fit"],
  clearance: ["fit", "gap"],
  gap: ["clearance"],
  fit: ["clearance", "tolerance"],
  hole: ["holes", "clearance"],
  screw: ["screws", "thread", "fastener", "clearance"],
  bolt: ["screw", "fastener", "clearance"],
  thread: ["engagement", "screw"],
  shaft: ["fit", "press"],
  pin: ["shaft", "fit", "press"],
  bearing: ["pv", "wear", "bearings"],
  wear: ["pv", "wears", "sliding"],
  rub: ["wear", "sliding"],
  sink: ["uniform", "wall"],
  warp: ["uniform", "wall"],
  draft: ["drafted"],
  undercut: ["side", "action", "window"],
  force: ["mating"],
  push: ["mating", "force"],
};

/** Most distinct query terms used. */
export const MAX_QUERY_TERMS = 40;

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+(?:[.-][a-z0-9]+)*/g) ?? []).flatMap((t) => (t.includes("-") ? [t, ...t.split("-")] : [t]));
}

/** Query terms after stop words and synonym expansion, de-duplicated. Original terms first. */
export function queryTerms(query: string): string[] {
  // A long query is cut: every term becomes an FTS clause and a synonym lookup.
  const base = [...new Set(tokenize(query).filter((t) => !STOP.has(t)))].slice(0, MAX_QUERY_TERMS);
  const out = new Set(base);
  // Own properties only: "constructor", "__proto__" and "toString" are ordinary words here.
  for (const t of base) if (Object.hasOwn(SYNONYMS, t)) for (const s of SYNONYMS[t]) out.add(s);
  return [...out];
}

/** FTS5 MATCH expression: OR of quoted terms with prefix matching. Empty string if nothing to search. */
export function ftsQuery(query: string): string {
  const terms = queryTerms(query)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter((t) => t.length > 1);
  return [...new Set(terms)].map((t) => `"${t}"*`).join(" OR ");
}

/** Reciprocal-rank fusion of several ranked id lists. */
export function rrf(lists: string[][], k = 60): Map<string, number> {
  const score = new Map<string, number>();
  for (const list of lists) list.forEach((id, rank) => score.set(id, (score.get(id) ?? 0) + 1 / (k + rank + 1)));
  return score;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}
