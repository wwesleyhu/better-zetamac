import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../src/rng.js';
import { createGame, submit, complete, abandon, isExpired, clockText, remainingMs } from '../src/game.js';
import { presets, configKey } from '../src/presets.js';
import { emptyStore } from '../src/store.js';

const std = presets()[0].config;
const start = (now = 1000) => createGame({ cfg: std, k: configKey(std), rng: mulberry32(1), epoch: 1_765_860_000_000, now });

/** Simulate the app's store-writing behaviour for one game. */
function play(exit, answers = 5) {
  const store = emptyStore();
  const g = start(0);
  let t = 0;
  for (let i = 0; i < answers; i++) { t += 800; assert.equal(submit(g, g.cur.answer, t), 'correct'); }
  if (exit === 'timer') store.games.push(complete(g, 120_000));
  else store.abandons.push(abandon(g, t + 500)); // R, Esc and pagehide all call abandon()
  return store;
}

test('full timer → one game, no abandon', () => {
  const s = play('timer');
  assert.equal(s.games.length, 1);
  assert.equal(s.abandons.length, 0);
  const g = s.games[0];
  assert.equal(g.s, 5);
  assert.equal(g.p.length, 5);
  assert.deepEqual(g.p.map((x) => x[1]), [800, 800, 800, 800, 800]);
  assert.equal(g.t1 - g.t0, 120_000);
  assert.match(g.id, /^g_[0-9a-z]+$/);
});

for (const exit of ['R', 'Esc', 'close']) {
  test(`${exit} mid-game → one abandon, no game`, () => {
    const s = play(exit);
    assert.equal(s.games.length, 0);
    assert.deepEqual(s.abandons, [{ t0: 1_765_860_000_000, k: configKey(std), ms: 4500, s: 5 }]);
  });
}

test('a game cannot be completed before the timer ends', () => {
  const g = start(0);
  assert.throws(() => complete(g, 119_999));
  assert.ok(isExpired(g, 120_000));
  complete(g, 120_000);
  assert.equal(abandon(g, 120_001), null, 'a completed game is never also an abandon');
});

test('wrong and partial input does not advance; input after the end is ignored', () => {
  const g = start(0);
  const first = g.cur.prompt;
  assert.equal(submit(g, g.cur.answer.slice(0, -1) || 'x', 10), 'wrong');
  assert.equal(g.cur.prompt, first);
  assert.equal(submit(g, g.cur.answer, 120_000), 'expired');
  assert.equal(g.score, 0);
});

test('clock text', () => {
  assert.equal(clockText(120_000), '2:00');
  assert.equal(clockText(101_001), '1:42');
  assert.equal(clockText(1), '0:01');
  assert.equal(clockText(0), '0:00');
  assert.equal(remainingMs(start(0), 200_000), 0);
});
