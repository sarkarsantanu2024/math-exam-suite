import { redirect } from 'next/navigation'; import { brandFor } from '@/lib/brand'; import { getUser } from '@/lib/session'; import { Gate } from '@/ui/gate'; import { LoginForm } from './form';
export const metadata = { title: 'Sign in' };
export default async function Page({ searchParams }: { searchParams: Promise<{ org?: string }> }) { if (await getUser()) redirect('/'); return <Gate brand={await brandFor((await searchParams).org)}><LoginForm /></Gate>; }
