// Układ i rysowanie całego utworu: systemy (linie), takty wyrównane między pięcioliniami, belki, łuki, widełki.
import { EPS } from '../model/constants';
import { clamp, computeMeasures, isTie, measureAttrs, midiOf, fingering, pitchName, runs, ticksOf } from '../model/music';
import type { Measure, Note, NoteInfo, Score } from '../model/types';
import {
  L, PAD, STAFF_TOP, SYS_H, defaultStem, keyChangeParts, keyChangeSVG, keySigSVG, keyW, noteBody, restSVG, timeSigSVG, yOf,
  type Stem,
} from './glyphs';

export interface RenderOpts {
  width: number;
  active: number;                              // edytowana pięciolinia
  inSel: (p: number, i: number) => boolean;
  names: boolean;                              // nazwy dźwięków pod nutami
  fing: boolean;                               // palcowanie automatyczne
  compact?: boolean;
  density?: number;                            // 1 = zwykłe odstępy między nutami, mniej = ciaśniej                           // druk: podpisy pod nutami tuż pod najniższym elementem wiersza
}

export interface StaffHit { p: number; oy: number; heads: { i: number; x: number }[] }
export interface SystemHit { oy: number; minX: number; first: number; staves: StaffHit[] }
export interface RenderResult {
  svg: string; width: number; height: number; sysH: number;
  systems: SystemHit[];
  an: { ms: Measure[]; info: NoteInfo[] }[];
}

interface Pos { hx: number; oy: number; si: number }
interface Col {
  mi: number; padL: number; ch: number; tsw: number; w: number;
  x: Map<number, number>; pre: Map<number, number>;     // położenie i miejsce na znak przed nutą dla każdego momentu w takcie
  onsets: { p: number; i: number; t: number }[];
  x0: number; x1: number; si: number; firstInSys: boolean;
}

const MPR = 6;
export const noteW = (n: Note, show: unknown) => 22 + 13 * Math.log2(ticksOf(n) / 2 + 1) + (show ? 10 : 0) + (n.dot ? 5 : 0);
const ownPre = (show: unknown) => (show ? 19 : 9) + 2;

export function renderScore(score: Score, o: RenderOpts): RenderResult {
  const parts = score.parts, NP = parts.length, multi = NP > 1;
  const an = parts.map(p => computeMeasures(score, p.notes));
  const attr = measureAttrs(score);
  const M = Math.max(...an.map(a => a.ms.length));
  const W = Math.max(320, o.width);
  const narrow = W < 560;
  const X0 = PAD + (multi ? (narrow ? 44 : 72) : 0);
  const avail = W - X0 - PAD;
  const dens = o.density ?? 1;
  const sysH = NP * SYS_H;

  // 1) szerokości taktów – momenty wyrównane między pięcioliniami
  const cols: Col[] = [];
  for (let mi = 0; mi < M; mi++) {
    const a = attr(mi);
    const ch = a.keyChanged ? keyChangeParts(a.prevKey, a.key).width : 0;
    const tsw = a.tsChanged ? 30 : 0;
    const padL = 14 + (a.repStart ? 14 : 0) + ch + tsw;
    const onsets: Col['onsets'] = [];
    const pre = new Map<number, number>();
    parts.forEach((part, p) => {
      let t = 0;
      for (const i of an[p].ms[mi]?.idx ?? []) {
        onsets.push({ p, i, t });
        pre.set(t, Math.max(pre.get(t) ?? 0, ownPre(an[p].info[i].show)));
        t += ticksOf(part.notes[i]);
      }
    });
    const times = [...pre.keys()].sort((a, b) => a - b);
    const x = new Map<number, number>();
    const span = (p: number, i: number, t: number) => (pre.get(t)! - ownPre(an[p].info[i].show)) + noteW(parts[p].notes[i], an[p].info[i].show) * dens;
    const lastOf: ({ i: number; t: number } | null)[] = parts.map(() => null);
    times.forEach((t, k) => {
      let v = k ? x.get(times[k - 1])! + 2 : 0;
      for (const on of onsets) if (on.t === t) {
        const prev = lastOf[on.p];
        if (prev) v = Math.max(v, x.get(prev.t)! + span(on.p, prev.i, prev.t));
      }
      x.set(t, v);
      for (const on of onsets) if (on.t === t) lastOf[on.p] = on;
    });
    let content = 0;
    lastOf.forEach((l, p) => { if (l) content = Math.max(content, x.get(l.t)! + span(p, l.i, l.t)); });
    const w = Math.max(padL + content + MPR + (a.repEnd ? 14 : 0), onsets.length ? 0 : 140);
    cols.push({ mi, padL, ch, tsw, w, x, pre, onsets, x0: 0, x1: 0, si: 0, firstInSys: false });
  }

  // 2) podział na systemy
  const headW = (mi: number) => 42 + keyW(attr(mi).key) + (mi === 0 || attr(mi).tsChanged ? 44 : 10);
  const systems: { cols: Col[]; head: number; used: number; oy: number; stretch: number }[] = [];
  for (const c of cols) {
    let s = systems[systems.length - 1];
    if (!s || (s.used + c.w > avail && s.cols.length)) {
      const head = headW(c.mi);
      s = { cols: [], head, used: head, oy: systems.length * sysH, stretch: 1 }; systems.push(s);
      c.firstInSys = true;
      c.w -= c.ch + c.tsw; c.padL -= c.ch + c.tsw;
    }
    s.cols.push(c); s.used += c.w;
  }

  // 3) położenia nut
  const pos: Pos[][] = parts.map(() => []);
  systems.forEach((s, si) => {
    const last = si === systems.length - 1;
    s.stretch = (!last || s.used > avail * 0.82) ? (avail - s.head) / (s.used - s.head) : 1;
    let x = X0 + s.head;
    for (const c of s.cols) {
      c.x0 = x; c.si = si;
      const start = x + c.padL * s.stretch;
      for (const on of c.onsets) pos[on.p][on.i] = { hx: start + c.x.get(on.t)! * s.stretch + c.pre.get(on.t)!, oy: s.oy + on.p * SYS_H, si };
      x += c.w * s.stretch; c.x1 = x;
    }
  });

  // 4) belki
  const ST: Record<number, Stem>[] = parts.map(() => ({}));
  let beams = '';
  parts.forEach((part, p) => {
    for (const m of an[p].ms) for (const g of beamGroups(part.notes, m)) beams += beamSVG(part.notes, g, pos[p], ST[p], `${p}-${g[0]}`);
  });
  const stem = (p: number, i: number) => ST[p][i] || (ST[p][i] = defaultStem(parts[p].notes[i], pos[p][i].oy));

  // 5) systemy, pięciolinie i nuty
  let out = '';
  const hits: SystemHit[] = [];
  // Wiersze podpisów pod pięciolinią (dynamika/widełki, nazwy, palce, struny) – względem dolnej linii.
  // Na ekranie stoją w stałym miejscu; w trybie zwartym (druk) układamy tylko potrzebne wiersze,
  // tuż pod najniższym elementem danego wiersza nut.
  interface Rows { hp: number; dyn: number; names: number; fing: number; str: number }
  const rows: Rows[][] = systems.map(() => parts.map(() => ({ hp: 38, dyn: 44, names: 62, fing: 78, str: 89 })));
  if (o.compact) systems.forEach((s, si) => parts.forEach((part, p) => {
    const oy = s.oy + p * SYS_H, B = oy + STAFF_TOP + 48;
    let low = B, dyn = false, fing = false, str = false;
    for (const c of s.cols) for (const i of an[p].ms[c.mi]?.idx ?? []) {
      const n = part.notes[i];
      if (n.dyn || n.hp) dyn = true;
      if (n.rest) continue;
      if (o.fing || n.fing != null) fing = str = true;
      if (n.str) str = true;
      low = Math.max(low, oy + yOf(n.step) + 8);
      const st = stem(p, i);
      if (!st.up) low = Math.max(low, st.ey + 4);
    }
    // łuki i widełki pod nutami mogą sięgać nieco niżej
    let c = low - B + 6;
    const r = rows[si][p];
    if (dyn) { r.dyn = c + 14; r.hp = r.dyn - 6; c = r.dyn + 4; }
    if (o.names) { r.names = c + 13; c = r.names + 2; }
    if (fing) { r.fing = c + 13; c = r.fing; }
    if (str) r.str = c + 11;
  }));
  systems.forEach((s, si) => {
    const first = s.cols[0].mi, a0 = attr(first);
    const hit: SystemHit = { oy: s.oy, minX: X0 + s.head - 6, first, staves: [] };
    if (multi) {
      const T0 = s.oy + STAFF_TOP, B1 = s.oy + (NP - 1) * SYS_H + STAFF_TOP + 48;
      out += `<g class="ink"><rect x="${X0 - 7}" y="${T0}" width="3" height="${B1 - T0}"/>${L(X0, T0, X0, B1, 1).replace('currentColor', 'var(--line)')}</g>`;
    }
    parts.forEach((part, p) => {
      const notes = part.notes, info = an[p].info;
      const oy = s.oy + p * SYS_H, T = oy + STAFF_TOP, B = T + 48, rw = rows[si][p];
      const staff: StaffHit = { p, oy, heads: [] };
      out += `<g class="staff">`;
      for (let k = 0; k < 5; k++) { const y = T + k * 12; out += `<line x1="${X0}" x2="${X0 + avail}" y1="${y}" y2="${y}"/>`; }
      out += `<line x1="${X0}" x2="${X0}" y1="${T}" y2="${B}"/></g>`;
      if (multi) out += `<text class="pname${p === o.active ? ' on' : ''}" data-part="${p}" x="${PAD}" y="${oy + yOf(6) + 4}">${esc(short(part.name, narrow ? 7 : 11))}</text>`;
      out += `<text class="clef ink" data-x="${X0 + 4}" data-y="${T - 19}" x="${X0 + 4}" y="${oy + yOf(4)}" font-family="Noto Music, Bravura, Apple Symbols, Segoe UI Symbol, serif" font-size="60">𝄞</text>`;
      out += keySigSVG(a0.key, X0 + 42, oy);
      if (first === 0 || a0.tsChanged) out += timeSigSVG(a0.ts, X0 + 62 + keyW(a0.key), oy);
      if (p === 0) {
        if (si === 0) out += `<text class="tempo" x="${X0 + 2}" y="${oy + 14}"><tspan font-family="Noto Music, Apple Symbols, serif" font-size="17">♩</tspan> = ${score.tempo}</text>`;
        else out += `<text x="${X0}" y="${T - 32}" class="lbl" style="text-anchor:start">${first + 1}</text>`;
      }
      s.cols.forEach((c, ci) => {
        const a = attr(c.mi), m = an[p].ms[c.mi];
        // volty – tylko nad pierwszą pięciolinią
        if (p === 0 && a.volta) {
          const prevV = ci > 0 ? attr(c.mi - 1).volta : 0, nextV = ci < s.cols.length - 1 ? attr(c.mi + 1).volta : 0;
          const vy = oy + 22, x0 = c.x0 + 2, x1 = c.x1 - 3;
          let v = `<path d="M${x0},${prevV === a.volta ? vy : vy + 12} ${prevV === a.volta ? 'M' : 'L'}${x0},${vy} L${x1},${vy}${a.volta === 1 && nextV !== 1 ? ` L${x1},${vy + 12}` : ''}" fill="none" style="stroke:var(--ink)" stroke-width="1.2"/>`;
          if (prevV !== a.volta) v += `<text class="volta" x="${x0 + 4}" y="${vy + 13}">${a.volta}.</text>`;
          out += v;
        }
        let sx = c.x0 + 1;
        if (a.repStart) {
          out += `<g class="ink"><rect x="${sx}" y="${T}" width="3.5" height="48"/>${L(sx + 7, T, sx + 7, B, 1).replace('currentColor', 'var(--ink)')}<circle cx="${sx + 12}" cy="${oy + yOf(7)}" r="2.2"/><circle cx="${sx + 12}" cy="${oy + yOf(5)}" r="2.2"/></g>`;
          sx += 14;
        }
        if (!c.firstInSys) {
          if (c.ch) { out += keyChangeSVG(a.prevKey, a.key, sx + 2, oy); sx += c.ch; }
          if (c.tsw) out += timeSigSVG(a.ts, sx + 15, oy);
        }
        for (const i of m?.idx ?? []) {
          const n = notes[i], hx = pos[p][i].hx;
          staff.heads.push({ i, x: hx });
          out += `<g id="n${p}-${i}" class="nt${p === o.active && o.inSel(p, i) ? ' sel' : ''}" data-p="${p}" data-i="${i}" fill="currentColor">`;
          out += `<rect class="hit" x="${hx - 12}" y="${oy + 12}" width="24" height="${SYS_H - 28}" rx="5"/>`;
          out += n.rest ? restSVG(n, hx, oy) : noteBody(n, info[i].show, hx, oy, stem(p, i));
          if (n.dyn) out += `<text class="dyn" x="${hx}" y="${B + rw.dyn}">${n.dyn}</text>`;
          const above = [n.pos ? n.pos + ' poz.' : '', n.tech === 'pizz' ? 'pizz.' : n.tech === 'arco' ? 'arco' : ''].filter(Boolean).join('  ');
          if (above) out += `<text class="tech" x="${hx - 7}" y="${oy + 48}">${above}</text>`;
          if (!n.rest) {
            if (o.names) out += `<text class="lbl" x="${hx}" y="${B + rw.names}">${pitchName(n.step, info[i].eff)}</text>`;
            const auto = fingering(midiOf(n.step, info[i].eff));
            const f = n.fing ?? (o.fing ? auto?.f : null);
            const st = n.str ?? (o.fing || n.fing ? auto?.s : null);
            if (f != null) out += `<text class="fing${n.fing ? ' man' : ''}" x="${hx}" y="${B + rw.fing}">${f}</text>`;
            if (st) out += `<text class="str" x="${hx}" y="${B + rw.str}">${st}</text>`;
          }
          out += `</g>`;
        }
        // kreska taktowa
        const full = !m || m.ticks >= m.len - EPS, bx = c.x1;
        if (a.repEnd) {
          out += `<g class="ink"><circle cx="${bx - 13}" cy="${oy + yOf(7)}" r="2.2"/><circle cx="${bx - 13}" cy="${oy + yOf(5)}" r="2.2"/>${L(bx - 7, T, bx - 7, B, 1).replace('currentColor', 'var(--ink)')}<rect x="${bx - 3.5}" y="${T}" width="3.5" height="48"/></g>`;
        } else if (full) {
          const over = !!m && m.ticks > m.len + EPS;
          const col = over ? 'var(--danger)' : 'var(--line)';
          if (c.mi === M - 1) {
            out += `<line x1="${bx - 6}" x2="${bx - 6}" y1="${T}" y2="${B}" style="stroke:${col}" stroke-width="1"/><rect x="${bx - 3.5}" y="${T}" width="3.5" height="48" style="fill:${col}"/>`;
          } else if (c.mi + 1 < M && attr(c.mi + 1).keyChanged) {
            out += `<line x1="${bx - 4}" x2="${bx - 4}" y1="${T}" y2="${B}" style="stroke:${col}" stroke-width="1"/><line x1="${bx}" x2="${bx}" y1="${T}" y2="${B}" style="stroke:${col}" stroke-width="1"/>`;
          } else {
            out += `<line x1="${bx}" x2="${bx}" y1="${T}" y2="${B}" style="stroke:${col}" stroke-width="${over ? 2 : 1}"/>`;
          }
          if (over) out += `<text x="${bx - 4}" y="${oy + 10}" font-size="11" style="fill:var(--danger)" text-anchor="end">za długi takt</text>`;
        }
      });
      hit.staves.push(staff);
    });
    hits.push(hit);
  });
  out += beams;

  // 6) triole, łuki i widełki – osobno dla każdej pięciolinii
  let extra = '';
  parts.forEach((part, p) => {
    const notes = part.notes, N = notes.length, P = pos[p];
    const st = (i: number) => stem(p, i);
    const tupSVG = (g: number[]) => {
      const ups = g.filter(i => notes[i].rest || notes[i].dur === 32 ? true : st(i).up).length;
      const up = ups * 2 >= g.length;
      const ext = (i: number) => notes[i].rest ? P[i].oy + yOf(up ? 9 : 3) : notes[i].dur === 32 ? P[i].oy + yOf(notes[i].step) + (up ? -8 : 8) :
        (st(i).up === up ? st(i).ey : P[i].oy + yOf(notes[i].step) + (up ? -8 : 8));
      const y = up ? Math.min(...g.map(ext)) - 7 : Math.max(...g.map(ext)) + 15;
      const x1 = P[g[0]].hx - 7, x2 = P[g[g.length - 1]].hx + 7, xm = (x1 + x2) / 2;
      const beamed = g.every(i => ST[p][i]?.beamed && ST[p][i].bg === ST[p][g[0]].bg);
      let s = `<text class="tupn" x="${xm}" y="${y}">3</text>`;
      if (!beamed) {
        const ly = y - 4, hk = up ? 5 : -5;
        s += `<path d="M${x1},${ly + hk} V${ly} H${xm - 7} M${xm + 7},${ly} H${x2} V${ly + hk}" fill="none" style="stroke:var(--ink)" stroke-width="1"/>`;
      }
      return s;
    };
    let tg: number[] = [];
    for (let i = 0; i <= N; i++) {
      const n = notes[i];
      const cont = n && n.tup && (!tg.length || P[i].si === P[tg[0]].si);
      if (!cont && tg.length) { extra += tupSVG(tg); tg = []; }
      if (n && n.tup) { tg.push(i); if (tg.length === 3) { extra += tupSVG(tg); tg = []; } }
    }

    const headY = (k: number) => P[k].oy + yOf(notes[k].rest ? 6 : notes[k].step);
    const segments = (a: number, b: number) => {
      const seg: [number, number][] = []; let k0 = a;
      while (k0 <= b) { let k1 = k0; while (k1 + 1 <= b && P[k1 + 1].si === P[k0].si) k1++; seg.push([k0, k1]); k0 = k1 + 1; }
      return seg;
    };
    const slur = (a: number, b: number) => {
      const tie = b === a + 1 && isTie(notes, a);
      const real: number[] = []; for (let k = a; k <= b; k++) if (!notes[k].rest) real.push(k);
      if (!real.length) return '';
      const upOf = (k: number) => notes[k].dur === 32 ? notes[k].step < 6 : st(k).up;
      const below = tie ? upOf(a) : real.filter(upOf).length * 2 >= real.length;
      const d = below ? 1 : -1;
      const stemSide = (k: number) => notes[k].dur < 32 && !notes[k].rest && st(k).up !== below;
      const ext = (k: number) => stemSide(k) ? st(k).ey : headY(k) + d * 5;
      const endY = (k: number) => tie ? headY(k) + d * 7 : (stemSide(k) ? st(k).ey + d * 4 : headY(k) + d * 9);
      let s = '';
      for (const [k0, k1] of segments(a, b)) {
        const sys = systems[P[k0].si];
        const lOpen = k0 !== a, rOpen = k1 !== b;
        const x1 = lOpen ? X0 + sys.head - 10 : P[k0].hx + (tie ? 6 : 1);
        const x2 = rOpen ? X0 + avail - 2 : P[k1].hx - (tie ? 6 : 1);
        const y1 = lOpen ? endY(k1) : endY(k0);
        const y2 = rOpen ? y1 : endY(k1);
        const dx = Math.max(4, x2 - x1);
        const h = clamp(dx * 0.12, tie ? 3 : 5, 16);
        let pk = below ? Math.max(y1, y2) + h : Math.min(y1, y2) - h;
        for (let k = k0 + (lOpen ? 0 : 1); k <= k1 - (rOpen ? 0 : 1); k++) {
          if (notes[k].rest) continue;
          const e = ext(k) + d * 7;
          pk = below ? Math.max(pk, e) : Math.min(pk, e);
        }
        const c = (pk - 0.125 * (y1 + y2)) / 0.75, c2 = c - d * 2.4, q = dx * 0.25;
        s += `<path d="M${x1},${y1} C${x1 + q},${c} ${x2 - q},${c} ${x2},${y2} C${x2 - q},${c2} ${x1 + q},${c2} ${x1},${y1} Z" style="stroke:var(--ink)" stroke-width=".6"/>`;
      }
      return s;
    };
    extra += runs(notes, 'slur').map(([a, b]) => slur(a, b)).join('');
    for (const [a, b] of runs(notes, 'hp')) {
      const cresc = notes[a].hp === '<';
      for (const [k0, k1] of segments(a, b)) {
        const sys = systems[P[k0].si];
        const lOpen = k0 !== a, rOpen = k1 !== b;
        const x1 = lOpen ? X0 + sys.head - 6 : P[k0].hx + (notes[k0].dyn ? 14 : -4);
        const x2 = rOpen ? X0 + avail - 4 : P[k1].hx - (notes[k1].dyn ? 14 : -4);
        if (x2 - x1 < 6) continue;
        const f = (k: number) => (k - a) / Math.max(1, b - a);
        const w1 = 6 * (cresc ? f(k0) : 1 - f(k0)), w2 = 6 * (cresc ? f(k1) : 1 - f(k1));
        const y = P[k0].oy + STAFF_TOP + 48 + rows[P[k0].si][p].hp;
        extra += `<path d="M${x2},${y - w2} L${x1},${y - w1} M${x1},${y + w1} L${x2},${y + w2}" fill="none" style="stroke:var(--ink)" stroke-width="1.2"/>`;
      }
    }
  });
  out += `<g class="ink">${extra}</g>`;
  out += `<g id="ghost" class="ghost" fill="currentColor"></g>`;
  return { svg: out, width: W, height: systems.length * sysH, sysH, systems: hits, an };
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** Skrót nazwy pięciolinii, np. „Skrzypce 1” → „Skrz. 1”. */
const short = (s: string, n: number) => {
  if (s.length <= n) return s;
  const a = s.replace(/^(\S{3,4})\S+/, '$1.');
  return a.length <= n ? a : a.slice(0, n - 1) + '.';
};

/** Grupy ósemek/szesnastek łączone belką – w obrębie jednej miary metrum. */
export function beamGroups(notes: Note[], m: Measure): number[][] {
  const beat = (m.ts[1] === 8 && m.ts[0] % 3 === 0) ? 12 : 8;
  const groups: number[][] = []; let g: number[] = [], gb = -1, t = 0;
  const flush = () => { if (g.length >= 2) groups.push(g); g = []; gb = -1; };
  for (const i of m.idx) {
    const n = notes[i], b = Math.floor(t / beat + EPS);
    if (n.rest || n.dur > 4) flush();
    else { if (b !== gb) flush(); g.push(i); gb = b; }
    t += ticksOf(n);
  }
  flush();
  return groups;
}

function beamSVG(notes: Note[], g: number[], P: Pos[], ST: Record<number, Stem>, gid: string): string {
  const ns = g.map(i => ({ i, n: notes[i], x: P[i].hx, y: P[i].oy + yOf(notes[i].step) }));
  const avg = ns.reduce((a, o) => a + o.n.step, 0) / ns.length;
  const up = avg < 6;
  const sx = (o: { x: number }) => up ? o.x + 6.1 : o.x - 6.1;
  const first = ns[0], last = ns[ns.length - 1], x0 = sx(first), x1 = sx(last);
  const slope = clamp((last.y - first.y) / Math.max(1, x1 - x0), -0.25, 0.25) * 0.5;
  const len = ns.some(o => o.n.dur === 2) ? 40 : 35;
  const b = up ? Math.min(...ns.map(o => o.y - len - slope * (sx(o) - x0)))
    : Math.max(...ns.map(o => o.y + len - slope * (sx(o) - x0)));
  const by = (x: number) => b + slope * (x - x0);
  ns.forEach(o => { ST[o.i] = { up, ey: by(sx(o)), beamed: true, bg: gid }; });
  const T = 4.8, d = up ? 1 : -1;
  const poly = (xa: number, xb: number, off: number) => `<path d="M${xa},${by(xa) + off * d} L${xb},${by(xb) + off * d} L${xb},${by(xb) + (off + T) * d} L${xa},${by(xa) + (off + T) * d} Z"/>`;
  let s = poly(x0 - 0.65, x1 + 0.65, 0);
  ns.forEach((o, k) => {
    if (o.n.dur !== 2) return;
    const prev = ns[k - 1]?.n.dur === 2, next = ns[k + 1]?.n.dur === 2;
    if (next) s += poly(sx(o) - 0.65, sx(ns[k + 1]) + 0.65, 7.5);
    else if (!prev) s += k === ns.length - 1 ? poly(sx(o) - 10, sx(o) + 0.65, 7.5) : poly(sx(o) - 0.65, sx(o) + 10, 7.5);
  });
  return `<g class="ink">${s}</g>`;
}
