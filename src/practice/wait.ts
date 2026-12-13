// Tryb „czekaj na mnie”: ćwiczenie samych dźwięków. Aplikacja stoi na nucie, dopóki uczeń nie zagra jej
// wystarczająco czysto, i dopiero wtedy przechodzi dalej. Rytm nie jest oceniany. Czysta logika – bez Web Audio.
import { midiName } from '../model/music';
import { LIMITS, type Frame, type Grade, type NoteResult } from './analyze';

export interface WaitNote { i: number; midi: number; measure: number }

export const WAIT = {
  /** tyle sekund trzeba utrzymać dźwięk w granicach „prawie”, żeby przejść dalej */
  hold: 0.3,
  /** przy dźwięku „prawie” (nie całkiem czysto) czekamy dłużej na poprawkę */
  okHold: 0.55,
  /** tyle sekund stabilnego złego dźwięku liczy się jako pomyłka */
  mistakeHold: 0.18,
  /** od tylu pomyłek nuta jest oceniana jako „źle”, nawet gdy w końcu trafiona */
  manyMistakes: 3,
};

const octDiff = (m: number, target: number) => { const d = m - target; return d - 12 * Math.round(d / 12); };
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

export class Follower {
  /** indeks nuty, na którą czekamy */
  k = 0;
  readonly results: NoteResult[] = [];
  private run: Frame[] = [];
  private runCounted = false;
  private mistakes = 0;
  private wrong: number[] = [];
  private offTune: number[] = [];
  /** dźwięk właśnie zaliczonej nuty – jego dalsze brzmienie nie jest pomyłką */
  private prev: number | null = null;
  private prevRms = 0;

  constructor(readonly notes: WaitNote[]) {}

  get done() { return this.k >= this.notes.length; }
  get current(): WaitNote | null { return this.notes[this.k] ?? null; }

  /** Kolejny pomiar z mikrofonu. Zwraca wynik nuty, jeśli właśnie została zaliczona. */
  push(f: Frame): NoteResult | null {
    const cur = this.current;
    if (!cur) return null;
    if (f.midi === null) { this.run = []; this.prev = null; return null; }
    // dalsze brzmienie poprzedniej nuty: ignorujemy, aż zabrzmi coś innego, zapadnie cisza albo zmieni się smyczek
    if (this.prev !== null) {
      const same = Math.abs(octDiff(f.midi, this.prev)) < 0.5;
      if (same && f.rms > this.prevRms * 0.5) { this.prevRms = Math.max(this.prevRms * 0.97, f.rms); return null; }
      this.prev = null; this.run = [];
      if (same) return null;     // zmiana smyczka: od następnego pomiaru liczy się nowa nuta
    }
    if (this.run.length && Math.abs(octDiff(f.midi, median(this.run.map(x => x.midi!)))) >= 0.5) { this.run = []; }
    if (!this.run.length) this.runCounted = false;
    this.run.push(f);
    const dur = f.t - this.run[0].t;
    const win = this.run.filter(x => x.t >= f.t - WAIT.hold);
    const d = median(win.map(x => octDiff(x.midi!, cur.midi)));
    if (Math.abs(d) < 0.5) {
      const c = Math.round(d * 100);
      // czysto – od razu dalej; „prawie” – chwilę dłużej, żeby zdążyć poprawić palec
      if (Math.abs(c) <= LIMITS.cleanCents && dur >= WAIT.hold) return this.accept(c, win);
      if (Math.abs(c) <= LIMITS.okCents && dur >= WAIT.okHold) return this.accept(c, win);
      if (Math.abs(c) > LIMITS.okCents && dur >= WAIT.mistakeHold && !this.runCounted) {
        this.runCounted = true; this.mistakes++; this.offTune.push(c);
      }
    } else if (dur >= WAIT.mistakeHold && !this.runCounted) {
      this.runCounted = true; this.mistakes++; this.wrong.push(cur.midi + Math.round(d));
    }
    return null;
  }

  /** Uczeń pomija nutę. */
  skip(): NoteResult | null {
    const cur = this.current;
    if (!cur) return null;
    const r = this.result('miss', null);
    r.tips.unshift('pominięta');
    return this.next(r);
  }

  private accept(c: number, win: Frame[]): NoteResult {
    const cur = this.current!;
    let g: Grade = Math.abs(c) <= LIMITS.cleanCents ? 'good' : 'ok';
    if (this.mistakes) g = this.mistakes >= WAIT.manyMistakes ? 'bad' : 'ok';
    const r = this.result(g, c);
    if (Math.abs(c) > LIMITS.cleanCents) r.tips.unshift(c > 0 ? `za wysoko o ${c} ct` : `za nisko o ${-c} ct`);
    this.prev = cur.midi;
    this.prevRms = Math.max(...win.map(x => x.rms));
    return this.next(r);
  }

  private result(grade: Grade, cents: number | null): NoteResult {
    const cur = this.current!, tips: string[] = [];
    const names = [...new Set(this.wrong)].map(m => midiName(m).replace(/-?\d+$/, ''));
    if (this.mistakes) tips.push(`${this.mistakes} ${this.mistakes === 1 ? 'pomyłka' : this.mistakes < 5 ? 'pomyłki' : 'pomyłek'} przed trafieniem`);
    if (names.length) tips.push('grałeś ' + names.join(', '));
    if (this.offTune.length) tips.push('najpierw nieczysto (' + this.offTune.map(c => (c > 0 ? '+' : '') + c + ' ct').join(', ') + ')');
    return { i: cur.i, measure: cur.measure, grade, cents, played: null, onset: null, held: 1, tips };
  }

  private next(r: NoteResult): NoteResult {
    this.results.push(r);
    this.k++;
    this.run = []; this.runCounted = false; this.mistakes = 0; this.wrong = []; this.offTune = [];
    return r;
  }
}

export interface WaitSummary {
  total: number; score: number;
  /** trafione bez pomyłek (0–100) */
  firstTry: number;
  intonation: number;
  counts: Record<Grade, number>;
  weak: number[];
}

export function summarizeWait(res: NoteResult[]): WaitSummary {
  const counts: Record<Grade, number> = { good: 0, ok: 0, bad: 0, miss: 0 };
  res.forEach(r => counts[r.grade]++);
  const N = res.length || 1;
  const clean = res.filter(r => r.grade === 'good' || (r.grade === 'ok' && !r.tips.some(t => t.includes('pomył')))).length / N;
  const hit = res.filter(r => r.cents !== null);
  const inton = hit.length ? hit.reduce((s, r) => s + Math.max(0, 1 - Math.max(0, Math.abs(r.cents!) - 5) / 45), 0) / hit.length : 0;
  const score = clean * 0.5 + inton * (hit.length / N) * 0.5;
  const pen = new Map<number, { p: number; n: number }>();
  for (const r of res) {
    const o = pen.get(r.measure) || { p: 0, n: 0 };
    o.p += r.grade === 'bad' || r.grade === 'miss' ? 1 : r.grade === 'ok' ? 0.4 : 0; o.n++;
    pen.set(r.measure, o);
  }
  const weak = [...pen.entries()].filter(([, o]) => o.p / o.n >= 0.3 && o.p >= 1)
    .sort((x, y) => y[1].p / y[1].n - x[1].p / x[1].n).slice(0, 4).map(([m]) => m).sort((x, y) => x - y);
  const pct = (x: number) => Math.round(x * 100);
  return { total: res.length, score: pct(score), firstTry: pct(clean), intonation: pct(inton), counts, weak };
}
