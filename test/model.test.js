import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fit, predictNext, pBeat, eta, calibration, normCdf, curve, Z80 } from '../src/model.js';
import { mulberry32 } from '../src/rng.js';

/** Box–Muller normal sample from a seeded uniform RNG. */
function normal(rng) {
  const u = 1 - rng(), v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
const synth = (N, seed) => {
  const r = mulberry32(seed);
  return Array.from({ length: N }, (_, i) => 20 + 6 * Math.log(i + 1) + 3 * normal(r));
};

test('normCdf matches known values', () => {
  assert.ok(Math.abs(normCdf(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(normCdf(Z80) - 0.9) < 1e-4);
  assert.ok(Math.abs(normCdf(1.959964) - 0.975) < 1e-6);
  assert.ok(Math.abs(normCdf(-1) - 0.158655254) < 1e-6);
});

test('needs N ≥ 10', () => {
  assert.equal(fit([1, 2, 3, 4, 5, 6, 7, 8, 9]), null);
  assert.notEqual(fit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), null);
});

test('exact data is recovered exactly', () => {
  const ys = Array.from({ length: 40 }, (_, i) => 21.4 + 5.93 * Math.log(i + 1));
  const f = fit(ys);
  assert.ok(Math.abs(f.alpha - 21.4) < 1e-9 && Math.abs(f.beta - 5.93) < 1e-9);
  assert.ok(f.sigma < 1e-9 && Math.abs(f.r2 - 1) < 1e-9);
});

test('synthetic y = 20 + 6 ln n + N(0, 3²): α, β, σ recovered within tolerance', () => {
  // Averaged over seeds so the test checks the estimator, not one lucky draw.
  const fits = Array.from({ length: 50 }, (_, s) => fit(synth(120, s + 1)));
  const avg = (k) => fits.reduce((t, f) => t + f[k], 0) / fits.length;
  assert.ok(Math.abs(avg('alpha') - 20) < 1.5, `alpha ${avg('alpha')}`);
  assert.ok(Math.abs(avg('beta') - 6) < 0.4, `beta ${avg('beta')}`);
  assert.ok(Math.abs(avg('sigma') - 3) < 0.3, `sigma ${avg('sigma')}`);
  // A single fit should also be in the right neighbourhood.
  const f = fits[0];
  assert.ok(Math.abs(f.beta - 6) < 2.5 && Math.abs(f.sigma - 3) < 1);
  assert.ok(f.neff > 10 && f.neff < f.N);
});

test('n_eff and weights: half-life 30', () => {
  const f = fit(Array.from({ length: 1000 }, (_, i) => 10 + Math.log(i + 1)));
  // Infinite geometric weights with ratio q = 0.5^(1/30): n_eff = (1+q)/(1−q) ≈ 86.6
  const q = 0.5 ** (1 / 30);
  assert.ok(Math.abs(f.neff - (1 + q) / (1 - q)) < 0.01);
});

test('outputs: next game, P(beat PR), ETA, not reachable', () => {
  const f = { alpha: 20, beta: 6, sigma: 3, r2: 0.8, N: 100, neff: 50, H: 30 };
  const nx = predictNext(f);
  assert.ok(Math.abs(nx.mu - (20 + 6 * Math.log(101))) < 1e-12);
  assert.ok(Math.abs(nx.hi - nx.mu - Z80 * 3) < 1e-12);
  assert.ok(Math.abs(pBeat(50, 3, 49.5) - 1 + normCdf(0)) < 1e-12);
  assert.equal(pBeat(50, 0, 40), 1);
  // ETA: target 50 → n* = exp(30/6) = e^5 ≈ 148.41 → 49 games; at 7 games/day → 7 days.
  const e = eta(f, 50, 7);
  assert.ok(e.reachable);
  assert.ok(Math.abs(e.nStar - Math.exp(5)) < 1e-9);
  assert.equal(e.gamesLeft, 49);
  assert.equal(e.daysLeft, 7);
  assert.equal(eta(f, 50, 0).daysLeft, null);
  assert.equal(eta(f, 20, 1).gamesLeft, 0, 'already past target');
  assert.equal(eta({ ...f, beta: 0 }, 50, 1).reachable, false);
  assert.equal(eta({ ...f, beta: -1 }, 50, 1).reachable, false);
  assert.equal(eta(f, 80, 1).reachable, false, 'n* = e^10 > 10N');
  assert.ok(Math.abs(curve(f, 1) - 20) < 1e-12);
});

test('calibration: MAE and 80% coverage over the last 50 predicted games', () => {
  const games = [
    { s: 10, pred: null },
    { s: 50, pred: [48, 2] }, // |2| ≤ 2.56 → inside
    { s: 40, pred: [45, 2] }, // |5| > 2.56 → outside
  ];
  const c = calibration(games);
  assert.equal(c.n, 2); assert.equal(c.mae, 3.5); assert.equal(c.coverage, 0.5);
  assert.equal(calibration([{ s: 1, pred: null }]), null);
});
