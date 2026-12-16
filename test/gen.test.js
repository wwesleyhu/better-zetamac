import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../src/rng.js';
import { gcd } from '../src/util.js';
import { MODES, problemSource, normalizeAnswer, inputRules } from '../src/gen/index.js';
import { ALL_OPS, ZETAMAC_RANGES, MINUS, THIN } from '../src/gen/common.js';
import { parse as parseStd } from '../src/gen/standard.js';
import { decToString, decMul, decAdd } from '../src/gen/decimals.js';
import { fracAnswer } from '../src/gen/fractions.js';
import { presets } from '../src/presets.js';

const N = 10_000;
const cfgOf = (name) => presets().find((p) => p.name === name).config;
const sample = (cfg, n = N, seed = 7, ctx) => {
  const next = problemSource(cfg, mulberry32(seed), ctx);
  return Array.from({ length: n }, next);
};
const inR = (x, [lo, hi]) => Number.isInteger(x) && x >= lo && x <= hi;

/** Parse a decimal string into an exact rational { n, d } with d a power of 10. */
const dec = (s) => { const [i, f = ''] = s.split('.'); return { n: BigInt(i + f), d: 10n ** BigInt(f.length) }; };

for (const name of ['Standard', 'Tables Sprint', 'Division Focus', 'Negatives', 'Decimals', 'Percent & Ratios', 'Fractions', 'Weak Facts']) {
  test(`${name}: no immediate repeats over ${N} samples`, () => {
    const ps = sample(cfgOf(name));
    for (let i = 1; i < ps.length; i++) assert.notEqual(ps[i].prompt, ps[i - 1].prompt);
  });
  test(`${name}: every canonical answer passes the input whitelist`, () => {
    const { valid } = inputRules(cfgOf(name));
    for (const p of sample(cfgOf(name), 2000)) assert.ok(valid(p.answer), `${p.prompt} = ${p.answer}`);
  });
}

test('Standard: operands in Zetamac ranges, answers correct, − and ÷ are clean reverses', () => {
  const [[a0, a1], [b0, b1]] = ZETAMAC_RANGES.add;
  for (const p of sample(cfgOf('Standard'))) {
    const { a, op, b } = parseStd(p.prompt);
    const ans = Number(p.answer);
    if (op === 'add') { assert.ok(inR(a, [a0, a1]) && inR(b, [b0, b1])); assert.equal(ans, a + b); }
    if (op === 'sub') { assert.ok(inR(b, [a0, a1]) && inR(ans, [b0, b1])); assert.equal(a - b, ans); }
    if (op === 'mul') { assert.ok(inR(a, ZETAMAC_RANGES.mul[0]) && inR(b, ZETAMAC_RANGES.mul[1])); assert.equal(ans, a * b); }
    if (op === 'div') { assert.ok(inR(b, ZETAMAC_RANGES.mul[0]) && inR(ans, ZETAMAC_RANGES.mul[1])); assert.equal(a, b * ans); }
  }
});

test('Zetamac parity: each operation is ~25% and range endpoints are reached', () => {
  const ps = sample(cfgOf('Standard'), 40_000, 3);
  const counts = { add: 0, sub: 0, mul: 0, div: 0 };
  const seen = { addL: new Set(), mulL: new Set() };
  for (const p of ps) {
    const { a, op } = parseStd(p.prompt);
    counts[op]++;
    if (op === 'add') seen.addL.add(a);
    if (op === 'mul') seen.mulL.add(a);
  }
  // σ of a share at n=40k, p=.25 is ~0.22 pp; ±1 pp is > 4σ.
  for (const op of ALL_OPS) assert.ok(Math.abs(counts[op] / ps.length - 0.25) < 0.01, `${op}: ${counts[op]}`);
  assert.ok(seen.addL.has(2) && seen.addL.has(100));
  assert.ok(seen.mulL.has(2) && seen.mulL.has(12));
  assert.equal(seen.mulL.size, 11);
});

test('Tables Sprint is × only on [2..20]²; Division Focus is ÷ only with Zetamac ranges', () => {
  for (const p of sample(cfgOf('Tables Sprint'), 3000)) {
    const { a, op, b } = parseStd(p.prompt);
    assert.equal(op, 'mul'); assert.ok(inR(a, [2, 20]) && inR(b, [2, 20]));
  }
  for (const p of sample(cfgOf('Division Focus'), 3000)) {
    const { a, op, b } = parseStd(p.prompt);
    assert.equal(op, 'div'); assert.ok(inR(b, [2, 12]) && inR(Number(p.answer), [2, 100])); assert.equal(a, b * Number(p.answer));
  }
});

test('Negatives: operands in range excluding −1,0,1; answers correct; display uses U+2212 in parens', () => {
  const re = new RegExp(`^(\\(${MINUS}\\d+\\)|\\d+) ([+${MINUS}×÷]) (\\(${MINUS}\\d+\\)|\\d+)$`);
  const num = (s) => (s.startsWith('(') ? -Number(s.slice(2, -1)) : Number(s));
  const ok = (x, m) => Number.isInteger(x) && Math.abs(x) >= 2 && Math.abs(x) <= m;
  let sawNeg = false;
  for (const p of sample(cfgOf('Negatives'))) {
    const m = re.exec(p.prompt); assert.ok(m, p.prompt);
    const a = num(m[1]), b = num(m[3]), ans = Number(p.answer);
    assert.ok(!p.prompt.includes('-'), 'ASCII hyphen must not be displayed');
    assert.ok(!p.answer.includes(MINUS) && p.answer !== '-0');
    if (a < 0) sawNeg = true;
    switch (m[2]) {
      case '+': assert.ok(ok(a, 100) && ok(b, 100)); assert.equal(ans, a + b); break;
      case MINUS: assert.ok(ok(a, 100) && ok(b, 100)); assert.equal(ans, a - b); break;
      case '×': assert.ok(ok(a, 12) && ok(b, 100)); assert.equal(ans, a * b); break;
      case '÷': assert.ok(ok(b, 12) && ok(ans, 100)); assert.equal(a, b * ans); break;
    }
  }
  assert.ok(sawNeg);
});

test('Decimals: exact answers, canonical form, operands really have decimals', () => {
  const canon = /^(0|[1-9]\d*)(\.\d*[1-9])?$/;
  for (const p of sample(cfgOf('Decimals'))) {
    const m = /^([\d.]+) ([+−×÷]) ([\d.]+)$/.exec(p.prompt); assert.ok(m, p.prompt);
    assert.match(p.answer, canon, `${p.prompt} = ${p.answer}`);
    assert.match(m[1], canon); assert.match(m[3], canon);
    const A = dec(m[1]), B = dec(m[3]), R = dec(p.answer);
    // Compare as exact rationals by cross-multiplying.
    if (m[2] === '+') assert.equal((A.n * B.d + B.n * A.d) * R.d, R.n * A.d * B.d);
    if (m[2] === '−') { assert.equal((A.n * B.d - B.n * A.d) * R.d, R.n * A.d * B.d); assert.ok(R.n > 0n); }
    if (m[2] === '×') { assert.equal(A.n * B.n * R.d, R.n * A.d * B.d); assert.ok(m[1].includes('.') || m[3].includes('.')); }
    if (m[2] === '÷') assert.equal(A.n * R.d * B.d, R.n * B.n * A.d);
  }
});

test('Decimals math: hand-checked scaled-integer cases', () => {
  const D = (s) => { const [i, f = ''] = s.split('.'); return { m: Number(i + f), d: f.length }; };
  assert.equal(decToString(decMul(D('0.05'), D('0.12'))), '0.006');
  assert.equal(decToString(decMul(D('0.5'), D('2'))), '1');
  assert.equal(decToString(decMul(D('1.2'), D('2.5'))), '3');
  assert.equal(decToString(decMul(D('0.12'), D('0.12'))), '0.0144');
  assert.equal(decToString(decAdd(D('3.4'), D('0.75'))), '4.15');
  assert.equal(decToString(decAdd(D('0.25'), D('0.75'))), '1');
  assert.equal(decToString({ m: 60, d: 4 }), '0.006'); // 0.0060 is never canonical
  assert.equal(decToString({ m: 100, d: 1 }), '10');
  assert.equal(decToString({ m: 15, d: 1 }), '1.5');
  // ÷ is multiplication run backwards: 0.006 ÷ 0.05 = 0.12
  const x = D('0.05'), y = D('0.12');
  assert.equal(decToString(decMul(x, y)), '0.006');
});

test('Percentages: all three forms, whole numbers, p ∈ [1..100], n ≤ 1000', () => {
  const forms = new Set();
  for (const p of sample(cfgOf('Percent & Ratios')).filter((q) => q.prompt.includes('%'))) {
    let m;
    if ((m = /^(\d+)% of (\d+)$/.exec(p.prompt))) { forms.add(0); assert.equal(Number(m[1]) * Number(m[2]), 100 * Number(p.answer)); }
    else if ((m = /^(\d+) is \?% of (\d+)$/.exec(p.prompt))) { forms.add(1); assert.equal(Number(p.answer) * Number(m[2]), 100 * Number(m[1])); }
    else if ((m = /^(\d+) is (\d+)% of \?$/.exec(p.prompt))) { forms.add(2); assert.equal(Number(m[2]) * Number(p.answer), 100 * Number(m[1])); }
    else assert.fail(p.prompt);
    assert.match(p.answer, /^[1-9]\d*$/);
    for (const n of p.prompt.match(/\d+/g).map(Number)) assert.ok(n >= 1 && n <= 1000);
  }
  assert.equal(forms.size, 3);
});

test('Ratios: whole-number answers, missing term in all four positions, proportion holds', () => {
  const pos = new Set();
  let ratios = 0;
  for (const p of sample(cfgOf('Percent & Ratios')).filter((q) => q.prompt.includes(':'))) {
    ratios++;
    const t = /^(\d+|\?) : (\d+|\?) = (\d+|\?) : (\d+|\?)$/.exec(p.prompt).slice(1);
    pos.add(t.indexOf('?'));
    const v = t.map((x) => (x === '?' ? Number(p.answer) : Number(x)));
    assert.equal(v[0] * v[3], v[1] * v[2]);
    assert.match(p.answer, /^[1-9]\d*$/);
  }
  assert.equal(pos.size, 4);
  assert.ok(Math.abs(ratios / N - 0.5) < 0.03, 'Percent & Ratios is mixed ~50/50');
});

test('Fractions: answers reduced, never x/1, operands proper with y ∈ [2..12], − never negative', () => {
  const F = `(\\d+(?:${THIN}/${THIN}\\d+)?)`;
  const re = new RegExp(`^${F} ([+−×÷]) ${F}$`);
  const fr = (s) => { const [n, d = '1'] = s.split(`${THIN}/${THIN}`); return { n: Number(n), d: Number(d) }; };
  for (const p of sample(cfgOf('Fractions'))) {
    const m = re.exec(p.prompt); assert.ok(m, p.prompt);
    assert.match(p.answer, /^[1-9]\d*(\/[1-9]\d*)?$/);
    const [an, ad = 1] = p.answer.split('/').map(Number);
    assert.equal(gcd(an, ad), 1, `${p.answer} not reduced`);
    if (p.answer.includes('/')) assert.notEqual(ad, 1, 'never written as x/1');
    const a = fr(m[1]), b = fr(m[3]);
    assert.ok(b.n < b.d && b.d >= 2 && b.d <= 12, 'right operand is proper');
    if (m[2] !== '−') assert.ok(a.n < a.d && a.d >= 2 && a.d <= 12, 'left operand is proper');
    let n, d;
    if (m[2] === '+') { n = a.n * b.d + b.n * a.d; d = a.d * b.d; }
    if (m[2] === '−') { n = a.n * b.d - b.n * a.d; d = a.d * b.d; }
    if (m[2] === '×') { n = a.n * b.n; d = a.d * b.d; }
    if (m[2] === '÷') { n = a.n * b.d; d = a.d * b.n; }
    assert.ok(n > 0);
    assert.equal(an * d, n * ad);
  }
  assert.equal(fracAnswer({ n: 6, d: 8 }), '3/4');
  assert.equal(fracAnswer({ n: 4, d: 2 }), '2');
});

test('answer normalization (§11)', () => {
  assert.equal(normalizeAnswer('.5'), '0.5');
  assert.equal(normalizeAnswer('.006'), '0.006');
  assert.equal(normalizeAnswer('12'), '12');
  // Exact comparison: these never equal the canonical answer.
  assert.notEqual(normalizeAnswer('-0'), '0');
  assert.notEqual(normalizeAnswer('6/8'), '3/4');
  assert.notEqual(normalizeAnswer('2/1'), '2');
  assert.notEqual(normalizeAnswer('0.0060'), '0.006');
});

test('input whitelist per mode (§3.3)', () => {
  const v = (name) => inputRules(cfgOf(name)).valid;
  assert.ok(v('Standard')('123')); assert.ok(!v('Standard')('-1')); assert.ok(!v('Standard')('1.5'));
  assert.ok(v('Negatives')('-12')); assert.ok(!v('Negatives')('1-2')); assert.ok(!v('Negatives')('--1'));
  assert.ok(v('Decimals')('.5')); assert.ok(v('Decimals')('1.')); assert.ok(!v('Decimals')('1.2.3'));
  assert.ok(v('Fractions')('7/6')); assert.ok(!v('Fractions')('1/2/3'));
  assert.equal(inputRules(cfgOf('Negatives')).extraKeys, '-');
  assert.equal(inputRules(cfgOf('Percent & Ratios')).extraKeys, '');
});

test('Weak Facts draws ~70% from the weak set, the rest plain Standard', () => {
  const weakFacts = ['7×8', '63−28', '84÷7', '57+68'];
  const ps = sample(cfgOf('Weak Facts'), 20_000, 11, { weakFacts });
  const allowed = new Set(['7 × 8', '8 × 7', '63 − 28', '84 ÷ 7', '57 + 68', '68 + 57']);
  const hits = ps.filter((p) => allowed.has(p.prompt)).length;
  // ~0.7 weak draws, minus the no-repeat redraws (a 1/4 chance of repeating when both are weak).
  assert.ok(hits / ps.length > 0.55 && hits / ps.length < 0.72, String(hits / ps.length));
  for (const p of ps.filter((q) => allowed.has(q.prompt))) {
    const { a, op, b } = parseStd(p.prompt);
    const ans = { add: a + b, sub: a - b, mul: a * b, div: a / b }[op];
    assert.equal(p.answer, String(ans));
  }
  // No weak facts yet → plain Standard.
  assert.ok(sample(cfgOf('Weak Facts'), 500, 5, { weakFacts: [] }).every((p) => parseStd(p.prompt)));
});

test('every mode classifies its own prompts', () => {
  for (const [id, mode] of Object.entries(MODES)) {
    const cfg = { modes: [id], ops: [...ALL_OPS], durationS: 60 };
    for (const p of sample(cfg, 500)) assert.notEqual(mode.category(p.prompt), null, `${id}: ${p.prompt}`);
  }
});
