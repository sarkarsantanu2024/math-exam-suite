import { Plus, Trash2 } from 'lucide-react';
import { nth, type Band } from '../own';
/** Marks ranges and the grade each one earns, written like the printed grade chart. */
export function Bands({ bands, max, onChange }: { bands: Band[]; max: number; onChange: (b: Band[]) => void }) {
  const put = (i: number, p: Partial<Band>) => onChange(bands.map((b, k) => (k === i ? { ...b, ...p } : b))), last = bands.at(-1);
  return <div className="x-stack tight">{bands.map((b, i) => <div key={i} className="ms-band"><b>{nth(b.position)}</b><input className="x-in x-num" type="number" min={0} max={max} step="any" required aria-label={`${nth(b.position)} from`} value={Number.isNaN(b.min) ? '' : b.min} onChange={(e) => put(i, { min: e.target.valueAsNumber })} /><span className="x-soft">to</span><input className="x-in x-num" type="number" min={0} max={max} step="any" required aria-label={`${nth(b.position)} to`} value={Number.isNaN(b.max) ? '' : b.max} onChange={(e) => put(i, { max: e.target.valueAsNumber })} /><button type="button" className="x-icon" aria-label={`Remove ${nth(b.position)}`} onClick={() => onChange(bands.filter((_, k) => k !== i).map((x, k) => ({ ...x, position: k + 1 })))}><Trash2 size={17} /></button></div>)}
    {bands.length < 20 && (!last || last.min > 0) && <button type="button" className="x-btn s" style={{ justifySelf: 'start' }} onClick={() => onChange([...bands, { position: bands.length + 1, min: NaN, max: last ? last.min - 1 : max }])}><Plus size={16} />Add grade</button>}</div>;
}
