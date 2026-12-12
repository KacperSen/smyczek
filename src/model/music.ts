import { EPS, FLAT_L, NAMES, SEMI, SHARP_L, STRINGS, CHROM } from './constants';
import type { Measure, MeasureMark, Note, NoteInfo, Score, TimeSig } from './types';

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const mod7 = (s: number) => ((s % 7) + 7) % 7;
export const octave = (s: number) => 4 + Math.floor(s / 7);
export const ticksOf = (n: Note) => n.dur * (n.dot ? 1.5 : 1) * (n.tup ? 2 / 3 : 1);
export const measureLen = (ts: TimeSig) => ts[0] * 32 / ts[1];
export const sameTs = (a?: TimeSig, b?: TimeSig) => !!a && !!b && a[0] === b[0] && a[1] === b[1];
export const midiOf = (step: number, acc: number) => 60 + 12 * Math.floor(step / 7) + SEMI[mod7(step)] + (acc || 0);
export const midiName = (m: number) => CHROM[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);

/** Podwyższenie litery (0 = c … 6 = h) wynikające z tonacji. */
export function keyAcc(letter: number, key: number): number {
  if (key > 0) return SHARP_L.slice(0, key).includes(letter) ? 1 : 0;
  if (key < 0) return FLAT_L.slice(0, -key).includes(letter) ? -1 : 0;
  return 0;
}

export function pitchName(step: number, acc: number): string {
  const b = NAMES[mod7(step)];
  let s = b;
  if (acc === 1) s = b + 'is';
  else if (acc === -1) s = b === 'h' ? 'b' : b === 'e' ? 'es' : b === 'a' ? 'as' : b + 'es';
  return s[0].toUpperCase() + s.slice(1) + octave(step);
}

export function fingering(m: number): { s: 'G' | 'D' | 'A' | 'E'; f: string } | null {
  if (m < 55) return null;
  for (const [open, s] of STRINGS) if (m >= open) {
    const d = m - open;
    const f = d === 0 ? '0' : d <= 2 ? '1' : d <= 4 ? '2' : d <= 6 ? '3' : d === 7 ? '4' : '↑';
    return { s, f };
  }
  return null;
}

export function isTie(notes: Note[], i: number): boolean {
  const a = notes[i], b = notes[i + 1];
  return !!(a && b && a.slur && !a.rest && !b.rest && a.step === b.step && (a.acc || 0) === (b.acc || 0));
}

/** Kolejne nuty z tą samą wartością właściwości → [początek, koniec] (koniec to nuta, na której łuk się kończy). */
export function runs(notes: Note[], prop: 'slur' | 'hp'): [number, number][] {
  const N = notes.length, out: [number, number][] = [];
  for (let i = 0; i < N - 1; i++) {
    if (!notes[i][prop]) continue;
    let j = i; while (j < N - 1 && notes[j][prop] === notes[i][prop]) j++;
    out.push([i, j]); i = j - 1;
  }
  return out;
}

/** Atrybuty kolejnych taktów (tonacja, metrum, repetycje) wyliczane z oznaczeń utworu. */
export function measureAttrs(score: Score) {
  const cache: Omit<Measure, 'idx' | 'ticks'>[] = [];
  return (m: number) => {
    while (cache.length <= m) {
      const i = cache.length, prev = cache[i - 1];
      const mk: MeasureMark = score.marks[i] || {};
      const key = mk.key ?? prev?.key ?? score.key;
      const ts = mk.ts ?? prev?.ts ?? score.ts;
      cache.push({
        key, ts, len: measureLen(ts), prevKey: prev?.key ?? score.key,
        keyChanged: !!prev && key !== prev.key, tsChanged: !!prev && !sameTs(ts, prev.ts),
        repStart: !!mk.repStart, repEnd: !!mk.repEnd, volta: mk.volta || 0,
      });
    }
    return cache[m];
  };
}

/** Dzieli nuty pięciolinii na takty i ustala, które znaki chromatyczne trzeba narysować. */
export function computeMeasures(score: Score, notes: Note[]): { ms: Measure[]; info: NoteInfo[] } {
  const attr = measureAttrs(score);
  const ms: Measure[] = [];
  const open = (): Measure => ({ idx: [], ticks: 0, ...attr(ms.length) });
  let m = open();
  notes.forEach((n, i) => {
    m.idx.push(i); m.ticks += ticksOf(n);
    if (m.ticks >= m.len - EPS) { ms.push(m); m = open(); }
  });
  if (m.idx.length || !ms.length) ms.push(m);

  const info: NoteInfo[] = new Array(notes.length);
  ms.forEach((m, mi) => {
    const carry: Record<number, number> = {};
    m.idx.forEach((i, j) => {
      const n = notes[i];
      if (n.rest) { info[i] = { eff: 0, show: null, m: mi }; return; }
      const prev = carry[n.step] ?? keyAcc(mod7(n.step), m.key);
      const eff = n.acc || 0;
      const tiedIn = j === 0 && i > 0 && isTie(notes, i - 1);
      info[i] = { eff, show: eff !== prev && !tiedIn ? (eff === 0 ? 'nat' : (eff as 1 | -1)) : null, m: mi };
      carry[n.step] = eff;
    });
  });
  return { ms, info };
}

/** Liczba taktów utworu = najdłuższa pięciolinia (pusty takt na końcu liczy się tylko, gdy nie ma innych). */
export function measureCount(score: Score): number {
  return Math.max(1, ...score.parts.map(p => {
    const { ms } = computeMeasures(score, p.notes);
    const last = ms[ms.length - 1];
    return last.idx.length ? ms.length : Math.max(1, ms.length - 1);
  }));
}

/** Kolejność taktów przy odtwarzaniu – z repetycjami i voltami. Zwraca numery taktów. */
export function playOrder(rep: { repStart: boolean; repEnd: boolean; volta: number }[]): number[] {
  const order: number[] = [];
  let i = 0, from = 0, second = false, jumpIdx = -1, guard = 0;
  const jumped = new Set<number>();
  while (i < rep.length && guard++ < 10000) {
    const m = rep[i];
    if (second && i > jumpIdx) second = false;
    if (m.repStart && !second) from = i;
    if (m.volta === 1 && second) { i++; continue; }
    order.push(i);
    if (m.repEnd && !jumped.has(i)) { jumped.add(i); jumpIdx = i; second = true; i = from; continue; }
    i++;
  }
  return order;
}
