// @ts-check
/** Mode registry + helpers that work across one or more modes of a config. */
import standard from './standard.js';
import negatives from './negatives.js';
import decimals from './decimals.js';
import percent from './percent.js';
import ratios from './ratios.js';
import fractions from './fractions.js';
import weak from './weak.js';
import { pick } from '../rng.js';

/** @type {Record<string, import('./common.js').Mode>} */
export const MODES = { standard, negatives, decimals, percent, ratios, fractions, weak };

/** Modes that can be chosen in the Custom form (Weak Facts is preset-only). */
export const CUSTOM_MODES = ['standard', 'negatives', 'decimals', 'percent', 'ratios', 'fractions'];

/** @param {import('./common.js').Config} cfg */
export function modesOf(cfg) {
  return cfg.modes.map((id) => MODES[id]).filter(Boolean);
}

/**
 * A problem source for one game. It picks a mode uniformly, then calls that
 * mode's generator. It never returns the same prompt twice in a row (§3.2).
 * If a tiny custom config makes that impossible, it gives up after 100 tries
 * and allows the repeat rather than looping forever.
 * @param {import('./common.js').Config} cfg @param {import('../rng.js').Rng} rng @param {any} [ctx]
 */
export function problemSource(cfg, rng, ctx) {
  const modes = modesOf(cfg);
  if (!modes.length) throw new Error(`config has no known mode: ${cfg.modes}`);
  let prev = '';
  return function next() {
    let p;
    for (let i = 0; i < 100; i++) {
      p = pick(rng, modes).gen(cfg, rng, ctx);
      if (p.prompt !== prev) break;
    }
    prev = /** @type {import('./common.js').Problem} */ (p).prompt;
    return /** @type {import('./common.js').Problem} */ (p);
  };
}

/**
 * Input rules for a config: the extra answer keys besides 0–9, and a validator
 * for the whole value. A value is valid if any of the config's modes allows it
 * (e.g. Negatives allows "-" only first; Decimals allows one ".").
 * @param {import('./common.js').Config} cfg
 */
export function inputRules(cfg) {
  const modes = modesOf(cfg);
  const extra = [...new Set(modes.flatMap((m) => [...m.extraKeys]))].join('');
  return {
    extraKeys: extra,
    /** @param {string} v */
    valid: (v) => modes.some((m) => m.pattern.test(v)),
  };
}

/**
 * Normalize what was typed before comparing it with the canonical answer:
 * a leading "." gets a "0" in front (".006" → "0.006"). Nothing else is changed.
 * The comparison stays exact: "6/8" ≠ "3/4", "-0" ≠ "0", "2/1" ≠ "2".
 * @param {string} v
 */
export function normalizeAnswer(v) {
  return v.startsWith('.') ? `0${v}` : v;
}

/**
 * Returns a classifier for a config's prompts. It gives the category (operation,
 * form…) and fact key of each prompt, and memoises them because stats call it
 * for many repeated prompts.
 * @param {import('./common.js').Config} cfg
 */
export function classifier(cfg) {
  const modes = modesOf(cfg);
  const multi = modes.length > 1;
  /** @type {Map<string, { cat: string, fact: string | null }>} */
  const memo = new Map();
  /** @param {string} prompt */
  return function classify(prompt) {
    let r = memo.get(prompt);
    if (r) return r;
    r = { cat: 'other', fact: null };
    for (const m of modes) {
      const cat = m.category(prompt);
      if (cat != null) {
        r = { cat: multi ? `${m.label} ${cat}` : cat, fact: m.facts ? m.factKey(prompt) : null };
        break;
      }
    }
    memo.set(prompt, r);
    return r;
  };
}
