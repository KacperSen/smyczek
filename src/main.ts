// Smyczek – edytor nut na skrzypce. Ten plik łączy model, rysowanie i dźwięk z interfejsem.
import './styles.css';
import { audio, click, output, voice } from './audio/synth';
import { sequence } from './audio/sequence';
import { buildMidi } from './io/midi';
import { readMusicFile, toMusicXML } from './io/musicxml';
import { scoreToPNG } from './io/png';
import { decodeHash, encodeHash } from './io/share';
import { DURS, DUR_NAME, EPS, INTERVALS, KEYS, MAX_PARTS, MAX_STEP, MIN_STEP, TIME_SIGS, keyLabel } from './model/constants';
import { setKeyFrom, setTsFrom, toggleMark, transposeNotes, transposeScore } from './model/edit';
import { clamp, computeMeasures, fingering, isTie, keyAcc, measureAttrs, measureCount, midiName, midiOf, mod7, pitchName, playOrder, sameTs, ticksOf } from './model/music';
import { demo, emptyScore, normNote, normalize, serialize } from './model/normalize';
import type { Dur, Note, Score, TimeSig } from './model/types';
import { HS, STAFF_TOP, SYS_H, headSVG, ledgerSVG, yOf } from './render/glyphs';
import { renderScore, type RenderResult } from './render/score';
import { setupTools } from './tools/tuner';
import { LIMITS, evaluate, ranges, summarize, type Expected, type NoteResult } from './practice/analyze';
import { listen, type Listener } from './practice/mic';
import { Follower, summarizeWait, type WaitNote } from './practice/wait';

const STORE = 'smyczek-v1';
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const nut = (n: number) => `${n} ${n === 1 ? 'nutę' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'nuty' : 'nut'}`;

// ---------- stan ----------
function load(): Score | null { try { return normalize(JSON.parse(localStorage.getItem(STORE) || 'null')); } catch { return null; } }
let score: Score = load() || demo();
let ap = 0;                                  // edytowana pięciolinia
const notes = () => score.parts[ap].notes;
const VIEW = 'smyczek-widok';
const view = { names: false, fing: true, density: 1 };
try { Object.assign(view, JSON.parse(localStorage.getItem(VIEW) || '{}')); } catch { /* brak */ }
const saveView = () => { try { localStorage.setItem(VIEW, JSON.stringify(view)); } catch { /* pełna pamięć */ } };
const cur: { dur: Dur; dot: boolean; tup: boolean } = { dur: 8, dot: false, tup: false };
const opts = { speed: 1, loop: false, metro: false, count: false };
let sel = -1, anchor = -1, selExplicit = false, rangeMode = false, clip: Note[] | null = null;
let undoStack: string[] = [], R: RenderResult | null = null, flash: { msg: string; until: number } | null = null;
let playing: { timers: number[]; out: GainNode } | null = null;

const save = () => { try { localStorage.setItem(STORE, JSON.stringify(serialize(score))); } catch { /* pełna pamięć */ } };
const snapshot = () => JSON.stringify({ s: serialize(score), ap });
function commit() { undoStack.push(snapshot()); if (undoStack.length > 300) undoStack.shift(); }
function undo() {
  const last = undoStack.pop(); if (!last) return;
  stop();
  const o = JSON.parse(last);
  score = normalize(o.s)!; ap = Math.min(o.ap || 0, score.parts.length - 1);
  syncInputs(); changed();
}
function changed() { save(); if (!learning) marks.clear(); render(); }
function setFlash(msg: string, ms = 4500) { flash = { msg, until: Date.now() + ms }; updateStatus(); setTimeout(updateStatus, ms + 50); }
function replaceScore(s: Score, msg: string, ms = 4500) {
  stop(); commit(); score = s; ap = 0; sel = anchor = -1; syncInputs(); changed(); setFlash(msg, ms);
}

// zaznaczenie (w bieżącej pięciolinii)
const range = (): [number, number] | null => { if (sel < 0) return null; const a = anchor < 0 ? sel : anchor; return [Math.min(a, sel), Math.max(a, sel)]; };
const isMulti = () => { const r = range(); return !!r && r[1] > r[0]; };
const targets = () => { const r = range(); const a: number[] = []; if (r) for (let i = r[0]; i <= r[1]; i++) a.push(i); return a; };
const inSel = (i: number) => { const r = range(); return !!r && i >= r[0] && i <= r[1]; };

// analiza bieżącej pięciolinii
const analysis = () => computeMeasures(score, notes());
const attrs = () => measureAttrs(score);
const keyOfNote = (i: number) => attrs()(analysis().info[i]?.m ?? 0).key;
/** Takt, do którego trafi nuta wstawiona na pozycji `at`. */
function measureAtInsert(at: number): number {
  const t = notes().slice(0, at).reduce((a, n) => a + ticksOf(n), 0);
  const attr = attrs(); let m = 0, acc = 0;
  while (acc + attr(m).len <= t + EPS) { acc += attr(m).len; m++; }
  return m;
}

// ---------- rysowanie ----------
const svg = $('#score') as unknown as SVGSVGElement;
let printWidth = 0;   // >0: układ do druku o stałej szerokości
function render() {
  if (sel >= notes().length) sel = notes().length - 1;
  if (anchor >= notes().length) anchor = notes().length - 1;
  if (sel < 0) anchor = -1;
  const W = printWidth || svg.clientWidth || (svg.parentNode as HTMLElement).clientWidth;
  R = renderScore(score, { width: W, active: ap, inSel: (_p, i) => inSel(i), names: view.names, fing: view.fing, density: view.density, compact: printWidth > 0 });
  svg.setAttribute('viewBox', `0 0 ${R.width} ${R.height}`);
  svg.setAttribute('width', String(R.width));
  svg.setAttribute('height', String(R.height));
  svg.innerHTML = R.svg;
  fitClefs();
  drawMarks();
  updateUI();
}
function fitClefs() {
  svg.querySelectorAll<SVGTextElement>('.clef').forEach(el => {
    let b: DOMRect; try { b = el.getBBox(); } catch { return; }
    if (!b.height) return;
    const s = 86 / b.height;
    el.setAttribute('transform', `translate(${el.dataset.x} ${el.dataset.y}) scale(${s}) translate(${-b.x} ${-b.y})`);
  });
}

// ---------- interfejs ----------
function durIcon(t: number) {
  const hollow = t >= 16;
  let g = `<ellipse cx="9" cy="24" rx="5.6" ry="3.9" transform="rotate(-20 9 24)" ${hollow ? 'fill="none" stroke="currentColor" stroke-width="1.6"' : 'fill="currentColor"'}/>`;
  if (t < 32) g += `<line x1="14.2" y1="23" x2="14.2" y2="4" stroke="currentColor" stroke-width="1.4"/>`;
  for (let k = 0; k < (t === 4 ? 1 : t === 2 ? 2 : 0); k++) {
    const o = 4 + k * 6;
    g += `<path d="M14.2,${o} C15,${o + 5} 22,${o + 8} 20,${o + 15} C20.5,${o + 9} 17,${o + 8} 14.2,${o + 7} Z" fill="currentColor"/>`;
  }
  return `<svg width="22" height="30" viewBox="0 0 24 30">${g}</svg>`;
}
const durBox = $('#durs');
DURS.forEach(d => {
  const b = document.createElement('button');
  b.className = 'btn'; b.dataset.t = String(d.t); b.title = `${d.n} (${d.k})`;
  b.innerHTML = durIcon(d.t);
  b.onclick = () => setDur(d.t);
  durBox.appendChild(b);
});
const keyOptions = KEYS.map(([v]) => `<option value="${v}">${keyLabel(v)}</option>`).join('');
const tsOptions = TIME_SIGS.map(t => `<option value="${t.join('/')}">${t.join('/')}</option>`).join('');
$('#key').innerHTML = keyOptions; $('#mKey').innerHTML = keyOptions;
$('#ts').innerHTML = tsOptions; $('#mTs').innerHTML = tsOptions;
$('#trInt').innerHTML = INTERVALS.map(([n, , s], i) => `<option value="${i}">${n} (${s} półt.)</option>`).join('');
$<HTMLSelectElement>('#trInt').value = '1';

function selMeasures(): [number, number] | null {
  const r = range(); if (!r) return null;
  const { info } = analysis();
  return [info[r[0]].m, info[r[1]].m];
}

function updateUI() {
  const ns = notes(), sn = ns[sel], multi = isMulti(), T = targets();
  const anyNote = T.some(i => !ns[i].rest);
  const showDur = sn && selExplicit ? sn.dur : cur.dur;
  const showDot = sn && selExplicit ? sn.dot : cur.dot;
  const showTup = sn && selExplicit ? sn.tup : cur.tup;
  durBox.querySelectorAll<HTMLElement>('.btn').forEach(b => b.classList.toggle('on', +b.dataset.t! === showDur));
  $('#dotBtn').classList.toggle('on', !!showDot);
  $('#tupBtn').classList.toggle('on', !!showTup);
  const snKey = sn ? keyOfNote(sel) : 0;
  document.querySelectorAll<HTMLButtonElement>('[data-acc]').forEach(b => {
    b.disabled = !anyNote;
    b.classList.toggle('on', !!sn && !sn.rest && !multi && (sn.acc || 0) === +b.dataset.acc! && (sn.acc || 0) !== keyAcc(mod7(sn.step), snKey));
  });
  const all = (p: keyof Note, v: unknown = true) => T.length > 0 && T.filter(i => !ns[i].rest).every(i => ns[i][p] === v) && anyNote;
  const tog = (id: string, on: unknown, enabled: unknown) => { const b = $<HTMLButtonElement>(id); b.disabled = !enabled; b.classList.toggle('on', !!enabled && !!on); };
  const runOn = (p: 'slur') => (multi ? T.slice(0, -1).every(i => ns[i][p]) : !!sn?.[p]);
  const runEnabled = !!sn && (multi || sel < ns.length - 1);
  tog('#slurBtn', runOn('slur'), runEnabled);
  tog('#crescBtn', multi ? T.slice(0, -1).every(i => ns[i].hp === '<') : sn?.hp === '<', runEnabled);
  tog('#dimBtn', multi ? T.slice(0, -1).every(i => ns[i].hp === '>') : sn?.hp === '>', runEnabled);
  tog('#staccBtn', all('stacc'), anyNote);
  tog('#accentBtn', all('accent'), anyNote);
  tog('#trillBtn', all('orn', 'tr'), anyNote);
  tog('#bowDownBtn', all('bow', 'down'), anyNote);
  tog('#bowUpBtn', all('bow', 'up'), anyNote);
  for (const id of ['#upBtn', '#downBtn']) $<HTMLButtonElement>(id).disabled = !anyNote;
  $<HTMLButtonElement>('#delBtn').disabled = !sn;
  $<HTMLButtonElement>('#copyBtn').disabled = !sn;
  $<HTMLButtonElement>('#pasteBtn').disabled = !clip;
  $('#rangeBtn').classList.toggle('on', rangeMode);
  const first = ns[T[0]];
  const setSel = (id: string, v: string | undefined, en: boolean) => { const s = $<HTMLSelectElement>(id); s.disabled = !en; s.value = en ? (v || '') : ''; };
  setSel('#dyn', first?.dyn, !!first);
  setSel('#tech', first?.tech, !!first);
  setSel('#fingSel', first?.fing, !!first && !first.rest);
  setSel('#strSel', first?.str, !!first && !first.rest);
  setSel('#posSel', first?.pos, !!first && !first.rest);
  const sm = sn ? selMeasures() : null, attr = attrs();
  tog('#repStartBtn', sm && attr(sm[0]).repStart, !!sm);
  tog('#repEndBtn', sm && attr(sm[1]).repEnd, !!sm);
  tog('#volta1Btn', sm && attr(sm[0]).volta === 1, !!sm);
  tog('#volta2Btn', sm && attr(sm[0]).volta === 2, !!sm);
  tog('#measBtn', sm && sm[0] > 0 && (attr(sm[0]).keyChanged || attr(sm[0]).tsChanged), !!sm && sm[0] > 0);
  $('#namesBtn').classList.toggle('on', view.names);
  $('#fingBtn').classList.toggle('on', view.fing);
  document.querySelectorAll<HTMLElement>('[data-dens]').forEach(b => b.classList.toggle('on', Number(b.dataset.dens) === view.density));
  $('#loopBtn').classList.toggle('on', opts.loop);
  $('#metroBtn').classList.toggle('on', opts.metro);
  $('#countBtn').classList.toggle('on', opts.count);
  $<HTMLButtonElement>('#undoBtn').disabled = !undoStack.length;
  $<HTMLButtonElement>('#partDelBtn').disabled = score.parts.length < 2;
  $<HTMLButtonElement>('#partUpBtn').disabled = ap === 0;
  $<HTMLButtonElement>('#partAddBtn').disabled = score.parts.length >= MAX_PARTS;
  $('#playBtn').textContent = playing ? '■ Stop' : '▶ Graj';
  const multiPart = score.parts.length > 1;
  $('#info').textContent = `${multiPart ? `${score.parts[ap].name}: ` : ''}${ns.length} nut · ${ns.length ? measureCount(score) : 0} taktów`;
  updateStatus();
}
function updateStatus() {
  if (flash && Date.now() < flash.until) { setStatus(flash.msg); return; }
  flash = null;
  const sn = notes()[sel];
  if (isMulti()) setStatus(`Zaznaczono <b>${nut(targets().length)}</b> — łuk, widełki, artykulacja, transpozycja i kopiowanie działają na całym zakresie.`);
  else setStatus(sn ? describe(sn) : (rangeMode ? 'Tryb zakresu: stuknij pierwszą, a potem ostatnią nutę.' : 'Kliknij na pięciolinii, aby dodać nutę.'));
}
function describe(n: Note) {
  const d = DUR_NAME[n.dur] + (n.dot ? ' z kropką' : '') + (n.tup ? ' (triola)' : '');
  const extra: string[] = [];
  if (n.slur) extra.push(isTie(notes(), sel) ? 'łuk wiązania' : 'łuk');
  if (n.hp) extra.push(n.hp === '<' ? 'crescendo' : 'diminuendo');
  if (n.stacc) extra.push('staccato');
  if (n.accent) extra.push('akcent');
  if (n.orn) extra.push('tryl');
  if (n.bow) extra.push(n.bow === 'down' ? 'smyczek w dół' : 'smyczek w górę');
  if (n.tech) extra.push(n.tech === 'pizz' ? 'pizzicato' : 'arco');
  if (n.pos) extra.push(`${n.pos} pozycja`);
  if (n.dyn) extra.push(`<i>${n.dyn}</i>`);
  const tail = extra.length ? ' · ' + extra.join(', ') : '';
  const { info } = analysis(), m = info[sel]?.m ?? 0;
  const where = ` · takt ${m + 1}`;
  if (n.rest) return `Pauza · ${d}${where}${tail}`;
  const eff = info[sel]?.eff ?? 0;
  const f = fingering(midiOf(n.step, eff));
  let s = `<b>${pitchName(n.step, eff)}</b> · ${d}${where}`;
  const fs = n.str || f?.s, ff = n.fing || f?.f;
  if (!f && !n.fing) s += ' · poza skalą skrzypiec';
  else s += ` · struna ${fs}, ` + (ff === '0' ? 'pusta' : ff === '↑' ? 'wyższa pozycja' : `palec ${ff}`) + (n.fing ? ' (ręcznie)' : '');
  return s + tail;
}
const setStatus = (html: string) => { $('#status').innerHTML = html; };
function syncInputs() {
  $<HTMLInputElement>('#title').value = score.title || '';
  $<HTMLInputElement>('#composer').value = score.composer || '';
  $<HTMLSelectElement>('#ts').value = score.ts.join('/');
  $<HTMLInputElement>('#tempo').value = String(score.tempo);
  $<HTMLSelectElement>('#key').value = String(score.key);
}

// ---------- edycja ----------
function select(i: number, explicit = false, extend = false) {
  if (extend && sel >= 0 && i >= 0) { if (anchor < 0) anchor = sel; sel = i; }
  else { sel = i; anchor = i; }
  selExplicit = !!explicit; render();
}
function setPart(p: number) {
  if (p === ap || p < 0 || p >= score.parts.length) return;
  ap = p; sel = anchor = -1; rangeMode = false; render();
}
function insertNotes(at: number, list: Note[], preview1 = true) {
  commit();
  notes().splice(at, 0, ...list);
  anchor = at; sel = at + list.length - 1;
  if (list.length === 1) anchor = sel;
  selExplicit = list.length > 1;
  changed();
  if (preview1 && list.length === 1 && !list[0].rest) preview(sel);
}
const insertAfterSel = (make: (at: number) => Note) => { const r = range(); const at = r ? r[1] + 1 : notes().length; insertNotes(at, [make(at)]); };
function newNote(step: number, at: number, rest = false): Note {
  const n: Note = { step, dur: cur.dur, acc: rest ? 0 : keyAcc(mod7(step), attrs()(measureAtInsert(at)).key) };
  if (cur.dot) n.dot = true; if (cur.tup) n.tup = true; if (rest) { n.rest = true; n.step = 6; }
  return n;
}
function apply(fn: () => void) { commit(); fn(); changed(); }
function setDur(t: Dur) {
  cur.dur = t;
  if (sel >= 0 && selExplicit && targets().some(i => notes()[i].dur !== t)) apply(() => targets().forEach(i => { notes()[i].dur = t; }));
  else render();
}
function toggleMod(p: 'dot' | 'tup') {
  if (sel >= 0 && selExplicit) {
    const v = !notes()[sel][p];
    apply(() => targets().forEach(i => { if (v) notes()[i][p] = true; else delete notes()[i][p]; }));
    cur[p] = v;
  } else { cur[p] = !cur[p]; render(); }
}
function setAcc(a: number) {
  const T = targets().filter(i => !notes()[i].rest);
  if (!T.length) return;
  const { info } = analysis(), attr = attrs();
  apply(() => T.forEach(i => {
    const n = notes()[i], def = keyAcc(mod7(n.step), attr(info[i].m).key);
    n.acc = T.length === 1 && (n.acc || 0) === a && a !== def ? def : a;
  }));
  if (T.length === 1) preview(T[0]);
}
type Flag = 'stacc' | 'accent' | 'orn' | 'bow';
function toggleFlag(p: Flag, v: string | boolean = true) {
  const T = targets().filter(i => !notes()[i].rest);
  if (!T.length) return;
  const ns = notes() as any[];
  const allOn = T.every(i => ns[i][p] === v);
  apply(() => T.forEach(i => { if (allOn) delete ns[i][p]; else ns[i][p] = v; }));
}
// łuki i widełki: od nuty do następnej albo przez cały zakres
function toggleRun(p: 'slur' | 'hp', v: string | boolean = true) {
  const ns = notes() as any[];
  let T = targets();
  if (!T.length) return;
  if (T.length === 1) { if (sel >= ns.length - 1) return; T = [sel, sel + 1]; }
  const body = T.slice(0, -1);
  const allOn = body.every(i => ns[i][p] === v);
  apply(() => {
    body.forEach(i => { if (allOn) delete ns[i][p]; else ns[i][p] = v; });
    const end = T[T.length - 1]; if (!allOn && ns[end][p] === v) delete ns[end][p];
  });
}
function setFirst(p: 'dyn' | 'tech' | 'fing' | 'str' | 'pos', v: string) {
  const T = targets(); if (!T.length) return;
  apply(() => { const n = notes()[T[0]] as any; if (v) n[p] = v; else delete n[p]; });
}
function moveStep(d: number) {
  const T = targets().filter(i => !notes()[i].rest);
  if (!T.length) return;
  if (T.every(i => clamp(notes()[i].step + d, MIN_STEP, MAX_STEP) === notes()[i].step)) return;
  const { info } = analysis(), attr = attrs();
  apply(() => T.forEach(i => { const n = notes()[i]; n.step = clamp(n.step + d, MIN_STEP, MAX_STEP); n.acc = keyAcc(mod7(n.step), attr(info[i].m).key); }));
  if (T.length === 1) preview(T[0]);
}
function remove() {
  const r = range(); if (!r) return;
  apply(() => {
    notes().splice(r[0], r[1] - r[0] + 1);
    sel = anchor = Math.min(r[0], notes().length) - 1;
    if (sel < 0 && notes().length) sel = anchor = 0;
    selExplicit = true;
  });
}
function copy(cut = false) {
  const T = targets(); if (!T.length) return;
  clip = T.map(i => normNote(notes()[i])!);
  if (cut) remove(); else updateUI();
  setFlash(`${cut ? 'Wycięto' : 'Skopiowano'} ${nut(clip.length)}.`);
}
function paste() {
  if (!clip) return;
  const r = range();
  insertNotes(r ? r[1] + 1 : notes().length, clip.map(n => normNote(n)!), false);
  setFlash(`Wklejono ${nut(clip.length)}.`);
}
function toggleMeasure(kind: 'repStart' | 'repEnd' | 1 | 2) {
  const sm = selMeasures(); if (!sm) return;
  apply(() => toggleMark(score, sm[0], sm[1], kind));
}
function transpose(steps: number, semis: number, all: boolean) {
  const idx = all ? null : targets();
  if (idx && !idx.length) return;
  apply(() => {
    if (all) transposeScore(score, steps, semis);
    else transposeNotes(notes(), idx!, analysis().info.map(x => x.eff), steps, semis);
  });
  syncInputs();
  const low = score.parts.some(p => { const { info } = computeMeasures(score, p.notes); return p.notes.some((n, i) => !n.rest && midiOf(n.step, info[i].eff) < 55); });
  setFlash(low ? 'Przetransponowano — uwaga: niektóre dźwięki są niżej niż pusta struna G.' : 'Przetransponowano.');
}
function nearestStep(letter: number) {
  let ref = 4;
  for (let i = sel >= 0 ? sel : notes().length - 1; i >= 0; i--) if (!notes()[i].rest) { ref = notes()[i].step; break; }
  let best: number | null = null;
  for (let s = MIN_STEP; s <= MAX_STEP; s++) if (mod7(s) === letter && (best === null || Math.abs(s - ref) < Math.abs(best - ref))) best = s;
  return best!;
}
function selectAll() { if (!notes().length) return; anchor = 0; sel = notes().length - 1; selExplicit = true; render(); }

// pięciolinie
function addPart() {
  if (score.parts.length >= MAX_PARTS) return;
  apply(() => {
    if (score.parts.length === 1 && score.parts[0].name === 'Skrzypce') score.parts[0].name = 'Skrzypce 1';
    score.parts.push({ name: `Skrzypce ${score.parts.length + 1}`, notes: [] });
    ap = score.parts.length - 1; sel = anchor = -1;
  });
  setFlash('Dodano pięciolinię — klikaj na niej, aby pisać drugi głos. Kliknij inną pięciolinię (albo jej nazwę), by do niej wrócić.', 7000);
}
function removePart() {
  if (score.parts.length < 2) return;
  const name = score.parts[ap].name;
  apply(() => { score.parts.splice(ap, 1); ap = Math.max(0, ap - 1); sel = anchor = -1; });
  setFlash(`Usunięto pięciolinię „${name}”. Przywrócisz ją przyciskiem ↶ (⌘Z).`, 6000);
}
function renamePart() {
  const v = prompt('Nazwa pięciolinii (np. Skrzypce 1, Vln. II):', score.parts[ap].name);
  if (v === null || !v.trim()) return;
  apply(() => { score.parts[ap].name = v.trim().slice(0, 40); });
}
function movePartUp() {
  if (ap === 0) return;
  apply(() => { const [p] = score.parts.splice(ap, 1); score.parts.splice(ap - 1, 0, p); ap--; });
}

// ---------- mysz / dotyk ----------
function locate(e: MouseEvent) {
  if (!R) return null;
  const r = svg.getBoundingClientRect();
  const vb = svg.viewBox.baseVal, k = vb.width / r.width;
  const x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
  const si = Math.floor(y / R.sysH);
  if (si < 0 || si >= R.systems.length) return null;
  const p = Math.floor((y - si * R.sysH) / SYS_H);
  if (p < 0 || p >= score.parts.length) return null;
  const ly = y - si * R.sysH - p * SYS_H;
  if (ly < 8 || ly > STAFF_TOP + 48 + 34) return null;
  const step = clamp(Math.round(10 - (ly - STAFF_TOP) / HS), MIN_STEP, MAX_STEP);
  return { x, si, p, step, sys: R.systems[si] };
}
svg.addEventListener('mousemove', e => {
  if (learning) return;
  const ghost = svg.querySelector('#ghost'); if (!ghost) return;
  if ((e.target as Element).closest('.nt, .pname')) { ghost.innerHTML = ''; return; }
  const p = locate(e);
  if (!p || p.x < p.sys.minX) { ghost.innerHTML = ''; return; }
  const oy = p.sys.staves[p.p].oy;
  ghost.innerHTML = ledgerSVG(p.x, p.step, oy) + headSVG(p.x, oy + yOf(p.step), cur.dur);
  if (!flash) {
    const where = score.parts.length > 1 ? ` · ${score.parts[p.p].name}` : '';
    setStatus(`Dodaj: <b>${pitchName(p.step, keyAcc(mod7(p.step), attrs()(p.sys.first).key))}</b> · ${DUR_NAME[cur.dur]}${cur.dot ? ' z kropką' : ''}${cur.tup ? ' (triola)' : ''}${where}`);
  }
});
svg.addEventListener('mouseleave', () => { const g = svg.querySelector('#ghost'); if (g) g.innerHTML = ''; updateStatus(); });
svg.addEventListener('click', e => {
  if (learning) return;
  const target = e.target as Element;
  const pn = target.closest<SVGElement>('.pname');
  if (pn) { setPart(+pn.dataset.part!); return; }
  const nt = target.closest<SVGElement>('.nt');
  if (nt) {
    const p = +nt.dataset.p!, i = +nt.dataset.i!;
    if (p !== ap) { ap = p; sel = anchor = -1; }
    const ext = e.shiftKey || rangeMode;
    select(i, true, ext);
    if (rangeMode && isMulti()) { rangeMode = false; updateUI(); }
    if (!notes()[i].rest && !isMulti()) preview(i);
    return;
  }
  const p = locate(e);
  if (!p || p.x < p.sys.minX) { if (sel >= 0) select(-1); return; }
  if (p.p !== ap) { ap = p.p; sel = anchor = -1; }
  const heads = p.sys.staves[p.p].heads;
  let at = notes().length;
  const after = heads.find(h => h.x > p.x);
  if (after) at = after.i;
  else if (heads.length) at = heads[heads.length - 1].i + 1;
  else {
    // pusta linia tej pięciolinii: wstaw za ostatnią nutą wcześniejszych taktów
    const { info } = analysis();
    const before = info.map((f, i) => (f.m < p.sys.first ? i : -1)).filter(i => i >= 0);
    at = before.length ? before[before.length - 1] + 1 : 0;
  }
  insertNotes(at, [newNote(p.step, at)]);
});

// ---------- klawiatura ----------
document.addEventListener('keydown', e => {
  if ((e.target as Element).closest?.('input, select, textarea, dialog')) return;
  const k = e.key, mod = e.metaKey || e.ctrlKey;
  // w trybie nauki klawiatura tylko zatrzymuje
  if (learning) {
    if (k === ' ' || k === 'Escape') { e.preventDefault(); learnStop(); }
    else if (k === 'ArrowRight' && learning.wait) { e.preventDefault(); waitSkip(); }
    return;
  }
  if (mod) {
    const lk = k.toLowerCase();
    if (lk === 'z') { e.preventDefault(); undo(); }
    else if (lk === 'c') { e.preventDefault(); copy(); }
    else if (lk === 'x') { e.preventDefault(); copy(true); }
    else if (lk === 'v') { e.preventDefault(); paste(); }
    else if (lk === 'a') { e.preventDefault(); selectAll(); }
    return;
  }
  if (e.altKey) {
    if (k === 'ArrowDown') { e.preventDefault(); setPart(ap + 1); }
    if (k === 'ArrowUp') { e.preventDefault(); setPart(ap - 1); }
    return;
  }
  const letters: Record<string, number> = { c: 0, d: 1, e: 2, f: 3, g: 4, a: 5, h: 6, b: 6 };
  const lk = k.toLowerCase();
  if (lk in letters && k.length === 1) { const s = nearestStep(letters[lk]); insertAfterSel(at => newNote(s, at)); return; }
  const d = DURS.find(d => d.k === k);
  if (d) { setDur(d.t); return; }
  const N = notes().length;
  switch (k) {
    case 'r': case 'R': insertAfterSel(at => newNote(6, at, true)); break;
    case '.': toggleMod('dot'); break;
    case 't': case 'T': toggleMod('tup'); break;
    case '#': case '+': setAcc(1); break;
    case '-': setAcc(-1); break;
    case 'n': case 'N': case '=': setAcc(0); break;
    case 'l': case 'L': toggleRun('slur'); break;
    case '<': toggleRun('hp', '<'); break;
    case 's': case 'S': toggleFlag('stacc'); break;
    case '>': toggleFlag('accent'); break;
    case '~': toggleFlag('orn', 'tr'); break;
    case 'm': case 'M': toggleFlag('bow', 'down'); break;
    case 'v': case 'V': toggleFlag('bow', 'up'); break;
    case 'ArrowUp': e.preventDefault(); moveStep(e.shiftKey ? 7 : 1); break;
    case 'ArrowDown': e.preventDefault(); moveStep(e.shiftKey ? -7 : -1); break;
    case 'ArrowLeft': e.preventDefault(); if (N) select(sel < 0 ? N - 1 : Math.max(0, sel - 1), true, e.shiftKey); break;
    case 'ArrowRight': e.preventDefault(); if (N) select(Math.min(N - 1, sel + 1), true, e.shiftKey); break;
    case 'Backspace': case 'Delete': e.preventDefault(); remove(); break;
    case 'Escape': rangeMode = false; select(-1); break;
    case ' ': e.preventDefault(); togglePlay(); break;
  }
});

// ---------- dźwięk ----------
function preview(i: number) {
  if (playing) return;
  const n = notes()[i]; if (!n || n.rest) return;
  voice(midiOf(n.step, analysis().info[i]?.eff ?? 0), audio().currentTime + 0.01, 0.4, output(0.5));
}

/** Plan odtwarzania wszystkich pięciolinii: takty w kolejności z repetycjami, czasy wyrównane między głosami. */
function plan(measures: number[]) {
  const an = score.parts.map(p => computeMeasures(score, p.notes)), attr = attrs();
  const starts: number[] = []; let t = 0;
  for (const mi of measures) {
    starts.push(t);
    t += Math.max(attr(mi).len, ...an.map(a => a.ms[mi]?.ticks ?? 0));
  }
  const parts = score.parts.map((p, pi) => {
    const order: number[] = [], times: number[] = [];
    measures.forEach((mi, k) => {
      let off = 0;
      for (const i of an[pi].ms[mi]?.idx ?? []) { order.push(i); times.push(starts[k] + off); off += ticksOf(p.notes[i]); }
    });
    const keys = an[pi].info.map(f => attr(f.m).key);
    return { name: p.name, ...sequence(p.notes, an[pi].info, order, keys, times) };
  });
  return { parts, starts, total: t, measures };
}
function fullOrder() {
  const attr = attrs(), M = measureCount(score);
  return playOrder(Array.from({ length: M }, (_, m) => attr(m)));
}

const togglePlay = () => (learning ? learnStop() : playing ? stop() : play());
/** Takty do odtworzenia: zaznaczony zakres, od zaznaczonej nuty albo cały utwór (z repetycjami). */
function chooseMeasures(): { measures: number[]; label: string } {
  const sm = sel >= 0 ? selMeasures() : null;
  if (sm && isMulti()) return { measures: span(sm[0], sm[1]), label: sm[0] === sm[1] ? `takt ${sm[0] + 1}` : `takty ${sm[0] + 1}–${sm[1] + 1}` };
  const full = fullOrder();
  const start = sm && selExplicit ? Math.max(0, full.indexOf(sm[0])) : 0;
  return { measures: full.slice(start), label: start ? `od taktu ${full[start] + 1} do końca` : 'cały utwór' };
}
const span = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
function play() {
  if (learning || !score.parts.some(p => p.notes.length)) return;
  const { measures } = chooseMeasures();
  const P = plan(measures), attr = attrs();
  const a = audio(), out = output(0.55 / Math.sqrt(score.parts.length));
  const spt = 60 / (score.tempo * opts.speed) / 8;
  let t0 = a.currentTime + 0.1;
  if (opts.count) {
    const ts = attr(measures[0]).ts, beatT = 32 / ts[1];
    for (let b = 0; b < ts[0]; b++) click(t0 + b * beatT * spt, b === 0, out);
    t0 += ts[0] * beatT * spt;
  }
  for (const part of P.parts) for (const e of part.ev) voice(e.midi, t0 + e.t * spt, e.len * spt, out, e.vol, e);
  if (opts.metro) P.measures.forEach((mi, k) => {
    const ts = attr(mi).ts, beatT = 32 / ts[1];
    for (let b = 0; b < ts[0]; b++) click(t0 + (P.starts[k] + b * beatT) * spt, b === 0, out);
  });
  const now = a.currentTime, timers: number[] = [];
  P.parts.forEach((part, pi) => {
    for (const m of part.marks) timers.push(window.setTimeout(() => {
      svg.querySelectorAll(`.nt.playing[data-p="${pi}"]`).forEach(el => el.classList.remove('playing'));
      document.getElementById(`n${pi}-${m.i}`)?.classList.add('playing');
    }, (t0 + m.t * spt - now) * 1000));
  });
  timers.push(window.setTimeout(() => { const again = opts.loop; stop(); if (again) play(); }, (t0 + P.total * spt - now) * 1000 + 60));
  playing = { timers, out };
  updateUI();
}
function stop() {
  if (!playing) return;
  playing.timers.forEach(clearTimeout);
  const o = playing.out; playing = null;
  try { o.gain.setTargetAtTime(0, audio().currentTime, 0.02); } catch { /* już zamknięte */ }
  setTimeout(() => { try { o.disconnect(); } catch { /* j.w. */ } }, 200);
  svg.querySelectorAll('.nt.playing').forEach(el => el.classList.remove('playing'));
  updateUI();
}

// ---------- tryb nauki ----------
let learning: { L: Listener; timers: number[]; out: GainNode; target: number | null; prev: number | null; since: number; recent: number[]; wait?: { F: Follower; seen: number; mute: number; t0: number } } | null = null;
let lastData: object | null = null;
type LearnCfg = { mode: 'tempo' | 'wait'; measures: number[]; speed: number; metro: boolean; acc: boolean };
let lastLearn: LearnCfg | null = null;
const marks = new Map<number, NoteResult>();
let marksPart = 0;
const SVGNS = 'http://www.w3.org/2000/svg';

function drawMarks() { for (const r of marks.values()) drawMark(r); }
function drawMark(r: NoteResult) {
  const el = document.getElementById(`n${marksPart}-${r.i}`);
  if (!el) return;
  el.classList.remove('ev-good', 'ev-ok', 'ev-bad', 'ev-miss');
  el.classList.add('ev-' + r.grade);
  document.getElementById(`evl-${r.i}`)?.remove();
  const label = r.played !== null ? midiName(r.played).replace(/-?\d+$/, '')
    : r.cents !== null && Math.abs(r.cents) > LIMITS.cleanCents ? (r.cents > 0 ? '↑' : '↓') + Math.abs(r.cents) : '';
  const tips = r.grade === 'good' ? 'dobrze' : r.tips.join(', ') || (r.grade === 'ok' ? 'prawie' : '');
  let old = el.querySelector(':scope > title') as SVGTitleElement | null;
  if (!old) { old = document.createElementNS(SVGNS, 'title'); el.appendChild(old); }
  old.textContent = tips;
  if (!label) return;
  let top = Infinity, x = 0;
  for (const c of Array.from(el.children) as SVGGraphicsElement[]) {
    if (c.classList.contains('hit') || c.tagName === 'title') continue;
    try { const b = c.getBBox(); if (c.tagName === 'ellipse') x = b.x + b.width / 2; if (b.height) top = Math.min(top, b.y); } catch { return; }
  }
  if (!isFinite(top)) return;
  const t = document.createElementNS(SVGNS, 'text');
  t.id = `evl-${r.i}`; t.setAttribute('class', `evl ev-${r.grade}`);
  t.setAttribute('x', String(x)); t.setAttribute('y', String(top - 5));
  t.textContent = label;
  svg.appendChild(t);
}
/** Przewija stronę, gdy bieżąca nuta wychodzi poza ekran (z miejscem na stroik na dole). */
function followCursor(el: Element | null) {
  if (!el) return;
  const r = el.getBoundingClientRect(), bottom = innerHeight - 130;
  if (r.top < 70 || r.bottom > bottom) scrollBy({ top: r.top - innerHeight * 0.3, behavior: 'smooth' });
}
/** Stroik w trybie nauki: jaki dźwięk teraz słychać i jak daleko od bieżącej nuty. */
function tunerTick() {
  if (!learning) return;
  const f = learning.L.last, rec = learning.recent;
  if (f && f.midi !== null) { rec.push(f.midi); if (rec.length > 4) rec.shift(); }
  else if (rec.length) rec.shift();
  $('#ltTarget').textContent = learning.target === null ? 'pauza' : midiName(learning.target);
  const needle = $('#ltNeedle'), played = $('#ltPlayed'), cents = $('#ltCents');
  played.className = '';
  if (rec.length < 2) { played.textContent = '–'; cents.textContent = ''; needle.classList.remove('on'); return; }
  const m = [...rec].sort((x, y) => x - y)[rec.length >> 1];
  const dist = (t: number | null) => {
    let d = t === null ? Infinity : m - t;
    if (Math.abs(d - 12) < 0.5) d -= 12; else if (Math.abs(d + 12) < 0.5) d += 12;
    return d;
  };
  // tuż po przejściu kursora jeszcze trwa poprzednia nuta – porównujemy z nią
  const usePrev = Math.abs(dist(learning.target)) >= 0.5 && Math.abs(dist(learning.prev)) < 0.5 && performance.now() - learning.since < 400;
  const T = usePrev ? learning.prev : learning.target, d = dist(T);
  const onTarget = Math.abs(d) < 0.5;
  // poza celem: nazwa dźwięku w oktawie celu (algorytm czasem myli oktawy, skrzypek – praktycznie nigdy)
  const mm = T === null ? m : m - 12 * Math.round((m - T) / 12);
  const ref = onTarget ? T! : Math.round(mm), c = Math.round((onTarget ? d : mm - ref) * 100);
  played.textContent = midiName(ref);
  needle.classList.add('on');
  needle.style.left = `${50 + clamp(c, -50, 50)}%`;
  if (!onTarget) {
    played.className = T === null ? '' : 'bad';
    needle.style.background = T === null ? 'var(--ink)' : 'var(--danger)';
    cents.textContent = T === null ? '' : 'inny dźwięk';
    return;
  }
  const g = Math.abs(c) <= LIMITS.cleanCents ? 'good' : Math.abs(c) <= LIMITS.okCents ? 'ok' : 'bad';
  played.className = g;
  needle.style.background = g === 'good' ? 'var(--ok)' : g === 'ok' ? 'var(--warn)' : 'var(--danger)';
  cents.textContent = Math.abs(c) <= 3 ? 'czysto' : `${c > 0 ? '+' : '−'}${Math.abs(c)} ct`;
}
function clearMarks() { marks.clear(); render(); }

function openLearnDialog() {
  if (learning) return;
  const ns = notes();
  if (!ns.some(n => !n.rest)) { setFlash('Najpierw wpisz nuty, które chcesz zagrać.'); return; }
  const { label } = chooseMeasures();
  const who = score.parts.length > 1 ? ` Oceniana pięciolinia: <b>${esc(score.parts[ap].name)}</b>.` : '';
  $('#lnWhat').innerHTML = `Zagrasz: <b>${label}</b>.${who}${isMulti() || selExplicit ? '' : ' <small>(Zaznacz nuty, by ćwiczyć tylko fragment.)</small>'}`;
  $<HTMLSelectElement>('#lnSpeed').value = String(opts.speed);
  $('#lnAccRow').style.display = score.parts.length > 1 ? '' : 'none';
  if (lastLearn) $<HTMLInputElement>(`input[name=lnMode][value=${lastLearn.mode}]`).checked = true;
  syncLearnMode();
  $<HTMLDialogElement>('#learnDlg').returnValue = '';
  $<HTMLDialogElement>('#learnDlg').showModal();
}
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

async function openMic(): Promise<Listener | null> {
  try { return await listen(); }
  catch { setFlash('Brak dostępu do mikrofonu. Zezwól na mikrofon w przeglądarce (ikona przy adresie strony) i spróbuj ponownie.', 9000); return null; }
}
async function learnStart(cfg: LearnCfg) {
  stop();
  if (cfg.mode === 'wait') return waitStart(cfg);
  const L = await openMic(); if (!L) return;
  lastLearn = cfg; marks.clear(); marksPart = ap; render();
  const P = plan(cfg.measures), attr = attrs(), info = analysis().info;
  const a = audio(), out = output(0.5), spt = 60 / (score.tempo * cfg.speed) / 8;
  const me = P.parts[ap];
  const exp: Expected[] = me.ev.map(e => ({ i: e.i, t: e.t * spt, len: Math.max(e.len * spt, 0.06), midi: e.midi, measure: info[e.i].m }));
  // odliczanie: jeden takt; najpierw chwila ciszy na pomiar szumu tła
  const ts = attr(cfg.measures[0]).ts, beatT = 32 / ts[1];
  const t0 = a.currentTime + 0.6 + ts[0] * beatT * spt;
  for (let b = 0; b < ts[0]; b++) click(a.currentTime + 0.6 + b * beatT * spt, b === 0, out);
  L.begin(t0);
  if (cfg.metro) P.measures.forEach((mi, k) => {
    const m = attr(mi).ts, bt = 32 / m[1];
    for (let b = 0; b < m[0]; b++) click(t0 + (P.starts[k] + b * bt) * spt, b === 0, out);
  });
  if (cfg.acc) P.parts.forEach((part, pi) => { if (pi !== ap) for (const e of part.ev) voice(e.midi, t0 + e.t * spt, e.len * spt, out, e.vol * 0.7, e); });
  const now = a.currentTime, timers: number[] = [];
  const at = (t: number, fn: () => void) => timers.push(window.setTimeout(fn, (t - now) * 1000));
  const pNotes = notes();
  const midiAt = (i: number) => pNotes[i].rest ? null : midiOf(pNotes[i].step, info[i].eff);
  for (const m of me.marks) at(t0 + m.t * spt, () => {
    if (learning) { learning.prev = learning.target; learning.target = midiAt(m.i); learning.since = performance.now(); }
    svg.querySelectorAll('.nt.playing').forEach(el => el.classList.remove('playing'));
    const el = document.getElementById(`n${ap}-${m.i}`);
    el?.classList.add('playing');
    followCursor(el);
  });
  // ocena na bieżąco – chwilę po końcu każdej nuty
  exp.forEach((e, k) => at(t0 + e.t + e.len + 0.25, () => {
    const r = evaluate(exp.slice(0, k + 1), L.frames, L.latency)[k];
    marks.set(e.i, r); drawMark(r);
  }));
  at(t0 + P.total * spt + 0.5, () => learnFinish(exp));
  learning = { L, timers, out, target: me.marks.length ? midiAt(me.marks[0].i) : null, prev: null, since: 0, recent: [] };
  const tt = window.setInterval(tunerTick, 50); timers.push(tt);
  $('#lnTuner').hidden = false; tunerTick();
  followCursor(document.getElementById(`n${ap}-${me.marks[0]?.i}`));
  document.body.classList.add('learning');
  $('#learnBtn').textContent = '■ Stop';
  flash = { msg: 'Tryb nauki: po odliczeniu zacznij grać. Słucham… (Stop: spacja)', until: Infinity }; updateStatus();
  updateUI();
}
function learnStop(finished = false) {
  if (!learning) return;
  learning.timers.forEach(t => { clearTimeout(t); clearInterval(t); });
  learning.L.close();
  $('#lnTuner').hidden = true; $('#ltWait').hidden = true;
  const o = learning.out; learning = null;
  try { o.gain.setTargetAtTime(0, audio().currentTime, 0.02); } catch { /* zamknięte */ }
  setTimeout(() => { try { o.disconnect(); } catch { /* j.w. */ } }, 200);
  svg.querySelectorAll('.nt.playing').forEach(el => el.classList.remove('playing'));
  document.body.classList.remove('learning');
  $('#learnBtn').textContent = '🎻 Nauka';
  flash = null;
  if (!finished && marks.size) setFlash('Zatrzymano. Oceny zagranych nut zostają na pięciolinii (Narzędzia → Wyczyść oceny).', 6000);
  updateUI();
}
function learnFinish(exp: Expected[]) {
  if (!learning) return;
  const L = learning.L, res = evaluate(exp, L.frames, L.latency);
  const r3 = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;
  lastData = {
    app: 'Smyczek – dane pomiaru trybu nauki', date: new Date().toISOString(), title: score.title, tempo: score.tempo, speed: lastLearn?.speed,
    latency: r3(L.latency), userAgent: navigator.userAgent,
    expected: exp.map(e => ({ ...e, t: r3(e.t), len: r3(e.len) })),
    frames: L.frames.map(f => [r3(f.t), f.midi === null ? null : r3(f.midi, 2), r3(f.rms, 4)]),
    results: res,
  };
  learnStop(true);
  marks.clear(); for (const r of res) marks.set(r.i, r);   // przy repetycjach zostaje ostatnie podejście
  render();
  showResult(summarize(res));
}
function showResult(S: ReturnType<typeof summarize>) {
  const ms = Math.round(Math.abs(S.lag) * 1000);
  const lagTip = S.lag > 0.1 ? `<br>Wchodzisz średnio ${ms} ms za późno — graj równo z odliczaniem, czytając nuty trochę do przodu, zamiast czekać na kursor.`
    : S.lag < -0.1 ? `<br>Wchodzisz średnio ${ms} ms za wcześnie — nie spiesz się.` : '';
  resultDialog(S.score, [['Trafione dźwięki', S.notes, 'Ile nut zagrano właściwym dźwiękiem'], ['Intonacja', S.intonation, 'Jak czysto (w centach) brzmiały trafione nuty'], ['Rytm', S.rhythm, 'Jak dokładnie nuty zaczynały się w czasie']],
    S.counts, lagTip, S.weak, 'Do poćwiczenia (wolniej, 75% tempa):');
}
function resultDialog(score: number, bars: [string, number, string][], c: Record<'good' | 'ok' | 'bad' | 'miss', number>, extra: string, weak: number[], weakLabel: string) {
  $('#lrTitle').textContent = score >= 90 ? 'Świetnie!' : score >= 75 ? 'Dobrze!' : score >= 50 ? 'Nieźle — ćwicz dalej' : 'Początki bywają trudne';
  $('#lrScore').textContent = `${score}%`;
  $('#lrBars').innerHTML = bars.map(([name, v, hint]) => `<div class="lr-bar" title="${hint}"><span>${name}</span><span class="tr"><i style="width:${v}%;background:${v >= 80 ? 'var(--ok)' : v >= 55 ? 'var(--warn)' : 'var(--danger)'}"></i></span><b>${v}%</b></div>`).join('');
  $('#lrCounts').innerHTML = `<b class="c-good">${c.good} dobrze</b> · <b class="c-ok">${c.ok} prawie</b> · <b class="c-bad">${c.bad} źle</b> · <b class="c-miss">${c.miss} pominięte</b>${extra}`;
  const w = $('#lrWeak'); w.innerHTML = '';
  if (weak.length) {
    w.innerHTML = `<span class="lab">${weakLabel}</span>`;
    for (const [a, b] of ranges(weak)) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'btn solid';
      btn.textContent = a === b ? `Takt ${a + 1}` : `Takty ${a + 1}–${b + 1}`;
      btn.onclick = () => {
        $<HTMLDialogElement>('#learnRes').close();
        const base = lastLearn!;
        learnStart({ ...base, measures: span(a, b), speed: base.mode === 'wait' ? base.speed : Math.min(base.speed, 0.75) });
      };
      w.appendChild(btn);
    }
  }
  $<HTMLDialogElement>('#learnRes').returnValue = '';
  $<HTMLDialogElement>('#learnRes').showModal();
}

// ---------- tryb „czekaj na mnie” ----------
async function waitStart(cfg: LearnCfg) {
  const L = await openMic(); if (!L) return;
  lastLearn = cfg; marks.clear(); marksPart = ap; render();
  const measures = [...new Set(cfg.measures)];
  const P = plan(measures), info = analysis().info;
  const list: WaitNote[] = P.parts[ap].ev.map(e => ({ i: e.i, midi: e.midi, measure: info[e.i].m }));
  if (!list.length) { L.close(); setFlash('W wybranym fragmencie nie ma nut do zagrania.'); return; }
  const F = new Follower(list), a = audio(), t0 = a.currentTime + 0.25;
  L.begin(t0);
  const out = output(0.5), timers: number[] = [];
  learning = { L, timers, out, target: list[0].midi, prev: null, since: 0, recent: [], wait: { F, seen: 0, mute: 0, t0 } };
  timers.push(window.setInterval(tunerTick, 50), window.setInterval(waitTick, 30));
  $('#lnTuner').hidden = false; $('#ltWait').hidden = false;
  document.body.classList.add('learning');
  $('#learnBtn').textContent = '■ Stop';
  flash = { msg: 'Czekaj na mnie: zagraj podświetloną nutę i przytrzymaj ją, aż zabrzmi czysto. (Pomiń: →, Stop: spacja)', until: Infinity }; updateStatus();
  updateUI();
  waitCursor();
}
function waitCursor() {
  const w = learning?.wait; if (!w || !learning) return;
  const cur = w.F.current;
  svg.querySelectorAll('.nt.playing').forEach(el => el.classList.remove('playing'));
  $('#ltProg').textContent = `${Math.min(w.F.k + 1, w.F.notes.length)} / ${w.F.notes.length}`;
  if (!cur) return;
  learning.prev = learning.target; learning.target = cur.midi; learning.since = performance.now();
  const el = document.getElementById(`n${marksPart}-${cur.i}`);
  el?.classList.add('playing');
  followCursor(el);
}
function waitTick() {
  const w = learning?.wait; if (!w || !learning) return;
  if (w.F.done) return;
  const fr = learning.L.frames;
  for (; w.seen < fr.length; w.seen++) {
    const f = fr[w.seen];
    if (f.t < w.mute) continue;          // w trakcie nuty wzorcowej z głośnika
    const r = w.F.push(f);
    if (r) waitResult(r);
    if (w.F.done) { const t = window.setTimeout(waitFinish, 350); learning.timers.push(t); return; }
  }
}
function waitResult(r: NoteResult) {
  marks.set(r.i, r); drawMark(r);
  waitCursor();
}
function waitSkip() {
  const w = learning?.wait; if (!w || !learning) return;
  const r = w.F.skip();
  if (r) waitResult(r);
  if (w.F.done) waitFinish();
}
function waitHear() {
  const w = learning?.wait; if (!w || !learning || !w.F.current) return;
  const a = audio(), d = 1.1;
  voice(w.F.current.midi, a.currentTime + 0.02, d, learning.out, 0.8);
  w.mute = a.currentTime + 0.02 + d + 0.25 - w.t0;
}
function waitFinish() {
  const w = learning?.wait; if (!w || !learning) return;
  const L = learning.L, res = w.F.results;
  const r3 = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;
  lastData = {
    app: 'Smyczek – dane pomiaru trybu nauki (czekaj na mnie)', date: new Date().toISOString(), title: score.title,
    latency: r3(L.latency), userAgent: navigator.userAgent, notes: w.F.notes,
    frames: L.frames.map(f => [r3(f.t), f.midi === null ? null : r3(f.midi, 2), r3(f.rms, 4)]), results: res,
  };
  learnStop(true);
  render();
  const S = summarizeWait(res);
  resultDialog(S.score, [['Za pierwszym razem', S.firstTry, 'Ile nut trafiono bez żadnej pomyłki'], ['Intonacja', S.intonation, 'Jak czysto (w centach) brzmiały trafione nuty']],
    S.counts, '', S.weak, 'Do poćwiczenia:');
}

// ---------- pliki ----------
const fileBase = () => (score.title || 'nuty').replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/\s+/g, '_') || 'nuty';
function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function shareLink() {
  const url = location.href.split('#')[0] + '#' + await encodeHash(score);
  $<HTMLInputElement>('#shareUrl').value = url;
  $('#shareNative').style.display = 'share' in navigator ? '' : 'none';
  $<HTMLDialogElement>('#shareDlg').showModal();
  $<HTMLInputElement>('#shareUrl').select();
}
async function loadFromHash() {
  try {
    const s = await decodeHash(location.hash);
    if (!s) return;
    replaceScore(s, 'Otworzono udostępniony utwór. Swój poprzedni możesz przywrócić przyciskiem ↶.', 8000);
  } catch { setFlash('Nie udało się otworzyć udostępnionego utworu.'); }
  history.replaceState(null, '', location.pathname + location.search);
}
async function openFile(f: File) {
  try {
    if (/\.json$/i.test(f.name) || f.type === 'application/json') {
      const s = normalize(JSON.parse(await f.text()));
      if (!s) throw new Error('Nieprawidłowy plik.');
      replaceScore(s, 'Otworzono plik.');
      return;
    }
    const { score: s, warnings } = await readMusicFile(f.name, await f.arrayBuffer());
    if (!s.title) s.title = f.name.replace(/\.(musicxml|xml|mxl)$/i, '');
    replaceScore(s, `Otworzono plik MusicXML: ${s.parts.length > 1 ? `${s.parts.length} pięciolinie, ` : ''}${measureCount(s)} taktów.`, 7000);
    if (warnings.length) {
      $('#impWarn').innerHTML = warnings.map(w => `<li>${w.replace(/[<>&]/g, '')}</li>`).join('');
      $<HTMLDialogElement>('#impDlg').showModal();
    }
  } catch (err) {
    setFlash(`Nie udało się odczytać pliku. ${err instanceof Error ? err.message : ''}`, 7000);
  }
}
function exportMIDI() {
  const P = plan(fullOrder());
  download(new Blob([buildMidi(score, P.parts) as BlobPart], { type: 'audio/midi' }), fileBase() + '.mid');
  setFlash('Zapisano plik MIDI.');
}
async function exportPNG() {
  const keep = [sel, anchor]; sel = anchor = -1; render();
  try { download(await scoreToPNG(svg, score.title, score.composer), fileBase() + '.png'); setFlash('Zapisano obraz PNG.'); }
  catch { setFlash('Nie udało się utworzyć obrazu.'); }
  [sel, anchor] = keep; render();
}

// zmiana tonacji/metrum od taktu
function openMeasureDialog() {
  const sm = selMeasures(); if (!sm || sm[0] === 0) return;
  const a = attrs()(sm[0]);
  $('#measTitle').textContent = `Zmiana od taktu ${sm[0] + 1}`;
  $<HTMLSelectElement>('#mKey').value = String(a.key);
  $<HTMLSelectElement>('#mTs').value = a.ts.join('/');
  $<HTMLDialogElement>('#measDlg').showModal();
}
function applyMeasureDialog() {
  const sm = selMeasures(); if (!sm) return;
  const m = sm[0], a = attrs()(m);
  const key = +$<HTMLSelectElement>('#mKey').value;
  const ts = $<HTMLSelectElement>('#mTs').value.split('/').map(Number) as TimeSig;
  apply(() => {
    if (key !== a.key) setKeyFrom(score, m, key);
    if (!sameTs(ts, a.ts)) setTsFrom(score, m, ts);
  });
  $<HTMLDialogElement>('#measDlg').close();
  setFlash(`Od taktu ${m + 1}: ${keyLabel(key)}, metrum ${ts.join('/')}.`);
}

// ---------- przyciski ----------
const on = (id: string, fn: () => void) => $(id).addEventListener('click', fn);
on('#dotBtn', () => toggleMod('dot'));
on('#tupBtn', () => toggleMod('tup'));
on('#restBtn', () => insertAfterSel(at => newNote(6, at, true)));
document.querySelectorAll<HTMLButtonElement>('[data-acc]').forEach(b => { b.onclick = () => setAcc(+b.dataset.acc!); });
on('#upBtn', () => moveStep(1));
on('#downBtn', () => moveStep(-1));
on('#delBtn', remove);
on('#rangeBtn', () => { rangeMode = !rangeMode; if (rangeMode && sel >= 0) anchor = sel; updateUI(); });
on('#copyBtn', () => copy());
on('#pasteBtn', paste);
on('#undoBtn', undo);
on('#slurBtn', () => toggleRun('slur'));
on('#crescBtn', () => toggleRun('hp', '<'));
on('#dimBtn', () => toggleRun('hp', '>'));
on('#staccBtn', () => toggleFlag('stacc'));
on('#accentBtn', () => toggleFlag('accent'));
on('#trillBtn', () => toggleFlag('orn', 'tr'));
on('#bowDownBtn', () => toggleFlag('bow', 'down'));
on('#bowUpBtn', () => toggleFlag('bow', 'up'));
for (const [id, p] of [['#dyn', 'dyn'], ['#tech', 'tech'], ['#fingSel', 'fing'], ['#strSel', 'str'], ['#posSel', 'pos']] as const)
  $<HTMLSelectElement>(id).onchange = e => { setFirst(p, (e.target as HTMLSelectElement).value); (e.target as HTMLElement).blur(); };
on('#repStartBtn', () => toggleMeasure('repStart'));
on('#repEndBtn', () => toggleMeasure('repEnd'));
on('#volta1Btn', () => toggleMeasure(1));
on('#volta2Btn', () => toggleMeasure(2));
on('#measBtn', openMeasureDialog);
on('#measGo', applyMeasureDialog);
$<HTMLSelectElement>('#key').onchange = e => { apply(() => setKeyFrom(score, 0, +(e.target as HTMLSelectElement).value)); (e.target as HTMLElement).blur(); };
$<HTMLSelectElement>('#ts').onchange = e => { apply(() => setTsFrom(score, 0, (e.target as HTMLSelectElement).value.split('/').map(Number) as TimeSig)); (e.target as HTMLElement).blur(); };
$<HTMLInputElement>('#tempo').onchange = e => { const el = e.target as HTMLInputElement; score.tempo = clamp(+el.value || 90, 30, 240); el.value = String(score.tempo); changed(); };
$<HTMLSelectElement>('#speed').onchange = e => { opts.speed = +(e.target as HTMLSelectElement).value; (e.target as HTMLElement).blur(); };
on('#playBtn', togglePlay);
on('#learnBtn', () => (learning ? learnStop() : openLearnDialog()));
on('#learnMenuBtn', openLearnDialog);
on('#learnClearBtn', clearMarks);
on('#ltStop', () => learnStop());
on('#ltSkip', waitSkip);
on('#ltHear', waitHear);
const learnMode = () => ($<HTMLInputElement>('input[name=lnMode]:checked')?.value === 'wait' ? 'wait' : 'tempo') as LearnCfg['mode'];
const syncLearnMode = () => {
  const w = learnMode() === 'wait';
  $('#lnTempoOpts').hidden = w; $('#lnTempoTip').hidden = w; $('#lnWaitTip').hidden = !w;
};
document.querySelectorAll('input[name=lnMode]').forEach(r => r.addEventListener('change', syncLearnMode));
on('#lrDiag', () => {
  if (!lastData) return;
  download(new Blob([JSON.stringify(lastData)], { type: 'application/json' }), `smyczek-pomiar-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`);
});
$('#learnDlg').addEventListener('close', () => {
  if ($<HTMLDialogElement>('#learnDlg').returnValue !== 'go') return;
  const speed = +$<HTMLSelectElement>('#lnSpeed').value, mode = learnMode();
  learnStart({ mode, measures: chooseMeasures().measures, speed, metro: $<HTMLInputElement>('#lnMetro').checked, acc: score.parts.length > 1 && $<HTMLInputElement>('#lnAcc').checked });
});
$('#learnRes').addEventListener('close', () => {
  if ($<HTMLDialogElement>('#learnRes').returnValue === 'again' && lastLearn) learnStart(lastLearn);
});
on('#loopBtn', () => { opts.loop = !opts.loop; updateUI(); });
on('#metroBtn', () => { opts.metro = !opts.metro; updateUI(); });
on('#countBtn', () => { opts.count = !opts.count; updateUI(); });
on('#namesBtn', () => { view.names = !view.names; saveView(); render(); });
on('#fingBtn', () => { view.fing = !view.fing; saveView(); render(); });
document.querySelectorAll<HTMLElement>('[data-dens]').forEach(b => b.addEventListener('click', () => {
  view.density = Number(b.dataset.dens); saveView(); render();
}));
$<HTMLInputElement>('#title').oninput = e => { score.title = (e.target as HTMLInputElement).value; save(); };
$<HTMLInputElement>('#composer').oninput = e => { score.composer = (e.target as HTMLInputElement).value; save(); };
on('#selAllBtn', selectAll);
on('#partAddBtn', addPart);
on('#partDelBtn', removePart);
on('#partRenameBtn', renamePart);
on('#partUpBtn', movePartUp);
on('#newBtn', () => { replaceScore(emptyScore(), 'Nowy utwór. Poprzedni możesz przywrócić przyciskiem ↶ (⌘Z).', 6000); $('#title').focus(); });
on('#saveBtn', () => download(new Blob([JSON.stringify(serialize(score), null, 2)], { type: 'application/json' }), fileBase() + '.json'));
on('#xmlBtn', () => { download(new Blob([toMusicXML(score)], { type: 'application/vnd.recordare.musicxml+xml' }), fileBase() + '.musicxml'); setFlash('Zapisano plik MusicXML — otworzysz go w MuseScore i innych programach nutowych.'); });
on('#openBtn', () => $('#file').click());
$<HTMLInputElement>('#file').onchange = async e => {
  const el = e.target as HTMLInputElement, f = el.files?.[0];
  if (f) await openFile(f);
  el.value = '';
};
on('#pdfBtn', () => { sel = anchor = -1; render(); setTimeout(() => window.print(), 50); });

// Druk: jeden wysoki obrazek nie dzieli się na strony, więc każdy wiersz nut (system) staje się osobnym SVG,
// a strony łamią się między wierszami.
const PRINT_W = 860;
let printBox: HTMLDivElement | null = null;
function preparePrint() {
  if (printBox || !R) return;
  printWidth = PRINT_W; render();
  const res = R!, inner = svg.innerHTML;
  const box = document.createElement('div');
  const tops = res.systems.map(sy => sy.oy);
  const ends = tops.map((oy, k) => k + 1 < tops.length ? tops[k + 1] : res.height);
  // Każdy wiersz ma na ekranie stały zapas miejsca (na linie dodane, oceny, kursor) –
  // do druku przycinamy go do tego, co faktycznie jest narysowane.
  const lo = tops.map(() => Infinity), hi = tops.map(() => -Infinity);
  svg.querySelectorAll<SVGGraphicsElement>('line,path,ellipse,circle,rect,text,polygon').forEach(el => {
    if (el.closest('.hit,.evl,#ghost')) return;
    let b: DOMRect;
    try { b = el.getBBox(); } catch { return; }
    if (!b.width && !b.height) return;
    // klucz jest skalowany transformacją (fitClefs), getBBox podaje rozmiar sprzed niej
    if (el.classList.contains('clef')) b = new DOMRect(0, Number(el.dataset.y), 0, 86);
    const mid = b.y + b.height / 2, k = tops.findIndex((oy, j) => mid >= oy && mid < ends[j]);
    if (k < 0) return;
    lo[k] = Math.min(lo[k], b.y); hi[k] = Math.max(hi[k], b.y + b.height);
  });
  const M = 10;
  box.innerHTML = tops.map((oy, k) => {
    const y0 = isFinite(lo[k]) ? Math.max(oy, lo[k] - M) : oy;
    const y1 = isFinite(hi[k]) ? Math.min(ends[k], hi[k] + M) : ends[k];
    return `<svg class="sys" viewBox="0 ${y0} ${res.width} ${y1 - y0}" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
  }).join('');
  // style nut są przypięte do #score – na czas druku to identyfikator kontenera z wierszami
  svg.id = 'score-screen'; svg.style.display = 'none';
  box.id = 'score';
  svg.after(box);
  printBox = box;
}
function finishPrint() {
  if (!printBox) return;
  printBox.remove(); printBox = null;
  svg.id = 'score'; svg.style.display = '';
  printWidth = 0; render();
}
window.addEventListener('beforeprint', preparePrint);
window.addEventListener('afterprint', finishPrint);
on('#pngBtn', exportPNG);
on('#midiBtn', exportMIDI);
on('#shareBtn', shareLink);
on('#shareCopy', async () => {
  try { await navigator.clipboard.writeText($<HTMLInputElement>('#shareUrl').value); }
  catch { $<HTMLInputElement>('#shareUrl').select(); document.execCommand?.('copy'); }
  $('#shareCopy').textContent = 'Skopiowano ✓';
  setTimeout(() => { $('#shareCopy').textContent = 'Kopiuj link'; }, 2000);
});
on('#shareNative', () => { navigator.share?.({ title: score.title || 'Smyczek', text: 'Moje nuty w Smyczku', url: $<HTMLInputElement>('#shareUrl').value }).catch(() => {}); });
on('#trBtn', () => { $<HTMLSelectElement>('#trScope').value = isMulti() ? 'sel' : 'all'; $<HTMLDialogElement>('#trDlg').showModal(); });
on('#trGo', () => {
  const [, st, se] = INTERVALS[+$<HTMLSelectElement>('#trInt').value], d = +$<HTMLSelectElement>('#trDir').value;
  transpose(st * d, se * d, $<HTMLSelectElement>('#trScope').value === 'all');
  $<HTMLDialogElement>('#trDlg').close();
});
setupTools(() => score.tempo, () => score.ts[0]);

// menu rozwijane – pozycjonowane względem okna (działa też w przewijanym pasku na telefonie)
document.querySelectorAll<HTMLDetailsElement>('details.menu').forEach(d => {
  d.addEventListener('toggle', () => {
    if (!d.open) return;
    document.querySelectorAll<HTMLDetailsElement>('details.menu[open]').forEach(o => { if (o !== d) o.open = false; });
    const r = d.querySelector('summary')!.getBoundingClientRect(), pop = d.querySelector<HTMLElement>('.pop')!;
    pop.style.top = (r.bottom + 6) + 'px';
    const w = Math.max(210, pop.offsetWidth);
    pop.style.left = clamp(r.right - w, 8, innerWidth - w - 8) + 'px';
  });
  d.querySelectorAll('.pop button').forEach(b => b.addEventListener('click', () => { d.open = false; }));
});
document.addEventListener('click', e => { document.querySelectorAll<HTMLDetailsElement>('details.menu[open]').forEach(d => { if (!d.contains(e.target as Node)) d.open = false; }); });
$('.bar').addEventListener('scroll', () => document.querySelectorAll<HTMLDetailsElement>('details.menu[open]').forEach(d => { d.open = false; }), true);

// upuszczenie pliku na stronę
document.addEventListener('dragover', e => { e.preventDefault(); });
document.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) openFile(f); });

let rt = 0;
window.addEventListener('resize', () => { clearTimeout(rt); rt = window.setTimeout(render, 80); });
window.addEventListener('hashchange', loadFromHash);
syncInputs(); render();
document.fonts?.ready.then(render);
loadFromHash();
