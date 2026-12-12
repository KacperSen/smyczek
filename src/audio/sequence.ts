// Zamiana nut na zdarzenia dźwiękowe (czas w trzydziestodwójkach). Bez Web Audio – łatwe do testowania.
import { DYN_VOL } from '../model/constants';
import { clamp, isTie, keyAcc, midiOf, mod7, ticksOf } from '../model/music';
import type { Note, NoteInfo } from '../model/types';

export interface SoundEvent {
  i: number; t: number; len: number; midi: number; vol: number;
  accent: boolean; pizz: boolean; trill: number | null;
}

/** Głośność każdej nuty z dynamiki i widełek. */
export function volumes(notes: Note[]): number[] {
  const N = notes.length, v = new Array<number>(N);
  let level = DYN_VOL.mf, i = 0;
  while (i < N) {
    const n = notes[i];
    if (n.dyn) level = DYN_VOL[n.dyn];
    if (n.hp && i < N - 1) {
      let j = i; while (j < N - 1 && notes[j].hp === n.hp) j++;
      const end = notes[j].dyn ? DYN_VOL[notes[j].dyn!] : clamp(level * (n.hp === '<' ? 1.6 : 0.55), 0.25, 1.3);
      for (let k = i; k <= j; k++) v[k] = level + (end - level) * (k - i) / (j - i);
      level = end; i = j + 1; continue;
    }
    v[i] = level; i++;
  }
  return v;
}

/**
 * @param order kolejność nut (indeksy) – z repetycjami
 * @param keys tonacja w takcie każdej nuty (do trylu)
 * @param times opcjonalnie: czas rozpoczęcia każdej pozycji z `order` (do wyrównania kilku pięciolinii)
 */
export function sequence(notes: Note[], info: NoteInfo[], order: number[], keys: number[], times?: number[]) {
  const vol = volumes(notes), pizz: boolean[] = []; let p = false;
  notes.forEach((n, i) => { if (n.tech === 'pizz') p = true; if (n.tech === 'arco') p = false; pizz[i] = p; });
  const ev: SoundEvent[] = [], marks: { i: number; t: number }[] = [], skip = new Set<number>();
  let t = 0;
  order.forEach((i, k) => {
    const n = notes[i], d = ticksOf(n);
    if (times) t = times[k];
    marks.push({ i, t });
    if (!n.rest && !skip.has(k)) {
      let total = d, kk = k;
      while (kk + 1 < order.length && order[kk + 1] === order[kk] + 1 && isTie(notes, order[kk])) { kk++; total += ticksOf(notes[order[kk]]); skip.add(kk); }
      const last = notes[order[kk]];
      const f = pizz[i] ? 1 : last.stacc ? 0.45 : last.slur ? 1.02 : 0.9;
      const len = total - ticksOf(last) * (1 - f);
      const up = n.step + 1;
      ev.push({ i, t, len, midi: midiOf(n.step, info[i].eff), vol: vol[i], accent: !!n.accent, pizz: pizz[i],
        trill: n.orn === 'tr' ? midiOf(up, keyAcc(mod7(up), keys[i] ?? 0)) : null });
    }
    t += d;
  });
  return { ev, marks, total: t };
}
