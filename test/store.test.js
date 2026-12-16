import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyStore, merge, parseImport, exportJSON, migrate, load, save, recoverPending, exportFilename, STORE_KEY, PENDING_KEY } from '../src/store.js';
import { presets, configKey, canonicalConfig, validateCustom } from '../src/presets.js';

class MemStorage {
  constructor(limit = Infinity) { this.m = new Map(); this.limit = limit; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) {
    if (String(v).length > this.limit) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; }
    this.m.set(k, String(v));
  }
  removeItem(k) { this.m.delete(k); }
}

const game = (id, t0) => ({ id, k: 'a1b2c3d4', t0, t1: t0 + 120_000, s: 40, pred: null, p: [['7 × 8', 800]] });

test('import: merging an export twice is idempotent', () => {
  const mine = emptyStore();
  mine.games.push(game('g_1', 1));
  const other = emptyStore();
  other.games.push(game('g_1', 1), game('g_2', 2));
  other.abandons.push({ t0: 5, k: 'a1b2c3d4', ms: 100, s: 1 });
  const file = exportJSON(other);
  const once = merge(mine, parseImport(file));
  assert.equal(once.addedGames, 1); assert.equal(once.addedAbandons, 1);
  const twice = merge(once.store, parseImport(file));
  assert.equal(twice.addedGames, 0); assert.equal(twice.addedAbandons, 0);
  assert.deepEqual(twice.store, once.store);
  assert.deepEqual(once.store.games.map((g) => g.id), ['g_1', 'g_2']);
});

test('import validates version and shape', () => {
  assert.throws(() => parseImport('not json'), /not valid JSON/);
  assert.throws(() => parseImport('{"games":[]}'), /missing version/);
  assert.throws(() => parseImport('{"v":99}'), /newer version/);
  const s = migrate({ v: 1, games: [game('g_ok', 1), { id: 'bad' }], abandons: [{ nope: 1 }] });
  assert.deepEqual(s.games.map((g) => g.id), ['g_ok']);
  assert.equal(s.abandons.length, 0);
});

test('load/save round trip; corrupt data is backed up, not lost', () => {
  const st = new MemStorage();
  const s = emptyStore(); s.games.push(game('g_1', 1));
  assert.deepEqual(save(st, s), { ok: true });
  assert.deepEqual(load(st).store, s);
  st.setItem(STORE_KEY, '{broken');
  const r = load(st);
  assert.equal(r.store.games.length, 0);
  assert.match(r.warning, /could not be read/);
  assert.ok([...st.m.keys()].some((k) => k.startsWith(`${STORE_KEY}:corrupt:`)));
});

test('save reports quota errors instead of throwing', () => {
  const r = save(new MemStorage(10), emptyStore());
  assert.equal(r.ok, false);
  assert.match(r.error, /Storage is full/);
});

test('pending abandon from a killed page is recovered once, unless the game completed', () => {
  const st = new MemStorage();
  const s = emptyStore();
  st.setItem(PENDING_KEY, JSON.stringify({ t0: 7, k: 'x', ms: 3000, s: 4 }));
  assert.equal(recoverPending(st, s), true);
  assert.equal(s.abandons.length, 1);
  assert.equal(st.getItem(PENDING_KEY), null);
  assert.equal(recoverPending(st, s), false);
  const s2 = emptyStore(); s2.games.push({ ...game('g', 9), k: 'x' });
  st.setItem(PENDING_KEY, JSON.stringify({ t0: 9, k: 'x', ms: 3000, s: 4 }));
  assert.equal(recoverPending(st, s2), false);
  assert.equal(s2.abandons.length, 0);
});

test('export filename', () => {
  assert.equal(exportFilename(new Date(2026, 0, 5)), 'better-zetamac-2026-01-05.json');
});

test('config keys: 8 hex chars, distinct per preset, stable under irrelevant differences', () => {
  const keys = presets().slice(0, 8).map((p) => configKey(p.config));
  assert.ok(keys.every((k) => /^[0-9a-f]{8}$/.test(k)));
  assert.equal(new Set(keys).size, 8);
  const std = presets()[0].config;
  // Order of ops/modes and unused ranges don't matter.
  assert.equal(configKey({ ...std, ops: ['div', 'mul', 'sub', 'add'] }), configKey(std));
  assert.equal(configKey({ modes: ['ratios', 'percent'], durationS: 120, ranges: { add: [[1, 2], [3, 4]] } }), keys[6]);
  // Anything that changes problems makes a new key.
  assert.notEqual(configKey({ ...std, durationS: 60 }), configKey(std));
  assert.notEqual(configKey({ ...std, ranges: { ...std.ranges, add: [[2, 99], [2, 100]] } }), configKey(std));
  // The default Custom equals Standard, so it shares its records.
  assert.equal(configKey(presets()[8].config), configKey(std));
  assert.deepEqual(canonicalConfig({ modes: ['standard'], ops: ['mul'], durationS: 60 }).ranges, { mul: [[2, 12], [2, 100]] });
});

test('custom validation', () => {
  const ok = { modes: ['standard'], ops: ['add'], ranges: { add: [[2, 100], [2, 100]] }, durationS: 120 };
  assert.deepEqual(validateCustom(ok), []);
  assert.equal(validateCustom({ ...ok, modes: [] }).length, 1);
  assert.equal(validateCustom({ ...ok, ops: [] }).length, 1);
  assert.equal(validateCustom({ ...ok, durationS: 5 }).length, 1);
  assert.equal(validateCustom({ ...ok, ranges: { add: [[50, 10], [2, 3]] } }).length, 1);
  assert.equal(validateCustom({ ...ok, ops: ['div'], ranges: { mul: [[0, 0], [2, 3]] } }).length, 1);
});
