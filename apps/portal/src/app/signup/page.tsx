import { Gate } from '@/ui/gate'; import { SignUpForm } from './form';
export const metadata = { title: 'Create an account' };
export default async function Page({ searchParams }: { searchParams: Promise<{ code?: string }> }) { return <Gate><SignUpForm code={(await searchParams).code ?? ''} /></Gate>; }
