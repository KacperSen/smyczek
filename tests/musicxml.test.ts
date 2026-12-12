import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { fromMusicXML, readMusicFile, splitTicks, toMusicXML } from '../src/io/musicxml';
import { measureCount } from '../src/model/music';
import { demo, normalize } from '../src/model/normalize';
import type { Score } from '../src/model/types';

describe('MusicXML', () => {
  it('eksport i ponowny import zachowuje nuty i oznaczenia (Oda do radości)', () => {
    const d = demo();
    const { score, warnings } = fromMusicXML(toMusicXML(d));
    expect(warnings).toEqual([]);
    expect(score.parts[0].notes).toEqual(d.parts[0].notes);
    expect(score.marks).toEqual(d.marks);
    expect([score.key, score.ts, score.tempo, score.title, score.composer]).toEqual([d.key, d.ts, d.tempo, d.title, d.composer]);
  });

  it('duet ze zmianą tonacji i metrum', () => {
    const d: Score = normalize({
      version: 2, title: 'Duet', tempo: 80, ts: [3, 4], key: 2,
      marks: { 1: { key: -1, ts: [4, 4] } },
      parts: [
        { name: 'Vln. 1', notes: [{ step: 3, dur: 16, acc: 1, dot: true, bow: 'down', fing: '2', str: 'D', pos: 'III', tech: 'pizz' },
          { step: 3, dur: 8, acc: 0, slur: true }, { step: 6, dur: 8, acc: -1, slur: true }, { step: 7, dur: 16, acc: 0 }] },
        { name: 'Vln. 2', notes: [{ step: 1, dur: 4, acc: 0, slur: true }, { step: 1, dur: 4, acc: 0 }, { step: 0, dur: 16, acc: 1 }] },
      ],
    })!;
    const xml = toMusicXML(d);
    expect(xml).toContain('<fifths>-1</fifths>');
    const { score } = fromMusicXML(xml);
    expect(score.parts.map(p => p.name)).toEqual(['Vln. 1', 'Vln. 2']);
    expect(score.parts[0].notes).toEqual(d.parts[0].notes);
    // druga pięciolinia: niepełne takty uzupełnione pauzami (takt 1: 3/4, takt 2: cały)
    expect(score.parts[1].notes.slice(0, 3)).toEqual(d.parts[1].notes);
    expect(score.parts[1].notes.slice(3).every(n => n.rest)).toBe(true);
    expect(score.marks).toEqual(d.marks);
    expect(measureCount(score)).toBe(2);
  });

  it('przedtakt, drugi głos, akordy, przednutki', () => {
    const xml = `<?xml version="1.0"?><score-partwise version="3.1"><work><work-title>Test</work-title></work>
      <part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list>
      <part id="P1">
        <measure number="0" implicit="yes"><attributes><divisions>2</divisions><key><fifths>1</fifths></key><time><beats>3</beats><beat-type>4</beat-type></time></attributes>
          <note><pitch><step>D</step><octave>5</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note></measure>
        <measure number="1">
          <note><grace/><pitch><step>A</step><octave>5</octave></pitch><voice>1</voice><type>eighth</type></note>
          <note><pitch><step>G</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><type>half</type></note>
          <note><chord/><pitch><step>B</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>half</type></note>
          <note><pitch><step>F</step><alter>1</alter><octave>5</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
          <backup><duration>6</duration></backup>
          <note><pitch><step>G</step><octave>4</octave></pitch><duration>6</duration><voice>2</voice><type>half</type><dot/></note>
        </measure></part></score-partwise>`;
    const { score, warnings } = fromMusicXML(xml);
    const n = score.parts[0].notes;
    expect(n.map(x => [x.rest ? 'r' : x.step, x.dur, !!x.dot])).toEqual([['r', 16, false], [8, 8, false], [11, 16, false], [10, 8, false]]);
    expect(score.key).toBe(1);
    expect(score.ts).toEqual([3, 4]);
    expect(warnings.length).toBe(3);
  });

  it('rozkład wartości, których nie da się zapisać jedną nutą', () => {
    expect(splitTicks(8)).toEqual([{ ticks: 8, dur: 8, dot: false, tup: false }]);
    expect(splitTicks(8 / 3)).toEqual([expect.objectContaining({ dur: 4, tup: true })]);
    expect(splitTicks(20).map(v => v.dur)).toEqual([16, 4]);
  });

  it('czyta spakowany plik .mxl', async () => {
    const xml = toMusicXML(demo());
    const zip = makeZip({ 'META-INF/container.xml': '<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>', 'score.xml': xml });
    const { score } = await readMusicFile('a.mxl', zip.buffer as ArrayBuffer);
    expect(score.parts[0].notes).toEqual(demo().parts[0].notes);
  });

  it('odrzuca pliki, które nie są MusicXML', () => {
    expect(() => fromMusicXML('<html></html>')).toThrow();
    expect(() => fromMusicXML('nie xml <')).toThrow();
  });
});

// prosty ZIP z kompresją deflate (do testu)
function makeZip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder(), local: number[] = [], central: number[] = [];
  const u16 = (n: number) => [n & 255, (n >> 8) & 255], u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  let count = 0;
  for (const [name, text] of Object.entries(files)) {
    const nm = enc.encode(name), raw = enc.encode(text), data = new Uint8Array(deflateRawSync(raw));
    const off = local.length;
    local.push(...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(8), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(raw.length), ...u16(nm.length), ...u16(0), ...nm, ...data);
    central.push(...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(8), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(raw.length), ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off), ...nm);
    count++;
  }
  const end = [...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(count), ...u16(count), ...u32(central.length), ...u32(local.length), ...u16(0)];
  return new Uint8Array([...local, ...central, ...end]);
}
