// @ts-check
/**
 * Negatives mode (§4.2).
 *  + and −: a, b ∈ [−100..100] \ {−1, 0, 1}, computed directly.
 *  ×:       a ∈ [−12..12] \ {−1,0,1}, b ∈ [−100..100] \ {−1,0,1}.
 *  ÷:       multiplication run backwards.
 * Negative operands are shown as "(−8)" with a true minus; answers are typed with "-".
 */
import { randInt, pick } from '../rng.js';
import { MINUS, OP_SYM, opsOf, orderedFact } from './common.js';

/** Uniform integer in [−max..max] excluding −1, 0, 1. @param {import('../rng.js').Rng} rng @param {number} max */
function signed(rng, max) {
  const n = randInt(rng, 2, max);
  return rng() < 0.5 ? -n : n;
}

/** @param {number} n */
const show = (n) => (n < 0 ? `(${MINUS}${-n})` : String(n));
/** @param {number} n */
const ans = (n) => (n < 0 ? `-${-n}` : String(n)); // never "-0": 0 formats as "0"

/** @param {import('./common.js').Config} cfg @param {import('../rng.js').Rng} rng */
export function gen(cfg, rng) {
  const op = pick(rng, opsOf(cfg));
  if (op === 'add' || op === 'sub') {
    const a = signed(rng, 100), b = signed(rng, 100);
    const r = op === 'add' ? a + b : a - b;
    return { prompt: `${show(a)} ${OP_SYM[op]} ${show(b)}`, answer: ans(r) };
  }
  const a = signed(rng, 12), b = signed(rng, 100);
  return op === 'mul'
    ? { prompt: `${show(a)} ${OP_SYM.mul} ${show(b)}`, answer: ans(a * b) }
    : { prompt: `${show(a * b)} ${OP_SYM.div} ${show(a)}`, answer: ans(b) };
}

const NUM = `(\\(${MINUS}\\d+\\)|\\d+)`;
const RE = new RegExp(`^${NUM} ([+${MINUS}×÷]) ${NUM}$`);
/** @param {string} s */
const toNum = (s) => (s.startsWith('(') ? -Number(s.slice(2, -1)) : Number(s));

/** @param {string} prompt */
export function category(prompt) {
  const m = RE.exec(prompt);
  return m ? m[2] : null;
}

/** @param {string} prompt */
export function factKey(prompt) {
  const m = RE.exec(prompt);
  return m ? orderedFact(m[1], m[2], m[3], toNum) : prompt.replace(/\s/g, '');
}

/** @type {import('./common.js').Mode} */
export default {
  id: 'negatives', label: 'Negatives', pattern: /^-?\d*$/, extraKeys: '-',
  hasOps: true, facts: true, gen, category, factKey,
};
