import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32, fnv1a32, randInt } from '../src/rng.js';

test('fnv1a32 matches published FNV-1a 32-bit test vectors', () => {
  assert.equal(fnv1a32(''), '811c9dc5');
  assert.equal(fnv1a32('a'), 'e40c292c');
  assert.equal(fnv1a32('foobar'), 'bf9cf968');
});

test('mulberry32 is deterministic per seed and in [0,1)', () => {
  const a = mulberry32(42), b = mulberry32(42), c = mulberry32(43);
  const xa = Array.from({ length: 1000 }, a), xb = Array.from({ length: 1000 }, b);
  assert.deepEqual(xa, xb);
  assert.notEqual(c(), mulberry32(42)());
  assert.ok(xa.every((x) => x >= 0 && x < 1));
});

test('mulberry32 accepts Date.now()-sized seeds', () => {
  const r = mulberry32(1765860000000);
  for (let i = 0; i < 100; i++) { const x = r(); assert.ok(x >= 0 && x < 1); }
});

test('randInt covers the closed range uniformly', () => {
  const r = mulberry32(1), counts = new Map();
  for (let i = 0; i < 20000; i++) { const v = randInt(r, 2, 5); counts.set(v, (counts.get(v) ?? 0) + 1); }
  assert.deepEqual([...counts.keys()].sort(), [2, 3, 4, 5]);
  for (const c of counts.values()) assert.ok(Math.abs(c / 20000 - 0.25) < 0.02);
});
