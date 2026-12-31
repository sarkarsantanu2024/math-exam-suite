import { listTeachers } from '@suite/core'; import { page } from '@/lib/session'; import { Teachers } from './view';
export const metadata = { title: 'Teachers' };
export default async function Page() { const { ctx } = await page('teachers.manage'); return <Teachers rows={await listTeachers(ctx)} />; }
