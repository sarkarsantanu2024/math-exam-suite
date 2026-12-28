import { redirect } from 'next/navigation'; import { getUser } from '@/lib/session'; import { Gate } from '@/ui/gate'; import { LoginForm } from './form';
export const metadata = { title: 'Sign in' };
export default async function Page() { if (await getUser()) redirect('/'); return <Gate><LoginForm /></Gate>; }
