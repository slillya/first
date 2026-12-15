// Family: a hash of the face graph that ignores face order, pose and dimensions.
// Nodes are faces labelled by surface type; edges join faces that share an edge,
// labelled convex, concave or smooth. Labels are refined by repeated relabelling
// from the neighbours (the Weisfeiler-Lehman test, Weisfeiler and Leman 1968;
// as a graph kernel: Shervashidze et al., JMLR 12, 2011), and the hash is taken
// over the multiset of labels from every round. Different graphs can share a
// hash in rare regular cases, so a Family match groups parts and proves nothing.
import { hash64 } from "./hash";

export type EdgeLabel = "convex" | "concave" | "smooth";

export interface FaceGraph {
  /** Surface type per face */
  kinds: string[];
  /** Adjacent face pairs with the kind of the shared edge (one entry per pair) */
  edges: { a: number; b: number; label: EdgeLabel }[];
}

export const FAMILY_ROUNDS = 4;

export function familyHash(g: FaceGraph, rounds = FAMILY_ROUNDS): string {
  const n = g.kinds.length;
  const nb: { label: EdgeLabel; to: number }[][] = Array.from({ length: n }, () => []);
  for (const e of g.edges) {
    if (e.a === e.b) continue;
    nb[e.a].push({ label: e.label, to: e.b });
    nb[e.b].push({ label: e.label, to: e.a });
  }
  let labels = g.kinds.map((k) => hash64(`k:${k}`));
  const all: string[] = [...labels];
  for (let r = 0; r < rounds; r++) {
    labels = labels.map((own, i) => {
      const around = nb[i].map((x) => `${x.label}/${labels[x.to]}`).sort();
      return hash64(`${own}|${around.join(",")}`);
    });
    all.push(...labels);
  }
  all.sort();
  return hash64(`faces:${n}|${all.join(";")}`);
}
