'use client';
// Reads a QR code on the phone itself, so the student's name appears at once and without a connection.
let native: { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> } | null | undefined;
let canvas: HTMLCanvasElement | null = null;
const js = () => import('jsqr').then((m) => m.default);
/** `max`: longest side looked at. Small for the live picture, large for a photo with the small code of an answer sheet. */
export async function readQr(src: HTMLVideoElement | ImageBitmap, max: number): Promise<string | null> {
  const w = 'videoWidth' in src ? src.videoWidth : src.width, h = 'videoHeight' in src ? src.videoHeight : src.height; if (!w || !h) return null;
  if (native === undefined) { const D = (globalThis as any).BarcodeDetector; native = null; try { if (D && (await D.getSupportedFormats()).includes('qr_code')) native = new D({ formats: ['qr_code'] }); } catch {} }
  const k = Math.min(1, max / Math.max(w, h)), c = (canvas ??= document.createElement('canvas')); c.width = Math.round(w * k); c.height = Math.round(h * k); const x = c.getContext('2d', { willReadFrequently: true })!; x.drawImage(src, 0, 0, c.width, c.height);
  if (native) { try { const all = await native.detect(c), hit = all.find((r) => r.rawValue.startsWith('MS1')) ?? all[0]; if (hit) return hit.rawValue; } catch { native = null; } }
  const d = x.getImageData(0, 0, c.width, c.height); return (await js())(d.data, d.width, d.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
}
export async function readQrFrom(b: Blob) { try { const m = await createImageBitmap(b); try { return await readQr(m, 2000); } finally { m.close(); } } catch { return null; } }
