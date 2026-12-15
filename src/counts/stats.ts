// Numerical pieces of the seen-before estimator: a seeded generator, the normal and Student t quantiles, the Wilson
// score interval, the Kish effective sample size and a weighted percentile. Standard library only; every function is pure
// and deterministic.

/** Seeded uniform generator on [0, 1) (a 32-bit counter passed through an integer mixing function). */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    z = (z ^ (z >>> 16)) >>> 0;
    return z / 4294967296;
  };
}

// ln Gamma at a positive multiple of 1/2, exactly from the recurrences Gamma(x + 1) = x Gamma(x), Gamma(1) = 1,
// Gamma(1/2) = sqrt(pi). Used for the t distribution, which needs Gamma(df/2) and Gamma(1/2).
function lnGammaHalf(x: number): number {
  const twice = Math.round(2 * x);
  if (twice < 1 || Math.abs(2 * x - twice) > 1e-9) throw new Error(`lnGammaHalf needs a positive multiple of 1/2, got ${x}`);
  let acc = twice % 2 === 0 ? 0 : 0.5 * Math.log(Math.PI);
  for (let y = twice % 2 === 0 ? 1 : 0.5; y < x - 1e-9; y += 1) acc += Math.log(y);
  return acc;
}

// ln Gamma for any positive argument: exact at multiples of 1/2 (up to 400), else the Lanczos approximation
// (g = 7, nine terms; relative error near 1e-15), with the reflection-free shift to x >= 0.5.
const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
export function lnGamma(x: number): number {
  if (!(x > 0)) throw new Error(`lnGamma needs x > 0, got ${x}`);
  if (x >= 0.5 && x <= 400 && Math.abs(2 * x - Math.round(2 * x)) < 1e-12) return lnGammaHalf(Math.round(2 * x) / 2);
  if (x < 0.5) return lnGamma(x + 1) - Math.log(x);
  const y = x - 1;
  let a = LANCZOS[0];
  const t = y + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (y + i);
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(a);
}

// Regularized incomplete beta I_x(a, b) by its continued fraction, evaluated with the modified Lentz method; the
// symmetry I_x(a, b) = 1 - I_{1-x}(b, a) keeps x on the side where the fraction converges quickly.
export function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - incompleteBeta(1 - x, b, a);
  const lnFront = a * Math.log(x) + b * Math.log(1 - x) - (lnGamma(a) + lnGamma(b) - lnGamma(a + b)) - Math.log(a);
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  d = Math.abs(d) < tiny ? tiny : d;
  d = 1 / d;
  let f = d;
  for (let m = 1; m <= 500; m++) {
    // even step: m (b - m) x / ((a + 2m - 1)(a + 2m)); odd step: -(a + m)(a + b + m) x / ((a + 2m)(a + 2m + 1))
    for (const num of [(m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m)), (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1))]) {
      d = 1 + num * d;
      d = Math.abs(d) < tiny ? tiny : d;
      c = 1 + num / c;
      c = Math.abs(c) < tiny ? tiny : c;
      d = 1 / d;
      f *= c * d;
    }
    if (Math.abs(c * d - 1) < 1e-15) break;
  }
  return Math.exp(lnFront) * f;
}

/** Student t distribution function with df degrees of freedom (df a positive multiple of 1/2). */
export function tCdf(t: number, df: number): number {
  const tail = 0.5 * incompleteBeta(df / (df + t * t), df / 2, 0.5);
  return t >= 0 ? 1 - tail : tail;
}

/** Standard normal distribution function, as the limit of tCdf: Phi(z) = 1/2 + sign(z) P(1/2, z^2/2) / 2, with the
 * regularized lower incomplete gamma P(1/2, u) summed as its power series (adequate for |z| < 10). */
export function normalCdf(z: number): number {
  const u = (z * z) / 2;
  if (u > 50) return z > 0 ? 1 : 0;
  // P(a, u) = u^a e^-u / Gamma(a + 1) * sum_k u^k / ((a + 1)(a + 2)...(a + k)), a = 1/2
  let term = 1;
  let sum = 1;
  for (let k = 1; k < 400; k++) {
    term *= u / (0.5 + k);
    sum += term;
    if (term < 1e-17 * sum) break;
  }
  const p = Math.exp(0.5 * Math.log(u) - u - lnGammaHalf(1.5)) * sum;
  return z >= 0 ? 0.5 + 0.5 * p : 0.5 - 0.5 * p;
}

function bisect(f: (x: number) => number, target: number, lo: number, hi: number): number {
  for (let i = 0; i < 200 && hi - lo > 1e-13 * Math.max(1, Math.abs(hi)); i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const quantileCache = new Map<string, number>();
/** Upper quantile of the standard normal: z with Phi(z) = p, for 0.5 <= p < 1. */
export function normalQuantile(p: number): number {
  if (!(p >= 0.5 && p < 1)) throw new Error(`normalQuantile needs 0.5 <= p < 1, got ${p}`);
  const k = `n${p}`;
  let v = quantileCache.get(k);
  if (v === undefined) quantileCache.set(k, (v = bisect(normalCdf, p, 0, 10)));
  return v;
}
/** Upper quantile of Student t with df degrees of freedom, for 0.5 <= p < 1. df is rounded to a multiple of 1/2. */
export function tQuantile(p: number, df: number): number {
  if (!(p >= 0.5 && p < 1)) throw new Error(`tQuantile needs 0.5 <= p < 1, got ${p}`);
  if (!(df > 0)) throw new Error(`tQuantile needs df > 0, got ${df}`);
  const d = Math.max(0.5, Math.round(df * 2) / 2);
  if (d > 1e5) return normalQuantile(p);
  const k = `t${p}/${d}`;
  let v = quantileCache.get(k);
  if (v === undefined) quantileCache.set(k, (v = bisect((t) => tCdf(t, d), p, 0, 1e4)));
  return v;
}

/** Quantile of the beta distribution with shapes a, b > 0: x with I_x(a, b) = p, by bisection. */
export function betaQuantile(p: number, a: number, b: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 200 && hi - lo > 1e-15; i++) {
    const mid = (lo + hi) / 2;
    if (incompleteBeta(mid, a, b) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Korn-Graubard interval for a proportion p from a complex sample (Korn and Graubard 1998): Clopper-Pearson limits
 * on the effective size, itself scaled by the ratio of the normal to the t critical value, so that a small number of
 * independent units widens the interval:
 *   nStar = nEff (z / t_df)^2,  x = p nStar,
 *   lower = Beta^-1(alpha/2; x, nStar - x + 1) (0 when x = 0),  upper = Beta^-1(1 - alpha/2; x + 1, nStar - x) (1 when x = nStar).
 * With df infinite and nEff a whole number of independent trials this is the exact Clopper-Pearson interval. */
export function kornGraubard(p: number, nEff: number, df: number, level: number): [number, number] {
  if (!(nEff > 0)) throw new Error(`kornGraubard needs nEff > 0, got ${nEff}`);
  const z = normalQuantile((1 + level) / 2);
  const t = Number.isFinite(df) ? tQuantile((1 + level) / 2, df) : z;
  const nStar = nEff * (z / t) * (z / t);
  const x = Math.min(nStar, Math.max(0, p * nStar));
  const a = (1 - level) / 2;
  const lo = x <= 0 ? 0 : betaQuantile(a, x, nStar - x + 1);
  const hi = x >= nStar ? 1 : betaQuantile(1 - a, x + 1, nStar - x);
  return [lo, hi];
}

/** Wilson score interval for a proportion p observed on n (possibly effective, not whole) trials, critical value c:
 *   centre = (p + c^2 / 2n) / (1 + c^2 / n),   half width = c sqrt(p (1 - p) / n + c^2 / 4n^2) / (1 + c^2 / n). */
export function wilson(p: number, n: number, c: number): [number, number] {
  if (!(n > 0)) throw new Error(`wilson needs n > 0, got ${n}`);
  const c2n = (c * c) / n;
  const centre = (p + c2n / 2) / (1 + c2n);
  const half = (c * Math.sqrt((p * (1 - p)) / n + c2n / (4 * n))) / (1 + c2n);
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Kish effective sample size, (sum w)^2 / sum w^2. It assumes the weighted items are independent. */
export function kishEss(weights: readonly number[]): number {
  let s = 0;
  let s2 = 0;
  for (const w of weights) {
    s += w;
    s2 += w * w;
  }
  return s2 > 0 ? (s * s) / s2 : 0;
}

/** Weighted percentile, the inverse of the weighted distribution function: the smallest value v_i (values sorted
 * ascending) whose cumulative weight reaches q times the total weight. Weights of zero are allowed. */
export function weightedQuantileSorted(values: ArrayLike<number>, weights: ArrayLike<number>, q: number): number {
  let total = 0;
  for (let i = 0; i < weights.length; i++) total += weights[i];
  if (!(total > 0)) return NaN;
  const target = q * total * (1 - 1e-12);
  let cum = 0;
  for (let i = 0; i < values.length; i++) {
    cum += weights[i];
    if (weights[i] > 0 && cum >= target) return values[i];
  }
  for (let i = values.length - 1; i >= 0; i--) if (weights[i] > 0) return values[i];
  return NaN;
}

/** Weighted percentile of unsorted (value, weight) pairs; see weightedQuantileSorted. */
export function weightedQuantile(values: readonly number[], weights: readonly number[], q: number): number {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b] || a - b);
  return weightedQuantileSorted(order.map((i) => values[i]), order.map((i) => weights[i]), q);
}

/** Median of a non-empty list (mean of the two middle values for an even count). */
export function median(xs: readonly number[]): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}
