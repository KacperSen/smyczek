// MusicXML – wspólny format programów nutowych (MuseScore, Finale, Sibelius, Dorico, programy do rozpoznawania nut).
import { LETTERS, MAX_PARTS } from '../model/constants';
import { computeMeasures, isTie, measureAttrs, measureCount, mod7, octave, runs, ticksOf } from '../model/music';
import { normNote, normTs, normalize } from '../model/normalize';
import type { Dur, Dyn, MeasureMark, Note, Score } from '../model/types';

const DIV = 24;                       // podziałów na ćwierćnutę – trzydziestodwójka = 3, ósemka w trioli = 8
const TYPE: Record<number, string> = { 32: 'whole', 16: 'half', 8: 'quarter', 4: 'eighth', 2: '16th' };
const xesc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

// ---------------------------------------------------------------- eksport

export function toMusicXML(score: Score): string {
  const M = measureCount(score);
  const attr = measureAttrs(score);
  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">');
  if (score.title) out.push(`  <work><work-title>${xesc(score.title)}</work-title></work>`);
  out.push('  <identification>');
  if (score.composer) out.push(`    <creator type="composer">${xesc(score.composer)}</creator>`);
  out.push('    <encoding><software>Smyczek</software></encoding>', '  </identification>', '  <part-list>');
  score.parts.forEach((p, k) => out.push(`    <score-part id="P${k + 1}"><part-name>${xesc(p.name)}</part-name>` +
    `<score-instrument id="P${k + 1}-I1"><instrument-name>Violin</instrument-name></score-instrument>` +
    `<midi-instrument id="P${k + 1}-I1"><midi-channel>${k + 1}</midi-channel><midi-program>41</midi-program></midi-instrument></score-part>`));
  out.push('  </part-list>');

  score.parts.forEach((part, pk) => {
    const notes = part.notes;
    const { ms, info } = computeMeasures(score, notes);
    // łuki (nie wiązania): początek → koniec
    const slurStart = new Set<number>(), slurStop = new Set<number>();
    for (const [a, b] of runs(notes, 'slur')) if (!(b === a + 1 && isTie(notes, a))) { slurStart.add(a); slurStop.add(b); }
    // widełki: numer 1/2 na przemian, bo kolejne widełki mogą zaczynać się na nucie, na której kończą się poprzednie
    const wedgeStart = new Map<number, { type: '<' | '>'; num: number }>(), wedgeStop = new Map<number, number>();
    runs(notes, 'hp').forEach(([a, b], k) => { wedgeStart.set(a, { type: notes[a].hp!, num: (k % 2) + 1 }); wedgeStop.set(b, (k % 2) + 1); });
    let tupCount = 0, tech: string | undefined;

    out.push(`  <part id="P${pk + 1}">`);
    for (let mi = 0; mi < M; mi++) {
      const a = attr(mi), m = ms[mi];
      out.push(`    <measure number="${mi + 1}">`);
      // lewa kreska: repetycja, volta
      const prevV = mi > 0 ? attr(mi - 1).volta : 0, nextV = mi + 1 < M ? attr(mi + 1).volta : 0;
      const endStart = a.volta && prevV !== a.volta;
      if (a.repStart || endStart) {
        out.push('      <barline location="left">' + (a.repStart ? '<bar-style>heavy-light</bar-style>' : '') +
          (endStart ? `<ending number="${a.volta}" type="start"/>` : '') + (a.repStart ? '<repeat direction="forward"/>' : '') + '</barline>');
      }
      if (mi === 0 || a.keyChanged || a.tsChanged) {
        let s = '      <attributes>';
        if (mi === 0) s += `<divisions>${DIV}</divisions>`;
        if (mi === 0 || a.keyChanged) s += `<key><fifths>${a.key}</fifths></key>`;
        if (mi === 0 || a.tsChanged) s += `<time><beats>${a.ts[0]}</beats><beat-type>${a.ts[1]}</beat-type></time>`;
        if (mi === 0) s += '<clef><sign>G</sign><line>2</line></clef>';
        out.push(s + '</attributes>');
      }
      if (mi === 0 && pk === 0) out.push(`      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${score.tempo}</per-minute></metronome></direction-type><sound tempo="${score.tempo}"/></direction>`);

      if (!m || !m.idx.length) {
        out.push(`      <note><rest measure="yes"/><duration>${Math.round(a.len * 3)}</duration><voice>1</voice></note>`);
      }
      for (const i of m?.idx ?? []) {
        const n = notes[i], f = info[i];
        // oznaczenia przed nutą
        if (n.dyn) out.push(`      <direction placement="below"><direction-type><dynamics><${n.dyn}/></dynamics></direction-type></direction>`);
        const ws = wedgeStart.get(i);
        if (ws) out.push(`      <direction placement="below"><direction-type><wedge type="${ws.type === '<' ? 'crescendo' : 'diminuendo'}" number="${ws.num}"/></direction-type></direction>`);
        const words = [n.tech && n.tech !== tech ? (n.tech === 'pizz' ? 'pizz.' : 'arco') : '', n.pos ? `${n.pos} poz.` : ''].filter(Boolean).join(' ');
        if (n.tech) tech = n.tech;
        if (words) out.push(`      <direction placement="above"><direction-type><words>${words}</words></direction-type></direction>`);

        const tieStart = isTie(notes, i), tieStop = i > 0 && isTie(notes, i - 1);
        let s = '      <note>';
        s += n.rest ? '<rest/>' : `<pitch><step>${LETTERS[mod7(n.step)]}</step>${f.eff ? `<alter>${f.eff}</alter>` : ''}<octave>${octave(n.step)}</octave></pitch>`;
        s += `<duration>${Math.round(ticksOf(n) * 3)}</duration>`;
        if (tieStop) s += '<tie type="stop"/>';
        if (tieStart) s += '<tie type="start"/>';
        s += `<voice>1</voice><type>${TYPE[n.dur]}</type>`;
        if (n.dot) s += '<dot/>';
        if (f.show) s += `<accidental>${f.show === 'nat' ? 'natural' : f.show === 1 ? 'sharp' : 'flat'}</accidental>`;
        if (n.tup) s += '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>';
        const nt: string[] = [];
        if (tieStop) nt.push('<tied type="stop"/>');
        if (tieStart) nt.push('<tied type="start"/>');
        if (slurStop.has(i)) nt.push('<slur type="stop" number="1"/>');
        if (slurStart.has(i)) nt.push('<slur type="start" number="1"/>');
        if (n.tup) { tupCount++; if (tupCount === 1) nt.push('<tuplet type="start" bracket="yes"/>'); if (tupCount === 3 || !notes[i + 1]?.tup) { nt.push('<tuplet type="stop"/>'); tupCount = 0; } }
        else tupCount = 0;
        if (n.orn) nt.push('<ornaments><trill-mark/></ornaments>');
        const tc = [n.bow === 'up' ? '<up-bow/>' : n.bow === 'down' ? '<down-bow/>' : '', n.fing ? `<fingering>${n.fing}</fingering>` : '',
          n.str ? `<string>${'EADG'.indexOf(n.str) + 1}</string>` : ''].join('');
        if (tc) nt.push(`<technical>${tc}</technical>`);
        const ar = (n.accent ? '<accent/>' : '') + (n.stacc ? '<staccato/>' : '');
        if (ar) nt.push(`<articulations>${ar}</articulations>`);
        if (nt.length) s += `<notations>${nt.join('')}</notations>`;
        out.push(s + '</note>');
        if (wedgeStop.has(i)) out.push(`      <direction placement="below"><direction-type><wedge type="stop" number="${wedgeStop.get(i)}"/></direction-type></direction>`);
      }
      // prawa kreska
      const endStop = a.volta && nextV !== a.volta;
      const last = mi === M - 1;
      if (a.repEnd || endStop || last || (mi + 1 < M && attr(mi + 1).keyChanged)) {
        const style = a.repEnd || last ? 'light-heavy' : endStop ? '' : 'light-light';
        out.push('      <barline location="right">' + (style ? `<bar-style>${style}</bar-style>` : '') +
          (endStop ? `<ending number="${a.volta}" type="${a.volta === 1 ? 'stop' : 'discontinue'}"/>` : '') +
          (a.repEnd ? '<repeat direction="backward"/>' : '') + '</barline>');
      }
      out.push('    </measure>');
    }
    out.push('  </part>');
  });
  out.push('</score-partwise>');
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------- import

export interface ImportResult { score: Score; warnings: string[] }

const FROM_TYPE: Record<string, Dur> = { whole: 32, half: 16, quarter: 8, eighth: 4, '16th': 2 };
const DYNS: Record<string, Dyn> = { ppp: 'pp', pp: 'pp', p: 'p', mp: 'mp', mf: 'mf', f: 'f', ff: 'ff', fff: 'ff' };
const LETTER_IDX: Record<string, number> = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };

// wszystkie wartości, które Smyczek potrafi zapisać, od najdłuższej
const VALUES: { ticks: number; dur: Dur; dot: boolean; tup: boolean }[] = [];
for (const dur of [32, 16, 8, 4, 2] as Dur[]) for (const dot of [false, true]) for (const tup of [false, true])
  VALUES.push({ ticks: dur * (dot ? 1.5 : 1) * (tup ? 2 / 3 : 1), dur, dot, tup });
VALUES.sort((a, b) => b.ticks - a.ticks);

/** Rozkład czasu (w trzydziestodwójkach) na wartości rytmiczne. Najpierw próbuje jednej wartości. */
export function splitTicks(ticks: number): { dur: Dur; dot: boolean; tup: boolean }[] {
  const exact = VALUES.find(v => Math.abs(v.ticks - ticks) < 0.01);
  if (exact) return [exact];
  const out: { dur: Dur; dot: boolean; tup: boolean }[] = [];
  let left = ticks;
  for (const v of VALUES.filter(v => !v.tup)) while (left >= v.ticks - 0.01) { out.push(v); left -= v.ticks; }
  return out;
}

const kids = (el: Element, name: string) => Array.from(el.children).filter(c => c.localName === name);
const kid = (el: Element | null | undefined, name: string) => (el ? Array.from(el.children).find(c => c.localName === name) ?? null : null);
const txt = (el: Element | null | undefined, name: string) => kid(el, name)?.textContent?.trim() ?? '';

interface Track { name: string; notes: Note[]; pendingDyn?: Dyn; pendingTech?: 'pizz' | 'arco'; pendingPos?: string;
  wedges: Map<string, { type: '<' | '>'; from: number }>; slurOpen: Map<string, number>; measureStart: number[] }

export function fromMusicXML(text: string): ImportResult {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('To nie jest poprawny plik MusicXML.');
  const root = doc.documentElement;
  if (root.localName === 'score-timewise') throw new Error('Ten wariant MusicXML (score-timewise) nie jest obsługiwany. Wyeksportuj plik ponownie jako zwykły MusicXML.');
  if (root.localName !== 'score-partwise') throw new Error('To nie jest plik MusicXML.');
  const warnings = new Set<string>();

  const title = txt(kid(root, 'work'), 'work-title') || txt(root, 'movement-title');
  const composer = Array.from(root.getElementsByTagName('creator')).find(c => c.getAttribute('type') === 'composer')?.textContent?.trim() ?? '';
  const names: Record<string, string> = {};
  for (const sp of Array.from(root.getElementsByTagName('score-part'))) names[sp.getAttribute('id') || ''] = txt(sp, 'part-name');

  const marks: Record<number, MeasureMark> = {};
  let key = 0, ts: [number, number] = [4, 4], tempo = 0;
  const tracks: Track[] = [];

  kids(root, 'part').forEach((part, pIndex) => {
    const measures = kids(part, 'measure');
    // liczba pięciolinii w części (np. fortepian = 2)
    let staves = 1;
    for (const s of Array.from(part.getElementsByTagName('staves'))) staves = Math.max(staves, +(s.textContent || 1));
    const baseName = names[part.getAttribute('id') || ''] || `Skrzypce ${pIndex + 1}`;
    const mine: Track[] = Array.from({ length: staves }, (_, k) => ({ name: staves > 1 ? `${baseName} ${k + 1}` : baseName, notes: [], wedges: new Map(), slurOpen: new Map(), measureStart: [] }));
    const mainVoice: (string | null)[] = mine.map(() => null);
    let divisions = 1, curTs: [number, number] = ts;
    let firstPart = pIndex === 0;

    measures.forEach((meas, mi) => {
      const filled = mine.map(() => 0);           // czas zapisany w tym takcie (trzydziestodwójki)
      mine.forEach(t => t.measureStart.push(t.notes.length));
      const implicit = meas.getAttribute('implicit') === 'yes' && mi === 0;
      for (const el of Array.from(meas.children)) {
        const tag = el.localName;
        if (tag === 'attributes') {
          const d = +txt(el, 'divisions'); if (d > 0) divisions = d;
          const k = kid(el, 'key');
          if (k && firstPart) {
            const f = Math.max(-6, Math.min(6, Math.round(+txt(k, 'fifths') || 0)));
            if (mi === 0) key = f; else (marks[mi] ??= {}).key = f;
            if (Math.abs(+txt(k, 'fifths')) > 6) warnings.add('Tonacje z więcej niż 6 znakami zamieniono na najbliższe obsługiwane.');
          }
          const t = kid(el, 'time');
          if (t) {
            const beats = +txt(t, 'beats'), bt = +txt(t, 'beat-type');
            curTs = [beats, bt];
            if (firstPart) {
              const v = normTs([beats, bt]);
              if (!v) warnings.add(`Metrum ${beats}/${bt} nie jest obsługiwane – takty mogą się przesunąć.`);
              else if (mi === 0) ts = v; else (marks[mi] ??= {}).ts = v;
            }
          }
          if (kid(el, 'clef') && kids(el, 'clef').some(c => txt(c, 'sign') && txt(c, 'sign') !== 'G')) warnings.add('Pięciolinie w innym kluczu niż wiolinowy pokazano w kluczu wiolinowym (wysokości dźwięków są zachowane).');
        } else if (tag === 'barline' && firstPart) {
          const rep = kid(el, 'repeat')?.getAttribute('direction');
          if (rep === 'forward') (marks[mi] ??= {}).repStart = true;
          if (rep === 'backward') (marks[mi] ??= {}).repEnd = true;
          const end = kid(el, 'ending');
          if (end) {
            const num = +(end.getAttribute('number') || '').split(/[ ,]/)[0];
            const type = end.getAttribute('type');
            if ((num === 1 || num === 2) && (type === 'start' || type === 'stop' || type === 'discontinue')) {
              if (type === 'start') (marks[mi] ??= {}).volta = num;
              else { // wypełnij od początku volty
                let s = mi; while (s > 0 && marks[s]?.volta !== num) s--;
                for (let k = s; k <= mi; k++) (marks[k] ??= {}).volta = num;
              }
            }
          }
        } else if (tag === 'direction') {
          const si = Math.max(0, Math.min(staves - 1, (+txt(el, 'staff') || 1) - 1)), tr = mine[si];
          for (const dt of kids(el, 'direction-type')) {
            const dyn = kid(dt, 'dynamics');
            if (dyn) for (const c of Array.from(dyn.children)) if (DYNS[c.localName]) tr.pendingDyn = DYNS[c.localName];
            const w = kid(dt, 'wedge');
            if (w) {
              // widełki trwają od nuty po „start” do ostatniej nuty przed „stop”
              const ty = w.getAttribute('type'), num = w.getAttribute('number') || '1', open = tr.wedges.get(num);
              if (ty === 'crescendo' || ty === 'diminuendo') tr.wedges.set(num, { type: ty === 'crescendo' ? '<' : '>', from: tr.notes.length });
              else if (ty === 'stop' && open) {
                const last = tr.notes.length - 1;
                for (let k = open.from; k < Math.max(last, open.from + 1) && k < tr.notes.length; k++) tr.notes[k].hp = open.type;
                tr.wedges.delete(num);
              }
            }
            const words = txt(dt, 'words') || kid(dt, 'words')?.textContent || '';
            if (/pizz/i.test(words)) tr.pendingTech = 'pizz';
            else if (/arco/i.test(words)) tr.pendingTech = 'arco';
            const pm = words.match(/\b(I|II|III|IV|V|VI|VII)\s*poz/);
            if (pm) tr.pendingPos = pm[1];
            const met = kid(dt, 'metronome');
            if (met && !tempo) {
              const unit = txt(met, 'beat-unit'), pm2 = +txt(met, 'per-minute');
              const f = ({ whole: 4, half: 2, quarter: 1, eighth: 0.5 } as Record<string, number>)[unit] ?? 1;
              if (pm2 > 0) tempo = pm2 * f * (kid(met, 'beat-unit-dot') ? 1.5 : 1);
            }
          }
          const snd = kid(el, 'sound')?.getAttribute('tempo');
          if (snd && !tempo) tempo = +snd;
        } else if (tag === 'sound') {
          const t = el.getAttribute('tempo'); if (t && !tempo) tempo = +t;
        } else if (tag === 'forward') {
          const si = Math.max(0, (+txt(el, 'staff') || 1) - 1), v = txt(el, 'voice') || '1';
          if (si < staves && mainVoice[si] === v) {
            const ticks = (+txt(el, 'duration') / divisions) * 8;
            for (const p of splitTicks(ticks)) mine[si].notes.push({ step: 6, dur: p.dur, acc: 0, rest: true, ...(p.dot ? { dot: true } : {}), ...(p.tup ? { tup: true } : {}) });
            filled[si] += ticks;
          }
        } else if (tag === 'note') {
          if (kid(el, 'grace') || kid(el, 'cue')) { if (kid(el, 'grace')) warnings.add('Pominięto przednutki.'); continue; }
          const si = Math.max(0, Math.min(staves - 1, (+txt(el, 'staff') || 1) - 1)), tr = mine[si];
          const v = txt(el, 'voice') || '1';
          mainVoice[si] ??= v;
          if (v !== mainVoice[si]) { warnings.add('Zaimportowano tylko pierwszy głos każdej pięciolinii.'); continue; }
          if (kid(el, 'chord')) { warnings.add('Z akordów i dwudźwięków zostawiono tylko pierwszy zapisany dźwięk.'); continue; }
          addNote(el, tr, divisions, warnings, filled, si);
        }
      }
      // uzupełnij niepełne takty pauzami, żeby kreski taktowe się zgadzały
      const len = curTs[0] * 32 / curTs[1];
      mine.forEach((tr, si) => {
        const missing = len - filled[si];
        if (missing > 0.01) {
          const rests = splitTicks(missing).map(p => ({ step: 6, dur: p.dur, acc: 0, rest: true, ...(p.dot ? { dot: true } : {}), ...(p.tup ? { tup: true } : {}) } as Note));
          if (implicit) tr.notes.splice(tr.measureStart[mi], 0, ...rests);   // przedtakt – pauzy na początku
          else tr.notes.push(...rests);
          if (!implicit && filled[si] > 0) warnings.add('Niepełne takty uzupełniono pauzami.');
        }
        if (filled[si] > len + 0.01) warnings.add('Niektóre takty są dłuższe niż metrum.');
      });
    });
    firstPart = false;
    tracks.push(...mine);
  });

  if (!tracks.length) throw new Error('Plik nie zawiera żadnych nut.');
  if (tracks.length > MAX_PARTS) warnings.add(`Smyczek pokazuje najwyżej ${MAX_PARTS} pięciolinie – pozostałe pominięto.`);
  const score = normalize({
    version: 2, title, composer, tempo: tempo ? Math.round(tempo) : 90, ts, key,
    parts: tracks.slice(0, MAX_PARTS).map(t => ({ name: t.name, notes: t.notes })), marks,
  });
  if (!score) throw new Error('Nie udało się odczytać nut.');
  return { score, warnings: [...warnings] };
}

function addNote(el: Element, tr: Track, divisions: number, warnings: Set<string>, filled: number[], si: number) {
  const rest = !!kid(el, 'rest');
  const durEl = txt(el, 'duration');
  let ticks = durEl ? (+durEl / divisions) * 8 : 0;
  const type = txt(el, 'type'), tm = kid(el, 'time-modification');
  const tup = !!tm && txt(tm, 'actual-notes') === '3' && txt(tm, 'normal-notes') === '2';
  if (!ticks && FROM_TYPE[type]) ticks = FROM_TYPE[type] * (kids(el, 'dot').length ? 1.5 : 1) * (tup ? 2 / 3 : 1);
  if (tm && !tup) warnings.add('Grupy niemiarowe inne niż triole zamieniono na zwykłe wartości.');
  if (!ticks) return;
  filled[si] += ticks;

  let step = 6, acc = 0;
  if (!rest) {
    const p = kid(el, 'pitch');
    const letter = LETTER_IDX[txt(p, 'step').toUpperCase()] ?? 0;
    step = letter + 7 * ((+txt(p, 'octave') || 4) - 4);
    const alter = Math.round(+txt(p, 'alter') || 0);
    if (Math.abs(alter) > 1) warnings.add('Podwójne krzyżyki i bemole zamieniono na pojedyncze.');
    acc = Math.max(-1, Math.min(1, alter));
  }
  const parts = splitTicks(ticks);
  if (!parts.length) { warnings.add('Pominięto bardzo krótkie wartości (trzydziestodwójki i krótsze).'); return; }
  if (type && FROM_TYPE[type] === undefined && type !== 'breve') warnings.add('Trzydziestodwójki i krótsze wartości połączono z sąsiednimi.');
  const first = tr.notes.length;
  parts.forEach((p, k) => {
    const n: Note = { step, dur: p.dur, acc, ...(rest ? { rest: true } : {}) };
    if (p.dot) n.dot = true;
    if (p.tup) n.tup = true;
    if (!rest && k < parts.length - 1) n.slur = true;      // rozbita nuta = nuty połączone łukiem wiązania
    tr.notes.push(normNote(n)!);
  });
  const n = tr.notes[first], lastN = tr.notes[tr.notes.length - 1];
  if (tr.pendingDyn) { n.dyn = tr.pendingDyn; tr.pendingDyn = undefined; }
  if (tr.pendingTech) { n.tech = tr.pendingTech; tr.pendingTech = undefined; }
  if (tr.pendingPos) { n.pos = tr.pendingPos; tr.pendingPos = undefined; }
  if (rest) return;
  for (const t of kids(el, 'tie')) if (t.getAttribute('type') === 'start') lastN.slur = true;
  const nots = kid(el, 'notations');
  if (!nots) return;
  for (const s of kids(nots, 'slur')) {
    const num = s.getAttribute('number') || '1', ty = s.getAttribute('type');
    if (ty === 'start') tr.slurOpen.set(num, first);
    else if (ty === 'stop' && tr.slurOpen.has(num)) {
      for (let k = tr.slurOpen.get(num)!; k < first; k++) tr.notes[k].slur = true;
      tr.slurOpen.delete(num);
    }
  }
  for (const t of kids(nots, 'tied')) if (t.getAttribute('type') === 'start') lastN.slur = true;
  const art = kid(nots, 'articulations');
  if (art) {
    if (kid(art, 'staccato') || kid(art, 'staccatissimo') || kid(art, 'spiccato')) n.stacc = true;
    if (kid(art, 'accent') || kid(art, 'strong-accent')) n.accent = true;
  }
  const orn = kid(nots, 'ornaments');
  if (orn && kid(orn, 'trill-mark')) n.orn = 'tr';
  const tech = kid(nots, 'technical');
  if (tech) {
    if (kid(tech, 'up-bow')) n.bow = 'up';
    if (kid(tech, 'down-bow')) n.bow = 'down';
    const f = txt(tech, 'fingering'); if (/^[0-4]$/.test(f)) n.fing = f;
    const s = +txt(tech, 'string'); if (s >= 1 && s <= 4) n.str = (['E', 'A', 'D', 'G'] as const)[s - 1];
  }
}

/** Plik .mxl to ZIP z plikiem MusicXML w środku. */
export async function readMusicFile(name: string, data: ArrayBuffer): Promise<ImportResult> {
  const bytes = new Uint8Array(data);
  if (/\.mxl$/i.test(name) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    const { unzip } = await import('./zip');
    const files = await unzip(bytes);
    const container = files.get('META-INF/container.xml');
    let path = container ? new TextDecoder().decode(container).match(/full-path="([^"]+)"/)?.[1] : undefined;
    if (!path || !files.has(path)) path = [...files.keys()].find(k => !k.startsWith('META-INF') && /\.(xml|musicxml)$/i.test(k));
    if (!path) throw new Error('W pliku .mxl nie ma nut w formacie MusicXML.');
    return fromMusicXML(new TextDecoder().decode(files.get(path)!));
  }
  return fromMusicXML(new TextDecoder().decode(bytes));
}

