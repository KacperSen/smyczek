// Prosty syntezator skrzypiec na Web Audio.
import { clamp } from '../model/music';

let ac: AudioContext | null = null;
export function audio(): AudioContext {
  ac = ac || new (window.AudioContext || (window as any).webkitAudioContext)();
  if (ac.state === 'suspended') ac.resume();
  return ac;
}
export const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

export function output(gain = 0.5): GainNode {
  const a = audio(), out = a.createGain(); out.gain.value = gain; out.connect(a.destination); return out;
}

export interface VoiceOpts { pizz?: boolean; trill?: number | null; accent?: boolean }

export function voice(midi: number, t: number, d: number, out: AudioNode, vol = 0.8, o: VoiceOpts = {}): void {
  const a = audio(), f = hz(midi);
  if (o.pizz) {
    const osc = a.createOscillator(), lp = a.createBiquadFilter(), g = a.createGain();
    osc.type = 'triangle'; osc.frequency.value = f; lp.type = 'lowpass'; lp.frequency.value = Math.min(4000, f * 5);
    const dec = clamp(d, 0.25, 0.9);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5 * vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
    osc.connect(lp); lp.connect(g); g.connect(out); osc.start(t); osc.stop(t + dec + 0.02);
    return;
  }
  const g = a.createGain(), lp = a.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = Math.min(5000, f * (5 + vol * 3)); lp.Q.value = 0.7;
  const body = a.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 2800; body.gain.value = 4; body.Q.value = 1;
  const o1 = a.createOscillator(), o2 = a.createOscillator();
  o1.type = o2.type = 'sawtooth'; o1.frequency.value = o2.frequency.value = f; o2.detune.value = 6;
  if (o.trill) {
    const f2 = hz(o.trill); let alt = false;
    for (let tt = t + 0.06; tt < t + d - 0.03; tt += 0.065) { alt = !alt; const v = alt ? f2 : f; o1.frequency.setValueAtTime(v, tt); o2.frequency.setValueAtTime(v, tt); }
  }
  const lfo = a.createOscillator(), lg = a.createGain();
  lfo.frequency.value = 5.6; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(o.trill ? 0 : f * 0.006, t + Math.min(0.4, d * 0.7));
  lfo.connect(lg); lg.connect(o1.frequency); lg.connect(o2.frequency);
  o1.connect(lp); o2.connect(lp); lp.connect(body); body.connect(g); g.connect(out);
  const atk = Math.min(o.accent ? 0.02 : 0.07, d * 0.3), rel = Math.min(0.08, d * 0.3), end = t + d, pk = 0.2 * vol;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(o.accent ? pk * 1.8 : pk, t + atk);
  if (o.accent) g.gain.linearRampToValueAtTime(pk, Math.max(t + atk + 0.005, Math.min(end - rel, t + atk + 0.12)));
  g.gain.linearRampToValueAtTime(pk * 0.85, Math.max(t + atk + 0.01, end - rel));
  g.gain.linearRampToValueAtTime(0, end);
  [o1, o2, lfo].forEach(x => { x.start(t); x.stop(end + 0.05); });
}

export function click(t: number, accent: boolean, out?: AudioNode): void {
  const a = audio(), o = a.createOscillator(), g = a.createGain();
  o.type = 'square'; o.frequency.value = accent ? 1760 : 1175;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(accent ? 0.3 : 0.18, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g); g.connect(out || a.destination); o.start(t); o.stop(t + 0.06);
}
