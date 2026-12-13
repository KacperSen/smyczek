// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { evaluate, measure, ranges, summarize, yin, type Expected, type Frame } from '../src/practice/analyze';

const SR = 48000, WIN = 1024, HOP = 0.02;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

interface Tone { t: number; len: number; midi: number; cents?: number; vib?: number; gap?: number }

/** Syntetyczne „skrzypce”: piła z wibrato, narastaniem i krótką przerwą przy zmianie smyczka. */
function render(tones: Tone[], dur: number, noise = 0.002) {
  const out = new Float32Array(Math.ceil(dur * SR));
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let i = 0; i < out.length; i++) out[i] = rnd() * noise * 2;
  for (const n of tones) {
    const f0 = hz(n.midi) * 2 ** ((n.cents ?? 0) / 1200), a = Math.floor(n.t * SR), b = Math.floor((n.t + n.len - (n.gap ?? 0.03)) * SR);
    let ph = 0; const H = Math.max(1, Math.min(8, Math.floor(15000 / f0)));
    for (let i = Math.max(0, a); i < Math.min(out.length, b); i++) {
      const tt = (i - a) / SR, f = f0 * (1 + (n.vib ?? 0) * Math.sin(2 * Math.PI * 5.5 * tt));
      ph += f / SR; ph -= Math.floor(ph);
      const env = Math.min(1, tt / 0.03) * Math.min(1, (b - i) / SR / 0.02);
      // pierwsze harmoniczne piły (bez aliasingu), jak jasne brzmienie smyczka
      let v = 0; for (let h = 1; h <= H; h++) v += Math.sin(2 * Math.PI * h * ph) / h;
      out[i] += 0.2 * env * v;
    }
  }
  return out;
}
function frames(sig: Float32Array): Frame[] {
  const fr: Frame[] = [];
  for (let t = WIN / SR; t * SR < sig.length; t += HOP) {
    const e = Math.floor(t * SR);
    fr.push(measure(sig.subarray(e - WIN, e), SR, t - WIN / SR / 2));
  }
  return fr;
}
// D-dur: D5 E5 Fis5 G5 A5 A5 (ćwierćnuty, 0,5 s), potem półnuta
const MEL = [74, 76, 78, 79, 81, 81];
const exp: Expected[] = MEL.map((m, k) => ({ i: k, t: 0.5 + k * 0.5, len: 0.5, midi: m, measure: k >> 2 }));
const play = (mod: (t: Tone, k: number) => Tone | null = t => t) =>
  evaluate(exp, frames(render(exp.map((e, k) => mod({ t: e.t, len: e.len, midi: e.midi, vib: 0.004 }, k)).filter(Boolean) as Tone[], 4)));

describe('wykrywanie wysokości', () => {
  it.each([55, 62, 69, 76, 88])('rozpoznaje dźwięk MIDI %i (od G na strunie G do wysokich pozycji)', m => {
    const sig = render([{ t: 0, len: 0.2, midi: m }], 0.2, 0);
    const f = yin(sig.subarray(2000, 2000 + WIN), SR);
    expect(Math.abs(1200 * Math.log2(f / hz(m)))).toBeLessThan(3);
  });
  it('cisza i szum to brak dźwięku', () => {
    expect(measure(new Float32Array(WIN), SR, 0).midi).toBeNull();
    expect(measure(render([], 0.05, 0.003).subarray(0, WIN), SR, 0).midi).toBeNull();
  });
});

describe('ocena gry', () => {
  it('czyste i równe granie (z wibrato) – wszystko dobrze', () => {
    const r = play();
    expect(r.map(x => x.grade)).toEqual(Array(6).fill('good'));
    for (const x of r) expect(Math.abs(x.cents!)).toBeLessThanOrEqual(5);
    // powtórzone A5 też rozpoznane jako osobne wejście
    expect(r[5].onset).not.toBeNull();
    const s = summarize(r);
    expect(s.score).toBeGreaterThanOrEqual(95);
    expect(s.weak).toEqual([]);
  });
  it('nieczysta nuta: pokazuje kierunek i liczbę centów', () => {
    const r = play((t, k) => k === 2 ? { ...t, cents: -28 } : k === 3 ? { ...t, cents: 42 } : t);
    expect(r[2].grade).toBe('ok');
    expect(r[2].cents).toBeLessThan(-20);
    expect(r[2].tips[0]).toMatch(/za nisko/);
    expect(r[3].grade).toBe('bad');
    expect(r[3].tips[0]).toMatch(/za wysoko/);
  });
  it('zły dźwięk: podaje, co zagrano', () => {
    const r = play((t, k) => k === 1 ? { ...t, midi: 77 } : t);
    expect(r[1].grade).toBe('bad');
    expect(r[1].played).toBe(77);
  });
  it('pominięta nuta', () => {
    const r = play((t, k) => k === 4 ? null : t);
    expect(r[4].grade).toBe('miss');
    expect(summarize(r).counts.miss).toBe(1);
    expect(summarize(r).weak).toEqual([1]);
  });
  it('spóźnione wejście jednej nuty obniża ocenę rytmu', () => {
    const r = play((t, k) => k === 2 ? { ...t, t: t.t + 0.2, len: t.len - 0.2 } : k === 1 ? { ...t, len: t.len + 0.2 } : t);
    expect(r[2].onset!).toBeGreaterThan(0.12);
    expect(r[2].tips).toContain('za późno');
    expect(r[2].grade).toBe('ok');
    expect(summarize(r).rhythm).toBeLessThan(summarize(play()).rhythm);
  });
  it('stałe opóźnienie sprzętu (60 ms) nie psuje oceny rytmu', () => {
    const r = play(t => ({ ...t, t: t.t + 0.06 }));
    expect(r.every(x => x.grade === 'good')).toBe(true);
  });
  it('takty do poćwiczenia łączą się w zakresy', () => {
    expect(ranges([1, 2, 5])).toEqual([[1, 2], [5, 5]]);
  });
});
