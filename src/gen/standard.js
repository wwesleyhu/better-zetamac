// @ts-check
/**
 * Standard mode — Zetamac parity.
 *
 * Verified against Zetamac's own game script (arithmetic.zetamac.com/dist/app.js):
 *  - the operation is chosen uniformly among the enabled ones;
 *  - `−` is addition run backwards: (a+b) − a = b, with a from the left `+` range;
 *  - `÷` is multiplication run backwards: (a·b) ÷ a = b, with a from the left `×` range;
 *    a divisor of 0 (possible with custom ranges) is re-drawn, as Zetamac does.
 */
import { randInt, pick } from '../rng.js';
import { OP_SYM, SYM_OP, ZETAMAC_RANGES, opsOf, orderedFact } from './common.js';

/** @typedef {import('./common.js').Config} Config */

/** @param {Config} cfg */
function rangesOf(cfg) {
  return {
    add: cfg.ranges?.add ?? ZETAMAC_RANGES.add,
    mul: cfg.ranges?.mul ?? ZETAMAC_RANGES.mul,
  };
}

/**
 * @param {Config} cfg @param {import('../rng.js').Rng} rng
 * @returns {import('./common.js').Problem}
 */
export function gen(cfg, rng) {
  const r = rangesOf(cfg);
  const ops = opsOf(cfg);
  for (;;) {
    const op = pick(rng, ops);
    const [L, R] = op === 'add' || op === 'sub' ? r.add : r.mul;
    const a = randInt(rng, L[0], L[1]);
    const b = randInt(rng, R[0], R[1]);
    switch (op) {
      case 'add': return { prompt: `${a} + ${b}`, answer: String(a + b) };
      case 'sub': return { prompt: `${a + b} ${OP_SYM.sub} ${a}`, answer: String(b) };
      case 'mul': return { prompt: `${a} ${OP_SYM.mul} ${b}`, answer: String(a * b) };
      case 'div':
        if (a === 0) continue;
        return { prompt: `${a * b} ${OP_SYM.div} ${a}`, answer: String(b) };
    }
  }
}

const RE = /^(\d+) ([+−×÷]) (\d+)$/;

/** Parse "a op b" into numbers; null if it isn't a Standard prompt. @param {string} prompt */
export function parse(prompt) {
  const m = RE.exec(prompt);
  return m ? { a: Number(m[1]), op: SYM_OP[m[2]], b: Number(m[3]) } : null;
}

/** @param {string} prompt */
export function category(prompt) {
  const m = RE.exec(prompt);
  return m ? m[2] : null;
}

/** @param {string} prompt */
export function factKey(prompt) {
  const m = RE.exec(prompt);
  return m ? orderedFact(m[1], m[2], m[3], Number) : prompt.replace(/\s/g, '');
}

/**
 * Render a stored fact key ("7×8", "63−28") back into a prompt. For `+` and `×`
 * the operand order is randomised, since the key stores them sorted.
 * @param {string} key @param {import('../rng.js').Rng} rng
 * @returns {import('./common.js').Problem | null}
 */
export function fromFactKey(key, rng) {
  const m = /^(\d+)([+−×÷])(\d+)$/.exec(key);
  if (!m) return null;
  let a = Number(m[1]), b = Number(m[3]);
  const op = SYM_OP[m[2]];
  if ((op === 'add' || op === 'mul') && rng() < 0.5) [a, b] = [b, a];
  const answer = op === 'add' ? a + b : op === 'sub' ? a - b : op === 'mul' ? a * b : a / b;
  if (!Number.isInteger(answer) || answer < 0) return null;
  return { prompt: `${a} ${m[2]} ${b}`, answer: String(answer) };
}

/** @type {import('./common.js').Mode} */
export default {
  id: 'standard', label: 'Standard', pattern: /^\d*$/, extraKeys: '',
  hasOps: true, facts: true, gen, category, factKey,
};
