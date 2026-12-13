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
  /** od tylu sekund (albo 35% nuty) spóźnienie zmienia kolor nuty na „prawie” */
  lateOnset: 0.22,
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
  if (tau < 0) {
    // brak wyraźnego minimum poniżej progu (szum smyczka) – bierzemy najgłębsze, jeśli wystarczająco wyraźne
    let m = Infinity; for (let k = minTau; k <= maxTau; k++) if (d[k] < m) { m = d[k]; tau = k; }
    if (m > 0.35) return -1;
  }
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

// ---------- odcinki dźwięku ----------
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };

/** Odległość w półtonach do najbliższej oktawy celu (−6…6) – zakładamy, że skrzypek nie gra o oktawę obok. */
const octDiff = (m: number, target: number) => { const d = m - target; return d - 12 * Math.round(d / 12); };
/** Odchylenie od celu w półtonach; błędy oktawy algorytmu traktujemy jak ten sam dźwięk. */
const diff = octDiff;

/** Ciągły fragment jednego dźwięku: od a do b (s), wysokość (mediana), pomiary. */
export interface Segment { a: number; b: number; midi: number; frames: Frame[] }

/**
 * Dzieli nagranie na odcinki jednego dźwięku. Nowy odcinek zaczyna się po ciszy, po zmianie wysokości
 * (potwierdzonej dwoma pomiarami – pojedyncze „przeskoki” algorytmu są pomijane) albo po zmianie smyczka
 * (krótki spadek i ponowny wzrost głośności).
 */
export function segments(fr: Frame[]): Segment[] {
  const out: Segment[] = [];
  let cur: Frame[] = [], ref = 0, gap = 0, dip = Infinity, peak = 0;
  const close = () => {
    if (cur.length >= 2) {
      const ms = cur.map(f => ref + diff(f.midi!, ref));
      out.push({ a: cur[0].t, b: cur[cur.length - 1].t, midi: median(ms), frames: cur });
    }
    cur = []; dip = Infinity; peak = 0;
  };
  for (let k = 0; k < fr.length; k++) {
    const f = fr[k];
    if (f.midi === null) { if (++gap >= 2) close(); continue; }
    gap = 0;
    if (cur.length) {
      const d = Math.abs(diff(f.midi, ref));
      if (d >= 0.6) {
        const n = fr[k + 1];
        // pojedynczy przeskok – pomijamy; dwa zgodne pomiary – nowy dźwięk
        if (!n || n.midi === null || Math.abs(diff(n.midi, f.midi)) >= 0.6) continue;
        close();
      } else if (dip < peak * 0.68 && f.rms > dip * 1.4 && cur.length >= 3) {
        close();   // zmiana smyczka na tym samym dźwięku
      }
    }
    if (!cur.length) ref = f.midi;
    cur.push(f);
    if (cur.length <= 6) ref = median(cur.map(x => x.midi!).map(m => ref + diff(m, ref)));
    peak = Math.max(peak * 0.97, f.rms);
    dip = f.rms > peak * 0.8 ? Infinity : Math.min(dip, f.rms);
  }
  close();
  return out;
}

/** Ocena kolejnych nut. `shift` – znane opóźnienie (mikrofon + głośnik) odejmowane od czasów pomiarów. */
function judgeAll(exp: Expected[], frames: Frame[], shift: number): NoteResult[] {
  const fr = shift ? frames.map(f => ({ ...f, t: f.t - shift })) : frames;
  const segs = segments(fr);
  let from = 0;
  return exp.map(e => {
    const res: NoteResult = { i: e.i, measure: e.measure, grade: 'miss', cents: null, played: null, onset: null, held: 0, tips: [] };
    const early = Math.min(0.3, Math.max(0.15, e.len * 0.5)), late = Math.min(0.5, Math.max(0.3, e.len * 0.75));
    // właściwy dźwięk, trwający dość długo (krótki poślizg palca to jeszcze nie nuta)
    const match = (s: Segment) => Math.abs(diff(s.midi, e.midi)) < 0.5 && s.b - s.a >= Math.min(0.12, e.len * 0.3);
    let best = -1, bestCost = Infinity;
    for (let k = from; k < segs.length; k++) {
      const s = segs[k];
      if (s.a > e.t + late) break;
      if (!match(s)) continue;
      // nowe wejście w oknie tolerancji albo dźwięk ciągnący się z poprzedniej nuty (legato, łuk)
      const fresh = s.a >= e.t - early;
      const covers = !fresh && s.b >= e.t + Math.min(0.15, e.len * 0.4);
      if (!fresh && !covers) continue;
      const cost = fresh ? Math.abs(s.a - e.t) : 0.35;
      if (cost < bestCost) { bestCost = cost; best = k; }
    }
    const end = e.t + e.len;
    if (best < 0) {
      // nie ma właściwego dźwięku – czego próbowano? (odcinki w oknie nuty, oktawa sprowadzona do oczekiwanej)
      const tries = segs.slice(from).filter(s => s.a <= e.t + late && s.b >= e.t + Math.min(0.1, e.len * 0.3) && s.a >= e.t - early - 0.2 && s.b - s.a >= Math.min(0.12, e.len * 0.3));
      const pick = tries.sort((x, y) => Math.abs(octDiff(x.midi, e.midi)) - Math.abs(octDiff(y.midi, e.midi)))[0];
      if (pick) {
        const d = octDiff(pick.midi, e.midi);
        res.grade = 'bad';
        if (pick.a >= e.t - early) res.onset = pick.a - e.t;
        if (Math.abs(d) < 0.75) {
          // bardzo nieczysto, ale to wciąż próba tej nuty – strzałka powie, w którą stronę poprawić palec
          res.cents = Math.round(d * 100);
          res.tips.push(`${d > 0 ? 'za wysoko' : 'za nisko'} o ${Math.abs(res.cents)} ct — prawie sąsiedni dźwięk`);
        } else {
          res.played = e.midi + Math.round(d);
          res.tips.push('inny dźwięk');
        }
        return res;
      }
      const core = fr.filter(f => f.t >= e.t + Math.min(0.06, e.len * 0.2) && f.t <= end);
      const voiced = core.filter(f => f.midi !== null);
      if (core.length && voiced.length / core.length >= 0.4) {
        res.grade = 'bad';
        res.played = e.midi + Math.round(median(voiced.map(f => octDiff(f.midi!, e.midi))));
        res.tips.push('inny dźwięk');
      } else res.tips.push('nie słychać tej nuty');
      return res;
    }
    const s = segs[best];
    from = best;
    const fresh = s.a >= e.t - early;
    if (fresh) res.onset = s.a - e.t;
    const start = fresh ? s.a : e.t;
    // jaka część nuty brzmiała właściwym dźwiękiem (także gdy odcinek przerwała np. zmiana smyczka)
    const span = fr.filter(f => f.t >= start + 0.03 && f.t <= start + e.len - 0.03);
    res.held = span.length ? span.filter(f => f.midi !== null && Math.abs(diff(f.midi, e.midi)) < 0.5).length / span.length : 1;
    // intonacja: bez początku (atak smyczka) i końca odcinka
    const inner = s.frames.filter(f => f.t >= start + 0.04 && f.t <= Math.min(s.b - 0.02, start + e.len));
    const use = inner.length >= 2 ? inner : s.frames;
    const c = Math.round(median(use.map(f => diff(f.midi!, e.midi))) * 100);
    res.cents = c;
    const ac = Math.abs(c);
    let g: Grade = ac <= LIMITS.cleanCents ? 'good' : ac <= LIMITS.okCents ? 'ok' : 'bad';
    if (ac > LIMITS.cleanCents) res.tips.push(c > 0 ? `za wysoko o ${ac} ct` : `za nisko o ${ac} ct`);
    // kolor nuty mówi przede wszystkim o dźwięku; drobne przesunięcia w czasie trafiają do oceny rytmu i podpowiedzi
    if (res.onset !== null && Math.abs(res.onset) > Math.max(LIMITS.goodOnset, e.len * 0.12)) {
      res.tips.push(res.onset > 0 ? 'za późno' : 'za wcześnie');
      if (g === 'good' && Math.abs(res.onset) > Math.max(LIMITS.lateOnset, e.len * 0.35)) g = 'ok';
    }
    if (res.held < LIMITS.minHeld) { res.tips.push('za krótko'); if (g === 'good') g = 'ok'; }
    res.grade = g;
    return res;
  });
}

/**
 * Ocena całego przebiegu (albo jego początku – w trakcie gry). Automatycznie wyrównuje stałe opóźnienie
 * sprzętu (maks. ±80 ms), żeby nie karać za nie rytmu.
 */
export function evaluate(exp: Expected[], frames: Frame[], shift = 0): NoteResult[] {
  const first = judgeAll(exp, frames, shift);
  const devs = first.map(r => r.onset).filter((d): d is number => d !== null);
  const lag = devs.length >= 4 ? median(devs) : 0;
  const extra = Math.max(-0.08, Math.min(0.08, lag));
  if (Math.abs(extra) < 0.01) return first;
  return judgeAll(exp, frames, shift + extra);
}

export interface Summary {
  total: number;
  /** 0–100 */
  score: number; notes: number; intonation: number; rhythm: number;
  counts: Record<Grade, number>;
  /** średnie spóźnienie (+) / przyspieszenie (−) wejść, s */
  lag: number;
  /** najsłabsze takty (indeksy), posortowane wg kolejności w utworze */
  weak: number[];
}

export function summarize(res: NoteResult[]): Summary {
  const counts: Record<Grade, number> = { good: 0, ok: 0, bad: 0, miss: 0 };
  res.forEach(r => counts[r.grade]++);
  const N = res.length || 1;
  // trafiony dźwięk = do 50 centów od celu (bardziej fałszywe próby liczą się jako błąd)
  const right = res.filter(r => r.cents !== null && Math.abs(r.cents) < 50);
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
  const lag = timed.length ? median(timed.map(r => r.onset!)) : 0;
  return { total: res.length, score: pct(score), notes: pct(notes), intonation: pct(inton), rhythm: pct(rhythm), counts, weak, lag };
}

/** Łączy sąsiednie takty w zakresy, np. [3,4,7] → [[3,4],[7,7]]. */
export function ranges(ms: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const m of ms) { const l = out[out.length - 1]; if (l && m === l[1] + 1) l[1] = m; else out.push([m, m]); }
  return out;
}
