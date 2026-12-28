'use client';
import { Field, Sheet } from '@nexvora/ui'; import { useRouter } from 'next/navigation'; import { uploadImport } from '@/lib/actions'; import { useAct } from '@/lib/use';
export function ImportSheet({ kind, championship, onClose }: { kind: 'students' | 'marks'; championship: string; onClose: () => void }) {
  const [busy, act] = useAct(), router = useRouter();
  return <Sheet title={kind === 'students' ? 'Import students' : 'Import marks'} onClose={onClose} onSubmit={async (f) => { const r = await act(() => uploadImport(championship, kind, f)); if (r) { onClose(); setTimeout(() => router.push(`/import/${r.data}`), 80); } }} foot={<button className="x-btn p" disabled={busy}>{busy ? 'Reading the file' : 'Check the file'}</button>}><div className="x-stack">
    <p>{kind === 'students' ? 'Use an Excel or CSV file with name, centre code, level and shift. Roll number, date of birth and guardian are optional.' : 'Use an Excel or CSV file with roll number and marks. A results file from the scanner works too.'}</p><a className="x-link" href={`/api/template/${kind}`}>Download the Excel template</a><Field label="File"><input className="x-in" style={{ paddingBlock: 9 }} type="file" name="file" accept=".xlsx,.csv" required /></Field><p className="x-soft x-sm">You will see every row that has a problem before anything is saved.</p></div></Sheet>;
}
