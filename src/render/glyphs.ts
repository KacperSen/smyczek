// Pojedyncze znaki nutowe rysowane jako SVG.
import { FLAT_S, SHARP_S } from '../model/constants';
import type { Note } from '../model/types';

export const HS = 6, STAFF_TOP = 84, SYS_H = 238, PAD = 6;
export const yOf = (s: number) => STAFF_TOP + (10 - s) * HS;

export interface Stem { up: boolean; ey: number; beamed: boolean; bg?: string }

export const L = (x1: number, y1: number, x2: number, y2: number, w = 1.3) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="currentColor" stroke-width="${w}"/>`;

export function headSVG(x: number, y: number, t: number): string {
  const hollow = t >= 16, whole = t === 32;
  return `<ellipse class="${hollow ? 'hollow' : ''}" cx="${x}" cy="${y}" rx="${whole ? 7.2 : 6.6}" ry="${whole ? 4.9 : 4.6}" transform="rotate(${whole ? -10 : -20} ${x} ${y})"/>`;
}

export function ledgerSVG(x: number, step: number, oy: number): string {
  let g = '';
  const ln = (s: number) => L(x - 10.5, oy + yOf(s), x + 10.5, oy + yOf(s), 1.1);
  if (step <= 0) for (let s = 0; s >= step; s -= 2) g += ln(s);
  if (step >= 12) for (let s = 12; s <= step; s += 2) g += ln(s);
  return g;
}

/** 1 = krzyżyk, -1 = bemol, 0 = kasownik */
export function accSVG(kind: number, x: number, y: number): string {
  if (kind === 1) return L(x - 2.4, y - 11, x - 2.4, y + 12) + L(x + 2.4, y - 12, x + 2.4, y + 11) + L(x - 5.5, y - 2.5, x + 5.5, y - 5.5, 2.6) + L(x - 5.5, y + 5.5, x + 5.5, y + 2.5, 2.6);
  if (kind === -1) return L(x - 3, y - 15, x - 3, y + 5) + `<path d="M${x - 3},${y + 5} C${x + 7},${y} ${x + 6},${y - 7} ${x - 3},${y - 2}" fill="none" stroke="currentColor" stroke-width="1.7"/>`;
  return L(x - 3, y - 12, x - 3, y + 5) + L(x + 3, y - 5, x + 3, y + 12) + L(x - 3, y - 2, x + 3, y - 4, 2.6) + L(x - 3, y + 5, x + 3, y + 3, 2.6);
}

export function flagsSVG(sx: number, ey: number, up: boolean, count: number): string {
  let g = '';
  for (let k = 0; k < count; k++) {
    const o = up ? ey + k * 7 : ey - k * 7, d = up ? 1 : -1;
    g += `<path d="M${sx},${o} C${sx + 1},${o + 7 * d} ${sx + 11},${o + 11 * d} ${sx + 8},${o + 22 * d} C${sx + 9},${o + 13 * d} ${sx + 3},${o + 11 * d} ${sx},${o + 9 * d} Z"/>`;
  }
  return g;
}

export function restSVG(n: Note, x: number, oy: number): string {
  const Y = (s: number) => oy + yOf(s);
  let g = '';
  if (n.dur === 32) g = `<rect x="${x - 6}" y="${Y(8)}" width="12" height="5.5"/>`;
  else if (n.dur === 16) g = `<rect x="${x - 6}" y="${Y(6) - 5.5}" width="12" height="5.5"/>`;
  else if (n.dur === 8) {
    const y = Y(6);
    g = `<path d="M${x - 3},${y - 17} L${x + 3},${y - 9} L${x - 2},${y - 2} L${x + 4},${y + 5} Q${x - 5},${y + 2} ${x},${y + 12}" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`;
  } else {
    const y = Y(7), bottom = n.dur === 2 ? Y(1) : Y(3);
    g = `<circle cx="${x - 3}" cy="${y}" r="2.8"/><path d="M${x - 3},${y + 1.6} Q${x + 1},${y + 3} ${x + 5},${y - 2} L${x},${bottom}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`;
    if (n.dur === 2) {
      const y2 = Y(5);
      g += `<circle cx="${x - 5}" cy="${y2}" r="2.8"/><path d="M${x - 5},${y2 + 1.6} Q${x - 1},${y2 + 3} ${x + 2.8},${y2 - 2}" fill="none" stroke="currentColor" stroke-width="1.5"/>`;
    }
  }
  if (n.dot) g += `<circle cx="${x + 11}" cy="${Y(7)}" r="2"/>`;
  return g;
}

export function defaultStem(n: Note, oy: number): Stem {
  const y = oy + yOf(n.rest ? 6 : n.step), up = n.step < 6, extra = n.dur === 2 ? 7 : 0;
  return { up, ey: up ? Math.min(y - 38 - extra, oy + yOf(6)) : Math.max(y + 38 + extra, oy + yOf(6)), beamed: false };
}

export function noteBody(n: Note, show: null | 'nat' | 1 | -1, x: number, oy: number, st: Stem): string {
  const y = oy + yOf(n.step), t = n.dur;
  let g = ledgerSVG(x, n.step, oy) + headSVG(x, y, t);
  const hasStem = t < 32;
  if (hasStem) {
    const sx = st.up ? x + 6.1 : x - 6.1;
    g += L(sx, st.up ? y - 1 : y + 1, sx, st.ey, 1.3);
    if (!st.beamed && t <= 4) g += flagsSVG(sx, st.ey, st.up, t === 4 ? 1 : 2);
  }
  if (n.dot) g += `<circle cx="${x + 11}" cy="${n.step % 2 === 0 ? y - 3.5 : y}" r="2"/>`;
  if (show) g += accSVG(show === 'nat' ? 0 : show, x - 16, y);
  const below = hasStem ? st.up : n.step < 6;
  const d = below ? 1 : -1;
  let ay = y + d * 11;
  if (n.stacc) { g += `<circle cx="${x}" cy="${ay}" r="1.9"/>`; ay += d * 8; }
  if (n.accent) { const ac = ay + d * 2; g += `<path d="M${x - 6},${ac - 3.5} L${x + 6},${ac} L${x - 6},${ac + 3.5}" fill="none" stroke="currentColor" stroke-width="1.4"/>`; ay += d * 10; }
  // nad nutą: smyczkowanie, tryl
  let top = hasStem && st.up ? st.ey : y - 7;
  if (!below) top = Math.min(top, ay + 4);
  let cy = Math.min(oy + STAFF_TOP - 10, top - 9);
  if (n.bow) {
    if (n.bow === 'down') g += `<path d="M${x - 6},${cy} V${cy - 9} H${x + 6} V${cy}" fill="none" stroke="currentColor" stroke-width="1.3"/><rect x="${x - 6}" y="${cy - 9}" width="12" height="3.4"/>`;
    else g += `<path d="M${x - 5},${cy - 11} L${x},${cy} L${x + 5},${cy - 11}" fill="none" stroke="currentColor" stroke-width="1.4"/>`;
    cy -= 16;
  }
  if (n.orn === 'tr') g += `<text class="orn" x="${x}" y="${cy}">tr</text>`;
  return g;
}

/** Szerokość znaków przykluczowych. */
export const keyW = (k: number) => (k ? Math.abs(k) * 9 + 6 : 0);

export function keySigSVG(key: number, x: number, oy: number): string {
  const n = Math.abs(key), steps = key > 0 ? SHARP_S : FLAT_S;
  let g = '';
  for (let i = 0; i < n; i++) g += accSVG(key > 0 ? 1 : -1, x + 6 + i * 9, oy + yOf(steps[i]));
  return `<g class="ink">${g}</g>`;
}

/** Zmiana tonacji w środku linii: kasowniki odwołujące stare znaki, potem nowe znaki. */
export function keyChangeParts(prev: number, key: number): { naturals: number[]; width: number } {
  const prevSteps = prev > 0 ? SHARP_S.slice(0, prev) : FLAT_S.slice(0, -prev);
  // kasujemy znaki, które znikają albo zmieniają rodzaj (krzyżyki ↔ bemole)
  const keep = Math.sign(prev) === Math.sign(key) ? Math.min(Math.abs(prev), Math.abs(key)) : 0;
  const naturals = prevSteps.slice(keep);
  return { naturals, width: naturals.length * 9 + keyW(key) + (naturals.length || key ? 6 : 0) };
}

export function keyChangeSVG(prev: number, key: number, x: number, oy: number): string {
  const { naturals } = keyChangeParts(prev, key);
  let g = '';
  naturals.forEach((s, i) => { g += accSVG(0, x + 6 + i * 9, oy + yOf(s)); });
  return `<g class="ink">${g}</g>` + keySigSVG(key, x + naturals.length * 9, oy);
}

export function timeSigSVG(ts: [number, number], x: number, oy: number): string {
  return `<g class="ink" font-family="Fraunces, Georgia, serif" font-weight="600" font-size="27" text-anchor="middle">` +
    `<text x="${x}" y="${oy + yOf(8) + 9.5}">${ts[0]}</text><text x="${x}" y="${oy + yOf(4) + 9.5}">${ts[1]}</text></g>`;
}
