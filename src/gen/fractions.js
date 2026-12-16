// @ts-check
/**
 * Fractions mode (§4.6). Exact numerator/denominator integer arithmetic.
 *
 * Operands are proper fractions x/y, y ∈ [2..12], x ∈ [1..y−1]. Operands are
 * drawn in lowest terms (2/4 is re-drawn): the answer has to be reduced, so
 * showing unreduced operands would be inconsistent.
 *  +, ×, ÷ are computed directly; − is addition run backwards, so answers are positive.
 * Canonical answer: p/q in lowest terms, or p when q = 1. Improper is allowed (7/6).
 * Display: the slash is padded with thin spaces ("3 / 4" using U+2009), which
 * keeps it visually tighter than the operator spacing.
 */
import { randInt, pick } from '../rng.js';
import { gcd } from '../util.js';
import { OP_SYM, THIN, opsOf } from './common.js';

/** @typedef {{ n: number, d: number }} Frac */

/** @param {number} n @param {number} d @returns {Frac} */
export function reduce(n, d) {
  const g = gcd(n, d) || 1;
  return { n: n / g, d: d / g };
}

/** Canonical answer string. @param {Frac} f */
export function fracAnswer(f) {
  const r = reduce(f.n, f.d);
  return r.d === 1 ? String(r.n) : `${r.n}/${r.d}`;
}

/** Display string (thin-spaced slash). @param {Frac} f */
export function fracShow(f) {
  const r = reduce(f.n, f.d);
  return r.d === 1 ? String(r.n) : `${r.n}${THIN}/${THIN}${r.d}`;
}

/** @param {import('../rng.js').Rng} rng @returns {Frac} */
function proper(rng) {
  for (;;) {
    const d = randInt(rng, 2, 12), n = randInt(rng, 1, d - 1);
    if (gcd(n, d) === 1) return { n, d };
  }
}

/** @param {Frac} a @param {Frac} b */
const add = (a, b) => reduce(a.n * b.d + b.n * a.d, a.d * b.d);

/** @param {import('./common.js').Config} cfg @param {import('../rng.js').Rng} rng */
export function gen(cfg, rng) {
  const op = pick(rng, opsOf(cfg));
  const a = proper(rng), b = proper(rng);
  switch (op) {
    case 'add': return { prompt: `${fracShow(a)} + ${fracShow(b)}`, answer: fracAnswer(add(a, b)) };
    case 'sub': return { prompt: `${fracShow(add(a, b))} ${OP_SYM.sub} ${fracShow(a)}`, answer: fracAnswer(b) };
    case 'mul': return { prompt: `${fracShow(a)} ${OP_SYM.mul} ${fracShow(b)}`, answer: fracAnswer({ n: a.n * b.n, d: a.d * b.d }) };
    default: return { prompt: `${fracShow(a)} ${OP_SYM.div} ${fracShow(b)}`, answer: fracAnswer({ n: a.n * b.d, d: a.d * b.n }) };
  }
}

const F = `(\\d+(?:${THIN}/${THIN}\\d+)?)`;
const RE = new RegExp(`^${F} ([+−×÷]) ${F}$`);
/** @param {string} s */
const den = (s) => (s.includes('/') ? Number(s.split('/')[1]) : 1);

/** Category = op + whether the two denominators share a factor. @param {string} prompt */
export function category(prompt) {
  const m = RE.exec(prompt);
  if (!m || !prompt.includes('/')) return null;
  const shared = gcd(den(m[1]), den(m[3])) > 1;
  return `${m[2]} ${shared ? 'shared factor' : 'coprime'}`;
}

/** @param {string} prompt */
export function factKey(prompt) { return prompt.replace(/\s/g, ''); }

/** @type {import('./common.js').Mode} */
export default {
  id: 'fractions', label: 'Fractions', pattern: /^\d*\/?\d*$/, extraKeys: '/',
  hasOps: true, facts: false, gen, category, factKey,
};
