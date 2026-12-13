// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Frame } from '../src/practice/analyze';
import { Follower, summarizeWait, type WaitNote } from '../src/practice/wait';

/** Pomiary co 15 ms: [dźwięk MIDI z ułamkiem albo null, czas trwania s, głośność]. */
function frames(parts: [number | null, number, number?][]): Frame[] {
  const out: Frame[] = []; let t = 0;
  for (const [m, d, rms = 0.06] of parts) for (const end = t + d; t < end - 1e-9; t += 0.015) out.push({ t, midi: m, rms: m === null ? 0.001 : rms });
  return out;
}
const notes = (...ms: number[]): WaitNote[] => ms.map((midi, i) => ({ i, midi, measure: i >> 1 }));
function run(ns: WaitNote[], fr: Frame[]) { const F = new Follower(ns); for (const f of fr) F.push(f); return F; }

describe('tryb „czekaj na mnie”', () => {
  it('czyste trafienia: przechodzi dalej po ~0,3 s, wszystko dobrze', () => {
    const F = run(notes(62, 66, 69), frames([[62.02, 0.5], [null, 0.05], [66.05, 0.5], [null, 0.05], [68.97, 0.5]]));
    expect(F.done).toBe(true);
    expect(F.results.map(r => r.grade)).toEqual(['good', 'good', 'good']);
    expect(F.results.map(r => r.cents)).toEqual([2, 5, -3]);
  });
  it('za krótko – jeszcze nie zalicza', () => {
    const F = run(notes(62), frames([[62, 0.2]]));
    expect(F.done).toBe(false);
  });
  it('najpierw zły dźwięk (F zamiast E), potem właściwy: „prawie” z podpowiedzią', () => {
    const F = run(notes(64), frames([[65, 0.4], [null, 0.05], [64.03, 0.4]]));
    expect(F.results[0].grade).toBe('ok');
    expect(F.results[0].tips.join(' ')).toMatch(/1 pomyłka.*grałeś F/);
  });
  it('nieczysto, potem poprawione palcem bez przerwy w dźwięku', () => {
    const F = run(notes(66), frames([[66.45, 0.3], [66.25, 0.1], [66.05, 0.4]]));
    expect(F.results[0].grade).toBe('ok');
    expect(F.results[0].cents).toBeLessThanOrEqual(15);
    expect(F.results[0].tips.join(' ')).toMatch(/najpierw nieczysto \(\+45 ct\)/);
  });
  it('w granicach „prawie” (25 ct) też przechodzi dalej, ale na pomarańczowo', () => {
    const F = run(notes(67), frames([[67.25, 0.9]]));
    expect(F.results[0]).toMatchObject({ grade: 'ok', cents: 25 });
  });
  it('dalsze brzmienie poprzedniej nuty nie jest pomyłką', () => {
    const F = run(notes(69, 66), frames([[69, 1.0], [66, 0.4]]));
    expect(F.results.map(r => r.grade)).toEqual(['good', 'good']);
  });
  it('powtórzona nuta: potrzebna zmiana smyczka (spadek głośności) albo przerwa', () => {
    const cont = run(notes(66, 66), frames([[66, 1.2]]));
    expect(cont.results).toHaveLength(1);
    const bow = run(notes(66, 66), frames([[66, 0.5, 0.08], [66, 0.04, 0.02], [66, 0.5, 0.08]]));
    expect(bow.results.map(r => r.grade)).toEqual(['good', 'good']);
  });
  it('pomyłki oktawy algorytmu nie przeszkadzają', () => {
    const fr = frames([[66, 0.5]]).map((f, k) => (k % 4 === 2 ? { ...f, midi: 54 } : f));
    expect(run(notes(66), fr).done).toBe(true);
  });
  it('pominięcie nuty i podsumowanie', () => {
    const F = new Follower(notes(62, 64, 66));
    for (const f of frames([[62, 0.4]])) F.push(f);
    F.skip();
    for (const f of frames([[null, 0.05], [65, 0.3], [66.3, 0.7]]).map(f => ({ ...f, t: f.t + 1 }))) F.push(f);
    expect(F.results.map(r => r.grade)).toEqual(['good', 'miss', 'ok']);
    const S = summarizeWait(F.results);
    expect(S.firstTry).toBe(33);
    expect(S.counts).toEqual({ good: 1, ok: 1, bad: 0, miss: 1 });
  });
  it('wiele pomyłek przed trafieniem – „źle”', () => {
    const F = run(notes(64), frames([[65, 0.3], [null, 0.05], [67, 0.3], [null, 0.05], [62, 0.3], [null, 0.05], [64, 0.4]]));
    expect(F.results[0].grade).toBe('bad');
  });
  it('prawdziwe skrzypce („Wlazł kotek”): zalicza A, Fis, Fis, G i czeka na E, bo zamiast E brzmi F', () => {
    const d = JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures/pomiar-wlazl-kotek.json'), 'utf8'));
    const fr: Frame[] = d.frames.map(([t, midi, rms]: [number, number | null, number]) => ({ t, midi, rms }));
    const F = run(d.expected.map((e: WaitNote) => ({ i: e.i, midi: e.midi, measure: e.measure })), fr);
    const c = F.results.slice(0, 4).map(r => r.cents!);
    expect(Math.abs(c[0])).toBeLessThanOrEqual(5);
    for (const x of c.slice(1)) { expect(x).toBeGreaterThan(14); expect(x).toBeLessThan(26); }
    expect(F.k).toBe(4);
  });
});
