'use client';
// Pictures wait in IndexedDB until the server has them, so a dropped connection or a closed tab loses nothing.
// Each picture keeps its own id; the server accepts an id only once, so a repeated upload cannot create a second page.
export type Waiting = { id: string; owner: string; name: string; blob: Blob; at: number; error?: string; /** code of the student page scanned before a sheet without a name */ student?: string; retake?: boolean; /** one Start to Stop at the camera */ batch?: string; heldOn?: string; /** the page with the student's details */ cover?: boolean };
const open = () => new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('mathscan', 1); r.onupgradeneeded = () => r.result.createObjectStore('scans', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> { const d = await open(); return new Promise((ok, no) => { const t = d.transaction('scans', mode), r = fn(t.objectStore('scans')); t.oncomplete = () => { d.close(); ok(r.result); }; t.onerror = t.onabort = () => { d.close(); no(t.error); }; }); }
export const waiting = async (owner: string) => (await tx<Waiting[]>('readonly', (s) => s.getAll())).filter((w) => w.owner === owner).sort((a, b) => a.at - b.at);
export const keep = (w: Waiting) => tx('readwrite', (s) => s.put(w));
export const drop = (id: string) => tx('readwrite', (s) => s.delete(id));
/** Phone photos are often 5 to 12 MB. 3000 px on the long side is more than the reader uses and stays under every host's upload limit. */
export async function shrink(b: Blob): Promise<Blob> {
  if (!b.type.startsWith('image/') || b.size < 2.5e6) return b;
  try { const m = await createImageBitmap(b), k = Math.min(1, 3000 / Math.max(m.width, m.height)), c = document.createElement('canvas'); c.width = Math.round(m.width * k); c.height = Math.round(m.height * k); c.getContext('2d')!.drawImage(m, 0, 0, c.width, c.height); m.close(); const out = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.88)); return out && out.size < b.size ? out : b; } catch { return b; }
}
export const newId = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
