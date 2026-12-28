import { AppError, getImport } from '@suite/core'; import { notFound } from 'next/navigation'; import { page } from '@/lib/session'; import { ImportView } from './view';
export const metadata = { title: 'Import' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { ctx } = await page(), { id } = await params; if (!/^[0-9a-f-]{36}$/.test(id)) notFound(); const b = await getImport(ctx, id).catch((e) => { if (e instanceof AppError) notFound(); throw e; }); return <ImportView b={JSON.parse(JSON.stringify(b))} />; }
