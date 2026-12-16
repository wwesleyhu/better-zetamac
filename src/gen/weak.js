// @ts-check
/**
 * Weak Facts mode (§7.6). With probability 0.7 the problem is drawn uniformly
 * from `ctx.weakFacts` (your 20 slowest Standard facts); otherwise it is a
 * normal Zetamac-default Standard problem. With no weak facts (fewer than 10
 * completed Standard games), it is plain Standard.
 */
import { pick } from '../rng.js';
import standard, { fromFactKey } from './standard.js';
import { ALL_OPS, ZETAMAC_RANGES } from './common.js';

export const WEAK_SHARE = 0.7;

/** @type {import('./common.js').Config} */
const STANDARD_CFG = { modes: ['standard'], ops: [...ALL_OPS], ranges: ZETAMAC_RANGES, durationS: 120 };

/**
 * @param {import('./common.js').Config} _cfg @param {import('../rng.js').Rng} rng
 * @param {{ weakFacts?: string[] }} [ctx]
 */
export function gen(_cfg, rng, ctx) {
  const facts = ctx?.weakFacts;
  if (facts && facts.length && rng() < WEAK_SHARE) {
    const p = fromFactKey(pick(rng, facts), rng);
    if (p) return p;
  }
  return standard.gen(STANDARD_CFG, rng);
}

/** @type {import('./common.js').Mode} */
export default {
  ...standard, id: 'weak', label: 'Weak Facts', hasOps: false, gen,
};
