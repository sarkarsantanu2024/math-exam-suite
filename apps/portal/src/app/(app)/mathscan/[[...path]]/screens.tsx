'use client';
import { MathScanApp } from '@nexvora/mathscan/ui';
import type { Permission } from '@nexvora/mathscan';
import { usePathname, useSearchParams } from 'next/navigation';
const go = (href: string) => window.history.pushState(null, '', href); // Next keeps usePathname in step with this, without a server round trip
export function MathScanScreens({ permissions }: { permissions: Permission[] }) { return <MathScanApp api="/api/mathscan" base="/mathscan" path={usePathname().split('/').slice(2).filter(Boolean)} go={go} camera={useSearchParams().has('camera')} permissions={permissions} />; }
