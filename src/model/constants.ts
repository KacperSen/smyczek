import type { Dur, Dyn, TimeSig } from './types';

export const MIN_STEP = -3, MAX_STEP = 24;          // G3 … A7 (zakres skrzypiec przy wstawianiu)
export const NAMES = ['c', 'd', 'e', 'f', 'g', 'a', 'h'];
export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];   // nazwy angielskie (MusicXML)
export const SEMI = [0, 2, 4, 5, 7, 9, 11];
export const DURS: { t: Dur; n: string; k: string }[] = [
  { t: 32, n: 'Cała nuta', k: '1' }, { t: 16, n: 'Półnuta', k: '2' }, { t: 8, n: 'Ćwierćnuta', k: '3' },
  { t: 4, n: 'Ósemka', k: '4' }, { t: 2, n: 'Szesnastka', k: '5' },
];
export const DUR_SET = new Set<number>(DURS.map(d => d.t));
export const DUR_NAME: Record<number, string> = Object.fromEntries(DURS.map(d => [d.t, d.n.toLowerCase()]));
export const STRINGS: [number, 'G' | 'D' | 'A' | 'E'][] = [[76, 'E'], [69, 'A'], [62, 'D'], [55, 'G']];
export const KEYS: [number, string][] = [[0, 'C-dur / a-moll'], [1, 'G-dur / e-moll'], [2, 'D-dur / h-moll'], [3, 'A-dur / fis-moll'], [4, 'E-dur / cis-moll'],
  [5, 'H-dur / gis-moll'], [6, 'Fis-dur / dis-moll'], [-1, 'F-dur / d-moll'], [-2, 'B-dur / g-moll'], [-3, 'Es-dur / c-moll'],
  [-4, 'As-dur / f-moll'], [-5, 'Des-dur / b-moll'], [-6, 'Ges-dur / es-moll']];
export const TIME_SIGS: TimeSig[] = [[2, 4], [3, 4], [4, 4], [5, 4], [2, 2], [3, 8], [6, 8], [9, 8], [12, 8]];
export const SHARP_L = [3, 0, 4, 1, 5, 2, 6], FLAT_L = [6, 2, 5, 1, 4, 0, 3];   // kolejność liter znaków przykluczowych
export const SHARP_S = [10, 7, 11, 8, 5, 9, 6], FLAT_S = [6, 9, 5, 8, 4, 7, 3]; // ich położenie na pięciolinii
export const DYN_VOL: Record<Dyn, number> = { pp: .35, p: .5, mp: .65, mf: .8, f: 1, ff: 1.2 };
export const POS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
export const INTERVALS: [string, number, number][] = [['sekunda mała', 1, 1], ['sekunda wielka', 1, 2], ['tercja mała', 2, 3], ['tercja wielka', 2, 4], ['kwarta czysta', 3, 5],
  ['kwarta zwiększona', 3, 6], ['kwinta czysta', 4, 7], ['seksta mała', 5, 8], ['seksta wielka', 5, 9], ['septyma mała', 6, 10], ['septyma wielka', 6, 11], ['oktawa', 7, 12]];
export const CHROM = ['C', 'Cis', 'D', 'Dis', 'E', 'F', 'Fis', 'G', 'Gis', 'A', 'B', 'H'];
export const EPS = 1e-6;
export const MAX_PARTS = 4;

export const keyLabel = (v: number) => {
  const n = KEYS.find(k => k[0] === v)?.[1] ?? '';
  return n + (v ? ` (${Math.abs(v)}${v > 0 ? '♯' : '♭'})` : '');
};
