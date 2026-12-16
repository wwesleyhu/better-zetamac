// @ts-check
/**
 * Decimals mode (§4.3). All arithmetic is on scaled integers: a number is
 * { m: mantissa, d: decimal places }, so 0.05 = { m: 5, d: 2 }. No floats.
 *
 *  ×: m₁ ∈ [2..12], m₂ ∈ [2..100], d₁, d₂ ∈ {0,1,2}, at least one non-zero.
 *  ÷: multiplication run backwards: (x·y) ÷ x = y.
 *  +: m ∈ [1..999], d ∈ {1,2} for each operand.
 *  −: addition run backwards, so answers are never negative.
 *
 * An operand with d > 0 and a mantissa ending in 0 (e.g. {10, 1} = "1") is
 * re-drawn so the number shown really has d decimal places. Otherwise "1.0"
 * would display as "1" and the "at least one decimal" rule would be broken.
 */
import { randInt, pick } from '../rng.js';
import { OP_SYM, opsOf } from './common.js';

/** @typedef {{ m: number, d: number }} Dec */

/**
 * Canonical decimal string: trailing zeros removed, no trailing dot, leading 0.
 * @param {Dec} x
 */
export function decToString({ m, d }) {
  const s = String(m).padStart(d + 1, '0');
  const int = s.slice(0, s.length - d);
  const frac = s.slice(s.length - d).replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

/** @param {Dec} a @param {Dec} b @returns {Dec} */
export function decMul(a, b) { return { m: a.m * b.m, d: a.d + b.d }; }

/** @param {Dec} a @param {Dec} b @returns {Dec} */
export function decAdd(a, b) {
  const d = Math.max(a.d, b.d);
  return { m: a.m * 10 ** (d - a.d) + b.m * 10 ** (d - b.d), d };
}

/** @param {import('../rng.js').Rng} rng @param {number} lo @param {number} hi @param {number[]} places */
function draw(rng, lo, hi, places) {
  for (;;) {
    const x = { m: randInt(rng, lo, hi), d: pick(rng, places) };
    if (x.d === 0 || x.m % 10 !== 0) return x;
  }
}

/** @param {import('./common.js').Config} cfg @param {import('../rng.js').Rng} rng */
export function gen(cfg, rng) {
  const op = pick(rng, opsOf(cfg));
  if (op === 'mul' || op === 'div') {
    let x, y;
    do { x = draw(rng, 2, 12, [0, 1, 2]); y = draw(rng, 2, 100, [0, 1, 2]); } while (x.d === 0 && y.d === 0);
    const p = decMul(x, y);
    return op === 'mul'
      ? { prompt: `${decToString(x)} ${OP_SYM.mul} ${decToString(y)}`, answer: decToString(p) }
      : { prompt: `${decToString(p)} ${OP_SYM.div} ${decToString(x)}`, answer: decToString(y) };
  }
  const a = draw(rng, 1, 999, [1, 2]), b = draw(rng, 1, 999, [1, 2]);
  const s = decAdd(a, b);
  return op === 'add'
    ? { prompt: `${decToString(a)} + ${decToString(b)}`, answer: decToString(s) }
    : { prompt: `${decToString(s)} ${OP_SYM.sub} ${decToString(a)}`, answer: decToString(b) };
}

const RE = /^(\d+(?:\.\d+)?) ([+−×÷]) (\d+(?:\.\d+)?)$/;
/** @param {string} s */
const places = (s) => (s.includes('.') ? s.length - s.indexOf('.') - 1 : 0);

/** Category = operation + decimal places of each operand, e.g. "× 2·1 dp". @param {string} prompt */
export function category(prompt) {
  const m = RE.exec(prompt);
  if (!m) return null;
  return `${m[2]} ${places(m[1])}·${places(m[3])} dp`;
}

/** @param {string} prompt */
export function factKey(prompt) { return prompt.replace(/\s/g, ''); }

/** @type {import('./common.js').Mode} */
export default {
  id: 'decimals', label: 'Decimals', pattern: /^\d*\.?\d*$/, extraKeys: '.',
  hasOps: true, facts: false, gen, category, factKey,
};
