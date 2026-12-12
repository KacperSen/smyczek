import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setKeyFrom, setTsFrom, toggleMark, transposeScore } from '../src/model/edit';
import { computeMeasures, measureAttrs, measureCount, playOrder } from '../src/model/music';
import { demo, normalize, serialize } from '../src/model/normalize';
import type { Note, Score } from '../src/model/types';

const q = (step: number, x: Partial<Note> = {}): Note => ({ step, dur: 8, acc: 0, ...x });
const score = (notes: Note[], extra: Partial<Score> = {}): Score =>
  ({ version: 2, title: '', composer: '', tempo: 90, ts: [4, 4], key: 0, parts: [{ name: 'A', notes }], marks: {}, ...extra });

describe('migracja starego formatu', () => {
  it('przenosi repetycje i volty z nut do oznaczeń taktów', () => {
    const v1 = { title: 'T', tempo: 100, ts: [4, 4], key: 2, notes: [
      { step: 1, dur: 32, acc: 0, repStart: true },
      { step: 1, dur: 32, acc: 0, volta: 1, repEnd: true },
      { step: 1, dur: 32, acc: 0, volta: 2 },
    ] };
    const s = normalize(v1)!;
    expect(s.version).toBe(2);
    expect(s.parts).toHaveLength(1);
    expect(s.marks).toEqual({ 0: { repStart: true }, 1: { volta: 1, repEnd: true }, 2: { volta: 2 } });
    expect(s.parts[0].notes[0]).toEqual({ step: 1, dur: 32, acc: 0 });
  });
  it('otwiera plik zapisany starą wersją aplikacji', () => {
    const s = normalize(JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures/v1-twinkle.json'), 'utf8')))!;
    expect(s.parts[0].notes).toHaveLength(31);
    expect(measureCount(s)).toBe(9);
    expect(s.marks).toEqual({ 0: { repStart: true }, 3: { repEnd: true }, 7: { volta: 1 }, 8: { volta: 2 } });
  });
  it('odrzuca śmieci', () => {
    expect(normalize(null)).toBeNull();
    expect(normalize({ parts: [] })).toBeNull();
    expect(normalize({ notes: 'x' })).toBeNull();
  });
  it('zapis i odczyt nowego formatu nic nie gubi', () => {
    const d = demo();
    expect(normalize(JSON.parse(JSON.stringify(serialize(d))))).toEqual(normalize(serialize(d)));
  });
});

describe('takty', () => {
  it('zmiana metrum dzieli nuty na takty od nowa', () => {
    const s = score(Array.from({ length: 10 }, () => q(4)), { marks: { 1: { ts: [3, 4] } } });
    const { ms } = computeMeasures(s, s.parts[0].notes);
    expect(ms.map(m => m.idx.length)).toEqual([4, 3, 3]);
    expect(ms[1].tsChanged).toBe(true);
    expect(ms[2].tsChanged).toBe(false);
  });
  it('znaki chromatyczne liczone według tonacji danego taktu', () => {
    // D-dur, od taktu 2 F-dur. f (krok 3) bez podwyższenia: w D-dur potrzebny kasownik, w F-dur nie.
    const ns = [q(3), q(3), q(3), q(3), q(3), q(6, { acc: -1 }), q(0), q(3)];
    const s = score(ns, { key: 2, marks: { 1: { key: -1 } } });
    const { info, ms } = computeMeasures(s, ns);
    expect(info[0].show).toBe('nat');
    expect(info[1].show).toBeNull();            // kasownik obowiązuje do końca taktu
    expect(info[4].show).toBeNull();            // F-dur: f bez znaku
    expect(info[5].show).toBeNull();            // b w F-dur
    expect(ms[1].keyChanged).toBe(true);
    expect(ms[1].prevKey).toBe(2);
  });
  it('kolejność odtwarzania z repetycją i voltami', () => {
    const rep = [{ repStart: true, repEnd: false, volta: 0 }, { repStart: false, repEnd: true, volta: 1 }, { repStart: false, repEnd: false, volta: 2 }];
    expect(playOrder(rep)).toEqual([0, 1, 0, 2]);
  });
});

describe('edycja', () => {
  it('zmiana tonacji od taktu zmienia nuty tylko do następnej zmiany', () => {
    const ns = Array.from({ length: 12 }, () => q(3, { acc: 1 }));  // fis w D-dur
    const s = score(ns, { key: 2, marks: { 2: { key: 0 } } });
    setKeyFrom(s, 1, -1);                    // takt 2: F-dur
    expect(s.marks[1]).toEqual({ key: -1 });
    expect(ns.slice(0, 4).every(n => n.acc === 1)).toBe(true);
    expect(ns.slice(4, 8).every(n => n.acc === 0)).toBe(true);
    expect(ns.slice(8).every(n => n.acc === 1)).toBe(true); // takt 3 ma własną zmianę – nietknięty
  });
  it('powrót do poprzedniej tonacji usuwa zbędne oznaczenie', () => {
    const s = score([q(0), q(0), q(0), q(0), q(0)], { key: 2, marks: { 1: { key: -1 } } });
    setKeyFrom(s, 1, 2);
    expect(s.marks[1]).toBeUndefined();
  });
  it('metrum od taktu', () => {
    const s = score([]);
    setTsFrom(s, 3, [3, 4]);
    expect(measureAttrs(s)(3).ts).toEqual([3, 4]);
    setTsFrom(s, 3, [4, 4]);
    expect(s.marks[3]).toBeUndefined();
    setTsFrom(s, 0, [6, 8]);
    expect(s.ts).toEqual([6, 8]);
  });
  it('volty na zakresie taktów', () => {
    const s = score([]);
    toggleMark(s, 2, 3, 1);
    expect(s.marks[2]?.volta).toBe(1); expect(s.marks[3]?.volta).toBe(1);
    toggleMark(s, 2, 3, 1);
    expect(s.marks).toEqual({});
  });
  it('transpozycja całości przesuwa też zmiany tonacji', () => {
    const s = score([q(1), q(3, { acc: 1 })], { key: 2, marks: { 3: { key: -1 } } });
    transposeScore(s, 1, 2);                  // o sekundę wielką w górę
    expect(s.key).toBe(4);                    // E-dur
    expect(s.marks[3].key).toBe(1);           // G-dur
    expect(s.parts[0].notes[1]).toMatchObject({ step: 4, acc: 1 }); // fis → gis
  });
});
