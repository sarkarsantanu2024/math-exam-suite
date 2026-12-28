import { AppError, importTemplate } from '@suite/core'; import { send, serve } from '@/lib/files';
export const GET = (_: Request, { params }: { params: Promise<{ kind: string }> }) => serve(async () => { const { kind } = await params; if (kind !== 'students' && kind !== 'marks') throw new AppError('Not found.', 404); return send(await importTemplate(kind), `${kind}-template`, 'xlsx'); });
