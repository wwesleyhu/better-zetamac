// @ts-check
/**
 * Boot, screen router, keyboard map and the game's DOM loop.
 *
 * Screens: Ready ⇄ Game → Results, plus Stats (opened from Ready/Results).
 * Hot-path rule (§10): a correct answer causes one textContent swap for the
 * prompt and no layout reads. Storage is never written while a game is in
 * progress, apart from a small pending record if the tab is hidden.
 */
import { mulberry32 } from './rng.js';
import { presets, configKey, validateCustom, DEFAULT_CUSTOM } from './presets.js';
import { inputRules, classifier, CUSTOM_MODES, MODES } from './gen/index.js';
import { ALL_OPS, OP_SYM, ZETAMAC_RANGES } from './gen/common.js';
import { createGame, submit, markShown, complete, abandon, isExpired, remainingMs, clockText } from './game.js';
import { load, save, recoverPending, merge, parseImport, exportJSON, exportFilename, PENDING_KEY } from './store.js';
import { gamesFor, sessions, prs, weakFacts } from './stats.js';
import { fit, predictNext, Z80 } from './model.js';
import { fmt, fmtSigned, esc } from './util.js';
import { renderStats } from './statsView.js';
import { inject } from '@vercel/analytics';

/** @typedef {import('./gen/common.js').Config} Config */
/** @typedef {'ready' | 'game' | 'results' | 'stats'} Screen */

// ── Storage (localStorage can throw on access in some file:// / privacy setups) ──
/** @type {Storage} */
let storage;
try { storage = window.localStorage; storage.getItem('bz:probe'); } catch {
  /** @type {Map<string, string>} */
  const m = new Map();
  storage = /** @type {any} */ ({
    getItem: (/** @type {string} */ k) => m.get(k) ?? null,
    setItem: (/** @type {string} */ k, /** @type {unknown} */ v) => m.set(k, String(v)),
    removeItem: (/** @type {string} */ k) => m.delete(k),
  });
}

const loaded = load(storage);
const store = loaded.store;
if (recoverPending(storage, store)) persist();

// ── DOM ──
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const el = {
  screens: /** @type {Record<Screen, HTMLElement>} */ ({ ready: $('ready'), game: $('game'), results: $('results'), stats: $('stats') }),
  presets: $('presets'), start: $('start'), custom: /** @type {HTMLFormElement} */ ($('custom')), cErrors: $('c-errors'), notice: $('notice'),
  prompt: $('prompt'), answer: /** @type {HTMLInputElement} */ ($('answer')), clock: $('clock'), score: $('score'),
  resScore: $('res-score'), resPr: $('res-pr'), resLine: $('res-line'), resNotice: $('res-notice'),
  theme: $('theme'), touchbar: $('touchbar'), keyrow: $('keyrow'), statsBody: $('stats-body'), importFile: /** @type {HTMLInputElement} */ ($('import-file')),
};

// ── App state ──
const ui = {
  /** @type {Screen} */ screen: 'ready',
  /** @type {Screen} */ statsReturn: 'ready',
  selected: store.settings.lastPreset,
  /** @type {ReturnType<typeof createGame> | null} */ game: null,
  /** @type {ReturnType<typeof setTimeout> | undefined} */ timer: undefined,
  rules: inputRules({ modes: ['standard'], durationS: 120 }),
  lastValid: '',
  /** @type {string | null} */ lastKey: null,
  /** @type {string | null} */ statsKey: null,
};

const allPresets = () => presets(store.settings.custom ?? DEFAULT_CUSTOM);
const currentPreset = () => allPresets()[ui.selected - 1];
const STANDARD_KEY = configKey(presets()[0].config);

/** Save the whole store. Called only outside active play. */
function persist() {
  const r = save(storage, store);
  return r.ok ? null : r.error;
}

/** Make sure a config's definition is in the store so stats can label and classify it. @param {string} k @param {string} name @param {Config} cfg */
function registerConfig(k, name, cfg) {
  const cur = store.configs[k];
  if (!cur || (cur.name === 'Custom' && name !== 'Custom')) store.configs[k] = { name, ...cfg };
}

// ── Theme (§9.2): follows the OS until T/toggle sets it explicitly ──
const mq = window.matchMedia('(prefers-color-scheme: dark)');
const resolvedTheme = () => (store.settings.theme === 'system' ? (mq.matches ? 'dark' : 'light') : store.settings.theme);
function applyTheme() {
  const t = resolvedTheme();
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#262624' : '#faf9f5');
}
function toggleTheme() {
  store.settings.theme = resolvedTheme() === 'dark' ? 'light' : 'dark';
  applyTheme();
  // During a game the choice is saved with the game record, keeping storage writes at zero mid-game.
  if (ui.screen !== 'game') persist();
}
mq.addEventListener('change', () => { if (store.settings.theme === 'system') applyTheme(); });

// ── Screen router ──
/** @param {Screen} s */
function show(s) {
  for (const [name, node] of Object.entries(el.screens)) node.hidden = name !== s;
  const node = el.screens[s];
  node.classList.remove('fade');
  if (s === 'results' || s === 'stats') { void node.offsetWidth; node.classList.add('fade'); }
  ui.screen = s;
  for (const b of el.touchbar.querySelectorAll('.tb')) /** @type {HTMLElement} */ (b).hidden = !(/** @type {HTMLElement} */ (b).dataset.on ?? '').split(' ').includes(s);
}

// ── Ready ──
function renderReady() {
  /** @type {Map<string, number>} */
  const best = new Map();
  for (const g of store.games) best.set(g.k, Math.max(best.get(g.k) ?? 0, g.s));
  el.presets.innerHTML = allPresets().map((p) => {
    const pr = best.get(configKey(p.config));
    return `<li><button type="button" class="preset" data-n="${p.n}" aria-current="${p.n === ui.selected}">`
      + `<span class="n">${p.n}</span><span>${esc(p.name)}</span>`
      + `<span class="meta">${p.config.durationS}s &middot; PR ${pr ?? '&mdash;'}</span></button></li>`;
  }).join('');
  const sel = allPresets().find((p) => p.n === ui.selected);
  el.start.innerHTML = `<span>Start ${esc(sel?.name ?? '')}</span><kbd>Enter &#8629;</kbd>`;
  el.custom.hidden = ui.selected !== 9;
  if (ui.selected === 9) fillCustomForm();
}

/** @param {number} n */
function selectPreset(n) {
  if (n < 1 || n > 9) return;
  ui.selected = n;
  store.settings.lastPreset = n;
  persist();
  renderReady();
}

function showReady() {
  renderReady();
  show('ready');
  if (loaded.warning) notice(loaded.warning);
}

/** @param {string | null} msg */
function notice(msg) {
  el.notice.hidden = !msg;
  el.notice.textContent = msg ?? '';
}

el.presets.addEventListener('click', (e) => {
  const b = /** @type {HTMLElement} */ (e.target).closest('.preset');
  if (b instanceof HTMLElement) selectPreset(Number(b.dataset.n));
});

// ── Custom form (§9.4) ──
const MODE_LABELS = Object.fromEntries(CUSTOM_MODES.map((m) => [m, MODES[m].label]));
$('c-modes').insertAdjacentHTML('beforeend', CUSTOM_MODES.map((m) => `<label><input type="checkbox" name="mode" value="${m}"> ${esc(MODE_LABELS[m])}</label>`).join(''));
$('c-ops').insertAdjacentHTML('beforeend', ALL_OPS.map((o) => `<label><input type="checkbox" name="op" value="${o}"> ${OP_SYM[o]}</label>`).join(''));

function fillCustomForm() {
  const c = store.settings.custom ?? DEFAULT_CUSTOM;
  const f = el.custom;
  for (const i of f.querySelectorAll('input[name="mode"]')) /** @type {HTMLInputElement} */ (i).checked = c.modes.includes(/** @type {HTMLInputElement} */ (i).value);
  for (const i of f.querySelectorAll('input[name="op"]')) /** @type {HTMLInputElement} */ (i).checked = (c.ops ?? ALL_OPS).includes(/** @type {any} */ (i).value);
  const r = { add: c.ranges?.add ?? ZETAMAC_RANGES.add, mul: c.ranges?.mul ?? ZETAMAC_RANGES.mul };
  for (const op of /** @type {const} */ (['add', 'mul'])) for (const a of [0, 1]) for (const b of [0, 1]) {
    /** @type {HTMLInputElement} */ (f.elements.namedItem(`${op}${a}${b}`)).value = String(r[op][a][b]);
  }
  /** @type {HTMLInputElement} */ (f.elements.namedItem('duration')).value = String(c.durationS);
  syncCustomEnabled();
  showCustomErrors([]);
}

/** @returns {Config} */
function readCustomForm() {
  const f = el.custom;
  const checked = (/** @type {string} */ name) => [...f.querySelectorAll(`input[name="${name}"]:checked`)].map((i) => /** @type {HTMLInputElement} */ (i).value);
  const num = (/** @type {string} */ name) => Number(/** @type {HTMLInputElement} */ (f.elements.namedItem(name)).value);
  const rng = (/** @type {string} */ op) => /** @type {[[number, number], [number, number]]} */ ([[num(`${op}00`), num(`${op}01`)], [num(`${op}10`), num(`${op}11`)]]);
  return { modes: checked('mode'), ops: /** @type {any} */ (checked('op')), ranges: { add: rng('add'), mul: rng('mul') }, durationS: num('duration') };
}

function syncCustomEnabled() {
  const c = readCustomForm();
  /** @type {HTMLFieldSetElement} */ ($('c-ops')).disabled = !c.modes.some((m) => MODES[m].hasOps);
  /** @type {HTMLFieldSetElement} */ ($('c-ranges')).disabled = !c.modes.includes('standard');
}

/** @param {string[]} errs */
function showCustomErrors(errs) {
  el.cErrors.hidden = !errs.length;
  el.cErrors.innerHTML = errs.map((e) => `<li>${esc(e)}</li>`).join('');
}

/** Validate and save the form. Returns true if it is valid. */
function commitCustom() {
  const c = readCustomForm();
  const errs = validateCustom(c);
  showCustomErrors(errs);
  if (errs.length) return false;
  store.settings.custom = c;
  persist();
  // Refresh only the Custom row's meta (re-rendering the list would rebuild the form).
  const row = el.presets.querySelector('.preset[data-n="9"] .meta');
  const k = configKey(c);
  const pr = store.games.reduce((m, g) => (g.k === k ? Math.max(m, g.s) : m), -1);
  if (row) row.innerHTML = `${Math.round(c.durationS)}s &middot; PR ${pr >= 0 ? pr : '&mdash;'}`;
  return true;
}

el.custom.addEventListener('change', () => { syncCustomEnabled(); commitCustom(); });
el.custom.addEventListener('submit', (e) => { e.preventDefault(); if (ui.selected !== 9 || commitCustom()) startGame(); });

// ── Game ──
function startGame() {
  const preset = currentPreset();
  if (preset.custom) {
    const errs = validateCustom(store.settings.custom ?? DEFAULT_CUSTOM);
    if (errs.length) { showCustomErrors(errs); return; }
  }
  const cfg = preset.config;
  const k = configKey(cfg);
  registerConfig(k, preset.name, cfg);

  // All preparation happens before t0, so it never uses up game time.
  const f = fit(gamesFor(store.games, k).map((g) => g.s));
  /** @type {[number, number] | null} */
  const pred = f ? [round2(predictNext(f).mu), round2(f.sigma)] : null;
  const ctx = cfg.modes.includes('weak')
    ? { weakFacts: weakFacts(gamesFor(store.games, STANDARD_KEY), classifier(presets()[0].config)) }
    : undefined;
  ui.rules = inputRules(cfg);
  el.answer.inputMode = ui.rules.extraKeys.includes('.') ? 'decimal' : 'numeric';
  const extra = [...ui.rules.extraKeys].filter((k) => k !== '.'); // the decimal pad already has "."
  el.keyrow.innerHTML = extra.map((k) => `<button type="button" class="xk" data-key="${k}" aria-label="${EXTRA_KEYS[k].aria}">${EXTRA_KEYS[k].text}</button>`).join('');
  el.keyrow.hidden = !extra.length;
  el.answer.value = '';
  ui.lastValid = '';
  el.score.textContent = 'Score 0';
  el.clock.textContent = clockText(cfg.durationS * 1000);
  show('game');
  el.answer.focus();

  const g = createGame({ cfg, k, rng: mulberry32(Date.now()), epoch: Date.now(), now: performance.now(), pred, ctx });
  ui.game = g;
  ui.lastKey = k;
  el.prompt.textContent = g.cur.prompt;
  markShown(g, performance.now());
  tick();
}

/** @param {number} x */
const round2 = (x) => Math.round(x * 100) / 100;

/** Timer: a setTimeout chain aligned to whole seconds of time remaining. It only updates the clock text. */
function tick() {
  const g = ui.game;
  if (!g) return;
  const now = performance.now();
  if (isExpired(g, now)) { endGame(); return; }
  const rem = remainingMs(g, now);
  el.clock.textContent = clockText(rem);
  ui.timer = setTimeout(tick, rem % 1000 || 1000);
}

function endGame() {
  const g = ui.game;
  if (!g) return;
  clearTimeout(ui.timer);
  ui.game = null;
  const rec = complete(g, Math.max(performance.now(), g.endAt));
  store.games.push(rec);
  const err = persist();
  clearPending();
  renderResults(rec, err);
  show('results');
  el.answer.blur();
}

/** End the current game early, logging it as abandoned. */
function abandonGame() {
  const g = ui.game;
  if (!g) return;
  clearTimeout(ui.timer);
  ui.game = null;
  const a = abandon(g, performance.now());
  if (a) store.abandons.push(a);
  persist();
  clearPending();
}

function clearPending() {
  try { storage.removeItem(PENDING_KEY); } catch { /* ignore */ }
}

el.answer.addEventListener('input', (e) => {
  const g = ui.game;
  if (!g) return;
  if (/** @type {InputEvent} */ (e).isComposing) return; // resolved on compositionend
  const v = el.answer.value;
  if (!ui.rules.valid(v)) { el.answer.value = ui.lastValid; return; } // paste/IME/autofill slipped through
  ui.lastValid = v;
  const r = submit(g, v, performance.now());
  if (r === 'correct') {
    el.prompt.textContent = g.cur.prompt;
    markShown(g, performance.now());
    el.answer.value = '';
    ui.lastValid = '';
    el.score.textContent = `Score ${g.score}`;
  } else if (r === 'expired') {
    endGame();
  }
});
el.answer.addEventListener('compositionend', () => { if (ui.game) el.answer.value = ui.lastValid; });
for (const t of ['paste', 'drop', 'dragover']) el.answer.addEventListener(t, (e) => e.preventDefault());

// Focus recovery (§3.3): during a game, the input is focused again on the next frame.
el.answer.addEventListener('blur', () => { if (ui.game) requestAnimationFrame(() => { if (ui.game) el.answer.focus(); }); });
window.addEventListener('focus', () => { if (ui.game) el.answer.focus(); });
document.addEventListener('mousedown', (e) => {
  if (ui.screen === 'game' && e.target !== el.answer) e.preventDefault(); // keep focus in the input
});
el.theme.addEventListener('mousedown', (e) => e.preventDefault());

function restartGame() { abandonGame(); startGame(); }
function exitGame() { abandonGame(); el.answer.blur(); showReady(); }

el.touchbar.addEventListener('click', (e) => {
  const b = /** @type {HTMLElement} */ (e.target).closest('.tb');
  if (!(b instanceof HTMLElement)) return;
  const act = b.dataset.act;
  if (act === 'back') closeStats();
  else if (act === 'stats') openStats();
  else if (act === 'restart') { if (ui.screen === 'game') restartGame(); else startGame(); }
  else if (act === 'exit') { if (ui.screen === 'game') exitGame(); else showReady(); }
});
el.theme.addEventListener('click', () => { toggleTheme(); if (ui.game) el.answer.focus(); });

// ── Results (§9.5) ──
/** @param {import('./game.js').GameRecord} rec @param {string | null} saveErr */
function renderResults(rec, saveErr) {
  const games = gamesFor(store.games, rec.k);
  const p = prs(games);
  const prev = games.slice(0, -1);
  const prevBest = prev.length ? Math.max(...prev.map((g) => g.s)) : null;
  const isPR = prevBest != null && rec.s > prevBest;
  el.resScore.textContent = String(rec.s);
  el.resScore.classList.toggle('pr', isPR);
  el.resPr.hidden = !isPR;
  if (isPR) {
    const [a, b] = p.list.slice(-2);
    el.resPr.textContent = `New PR · +${b.s - a.s} · ${fmt(/** @type {number} */ (b.days), 1)} days since last`;
  }
  const parts = [];
  if (prevBest == null) parts.push('First game for this config');
  else if (!isPR) parts.push(`PR ${prevBest} (${rec.s === prevBest ? 'tied' : fmtSigned(rec.s - prevBest, 0)})`);
  if (rec.pred) parts.push(`predicted ${Math.round(rec.pred[0])} ± ${Math.round(Z80 * rec.pred[1])}`);
  const ses = sessions(games);
  parts.push(`session avg ${fmt(ses[ses.length - 1].avg, 1)}`);
  el.resLine.innerHTML = parts.map(esc).join('<span class="sep">&middot;</span>');
  el.resNotice.hidden = !saveErr;
  el.resNotice.textContent = saveErr ?? '';
}

// ── Stats ──
function openStats() {
  if (ui.screen === 'stats') return;
  ui.statsReturn = ui.screen === 'results' ? 'results' : 'ready';
  ui.statsKey = ui.screen === 'results' && ui.lastKey ? ui.lastKey : configKey(currentPreset().config);
  drawStats();
  show('stats');
  window.scrollTo(0, 0);
}

function drawStats() {
  renderStats(el.statsBody, {
    store, k: /** @type {string} */ (ui.statsKey), now: Date.now(), presetKeys: allPresets().map((p) => [configKey(p.config), p.name]),
    onSelect: (k) => { ui.statsKey = k; drawStats(); },
    onTarget: (k, v) => {
      if (Number.isFinite(v) && v > 0) store.settings.targets[k] = v; else delete store.settings.targets[k];
      persist(); drawStats();
    },
    onExport: exportData,
    onImport: () => el.importFile.click(),
  });
}

function closeStats() {
  if (ui.statsReturn === 'results') show('results'); else showReady();
}

function exportData() {
  const url = URL.createObjectURL(new Blob([exportJSON(store)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = exportFilename();
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

el.importFile.addEventListener('change', async () => {
  const file = el.importFile.files?.[0];
  el.importFile.value = '';
  if (!file) return;
  let msg;
  try {
    const r = merge(store, parseImport(await file.text()));
    store.games = r.store.games; store.abandons = r.store.abandons; store.configs = r.store.configs; store.settings = r.store.settings;
    const err = persist();
    msg = err ?? `Imported ${r.addedGames} new game${r.addedGames === 1 ? '' : 's'} and ${r.addedAbandons} abandon${r.addedAbandons === 1 ? '' : 's'}.`;
  } catch (e) {
    msg = `Import failed: ${e instanceof Error ? e.message : e}`;
  }
  drawStats();
  const out = el.statsBody.querySelector('#io-msg');
  if (out) out.textContent = msg;
});

// ── Keyboard (§3.3, §3.4) ──
/** @param {EventTarget | null} t */
const isTextField = (t) => t instanceof HTMLInputElement ? !['checkbox', 'radio', 'button', 'submit', 'file'].includes(t.type) && t !== el.answer
  : t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return; // Cmd+R, Cmd+Q etc. pass through
  if (/^F\d{1,2}$/.test(e.key)) return;           // F5/F11 etc. stay usable
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

  if (ui.screen === 'game') { gameKey(e, key); return; }
  if (isTextField(e.target)) { if (key === 'Escape') /** @type {HTMLElement} */ (e.target).blur(); return; }
  if (e.repeat && (key === 'r' || key === 'Enter')) { e.preventDefault(); return; }

  const act = (/** @type {() => void} */ fn) => { e.preventDefault(); fn(); };
  if (key === 't') return act(toggleTheme);
  switch (ui.screen) {
    case 'ready':
      if (key === 'r' || key === 'Enter') return act(() => { if (ui.selected !== 9 || commitCustom()) startGame(); });
      if (/^[1-9]$/.test(key)) return act(() => selectPreset(Number(key)));
      if (key === 'ArrowDown') return act(() => selectPreset(Math.min(9, ui.selected + 1)));
      if (key === 'ArrowUp') return act(() => selectPreset(Math.max(1, ui.selected - 1)));
      if (key === 's') return act(openStats);
      return;
    case 'results':
      if (key === 'r' || key === 'Enter') return act(startGame);
      if (key === 's') return act(openStats);
      if (key === 'Escape') return act(showReady);
      return;
    case 'stats':
      if (key === 'Escape' || key === 's') return act(closeStats);
  }
}, true);

/**
 * Input lock during a game: only the mode's answer keys get through, and only
 * if the resulting value stays valid. R, Esc and T are commands; S is blocked.
 * @param {KeyboardEvent} e @param {string} key
 */
function gameKey(e, key) {
  if (key === 'Backspace') return;
  if (key === 'r') { e.preventDefault(); if (!e.repeat) restartGame(); return; }
  if (key === 'Escape') { e.preventDefault(); exitGame(); return; }
  if (key === 't') { e.preventDefault(); toggleTheme(); return; }
  if (key.length !== 1 || !(/[0-9]/.test(key) || ui.rules.extraKeys.includes(key))) { e.preventDefault(); return; }
  const inp = el.answer;
  const focused = document.activeElement === inp;
  const s = focused ? inp.selectionStart ?? inp.value.length : inp.value.length;
  const t = focused ? inp.selectionEnd ?? s : s;
  if (!ui.rules.valid(inp.value.slice(0, s) + key + inp.value.slice(t))) { e.preventDefault(); return; }
  if (focused) return; // valid key: let the browser insert it and fire `input`
  // Focus was lost for a moment: don't drop the keystroke.
  e.preventDefault();
  inp.focus();
  inp.setRangeText(key, s, t, 'end');
  inp.dispatchEvent(new Event('input'));
}

/** @type {Record<string, { text: string, aria: string }>} */
const EXTRA_KEYS = { '-': { text: '\u2212', aria: 'Minus (toggles the sign)' }, '/': { text: '/', aria: 'Slash' } };

/**
 * On-screen answer key. "−" toggles a leading minus wherever the caret is, like a
 * calculator's ± key, so the sign can be added before or after the digits.
 * @param {string} key
 */
function typeExtraKey(key) {
  const inp = el.answer;
  const v = inp.value;
  const s = inp.selectionStart ?? v.length, t = inp.selectionEnd ?? s;
  const [text, from, to] = key === '-' ? [v.startsWith('-') ? v.slice(1) : `-${v}`, 0, v.length] : [key, s, t];
  if (!ui.rules.valid(v.slice(0, from) + text + v.slice(to))) return;
  if (document.activeElement !== inp) inp.focus();
  inp.setRangeText(text, from, to, 'end');
  inp.dispatchEvent(new Event('input'));
}
// Act on press, not click: it's faster, and cancelling it keeps focus (and the phone keyboard) on the answer box.
el.keyrow.addEventListener('pointerdown', (e) => {
  const b = /** @type {HTMLElement} */ (e.target).closest('.xk');
  if (!(b instanceof HTMLElement) || !ui.game) return;
  e.preventDefault();
  typeExtraKey(/** @type {string} */ (b.dataset.key));
});
// Activation without a pointer press (e.g. a screen reader) arrives as a click with detail 0.
el.keyrow.addEventListener('click', (e) => {
  const b = /** @type {HTMLElement} */ (e.target).closest('.xk');
  if (b instanceof HTMLElement && ui.game && e.detail === 0) typeExtraKey(/** @type {string} */ (b.dataset.key));
});

// ── Lifecycle: tab close/reload abandons; hidden tabs leave a pending record ──
window.addEventListener('pagehide', () => {
  if (ui.game) { abandonGame(); showReady(); }
});
document.addEventListener('visibilitychange', () => {
  const g = ui.game;
  if (!g) return;
  if (document.visibilityState === 'hidden') {
    // Mobile browsers may kill a hidden page without pagehide. Leave a record that the next load converts to an abandon.
    try { storage.setItem(PENDING_KEY, JSON.stringify({ t0: g.t0, k: g.k, ms: Math.round(performance.now() - g.start), s: g.score })); } catch { /* ignore */ }
  } else {
    clearPending();
    if (isExpired(g, performance.now())) endGame();
  }
});
window.addEventListener('pageshow', (e) => { if (e.persisted && ui.screen === 'game' && !ui.game) showReady(); });

// ── PWA (v2): only when served over http(s). From file:// the manifest fetch is
// blocked by CORS (a console error) and service workers are unavailable.
if (location.protocol === 'https:' || location.protocol === 'http:') {
  const link = document.createElement('link');
  link.rel = 'manifest'; link.href = 'manifest.webmanifest';
  document.head.append(link);
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is optional */ }); });
  }
}

// ── Vercel Web Analytics, https only: its script route exists only on Vercel
// deployments with Analytics enabled. mode is explicit because the unminified
// esbuild bundle sets NODE_ENV to "development", which would load the debug script.
if (location.protocol === 'https:') inject({ mode: 'production' });

// ── Boot ──
for (const p of presets()) registerConfig(configKey(p.config), p.name, p.config);
applyTheme();
showReady();
