// @ts-check
/**
 * Stats screen (§9.6). Everything is computed when the screen is drawn, from
 * the selected config's completed games. Sections, in order: Summary → Score
 * history → PRs → Sessions → Daily → Segments → Latency → Slowest facts /
 * heatmap → Prediction → Export / Import.
 */
import { gamesFor, summary, sessions, daily, prs, bestSoFar, rollingMean, segments, latencyByCategory, factMedians, slowestFacts, heatmaps, gamesPerDay } from './stats.js';
import { fit, predictNext, pBeat, eta, calibration, curve, Z80 } from './model.js';
import { classifier, modesOf } from './gen/index.js';
import { configName } from './presets.js';
import { usage } from './store.js';
import { lineChart, barChart, hBars, heatmap } from './charts.js';
import { esc, fmt, fmtSigned, localDate } from './util.js';

let predictionOpen = false;

/**
 * @param {HTMLElement} root
 * @param {object} o
 * @param {import('./store.js').Store} o.store
 * @param {string} o.k
 * @param {number} o.now
 * @param {[string, string][]} o.presetKeys  [key, name] for presets 1–9
 * @param {(k: string) => void} o.onSelect
 * @param {(k: string, v: number) => void} o.onTarget
 * @param {() => void} o.onExport
 * @param {() => void} o.onImport
 */
export function renderStats(root, o) {
  const { store, k, now } = o;
  const cfg = store.configs[k] ?? { modes: ['standard'], durationS: 120 };
  const games = gamesFor(store.games, k);
  const abandons = store.abandons.filter((a) => a.k === k);
  const classify = classifier(cfg);

  // Every section renders even with no games, so the layout is visible before the first game.
  root.innerHTML = [
    header(o),
    summarySection(games, abandons, now),
    games.length ? '' : '<p class="note">No completed games for this config yet. Charts fill in as you play; abandoned games don’t count.</p>',
    historySection(games),
    prSection(games),
    sessionSection(games),
    dailySection(games, now),
    segmentSection(games, cfg.durationS),
    latencySection(games, classify),
    factSection(games, cfg, classify),
    predictionSection(games, now, store.settings.targets[k]),
    dataSection(store),
  ].join('');

  root.querySelector('#cfg')?.addEventListener('change', (e) => o.onSelect(/** @type {HTMLSelectElement} */ (e.target).value));
  root.querySelector('#target')?.addEventListener('change', (e) => o.onTarget(k, Number(/** @type {HTMLInputElement} */ (e.target).value)));
  root.querySelector('#export')?.addEventListener('click', o.onExport);
  root.querySelector('#import')?.addEventListener('click', o.onImport);
  root.querySelector('#pred')?.addEventListener('toggle', (e) => { predictionOpen = /** @type {HTMLDetailsElement} */ (e.target).open; });
}

/** @param {Parameters<typeof renderStats>[1]} o */
function header({ store, k, presetKeys }) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  /** @type {Map<string, number>} */
  const lastPlayed = new Map();
  for (const g of store.games) { counts.set(g.k, (counts.get(g.k) ?? 0) + 1); lastPlayed.set(g.k, Math.max(lastPlayed.get(g.k) ?? 0, g.t1)); }
  for (const a of store.abandons) if (!lastPlayed.has(a.k)) lastPlayed.set(a.k, a.t0);
  const keys = [...new Set([...presetKeys.map(([key]) => key), ...[...lastPlayed.keys()].sort((a, b) => (lastPlayed.get(b) ?? 0) - (lastPlayed.get(a) ?? 0)), k])];
  const names = new Map(presetKeys);
  const opts = keys.map((key) => {
    const name = store.configs[key] ? configName(key, store.configs) : names.get(key) ?? `Custom · ${key}`;
    return `<option value="${key}"${key === k ? ' selected' : ''}>${esc(name)} · ${counts.get(key) ?? 0} games</option>`;
  });
  return `<header><h1 class="display">Stats</h1><select id="cfg" aria-label="Config">${opts.join('')}</select></header>`
    + '<p class="hint" style="margin-top:8px">Esc / S back &middot; T theme</p>';
}

/** @param {number | string | null} v @param {string} l */
const tile = (v, l) => `<div class="tile"><div class="v">${v == null ? '&mdash;' : esc(v)}</div><div class="l">${esc(l)}</div></div>`;

/** @param {import('./game.js').GameRecord[]} games @param {import('./game.js').AbandonRecord[]} abandons @param {number} now */
function summarySection(games, abandons, now) {
  const s = summary(games, abandons, now);
  const pct = s.abandonRate == null ? null : `${fmt(s.abandonRate * 100, 0)}%`;
  return `<section><div class="tiles">${[
    tile(s.pr, 'PR'), tile(s.last10 == null ? null : fmt(s.last10), 'Last-10 avg'), tile(s.today == null ? null : fmt(s.today), 'Today avg'),
    tile(s.session == null ? null : fmt(s.session), 'Session avg'), tile(s.completed, 'Games completed'), tile(pct, 'Abandon rate'),
  ].join('')}</div></section>`;
}

const NO_GAMES = 'No games yet';

/** @param {number} cols @param {string} text */
const emptyRow = (cols, text) => `<tr><td colspan="${cols}" class="muted">${esc(text)}</td></tr>`;

/** @param {import('./game.js').GameRecord[]} games */
function historySection(games) {
  if (!games.length) {
    const chart = lineChart({ x: [1, 10], y: [0, 40], xLabel: 'games', aria: 'Score history (no games yet)', layers: [], empty: NO_GAMES });
    return `<section><h2 class="display">Score history</h2>${chart}</section>`;
  }
  const ys = games.map((g) => g.s);
  const roll = rollingMean(ys, 10);
  const best = bestSoFar(games);
  /** @type {import('./charts.js').Pt[]} */
  const pts = ys.map((y, i) => [i + 1, y]);
  const lo = Math.min(...ys), hi = Math.max(...ys);
  const chart = lineChart({
    x: [1, Math.max(2, ys.length)], y: [Math.max(0, lo - 2), hi + 2], xLabel: 'games', aria: 'Score history',
    layers: [
      { type: 'dots', pts, cls: 'k-muted' },
      { type: 'line', pts: roll.map((y, i) => [i + 1, y]), cls: 'k-text', label: '10-game avg' },
      { type: 'step', pts: best.map((y, i) => [i + 1, y]), cls: 'k-accent', label: 'PR' },
    ],
  });
  return `<section><h2 class="display">Score history</h2>${chart}</section>`;
}

/** @param {number} ms */
const dateTime = (ms) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
/** @param {number} ms */
const dateOnly = (ms) => new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/** @param {import('./game.js').GameRecord[]} games */
function prSection(games) {
  const p = prs(games);
  const rows = p.list.length ? [...p.list].reverse().map((r) => `<tr><td>${esc(dateOnly(r.t1))}</td><td class="r">${r.s}</td>`
    + `<td class="r">${r.gain == null ? 'baseline' : `+${r.gain}`}</td><td class="r">${r.days == null ? '&mdash;' : fmt(r.days, 1)}</td>`
    + `<td class="r">${r.between == null ? '&mdash;' : r.between}</td></tr>`).join('') : emptyRow(5, NO_GAMES);
  const facts = !p.list.length ? 'Your first completed game sets the baseline.'
    : p.list.length > 1
    ? `Days between PRs: mean ${fmt(p.meanDays, 1)}, median ${fmt(p.medianDays, 1)} &middot; mean gain +${fmt(p.meanGain, 1)}`
      + (p.shrinking == null ? '' : ` &middot; last 3 gains ${p.shrinking ? 'shrinking' : 'not shrinking'}`)
    : 'Only the baseline so far: beat it to set a PR.';
  return `<section><h2 class="display">PRs</h2><table><thead><tr><th>Date</th><th class="r">Score</th><th class="r">Gain</th>`
    + `<th class="r">Days since prev</th><th class="r">Games between</th></tr></thead><tbody>${rows}</tbody></table><p class="note">${facts}</p></section>`;
}

/** @param {import('./game.js').GameRecord[]} games */
function sessionSection(games) {
  const ses = sessions(games).reverse();
  const rows = ses.length ? ses.slice(0, 15).map((s) => `<tr><td>${esc(dateTime(s.t0))}</td><td class="r">${s.n}</td><td class="r">${fmt(s.avg)}</td>`
    + `<td class="r">${s.best}</td><td class="r">${s.delta == null ? '&mdash;' : esc(fmtSigned(s.delta))}</td></tr>`).join('') : emptyRow(5, NO_GAMES);
  const more = ses.length > 15 ? `<p class="note">Showing the latest 15 of ${ses.length} sessions.</p>` : '';
  return `<section><h2 class="display">Sessions</h2><table><thead><tr><th>Started</th><th class="r">Games</th><th class="r">Avg</th>`
    + `<th class="r">Best</th><th class="r">&Delta; avg</th></tr></thead><tbody>${rows}</tbody></table>`
    + `<p class="note">A new session starts after more than 60 min between games.</p>${more}</section>`;
}

/** @param {import('./game.js').GameRecord[]} games @param {number} now */
function dailySection(games, now) {
  const days = daily(games);
  const by = new Map(days.map((d) => [d.date, d]));
  // A 30-day window ending on the most recent day played, or today with no games.
  const [y, m, d] = (days.length ? days[days.length - 1].date : localDate(now)).split('-').map(Number);
  const bars = [];
  for (let i = 29; i >= 0; i--) {
    const date = localDate(new Date(y, m - 1, d - i).getTime());
    const e = by.get(date);
    if (e) bars.push({ label: date.slice(5), value: e.avg, value2: e.n, title: `${date}: avg ${fmt(e.avg)} over ${e.n} game${e.n === 1 ? '' : 's'}` });
    else bars.push({ label: date.slice(5), value: 0, value2: 0, title: `${date}: no games` });
  }
  const chart = barChart({ bars, label2: 'games/day', aria: 'Daily average score', empty: days.length ? '' : NO_GAMES });
  const today = new Date(now);
  const cutoff = localDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 13).getTime());
  const recent = days.filter((x) => x.date >= cutoff).reverse();
  const table = recent.length
    ? `<table><thead><tr><th>Date</th><th class="r">Games</th><th class="r">Avg</th></tr></thead><tbody>${recent.map((x) => `<tr><td>${x.date}</td><td class="r">${x.n}</td><td class="r">${fmt(x.avg)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="note">No games in the last 14 days.</p>';
  return `<section><h2 class="display">Daily</h2>${chart}${table}</section>`;
}

/** @param {import('./game.js').GameRecord[]} games @param {number} durationS */
function segmentSection(games, durationS) {
  const s = segments(games, durationS);
  const b = [0, 1, 2, 3].map((i) => Math.round((i * durationS) / 3));
  const avg = s ? s.avg : [0, 0, 0];
  const chart = barChart({
    bars: avg.map((v, i) => ({ label: `${b[i]}–${b[i + 1]}s`, value: v })), h: 150, aria: 'Problems solved per third of the game', empty: s ? '' : NO_GAMES,
  });
  const note = s ? `averaged over the last ${s.n} game${s.n === 1 ? '' : 's'}` : 'averaged over your last 20 games';
  return `<section><h2 class="display">Score by segment</h2>${chart}<p class="note">Problems solved in each third, ${note}.</p></section>`;
}

/** @param {import('./game.js').GameRecord[]} games @param {ReturnType<typeof classifier>} classify */
function latencySection(games, classify) {
  const rows = latencyByCategory(games, classify);
  const chart = !rows.length ? barChart({ bars: [], h: 120, aria: 'Median latency by operation (no data yet)', empty: 'No answers yet' }) : hBars({ rows: rows.map((r) => ({ label: r.cat, value: r.median, text: `${fmt(r.median / 1000, 2)} s · ${r.n}` })), aria: 'Median latency by operation' });
  return `<section><h2 class="display">Latency by operation</h2>${chart}<p class="note">Median time per correct answer, with the number of answers.</p></section>`;
}

/**
 * @param {import('./game.js').GameRecord[]} games
 * @param {import('./gen/common.js').Config} cfg
 * @param {ReturnType<typeof classifier>} classify
 */
function factSection(games, cfg, classify) {
  const factsApply = modesOf(cfg).every((m) => m.facts);
  if (!factsApply) {
    return '<section><h2 class="display">Slowest facts</h2><p class="note">This mode groups problems by category instead of by single facts, so see Latency by operation above.</p></section>';
  }
  const medians = factMedians(games, classify);
  const slow = slowestFacts(medians, 15);
  const list = slow.length
    ? `<ol class="facts">${slow.map((f) => `<li><span>${esc(f.fact)}</span><span class="ms">${fmt(f.median / 1000, 2)} s</span></li>`).join('')}</ol>`
    : '<p class="note">Facts appear once they’ve come up at least 3 times.</p>';
  const maps = heatmaps(cfg, medians).map((h) => `<p class="note">${esc(h.sym)} heatmap: rows are the left operand, columns the right. Darker is slower.</p>${heatmap({ ...h, aria: `${h.sym} latency heatmap` })}`).join('');
  return `<section><h2 class="display">Slowest facts</h2>${list}<p class="note">Median of the last 10 times each fact appeared, for facts seen at least 3 times.</p>${maps}</section>`;
}

/**
 * @param {import('./game.js').GameRecord[]} games @param {number} now @param {number | undefined} savedTarget
 */
function predictionSection(games, now, savedTarget) {
  const ys = games.map((g) => g.s);
  const f = fit(ys);
  const open = predictionOpen ? ' open' : '';
  if (!f) {
    return `<section><details id="pred"${open}><summary>How the model predicts</summary><p class="note">The model needs 10 completed games for this config; you have ${ys.length}.</p></details></section>`;
  }
  const pr = Math.max(...ys);
  const nx = predictNext(f);
  const target = savedTarget ?? pr + 10;
  const e = eta(f, target, gamesPerDay(games, now));
  const cal = calibration(games);
  const sign = f.beta < 0 ? '−' : '+';
  const etaText = !e.reachable
    ? 'not reachable at current trend'
    : e.gamesLeft === 0 ? 'already at or above the trend'
      : `~${e.gamesLeft} more games${e.daysLeft == null ? ' (no games in the last 14 days to estimate days)' : ` · ~${fmt(e.daysLeft, 0)} days at your recent pace`}`;

  /** @type {import('./charts.js').Pt[]} */ const fitted = [];
  /** @type {import('./charts.js').Pt[]} */ const lo = [];
  /** @type {import('./charts.js').Pt[]} */ const hi = [];
  for (let n = 1; n <= f.N + 1; n++) {
    const c = curve(f, n);
    fitted.push([n, c]); lo.push([n, c - Z80 * f.sigma]); hi.push([n, c + Z80 * f.sigma]);
  }
  const all = [...ys, nx.lo, nx.hi, ...lo.map((p) => /** @type {number} */ (p[1])), ...hi.map((p) => /** @type {number} */ (p[1]))];
  const chart = lineChart({
    x: [1, f.N + 1], y: [Math.max(0, Math.floor(Math.min(...all))), Math.ceil(Math.max(...all))], xLabel: 'games', aria: 'Model fit',
    layers: [
      { type: 'band', lo, hi },
      { type: 'dots', pts: ys.map((y, i) => [i + 1, y]), cls: 'k-muted' },
      { type: 'line', pts: fitted, cls: 'k-accent', label: 'fit' },
      { type: 'point', x: f.N + 1, y: nx.mu, cls: 'k-accent', label: 'next' },
    ],
  });
  const calText = cal
    ? `Over the last ${cal.n} predicted game${cal.n === 1 ? '' : 's'}: mean absolute error ${fmt(cal.mae, 1)}, 80% interval coverage ${fmt(cal.coverage * 100, 0)}%.`
      + (cal.n >= 20 && cal.coverage < 0.7 ? ' Coverage well below 80% means &sigma;&#770; is too small.' : '')
    : 'Calibration appears once games have been played with a prediction shown.';
  return `<section><details id="pred"${open}><summary>How the model predicts</summary>
<p class="eq">&ycirc; = ${fmt(f.alpha, 1)} ${sign} ${fmt(Math.abs(f.beta), 2)}&middot;ln(n)</p>
<div class="kv"><div><span>&alpha;</span>${fmt(f.alpha, 2)}</div><div><span>&beta;</span>${fmt(f.beta, 2)}</div><div><span>&sigma;&#770;</span>${fmt(f.sigma, 2)}</div>
<div><span>R&sup2;</span>${fmt(f.r2, 2)}</div><div><span>N</span>${f.N}</div><div><span>n<sub>eff</sub></span>${fmt(f.neff, 1)}</div><div><span>H</span>${f.H}</div></div>
<p>Next game: <strong>${fmt(nx.mu, 1)}</strong> <span class="muted">(80%: ${fmt(nx.lo, 0)}&ndash;${fmt(nx.hi, 0)})</span> &middot; P(beat PR ${pr}) = ${fmt(pBeat(nx.mu, f.sigma, pr) * 100, 0)}%</p>
<div class="row"><label for="target">Target</label><input id="target" type="number" min="1" step="1" value="${target}"><span class="muted">${esc(etaText)}</span></div>
${chart}
<p class="note">Fit: weighted least squares on ln(n), recency weights w = 0.5^((N&minus;n)/${f.H}). Band is &plusmn;1.2816&sigma;&#770; (80%).</p>
<p class="note">${calText}</p>
<p class="note">Limits: ignores day-to-day form and sleep; the log curve has no hard ceiling; estimates are noisy for small N.</p>
</details></section>`;
}

/** @param {import('./store.js').Store} store */
function dataSection(store) {
  const u = usage(store);
  const warn = u >= 0.8 ? '<p class="notice">Storage 80% &mdash; export a backup.</p>' : '';
  return `<section><h2 class="display">Data</h2><div class="row"><button id="export" class="btn" type="button">Export</button>`
    + `<button id="import" class="btn" type="button">Import</button><span class="muted">${store.games.length} games &middot; ${store.abandons.length} abandons &middot; ~${fmt(u * 100, 1)}% of storage</span></div>`
    + `<p id="io-msg" class="note" role="status"></p>${warn}`
    + '<p class="note"><strong>Export</strong> saves all your data as a <code>.json</code> file.</p>'
    + '<p class="note"><strong>Import</strong> accepts only files from Better Zetamac’s Export (not Zetamac or CSV). It adds new games, skips duplicates and deletes nothing.</p></section>';
}
