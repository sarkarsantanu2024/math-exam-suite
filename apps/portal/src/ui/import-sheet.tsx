'use client';
import { afterClose, Field, Sheet } from '@nexvora/ui'; import { useRouter } from 'next/navigation'; import { uploadImport } from '@/lib/actions'; import { useAct } from '@/lib/use';
/** Old .xls and .ods can be picked too: the answer says how to save them, which is clearer than a greyed-out file. */
export const FILES = '.xlsx,.csv,.tsv,.txt,.xls,.ods';
export function ImportSheet({ kind, championship, onClose }: { kind: 'students' | 'marks'; championship: string; onClose: () => void }) {
  const [busy, act] = useAct(), router = useRouter();
  return <Sheet title={kind === 'students' ? 'Import students' : 'Import marks'} onClose={onClose} onSubmit={async (f) => { const r = await act(() => uploadImport(championship, kind, f)); if (r) { onClose(); afterClose(() => router.push(`/import/${r.data}`)); } }} foot={<button className="x-btn p" disabled={busy}>{busy ? 'Reading the file' : 'Check the file'}</button>}><div className="x-stack">
    <p>{kind === 'students' ? 'Use a list with student name, centre code, level and shift. Roll number, status, date of birth and guardian are read too when they are there.' : 'Use a list with roll number and marks. A position column is read too when it is there; leave it out and positions are worked out for you.'}</p><a className="x-link" href={`/api/template/${kind}`}>Download the Excel template</a><Field label="File" hint="Excel (.xlsx), CSV, or text with tabs"><input className="x-in" style={{ paddingBlock: 9 }} type="file" name="file" accept={FILES} required /></Field><p className="x-soft x-sm">You will see every row that has a problem before anything is saved. Uploading the same file again is safe: rows already there are skipped.</p></div></Sheet>;
}
