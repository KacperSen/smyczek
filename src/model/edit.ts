// Operacje na utworze niezależne od interfejsu (łatwe do testowania).
import { clamp, computeMeasures, keyAcc, measureAttrs, midiOf, mod7, sameTs } from './music';
import type { Note, Score, TimeSig } from './types';

const cleanMark = (s: Score, m: number) => { const mk = s.marks[m]; if (mk && !Object.keys(mk).length) delete s.marks[m]; };

/** Tonacja od taktu `m`: nuty „idące za tonacją” zmieniają się razem z nią (jak przy zmianie znaków przykluczowych). */
export function setKeyFrom(s: Score, m: number, key: number): void {
  const attr = measureAttrs(s);
  const old = attr(m).key;
  // zasięg zmiany: do następnego taktu z własną zmianą tonacji
  let end = Infinity;
  for (const k of Object.keys(s.marks).map(Number).sort((a, b) => a - b)) if (k > m && s.marks[k].key !== undefined) { end = k; break; }
  for (const p of s.parts) {
    const { info } = computeMeasures(s, p.notes);
    p.notes.forEach((n, i) => {
      const mi = info[i].m;
      if (n.rest || mi < m || mi >= end) return;
      if ((n.acc || 0) === keyAcc(mod7(n.step), old)) n.acc = keyAcc(mod7(n.step), key);
    });
  }
  if (m === 0) { s.key = key; return; }
  const before = attr(m - 1).key;
  if (key === before) { if (s.marks[m]) delete s.marks[m].key; cleanMark(s, m); }
  else (s.marks[m] ??= {}).key = key;
  // następna zmiana mogła stać się zbędna
  if (end !== Infinity && s.marks[end].key === key) { delete s.marks[end].key; cleanMark(s, end); }
}

/** Metrum od taktu `m`. Nuty się nie zmieniają – takty dzielą się od nowa. */
export function setTsFrom(s: Score, m: number, ts: TimeSig): void {
  if (m === 0) { s.ts = ts; return; }
  const before = measureAttrs(s)(m - 1).ts;
  if (sameTs(ts, before)) { if (s.marks[m]) delete s.marks[m].ts; cleanMark(s, m); }
  else (s.marks[m] ??= {}).ts = [ts[0], ts[1]];
}

export function toggleMark(s: Score, from: number, to: number, kind: 'repStart' | 'repEnd' | 1 | 2): void {
  if (kind === 'repStart' || kind === 'repEnd') {
    const m = kind === 'repStart' ? from : to;
    const mk = (s.marks[m] ??= {});
    if (mk[kind]) delete mk[kind]; else mk[kind] = true;
    cleanMark(s, m);
    return;
  }
  let all = true;
  for (let m = from; m <= to; m++) if (s.marks[m]?.volta !== kind) all = false;
  for (let m = from; m <= to; m++) {
    const mk = (s.marks[m] ??= {});
    if (all) delete mk.volta; else mk.volta = kind;
    cleanMark(s, m);
  }
}

/** Transpozycja nut o `steps` stopni i `semis` półtonów. `eff` – rzeczywiste podwyższenia nut. */
export function transposeNotes(notes: Note[], idx: number[], eff: number[], steps: number, semis: number): void {
  for (const i of idx) {
    const n = notes[i]; if (n.rest) continue;
    const m = midiOf(n.step, eff[i]) + semis;
    let st = n.step + steps, a = m - midiOf(st, 0);
    if (a > 1) { st += 1; a = m - midiOf(st, 0); } else if (a < -1) { st -= 1; a = m - midiOf(st, 0); }
    n.step = st; n.acc = clamp(a, -1, 1);
  }
}

const shiftKey = (k: number, semis: number) => { let r = ((k + semis * 7) % 12 + 12) % 12; if (r > 6) r -= 12; return r; };

/** Cały utwór: wszystkie pięciolinie i wszystkie tonacje. */
export function transposeScore(s: Score, steps: number, semis: number): void {
  for (const p of s.parts) {
    const { info } = computeMeasures(s, p.notes);
    transposeNotes(p.notes, p.notes.map((_, i) => i), info.map(x => x.eff), steps, semis);
  }
  s.key = shiftKey(s.key, semis);
  for (const mk of Object.values(s.marks)) if (mk.key !== undefined) mk.key = shiftKey(mk.key, semis);
}
