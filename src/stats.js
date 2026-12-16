// @ts-check
/**
 * Derived stats (§7). Every function is pure and takes completed games for ONE
 * config, sorted by t0. Abandoned games appear only in the abandon rate.
 */
import { localDate, mean, median } from './util.js';
import { OP_SYM, ZETAMAC_RANGES, opsOf, orderedFact } from './gen/common.js';

/** @typedef {import('./game.js').GameRecord} GameRecord */
/** @typedef {import('./game.js').AbandonRecord} AbandonRecord */
/** @typedef {(prompt: string) => { cat: string, fact: string | null }} Classify */

export const SESSION_GAP_MS = 60 * 60 * 1000;
export const DAY_MS = 86_400_000;

/** Completed games of config k, sorted by start time. @param {GameRecord[]} games @param {string} k */
export function gamesFor(games, k) {
  return games.filter((g) => g.k === k).sort((a, b) => a.t0 - b.t0);
}

/**
 * Sessions (§7.2): a new session starts when t0 − previous t1 > 60 min.
 * A gap of exactly 60 min stays in the same session.
 * @param {GameRecord[]} games sorted by t0
 */
export function sessions(games) {
  /** @type {GameRecord[][]} */
  const groups = [];
  for (const g of games) {
    const last = groups[groups.length - 1];
    if (last && g.t0 - last[last.length - 1].t1 <= SESSION_GAP_MS) last.push(g);
    else groups.push([g]);
  }
  /** @type {{ t0: number, t1: number, n: number, avg: number, best: number, delta: number | null }[]} */
  const out = [];
  for (const grp of groups) {
    const avg = mean(grp.map((g) => g.s));
    const prev = out[out.length - 1];
    out.push({ t0: grp[0].t0, t1: grp[grp.length - 1].t1, n: grp.length, avg, best: Math.max(...grp.map((g) => g.s)), delta: prev ? avg - prev.avg : null });
  }
  return out;
}

/** Daily averages (§7.3), grouped by the local calendar date of t1. @param {GameRecord[]} games */
export function daily(games) {
  /** @type {Map<string, number[]>} */
  const by = new Map();
  for (const g of games) {
    const d = localDate(g.t1);
    const arr = by.get(d);
    if (arr) arr.push(g.s); else by.set(d, [g.s]);
  }
  return [...by.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, ss]) => ({ date, n: ss.length, avg: mean(ss) }));
}

/** Best-so-far after each game (the PR step line). @param {GameRecord[]} games */
export function bestSoFar(games) {
  let best = -Infinity;
  return games.map((g) => (best = Math.max(best, g.s)));
}

/**
 * PRs (§7.4). The first game sets the baseline. A PR is a score strictly above
 * the previous best (ties don't count).
 * @param {GameRecord[]} games sorted by t0
 */
export function prs(games) {
  /** @type {{ i: number, t1: number, s: number, gain: number | null, days: number | null, between: number | null }[]} */
  const list = [];
  for (let i = 0; i < games.length; i++) {
    const g = games[i];
    const prev = list[list.length - 1];
    if (!prev) list.push({ i, t1: g.t1, s: g.s, gain: null, days: null, between: null });
    else if (g.s > prev.s) list.push({ i, t1: g.t1, s: g.s, gain: g.s - prev.s, days: (g.t1 - prev.t1) / DAY_MS, between: i - prev.i - 1 });
  }
  const real = list.slice(1);
  const gains = real.map((p) => /** @type {number} */ (p.gain));
  const days = real.map((p) => /** @type {number} */ (p.days));
  const last3 = gains.slice(-3);
  return {
    list,
    meanDays: days.length ? mean(days) : null,
    medianDays: days.length ? median(days) : null,
    meanGain: gains.length ? mean(gains) : null,
    shrinking: last3.length === 3 ? last3[0] > last3[1] && last3[1] > last3[2] : null,
  };
}

/** Trailing mean over a full window; null until the window is full. @param {number[]} xs @param {number} [w] */
export function rollingMean(xs, w = 10) {
  let sum = 0;
  return xs.map((x, i) => {
    sum += x;
    if (i >= w) sum -= xs[i - w];
    return i >= w - 1 ? sum / w : null;
  });
}

/**
 * Summary row (§7.1).
 * @param {GameRecord[]} games sorted, one config @param {AbandonRecord[]} abandons same config @param {number} now epoch ms
 */
export function summary(games, abandons, now) {
  const scores = games.map((g) => g.s);
  const today = localDate(now);
  const todays = games.filter((g) => localDate(g.t1) === today).map((g) => g.s);
  const ses = sessions(games);
  const cur = ses[ses.length - 1];
  const total = games.length + abandons.length;
  return {
    pr: scores.length ? Math.max(...scores) : null,
    last10: scores.length ? mean(scores.slice(-10)) : null,
    today: todays.length ? mean(todays) : null,
    session: cur && now - cur.t1 <= SESSION_GAP_MS ? cur.avg : null,
    completed: games.length,
    abandonRate: total ? abandons.length / total : null,
  };
}

/**
 * Score by segment (§7.5): problems solved in each third of the game, averaged
 * over the last `last` games. A problem's finish time is the running sum of ms.
 * @param {GameRecord[]} games @param {number} durationS @param {number} [last]
 */
export function segments(games, durationS, last = 20) {
  const recent = games.slice(-last);
  if (!recent.length) return null;
  const third = (durationS * 1000) / 3;
  const sums = [0, 0, 0];
  for (const g of recent) {
    let t = 0;
    for (const [, ms] of g.p) {
      t += ms;
      sums[Math.min(2, Math.floor(t / third))]++;
    }
  }
  return { n: recent.length, avg: sums.map((x) => x / recent.length), bounds: [0, 1, 2, 3].map((i) => Math.round((i * durationS) / 3)) };
}

const CAT_ORDER = ['+', OP_SYM.sub, OP_SYM.mul, OP_SYM.div];
/** @param {string} c */
const catRank = (c) => { const i = CAT_ORDER.indexOf(c[0]); return i < 0 ? 9 : i; };

/**
 * Median latency per category (operation, form, …) over all games (§7.5).
 * @param {GameRecord[]} games @param {Classify} classify
 */
export function latencyByCategory(games, classify) {
  /** @type {Map<string, number[]>} */
  const by = new Map();
  for (const g of games) for (const [prompt, ms] of g.p) {
    const { cat } = classify(prompt);
    const arr = by.get(cat);
    if (arr) arr.push(ms); else by.set(cat, [ms]);
  }
  return [...by.entries()]
    .map(([cat, ms]) => ({ cat, median: median(ms), n: ms.length }))
    .sort((a, b) => catRank(a.cat) - catRank(b.cat) || (a.cat < b.cat ? -1 : 1));
}

/**
 * Per-fact median latency over the last `lastN` times it appeared, for facts
 * seen at least `minSeen` times in total (§7.6).
 * @param {GameRecord[]} games sorted by t0 @param {Classify} classify
 * @param {{ lastN?: number, minSeen?: number }} [o]
 */
export function factMedians(games, classify, { lastN = 10, minSeen = 3 } = {}) {
  /** @type {Map<string, { recent: number[], seen: number }>} */
  const by = new Map();
  for (let i = games.length - 1; i >= 0; i--) {
    const p = games[i].p;
    for (let j = p.length - 1; j >= 0; j--) {
      const { fact } = classify(p[j][0]);
      if (!fact) continue;
      let e = by.get(fact);
      if (!e) by.set(fact, (e = { recent: [], seen: 0 }));
      e.seen++;
      if (e.recent.length < lastN) e.recent.push(p[j][1]);
    }
  }
  /** @type {Map<string, { median: number, seen: number }>} */
  const out = new Map();
  for (const [fact, e] of by) if (e.seen >= minSeen) out.set(fact, { median: median(e.recent), seen: e.seen });
  return out;
}

/**
 * The N slowest facts, slowest first.
 * @param {ReturnType<typeof factMedians>} medians @param {number} [top]
 */
export function slowestFacts(medians, top = 15) {
  return [...medians.entries()]
    .map(([fact, v]) => ({ fact, ...v }))
    .sort((a, b) => b.median - a.median || (a.fact < b.fact ? -1 : 1))
    .slice(0, top);
}

export const WEAK_MIN_GAMES = 10;
export const WEAK_COUNT = 20;

/**
 * Fact keys for the Weak Facts preset: the 20 slowest Standard facts, or []
 * until there are 10 completed Standard games.
 * @param {GameRecord[]} standardGames @param {Classify} classify
 */
export function weakFacts(standardGames, classify) {
  if (standardGames.length < WEAK_MIN_GAMES) return [];
  return slowestFacts(factMedians(standardGames, classify), WEAK_COUNT).map((f) => f.fact);
}

/** Completed games per day over the last `days` days. @param {GameRecord[]} games @param {number} now @param {number} [days] */
export function gamesPerDay(games, now, days = 14) {
  const from = now - days * DAY_MS;
  return games.filter((g) => g.t1 > from && g.t1 <= now).length / days;
}

/**
 * Heatmaps for Standard configs whose operand ranges both span ≤ 20 values
 * (§7.6). One grid per eligible op: rows are the left operand, columns the
 * right. Each cell holds the fact's median latency, or null if not enough data.
 * @param {import('./gen/common.js').Config} cfg @param {ReturnType<typeof factMedians>} medians
 */
export function heatmaps(cfg, medians) {
  if (cfg.modes.length !== 1 || cfg.modes[0] !== 'standard') return [];
  const out = [];
  for (const op of opsOf(cfg)) {
    const [L, R] = (op === 'add' || op === 'sub' ? cfg.ranges?.add ?? ZETAMAC_RANGES.add : cfg.ranges?.mul ?? ZETAMAC_RANGES.mul);
    if (L[1] - L[0] + 1 > 20 || R[1] - R[0] + 1 > 20) continue;
    const rows = range(L), cols = range(R);
    const cells = rows.map((a) => cols.map((b) => {
      const key = op === 'add' ? orderedFact(String(a), '+', String(b), Number)
        : op === 'mul' ? orderedFact(String(a), OP_SYM.mul, String(b), Number)
          : op === 'sub' ? `${a + b}${OP_SYM.sub}${a}` : `${a * b}${OP_SYM.div}${a}`;
      return medians.get(key)?.median ?? null;
    }));
    out.push({ op, sym: OP_SYM[op], rows, cols, cells });
  }
  return out;
}

/** @param {[number, number]} r */
const range = ([lo, hi]) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
