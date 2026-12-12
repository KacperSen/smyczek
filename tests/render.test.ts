import { describe, expect, it } from 'vitest';
import { renderScore } from '../src/render/score';
import { demo, normalize } from '../src/model/normalize';

const opts = { width: 900, active: 0, inSel: () => false, names: true, fing: true };

describe('rysowanie', () => {
  it('rysuje każdą nutę dokładnie raz', () => {
    const r = renderScore(demo(), opts);
    expect(r.svg.match(/class="nt/g)).toHaveLength(demo().parts[0].notes.length);
    expect(r.systems.length).toBeGreaterThan(0);
  });
  it('duet: dwie pięciolinie w każdym systemie, nuty w tym samym momencie są pod sobą', () => {
    const s = normalize({ version: 2, tempo: 90, ts: [4, 4], key: 0, marks: { 1: { key: 3 } }, parts: [
      { name: 'A', notes: [{ step: 4, dur: 8, acc: 0 }, { step: 4, dur: 8, acc: 1 }, { step: 4, dur: 16, acc: 0 }, { step: 4, dur: 32, acc: 0 }] },
      { name: 'B', notes: [{ step: 2, dur: 16, acc: 0 }, { step: 2, dur: 4, acc: 0 }, { step: 2, dur: 4, acc: 0 }, { step: 2, dur: 8, acc: 0 }, { step: 2, dur: 32, acc: 0 }] },
    ] })!;
    const r = renderScore(s, opts);
    expect(r.sysH).toBe(2 * 238);
    const st = r.systems[0].staves;
    expect(st).toHaveLength(2);
    const x = (p: number, i: number) => st[p].heads.find(h => h.i === i)!.x;
    expect(x(0, 0)).toBeCloseTo(x(1, 0));   // początek taktu
    expect(x(0, 2)).toBeCloseTo(x(1, 1));   // trzecia miara
    expect(x(0, 3)).toBeCloseTo(x(1, 4));   // takt 2
    expect(r.svg).toContain('class="pname on"');
  });
});
