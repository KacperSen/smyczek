// Stroik (mikrofon + autokorelacja) i niezależny metronom.
import { audio, click, hz, output, voice } from '../audio/synth';
import { clamp, midiName } from '../model/music';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;

export function detectPitch(b: Float32Array, sr: number): number {
  let rms = 0; for (let i = 0; i < b.length; i++) rms += b[i] * b[i];
  if (Math.sqrt(rms / b.length) < 0.01) return -1;
  let r1 = 0, r2 = b.length - 1; const th = 0.2;
  for (let i = 0; i < b.length / 2; i++) if (Math.abs(b[i]) < th) { r1 = i; break; }
  for (let i = 1; i < b.length / 2; i++) if (Math.abs(b[b.length - i]) < th) { r2 = b.length - i; break; }
  const x = b.slice(r1, r2), n = x.length, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < n - i; j++) s += x[j] * x[j + i]; c[i] = s; }
  let d = 0; while (d < n - 1 && c[d] > c[d + 1]) d++;
  let mx = -1, mp = -1; for (let i = d; i < n; i++) if (c[i] > mx) { mx = c[i]; mp = i; }
  if (mp <= 0 || mp >= n - 1) return -1;
  const a2 = (c[mp - 1] + c[mp + 1] - 2 * c[mp]) / 2, b2 = (c[mp + 1] - c[mp - 1]) / 2;
  const T0 = a2 ? mp - b2 / (2 * a2) : mp;
  return sr / T0;
}

export function setupTools(getTempo: () => number, getBeats: () => number): void {
  let tuner: { stream: MediaStream; an: AnalyserNode; buf: Float32Array<ArrayBuffer>; timer: number } | null = null;
  let hist: number[] = [];
  let metro: number | null = null;
  const strings = $('#tnStrings');
  ([[55, 'G'], [62, 'D'], [69, 'A'], [76, 'E']] as const).forEach(([m, s]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn'; b.dataset.m = String(m);
    b.innerHTML = `<b>${s}</b><small>${hz(m).toFixed(0)} Hz</small>`;
    b.onclick = () => voice(m, audio().currentTime + 0.02, 2.2, output(0.5), 0.8);
    strings.appendChild(b);
  });
  const tick = () => {
    if (!tuner) return;
    tuner.an.getFloatTimeDomainData(tuner.buf);
    const f = detectPitch(tuner.buf, audio().sampleRate);
    if (f > 150 && f < 2500) { hist.push(f); if (hist.length > 5) hist.shift(); }
    else if (f < 0) hist = [];
    if (hist.length >= 3) {
      const med = [...hist].sort((a, b) => a - b)[hist.length >> 1];
      const mf = 69 + 12 * Math.log2(med / 440), m = Math.round(mf), cents = Math.round((mf - m) * 100);
      $('#tnNote').textContent = midiName(m);
      $('#tnNeedle').style.left = `${50 + clamp(cents, -50, 50)}%`;
      const ok = Math.abs(cents) <= 5;
      $('#tnInfo').innerHTML = `${med.toFixed(1)} Hz · ${ok ? '<b style="color:var(--ok)">w stroju</b>' : cents < 0 ? `za nisko o ${-cents} ct` : `za wysoko o ${cents} ct`}`;
      strings.querySelectorAll<HTMLElement>('.btn').forEach(b => b.classList.toggle('on', Math.abs(+b.dataset.m! - mf) < 1.5));
    } else strings.querySelectorAll('.btn').forEach(b => b.classList.remove('on'));
    tuner.timer = window.setTimeout(tick, 60);
  };
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const a = audio(), src = a.createMediaStreamSource(stream), an = a.createAnalyser();
      an.fftSize = 2048; src.connect(an);
      tuner = { stream, an, buf: new Float32Array(an.fftSize), timer: 0 };
      $('#tnMic').textContent = 'Wyłącz mikrofon';
      $('#tnInfo').textContent = 'Zagraj pustą strunę…';
      tick();
    } catch {
      $('#tnInfo').textContent = 'Brak dostępu do mikrofonu. Zezwól na mikrofon w przeglądarce i spróbuj ponownie.';
    }
  };
  const stop = () => {
    if (!tuner) return;
    clearTimeout(tuner.timer); tuner.stream.getTracks().forEach(t => t.stop()); tuner = null; hist = [];
    $('#tnMic').textContent = 'Włącz mikrofon'; $('#tnNote').textContent = '–'; $('#tnNeedle').style.left = '50%';
    $('#tnInfo').textContent = 'Włącz mikrofon i zagraj pustą strunę.';
    strings.querySelectorAll('.btn').forEach(b => b.classList.remove('on'));
  };
  const dots = (active = -1) => {
    const n = +$<HTMLSelectElement>('#mtBeats').value;
    $('#mtDots').innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i === active ? 'on' : ''}${i === 0 ? ' first' : ''}"></i>`).join('');
  };
  const metroStart = () => {
    const a = audio(); let next = a.currentTime + 0.1, beat = 0;
    const t = () => {
      const bpm = +$<HTMLInputElement>('#mtTempo').value, n = +$<HTMLSelectElement>('#mtBeats').value;
      while (next < a.currentTime + 0.12) {
        const b = beat % n; click(next, b === 0);
        setTimeout(() => metro && dots(b), Math.max(0, (next - a.currentTime) * 1000));
        next += 60 / bpm; beat++;
      }
    };
    t(); metro = window.setInterval(t, 25);
    $('#mtGo').textContent = 'Stop';
  };
  const metroStop = () => { if (metro) clearInterval(metro); metro = null; $('#mtGo').textContent = 'Start'; dots(); };

  $('#toolsBtn').addEventListener('click', () => {
    $<HTMLInputElement>('#mtTempo').value = String(getTempo()); $('#mtVal').textContent = String(getTempo());
    const beats = getBeats(); $<HTMLSelectElement>('#mtBeats').value = [2, 3, 4, 6].includes(beats) ? String(beats) : '4';
    dots(); $<HTMLDialogElement>('#toolDlg').showModal();
  });
  $('#tnMic').addEventListener('click', () => (tuner ? stop() : start()));
  $<HTMLInputElement>('#mtTempo').oninput = e => { $('#mtVal').textContent = (e.target as HTMLInputElement).value; };
  $<HTMLSelectElement>('#mtBeats').onchange = () => dots();
  $('#mtGo').addEventListener('click', () => (metro ? metroStop() : metroStart()));
  $('#toolDlg').addEventListener('close', () => { stop(); metroStop(); });
}
