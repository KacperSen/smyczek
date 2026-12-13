// Nasłuch mikrofonu w trybie nauki: co ~15 ms pomiar wysokości i głośności.
import { audio } from '../audio/synth';
import { measure, rmsOf, type Frame } from './analyze';

const WIN = 1024;

export interface Listener {
  frames: Frame[];
  /** ostatni pomiar (także przed startem – do stroika) */
  last: Frame | null;
  /** szacowane stałe opóźnienie (głośnik + mikrofon), s */
  latency: number;
  /** od tej chwili (czas AudioContext) liczone są czasy pomiarów */
  begin(t0: number): void;
  close(): void;
}

export async function listen(): Promise<Listener> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const a = audio(), src = a.createMediaStreamSource(stream), an = a.createAnalyser();
  an.fftSize = WIN; src.connect(an);
  const buf = new Float32Array(WIN), half = WIN / a.sampleRate / 2;
  const input = (stream.getAudioTracks()[0]?.getSettings() as { latency?: number }).latency;
  const latency = (a.outputLatency || 0) + (a.baseLatency || 0) + (typeof input === 'number' ? input : 0.012);
  let t0 = Infinity, noise: number[] = [];
  const L: Listener = {
    frames: [], last: null, latency,
    begin(t) { t0 = t; },
    close() { clearInterval(timer); src.disconnect(); stream.getTracks().forEach(t => t.stop()); },
  };
  const timer = window.setInterval(() => {
    an.getFloatTimeDomainData(buf);
    const t = a.currentTime - half;
    // przed startem: poziom szumu tła (najcichsze pomiary)
    if (t < t0 - 0.05) { noise.push(rmsOf(buf)); if (noise.length > 40) noise.shift(); }
    const floor = noise.length ? Math.min(0.02, [...noise].sort((x, y) => x - y)[noise.length >> 2]) : 0.004;
    const f = measure(buf, a.sampleRate, t - t0, floor);
    L.last = f;
    if (t >= t0 - 0.05) L.frames.push(f);
  }, 15);
  return L;
}
