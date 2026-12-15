// Deterministic string hashing and a seeded generator, the same on every machine.
// Hashes name things; they never decide identity.

/** 64-bit FNV-1a computed as two independent 32-bit lanes, as 16 hex digits. */
export function hash64(text: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
    h2 = (h2 ^ (h2 >>> 15)) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A short human-readable code (Crockford base 32) from a hash. */
export function shortCode(text: string, chars = 10): string {
  const h = hash64(text);
  let out = "";
  // 16 hex digits = 64 bits; take 5 bits at a time.
  let bits = BigInt(`0x${h}`);
  for (let i = 0; i < chars; i++) {
    out += CROCKFORD[Number(bits & 31n)];
    bits >>= 5n;
  }
  return `${out.slice(0, chars / 2)}-${out.slice(chars / 2)}`;
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
