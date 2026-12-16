// @ts-check
/**
 * Percentages mode (§4.4). p ∈ [1..100]; n = k · 100/gcd(p,100) with n ≤ 1000,
 * so a = p·n/100 is always a whole number. Three forms, chosen uniformly.
 */
import { randInt } from '../rng.js';
import { gcd } from '../util.js';

/** @param {import('./common.js').Config} _cfg @param {import('../rng.js').Rng} rng */
export function gen(_cfg, rng) {
  const p = randInt(rng, 1, 100);
  const step = 100 / gcd(p, 100);
  const n = step * randInt(rng, 1, Math.floor(1000 / step));
  const a = (p * n) / 100;
  switch (randInt(rng, 0, 2)) {
    case 0: return { prompt: `${p}% of ${n}`, answer: String(a) };
    case 1: return { prompt: `${a} is ?% of ${n}`, answer: String(p) };
    default: return { prompt: `${a} is ${p}% of ?`, answer: String(n) };
  }
}

/** @param {string} prompt */
export function category(prompt) {
  if (/^\d+% of \d+$/.test(prompt)) return 'p% of n';
  if (/^\d+ is \?% of \d+$/.test(prompt)) return 'a is ?% of n';
  if (/^\d+ is \d+% of \?$/.test(prompt)) return 'a is p% of ?';
  return null;
}

/** @param {string} prompt */
export function factKey(prompt) { return prompt; }

/** @type {import('./common.js').Mode} */
export default {
  id: 'percent', label: 'Percentages', pattern: /^\d*$/, extraKeys: '',
  hasOps: false, facts: true, gen, category, factKey,
};
