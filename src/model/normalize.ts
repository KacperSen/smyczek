// Walidacja i migracja danych z plików, linków i pamięci przeglądarki.
// Format 1 (stary): { title, composer, tempo, ts, key, notes: [...] } z repetycjami zapisanymi w nutach.
// Format 2 (nowy): { version: 2, …, parts: [{ name, notes }], marks: { [takt]: { key, ts, repStart, repEnd, volta } } }.
import { DUR_SET, DYN_VOL, MAX_PARTS, POS, TIME_SIGS } from './constants';
import { clamp, computeMeasures } from './music';
import type { Dur, MeasureMark, Note, Part, Score, TimeSig } from './types';

const MAX_NOTES = 5000;

export function normNote(n: any): Note | null {
  if (!n || typeof n !== 'object' || !DUR_SET.has(+n.dur)) return null;
  const o: Note = { step: clamp(Math.round(+n.step || 0), -14, 35), dur: +n.dur as Dur, acc: clamp(Math.round(+n.acc || 0), -1, 1) };
  for (const f of ['dot', 'tup', 'rest', 'slur', 'stacc', 'accent'] as const) if (n[f]) o[f] = true;
  if (n.hp === '<' || n.hp === '>') o.hp = n.hp;
  if (n.orn === 'tr') o.orn = 'tr';
  if (n.bow === 'down' || n.bow === 'up') o.bow = n.bow;
  if (n.dyn in DYN_VOL) o.dyn = n.dyn;
  if (n.tech === 'pizz' || n.tech === 'arco') o.tech = n.tech;
  if (['0', '1', '2', '3', '4'].includes(String(n.fing))) o.fing = String(n.fing);
  if (['G', 'D', 'A', 'E'].includes(n.str)) o.str = n.str;
  if (POS.includes(n.pos)) o.pos = n.pos;
  if (o.rest) o.acc = 0;
  return o;
}

export function normTs(v: any): TimeSig | null {
  if (!Array.isArray(v)) return null;
  const t = TIME_SIGS.find(s => s[0] === +v[0] && s[1] === +v[1]);
  return t ? [t[0], t[1]] : null;
}

const normKey = (v: any) => clamp(Math.round(+v || 0), -6, 6);

function normMark(v: any): MeasureMark | null {
  if (!v || typeof v !== 'object') return null;
  const o: MeasureMark = {};
  if (v.key !== undefined && v.key !== null && Number.isFinite(+v.key)) o.key = normKey(v.key);
  const ts = normTs(v.ts); if (ts) o.ts = ts;
  if (v.repStart) o.repStart = true;
  if (v.repEnd) o.repEnd = true;
  if (v.volta === 1 || v.volta === 2) o.volta = v.volta;
  return Object.keys(o).length ? o : null;
}

function normPart(p: any, i: number): Part | null {
  if (!p || typeof p !== 'object' || !Array.isArray(p.notes)) return null;
  return { name: String(p.name ?? `Skrzypce ${i + 1}`).slice(0, 40), notes: p.notes.map(normNote).filter(Boolean).slice(0, MAX_NOTES) as Note[] };
}

export function emptyScore(): Score {
  return { version: 2, title: '', composer: '', tempo: 90, ts: [4, 4], key: 0, parts: [{ name: 'Skrzypce', notes: [] }], marks: {} };
}

export function normalize(s: any): Score | null {
  if (!s || typeof s !== 'object') return null;
  const base = {
    title: String(s.title || '').slice(0, 200), composer: String(s.composer || '').slice(0, 200),
    tempo: clamp(+s.tempo || 90, 30, 240), ts: normTs(s.ts) || [4, 4] as TimeSig, key: normKey(s.key),
  };
  // format 2
  if (Array.isArray(s.parts)) {
    const parts = s.parts.map(normPart).filter(Boolean).slice(0, MAX_PARTS) as Part[];
    if (!parts.length) return null;
    const marks: Record<number, MeasureMark> = {};
    if (s.marks && typeof s.marks === 'object') for (const [k, v] of Object.entries(s.marks)) {
      const m = Math.round(+k), mk = normMark(v);
      if (mk && m >= 0 && m < 2000) marks[m] = mk;
    }
    const score: Score = { version: 2, ...base, parts, marks };
    return foldFirstMark(score);
  }
  // format 1 – jedna pięciolinia, repetycje i volty w nutach
  if (!Array.isArray(s.notes)) return null;
  const raw: any[] = s.notes.slice(0, MAX_NOTES);
  const notes = raw.map(normNote);
  const keep = notes.map((n, i) => (n ? i : -1)).filter(i => i >= 0);
  const score: Score = { version: 2, ...base, parts: [{ name: 'Skrzypce', notes: keep.map(i => notes[i]!) }], marks: {} };
  const { info } = computeMeasures(score, score.parts[0].notes);
  keep.forEach((orig, i) => {
    const r = raw[orig], m = info[i].m;
    if (r.repStart) (score.marks[m] ??= {}).repStart = true;
    if (r.repEnd) (score.marks[m] ??= {}).repEnd = true;
    if (r.volta === 1 || r.volta === 2) (score.marks[m] ??= {}).volta = r.volta;
  });
  return score;
}

/** Zmiana tonacji/metrum w pierwszym takcie to po prostu tonacja/metrum początkowe. */
function foldFirstMark(s: Score): Score {
  const m0 = s.marks[0];
  if (m0) {
    if (m0.key !== undefined) { s.key = m0.key; delete m0.key; }
    if (m0.ts) { s.ts = m0.ts; delete m0.ts; }
    if (!Object.keys(m0).length) delete s.marks[0];
  }
  return s;
}

/** Postać do zapisu – bez pustych oznaczeń. */
export function serialize(s: Score) {
  const marks: Record<number, MeasureMark> = {};
  for (const [k, v] of Object.entries(s.marks)) { const mk = normMark(v); if (mk) marks[+k] = mk; }
  return {
    version: 2 as const, title: s.title, composer: s.composer, tempo: s.tempo, ts: s.ts, key: s.key,
    parts: s.parts.map(p => ({ name: p.name, notes: p.notes.map(n => normNote(n)!) })), marks,
  };
}

export function demo(): Score {
  // Oda do radości (L. van Beethoven) – D-dur
  const N = (step: number, dur: Dur, x: Partial<Note> = {}): Note => ({ step, dur, acc: [3, 0].includes(((step % 7) + 7) % 7) ? 1 : 0, ...x });
  return {
    version: 2, title: 'Oda do radości', composer: 'L. van Beethoven', tempo: 104, ts: [4, 4], key: 2,
    marks: { 0: { repStart: true }, 3: { volta: 1, repEnd: true }, 4: { volta: 2 } },
    parts: [{ name: 'Skrzypce', notes: [
      N(3, 8, { dyn: 'mf', bow: 'down' }), N(3, 8), N(4, 8), N(5, 8),
      N(5, 8), N(4, 8), N(3, 8), N(2, 8),
      N(1, 8, { slur: true }), N(1, 8, { slur: true }), N(2, 8, { slur: true }), N(3, 8),
      N(3, 8, { dot: true }), N(2, 4), N(2, 16),
      N(2, 8, { dot: true }), N(1, 4, { slur: true }), N(1, 16),
      N(5, 4, { slur: true, hp: '<', dyn: 'mp' }), N(4, 4, { hp: '<' }), N(3, 4, { slur: true, hp: '<' }), N(2, 4, { hp: '<' }), N(1, 4, { slur: true, hp: '<' }), N(2, 4, { hp: '<' }), N(3, 4, { slur: true, hp: '<' }), N(4, 4),
      N(3, 4, { tup: true, dyn: 'f' }), N(4, 4, { tup: true }), N(5, 4, { tup: true }), N(4, 4, { tup: true }), N(3, 4, { tup: true }), N(2, 4, { tup: true }), N(1, 8, { stacc: true }), N(5, 8, { accent: true, bow: 'up', hp: '>' }),
      N(1, 32, { dyn: 'p', orn: 'tr' }),
    ] }],
  };
}
