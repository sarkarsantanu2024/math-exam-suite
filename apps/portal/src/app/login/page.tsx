import { redirect } from 'next/navigation'; import { brandFor } from '@/lib/brand'; import { getUser } from '@/lib/session'; import { Gate } from '@/ui/gate'; import { LoginForm } from './form';
export const metadata = { title: 'Sign in' };
export default async function Page({ searchParams }: { searchParams: Promise<{ org?: string; u?: string }> }) { if (await getUser()) redirect('/'); const { org, u } = await searchParams; return <Gate brand={await brandFor(org)}><LoginForm user={typeof u === 'string' ? u.slice(0, 40) : ''} /></Gate>; }
