// @ts-check
/**
 * Persistence in localStorage["bz:v1"] (§6). Storage is written only at game
 * end, on abandon, or from screens outside a game (settings, import). It is
 * never written while a game is being played.
 */

export const STORE_KEY = 'bz:v1';
/** Abandon record kept while a game's tab is hidden; recovered on next load if the page was killed. */
export const PENDING_KEY = 'bz:pending';
export const VERSION = 1;
/** Conservative quota assumption: 5 MiB counted as UTF-16 (2 bytes per char). Browsers differ; this errs early. */
export const QUOTA_BYTES = 5 * 1024 * 1024;

/** @typedef {import('./game.js').GameRecord} GameRecord */
/** @typedef {import('./game.js').AbandonRecord} AbandonRecord */
/**
 * @typedef {object} Settings
 * @property {'system'|'light'|'dark'} theme
 * @property {number} lastPreset
 * @property {Record<string, number>} targets
 * @property {import('./gen/common.js').Config | null} custom
 */
/**
 * @typedef {object} Store
 * @property {number} v
 * @property {Settings} settings
 * @property {Record<string, import('./gen/common.js').Config & { name: string }>} configs
 * @property {GameRecord[]} games
 * @property {AbandonRecord[]} abandons
 */

/** @returns {Store} */
export function emptyStore() {
  return { v: VERSION, settings: { theme: 'system', lastPreset: 1, targets: {}, custom: null }, configs: {}, games: [], abandons: [] };
}

/** @param {unknown} g @returns {g is GameRecord} */
export function isGame(g) {
  const o = /** @type {any} */ (g);
  return !!o && typeof o.id === 'string' && typeof o.k === 'string'
    && Number.isFinite(o.t0) && Number.isFinite(o.t1) && Number.isInteger(o.s) && o.s >= 0
    && Array.isArray(o.p) && o.p.every((/** @type {any} */ x) => Array.isArray(x) && typeof x[0] === 'string' && Number.isFinite(x[1]))
    && (o.pred === null || o.pred === undefined || (Array.isArray(o.pred) && o.pred.length === 2 && o.pred.every(Number.isFinite)));
}

/** @param {unknown} a @returns {a is AbandonRecord} */
export function isAbandon(a) {
  const o = /** @type {any} */ (a);
  return !!o && Number.isFinite(o.t0) && typeof o.k === 'string' && Number.isFinite(o.ms) && Number.isFinite(o.s);
}

/**
 * Upgrade a parsed store to the current version, one version at a time (§6.5),
 * and fill in any missing fields. It throws if the data is not a store, or
 * comes from a newer app version.
 * @param {any} raw @returns {Store}
 */
export function migrate(raw) {
  if (!raw || typeof raw !== 'object' || !Number.isInteger(raw.v)) throw new Error('Not a Better Zetamac data file (missing version).');
  if (raw.v > VERSION) throw new Error(`This data is from a newer version (v${raw.v}); this app understands v${VERSION}.`);
  // v1 is the first version: no upgrade steps yet. Future: if (raw.v === 1) { …; raw.v = 2; }
  const base = emptyStore();
  const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  return {
    v: VERSION,
    settings: {
      theme: ['system', 'light', 'dark'].includes(s.theme) ? s.theme : base.settings.theme,
      lastPreset: Number.isInteger(s.lastPreset) && s.lastPreset >= 1 && s.lastPreset <= 9 ? s.lastPreset : 1,
      targets: s.targets && typeof s.targets === 'object' ? { ...s.targets } : {},
      custom: s.custom && typeof s.custom === 'object' && Array.isArray(s.custom.modes) ? s.custom : null,
    },
    configs: raw.configs && typeof raw.configs === 'object' ? { ...raw.configs } : {},
    games: Array.isArray(raw.games) ? raw.games.filter(isGame) : [],
    abandons: Array.isArray(raw.abandons) ? raw.abandons.filter(isAbandon) : [],
  };
}

/**
 * Load the store. If the saved JSON is corrupt it is not thrown away: it is
 * copied to a backup key and the app starts fresh, with a warning.
 * @param {Storage} storage @returns {{ store: Store, warning: string | null }}
 */
export function load(storage) {
  let raw;
  try {
    raw = storage.getItem(STORE_KEY);
  } catch (e) {
    return { store: emptyStore(), warning: `Storage is unavailable (${errMsg(e)}). Games will not be saved.` };
  }
  if (raw == null) return { store: emptyStore(), warning: null };
  try {
    return { store: migrate(JSON.parse(raw)), warning: null };
  } catch (e) {
    const backup = `${STORE_KEY}:corrupt:${Date.now()}`;
    try { storage.setItem(backup, raw); } catch { /* best effort */ }
    return { store: emptyStore(), warning: `Saved data could not be read (${errMsg(e)}). A copy was kept under "${backup}".` };
  }
}

/** @param {Storage} storage @param {Store} store @returns {{ ok: true } | { ok: false, error: string }} */
export function save(storage, store) {
  try {
    storage.setItem(STORE_KEY, JSON.stringify(store));
    return { ok: true };
  } catch (e) {
    const quota = e instanceof Error && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED');
    return { ok: false, error: quota ? 'Storage is full. Export a backup from Stats, then clear old data.' : `Could not save (${errMsg(e)}).` };
  }
}

/** Estimated fraction of the localStorage quota in use (0–1+). @param {Store} store */
export function usage(store) {
  return (JSON.stringify(store).length + STORE_KEY.length) * 2 / QUOTA_BYTES;
}

/** @param {unknown} e */
const errMsg = (e) => (e instanceof Error ? e.message : String(e));

/** @param {AbandonRecord} a */
const abandonId = (a) => `${a.t0}|${a.k}`;

/**
 * Merge an imported store into the current one (§6.4). Games are de-duplicated
 * by id and abandons by t0+k, so importing the same file twice changes nothing.
 * Current settings win; imported targets fill in only missing keys.
 * @param {Store} base @param {Store} incoming
 * @returns {{ store: Store, addedGames: number, addedAbandons: number }}
 */
export function merge(base, incoming) {
  const ids = new Set(base.games.map((g) => g.id));
  const newGames = incoming.games.filter((g) => !ids.has(g.id) && ids.add(g.id));
  const aIds = new Set(base.abandons.map(abandonId));
  const newAbandons = incoming.abandons.filter((a) => !aIds.has(abandonId(a)) && aIds.add(abandonId(a)));
  const store = {
    ...base,
    settings: { ...base.settings, targets: { ...incoming.settings.targets, ...base.settings.targets } },
    configs: { ...incoming.configs, ...base.configs },
    games: [...base.games, ...newGames].sort((a, b) => a.t0 - b.t0),
    abandons: [...base.abandons, ...newAbandons].sort((a, b) => a.t0 - b.t0),
  };
  return { store, addedGames: newGames.length, addedAbandons: newAbandons.length };
}

/** Parse and validate an export file's text. Throws a readable error. @param {string} text */
export function parseImport(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('That file is not valid JSON.'); }
  return migrate(raw);
}

/** @param {Store} store */
export function exportJSON(store) {
  return JSON.stringify(store);
}

/** better-zetamac-YYYY-MM-DD.json in local time. @param {Date} [d] */
export function exportFilename(d = new Date()) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `better-zetamac-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}

/**
 * Move a pending abandon (left by a page that was killed while hidden) into the store.
 * @param {Storage} storage @param {Store} store @returns {boolean} whether one was recovered
 */
export function recoverPending(storage, store) {
  let raw;
  try { raw = storage.getItem(PENDING_KEY); } catch { return false; }
  if (raw == null) return false;
  try { storage.removeItem(PENDING_KEY); } catch { /* ignore */ }
  let a;
  try { a = JSON.parse(raw); } catch { return false; }
  if (!isAbandon(a)) return false;
  // A game with the same t0 and key means it finished after all, so this isn't an abandon.
  if (store.games.some((g) => g.t0 === a.t0 && g.k === a.k)) return false;
  if (store.abandons.some((x) => abandonId(x) === abandonId(a))) return false;
  store.abandons.push(a);
  return true;
}
