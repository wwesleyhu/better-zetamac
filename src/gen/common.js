// @ts-check
/**
 * Shared vocabulary for generators.
 *
 * Every generator is a pure function `gen(config, rng) → { prompt, answer }`:
 *  - `prompt` is the exact display string. It is also what gets stored in the
 *    game record, so stats can re-derive categories and facts from it.
 *  - `answer` is the canonical string the input must equal exactly.
 *
 * Operators use typographic glyphs; answers are typed with ASCII.
 */

/** @typedef {'add'|'sub'|'mul'|'div'} Op */
/** @typedef {{ prompt: string, answer: string }} Problem */
/** @typedef {[number, number]} Range closed integer range [lo, hi] */
/**
 * @typedef {object} Config
 * @property {string[]} modes
 * @property {Op[]} [ops]
 * @property {{ add?: [Range, Range], mul?: [Range, Range] }} [ranges]
 * @property {number} durationS
 */
/**
 * @typedef {object} Mode
 * @property {string} id
 * @property {string} label
 * @property {RegExp} pattern     whitelist for the whole input value
 * @property {string} extraKeys   answer keys besides 0–9
 * @property {boolean} hasOps     whether + − × ÷ checkboxes apply
 * @property {boolean} facts      integer facts → "slowest facts" list applies
 * @property {(cfg: Config, rng: import('../rng.js').Rng, ctx?: any) => Problem} gen
 * @property {(prompt: string) => string | null} category  null = not this mode's prompt
 * @property {(prompt: string) => string} factKey
 */

export const MINUS = '−'; // true minus sign, display only
export const THIN = ' ';  // thin space, used around the fraction slash

/** @type {Record<Op, string>} */
export const OP_SYM = { add: '+', sub: MINUS, mul: '×', div: '÷' };
/** @type {Record<string, Op>} */
export const SYM_OP = { '+': 'add', [MINUS]: 'sub', '×': 'mul', '÷': 'div' };
/** @type {readonly Op[]} */
export const ALL_OPS = ['add', 'sub', 'mul', 'div'];

/** Zetamac's default ranges (verified against arithmetic.zetamac.com's settings form). */
export const ZETAMAC_RANGES = Object.freeze({
  add: /** @type {[Range, Range]} */ ([[2, 100], [2, 100]]),
  mul: /** @type {[Range, Range]} */ ([[2, 12], [2, 100]]),
});

/** Ops enabled in a config, defaulting to all four. @param {Config} cfg @returns {readonly Op[]} */
export function opsOf(cfg) {
  return cfg.ops && cfg.ops.length ? cfg.ops : ALL_OPS;
}

/**
 * Fact key for "a op b": `+` and `×` operands sorted so 7×8 ≡ 8×7; `−` and `÷` keep their order.
 * @param {string} a @param {string} sym @param {string} b @param {(s: string) => number} toNum
 */
export function orderedFact(a, sym, b, toNum) {
  if ((sym === '+' || sym === '×') && toNum(a) > toNum(b)) [a, b] = [b, a];
  return `${a}${sym}${b}`;
}
