// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluate, measure, ranges, summarize, yin, type Expected, type Frame } from '../src/practice/analyze';

const SR = 48000, WIN = 1024, HOP = 0.02;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

interface Tone {
  t: number; len: number; midi: number; cents?: number; vib?: number; gap?: number;
  /** siła kolejnych harmonicznych (domyślnie jak piła: 1/h) */
  harm?: number[];
  /** głośność na początku nuty (0 = od ciszy; 0.4 = zmiana smyczka bez przerwy) */
  attackFrom?: number;
  /** poślizg od tego dźwięku (MIDI) przez pierwsze 60 ms */
  glideFrom?: number;
  amp?: number;
}

/** Syntetyczne „skrzypce”: piła z wibrato, narastaniem i krótką przerwą przy zmianie smyczka. */
function render(tones: Tone[], dur: number, noise = 0.002) {
  const out = new Float32Array(Math.ceil(dur * SR));
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  for (let i = 0; i < out.length; i++) out[i] = rnd() * noise * 2;
  for (const n of tones) {
    const f0 = hz(n.midi) * 2 ** ((n.cents ?? 0) / 1200), a = Math.floor(n.t * SR), b = Math.floor((n.t + n.len - (n.gap ?? 0.03)) * SR);
    let ph = 0; const H = Math.max(1, Math.min(8, Math.floor(15000 / f0)));
    const w = Array.from({ length: H }, (_, h) => n.harm?.[h] ?? (n.harm ? 0 : 1 / (h + 1)));
    const g0 = n.glideFrom !== undefined ? hz(n.glideFrom) / f0 : 1, a0 = n.attackFrom ?? 0;
    for (let i = Math.max(0, a); i < Math.min(out.length, b); i++) {
      const tt = (i - a) / SR, glide = tt < 0.06 ? g0 + (1 - g0) * tt / 0.06 : 1;
      const f = f0 * glide * (1 + (n.vib ?? 0) * Math.sin(2 * Math.PI * 5.5 * tt));
      ph += f / SR; ph -= Math.floor(ph);
      const env = (a0 + (1 - a0) * Math.min(1, tt / 0.04)) * Math.min(1, (b - i) / SR / 0.02) * (n.amp ?? 1);
      // pierwsze harmoniczne piły (bez aliasingu), jak jasne brzmienie smyczka
      let v = 0; for (let h = 1; h <= H; h++) v += w[h - 1] * Math.sin(2 * Math.PI * h * ph);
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
const play = (mod: (t: Tone, k: number) => Tone | null = t => t, noise = 0.002, ex = exp) =>
  evaluate(ex, frames(render(ex.map((e, k) => mod({ t: e.t, len: e.len, midi: e.midi, vib: 0.004 }, k)).filter(Boolean) as Tone[], 4.5, noise)));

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
    const r = play((t, k) => k === 2 ? { ...t, t: t.t + 0.15, len: t.len - 0.15 } : k === 1 ? { ...t, len: t.len + 0.15 } : t);
    expect(r[2].onset!).toBeGreaterThan(0.1);
    expect(r[2].tips).toContain('za późno');
    expect(r[2].grade).toBe('good');   // dźwięk dobry – spóźnienie widać w rytmie i podpowiedzi
    const r2 = play((t, k) => k === 2 ? { ...t, t: t.t + 0.3, len: t.len - 0.3 } : k === 1 ? { ...t, len: t.len + 0.3 } : t);
    expect(r2[2].grade).toBe('ok');
    expect(summarize(r).rhythm).toBeLessThan(summarize(play()).rhythm);
  });
  it('stałe opóźnienie sprzętu (60 ms) nie psuje oceny rytmu', () => {
    const r = play(t => ({ ...t, t: t.t + 0.06 }));
    expect(r.every(x => x.grade === 'good')).toBe(true);
  });
  it('słaba podstawa (jak na strunie G) – dźwięk nadal rozpoznany, nie o oktawę za wysoko', () => {
    const low: Expected[] = [55, 57, 59, 60, 62, 62].map((m, k) => ({ i: k, t: 0.5 + k * 0.5, len: 0.5, midi: m, measure: 0 }));
    const r = play(t => ({ ...t, harm: [0.25, 1, 0.7, 0.5, 0.35, 0.25, 0.2, 0.1] }), 0.002, low);
    expect(r.map(x => x.grade)).toEqual(Array(6).fill('good'));
  });
  it('uczeń stale spóźniony o 0,2 s (gra za kursorem) – dźwięki trafione, uwaga o rytmie', () => {
    const r = play(t => ({ ...t, t: t.t + 0.2 }));
    expect(r.every(x => x.cents !== null && Math.abs(x.cents) <= 10)).toBe(true);
    expect(r.every(x => x.grade !== 'bad' && x.grade !== 'miss')).toBe(true);
    expect(r.filter(x => x.tips.includes('za późno')).length).toBeGreaterThanOrEqual(4);
    expect(summarize(r).lag).toBeGreaterThan(0.08);
  });
  it('legato: powtórzona nuta ze zmianą smyczka bez przerwy też jest osobnym wejściem', () => {
    const r = play((t, k) => ({ ...t, gap: 0, attackFrom: k === 5 ? 0.35 : k ? 0.6 : 0 }));
    expect(r.map(x => x.grade)).toEqual(Array(6).fill('good'));
    expect(r[5].onset).not.toBeNull();
    expect(Math.abs(r[5].onset!)).toBeLessThan(0.08);
  });
  it('legato bez słyszalnej zmiany smyczka: powtórzona nuta oceniana po wysokości', () => {
    const r = play((t, k) => k === 5 ? null : k === 4 ? { ...t, len: 1, gap: 0.03 } : t);
    expect(r[5].grade).toBe('good');
  });
  it('poślizg między nutami i szum w pokoju nie psują oceny', () => {
    const r = play((t, k) => ({ ...t, gap: 0.01, glideFrom: k ? MEL[k - 1] : undefined, amp: 0.5, vib: 0.01 }), 0.012);
    expect(r.filter(x => x.grade === 'good').length).toBeGreaterThanOrEqual(5);
    expect(r.every(x => x.grade !== 'bad' && x.grade !== 'miss')).toBe(true);
  });
  it('takty do poćwiczenia łączą się w zakresy', () => {
    expect(ranges([1, 2, 5])).toEqual([[1, 2], [5, 5]]);
  });
});

describe('prawdziwe skrzypce: „Wlazł kotek” (zapis z mikrofonu)', () => {
  const d = JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures/pomiar-wlazl-kotek.json'), 'utf8'));
  const fr: Frame[] = d.frames.map(([t, midi, rms]: [number, number | null, number]) => ({ t, midi, rms }));
  const r = evaluate(d.expected, fr, d.latency);
  it('puste struny D i A: dobrze, czysto (±5 ct)', () => {
    for (const i of [6, 8, 9, 10, 16, 19]) { expect(r[i].grade).toBe('good'); expect(Math.abs(r[i].cents!)).toBeLessThanOrEqual(5); }
  });
  it('E zagrane jako F (palec o pół tonu za wysoko) – zły dźwięk F', () => {
    for (const i of [4, 5, 14, 15]) { expect(r[i].grade).toBe('bad'); expect(r[i].played).toBe(65); }
  });
  it('mocno za wysokie Fis/G: strzałka w górę z centami, nie nazwa sąsiedniego dźwięku ani zła oktawa', () => {
    for (const i of [11, 12, 13, 17]) {
      expect(r[i].played).toBeNull();
      expect(r[i].cents!).toBeGreaterThan(45);
      expect(r[i].tips[0]).toMatch(/za wysoko/);
    }
  });
  it('lekko za wysokie: „prawie” z liczbą centów', () => {
    expect(r[2].grade).toBe('ok'); expect(r[2].cents).toBe(18);
    expect(r[7].grade).toBe('ok'); expect(r[7].cents).toBe(31);
  });
  it('powtórzone A (ze zmianą smyczka) – osobne wejście', () => {
    expect(r[9].onset).not.toBeNull();
    expect(Math.abs(r[9].onset!)).toBeLessThan(0.1);
  });
  it('podsumowanie: słabe takty 2, 5, 6, 7', () => {
    expect(summarize(r).weak).toEqual([1, 4, 5, 6]);
  });
});
