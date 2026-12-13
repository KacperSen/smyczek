// Tryb nauki: porównanie tego, co słychać w mikrofonie, z nutami. Czyste funkcje – bez Web Audio, łatwe do testowania.

/** Pojedynczy pomiar z mikrofonu: czas (s, od początku utworu), wysokość (MIDI z ułamkiem, null = brak dźwięku), głośność. */
export interface Frame { t: number; midi: number | null; rms: number }

/** Nuta, której oczekujemy: indeks w pięciolinii, początek i długość w sekundach, wysokość MIDI. */
export interface Expected { i: number; t: number; len: number; midi: number; measure: number }

export type Grade = 'good' | 'ok' | 'bad' | 'miss';

export interface NoteResult {
  i: number; measure: number; grade: Grade;
  /** odchylenie od czystego dźwięku w centach (tylko gdy trafiony dźwięk) */
  cents: number | null;
  /** zagrany dźwięk (MIDI), gdy inny niż w nutach */
  played: number | null;
  /** o ile wcześniej (−) / później (+) zaczęła się nuta, w sekundach; null = nie dało się zmierzyć */
  onset: number | null;
  /** jaką część nuty słychać było właściwy dźwięk (0–1) */
  held: number;
  tips: string[];
}

export const LIMITS = {
  /** czysto: do tylu centów */
  cleanCents: 15,
  /** jeszcze akceptowalnie: do tylu centów */
  okCents: 35,
  /** rytm dobry: do tylu sekund (albo 12% nuty) */
  goodOnset: 0.09,
  /** minimalna część nuty z właściwym dźwiękiem */
  minHeld: 0.55,
};

// ---------- wykrywanie wysokości (YIN) ----------
const MIN_HZ = 170, MAX_HZ = 3000;

/** Wysokość dźwięku w Hz albo -1 (cisza / szum). Algorytm YIN, ograniczony do zakresu skrzypiec. */
export function yin(buf: Float32Array, sr: number, threshold = 0.15): number {
  const maxTau = Math.min(Math.floor(sr / MIN_HZ), buf.length >> 1), minTau = Math.max(2, Math.floor(sr / MAX_HZ));
  const W = buf.length - maxTau;
  if (W < maxTau) return -1;
  const d = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let s = 0;
    for (let j = 0; j < W; j++) { const x = buf[j] - buf[j + tau]; s += x * x; }
    d[tau] = s;
  }
  const raw = d.slice();
  // skumulowana znormalizowana różnica
  let run = 0; d[0] = 1;
  for (let tau = 1; tau <= maxTau; tau++) { run += d[tau]; d[tau] = run ? d[tau] * tau / run : 1; }
  let tau = -1;
  for (let k = minTau; k <= maxTau; k++) {
    if (d[k] < threshold) { while (k + 1 <= maxTau && d[k + 1] < d[k]) k++; tau = k; break; }
  }
  if (tau < 0) return -1;
  const a = raw[tau - 1], b = raw[tau], c = tau + 1 <= maxTau ? raw[tau + 1] : b;
  const den = a + c - 2 * b;
  const t = den > 0 ? tau + (a - c) / (2 * den) : tau;
  return sr / t;
}

export const rmsOf = (buf: Float32Array) => { let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i]; return Math.sqrt(s / buf.length); };
export const hzToMidi = (f: number) => 69 + 12 * Math.log2(f / 440);

/** Pomiar z fragmentu nagrania (próg ciszy względem szumu tła). */
export function measure(buf: Float32Array, sr: number, t: number, noise = 0.004): Frame {
  const rms = rmsOf(buf);
  if (rms < Math.max(0.006, noise * 2.5)) return { t, midi: null, rms };
  const f = yin(buf, sr);
  return { t, midi: f > 0 ? hzToMidi(f) : null, rms };
}

// ---------- ocena jednej nuty ----------
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };

/** Odchylenie od celu w półtonach; błąd oktawy algorytmu (±12) traktujemy jak ten sam dźwięk. */
function diff(m: number, target: number) {
  let d = m - target;
  if (Math.abs(d - 12) < 0.6) d -= 12; else if (Math.abs(d + 12) < 0.6) d += 12;
  return d;
}

/**
 * Szuka momentu rozpoczęcia nuty w pobliżu oczekiwanego czasu:
 * pojawienie się właściwego dźwięku po ciszy / innym dźwięku albo wyraźny wzrost głośności (zmiana smyczka).
 */
function findOnset(fr: Frame[], e: Expected, prevMidi: number | null): number | null {
  const tol = Math.min(0.3, Math.max(0.12, e.len * 0.5));
  const near = (f: Frame) => f.midi !== null && Math.abs(diff(f.midi, e.midi)) < 0.5;
  let best: number | null = null;
  for (let k = 1; k < fr.length; k++) {
    const f = fr[k], p = fr[k - 1];
    if (f.t < e.t - tol) continue;
    if (f.t > e.t + tol) break;
    if (!near(f)) continue;
    // musi trwać: dwa kolejne pomiary z tym dźwiękiem
    if (k + 1 < fr.length && !near(fr[k + 1])) continue;
    const sameAsPrev = prevMidi !== null && Math.abs(prevMidi - e.midi) < 0.5;
    const louder = f.rms > p.rms * 1.6 && (k < 2 || f.rms > fr[k - 2].rms * 1.4);
    if (!near(p) || (sameAsPrev && louder)) {
      if (best === null || Math.abs(f.t - e.t) < Math.abs(best - e.t)) best = f.t;
    }
  }
  return best;
}

/**
 * Ocena nuty na podstawie pomiarów. `shift` – znane opóźnienie (mikrofon + głośnik) odejmowane od czasów pomiarów.
 */
export function judge(e: Expected, frames: Frame[], prevMidi: number | null = null, shift = 0): NoteResult {
  const fr = shift ? frames.map(f => ({ ...f, t: f.t - shift })) : frames;
  const onsetT = findOnset(fr, e, prevMidi);
  const dev = onsetT === null ? null : onsetT - e.t;
  // okno oceny wysokości: środek nuty (bez początku i końca), przesunięte, jeśli uczeń wszedł wcześniej/później
  const start = (dev !== null && Math.abs(dev) < e.len * 0.6 ? onsetT! : e.t);
  const guard = Math.min(0.07, e.len * 0.2);
  const a = start + guard, b = start + e.len - guard * 0.7;
  const win = fr.filter(f => f.t >= a && f.t <= b);
  const res: NoteResult = { i: e.i, measure: e.measure, grade: 'miss', cents: null, played: null, onset: dev, held: 0, tips: [] };
  if (!win.length) return res;
  const voiced = win.filter(f => f.midi !== null);
  const hit = voiced.filter(f => Math.abs(diff(f.midi!, e.midi)) < 0.5);
  res.held = hit.length / win.length;
  if (voiced.length / win.length < 0.3) { res.tips.push('nie słychać tej nuty'); return res; }
  if (hit.length < Math.max(1, voiced.length * 0.5)) {
    res.grade = 'bad';
    res.played = Math.round(median(voiced.map(f => f.midi!)));
    res.tips.push('inny dźwięk');
    return res;
  }
  const c = Math.round(median(hit.map(f => diff(f.midi!, e.midi))) * 100);
  res.cents = c;
  const ac = Math.abs(c);
  let g: Grade = ac <= LIMITS.cleanCents ? 'good' : ac <= LIMITS.okCents ? 'ok' : 'bad';
  if (ac > LIMITS.cleanCents) res.tips.push(c > 0 ? `za wysoko o ${ac} ct` : `za nisko o ${ac} ct`);
  if (dev !== null) {
    const ad = Math.abs(dev), good = Math.max(LIMITS.goodOnset, e.len * 0.12);
    if (ad > good) { res.tips.push(dev > 0 ? 'za późno' : 'za wcześnie'); if (g === 'good') g = 'ok'; }
  }
  if (res.held < LIMITS.minHeld) { res.tips.push('za krótko'); if (g === 'good') g = 'ok'; }
  res.grade = g;
  return res;
}

/** Ocena całego przebiegu. Automatycznie wyrównuje stałe opóźnienie sprzętu (maks. ±80 ms), żeby nie karać za nie rytmu. */
export function evaluate(exp: Expected[], frames: Frame[], shift = 0): NoteResult[] {
  const first = exp.map((e, k) => judge(e, frames, k ? exp[k - 1].midi : null, shift));
  const devs = first.map(r => r.onset).filter((d): d is number => d !== null);
  const lag = devs.length >= 4 ? median(devs) : 0;
  const extra = Math.max(-0.08, Math.min(0.08, lag));
  if (Math.abs(extra) < 0.01) return first;
  return exp.map((e, k) => judge(e, frames, k ? exp[k - 1].midi : null, shift + extra));
}

export interface Summary {
  total: number;
  /** 0–100 */
  score: number; notes: number; intonation: number; rhythm: number;
  counts: Record<Grade, number>;
  /** najsłabsze takty (indeksy), posortowane wg kolejności w utworze */
  weak: number[];
}

export function summarize(res: NoteResult[]): Summary {
  const counts: Record<Grade, number> = { good: 0, ok: 0, bad: 0, miss: 0 };
  res.forEach(r => counts[r.grade]++);
  const N = res.length || 1;
  const right = res.filter(r => r.cents !== null);
  const notes = right.length / N;
  const inton = right.length ? right.reduce((s, r) => s + Math.max(0, 1 - Math.max(0, Math.abs(r.cents!) - 5) / 45), 0) / right.length : 0;
  const timed = res.filter(r => r.onset !== null);
  const rhythm = timed.length ? timed.reduce((s, r) => s + Math.max(0, 1 - Math.max(0, Math.abs(r.onset!) - 0.04) / 0.25), 0) / timed.length : notes;
  const score = notes * 0.5 + inton * notes * 0.25 + rhythm * notes * 0.25;
  // takty: suma „kar” (miss/bad = 1, ok = 0.4)
  const pen = new Map<number, { p: number; n: number }>();
  for (const r of res) {
    const o = pen.get(r.measure) || { p: 0, n: 0 };
    o.p += r.grade === 'bad' || r.grade === 'miss' ? 1 : r.grade === 'ok' ? 0.4 : 0; o.n++;
    pen.set(r.measure, o);
  }
  const weak = [...pen.entries()].filter(([, o]) => o.p / o.n >= 0.3 && o.p >= 1)
    .sort((x, y) => y[1].p / y[1].n - x[1].p / x[1].n).slice(0, 4).map(([m]) => m).sort((x, y) => x - y);
  const pct = (x: number) => Math.round(x * 100);
  return { total: res.length, score: pct(score), notes: pct(notes), intonation: pct(inton), rhythm: pct(rhythm), counts, weak };
}

/** Łączy sąsiednie takty w zakresy, np. [3,4,7] → [[3,4],[7,7]]. */
export function ranges(ms: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const m of ms) { const l = out[out.length - 1]; if (l && m === l[1] + 1) l[1] = m; else out.push([m, m]); }
  return out;
}
