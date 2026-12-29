import type { Region } from '../types';
import { useApp } from './api';
// The flattened page is always 1640 x 2320 px with the corner markers' centres 70 px from its edges (see ocr-service/app/page.py).
const W = 1640, H = 2320, PAD = 70;
export function Crop({ page, region, note }: { page: string; region: Region; note?: string }) {
  const { api } = useApp(), xs = region.cells.map((c) => c.x), last = region.cells.at(-1)!, cell = region.cells[0]!;
  const x = PAD + Math.min(...xs) * (W - 2 * PAD) - 60, w = (last.x + last.w - Math.min(...xs)) * (W - 2 * PAD) + 120, y = PAD + cell.y * (H - 2 * PAD) - 34, h = cell.h * (H - 2 * PAD) + 68;
  return <div className="ms-crop" style={{ aspectRatio: `${w} / ${h}`, '--r': w / h } as React.CSSProperties}><img src={`${api}/scans/${page}/image`} alt={note ?? 'Handwritten answer'} style={{ width: `${(W / w) * 100}%`, left: `${(-x / w) * 100}%`, top: `${(-y / h) * 100}%` }} /></div>;
}
