/** One brand colour in, a readable light and dark palette out. Pure, so the server and the preview in Setup agree. */
export const DEFAULT_COLOR = '#17594a';
export const isHex = (c: string) => /^#[0-9a-f]{6}$/i.test(c);
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** a, with the share t of b mixed in. */
const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, '0')).join(''); };
const lum = (h: string) => { const [r, g, b] = rgb(h).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Moves c towards black or white until it can be read as text on bg. */
const readable = (c: string, bg: string, to: string) => { let out = c; for (let t = 0.04; contrast(out, bg) < 4.5 && t <= 1; t += 0.04) out = mix(c, to, t); return out; };

export type Tone = { brand: string; on: string; soft: string };
export function themeOf(color: string): { light: Tone; dark: Tone } {
  const c = isHex(color) ? color.toLowerCase() : DEFAULT_COLOR, soft = mix(c, '#ffffff', 0.88), deep = mix(c, '#172130', 0.78);
  return { light: { brand: readable(c, soft, '#000000'), on: '#ffffff', soft }, dark: { brand: readable(c, deep, '#ffffff'), on: '#0b1411', soft: deep } };
}
/** CSS that recolours the app. Empty for the default colour, whose palette is in styles.css. */
export function themeCss(color: string) {
  if (!isHex(color) || color.toLowerCase() === DEFAULT_COLOR) return '';
  const { light, dark } = themeOf(color), set = (t: Tone) => `--brand:${t.brand};--on-brand:${t.on};--brand-soft:${t.soft}`;
  return `html:root{${set(light)};--gate:${light.brand}}@media (prefers-color-scheme:dark){html:root:not([data-theme=light]){${set(dark)}}}html:root[data-theme=dark]{${set(dark)}}`;
}
