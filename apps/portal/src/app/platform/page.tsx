import { platformOrgs } from '@suite/core'; import { redirect } from 'next/navigation'; import { getUser } from '@/lib/session'; import { Platform } from './view';
export const metadata = { title: 'All companies' };
export default async function Page() { const u = await getUser(); if (!u) redirect('/login'); if (!u.super) redirect('/'); return <Platform rows={(await platformOrgs(u.id)).map((o) => ({ ...o, created_at: o.created_at.toISOString() }))} />; }
