// Model utworu. Wysokość dźwięku zapisujemy jako „krok diatoniczny” (C4 = 0, D4 = 1 … C5 = 7),
// a `acc` to rzeczywiste podwyższenie/obniżenie dźwięku (-1, 0, 1) – niezależnie od tonacji.
// Wartości rytmiczne liczymy w trzydziestodwójkach: cała = 32, półnuta = 16 … szesnastka = 2.

export type Dur = 32 | 16 | 8 | 4 | 2;
export type Dyn = 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff';
export type TimeSig = [number, number];

export interface Note {
  step: number;
  dur: Dur;
  acc: number;
  dot?: boolean;
  tup?: boolean;          // triola (2/3 wartości)
  rest?: boolean;
  slur?: boolean;         // łuk do następnej nuty (ta sama wysokość = łuk wiązania)
  stacc?: boolean;
  accent?: boolean;
  hp?: '<' | '>';         // widełki do następnej nuty
  orn?: 'tr';
  bow?: 'down' | 'up';
  dyn?: Dyn;
  tech?: 'pizz' | 'arco';
  fing?: string;          // '0'–'4'
  str?: 'G' | 'D' | 'A' | 'E';
  pos?: string;           // 'I'–'VII'
}

export interface Part {
  name: string;
  notes: Note[];
}

// Oznaczenia, które dotyczą całego taktu we wszystkich pięcioliniach.
export interface MeasureMark {
  key?: number;           // zmiana tonacji od tego taktu (-6…6)
  ts?: TimeSig;           // zmiana metrum od tego taktu
  repStart?: boolean;
  repEnd?: boolean;
  volta?: 1 | 2;
}

export interface Score {
  version: 2;
  title: string;
  composer: string;
  tempo: number;
  ts: TimeSig;            // metrum na początku
  key: number;            // tonacja na początku
  parts: Part[];
  marks: Record<number, MeasureMark>;   // numer taktu (od 0) → oznaczenia
}

// Takt wyliczony dla jednej pięciolinii.
export interface Measure {
  idx: number[];          // indeksy nut tej pięciolinii
  ticks: number;          // suma wartości nut
  len: number;            // pełna długość taktu wg metrum
  key: number;
  ts: TimeSig;
  keyChanged: boolean;    // tonacja inna niż w poprzednim takcie
  prevKey: number;
  tsChanged: boolean;
  repStart: boolean;
  repEnd: boolean;
  volta: 0 | 1 | 2;
}

// Wynik analizy nut: pokazywane znaki chromatyczne i faktyczne podwyższenie.
export interface NoteInfo {
  eff: number;                    // rzeczywiste podwyższenie
  show: null | 'nat' | 1 | -1;    // znak do narysowania przed nutą
  m: number;                      // numer taktu
}
