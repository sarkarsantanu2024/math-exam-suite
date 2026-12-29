import type { Region } from '../types';
import { useApp } from './api';
// The flattened page is always 1640 x 2320 px with the corner markers' centres 70 px from its edges (see ocr-service/app/page.py).
const FLAT = { w: 1640, h: 2320, pad: 70 };
export function Crop({ page, region, note }: { page: string; region: Region; note?: string }) {
  const f = region.free, W = f?.w ?? FLAT.w, H = f?.h ?? FLAT.h, PAD = f ? 0 : FLAT.pad, edge = f ? 30 : 60, whole = !!f && region.cells[0]!.w === 1; // a part marked by hand shows the whole page
  const { api } = useApp(), xs = region.cells.map((c) => c.x), last = region.cells.at(-1)!, cell = region.cells[0]!;
  const x = PAD + Math.min(...xs) * (W - 2 * PAD) - (whole ? 0 : edge), w = (last.x + last.w - Math.min(...xs)) * (W - 2 * PAD) + (whole ? 0 : edge * 2), y = PAD + cell.y * (H - 2 * PAD) - (whole ? 0 : 34), h = cell.h * (H - 2 * PAD) + (whole ? 0 : 68);
  return <div className={`ms-crop${whole ? ' whole' : ''}`} style={{ aspectRatio: `${w} / ${h}`, '--r': w / h } as React.CSSProperties}><img src={`${api}/scans/${page}/image`} alt={note ?? 'Handwritten answer'} style={{ width: `${(W / w) * 100}%`, left: `${(-x / w) * 100}%`, top: `${(-y / h) * 100}%` }} /></div>;
}
