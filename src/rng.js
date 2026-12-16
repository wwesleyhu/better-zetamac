// @ts-check
/**
 * Seeded PRNG + hashing helpers.
 *
 * mulberry32 is copied from bryc's reference implementation
 * (github.com/bryc/code/blob/master/jshash/PRNGs.md#mulberry32). It is a
 * 32-bit generator: fast, small, and good enough for picking arithmetic
 * problems. It is not suitable for anything security-related.
 */

/** @typedef {() => number} Rng  Returns a float in [0, 1). */

/**
 * @param {number} seed Any number; it is truncated to 32 bits, so Date.now() is fine.
 * @returns {Rng}
 */
export function mulberry32(seed) {
  let a = seed | 0;
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/**
 * Uniform integer in the closed range [lo, hi].
 * @param {Rng} rng @param {number} lo @param {number} hi
 */
export function randInt(rng, lo, hi) {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

/**
 * Uniform element of a non-empty array.
 * @template T @param {Rng} rng @param {readonly T[]} arr @returns {T}
 */
export function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

/**
 * FNV-1a 32-bit hash over the UTF-8 bytes of `str`, as 8 lowercase hex chars.
 * Offset basis 0x811c9dc5, prime 0x01000193 (the published FNV parameters).
 * @param {string} str
 */
export function fnv1a32(str) {
  const bytes = new TextEncoder().encode(str);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
