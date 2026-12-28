import { mathscanPermissions } from '@suite/mathscan-portal/permissions';
import { notFound } from 'next/navigation';
import { moduleOn } from '@/lib/modules';
import { page } from '@/lib/session';
import { MathScanScreens } from './screens';
export const metadata = { title: 'MathScan' };
export default async function Page() {
  const { ctx } = await page(), permissions = mathscanPermissions(ctx.role); if (!moduleOn('mathscan') || !permissions.length) notFound();
  return <MathScanScreens permissions={permissions} />;
}
