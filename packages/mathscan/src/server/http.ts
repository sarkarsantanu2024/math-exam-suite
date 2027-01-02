import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { tableCsv, tablePdf, tablesXlsx, type Table } from '@nexvora/print';
import { learnerPdf } from '../pdf';
import type { Actor, MathScanHost, Permission } from '../types';
import { createReports, REPORTS, type ReportKind } from './reports';
import { BandsIn, ExamIn, GenerateIn, NameIn, Problem, QuestionIn, RowsIn, type Service } from './service';

const uuid = z.uuid();
const MIME = { pdf: 'application/pdf', csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', json: 'application/json' };
const stream = (d: Uint8Array | string) => typeof d === 'string' || d.length < 1e6 ? d : new ReadableStream({ start(c) { for (let i = 0; i < d.length; i += 65536) c.enqueue(d.subarray(i, i + 65536)); c.close(); } });
const file = (data: Uint8Array | string, name: string, type: keyof typeof MIME, inline = false) =>
  new Response(stream(data) as BodyInit, { headers: { 'content-type': MIME[type], 'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\w.-]+/g, '-')}.${type}"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });

/** A standard Request -> Response function, so any host that speaks fetch can mount it: Next.js, Hono, Bun, Express through an adapter. */
export function createHandler(opts: { host: MathScanHost; svc: Service; basePath: string; background: (work: () => Promise<void>) => void }) {
  const { host, svc } = opts, reports = createReports(svc);
  type Ctx = { a: Actor; req: Request; url: URL; p: string[]; body: <T>(s: z.ZodType<T>) => Promise<T> };
  const kick = (a: Actor) => opts.background(() => svc.processQueue(a).catch((e) => console.error('[mathscan] queue', e)));
  const sheetName = (t: Table) => `${t.title} ${new Date().toISOString().slice(0, 10)}`;

  const routes: [string, string, Permission, (c: Ctx) => Promise<unknown>][] = [
    ['GET', 'me', 'view', async ({ a }) => ({ name: a.name, tenant: a.tenantId, permissions: a.permissions, scope: a.scope ?? null })],
    ['GET', 'overview', 'view', async ({ a }) => { kick(a); return svc.overview(a); }],
    ['GET', 'groups', 'view', ({ a }) => host.listGroups(a)],
    ['GET', 'exams', 'view', ({ a }) => svc.exams.list(a)],
    ['POST', 'exams', 'manage', async ({ a, body }) => svc.exams.create(a, await body(ExamIn))],
    ['GET', 'exams/:id', 'view', ({ a, p }) => svc.exams.get(a, p[0]!)],
    ['PUT', 'exams/:id', 'manage', async ({ a, p, body }) => svc.exams.update(a, p[0]!, await body(ExamIn))],
    ['DELETE', 'exams/:id', 'manage', ({ a, p }) => svc.exams.remove(a, p[0]!)],
    ['PUT', 'exams/:id/questions', 'manage', async ({ a, p, body }) => svc.exams.setQuestions(a, p[0]!, (await body(z.object({ questions: z.array(QuestionIn) }))).questions)],
    ['POST', 'exams/:id/generate', 'manage', async ({ a, p, body }) => svc.exams.generate(a, p[0]!, await body(GenerateIn))],
    ['POST', 'exams/:id/import', 'manage', async ({ a, p, req }) => { const f = (await req.formData()).get('file'); if (!(f instanceof File) || f.size > 2e6) throw new Problem(422, 'bad_file', 'Choose a CSV or Excel file up to 2 MB.'); return svc.exams.importQuestions(a, p[0]!, f.name, new Uint8Array(await f.arrayBuffer())); }],
    ['POST', 'exams/:id/publish', 'manage', ({ a, p }) => svc.exams.publish(a, p[0]!)],
    ['POST', 'exams/:id/unpublish', 'manage', ({ a, p }) => svc.exams.unpublish(a, p[0]!)],
    ['POST', 'exams/:id/key', 'review', /* a centre can only correct its own papers: the database refuses the others */ async ({ a, p, body }) => { const b = await body(z.object({ no: z.number().int(), answer: z.string().max(20) })); return svc.exams.correctKey(a, p[0]!, b.no, b.answer); }],
    ['GET', 'exams/:id/learners', 'view', ({ a, p }) => svc.exams.learners(a, p[0]!)],
    ['GET', 'exams/:id/sheets.pdf', 'manage', async ({ a, p, url }) => file(await svc.exams.sheets(a, p[0]!, url.searchParams.get('refs')?.split(',') ?? null, z.record(z.string(), z.string()).parse(JSON.parse(url.searchParams.get('where') || '{}')), z.enum(['named', 'separate', 'students', 'plain']).catch('named').parse(url.searchParams.get('style')), z.enum(['a4', 'a3', 'legal', 'letter']).catch('a4').parse(url.searchParams.get('paper'))), 'answer-sheets', 'pdf', true)],
    ['GET', 'exams/:id/results.pdf', 'view', async ({ a, p }) => file(await learnerPdf(a.tenantName, await reports.learnerReports(a, { examId: p[0]! })), 'results', 'pdf', true)],
    ['GET', 'scans', 'view', async ({ a }) => { const r = await svc.scans.list(a); if (r.counts.working) kick(a); return r; }],
    ['POST', 'scans', 'scan', async ({ a, req }) => {
      const form = await req.formData(), student = String(form.get('student') ?? ''), files = form.getAll('file').filter((f): f is File => f instanceof File), ids = form.getAll('clientId').map(String);
      if (!files.length || files.length > 50) throw new Problem(422, 'no_file', 'Choose between 1 and 50 files.');
      const out = await svc.scans.upload(a, await Promise.all(files.map(async (f, i) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()), clientId: /^[\w-]{8,64}$/.test(ids[i] ?? '') ? ids[i]! : randomUUID() }))), { student: /^[\w-]{8,40}$/.test(student) ? student : null, retake: form.get('retake') === '1', batch: uuid.safeParse(form.get('batch')).data ?? null, heldOn: z.iso.date().safeParse(form.get('heldOn')).data ?? null, cover: form.get('cover') === '1' });
      kick(a); return out;
    }],
    ['POST', 'cover', 'scan', async ({ a, req }) => {
      const form = await req.formData(), f = form.get('file'), id = String(form.get('clientId') ?? ''); if (!(f instanceof File)) throw new Problem(422, 'no_file', 'Take the picture again.'); const batch = uuid.parse(form.get('batch')); await svc.rows.mine(a, 'batches', batch);
      const r = await svc.scans.cover(a, { name: f.name, data: new Uint8Array(await f.arrayBuffer()), clientId: /^[\w-]{8,64}$/.test(id) ? id : randomUUID() }, { batch, heldOn: z.iso.date().safeParse(form.get('heldOn')).data ?? null, retake: form.get('retake') === '1' }); kick(a); return r;
    }],
    ['GET', 'rows', 'view', async ({ a, url }) => { const r = await svc.rows.list(a, RowsIn.parse(Object.fromEntries(url.searchParams))); if (r.working) kick(a); return r; }],
    ['GET', 'rows/:id', 'view', async ({ a, p }) => { const r = await svc.rows.get(a, p[0]!); if (r.working) kick(a); return r; }],
    ['DELETE', 'rows/:id', 'review', ({ a, p }) => svc.rows.remove(a, p[0]!)],
    ['GET', 'stats', 'view', ({ a }) => svc.rows.stats(a)],
    ['GET', 'filters', 'view', ({ a }) => svc.rows.filters(a)],
    ['GET', 'batches/:id', 'scan', ({ a, p }) => svc.papers.details(a, p[0]!)],
    ['GET', 'student', 'scan', ({ a, url }) => svc.students.byCode(a, url.searchParams.get('code') ?? '')],
    ['GET', 'students', 'scan', ({ a, url }) => svc.students.search(a, (url.searchParams.get('q') ?? '').slice(0, 80))],
    ['POST', 'students', 'scan', async ({ a, body }) => { const b = await body(z.object({ examId: uuid, ref: z.string().max(80) })); return svc.students.choose(a, b.examId, b.ref); }],
    ['GET', 'places', 'scan', ({ a }) => svc.papers.places(a)],
    ['GET', 'pupils', 'scan', ({ a, url }) => svc.papers.find(a, (url.searchParams.get('q') ?? '').slice(0, 80))],
    ['POST', 'batches/:id', 'scan', async ({ a, p, body }) => { const r = await svc.papers.name(a, p[0]!, await body(NameIn)); kick(a); return r; }],
    ['PUT', 'papers/:id/grades', 'scan', async ({ a, p, body }) => svc.papers.grades(a, p[0]!, await body(BandsIn))],
    ['DELETE', 'papers/:id', 'scan', ({ a, p }) => svc.papers.remove(a, p[0]!)],
    ['POST', 'scans/:id/retry', 'scan', async ({ a, p }) => { await svc.scans.retry(a, p[0]!); kick(a); }],
    ['POST', 'scans/:id/replace', 'review', async ({ a, p }) => { await svc.scans.replace(a, p[0]!); kick(a); }],
    ['POST', 'scans/:id/next', 'scan', async ({ a, p, body }) => { await svc.scans.next(a, p[0]!, (await body(z.object({ batch: uuid }))).batch); kick(a); }],
    ['POST', 'scans/:id/assign', 'review', async ({ a, p, body }) => { const b = await body(z.object({ sheetId: uuid, page: z.number().int().min(0) })); await svc.scans.assign(a, p[0]!, b.sheetId, b.page); kick(a); }],
    ['DELETE', 'scans/:id', 'scan', ({ a, p }) => svc.scans.discard(a, p[0]!)],
    ['GET', 'scans/:id/image', 'view', async ({ a, p, url }) => new Response((await svc.scans.image(a, p[0]!, url.searchParams.get('small') === '1')) as BodyInit, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" } })],
    ['GET', 'review', 'review', ({ a, url }) => svc.review.queue(a, url.searchParams.get('exam') ? uuid.parse(url.searchParams.get('exam')) : null, url.searchParams.get('sheet') ? uuid.parse(url.searchParams.get('sheet')) : null)],
    ['POST', 'answers/:id', 'review', async ({ a, p, body }) => { const b = await body(z.object({ action: z.enum(['confirm', 'edit', 'unreadable']), value: z.string().max(20).nullable().default(null) })); return svc.review.change(a, p[0]!, b.action, b.value); }],
    ['GET', 'sheets/:id', 'view', ({ a, p }) => svc.sheets.get(a, p[0]!)],
    ['GET', 'sheets/:id/result.pdf', 'view', async ({ a, p }) => file(await learnerPdf(a.tenantName, await reports.learnerReports(a, { sheetId: p[0]! })), 'result', 'pdf', true)],
    ['POST', 'sheets/:id/finalize', 'review', ({ a, p }) => svc.sheets.finalize(a, p[0]!)],
    ['POST', 'sheets/:id/reopen', 'review', ({ a, p }) => svc.sheets.reopen(a, p[0]!)],
    ['POST', 'sheets/:id/deliver', 'review', async ({ a, p, body }) => svc.sheets.deliver(a, p[0]!, (await body(z.object({ overwrite: z.boolean().default(false) }))).overwrite)],
    ['POST', 'sheets/:id/remarks', 'review', async ({ a, p, body }) => svc.sheets.remarks(a, p[0]!, (await body(z.object({ text: z.string().trim().max(400) }))).text)],
    ['GET', 'reports/:id', 'view', async ({ a, p, url }) => {
      const g = (k: string) => url.searchParams.get(k) || null, kind = p[0] as ReportKind | 'workbook';
      const f = { examId: g('exam') ? uuid.parse(g('exam')) : null, q: g('q'), from: g('from') ? z.iso.date().parse(g('from')) : null, to: g('to') ? z.iso.date().parse(g('to')) : null };
      if (kind === 'workbook') return file(await tablesXlsx(await Promise.all((['results', 'centres', 'questions', 'pending', 'answers'] as const).map((k) => reports.table(a, k, f)))), 'exam-workbook', 'xlsx');
      if (!Object.hasOwn(REPORTS, kind)) throw new Problem(404, 'not_found', 'No such report.');
      const t = await reports.table(a, kind, f);
      switch (g('format')) {
        case 'csv': return file(tableCsv(t), sheetName(t), 'csv');
        case 'xlsx': return file(await tablesXlsx([t]), sheetName(t), 'xlsx');
        case 'json': return file(JSON.stringify(t.rows, null, 2), sheetName(t), 'json');
        case 'pdf': if (t.rows.length > 5000) throw new Problem(422, 'too_long', 'This report is too long for PDF. Add a filter, or use Excel or CSV.'); return file(await tablePdf(a.tenantName, t), sheetName(t), 'pdf', true);
        default: return { ...t, total: t.rows.length, rows: t.rows.slice(0, 500) };
      }
    }],
  ];
  const compiled = routes.map(([m, r, perm, fn]) => ({ m, perm, fn, re: new RegExp(`^${r.replaceAll('.', '\\.').replaceAll(':id', '([\\w-]+)')}$`), ids: r.startsWith('reports') ? 0 : 1 }));

  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url), path = decodeURIComponent(url.pathname.slice(opts.basePath.length)).replace(/^\/|\/$/g, '');
    const err = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
    try {
      if (req.method !== 'GET') { // CSRF: browsers always send Origin on cross-site writes
        const origin = req.headers.get('origin'), hostName = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
        if (origin && new URL(origin).host !== hostName) return err(403, 'bad_origin', 'Request blocked.');
      }
      const hit = compiled.find((r) => r.m === req.method && r.re.test(path)); if (!hit) return err(404, 'not_found', 'Not found.');
      const a = await host.authenticate(req); if (!a) return err(401, 'signed_out', 'Please sign in again.');
      if (!a.permissions.includes(hit.perm)) return err(403, 'forbidden', 'You do not have permission to do this.');
      const p = hit.re.exec(path)!.slice(1); if (hit.ids) p.forEach((x) => { if (!uuid.safeParse(x).success) throw new Problem(404, 'not_found', 'Not found.'); });
      if (a.own && p[0] && hit.ids) await svc.rows.mine(a, path.split('/')[0]!, p[0]);
      const out = await hit.fn({ a, req, url, p, body: async (s) => s.parse(await req.json().catch(() => ({}))) });
      return out instanceof Response ? out : Response.json(out ?? { ok: true }, { headers: { 'cache-control': 'no-store' } });
    } catch (e: any) {
      if (e instanceof Problem) return err(e.status, e.code, e.message);
      if (e instanceof z.ZodError) return err(422, 'invalid', e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).slice(0, 4).join('; '));
      console.error('[mathscan]', req.method, path, e); return err(500, 'server_error', 'Something went wrong. Please try again.');
    }
  };
}
