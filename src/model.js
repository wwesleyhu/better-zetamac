// @ts-check
/**
 * Prediction model (§8): a log learning curve fitted by weighted least squares.
 *
 *   y_n = α + β·ln(n) + ε,   ε ~ N(0, σ²),   n = 1…N (games in time order)
 *   weights w_n = 0.5^((N − n)/H), half-life H = 30 games
 *
 * Closed-form WLS on x = ln n:
 *   x̄ = Σw x / Σw,  ȳ = Σw y / Σw
 *   β = Σw (x−x̄)(y−ȳ) / Σw (x−x̄)²,  α = ȳ − β x̄
 *   σ̂ = sqrt( Σw r² / (Σw · (1 − 2/n_eff)) ),  n_eff = (Σw)² / Σw²
 *   R²_w = 1 − Σw r² / Σw (y−ȳ)²
 */

export const MIN_N = 10;
export const HALF_LIFE = 30;
/** z for a central 80% interval: Φ⁻¹(0.9). */
export const Z80 = 1.2816;

/**
 * @typedef {object} Fit
 * @property {number} alpha @property {number} beta @property {number} sigma
 * @property {number} r2 @property {number} N @property {number} neff @property {number} H
 */

/**
 * @param {number[]} ys scores in time order
 * @param {number} [H] half-life in games
 * @returns {Fit | null} null when N < 10
 */
export function fit(ys, H = HALF_LIFE) {
  const N = ys.length;
  if (N < MIN_N) return null;
  let sw = 0, sw2 = 0, swx = 0, swy = 0;
  const w = new Array(N), x = new Array(N);
  for (let i = 0; i < N; i++) {
    const n = i + 1;
    w[i] = 0.5 ** ((N - n) / H);
    x[i] = Math.log(n);
    sw += w[i]; sw2 += w[i] * w[i]; swx += w[i] * x[i]; swy += w[i] * ys[i];
  }
  const xb = swx / sw, yb = swy / sw;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < N; i++) {
    const dx = x[i] - xb, dy = ys[i] - yb;
    sxx += w[i] * dx * dx; sxy += w[i] * dx * dy; syy += w[i] * dy * dy;
  }
  const beta = sxy / sxx;
  const alpha = yb - beta * xb;
  let ssr = 0;
  for (let i = 0; i < N; i++) {
    const r = ys[i] - (alpha + beta * x[i]);
    ssr += w[i] * r * r;
  }
  const neff = (sw * sw) / sw2;
  const sigma = Math.sqrt(ssr / (sw * (1 - 2 / neff)));
  const r2 = syy > 0 ? 1 - ssr / syy : 0;
  return { alpha, beta, sigma, r2, N, neff, H };
}

/** Fitted value at game n. @param {Fit} f @param {number} n */
export function curve(f, n) {
  return f.alpha + f.beta * Math.log(n);
}

/** Next-game prediction with an 80% interval. @param {Fit} f */
export function predictNext(f) {
  const mu = curve(f, f.N + 1);
  return { mu, lo: mu - Z80 * f.sigma, hi: mu + Z80 * f.sigma, half: Z80 * f.sigma };
}

/**
 * P(next score beats the PR) = 1 − Φ((PR + 0.5 − μ)/σ̂). The +0.5 is a
 * continuity correction: scores are whole numbers, so beating PR means ≥ PR+1.
 * @param {number} mu @param {number} sigma @param {number} pr
 */
export function pBeat(mu, sigma, pr) {
  if (!(sigma > 0)) return mu > pr + 0.5 ? 1 : 0;
  return 1 - normCdf((pr + 0.5 - mu) / sigma);
}

/**
 * ETA to a target score T: n* = exp((T − α)/β). It is not reachable if β ≤ 0
 * or n* > 10N.
 * @param {Fit} f @param {number} target @param {number} perDay completed games/day over the last 14 days
 */
export function eta(f, target, perDay) {
  if (!(f.beta > 0)) return { reachable: false, nStar: null, gamesLeft: null, daysLeft: null };
  const nStar = Math.exp((target - f.alpha) / f.beta);
  if (!Number.isFinite(nStar) || nStar > 10 * f.N) return { reachable: false, nStar, gamesLeft: null, daysLeft: null };
  const gamesLeft = Math.max(0, Math.ceil(nStar - f.N));
  return { reachable: true, nStar, gamesLeft, daysLeft: perDay > 0 ? gamesLeft / perDay : null };
}

/**
 * Self-calibration (§8.3) over the last `last` games that have a saved prediction.
 * @param {{ s: number, pred: [number, number] | null }[]} games @param {number} [last]
 */
export function calibration(games, last = 50) {
  const pg = games.filter((g) => g.pred).slice(-last);
  if (!pg.length) return null;
  let abs = 0, inside = 0;
  for (const g of pg) {
    const [mu, sigma] = /** @type {[number, number]} */ (g.pred);
    abs += Math.abs(g.s - mu);
    if (Math.abs(g.s - mu) <= Z80 * sigma) inside++;
  }
  return { n: pg.length, mae: abs / pg.length, coverage: inside / pg.length };
}

/**
 * Standard normal CDF via erf, using Abramowitz & Stegun 7.1.26
 * (max absolute error 1.5e-7, which is plenty for a displayed percentage).
 * @param {number} z
 */
export function normCdf(z) {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}
