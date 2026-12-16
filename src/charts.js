// @ts-check
/**
 * Three tiny SVG chart helpers: line, bars, heatmap. They return markup
 * strings. Colours come only from theme tokens via CSS classes
 * (.k-text/.k-muted/.k-hair/.k-accent in style.css), so charts follow the
 * theme. Axes are hairlines with no gridlines, and series are labelled
 * directly instead of with a legend.
 */
import { esc, fmt } from './util.js';

/** @typedef {[number, number | null]} Pt */
/**
 * @typedef {{ type: 'dots', pts: Pt[], cls?: string, r?: number }
 *   | { type: 'line' | 'step', pts: Pt[], cls?: string, label?: string }
 *   | { type: 'band', lo: Pt[], hi: Pt[], cls?: string }
 *   | { type: 'point', x: number, y: number, cls?: string, r?: number, label?: string }} Layer
 */

const PAD = { l: 36, r: 76, t: 12, b: 24 };

/** @param {number} n */
const r1 = (n) => Math.round(n * 10) / 10;

/** Centred placeholder text over an empty plot area. @param {string} text @param {number} w @param {number} h */
const emptyText = (text, w, h) => text
  ? `<text x="${r1(PAD.l + (w - PAD.l - PAD.r) / 2)}" y="${r1(PAD.t + (h - PAD.t - PAD.b) / 2 + 4)}" class="k-muted t" text-anchor="middle">${esc(text)}</text>`
  : '';

/**
 * @param {object} o
 * @param {Layer[]} o.layers
 * @param {[number, number]} o.x  x domain
 * @param {[number, number]} o.y  y domain
 * @param {string} [o.xLabel]
 * @param {(x: number) => string} [o.xFmt]
 * @param {number} [o.w] @param {number} [o.h]
 * @param {string} [o.aria]
 * @param {string} [o.empty]  placeholder text drawn when there is no data
 */
export function lineChart({ layers, x, y, xLabel = '', xFmt = (v) => fmt(v, 0), w = 680, h = 220, aria = 'chart', empty = '' }) {
  const [x0, x1] = x[0] === x[1] ? [x[0] - 1, x[1] + 1] : x;
  const [y0, y1] = y[0] === y[1] ? [y[0] - 1, y[1] + 1] : y;
  const iw = w - PAD.l - PAD.r, ih = h - PAD.t - PAD.b;
  const sx = (/** @type {number} */ v) => r1(PAD.l + ((v - x0) / (x1 - x0)) * iw);
  const sy = (/** @type {number} */ v) => r1(PAD.t + ih - ((v - y0) / (y1 - y0)) * ih);
  /** @param {Pt[]} pts @param {boolean} step */
  const path = (pts, step) => {
    let d = '', pen = false;
    for (const [px, pyv] of pts) {
      if (pyv == null) { pen = false; continue; }
      if (!pen) d += `M${sx(px)} ${sy(pyv)}`;
      else d += step ? `H${sx(px)}V${sy(pyv)}` : `L${sx(px)} ${sy(pyv)}`;
      pen = true;
    }
    return d;
  };
  /** Text label at the right end of a series. @param {Pt[]} pts @param {string} text @param {string} cls */
  const endLabel = (pts, text, cls) => {
    const last = [...pts].reverse().find((p) => p[1] != null);
    return last ? `<text x="${sx(x1) + 6}" y="${sy(/** @type {number} */ (last[1])) + 4}" class="${cls} t">${esc(text)}</text>` : '';
  };
  let body = '';
  for (const L of layers) {
    const cls = L.cls ?? 'k-text';
    if (L.type === 'dots') body += L.pts.filter((p) => p[1] != null).map(([px, py]) => `<circle cx="${sx(px)}" cy="${sy(/** @type {number} */ (py))}" r="${L.r ?? 2.2}" class="${cls} f"/>`).join('');
    else if (L.type === 'line' || L.type === 'step') body += `<path d="${path(L.pts, L.type === 'step')}" class="${cls} s"/>${L.label ? endLabel(L.pts, L.label, cls) : ''}`;
    else if (L.type === 'band') {
      const top = L.hi.map(([px, py]) => `${sx(px)} ${sy(/** @type {number} */ (py))}`);
      const bot = L.lo.map(([px, py]) => `${sx(px)} ${sy(/** @type {number} */ (py))}`).reverse();
      body += `<path d="M${top.join('L')}L${bot.join('L')}Z" class="${cls} band"/>`;
    } else if (L.type === 'point') {
      body += `<circle cx="${sx(L.x)}" cy="${sy(L.y)}" r="${L.r ?? 4}" class="${cls} f"/>`;
      if (L.label) body += `<text x="${sx(L.x) + 8}" y="${sy(L.y) + 4}" class="${cls} t">${esc(L.label)}</text>`;
    }
  }
  const axes = `<path d="M${PAD.l} ${PAD.t}V${PAD.t + ih}H${PAD.l + iw}" class="k-hair s"/>`
    + `<text x="${PAD.l - 6}" y="${sy(y1) + 4}" class="k-muted t" text-anchor="end">${fmt(y1, 0)}</text>`
    + `<text x="${PAD.l - 6}" y="${sy(y0) + 4}" class="k-muted t" text-anchor="end">${fmt(y0, 0)}</text>`
    + `<text x="${PAD.l}" y="${h - 6}" class="k-muted t">${esc(xFmt(x0))}</text>`
    + `<text x="${PAD.l + iw}" y="${h - 6}" class="k-muted t" text-anchor="end">${esc(xFmt(x1))}${xLabel ? ` ${esc(xLabel)}` : ''}</text>`;
  return `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img" aria-label="${esc(aria)}">${axes}${body}${emptyText(empty, w, h)}</svg>`;
}

/**
 * Vertical bars with an optional faint second series (scaled to its own max).
 * @param {object} o
 * @param {{ label: string, value: number, value2?: number, title?: string }[]} o.bars
 * @param {string} [o.label2]  direct label for the faint series
 * @param {(v: number) => string} [o.vFmt]
 * @param {number} [o.w] @param {number} [o.h] @param {string} [o.aria]
 * @param {string} [o.empty]  placeholder text drawn when there is no data
 */
export function barChart({ bars, label2 = '', vFmt = (v) => fmt(v, 1), w = 680, h = 180, aria = 'bar chart', empty = '' }) {
  const iw = w - PAD.l - PAD.r, ih = h - PAD.t - PAD.b;
  const max = Math.max(...bars.map((b) => b.value), 1);
  const max2 = Math.max(...bars.map((b) => b.value2 ?? 0), 1);
  const slot = iw / Math.max(bars.length, 1);
  const bw = Math.max(2, Math.min(28, slot * 0.7));
  let body = '';
  bars.forEach((b, i) => {
    const cx = PAD.l + slot * (i + 0.5);
    if (b.value2 != null) {
      const h2 = (b.value2 / max2) * ih;
      body += `<rect x="${r1(cx - bw / 2 - 2)}" y="${r1(PAD.t + ih - h2)}" width="${r1(bw + 4)}" height="${r1(h2)}" class="k-muted f faint"/>`;
    }
    const bh = (b.value / max) * ih;
    body += `<rect x="${r1(cx - bw / 2)}" y="${r1(PAD.t + ih - bh)}" width="${r1(bw)}" height="${r1(bh)}" rx="2" class="k-accent f"><title>${esc(b.title ?? `${b.label}: ${vFmt(b.value)}`)}</title></rect>`;
    if (bars.length <= 16 || i === 0 || i === bars.length - 1) body += `<text x="${r1(cx)}" y="${h - 6}" class="k-muted t" text-anchor="middle">${esc(b.label)}</text>`;
  });
  const axes = `<path d="M${PAD.l} ${PAD.t + ih}H${PAD.l + iw}" class="k-hair s"/>`
    + (empty ? "" : `<text x="${PAD.l - 6}" y="${PAD.t + 4}" class="k-muted t" text-anchor="end">${esc(vFmt(max))}</text>`)
    + (label2 ? `<text x="${PAD.l + iw + 6}" y="${PAD.t + ih}" class="k-muted t faint-t">${esc(label2)}</text>` : '');
  return `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img" aria-label="${esc(aria)}">${axes}${body}${emptyText(empty, w, h)}</svg>`;
}

/**
 * Horizontal bars, one row per category, value written at the bar's end.
 * @param {object} o
 * @param {{ label: string, value: number, text?: string }[]} o.rows
 * @param {number} [o.w] @param {string} [o.aria]
 */
export function hBars({ rows, w = 680, aria = 'bar chart' }) {
  const rowH = 26, lw = 170, vw = 80;
  const h = rows.length * rowH + 4;
  const max = Math.max(...rows.map((r) => r.value), 1);
  const iw = w - lw - vw;
  const body = rows.map((r, i) => {
    const y = i * rowH + 4;
    const bw = Math.max(1, (r.value / max) * iw);
    return `<text x="${lw - 10}" y="${y + 15}" class="k-text t" text-anchor="end">${esc(r.label)}</text>`
      + `<rect x="${lw}" y="${y + 4}" width="${r1(bw)}" height="14" rx="2" class="k-accent f"/>`
      + `<text x="${r1(lw + bw + 8)}" y="${y + 15}" class="k-muted t">${esc(r.text ?? fmt(r.value, 0))}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" class="chart" role="img" aria-label="${esc(aria)}">${body}</svg>`;
}

/**
 * Heatmap shaded from neutral (fast) to accent (slow). Empty cells are outlined.
 * @param {object} o
 * @param {number[]} o.rows @param {number[]} o.cols
 * @param {(number | null)[][]} o.cells
 * @param {string} o.sym  operator symbol for cell tooltips
 * @param {string} [o.aria]
 */
export function heatmap({ rows, cols, cells, sym, aria = 'heatmap' }) {
  const c = 26, lx = 30, ty = 20;
  const vals = cells.flat().filter((v) => v != null);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const w = lx + cols.length * c + 2, h = ty + rows.length * c + 2;
  let body = cols.map((b, j) => `<text x="${lx + j * c + c / 2}" y="${ty - 6}" class="k-muted t" text-anchor="middle">${b}</text>`).join('');
  rows.forEach((a, i) => {
    body += `<text x="${lx - 6}" y="${ty + i * c + c / 2 + 4}" class="k-muted t" text-anchor="end">${a}</text>`;
    cols.forEach((b, j) => {
      const v = cells[i][j];
      const x = lx + j * c + 1, y = ty + i * c + 1;
      if (v == null) { body += `<rect x="${x}" y="${y}" width="${c - 2}" height="${c - 2}" rx="3" class="k-hair s cell-empty"/>`; return; }
      const t = hi > lo ? (v - lo) / (hi - lo) : 0.5;
      body += `<rect x="${x}" y="${y}" width="${c - 2}" height="${c - 2}" rx="3" class="k-accent f" fill-opacity="${Math.round((0.08 + 0.92 * t) * 100) / 100}"><title>${a} ${esc(sym)} ${b}: ${Math.round(v)} ms</title></rect>`;
    });
  });
  return `<svg viewBox="0 0 ${w} ${h}" class="chart heat" style="max-width:${w}px" role="img" aria-label="${esc(aria)}">${body}</svg>`;
}
