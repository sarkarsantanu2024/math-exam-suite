import { AppError, centreSample, centreTemplate, classTemplate, importSample, importTemplate } from '@suite/core'; import { champOf, send, serve } from '@/lib/files';
/** An example list to fill in: Excel, or CSV with ?format=csv. */
export const GET = (req: Request, { params }: { params: Promise<{ kind: string }> }) => serve(async (ctx) => { const { kind } = await params, csv = new URL(req.url).searchParams.get('format') === 'csv';
  if (kind === 'centres') return csv ? send(centreSample(), 'sample-centre-list', 'csv') : send(await centreTemplate(), 'centres-template', 'xlsx'); if (kind === 'class') return send(await classTemplate(), 'my-students-template', 'xlsx'); if (kind !== 'students' && kind !== 'marks') throw new AppError('Not found.', 404);
  return csv ? send(await importSample(ctx, kind, (await champOf(ctx).catch(() => null))?.id ?? null), `sample-${kind === 'students' ? 'student' : 'marks'}-list`, 'csv') : send(await importTemplate(kind), `${kind}-template`, 'xlsx'); });
