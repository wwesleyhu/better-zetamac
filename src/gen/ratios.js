// @ts-check
/**
 * Ratios mode (§4.5). a:b = (a·k):(b·k) with a, b, k ∈ [2..12]; the missing
 * term is in any of the four positions, so the answer is always a whole number.
 */
import { randInt } from '../rng.js';

/** @param {import('./common.js').Config} _cfg @param {import('../rng.js').Rng} rng */
export function gen(_cfg, rng) {
  const a = randInt(rng, 2, 12), b = randInt(rng, 2, 12), k = randInt(rng, 2, 12);
  const t = [a, b, a * k, b * k];
  const miss = randInt(rng, 0, 3);
  const s = t.map((x, i) => (i === miss ? '?' : String(x)));
  return { prompt: `${s[0]} : ${s[1]} = ${s[2]} : ${s[3]}`, answer: String(t[miss]) };
}

const RE = /^(\d+|\?) : (\d+|\?) = (\d+|\?) : (\d+|\?)$/;
const LABELS = ['? : b = c : d', 'a : ? = c : d', 'a : b = ? : d', 'a : b = c : ?'];

/** Category = position of the missing term. @param {string} prompt */
export function category(prompt) {
  const m = RE.exec(prompt);
  if (!m) return null;
  const i = m.slice(1).indexOf('?');
  return i < 0 ? null : LABELS[i];
}

/** @param {string} prompt */
export function factKey(prompt) { return prompt.replace(/\s/g, ''); }

/** @type {import('./common.js').Mode} */
export default {
  id: 'ratios', label: 'Ratios', pattern: /^\d*$/, extraKeys: '',
  hasOps: false, facts: true, gen, category, factKey,
};
