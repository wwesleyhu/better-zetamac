// @ts-check
/**
 * Game engine. It is pure: the DOM layer passes in the clock values, so the
 * whole lifecycle (start → answers → completion or abandon) can be tested
 * without a browser.
 *
 * Only a game whose timer ran its full duration becomes a game record
 * (§3.5). Any other exit produces an abandon record instead.
 */
import { problemSource, normalizeAnswer } from './gen/index.js';

/** @typedef {import('./gen/common.js').Config} Config */
/** @typedef {[string, number]} ProblemLog [prompt, ms] */
/**
 * @typedef {object} GameRecord
 * @property {string} id  @property {string} k  @property {number} t0  @property {number} t1
 * @property {number} s   @property {[number, number] | null} pred  @property {ProblemLog[]} p
 */
/** @typedef {{ t0: number, k: string, ms: number, s: number }} AbandonRecord */

/**
 * @param {object} o
 * @param {Config} o.cfg
 * @param {string} o.k            config key
 * @param {import('./rng.js').Rng} o.rng
 * @param {number} o.epoch        Date.now() at start
 * @param {number} o.now          performance.now() at start
 * @param {[number, number] | null} [o.pred]  model μ, σ shown before this game
 * @param {any} [o.ctx]           generator context (e.g. weak facts)
 */
export function createGame({ cfg, k, rng, epoch, now, pred = null, ctx }) {
  const next = problemSource(cfg, rng, ctx);
  return {
    cfg, k, pred, next,
    t0: epoch,
    start: now,
    endAt: now + cfg.durationS * 1000,
    score: 0,
    /** @type {ProblemLog[]} */ p: [],
    cur: next(),
    shownAt: now,
    over: false,
  };
}
/** @typedef {ReturnType<typeof createGame>} Game */

/** Milliseconds left, never negative. @param {Game} g @param {number} now */
export function remainingMs(g, now) {
  return Math.max(0, g.endAt - now);
}

/** @param {Game} g @param {number} now */
export function isExpired(g, now) {
  return now >= g.endAt;
}

/**
 * Check the current input value. On an exact match the problem is logged and
 * the next one becomes current. Input at or after the end time is ignored.
 * @param {Game} g @param {string} value @param {number} now
 * @returns {'correct' | 'wrong' | 'expired' | 'over'}
 */
export function submit(g, value, now) {
  if (g.over) return 'over';
  if (isExpired(g, now)) return 'expired';
  if (normalizeAnswer(value) !== g.cur.answer) return 'wrong';
  g.p.push([g.cur.prompt, Math.round(now - g.shownAt)]);
  g.score++;
  g.cur = g.next();
  g.shownAt = now;
  return 'correct';
}

/** Record when the new problem's text was actually drawn (latency is measured from here). @param {Game} g @param {number} now */
export function markShown(g, now) {
  g.shownAt = now;
}

/**
 * Finish a game whose timer has run out. t1 is t0 + the configured duration,
 * not the moment the (possibly throttled) timer callback fired.
 * @param {Game} g @param {number} now @returns {GameRecord}
 */
export function complete(g, now) {
  if (g.over) throw new Error('game already over');
  if (!isExpired(g, now)) throw new Error('timer has not reached full duration');
  g.over = true;
  return { id: makeId(g.t0), k: g.k, t0: g.t0, t1: g.t0 + g.cfg.durationS * 1000, s: g.score, pred: g.pred, p: g.p };
}

/**
 * End a game early (R, Esc, tab close/reload). It never produces a game record.
 * @param {Game} g @param {number} now @returns {AbandonRecord | null} null if the game was already over
 */
export function abandon(g, now) {
  if (g.over) return null;
  g.over = true;
  return { t0: g.t0, k: g.k, ms: Math.round(Math.min(now, g.endAt) - g.start), s: g.score };
}

/** Timestamp-based unique id, e.g. "g_lq3x5k2a7f". @param {number} t0 */
export function makeId(t0) {
  return `g_${t0.toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, '0')}`;
}

/** "m:ss" countdown text. @param {number} ms */
export function clockText(ms) {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
