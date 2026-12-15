// Likeness: a fixed-length vector for "looks like these" (nearest neighbours).
//
// Part 1 is the D2 shape distribution of Osada, Funkhouser, Chazelle and Dobkin
// ("Shape distributions", ACM Transactions on Graphics 21(4), 2002): the
// histogram of distances between random pairs of surface points.
// Normalisation: each distance is divided by the root-mean-square distance
// between two random surface points, which is exact from the surface second
// moment (E|x - y|^2 = 2 trace(S_surface) / area), so it carries no sampling
// noise and makes the histogram independent of size. 32 bins over [0, 3); the
// rare longer pairs go in the last bin. Bins hold the fraction of pairs.
// Part 2 is the natural logarithms of the seven scale-free numbers of the shape key.
//
// Points are drawn with a fixed seed, so the same mesh moved rigidly gives the same
// vector exactly; a fresh tessellation of the moved part gives the same vector up to
// sampling noise (measured in the tests).
import { sampleSurface, type Surface } from "./surface";

export const LIKENESS_BINS = 32;
export const LIKENESS_POINTS = 1536;
const RANGE = 3;
const SEED = 0x5eed1234;

export function d2Histogram(s: Surface, rmsPairDistance: number): number[] {
  const smp = sampleSurface(s, LIKENESS_POINTS, SEED);
  const h = new Array<number>(LIKENESS_BINS).fill(0);
  const p = smp.p;
  const k = LIKENESS_BINS / (RANGE * rmsPairDistance);
  let pairs = 0;
  for (let i = 0; i < smp.count; i++) {
    const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
    for (let j = i + 1; j < smp.count; j++) {
      const dx = p[3 * j] - x, dy = p[3 * j + 1] - y, dz = p[3 * j + 2] - z;
      const b = Math.min(LIKENESS_BINS - 1, Math.floor(Math.sqrt(dx * dx + dy * dy + dz * dz) * k));
      h[b]++;
      pairs++;
    }
  }
  return h.map((c) => c / pairs);
}

/** Likeness vector: 32 histogram fractions, then the logarithms of the 7 scale-free numbers. */
export function likenessVector(hist: number[], scaleFree: number[]): number[] {
  return [...hist, ...scaleFree.map((x) => Math.log(Math.max(x, 1e-300)))];
}

/**
 * Distance between two likeness vectors: L1 over the histogram (0 to 2) plus the sum of absolute
 * differences of the log scale-free numbers (each a relative difference). Both parts are dimensionless.
 */
export function likenessDistance(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new Error("likeness vectors of different lengths");
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d;
}
