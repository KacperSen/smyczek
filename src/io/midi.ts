// Eksport MIDI (format 1: ścieżka tempa + jedna ścieżka na pięciolinię).
import { clamp } from '../model/music';
import type { Score } from '../model/types';
import type { SoundEvent } from '../audio/sequence';

const vlq = (n: number) => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
const chunk = (data: number[]) => { const len = data.length; return [0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255, ...data]; };

/** @param tracks zdarzenia dźwiękowe każdej pięciolinii (czas w trzydziestodwójkach) */
export function buildMidi(score: Score, tracks: { name: string; ev: SoundEvent[] }[]): Uint8Array {
  const TPQ = 480, k = TPQ / 8;
  const us = Math.round(60e6 / score.tempo);
  const tempo = [0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255,
    0, 0xff, 0x58, 4, score.ts[0], Math.log2(score.ts[1]), 24, 8,
    0, 0xff, 0x59, 2, score.key & 255, 0];
  const title = new TextEncoder().encode(score.title || 'Smyczek');
  tempo.push(0, 0xff, 0x03, ...vlq(title.length), ...title, 0, 0xff, 0x2f, 0);
  const out = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length + 1, (TPQ >> 8) & 255, TPQ & 255, ...chunk(tempo)];
  tracks.forEach((tr, ch) => {
    const evs: { t: number; o: number; b: number[] }[] = [];
    for (const e of tr.ev) {
      const on = Math.round(e.t * k), off = Math.max(on + 1, Math.round((e.t + e.len) * k));
      const vel = clamp(Math.round(e.vol * 95 * (e.accent ? 1.2 : 1)), 20, 127), note = clamp(e.midi, 0, 127);
      evs.push({ t: on, o: 1, b: [0x90 | ch, note, vel] }, { t: off, o: 0, b: [0x80 | ch, note, 0] });
    }
    evs.sort((a, b) => a.t - b.t || a.o - b.o);
    const name = new TextEncoder().encode(tr.name);
    const trk = [0, 0xff, 0x03, ...vlq(name.length), ...name, 0, 0xc0 | ch, 40];
    let last = 0;
    for (const e of evs) { trk.push(...vlq(e.t - last), ...e.b); last = e.t; }
    trk.push(0, 0xff, 0x2f, 0);
    out.push(...chunk(trk));
  });
  return new Uint8Array(out);
}
