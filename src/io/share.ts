// Link do utworu: JSON skompresowany deflate i zapisany w base64url po znaku „#z=”.
import { normalize, serialize } from '../model/normalize';
import type { Score } from '../model/types';

export function bytesB64(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 0x8000)));
  return btoa(s);
}
export const b64u = (buf: ArrayBuffer | Uint8Array) => bytesB64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function fromB64u(s: string): Uint8Array {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  const bin = atob(s), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

async function pipe(data: BlobPart, stream: CompressionStream | DecompressionStream): Promise<ArrayBuffer> {
  return new Response(new Response(data as BodyInit).body!.pipeThrough(stream)).arrayBuffer();
}
export const inflateRaw = async (bytes: Uint8Array) => new Uint8Array(await pipe(bytes as BlobPart, new DecompressionStream('deflate-raw')));

/** Część linku po „#”. */
export async function encodeHash(score: Score): Promise<string> {
  const json = JSON.stringify(serialize(score));
  try { return 'z=' + b64u(await pipe(json, new CompressionStream('deflate-raw'))); }
  catch { return 'j=' + b64u(new TextEncoder().encode(json)); }
}

/** Odczyt utworu z „#z=…” albo „#j=…”; null, gdy to nie jest link do utworu. Rzuca błąd przy uszkodzonym linku. */
export async function decodeHash(hash: string): Promise<Score | null> {
  const h = hash.replace(/^#/, '');
  if (!/^[zj]=/.test(h)) return null;
  const bytes = fromB64u(h.slice(2));
  const json = h[0] === 'z' ? new TextDecoder().decode(await inflateRaw(bytes)) : new TextDecoder().decode(bytes);
  const s = normalize(JSON.parse(json));
  if (!s) throw new Error('Nieprawidłowy utwór');
  return s;
}
