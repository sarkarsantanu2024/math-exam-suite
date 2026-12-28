import { Lookup } from './view';
export const metadata = { title: 'Check a result' };
export default async function Page({ params }: { params: Promise<{ slug: string }> }) { return <Lookup slug={(await params).slug} />; }
