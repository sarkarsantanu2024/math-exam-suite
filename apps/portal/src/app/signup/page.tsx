import { publicBrand } from '@suite/core'; import { Gate } from '@/ui/gate'; import { SignUpForm } from './form';
export const metadata = { title: 'Create an account' };
export default async function Page({ searchParams }: { searchParams: Promise<{ code?: string }> }) { const { code } = await searchParams, slug = typeof code === 'string' ? code : ''; return <Gate brand={await publicBrand(slug)}><SignUpForm code={slug} /></Gate>; }
