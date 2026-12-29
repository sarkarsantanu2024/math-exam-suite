import { publicBrand } from '@suite/core'; import { logoUrl, Theme } from '@/ui/theme'; import { Lookup } from './view';
export const metadata = { title: 'Check a result' };
export default async function Page({ params }: { params: Promise<{ slug: string }> }) { const { slug } = await params, b = await publicBrand(slug); return <><Theme color={b?.primary_color} /><Lookup slug={slug} name={b?.name ?? null} logo={logoUrl(b)} /></>; }
