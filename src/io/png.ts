// Eksport nut do obrazu PNG: SVG z wbudowanymi stylami i czcionką → canvas.
import { bytesB64 } from './share';

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export async function scoreToPNG(src: SVGSVGElement, title: string, composer: string): Promise<Blob> {
  const W = +src.getAttribute('width')!, H = +src.getAttribute('height')!;
  const cs = getComputedStyle(document.documentElement);
  const val = (s: string) => s.replace(/var\((--[\w-]+)\)/g, (_m, v) => cs.getPropertyValue(v).trim());
  let css = '';
  for (const sh of Array.from(document.styleSheets)) {
    let rules: CSSRuleList; try { rules = sh.cssRules; } catch { continue; }
    for (const r of Array.from(rules)) {
      const sel = (r as CSSStyleRule).selectorText;
      if (sel && sel.includes('#score')) css += r.cssText.replace(/#score\s+/g, '').replace(/#score/g, 'svg') + '\n';
    }
  }
  try {
    const fc = await (await fetch('https://fonts.googleapis.com/css2?family=Noto+Music&text=' + encodeURIComponent('𝄞♩'))).text();
    const url = fc.match(/url\((https:[^)]+)\)/)?.[1];
    if (url) css += `@font-face{font-family:"Noto Music";src:url(data:font/woff2;base64,${bytesB64(await (await fetch(url)).arrayBuffer())})}\n`;
  } catch { /* bez czcionki klucz narysuje się czcionką systemową */ }
  const inner = src.innerHTML.replace(/<g id="ghost"[^>]*><\/g>/, '').replace(/<rect class="hit"[^>]*\/>/g, '').replace(/<rect class="hit"[^>]*><\/rect>/g, '');
  const HEAD = 90;
  const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="${W + 40}" height="${H + HEAD + 30}" viewBox="0 0 ${W + 40} ${H + HEAD + 30}">
    <style>${val(css)}</style><rect width="100%" height="100%" fill="#ffffff"/>
    <text x="${(W + 40) / 2}" y="46" text-anchor="middle" font-family="Fraunces, Georgia, serif" font-weight="600" font-size="30" fill="#1f1b17">${esc(title)}</text>
    <text x="${W + 14}" y="76" text-anchor="end" font-family="Georgia, serif" font-style="italic" font-size="14" fill="#7a7066">${esc(composer)}</text>
    <g transform="translate(20 ${HEAD})">${val(inner)}</g></svg>`;
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(doc); });
  const scale = 2, c = document.createElement('canvas');
  c.width = (W + 40) * scale; c.height = (H + HEAD + 30) * scale;
  const ctx = c.getContext('2d')!; ctx.scale(scale, scale); ctx.drawImage(img, 0, 0);
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('PNG'))), 'image/png'));
}
