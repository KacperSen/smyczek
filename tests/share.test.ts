// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodeHash, encodeHash } from '../src/io/share';
import { measureCount } from '../src/model/music';
import { demo } from '../src/model/normalize';

describe('link do utworu', () => {
  it('kodowanie i odczyt', async () => {
    const h = await encodeHash(demo());
    expect(h.startsWith('z=')).toBe(true);
    expect(await decodeHash('#' + h)).toEqual(demo());
  });
  it('otwiera stary link (format 1)', async () => {
    const url = readFileSync(resolve(import.meta.dirname, 'fixtures/v1-link.txt'), 'utf8').trim();
    const s = (await decodeHash(url.slice(url.indexOf('#'))))!;
    expect(s.parts[0].notes).toHaveLength(31);
    expect(measureCount(s)).toBe(9);
  });
  it('ignoruje zwykłe kotwice, odrzuca uszkodzone linki', async () => {
    expect(await decodeHash('#pomoc')).toBeNull();
    await expect(decodeHash('#z=abc')).rejects.toThrow();
  });
});
