// @ts-check
/** Small pure helpers shared by generators, stats and the model. */

/** Greatest common divisor of two non-negative integers. @param {number} a @param {number} b */
export function gcd(a, b) {
  a = Math.abs(a); b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Median of a numeric array (does not mutate). Returns NaN for an empty array. @param {number[]} xs */
export function median(xs) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** @param {number[]} xs */
export function mean(xs) {
  if (!xs.length) return NaN;
  let t = 0;
  for (const x of xs) t += x;
  return t / xs.length;
}

/** Local calendar date of an epoch-ms timestamp as YYYY-MM-DD. @param {number} ms */
export function localDate(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Deterministic JSON: object keys sorted recursively, arrays kept in order. @param {unknown} v @returns {string} */
export function canonicalJSON(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJSON).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = /** @type {Record<string, unknown>} */ (v);
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJSON(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

/** Escape text for safe insertion into HTML/SVG markup. @param {unknown} s */
export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Format a number to `d` decimals, dropping a trailing ".0…" when it is an integer; "—" for null/NaN. @param {number | null | undefined} x @param {number} [d] */
export function fmt(x, d = 1) {
  if (x == null || !Number.isFinite(x)) return '—';
  const r = Number(x.toFixed(d));
  return Number.isInteger(r) ? String(r) : r.toFixed(d);
}

/** Signed format with a Unicode minus. @param {number | null | undefined} x @param {number} [d] */
export function fmtSigned(x, d = 1) {
  if (x == null || !Number.isFinite(x)) return '—';
  const s = fmt(Math.abs(x), d);
  return x > 0 ? `+${s}` : x < 0 && s !== '0' ? `−${s}` : s;
}
