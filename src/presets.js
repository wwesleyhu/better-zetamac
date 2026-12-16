// @ts-check
/** Preset definitions (§5) and the per-config key (§6.1). */
import { ALL_OPS, ZETAMAC_RANGES } from './gen/common.js';
import { CUSTOM_MODES, MODES } from './gen/index.js';
import { canonicalJSON } from './util.js';
import { fnv1a32 } from './rng.js';

/** @typedef {import('./gen/common.js').Config} Config */
/** @typedef {{ n: number, name: string, config: Config, custom?: boolean }} Preset */

/** @type {Config} */
export const DEFAULT_CUSTOM = { modes: ['standard'], ops: [...ALL_OPS], ranges: structuredClone(ZETAMAC_RANGES), durationS: 120 };

/** @type {Preset[]} */
const BASE = [
  { n: 1, name: 'Standard', config: { modes: ['standard'], ops: [...ALL_OPS], ranges: ZETAMAC_RANGES, durationS: 120 } },
  { n: 2, name: 'Tables Sprint', config: { modes: ['standard'], ops: ['mul'], ranges: { mul: [[2, 20], [2, 20]] }, durationS: 60 } },
  { n: 3, name: 'Division Focus', config: { modes: ['standard'], ops: ['div'], ranges: { mul: ZETAMAC_RANGES.mul }, durationS: 60 } },
  { n: 4, name: 'Weak Facts', config: { modes: ['weak'], durationS: 60 } },
  { n: 5, name: 'Negatives', config: { modes: ['negatives'], ops: [...ALL_OPS], durationS: 120 } },
  { n: 6, name: 'Decimals', config: { modes: ['decimals'], ops: [...ALL_OPS], durationS: 120 } },
  { n: 7, name: 'Percent & Ratios', config: { modes: ['percent', 'ratios'], durationS: 120 } },
  { n: 8, name: 'Fractions', config: { modes: ['fractions'], ops: [...ALL_OPS], durationS: 120 } },
];

/**
 * All nine presets; #9 is built from the saved Custom config.
 * @param {Config} [custom]
 * @returns {Preset[]}
 */
export function presets(custom = DEFAULT_CUSTOM) {
  return [
    ...BASE,
    { n: 9, name: 'Custom', config: canonicalConfig(custom), custom: true },
  ].map((p) => ({ ...p, config: canonicalConfig(p.config) }));
}

/**
 * Canonical form of a config: only the fields that change the problems, in a
 * fixed order, so equivalent configs hash to the same key. Ops are dropped
 * when no mode uses them, and ranges are kept only for Standard and only for
 * the ops that are enabled.
 * @param {Config} cfg @returns {Config}
 */
export function canonicalConfig(cfg) {
  const order = [...CUSTOM_MODES, 'weak'];
  const modes = [...new Set(cfg.modes)].filter((m) => MODES[m]).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const usesOps = modes.some((m) => MODES[m].hasOps);
  const ops = usesOps ? ALL_OPS.filter((o) => (cfg.ops ?? ALL_OPS).includes(o)) : undefined;
  /** @type {Config} */
  const out = { modes, durationS: Math.round(cfg.durationS) };
  if (ops) out.ops = ops;
  if (modes.includes('standard') && ops) {
    const r = cfg.ranges ?? {};
    /** @type {NonNullable<Config['ranges']>} */
    const ranges = {};
    if (ops.includes('add') || ops.includes('sub')) ranges.add = cloneRange(r.add ?? ZETAMAC_RANGES.add);
    if (ops.includes('mul') || ops.includes('div')) ranges.mul = cloneRange(r.mul ?? ZETAMAC_RANGES.mul);
    out.ranges = ranges;
  }
  return out;
}

/** @param {[import('./gen/common.js').Range, import('./gen/common.js').Range]} r */
const cloneRange = (r) => /** @type {typeof r} */ ([[r[0][0], r[0][1]], [r[1][0], r[1][1]]]);

/** 8-hex-char key: fnv1a32 of the canonical JSON of { modes, ops, ranges, durationS }. @param {Config} cfg */
export function configKey(cfg) {
  return fnv1a32(canonicalJSON(canonicalConfig(cfg)));
}

/**
 * Validate a Custom config. Returns a list of human-readable problems (empty = OK).
 * @param {Config} cfg @returns {string[]}
 */
export function validateCustom(cfg) {
  const errs = [];
  const modes = cfg.modes.filter((m) => CUSTOM_MODES.includes(m));
  if (!modes.length) errs.push('Pick at least one mode.');
  if (modes.some((m) => MODES[m].hasOps) && !(cfg.ops ?? []).length) errs.push('Pick at least one operation.');
  if (!Number.isInteger(cfg.durationS) || cfg.durationS < 10 || cfg.durationS > 3600) errs.push('Duration must be a whole number of seconds from 10 to 3600.');
  if (modes.includes('standard')) {
    for (const [name, pair] of Object.entries(cfg.ranges ?? {})) {
      for (const [lo, hi] of pair ?? []) {
        if (![lo, hi].every((x) => Number.isInteger(x) && x >= 0 && x <= 9999)) errs.push(`${name === 'add' ? 'Addition' : 'Multiplication'} ranges must be whole numbers from 0 to 9999.`);
        else if (lo > hi) errs.push(`${name === 'add' ? 'Addition' : 'Multiplication'} range ${lo}–${hi}: min is above max.`);
      }
    }
    const l = cfg.ranges?.mul?.[0];
    if ((cfg.ops ?? []).includes('div') && l && l[0] === 0 && l[1] === 0) errs.push('Division needs a non-zero left multiplication range.');
  }
  return [...new Set(errs)];
}

/** Display name for a config key, e.g. "Standard" or "Custom · a1b2c3d4". @param {string} k @param {Record<string, { name: string }>} configs */
export function configName(k, configs) {
  const n = configs[k]?.name;
  return !n || n === 'Custom' ? `Custom · ${k}` : n;
}
