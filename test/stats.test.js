import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessions, prs, daily, summary, rollingMean, segments, factMedians, slowestFacts, latencyByCategory, weakFacts, heatmaps, bestSoFar, SESSION_GAP_MS, DAY_MS } from '../src/stats.js';
import { classifier } from '../src/gen/index.js';
import { presets } from '../src/presets.js';

const MIN = 60_000;
/** Game helper: starts at t0, lasts 2 min. */
const G = (t0, s, p = []) => ({ id: `g${t0}`, k: 'k', t0, t1: t0 + 2 * MIN, s, pred: null, p });

test('sessions: gap of exactly 60 min stays in the session; 60 min + 1 ms starts a new one', () => {
  const a = G(0, 10);
  const same = G(a.t1 + SESSION_GAP_MS, 20);
  const next = G(same.t1 + SESSION_GAP_MS + 1, 30);
  const s = sessions([a, same, next]);
  assert.equal(s.length, 2);
  assert.equal(s[0].n, 2); assert.equal(s[0].avg, 15); assert.equal(s[0].best, 20); assert.equal(s[0].delta, null);
  assert.equal(s[1].n, 1); assert.equal(s[1].delta, 15);
});

test('PRs: baseline, ties are not PRs, gains/days/games-between on a fixed list', () => {
  const games = [
    G(0, 40),                   // baseline
    G(1 * DAY_MS, 38),
    G(2 * DAY_MS, 40),          // tie → not a PR
    G(3 * DAY_MS, 45),          // PR +5, 3 days, 2 games between
    G(3 * DAY_MS + 10 * MIN, 47), // PR +2, 10 min later, 0 between
    G(5 * DAY_MS, 46),
    G(8 * DAY_MS, 48),          // PR +1
  ];
  const r = prs(games);
  assert.deepEqual(r.list.map((p) => p.s), [40, 45, 47, 48]);
  assert.deepEqual(r.list.map((p) => p.gain), [null, 5, 2, 1]);
  assert.deepEqual(r.list.map((p) => p.between), [null, 2, 0, 1]);
  assert.equal(r.list[1].days, 3);
  assert.ok(Math.abs(r.list[2].days - 10 / (24 * 60)) < 1e-12);
  assert.ok(Math.abs(r.list[3].days - (5 * DAY_MS - 10 * MIN) / DAY_MS) < 1e-12);
  assert.ok(Math.abs(r.meanGain - 8 / 3) < 1e-12);
  assert.equal(r.shrinking, true);
  assert.deepEqual(bestSoFar(games), [40, 40, 40, 45, 47, 47, 48]);
});

test('PRs: fewer than 3 gains → shrinking unknown; single game → baseline only', () => {
  assert.equal(prs([G(0, 1), G(1, 2)]).shrinking, null);
  assert.deepEqual(prs([G(0, 5)]).list.map((p) => p.gain), [null]);
  assert.equal(prs([]).list.length, 0);
});

test('daily averages group by local date of t1', () => {
  const d0 = new Date(2026, 11, 1, 23, 57).getTime(); // ends 23:59 local on Dec 1
  const d1 = new Date(2026, 11, 1, 23, 59).getTime(); // ends 00:01 local on Dec 2
  const r = daily([G(d0, 10), G(d1, 20), G(d1 + 10 * MIN, 30)]);
  assert.deepEqual(r, [{ date: '2026-12-01', n: 1, avg: 10 }, { date: '2026-12-02', n: 2, avg: 25 }]);
});

test('summary: PR, last-10, today, current session, abandon rate', () => {
  const now = new Date(2026, 11, 16, 12, 0).getTime();
  const games = [G(now - 3 * DAY_MS, 30), G(now - 30 * MIN, 40), G(now - 10 * MIN, 50)];
  const s = summary(games, [{ t0: 0, k: 'k', ms: 1, s: 1 }], now);
  assert.equal(s.pr, 50); assert.equal(s.last10, 40); assert.equal(s.today, 45); assert.equal(s.session, 45);
  assert.equal(s.completed, 3); assert.equal(s.abandonRate, 0.25);
  assert.equal(summary(games, [], now + 2 * SESSION_GAP_MS).session, null, 'no current session after an hour idle');
});

test('rolling mean uses full windows only', () => {
  assert.deepEqual(rollingMean([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
});

test('segments count problems per third by cumulative ms', () => {
  const g = G(0, 4, [['a', 30_000], ['b', 15_000], ['c', 40_000], ['d', 30_000]]); // finish at 30, 45, 85, 115 s
  assert.deepEqual(segments([g], 120).avg, [1, 1, 2]);
});

test('facts: sorted keys for + and ×, median over last 10, minimum 3 sightings', () => {
  const classify = classifier(presets()[0].config);
  const p = [['7 × 8', 900], ['8 × 7', 1100], ['7 × 8', 1000], ['63 − 28', 2000], ['63 − 28', 2100], ['28 + 35', 500]];
  const games = [G(0, 6, p)];
  const m = factMedians(games, classify);
  assert.deepEqual(m.get('7×8'), { median: 1000, seen: 3 });
  assert.equal(m.has('63−28'), false, 'seen only twice');
  // Only the last 10 sightings count.
  const many = Array.from({ length: 15 }, (_, i) => ['9 × 6', i < 5 ? 10_000 : 600]);
  assert.equal(factMedians([G(0, 15, many)], classify).get('6×9').median, 600);
  assert.deepEqual(slowestFacts(m).map((f) => f.fact), ['7×8']);
  const lat = latencyByCategory(games, classify);
  assert.deepEqual(lat.map((l) => l.cat), ['+', '−', '×']);
  assert.equal(lat[2].median, 1000);
});

test('weak facts need 10 Standard games, then return up to 20 slowest', () => {
  const classify = classifier(presets()[0].config);
  const mk = (i) => G(i * DAY_MS, 3, [[`${i + 2} × 9`, 3000], [`${i + 2} × 9`, 3000], [`${i + 2} × 9`, 3000], ['2 + 2', 300], ['2 + 2', 300], ['2 + 2', 300]]);
  const nine = Array.from({ length: 9 }, (_, i) => mk(i));
  assert.deepEqual(weakFacts(nine, classify), []);
  const ten = [...nine, mk(9)];
  const w = weakFacts(ten, classify);
  assert.equal(w.length, 11);
  assert.equal(w[w.length - 1], '2+2');
});

test('heatmap only for small-range Standard configs', () => {
  const [std, tables] = presets().map((p) => p.config);
  assert.equal(heatmaps(std, new Map()).length, 0);
  const h = heatmaps(tables, new Map([['7×8', { median: 900, seen: 3 }]]));
  assert.equal(h.length, 1);
  assert.equal(h[0].rows.length, 19);
  assert.equal(h[0].cells[5][6], 900); // 7 × 8
  assert.equal(h[0].cells[6][5], 900); // 8 × 7, same fact
});
