/** Turns any picture the browser can open (PNG, JPG, WebP, SVG) into a small PNG. */
export async function toPng(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file), svg = file.type === 'image/svg+xml';
  try {
    const img = new Image(); img.src = url; await img.decode().catch(() => { throw new Error('This picture could not be opened. Try a PNG or JPG file.'); });
    const w = img.naturalWidth || 512, h = img.naturalHeight || 512;
    for (const side of [600, 400, 256]) {
      const k = svg ? side / Math.max(w, h) : Math.min(1, side / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png')); if (b && b.size <= 400_000) return b;
    }
    throw new Error('This picture could not be made small enough. Try another one.');
  } finally { URL.revokeObjectURL(url); }
}
